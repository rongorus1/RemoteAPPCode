# Changelog

Todos los cambios notables de OpenCode Pocket se documentan aquí. El formato se
basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto
usa versionado semántico (`vX.Y.Z`).

## [1.4.0] - 2026-12-16

### Añadido
- Notificaciones nativas de Android y permiso `POST_NOTIFICATIONS` (Android 13+).
- Avisos para solicitud de permiso, pregunta del agente (`form.created`), tarea
  interrumpida o con error y tarea terminada; problemas de conexión opcionales.
- Canales «Permisos, preguntas e interrupciones» y «Tareas y conexión», con 5
  interruptores independientes y aviso de prueba.
- Tocar una notificación abre la conversación correspondiente.

### Mejorado
- Ajustes › Notificaciones muestra el estado del permiso y accesos directos a
  ajustes de Android. Smoke ampliado a **23/23 pruebas**.

## [1.3.0] - 2026-12-14

### Añadido
- Selector de modelo por sesión desde el menú ⋯ del chat, con catálogo real
  (`/api/model` + `/api/provider`) y variantes de razonamiento opcionales.
- Recuerdo del último modelo preferido para sesiones nuevas.

## [1.2.0] - 2026-12-14

### Mejorado
- Resincronización al conectar, volver a primer plano y terminar cada ejecución.
- Polling de respaldo cada 15 s en primer plano.
- Estado de sesiones derivado de `time.busy`/`time.idle` y título local cuando
  el servidor aún no tiene título.
- Firma debug explícita para builds de CI instalables sobre la app existente.

## [1.1.0] - 2026-12-14

### Añadido
- Adaptación al contrato real del servidor 2.5.1: mensajes planos, eventos SSE
  con payload en `data`, permisos vía `resources` y creación de sesión envuelta
  en `{data}`.
- Actualizaciones desde GitHub Releases en Ajustes › Actualizaciones y aviso al
  arrancar (máximo una comprobación al día).

### Corregido
- Conversaciones vacías y estados siempre «Inactiva» causados por el formato
  anterior de mensajes y estado del servidor.

## [1.0.0] - 2026-12-13

### Añadido
- App Capacitor 9 con onboarding, conexión remota/LAN y canje de `opencode pair`.
- Lista de sesiones, historial, streaming SSE y tarjetas de permiso.
- Puente nativo OkHttp con Basic auth, vault cifrado con Android Keystore,
  PIN/huella y `FLAG_SECURE`.

[1.4.0]: https://github.com/rongorus1/RemoteAPPCode/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/rongorus1/RemoteAPPCode/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/rongorus1/RemoteAPPCode/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/rongorus1/RemoteAPPCode/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/rongorus1/RemoteAPPCode/releases/tag/v1.0.0
