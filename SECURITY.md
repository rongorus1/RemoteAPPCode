# Política de seguridad

## Versiones soportadas

Se mantiene la última versión publicada. Las correcciones se entregan como una
nueva APK; las versiones antiguas no reciben parches.

| Versión | Soporte |
| --- | --- |
| 1.4.x | ✅ Actual |
| ≤ 1.3.x | ❌ Actualiza a la última versión |

La APK se distribuye como **build debug de uso personal**, fuera de Play Store.
Instálala solo desde [Releases oficiales](https://github.com/rongorus1/RemoteAPPCode/releases).

## Reportar una vulnerabilidad

Por favor, **no abras un issue público** para una vulnerabilidad. Usa un
[GitHub Security Advisory privado](https://github.com/rongorus1/RemoteAPPCode/security/advisories/new)
e incluye:

- Versión de la app y de Android afectadas.
- Pasos para reproducir el problema y alcance del impacto.
- Una prueba de concepto mínima, si existe.
- Posible mitigación, si la conoces.

No incluyas tokens, contraseñas, enlaces de pairing ni datos personales.
Se responderá en un plazo razonable (objetivo: 72 horas para el primer contacto)
y se coordinará una fecha de publicación cuando exista una corrección.

## Modelo de seguridad de la app

- La credencial del servidor se guarda cifrada con **AES-256-GCM** y clave en
  **Android Keystore**; nunca se registra en logs ni se devuelve a JavaScript.
- El WebView no hace peticiones de red (`connect-src 'none'`): el HTTP/SSE pasa
  por el puente nativo OkHttp con autenticación Basic.
- El modo remoto usa túnel cifrado; el modo LAN puede ir sin cifrar y la app lo avisa.
- PIN/huella y `FLAG_SECURE` son medidas adicionales del dispositivo.
- Las notificaciones usan `VISIBILITY_PRIVATE`; no deben contener secretos.

## Consideraciones de esta build

- Es una APK **debug**: no representa una configuración de producción.
- La firma debug compartida permite actualizaciones sobre la misma instalación;
  no equivale a una identidad de publicador en Play Store.
- El repositorio no debe contener keystores, tokens, credenciales ni endpoints
  privados. Los secretos de CI viven en GitHub Actions Secrets.
