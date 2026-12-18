import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { verifyCredential } from './verify.js'

const staticFiles = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/reader.js', ['node_modules/zxing-wasm/dist/es/reader/index.js', 'text/javascript; charset=utf-8']],
  ['/share.js', ['node_modules/zxing-wasm/dist/es/share.js', 'text/javascript; charset=utf-8']],
  ['/zxing_reader.wasm', ['node_modules/zxing-wasm/dist/reader/zxing_reader.wasm', 'application/wasm']],
])
for (const kind of ['valid', 'expired', 'modified', 'untrusted']) {
  for (const profile of ['age', 'simple', 'full']) {
    const path = `/samples/${kind}-${profile}.png`
    staticFiles.set(path, [`public${path}`, 'image/png'])
  }
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

async function handle(request, response) {
  const port = request.socket.localPort
  const host = request.headers.host
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return json(response, 421, { error: 'invalid_host' })
  }
  const url = new URL(request.url, 'http://localhost')
  if (request.method === 'POST' && url.pathname === '/api/v1/identity/midni/verify') {
    const mode = url.searchParams.get('mode') ?? 'production'
    if (mode !== 'test' && mode !== 'production') return json(response, 400, { error: 'invalid_mode' })
    if (request.headers['content-type'] !== 'application/octet-stream') {
      return json(response, 415, { error: 'expected_binary_qr' })
    }

    const chunks = []
    let size = 0
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > 4096) {
        response.setHeader('Connection', 'close')
        return json(response, 413, { error: 'qr_too_large' })
      }
      chunks.push(chunk)
    }
    return json(response, 200, await verifyCredential(Buffer.concat(chunks), mode))
  }

  const asset = staticFiles.get(url.pathname)
  if (request.method !== 'GET' || !asset) return json(response, 404, { error: 'not_found' })
  const content = await readFile(new URL(asset[0], import.meta.url))
  response.writeHead(200, { 'Content-Type': asset[1] })
  response.end(content)
}

const port = Number(process.env.PORT ?? 8787)
const server = http.createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; frame-ancestors 'none'")
  handle(request, response).catch(() => {
    if (!response.headersSent) json(response, 500, { error: 'internal_error' })
    else response.end()
  })
})
server.listen(port, '127.0.0.1', () => {
  console.log(`MiDNI disponible en http://127.0.0.1:${server.address().port}`)
})
