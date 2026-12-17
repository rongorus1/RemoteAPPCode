# OpenCode Pocket

Control remoto para Android de **OpenCode**, el agente de programación que vive en tu PC.
Conversa con el agente, mira lo que hace y aprueba permisos desde el teléfono. La conexión
se configura una sola vez (túnel remoto cifrado o LAN) y la app la recuerda.

Hecho con **Capacitor 9** + **Kotlin/OkHttp**. Build personal, fuera de Play Store.

## ⬇️ Descargar

**[Descargar la última APK](https://github.com/rongorus1/RemoteAPPCode/releases/latest/download/app-debug.apk)**

- Requiere Android 8.0 o superior (`minSdk 26`).
- Es una APK **debug** firmada; al instalarla Android pedirá permitir "instalar apps
  desconocidas" para el navegador o gestor de archivos.
- Las actualizaciones también se descargan desde aquí: la app las comprueba en
  **Ajustes › Actualizaciones** (y una vez al día al arrancar).

## Capturas

| Inicio | Chat con permiso | Ajustes |
|---|---|---|
| ![Inicio](docs/screenshots/01-home.png) | ![Permiso](docs/screenshots/02-permiso.png) | ![Ajustes](docs/screenshots/04-settings.jpg) |

## Qué hace

- Lista las sesiones reales de OpenCode con su estado (Trabajando / Esperando permiso / Inactiva).
- Historial completo y **streaming en vivo** (SSE nativo con OkHttp).
- Tarjetas de permiso con **Una vez / Siempre / Rechazar**.
- **Selector de modelo por sesión** (menú ⋯ del chat): modelos gratuitos de OpenCode y de
  OpenCode Go, con elección opcional del nivel de razonamiento.
- **Notificaciones del dispositivo** para permisos, preguntas del agente, tareas interrumpidas
  o con error y tareas terminadas (permiso de Android 13+ y canales nativos).
- Conexión remota por túnel (`opencode pair --remote`) o manual con token/contraseña.
- Credencial guardada cifrada con **Android Keystore**; PIN/huella y `FLAG_SECURE`.
- **Actualizaciones desde GitHub Releases** con comparación de versión y descarga del APK.

## Estructura del repositorio

```
app/                 Proyecto Capacitor (web + Android)
  www/               UI (módulos ES: app.js, api.js, bridge.js, store.js, demo.js)
  android/           Proyecto Android (Gradle, plugins Kotlin)
  scripts/           smoke.mjs (23 pruebas UI), serve.mjs, copy-vendor.mjs
design/              Prototipo HTML, DISENO.md e INVESTIGACION.md
docs/screenshots/    Capturas usadas en este README
.github/workflows/   CI: compila la APK y publica Releases al etiquetar v*
```

## Compilar en local

Requisitos: Node 24+, JDK 21, Android SDK con `platforms;android-37.2` y
`build-tools;37.0.0`.

```bash
cd app
npm ci
npx cap sync android
cd android
./gradlew assembleDebug        # Windows: gradlew.bat assembleDebug
```

APK: `app/android/app/build/outputs/apk/debug/app-debug.apk`.
Pruebas de UI: `cd app && node scripts/smoke.mjs`.

## Conexión con el PC

1. En el PC: `opencode pair --remote` (enlace + QR) o `opencode service status`.
2. En la app: onboarding → modo remoto/LAN → pega el enlace completo o el token.
3. La app verifica con `GET /api/info` y guarda la credencial cifrada.

## Publicar una actualización

1. Sube `versionCode` y `versionName` en `app/android/app/build.gradle` (y `app/package.json`).
2. Commit y tag: `git tag v1.1.0 && git push origin main --tags`.
3. El workflow compila y adjunta `app-debug.apk` al Release. La app lo detectará y
   ofrecerá la descarga en Ajustes › Actualizaciones.

## Seguridad

- La credencial nunca se escribe en logs ni vuelve a JavaScript.
- El WebView no hace peticiones de red (`connect-src 'none'`): todo pasa por el puente nativo.
- El túnel remoto cifra el transporte; el relay no ve el contenido.
- No se incluyen secretos en el repositorio.
