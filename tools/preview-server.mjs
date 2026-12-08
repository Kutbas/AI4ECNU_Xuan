/**
 * 临时静态服务器：只为把 docs/screenshots/workbench.html 交给无头浏览器截图。
 * 仅监听 127.0.0.1，仅服务 docs 目录，用完即关（见 docs/分发与安装.md 的截图步骤）。
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const root = join(import.meta.dirname, '..', 'docs', 'screenshots')
const port = Number(process.argv[2] ?? 8799)

const types = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const name = normalize(url.pathname).replace(/^([/\\])+/, '') || 'workbench.html'
  if (name.includes('..')) {
    response.writeHead(403).end('forbidden')
    return
  }
  try {
    const body = await readFile(join(root, name))
    response.writeHead(200, { 'content-type': types[extname(name)] ?? 'application/octet-stream' })
    response.end(body)
  } catch {
    response.writeHead(404).end('not found')
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`preview server on http://127.0.0.1:${port}/workbench.html`)
})
