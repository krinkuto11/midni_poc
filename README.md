# Verificador MiDNI con webcam

Prueba de concepto local. Lee el QR binario con ZXing en el navegador y envía los bytes al proceso Node.js de este ordenador. El servidor comprueba la estructura VDS, la firma ECDSA/SHA-256, la vigencia del certificado incluido en el conjunto de confianza la caducidad del QR en UTC y el estado de revocación del certificado firmante mediante el servicio OCSP de Policía Nacional.

## Arranque

Requiere Node.js 22 o superior, OpenSSL 3 o superior disponible como `openssl` en el PATH, y conexión al [servicio OCSP de Policía Nacional](http://ocsp.policia.es).

```sh
npm ci
npm start
```

Abre [el verificador local](http://127.0.0.1:8787/) en un navegador con acceso a la webcam.

- **MiDNI real.** Selecciona este modo, pulsa **Activar webcam**, concede acceso y muestra a la cámara un QR recién generado en la app MiDNI del móvil.
- **Ejemplo oficial.** Abre la imagen de un ejemplo en otro dispositivo y muéstrala a la webcam. Selecciona **Ejemplo oficial** antes de activar la cámara. Puedes encontrar las mismas imágenes en el manual enlazado abajo, en las páginas 22 a 33.
- **Prueba directa.** El botón **Probar** lee y verifica la imagen local usando el mismo lector y la misma API. Puedes cambiar el perfil y probar los cuatro resultados esperados.

El navegador cierra la webcam al leer un QR o al pulsar **Detener**. Los fotogramas se procesan en memoria en el navegador. Los bytes del QR se procesan en memoria en el servidor local y se descartan tras la petición. La consulta OCSP identifica el certificado firmante y no envía el QR ni los datos del DNI. La respuesta de un QR aceptado muestra todos los campos incluidos en su perfil, como el número de DNI, la foto y, en el perfil de edad, el indicador de mayoría de edad. La foto JPEG 2000 se convierte a PNG en memoria para mostrarla en el navegador. Los datos se muestran en la página hasta el siguiente escaneo o al salir de ella.

## API local

Envía los bytes decodificados del QR con `Content-Type: application/octet-stream`.

```sh
curl -H 'Content-Type: application/octet-stream' --data-binary @qr.bin \
  'http://127.0.0.1:8787/api/v1/identity/midni/verify?mode=test'
```

El modo por defecto es `production`. En modo `test`, `credentialValid` solo se refiere a los certificados de pruebas. Los dos modos usan conjuntos de certificados distintos. Para un QR rechazado, el campo `status` indica el motivo y la respuesta omite `claims`. La API informa de la revocación en `revocationStatus` (`good`, `revoked`, `unknown`, `unavailable` o `not_checked`). Se requiere una respuesta OCSP firmada y vigente con estado `good` para aceptar el QR. `signatureValid` y `expired` valen `null` cuando la comprobación correspondiente no se ha podido realizar.

## Pruebas y alcance

`npm test` decodifica y comprueba 12 QR del manual oficial. Cubre los tres perfiles y los cuatro resultados. Las pruebas automatizadas simulan la respuesta OCSP y usan una fecha fija para que los ejemplos oficiales sigan siendo reproducibles. La aplicación usa el reloj del ordenador y comprueba también el periodo de validez del certificado, que puede acabar antes de la fecha impresa en el QR.

La verificación usa los certificados publicados que se incluyen en `certs/`. Esta versión tiene alcance de demostración local. Quedan fuera la actualización automática de certificados, la detección de reutilización y la verificación de la persona que presenta el QR.

## Fuentes

- **Manual de desarrolladores de MiDNI v1.0.7.** Formato binario del QR, campos de los tres perfiles y verificación de la firma. Los 12 QR del prototipo proceden de las páginas 22 a 33. [Manual oficial](https://www.midni.gob.es/assets/pdf/MiDNI-FormatoQR_v107_sc_PN.pdf) · [Ejemplos oficiales](https://www.midni.gob.es/assets/pdf/MiDNI-FormatoQR_v107_sc_PN.pdf#page=22)
- **OACI, Doc 9303, parte 13.** Especificación del sello digital visible (VDS) y la codificación C40. [Especificación técnica](https://www.icao.int/publications/Documents/9303_p13_cons_en.pdf)
- **Infraestructura de clave pública de la Policía Nacional.** Certificados firmantes de producción y pruebas, certificado intermedio AC DGP 004 y huella de la raíz AC RAIZ DGP 2. [Certificados MiDNI](https://pki.policia.es/cnp/MiDNI/) · [Certificado AC DGP 004](https://pki.policia.es/cnp/certs/AC004.crt) · [Declaración de prácticas de certificación, pág. 28](https://www.policia.es/dpc/CNP_DPC_v.3.3.pdf#page=28)
- **OCSP.** El manual identifica el servicio de revocación de la Policía Nacional. El prototipo usa OpenSSL para consultar el estado del certificado y verificar la respuesta firmada. [Manual MiDNI, sección 2.2.1](https://www.midni.gob.es/assets/pdf/MiDNI-FormatoQR_v107_sc_PN.pdf#page=6) · [Documentación de `openssl ocsp`](https://docs.openssl.org/3.5/man1/openssl-ocsp/)
- **ZXing-WASM.** Lectura de los bytes del QR a partir de la webcam o de una imagen. [Repositorio de ZXing-WASM](https://github.com/Sec-ant/zxing-wasm)
- **jpeg2000 y pngjs.** Decodificación de la foto incluida en el QR y conversión a PNG para mostrarla en el navegador. [Repositorio de jpeg2000](https://github.com/runk/jpeg2000) · [Repositorio de pngjs](https://github.com/pngjs/pngjs)
