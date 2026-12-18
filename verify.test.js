import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { readBarcodes } from 'zxing-wasm/reader'
import { verifyCredential } from './verify.js'

const goodOcsp = async () => 'good'
const now = new Date('2026-12-18T12:00:00Z')
for (const [fixture, expected] of [
  ['valid', 'valid'], ['expired', 'expired'],
  ['modified', 'invalid_signature'], ['untrusted', 'untrusted_signer'],
]) {
  for (const profile of ['age', 'simple', 'full']) {
    test(`Ejemplo oficial ${fixture} / ${profile}`, async () => {
      const file = new URL(`./public/samples/${fixture}-${profile}.png`, import.meta.url)
      const [qr] = await readBarcodes(PNG.sync.read(await readFile(file)), { formats: ['QRCode'] })
      const bytes = Buffer.from(qr.bytes)
      const result = await verifyCredential(bytes, 'test', now, goodOcsp)
      assert.equal(result.status, expected)
      assert.equal(result.holderVerified, false)
      assert.equal(result.revocationChecked, fixture === 'valid')
      assert.equal(result.revocationStatus, fixture === 'valid' ? 'good' : 'not_checked')

      if (fixture === 'valid') {
        assert.equal(result.profile, profile)
        const { portrait, ...claims } = result.claims
        assert.equal(portrait.mimeType, 'image/png')
        assert.ok(PNG.sync.read(Buffer.from(portrait.base64, 'base64')).width > 0)

        const expected = {
          age: { documentNumber: '00000445P', over18: true },
          simple: {
            documentNumber: '00000446D', givenName: 'JOSE', familyNames: 'ESPAÑOL ESPAÑOL',
            birthDate: '01-10-1978', sex: 'M', documentExpiryDate: '13-09-2028',
          },
          full: {
            documentNumber: '00000446D', givenName: 'JOSE', familyNames: 'ESPAÑOL ESPAÑOL',
            birthDate: '01-10-1978', sex: 'M', documentExpiryDate: '13-09-2028',
            nationality: 'ESP', address: 'C. SOL 1', residenceLine1: 'MADRID',
            residenceLine2: 'MADRID', birthplaceLine1: 'MADRID', birthplaceLine2: 'MADRID',
            parentsNames: 'DANIEL / PILAR', supportNumber: 'CAA000481',
          },
        }
        assert.deepEqual(claims, expected[profile])
        assert.equal((await verifyCredential(bytes, 'production', now, goodOcsp)).status, 'untrusted_signer')
        assert.equal((await verifyCredential(bytes, 'test', new Date(result.expiresAt), goodOcsp)).status, 'expired')
        assert.equal((await verifyCredential(bytes.subarray(0, -1), 'test', now, goodOcsp)).status, 'invalid_format')
      } else {
        assert.equal(result.claims, undefined)
      }
    })
  }
}

test('Un estado OCSP revocado, desconocido o sin verificar impide aceptar el QR', async () => {
  const file = new URL('./public/samples/valid-age.png', import.meta.url)
  const [qr] = await readBarcodes(PNG.sync.read(await readFile(file)), { formats: ['QRCode'] })
  for (const [revocation, status] of [
    ['revoked', 'certificate_revoked'],
    ['unknown', 'revocation_unverified'],
    ['unavailable', 'revocation_unverified'],
  ]) {
    const result = await verifyCredential(Buffer.from(qr.bytes), 'test', now, async () => revocation)
    assert.equal(result.status, status)
    assert.equal(result.revocationStatus, revocation)
    assert.equal(result.revocationChecked, revocation !== 'unavailable')
    assert.equal(result.credentialValid, false)
    assert.equal(result.claims, undefined)
  }
})
