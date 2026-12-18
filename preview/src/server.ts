/**
 * 本地交互预览服务器（TypeScript 版，仅监听 127.0.0.1）。
 *
 * 用法：npm start（先 tsc 构建，再 node dist/server.js [port]）
 *  - /                     预览壳 index.html
 *  - /preview/dist/*       编译后的预览脚本（app.js / host.js / flow-ui.js …）
 *  - /client.js            真实插件界面 packages/writing-assistant/lib/client.js
 *  - /vendor/*             本地 react / react-dom UMD
 *  - /__events             SSE 热刷新（监听 client.js 与 dist 产物）
 *  - /__flow/*             整套流程模拟（真实 core 驱动，状态落在 preview/.sim/）
 *  - /writing-assistant/api/*  Host API 的内存/临时库模拟（同真实路由形状）
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { watch } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { handleApiRequest } from './api.js'
import { FLOW_SESSION } from './constants.js'
import type { FlowActionRequest } from './flow-types.js'
import { Simulation } from './sim.js'

const previewDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(previewDir, '..')
const packageRoot = join(repoRoot, 'packages', 'writing-assistant')
const clientFile = join(packageRoot, 'lib', 'client.js')
const reactUmd = join(packageRoot, 'node_modules', 'react', 'umd', 'react.development.js')
const reactDomUmd = join(packageRoot, 'node_modules', 'react-dom', 'umd', 'react-dom.development.js')
const port = Number(process.argv[2] ?? process.env.PREVIEW_PORT ?? 8788)
const listenHost = '127.0.0.1'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

const clients = new Set<ServerResponse>()
const sim = new Simulation(previewDir)

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

function safeJoin(base: string, rel: string): string | null {
  const target = resolve(base, rel)
  if (target !== base && !target.startsWith(base + sep)) return null
  return target
}

async function sendFile(response: ServerResponse, file: string, method = 'GET'): Promise<void> {
  try {
    const body = await readFile(file)
    response.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    response.end(method === 'HEAD' ? undefined : body)
  } catch {
    sendJson(response, 404, { ok: false, error: 'not found' })
  }
}

async function readJsonBody(request: IncomingMessage, limit = 1024 * 1024): Promise<{ value?: Record<string, unknown>; invalid?: boolean; tooLarge?: boolean }> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength
    if (size > limit) {
      request.resume()
      return { tooLarge: true }
    }
    chunks.push(buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { invalid: true }
    return { value: parsed as Record<string, unknown> }
  } catch {
    return { invalid: true }
  }
}

const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
  const method = request.method ?? 'GET'
  const url = new URL(request.url ?? '/', 'http://' + listenHost + ':' + port)
  let pathname = url.pathname
  try {
    pathname = decodeURIComponent(pathname)
  } catch {
    sendJson(response, 400, { ok: false, error: 'bad path' })
    return
  }

  try {
    if (pathname === '/__health') {
      sendJson(response, 200, { ok: true, service: 'writing-workbench-preview', runtime: 'typescript', flowSession: FLOW_SESSION })
      return
    }

    if (pathname === '/__events') {
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      })
      response.write('retry: 1000\n\n')
      clients.add(response)
      request.on('close', () => clients.delete(response))
      return
    }

    if (pathname === '/__flow/state') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(response, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const session = String(url.searchParams.get('session') || FLOW_SESSION)
      try {
        const payload = await sim.getFlowPayload(session)
        sendJson(response, 200, payload)
      } catch (error) {
        sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
      return
    }

    if (pathname === '/__flow/action') {
      if (method !== 'POST') {
        sendJson(response, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const parsed = await readJsonBody(request)
      if (parsed.tooLarge) {
        sendJson(response, 413, { ok: false, error: '请求体太大' })
        return
      }
      if (parsed.invalid || !parsed.value) {
        sendJson(response, 400, { ok: false, error: '请求体必须是 JSON 对象' })
        return
      }
      const body = parsed.value as Partial<FlowActionRequest> & Record<string, unknown>
      const sessionId = typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : FLOW_SESSION
      try {
        if (body.action === 'reset') {
          sendJson(response, 200, await sim.reset())
          return
        }
        if (body.action === 'step') {
          sendJson(response, 200, await sim.runStep(sessionId))
          return
        }
        if (body.action === 'run') {
          sendJson(response, 200, await sim.runRemaining(sessionId))
          return
        }
        if (body.action === 'mark') {
          const claimId = typeof body.claimId === 'string' ? body.claimId.trim() : ''
          const status = typeof body.status === 'string' ? body.status : ''
          if (claimId === '' || !['confirmed', 'flagged', 'ignored', 'pending'].includes(status)) {
            sendJson(response, 400, { ok: false, error: 'action=mark 需要合法的 claimId 与 status' })
            return
          }
          sendJson(response, 200, await sim.markClaim(sessionId, {
            claimId,
            status,
            note: typeof body.note === 'string' ? body.note : undefined,
            by: typeof body.by === 'string' ? body.by : undefined,
          }))
          return
        }
        sendJson(response, 400, { ok: false, error: '未知流程动作：' + String(body.action ?? '') })
      } catch (error) {
        sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
      return
    }

    if (pathname.startsWith('/writing-assistant/api/')) {
      const handled = await handleApiRequest(sim, request, response, pathname, url)
      if (handled) return
      sendJson(response, 404, { ok: false, error: 'not found' })
      return
    }

    if (pathname === '/' || pathname === '/index.html') {
      await sendFile(response, join(previewDir, 'index.html'), method)
      return
    }
    if (pathname === '/client.js') {
      await sendFile(response, clientFile, method)
      return
    }
    if (pathname === '/vendor/react.development.js') {
      await sendFile(response, reactUmd, method)
      return
    }
    if (pathname === '/vendor/react-dom.development.js') {
      await sendFile(response, reactDomUmd, method)
      return
    }
    if (pathname === '/favicon.ico') {
      response.writeHead(204)
      response.end()
      return
    }
    if (pathname.startsWith('/preview/')) {
      const target = safeJoin(previewDir, pathname.slice('/preview/'.length))
      if (!target) {
        sendJson(response, 403, { ok: false, error: 'forbidden' })
        return
      }
      await sendFile(response, target, method)
      return
    }
    sendJson(response, 404, { ok: false, error: 'not found' })
  } catch (error) {
    if (!response.headersSent) {
      sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
    } else {
      response.end()
    }
  }
})

let timer: ReturnType<typeof setTimeout> | null = null
function notifyChange(): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    for (const client of clients) {
      try {
        client.write('event: change\ndata: reload\n\n')
      } catch {
        clients.delete(client)
      }
    }
  }, 120)
}

function watchFile(file: string): void {
  try {
    const watcher = watch(file, () => notifyChange())
    watcher.on('error', () => {})
  } catch {
    /* 个别文件无法监听时忽略，手动刷新仍可用 */
  }
}

function watchDir(dir: string): void {
  try {
    const watcher = watch(dir, (_event, filename) => {
      if (!filename || /\.(js|map|html|css)$/.test(String(filename))) notifyChange()
    })
    watcher.on('error', () => {})
  } catch {
    /* 目录监听不可用时不影响静态服务 */
  }
}

watchFile(clientFile)
watchFile(join(previewDir, 'index.html'))
watchDir(join(previewDir, 'dist'))

sim.ensureReady()
  .then(() => {
    console.log('模拟素材库已就绪：' + sim.simRoot)
  })
  .catch((error) => {
    console.error('初始化模拟素材库失败：', error)
  })

server.listen(port, listenHost, () => {
  console.log('写作工作台交互预览（TypeScript）：http://' + listenHost + ':' + port + '/')
  console.log('  真实界面：' + clientFile)
  console.log('  模拟库：' + join(previewDir, '.sim'))
  console.log('  按 Ctrl+C 停止；改动 client.js 或重新构建 dist 会自动刷新浏览器。')
})

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error('端口 ' + port + ' 已被占用，请换一个端口：node preview/dist/server.js ' + (port + 1))
  } else {
    console.error(error)
  }
  process.exitCode = 1
})
