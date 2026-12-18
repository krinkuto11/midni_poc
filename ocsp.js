import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const issuer = fileURLToPath(new URL('./certs/AC004.pem', import.meta.url))
const root = fileURLToPath(new URL('./certs/DGP-root.pem', import.meta.url))
const responder = 'http://ocsp.policia.es'

export async function checkRevocation(certificateFile) {
  try {
    const { stdout, stderr } = await run('openssl', [
      'ocsp', '-issuer', issuer, '-cert', certificateFile,
      '-url', responder, '-no_nonce', '-timeout', '4',
      '-CAfile', root, '-no-CApath', '-no-CAstore', '-verify_other', issuer,
      '-validity_period', '60', '-status_age', '86400',
    ], { timeout: 5000, maxBuffer: 64 * 1024 })

    // OpenSSL can exit successfully even when it warns about an invalid response time.
    const output = `${stdout}\n${stderr}`
    if (!/^Response verify OK\r?$/m.test(output) || /warning/i.test(output)) return 'unavailable'

    const statusLine = stdout.split(/\r?\n/).find(line => line.startsWith(`${certificateFile}: `))
    const status = statusLine?.slice(certificateFile.length + 2)
    if (status === 'good' || status === 'revoked' || status === 'unknown') return status
    return 'unavailable'
  } catch {
    return 'unavailable'
  }
}
