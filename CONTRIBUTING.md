# Contribuir a OpenCode Pocket

Gracias por tu interés. Este proyecto es una app Android personal construida con
Capacitor 9 + Kotlin/OkHttp para controlar un servidor OpenCode en el PC.

## Antes de empezar

- Busca primero en [Issues](https://github.com/rongorus1/RemoteAPPCode/issues)
  si tu error o propuesta ya existe.
- Para vulnerabilidades, usa el proceso privado de [SECURITY.md](SECURITY.md);
  no abras un issue público.
- Respeta el [Código de conducta](CODE_OF_CONDUCT.md).

## Entorno de desarrollo

Requisitos: Node 24+, JDK 21 y Android SDK con `platforms;android-37.2` y
`build-tools;37.0.0`. En Windows se usa PowerShell y `cmd` para Gradle.

```bash
git clone https://github.com/rongorus1/RemoteAPPCode.git
cd RemoteAPPCode/app
npm ci
npx cap sync android
cd android
./gradlew assembleDebug        # Windows: gradlew.bat assembleDebug
```

APK resultante: `app/android/app/build/outputs/apk/debug/app-debug.apk`.

## Pruebas obligatorias

```bash
cd app
node scripts/smoke.mjs
```

La prueba de humo abre un navegador headless real (CDP) y debe terminar en
**23/23 PASS**, sin errores de consola ni violaciones de CSP. Si cambias la UI,
revisa también las capturas generadas en `app/test-artifacts/`.

## Flujo de trabajo

1. Crea una rama desde `main` con un nombre claro: `fix/...`, `feat/...` o `docs/...`.
2. Haz cambios pequeños y centrados. No mezcles refactors con funcionalidad nueva.
3. Ejecuta el smoke y, si tocas Android nativo, compila `assembleDebug` sin errores.
4. Abre una Pull Request con el formulario `.github/PULL_REQUEST_TEMPLATE.md`.
5. Espera la revisión y que el workflow **Build APK** pase.

`main` está protegida: los PRs necesitan el check **build** en verde y las
conversaciones resueltas; no se permiten force-pushes ni borrado de la rama.
Los administradores pueden publicar directamente cuando haga falta (p. ej. releases).
En PRs de forks o Dependabot, CI compila con una clave debug temporal y omite la
verificación de firma (GitHub no comparte secretos ahí); en `main` y tags sí se exige.

## Convenciones

- UI y documentación orientadas al usuario: español claro y sencillo.
- Código: nombres descriptivos, sin secretos ni endpoints personales en el repo.
- Mantén la CSP estricta (`connect-src 'none'`); toda la red pasa por el puente nativo.
- Nunca guardes tokens en `localStorage`: la conexión va en `SecureStore`.
- Capacitor 9: el trabajo de UI nativo va en `runOnUiThread`; no uses
  `@PluginMethod(mainThread = true)` (no existe en esta versión).
- Actualiza `CHANGELOG.md` cuando tu cambio afecte al usuario.

## Versionado y releases

Solo el mantenedor publica versiones:

1. Sube `versionCode` y `versionName` en `app/android/app/build.gradle`, y la
   versión en `app/package.json` (y `app/www/js/app.js`).
2. Documenta los cambios en `CHANGELOG.md` y `app/README.md`.
3. Crea el tag `vX.Y.Z` y haz push: el workflow compila, verifica la firma y
   adjunta `app-debug.apk` al Release.

No subas keystores, credenciales ni binarios generados a una Pull Request.
