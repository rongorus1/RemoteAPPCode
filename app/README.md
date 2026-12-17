# OpenCode Pocket — app Android (Capacitor 9)

Control remoto de OpenCode: conversa con el agente que corre en tu PC, mira lo que
hace y aprueba permisos desde el teléfono. La conexión se configura **una sola vez**
(QR/enlace de `opencode pair` → token permanente, o contraseña manual) y la app se
reconecta sola. Sin enlaces que caduquen.

## Compilar la APK

Requisitos (ya instalados en este equipo): JDK 21 (`JAVA_HOME`), Android SDK en
`C:\Android` (`ANDROID_HOME`) con `platforms;android-37.2` y `build-tools;37.0.0`,
Node ≥ 24.

```powershell
cd opencode-pocket/app
npm install
npx.cmd cap sync android
cd android
.\gradlew.bat assembleDebug
```

APK resultante: `android/app/build/outputs/apk/debug/app-debug.apk`.
Cópiala al teléfono (USB/Drive) e instálala (permite orígenes desconocidos solo para
esa instalación). Es una build **debug** de uso personal, no publicada en Play Store.

APK compilada el 2026-12-16: 5.310.495 bytes (5,06 MiB),
`package com.rongorus.opencodepocket`, versión 1.4.0 (versionCode 5), `minSdk 26`, `targetSdk 37`.
SHA-256 local: `85223A056D6DE9CB81D6B73FEC998FA0DA3EFB56ADE68D4A22D3C3F79535D7F6`.
Cambios v1.4.0:
- **Notificaciones del dispositivo**: permiso `POST_NOTIFICATIONS` (Android 13+) pedido en la app
  y estado visible en Ajustes › Notificaciones (con botones para permitir, abrir ajustes de
  Android y enviar un aviso de prueba). Dos canales nativos: «Permisos, preguntas e
  interrupciones» (alta prioridad) y «Tareas y conexión».
- Avisos automáticos para: **solicitud de permiso**, **pregunta del agente** (`form.created`),
  **tarea interrumpida o con error** (`session.execution.interrupted/failed/session.error`) y
  **tarea terminada** (`session.execution.succeeded` / `session.idle`), además de problemas de
  conexión. Tocar la notificación abre la conversación correspondiente.
- Ajustes › Notificaciones con 5 interruptores independientes: permiso, pregunta, interrumpida
  o con error, terminada y conexión. Se conserva toast + vibración con la app abierta.
Cambios v1.3.0:
- **Selector de modelo por sesión**: menú ⋯ del chat → «🧠 Modelo»; lista los modelos de
  los proveedores activados en tu PC (OpenCode API gratuitos y OpenCode Go), con nivel de
  razonamiento (variante) opcional. Usa `POST /api/session/{id}/model` y recuerda el último
  modelo como preferido para sesiones nuevas; en sesiones nuevas lo aplica antes del primer
  mensaje (`POST /api/model` + `/api/provider` para el catálogo).
Cambios v1.2.0:
- Re-sincronización robusta: al reconectar, al volver a primer plano y tras cada
  ejecución (`session.execution.succeeded/failed/interrupted`) se recargan sesiones e
  historial; respaldo de polling cada 15 s en primer plano.
- Estado de sesiones derivado del servidor (`time.busy`/`time.idle`) en cada refresco,
  conservando solo permisos pendientes; título local si el servidor aún no lo tiene.
- El mensaje enviado dispara refresco de lista y la respuesta final se reconstruye del
  servidor aunque se pierdan eventos SSE.
Cambios v1.1.0:
- Historial y eventos adaptados al contrato real 2.5.1 (mensajes planos, SSE con payload
  en `data`, permisos vía `resources`, estado por `time.busy/idle`).
- **Actualizaciones desde GitHub Releases**: Ajustes › Actualizaciones consulta
  `api.github.com/repos/rongorus1/RemoteAPPCode/releases/latest`, compara con la versión
  instalada y abre el APK del último release en el navegador para instalarlo encima.
  La app avisa también al arrancar (máximo una comprobación al día).

## Conectar la app con tu PC

