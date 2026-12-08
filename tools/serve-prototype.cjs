// 仅用于本地预览原型：node tools/serve-prototype.cjs [port] [subdir]
// subdir 相对 docs/，默认 prototype（预览原型）；截图时用 screenshots。
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const port = Number(process.argv[2] || 4173)
const sub = String(process.argv[3] || 'prototype')
const root = path.resolve(__dirname, '..', 'docs', sub)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0])
  const rel = url === '/' ? '/ui-20261127.html' : url
  const file = path.join(root, path.normalize(rel).replace(/^([/\\])+/, ''))
  if (!file.startsWith(root)) {
    res.writeHead(403).end('forbidden')
    return
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found: ' + rel)
      return
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' })
    res.end(buf)
  })
}).listen(port, '127.0.0.1', () => {
  console.log('prototype served at http://127.0.0.1:' + port + '/')
})
