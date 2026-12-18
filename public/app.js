import { prepareZXingModule, readBarcodes } from '/reader.js'

prepareZXingModule({ overrides: { locateFile: () => '/zxing_reader.wasm' } })

const video = document.querySelector('video')
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d', { willReadFrequently: true })
const start = document.querySelector('#start')
const stop = document.querySelector('#stop')
const mode = document.querySelector('#mode')
const profile = document.querySelector('#profile')
const cameraStatus = document.querySelector('#camera-status')
const result = document.querySelector('#result')
const samples = document.querySelector('#samples')
const readerOptions = { formats: ['QRCode'], maxNumberOfSymbols: 1 }
const claimLabels = {
  documentNumber: 'Número de DNI',
  over18: 'Mayoría de edad',
  givenName: 'Nombre',
  familyNames: 'Apellidos',
  birthDate: 'Fecha de nacimiento',
  sex: 'Sexo',
  documentExpiryDate: 'Caducidad del DNI',
  nationality: 'Nacionalidad',
  address: 'Dirección',
  residenceLine1: 'Lugar de domicilio (línea 1)',
  residenceLine2: 'Lugar de domicilio (línea 2)',
  residenceLine3: 'Lugar de domicilio (línea 3)',
  birthplaceLine1: 'Lugar de nacimiento (línea 1)',
  birthplaceLine2: 'Lugar de nacimiento (línea 2)',
  birthplaceLine3: 'Lugar de nacimiento (línea 3)',
  parentsNames: 'Nombre de los padres',
  supportNumber: 'Número de soporte',
}

let activeCamera = null
let verifying = false

const messages = {
  valid: 'Firma, caducidad y revocación verificadas',
  certificate_revoked: 'Certificado firmante revocado',
  revocation_unverified: 'No se pudo confirmar el estado del certificado',
  expired: 'QR caducado',
  invalid_signature: 'Firma incorrecta',
  untrusted_signer: 'Certificado fuera del conjunto de confianza del modo seleccionado',
  certificate_outside_validity: 'Certificado fuera de su periodo de vigencia',
  invalid_format: 'Formato MiDNI no reconocido',
}
const revocationLabels = {
  good: 'Sin revocar',
  revoked: 'Revocado',
  unknown: 'Estado desconocido para la Policía Nacional',
  unavailable: 'Sin verificar',
}
const profiles = { age: 'Mayoría de edad', simple: 'DNI simple', full: 'DNI completo' }

function updateControls() {
  start.disabled = Boolean(activeCamera) || verifying
  mode.disabled = Boolean(activeCamera) || verifying
  stop.hidden = !activeCamera
  for (const button of samples.querySelectorAll('button')) button.disabled = verifying
}

function showResult(message, state, details = [], claims) {
  const title = document.createElement('p')
  title.className = 'verdict'
  title.textContent = message
  const list = document.createElement('dl')
  for (const [label, value] of details) {
    const term = document.createElement('dt')
    const description = document.createElement('dd')
    term.textContent = label
    description.textContent = value
    list.append(term, description)
  }
  result.dataset.state = state
  result.replaceChildren(title)
  if (details.length) result.append(list)
  if (!claims) return

  const identity = document.createElement('section')
  identity.className = 'identity'
  const heading = document.createElement('h3')
  heading.textContent = 'Datos del DNI'
  identity.append(heading)
  if (claims.portrait) {
    const photo = document.createElement('img')
    photo.className = 'portrait'
    photo.alt = 'Fotografía incluida en el QR MiDNI'
    photo.src = `data:${claims.portrait.mimeType};base64,${claims.portrait.base64}`
    identity.append(photo)
  } else {
    const note = document.createElement('p')
    note.className = 'note'
    note.textContent = 'No se pudo mostrar la fotografía del QR.'
    identity.append(note)
  }

  const fields = document.createElement('dl')
  for (const [key, label] of Object.entries(claimLabels)) {
    if (!Object.hasOwn(claims, key)) continue
    const term = document.createElement('dt')
    const description = document.createElement('dd')
    term.textContent = label
    description.textContent = key === 'over18' ? (claims[key] ? 'Sí' : 'No') : claims[key]
    fields.append(term, description)
  }
  identity.append(fields)
  result.append(identity)
}