1. En el PC: `opencode service status` (dirección local) o `opencode pair` /
   `opencode pair --remote` (enlace + QR; el remoto crea un túnel cifrado).
2. En la app: onboarding → modo (LAN / remoto) → pega el enlace completo o solo el
   código de `/auth/connect/<code>` → la app lo canjea por un token
   (`GET /auth/connect/{code}` con `Accept: application/json`) y lo usa como
   credencial Basic (usuario `opencode`). Alternativa: contraseña manual del servidor.
3. La app verifica con `GET /api/info` antes de guardar. Remoto exige `https`.

## Modelo de seguridad por capas

- **Teléfono**: llave (token/contraseña) cifrada AES-256-GCM con clave en
  AndroidKeyStore (StrongBox si existe); bloqueo con huella (BiometricPrompt) o PIN
  (PBKDF2 120k iteraciones, salado); FLAG_SECURE activado por defecto (sin capturas
  ni miniatura en apps recientes); `allowBackup=false`.
- **Transporte**: modo remoto por defecto = túnel OpenTunnel (blind TLS: el relay
  nunca ve el plaintext). LAN sin VPN se permite pero la app avisa de que no va
  cifrado (`usesCleartextTraffic` solo para LAN).
- **Servidor**: sin credencial → 401. Cambiar la contraseña del servidor expulsa a
  todos los dispositivos. El agente sigue pidiendo permisos según la config del PC;
  la app nunca auto-aprueba.
- **WebView**: CSP estricta (`connect-src 'none'`: todo el HTTP pasa por el puente
  nativo OkHttp, que sí puede enviar Basic auth y leer el SSE; EventSource de JS no
  admite cabeceras). Sin recursos externos, sin secretos en el código.

## Desviaciones documentadas (con motivo)

- `compileSdkVersion`/`targetSdkVersion` = **37** con la plataforma `platforms;android-37.2`
  y `build-tools;37.0.0`: `androidx.core:core:1.19.1` (dependencia de Capacitor 9.1.1)
  exige compilar contra API 37 o superior. El repositorio de sdkmanager ya publica
  `android-37.0/37.1/37.2` (la nota previa de que no existían quedó obsoleta).
- `@PluginMethod(mainThread = true)` **no existe** en Capacitor 9 (la anotación solo
  acepta `returnType`) y los métodos de plugin corren en un hilo de trabajo: el trabajo
  de UI (`BiometricPrompt`, flags de ventana) se envuelve en `runOnUiThread`.
- OkHttp 4.12.0 explícito en `android/app/build.gradle`: Capacitor 9.1.1 ya no lo
  incluye como dependencia transitiva.
- QR por **pegado de enlace/código** en vez de cámara (v1): mismo canje de token,
  sin permiso de cámara ni dependencia de ML Kit. Cámara queda para v2.
- Revocación de permisos "Siempre" es local en la app (lista reversible); la
  revocación global real se hace cambiando la contraseña en el PC (la app lo explica).
- npm real del equipo es 12.x (la spec decía 11); sin install scripts bloqueados.
- AGP 9 trae Kotlin integrado: los plugins `.kt` compilan sin `kotlin-android`.

## Pendientes (v2)

- Servicio en primer plano para garantizar la recepción de avisos cuando Android suspende
  o mata el proceso de la app (hoy las notificaciones se disparan desde el flujo SSE mientras
  la app sigue viva, incluso en segundo plano).
- Push con la app cerrada (FCM): las rutas push del servidor son experimentales.
- Escaneo de QR con cámara; certificate pinning del dominio del túnel.
- Respuesta a formularios/preguntas (`form.created`) desde la app: hoy se notifica la pregunta,
  pero se responde desde OpenCode en el PC.

## Pruebas

- `node scripts/smoke.mjs`: 23 pruebas en Edge headless real (CDP) sobre `www/`
  servido localmente: onboarding, demo, permisos, streaming, temas, notificaciones
  (5 avisos y persistencia de preferencias), bloqueo PIN, 0 errores de consola y
  0 violaciones CSP. Artefactos en `test-artifacts/`.
- `node scripts/serve.mjs`: servidor estático local para probar la UI en navegador.
