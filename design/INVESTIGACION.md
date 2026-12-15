# Investigación R1 — OpenCode Pocket (objetivo 8, ciclo 1)

> Fecha: 2026-12-09. Ejecutada por el orquestador en sesión (los subagentes
> researcher/builder se cortaron por el límite de uso de 5 h del proveedor;
> el usuario ordenó culminar las tareas en curso). Fuentes primarias consultadas
> ese día. Marcas: ✅ primaria verificada · 🟡 indirecta/buena práctica · ⚠️ NO VERIFICADO.

## 1. Autenticación persistente para un cliente HTTP propio (la APK)

- ✅ **Basic auth en toda la API**: usuario siempre `opencode`, contraseña la del
  servidor (docs /cli/web/, sección Authentication; todas las rutas /api/* declaran 401).
- ✅ **Hallazgo clave — pairing canjeable por token**: la descripción oficial de
  `GET /auth/connect/{code}` en el OpenAPI dice literalmente: *"Browsers receive a
  session cookie and a redirect to the web app; requests that accept JSON receive
  a session token to use as the password."* Es decir: la APK escanea el QR de
  `opencode pair` UNA vez, pide el código con `Accept: application/json`, recibe un
  token y lo usa como contraseña Basic para siempre. Sin enlaces que caduquen.
- ✅ `POST /api/pair` crea el código (single-use, short-lived; `expires_in` en la respuesta).
- ✅ Cambiar la contraseña del servidor (`opencode service set password`) cierra
  todas las sesiones firmadas (docs /cli/web/).
- Recomendación: onboarding por QR→token como vía principal; contraseña manual como alternativa.

## 2. Estabilidad de la URL del túnel remoto

- ✅ Docs /cli/web/: *"A device keeps one tunnel, on the relay that created it"* —
  el túnel es por dispositivo y persiste; para cambiar de relay hay que borrarlo antes.
- ⚠️ El comportamiento exacto de la URL entre reinicios del PC/servicio no está
  documentado explícitamente; verificar empíricamente en ciclo 2 (la URL observada
  hoy fue `https://mi-tunel.opentunnel.xyz`).
- ✅ README oficial de OpenTunnel: los nombres de ruta no aparecen en logs públicos
  de certificados → la URL no es adivinable; pero *"anyone you share it with can
  reach the service: it is not authentication"* — la URL sola no da acceso.

## 3. CORS y WebView

- ✅ `opencode service set cors <origen>` permite un cliente web servido desde otro
  origen (docs /cli/web/). Una app Capacitor sirve su UI desde un origen propio
  (p.ej. `https://localhost` en Android); habrá que registrar ese origen en el
  servidor si las llamadas del WebView lo requieren. Verificar en ciclo 2.
- 🟡 El WebView de Android se comporta como un navegador Chromium para cookies y
  orígenes; con Basic auth por cabecera no se depende de cookies.

## 4. Contrato mínimo del chat remoto (extraído del OpenAPI 3.1 oficial)

- ✅ `POST /api/session/{sessionID}/prompt` — body `{ text (requerido), files?, agents?,
  skills?, metadata?, delivery?, resume? }`; `id` opcional hace el reintento idempotente.
- ✅ `GET /api/event` — **SSE** (`text/event-stream`), campos `{ id?, event, data }`
  con `data` = JSON del evento. Filtrable con `?types=` (lista o string).
  Eventos clave verificados en esquemas:
  - `session.text.delta` → `{ sessionID, assistantMessageID, ordinal, delta }` (streaming palabra a palabra).
  - `permission.asked` → `{ id, sessionID, action, resources[], save[], metadata, source, message }`.
  - `session.idle`, `session.status`, `session.execution.*`, `session.tool.*` para estados.
- ✅ `POST /api/session/{sessionID}/permission/{requestID}/reply` — `{ decision:
  "once" | "always" | "reject", message? }` → 204.
- ✅ `GET /api/session/{sessionID}/message` — historial paginado (`limit`, `order`,
  `cursor`, `type`), respuesta `{ data[], cursor }`.
- ✅ `POST /api/session/{sessionID}/interrupt` — `{ interrupted: boolean }`, query `resume`.
- ✅ `GET /api/session` y `POST /api/session` — listar/crear sesiones.

## 5. Push para Android

- 🟡 `PUT /api/experimental/push/device/{deviceID}` registra `{ callbackURL, expiresAt,
  publicKey, platform: "android"|"ios", name, settings }` — esquema de estilo
  web-push (clave pública + callback), pensado para la app oficial. No documentado
  para APKs de terceros.
- Decisión v1: notificaciones con **servicio en primer plano + stream SSE abierto**
  (avisa de permisos con la pantalla apagada). FCM con la app cerrada del todo:
  versión posterior. ⚠️ integración FCM no investigada aún.

## 6. Toolchain Android en Windows (estado del PC verificado por el orquestador)

- Equipo: Windows, JDK 26 (javac 26.0.2), Node v26.12.1, npm 11.20.0, winget 1.29.380,
  sin Android SDK, 134 GB libres. PowerShell con execution policy restrictiva (usar .cmd).
- ✅ Capacitor 9 (docs oficiales de entorno): Node ≥ 24 (cumplido), Android Studio
  ≥ 2026.1.4 + SDK con plataforma API ≥ 26 (última estable API 37); **Android Studio
  instala el JDK adecuado automáticamente** (no hace falta JDK aparte por esa vía).
- 🟡 Vía ligera sin IDE (mejor para build automatizado por agentes): JDK 21
  (p.ej. `EclipseAdoptium.Temurin.21.JDK` por winget) + cmdline-tools de Android
  (ZIP oficial) + `sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.x"`
  + Gradle wrapper. JDK 26 probablemente NO soportado por AGP/Gradle actuales
  (⚠️ no verificado el matriz exacta; por eso JDK 21).
- 🟡 npm 12 bloquea install scripts por defecto (docs Capacitor); aquí npm 11, sin ese problema.
- Recomendación: **Capacitor 9 + UI web propia** (la misma base del prototipo evoluciona
  a app real), vía ligera de toolchain, ~1,5 GB de descargas. Requiere aprobación del usuario.
- Alternativa descartada por costo: Kotlin nativo + Compose (más código para el mismo
  resultado; el prototipo ya es web y se reutiliza casi entero).

## 7. Seguridad de extremo a extremo (requisito duro: solo el usuario accede)

- ✅ **OpenTunnel es un "blind TLS tunnel"** (README oficial): el relay solo lee el
  ClientHello TLS (SNI); el cliente local termina TLS y posee la clave privada;
  el relay nunca ve el plaintext HTTP. Certificados ZeroSSL/ACME con DNS-01.
- ✅ Servidor sin TLS nativo documentado (docs /network/ trata de proxies y certificados
  de salida, no de servir HTTPS) → **LAN sin VPN = Basic auth en claro**. Postura por
  defecto: modo remoto (túnel) siempre que se pueda; LAN con aviso ámbar en la app.
- ✅ Guía oficial de seguridad de Capacitor: nunca embeber secretos en el código;
  tokens/llaves en Keystore/Keychain vía plugin; solo https; CSP estricta en el WebView;
  cuidado con deep links de esquema propio (no enviar secretos por ellos).
- 🟡 Android: Keystore hardware-backed + BiometricPrompt + FLAG_SECURE son las prácticas
  estándar de plataforma (developer.android.com); plugin concreto de secure storage y
  biometría para Capacitor a verificar en ciclo 2 (no se asume ninguno como verificado).
- 🟡 Certificate pinning en WebView es limitado; evaluar plugin HTTP nativo de Capacitor
  en ciclo 2 si se quiere pinning del dominio del túnel.
- Modelo de amenaza y límites honestos: ver DISENO.md §8.5. Punto crítico: quien tenga
  la llave del servidor tiene control total vía agente → la llave solo vive cifrada en
  el teléfono del usuario, y "Cerrar sesión en todos los dispositivos" la rota.

## Recomendación final

Capacitor 9 + UI web (evolución del prototipo) + onboarding QR→token + Keystore +
biometría + FLAG_SECURE + modo remoto por defecto + SSE en primer plano para avisos.
Toolchain: JDK 21 + cmdline-tools + SDK API 37 (instalación pendiente de aprobación).