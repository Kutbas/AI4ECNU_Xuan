/**
 * 预览 Host 的 HTTP 路由（挂在与真实插件相同的 /writing-assistant/api 前缀下）。
 * 用真实 core 在 preview/.sim/library 临时素材库里响应：
 *   GET  /state?session=…            工作台快照
 *   GET  /materials/document?source_id=…  只读查看素材正文
 *   GET/POST /preferences            个性化指令
 *   POST /materials/text             粘贴正文入库
 *   POST /materials/file?name=…      上传文件入库
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join, resolve as resolvePath } from 'node:path'
import { randomUUID } from 'node:crypto'

import type { Simulation } from './sim.js'

const MAX_IMPORT_BYTES = 50 * 1024 * 1024
const MAX_BODY_BYTES = MAX_IMPORT_BYTES + 1024 * 1024
const IMPORTABLE = new Set(['.docx', '.md', '.markdown', '.txt'])

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(payload))
}

function sendMethodNotAllowed(response: ServerResponse, allow: string): void {
  response.writeHead(405, { allow })
  response.end()
}

function reasonOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

async function readBoundedBody(request: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength
    if (size > limit) {
      request.resume()
      return null
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, size)
}

interface JsonBody {
  value?: Record<string, unknown>
  tooLarge?: boolean
  invalid?: boolean
}

async function readJsonBody(request: IncomingMessage, limit = MAX_BODY_BYTES): Promise<JsonBody> {
  const buffer = await readBoundedBody(request, limit)
  if (buffer === null) return { tooLarge: true }
  try {
    const parsed: unknown = JSON.parse(buffer.toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { invalid: true }
    return { value: parsed as Record<string, unknown> }
  } catch {
    return { invalid: true }
  }
}

function safeFileName(raw: unknown): string {
  const decoded = String(raw ?? '')
  const base = decoded.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim()
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return ''
  return cleaned.slice(0, 160)
}

function splitTopics(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(item => String(item).trim()).filter(Boolean)
  return String(raw ?? '')
    .split(/[、,，]/)
    .map(item => item.trim())
    .filter(Boolean)
}

export async function handleApiRequest(
  sim: Simulation,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  url: URL,
): Promise<boolean> {
  const method = request.method ?? 'GET'

  if (pathname === '/writing-assistant/api/state') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendMethodNotAllowed(response, 'GET')
      return true
    }
    const session = String(url.searchParams.get('session') ?? '').trim()
    try {
      const state = await sim.buildState(session === '' ? null : session)
      sendJson(response, 200, { ok: true, state })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: reasonOf(error) })
    }
    return true
  }

  if (pathname === '/writing-assistant/api/preferences') {
    try {
      const core = await sim.getCore()
      if (method === 'GET' || method === 'HEAD') {
        const info = await core.inspectPreferences(sim.simRoot)
        sendJson(response, 200, {
          ok: true,
          text: info.text,
          path: info.path,
          exists: info.exists,
          updatedAt: info.updatedAt,
        })
        return true
      }
      if (method !== 'POST') {
        sendMethodNotAllowed(response, 'GET, POST')
        return true
      }
      const parsed = await readJsonBody(request, 1024 * 1024)
      if (parsed.tooLarge) {
        sendJson(response, 413, { ok: false, error: '个性化指令太长了（上限 1 MB 量级），请分段写。' })
        return true
      }
      if (parsed.invalid || !parsed.value) {
        sendJson(response, 400, { ok: false, error: '请求体必须是 JSON：{ "text": "..." }' })
        return true
      }
      const text = typeof parsed.value.text === 'string' ? parsed.value.text : null
      if (text === null) {
        sendJson(response, 400, { ok: false, error: '缺少 text 字段（字符串）' })
        return true
      }
      if (text.length > 20000) {
        sendJson(response, 400, { ok: false, error: '个性化指令超过 20000 字，请精简后再保存。' })
        return true
      }
      const saved = await core.writePreferences(sim.simRoot, text)
      sendJson(response, 200, {
        ok: true,
        text: saved.text,
        path: saved.path,
        exists: saved.text !== '',
        updatedAt: saved.updatedAt,
      })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: reasonOf(error) })
    }
    return true
  }

  if (pathname === '/writing-assistant/api/materials/document') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendMethodNotAllowed(response, 'GET')
      return true
    }
    const sourceId = String(url.searchParams.get('source_id') ?? '').trim()
    if (!/^S\d{2,}$/.test(sourceId)) {
      sendJson(response, 400, { ok: false, error: '缺少或非法的素材编号（source_id）' })
      return true
    }
    try {
      const core = await sim.getCore()
      const materials = await core.loadMaterials(sim.simRoot)
      const material = materials.find(item => item.source_id === sourceId)
      if (!material) {
        sendJson(response, 404, { ok: false, error: '素材库里没有这篇素材：' + sourceId })
        return true
      }
      const relative = String(material.normalized_path || '').trim()
      if (relative === '') {
        sendJson(response, 404, { ok: false, error: '这篇素材没有可查看的正文（缺少 normalized_path）' })
        return true
      }
      const target = resolvePath(sim.simRoot, relative)
      if (!core.isInside(sim.simRoot, target)) {
        sendJson(response, 403, { ok: false, error: '素材路径越界，拒绝读取' })
        return true
      }
      const text = await readFile(target, 'utf8')
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end(method === 'HEAD' ? undefined : text)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: reasonOf(error) })
    }
    return true
  }

  if (pathname === '/writing-assistant/api/materials/text') {
    if (method !== 'POST') {
      sendMethodNotAllowed(response, 'POST')
      return true
    }
    const parsed = await readJsonBody(request, 1024 * 1024)
    if (parsed.tooLarge) {
      sendJson(response, 413, { ok: false, error: '正文太大，请拆成几段分别保存。' })
      return true
    }
    if (parsed.invalid || !parsed.value) {
      sendJson(response, 400, { ok: false, error: '请求体必须是 JSON：{ "title", "text" }' })
      return true
    }
    const title = String(parsed.value.title ?? '').trim()
    const text = String(parsed.value.text ?? '')
    if (title === '') {
      sendJson(response, 400, { ok: false, error: '请先给这段材料起个标题。' })
      return true
    }
    if (text.trim() === '') {
      sendJson(response, 400, { ok: false, error: '正文是空的，没有可保存的内容。' })
      return true
    }
    try {
      const core = await sim.getCore()
      const report = await core.importText({
        root: sim.simRoot,
        text,
        metadata: {
          title,
          category: String(parsed.value.category ?? '').trim(),
          topics: splitTopics(parsed.value.topics),
          preferredMethod: String(parsed.value.method ?? '').trim(),
        },
      })
      sendJson(response, 200, { ok: true, report })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: reasonOf(error) })
    }
    return true
  }

  if (pathname === '/writing-assistant/api/materials/file') {
    if (method !== 'POST') {
      sendMethodNotAllowed(response, 'POST')
      return true
    }
    const header = request.headers['x-writing-filename']
    let decodedHeader = ''
    if (header !== undefined) {
      try {
        decodedHeader = decodeURIComponent(String(header))
      } catch {
        decodedHeader = ''
      }
    }
    const name = safeFileName(decodedHeader !== '' ? decodedHeader : (url.searchParams.get('name') ?? ''))
    if (name === '') {
      sendJson(response, 400, { ok: false, error: '缺少文件名：请在 x-writing-filename 头里带上原始文件名（含扩展名）。' })
      return true
    }
    const extension = extname(name).toLowerCase()
    if (!IMPORTABLE.has(extension)) {
      sendJson(response, 415, {
        ok: false,
        error: `暂不支持 ${extension || '这种'} 格式：当前只做 .docx / .md / .txt 的保真转换。`,
      })
      return true
    }
    const buffer = await readBoundedBody(request, MAX_BODY_BYTES)
    if (buffer === null) {
      sendJson(response, 413, { ok: false, error: '文件超过 50 MB，请先用 Word 精简后再传。' })
      return true
    }
    if (buffer.byteLength === 0) {
      sendJson(response, 400, { ok: false, error: '文件是空的。' })
      return true
    }
    let uploaded: string | null = null
    try {
      const core = await sim.getCore()
      await core.ensureLibrary(sim.simRoot)
      const uploadDir = join(sim.simRoot, 'runtime', 'uploads')
      await mkdir(uploadDir, { recursive: true })
      uploaded = join(uploadDir, `${Date.now()}-${randomUUID().slice(0, 8)}-${name}`)
      await writeFile(uploaded, buffer)
      const report = await core.importDocument({
        root: sim.simRoot,
        sourcePath: uploaded,
        filename: name,
        origin: 'upload',
        metadata: {
          title: String(url.searchParams.get('title') ?? '').trim() || undefined,
          category: String(url.searchParams.get('category') ?? '').trim(),
          topics: splitTopics(url.searchParams.get('topics')),
          preferredMethod: String(url.searchParams.get('method') ?? '').trim(),
        },
      })
      sendJson(response, 200, { ok: true, report })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: reasonOf(error) })
    } finally {
      if (uploaded !== null) await rm(uploaded, { force: true }).catch(() => {})
    }
    return true
  }

  return false
}