async function submit(bytes, selectedMode) {
  const response = await fetch(`/api/v1/identity/midni/verify?mode=${selectedMode}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: bytes,
  })
  if (!response.ok) throw new Error('Error del verificador local.')
  const data = await response.json()
  const details = [['Modo', data.mode === 'test' ? 'Ejemplo oficial' : 'MiDNI real']]
  if (data.profile) details.push(['Perfil', profiles[data.profile]])
  if (data.signatureValid !== null) details.push(['Firma', data.signatureValid ? 'Correcta' : 'Incorrecta'])
  if (revocationLabels[data.revocationStatus]) {
    details.push(['Revocación del certificado', revocationLabels[data.revocationStatus]])
  }
  if (data.expiresAt) {
    const time = new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC',
    }).format(new Date(data.expiresAt))
    details.push(['Caducidad del QR', `${time} UTC`])
  }
  showResult(messages[data.status], data.credentialValid ? 'valid' : 'rejected', details, data.claims)
}

function stopCamera(message) {
  if (!activeCamera) return
  const session = activeCamera
  activeCamera = null
  cancelAnimationFrame(session.frame)
  session.stream?.getTracks().forEach(track => track.stop())
  video.srcObject = null
  video.hidden = true
  canvas.width = 0
  canvas.height = 0
  cameraStatus.textContent = message
  updateControls()
}

async function verifyInput(readBytes, selectedMode) {
  verifying = true
  updateControls()
  showResult('Verificando QR…', 'pending')
  try {
    await submit(await readBytes(), selectedMode)
  } catch {
    showResult('No se pudo leer o verificar el QR', 'rejected')
  } finally {
    verifying = false
    updateControls()
  }
}

async function scanFrame(time, session) {
  if (activeCamera !== session) return
  if (video.readyState >= 2 && time - session.lastFrame >= 120) {
    session.lastFrame = time
    try {
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }
      context.drawImage(video, 0, 0)
      const [qr] = await readBarcodes(context.getImageData(0, 0, canvas.width, canvas.height), readerOptions)
      if (activeCamera !== session) return
      if (qr) {
        stopCamera('QR leído. Puedes activar la webcam para escanear otro.')
        await verifyInput(() => qr.bytes, session.mode)
        return
      }
    } catch {
      if (activeCamera === session) stopCamera('No se pudo analizar la imagen de la webcam.')
      return
    }
  }
  session.frame = requestAnimationFrame(time => scanFrame(time, session))
}

start.addEventListener('click', async () => {
  const session = { mode: mode.value, lastFrame: 0 }
  activeCamera = session
  showResult('Esperando un QR', 'pending')
  updateControls()
  cameraStatus.textContent = 'Solicitando acceso a la webcam…'
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
    })
    if (activeCamera !== session) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    session.stream = stream
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (activeCamera === session) stopCamera('La webcam se ha desconectado.')
    })
    video.srcObject = stream
    await video.play()
    if (activeCamera !== session) return
    video.hidden = false
    cameraStatus.textContent = 'Acerca el QR a la webcam y mantenlo quieto y enfocado.'
    session.frame = requestAnimationFrame(time => scanFrame(time, session))
  } catch (error) {
    if (activeCamera !== session) return
    const message = error.name === 'NotAllowedError'
      ? 'Permite el acceso a la webcam en los ajustes del navegador y vuelve a intentarlo.'
      : 'No se pudo abrir la webcam. Comprueba que esté disponible.'
    stopCamera(message)
  }
})

stop.addEventListener('click', () => stopCamera('Webcam detenida.'))
window.addEventListener('pagehide', () => {
  stopCamera('Webcam detenida.')
  showResult('Esperando un QR', 'pending')
})

function renderSamples() {
  samples.replaceChildren()
  for (const [kind, label] of [
    ['valid', 'Válido'], ['expired', 'Caducado'],
    ['modified', 'Manipulado'], ['untrusted', 'Firmante desconocido'],
  ]) {
    const path = `/samples/${kind}-${profile.value}.png`
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = path
    link.target = '_blank'
    link.rel = 'noopener'
    link.textContent = label
    const button = document.createElement('button')
    button.className = 'secondary'
    button.textContent = 'Probar'
    button.setAttribute('aria-label', `Probar ejemplo ${label.toLowerCase()}`)
    button.addEventListener('click', () => {
      stopCamera('Webcam detenida.')
      verifyInput(async () => {
        const response = await fetch(path)
        if (!response.ok) throw new Error('Ejemplo no disponible.')
        const [qr] = await readBarcodes(await response.blob(), readerOptions)
        return qr.bytes
      }, 'test')
    })
    item.append(link, button)
    samples.append(item)
  }
  updateControls()
}
profile.addEventListener('change', renderSamples)
renderSamples()
