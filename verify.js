import { X509Certificate, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { decodePortrait } from './portrait.js'
import { checkRevocation } from './ocsp.js'

const store = new Map([
  ['production', ['APPDNIMOVIL']],
  ['test', ['APPDNIMOVIL_pruebas', 'APPDNIMOVIL_pruebas_n']],
].map(([mode, names]) => [
  mode, new Map(names.map(name => {
    const file = fileURLToPath(new URL(`./certs/${name}.cer`, import.meta.url))
    const cert = new X509Certificate(readFileSync(file))
    return [cert.serialNumber, { cert, file }]
  })),
]))

const profiles = { 7: 'simple', 8: 'full', 9: 'age' }
const commonTags = [0x40, 0x50, 0x80]
const identityTags = [0x42, 0x44, 0x46, 0x48, 0x4c]
const fullTags = [0x60, 0x62, 0x64, 0x66, 0x68, 0x72, 0x74, 0x76, 0x78, 0x7a]
const textClaims = new Map([
  [0x40, 'documentNumber'],
  [0x44, 'givenName'],
  [0x46, 'familyNames'],
  [0x42, 'birthDate'],
  [0x48, 'sex'],
  [0x4c, 'documentExpiryDate'],
  [0x64, 'nationality'],
  [0x60, 'address'],
  [0x72, 'residenceLine1'],
  [0x74, 'residenceLine2'],
  [0x76, 'residenceLine3'],
  [0x62, 'birthplaceLine1'],
  [0x78, 'birthplaceLine2'],
  [0x7a, 'birthplaceLine3'],
  [0x66, 'parentsNames'],
  [0x68, 'supportNumber'],
])
const c40 = '    0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

function decodeC40(bytes) {
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 2) {
    if (offset === bytes.length - 2 && bytes[offset] === 0xfe) {
      const ascii = String.fromCharCode(bytes[offset + 1] - 1)
      // Some official MiDNI vectors store the C40 index in the final byte.
      return text + (/[0-9A-Z]/.test(ascii) ? ascii : (c40[bytes[offset + 1]] ?? ''))
    }
    const value = bytes.readUInt16BE(offset) - 1
    if (value < 0 || value >= 64000) return ''
    text += c40[Math.floor(value / 1600)] + c40[Math.floor(value / 40) % 40] + c40[value % 40]
  }
  return text.trimEnd()
}

function parseSeal(bytes) {
  if (bytes.length < 24 || bytes[0] !== 0xdc || bytes[1] !== 3 ||
      decodeC40(bytes.subarray(2, 4)) !== 'ES') return null

  const signer = /^ESPN([0-9A-F]{2})$/.exec(decodeC40(bytes.subarray(4, 8)))
  if (!signer) return null
  const serialLength = parseInt(signer[1], 16)
  const serialEnd = 8 + Math.ceil(serialLength / 3) * 2
  if (serialEnd + 8 >= bytes.length) return null
  const serial = decodeC40(bytes.subarray(8, serialEnd))
  const profile = profiles[bytes[serialEnd + 6]]
  if (!profile || bytes[serialEnd + 7] !== 9 ||
      serial.length !== serialLength || !/^[0-9A-F]+$/.test(serial)) return null

  const required = [...commonTags, ...(profile === 'age' ? [0x70] : identityTags)]
  const allowed = new Set([...required, ...(profile === 'full' ? fullTags : [])])
  const fields = new Map()
  for (let offset = serialEnd + 8; offset + 2 <= bytes.length;) {
    const start = offset
    const tag = bytes[offset++]
    let length = bytes[offset++]
    if (length >= 0x80) {
      const size = length - 0x80
      if (size < 1 || size > 2 || offset + size > bytes.length) return null
      length = bytes.readUIntBE(offset, size)
      if (length < (size === 1 ? 128 : 256)) return null
      offset += size
    }

    const end = offset + length
    if (end > bytes.length) return null
    const value = bytes.subarray(offset, end)
    if (tag === 0xff) {
      if (end !== bytes.length || length !== 64 || !required.every(field => fields.has(field))) return null
      return { serial, profile, fields, signature: value, signed: bytes.subarray(0, start) }
    }
    if (!allowed.has(tag) || fields.has(tag)) return null
    fields.set(tag, value)
    offset = end
  }
  return null
}

function parseExpiry(value) {
  const match = /^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value.toString('latin1'))
  if (!match) return null
  const [, day, month, year, hour, minute, second] = match
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`
  const date = new Date(iso)
  return Number.isFinite(+date) && date.toISOString() === iso ? date : null
}

export async function verifyCredential(bytes, mode, now = new Date(), ocsp = checkRevocation) {
  const result = {
    credentialValid: false,
    provider: 'MiDNI',
    mode,
    signatureValid: null,
    expired: null,
    holderVerified: false,
    revocationChecked: false,
    revocationStatus: 'not_checked',
  }
  const seal = parseSeal(bytes)
  if (!seal) return { ...result, status: 'invalid_format' }

  const signer = store.get(mode).get(seal.serial)
  if (!signer) return { ...result, status: 'untrusted_signer' }
  const { cert, file } = signer

  result.signatureValid = verify('sha256', seal.signed, {
    key: cert.publicKey,
    dsaEncoding: 'ieee-p1363',
  }, seal.signature)
  if (!result.signatureValid) return { ...result, status: 'invalid_signature' }

  const expiry = parseExpiry(seal.fields.get(0x80))
  const age = seal.fields.get(0x70)
  if (!expiry || (age && (age.length !== 1 || age[0] > 1))) {
    return { ...result, status: 'invalid_format' }
  }

  result.issuer = 'Policía Nacional'
  result.profile = seal.profile
  result.expiresAt = expiry.toISOString()
  result.expired = expiry <= now
  if (result.expired) return { ...result, status: 'expired' }
  if (now < cert.validFromDate || now >= cert.validToDate) {
    return { ...result, status: 'certificate_outside_validity' }
  }

  result.revocationStatus = await ocsp(file)
  result.revocationChecked = ['good', 'revoked', 'unknown'].includes(result.revocationStatus)
  if (result.revocationStatus === 'revoked') {
    return { ...result, status: 'certificate_revoked' }
  }
  if (result.revocationStatus !== 'good') {
    return { ...result, status: 'revocation_unverified' }
  }

  const claims = {}
  for (const [tag, key] of textClaims) {
    if (seal.fields.has(tag)) claims[key] = seal.fields.get(tag).toString('utf8')
  }
  if (age) claims.over18 = age[0] === 1
  claims.portrait = decodePortrait(seal.fields.get(0x50))

  return {
    ...result,
    credentialValid: true,
    status: 'valid',
    claims,
  }
}
