# OpenCode Pocket — Especificación UX (v1)

> Nombre provisional: **OpenCode Pocket**. App Android cliente del servidor OpenCode que
> corre en el PC del usuario. El código se ejecuta en el PC; el teléfono es el control
> remoto: conversar, ver sesiones y aprobar permisos desde cualquier lugar.
>
> Idioma de la interfaz: **español**, sin jerga técnica. Público: el propio usuario,
> no experto en APIs. Este documento es la especificación que implementa
> `prototipo.html` (prototipo navegable autocontenido, datos falsos).

---

## 1. Principios de diseño

1. **Didáctico primero.** Cada concepto técnico (sesión, permiso, herramienta,
   streaming) se traduce a lenguaje cotidiano en el punto exacto donde aparece.
   Nadie debe saber qué es una API para usar la app. Los textos de estado siempre
   responden a la pregunta *"¿qué está pasando ahora?"*.
2. **Cómodo para una mano.** Navegación inferior (pulgar), acciones principales en
   la mitad baja de la pantalla, objetivos táctiles ≥ 48 dp, tarjetas grandes,
   botones de permiso de ancho completo. Nada crítico en la esquina superior
   contraria al pulgar.
3. **Feedback constante.** Toda acción produce respuesta visible en < 100 ms:
   estados de conexión siempre visibles, animación de escritura durante el
   streaming, vibración háptica cuando llega un permiso, toasts al guardar
   ajustes, banners de reconexión con progreso. Nunca una pantalla "muerta".
4. **Una sola conexión, para siempre.** El dolor central del usuario son los
   enlaces de emparejamiento que caducan a los 5 minutos y son de un solo uso.
   La app guarda la conexión **una vez** y se reconecta sola. El usuario no vuelve
   a ver un enlace de emparejamiento jamás.
5. **Reversible y seguro.** Aprobar un permiso tiene consecuencias visibles e
   inmediatas; "Siempre" se puede deshacer en Ajustes; olvidar la conexión es
   explícito y confirmado. El teléfono nunca ejecuta código.

### Glosario canónico (textos exactos que usa la app)

| Término técnico | Cómo lo dice la app |
|---|---|
| Sesión | "Una conversación o trabajo con el agente. Cada tarea tiene su propia sesión." |
| Permiso | "El agente pide permiso antes de ejecutar comandos o editar archivos en tu PC. Tú decides: Una vez, Siempre o Rechazar." |
| Herramienta | "Una acción que el agente hace por ti: leer archivos, ejecutar comandos, buscar en el proyecto." |
| Streaming | "La respuesta llega palabra a palabra, mientras el agente la escribe. No hace falta esperar al final." |
| Servidor | "El programa OpenCode que corre en tu PC. La app solo le habla; el trabajo ocurre en el PC." |

---

## 2. Modelo de conexión persistente

### 2.1 Onboarding de 3 pasos (una sola vez en la vida de la instalación)

- **Paso 1 — ¿Dónde está tu PC?** Dos tarjetas grandes excluyentes:
  - **LAN (misma Wi-Fi):** "Tu teléfono y tu PC están conectados al mismo Wi-Fi.
    Es la opción más rápida y privada."
  - **Túnel remoto (URL pública):** "Para conectarte desde fuera de casa. Usas
    una dirección pública cifrada (https) que apunta a tu PC."
  - Enlace secundario: "¿Qué es esto?" → hoja con explicación llana de cada modo.
- **Paso 2 — Dirección del servidor.** Dos pestañas:
  - **Pegar URL:** campo grande con ejemplo visible (`http://192.168.1.50:4096`
    en LAN, `https://mi-tunel.ejemplo.dev` en remoto) y botón "Usar dirección de
    ejemplo" para probar sin saber la IP.
  - **Escanear QR:** visor de cámara; el PC muestra el QR en la interfaz web de
    OpenCode y la app lo lee. (En el prototipo el escaneo se simula.)
- **Paso 3 — La llave, una sola vez.** Dos vías (la primera es la recomendada):
  - **Escanear el QR de OpenCode (recomendado):** en el PC se ejecuta
    `opencode pair` y la app lee el QR. El servidor canjea el código por un
    **token de sesión permanente** que se usa como contraseña (verificado en la
    especificación oficial: `/auth/connect/{code}` devuelve un token para
    clientes que aceptan JSON). El usuario no escribe ninguna contraseña.
  - **Contraseña manual:** campo con mostrar/ocultar para quien ya tenga la
    contraseña del servidor configurada.
  - Texto tranquilizador en ambas vías: *"Se guarda cifrada dentro de tu
    teléfono (Android Keystore). No se vuelve a pedir ni se envía a ningún otro
    sitio."*
  Botón **Conectar** → verificación con spinner ("Comprobando la conexión…") →
  pantalla de éxito ("¡Conectado! Tu teléfono recordará esta conexión") →
  configuración de PIN/huella (§8) → Inicio + tour de primera vez.

### 2.2 Almacenamiento seguro (app real)

- URL del servidor, modo (LAN/remoto) y credencial (token del QR o contraseña)
  se cifran con una clave AES-256 generada y custodiada en **Android Keystore**
  (hardware-backed si el dispositivo lo soporta). Nunca en texto plano, nunca
  en logs, nunca en analíticas, nunca en el portapapeles.
- La credencial solo viaja al servidor del usuario (cabecera Basic auth,
  usuario `opencode`). En modo remoto se exige `https`; la app avisa si la URL
  no es cifrada.
- "Olvidar conexión" (Ajustes) borra el material cifrado y vuelve al onboarding.

### 2.3 Auto-reconexión y estado visible

- **Indicador de conexión siempre visible**: píldora en la barra superior con
  punto de color + texto: 🟢 `Conectado · LAN` / 🟢 `Conectado · Remoto`,
  🟡 `Reconectando…`, 🔴 `Sin conexión`. Al tocarla se abre una hoja con el
  detalle (dirección, modo, última conexión) y acciones.
- **Banner de reconexión**: bajo la barra superior, franja ámbar con spinner y
  texto en lenguaje llano: *"Se perdió la conexión con tu PC. Reconectando…
  intento 2 de 3. Tus mensajes guardados siguen visibles."* La app reintenta
  sola con backoff (1 s → 2 s → 5 s → 15 s, indefinido con tope). Al recuperar:
  franja verde breve *"Conexión restablecida"* que se desvanece.
- **Caché offline**: los últimos mensajes de cada sesión se guardan en el
  teléfono. Sin conexión se pueden leer (marcadas como "guardado en tu
  teléfono") pero no enviar; el compositor se deshabilita con explicación.
- Errores con solución sugerida (ver §5.3).

---

## 3. Pantallas

### 3.1 Inicio

- Saludo contextual ("Buenas tardes") + resumen: *"2 sesiones activas ·
  1 esperando tu permiso"*.
- **Tarjetas de sesiones activas**, ordenadas por urgencia (esperando permiso
  primero). Cada tarjeta: título de la tarea, fragmento del último mensaje,
  antigüedad ("hace 2 min") y **chip de estado**:
  - 🔵 **Trabajando** — punto animado; "El agente está escribiendo o usando
    herramientas ahora mismo."
  - 🟠 **Esperando permiso** — pulso suave + vibración háptica al llegar;
    "El agente necesita tu aprobación para continuar."
  - ⚪ **Inactiva** — "Terminó o está esperando tu próximo mensaje."
- Botón principal **＋ Nueva sesión** (lleva al chat vacío con sugerencias).
- Tarjeta didáctica descartable: *"¿Sabías que…? El agente trabaja en tu PC,
  no en tu teléfono. Aquí solo conversas y apruebas."*

### 3.2 Chat (el corazón de la app)

- Cabecera: botón volver, título de la sesión, chip de estado y menú (⋯).
- **Mensajes con streaming**: la respuesta del agente aparece palabra a palabra
  con cursor parpadeante; antes, indicador "El agente está pensando…" con tres
  puntos animados. Texto de estado bajo la cabecera: *"Qué pasa ahora: el
  agente está leyendo archivos de tu proyecto."*
- **Tarjetas de herramientas plegables**, en lenguaje natural:
  - `📖 Leyó 3 archivos` / `⌨️ Ejecutó un comando` / `🔍 Buscó en el proyecto` /
    `✏️ Editó 2 archivos`.
  - Plegadas por defecto (una línea, toque para expandir). Expandidas muestran
    el detalle real (rutas, comando, resultado) con la etiqueta llana
    *"Esto ocurrió en tu PC"*. Las herramientas que requieren permiso se
    distinguen visualmente (borde ámbar).
- **Tarjeta de permiso prominente** (el elemento más importante de la app):
  - Borde ámbar, icono 🛡️, título: **"El agente pide permiso"**.
  - Explicación en lenguaje llano de QUÉ se pide y PARA QUÉ:
    *"Quiere ejecutar un comando en tu PC: `npm test`. Sirve para comprobar que
    los cambios no rompen nada. Es una acción de solo lectura sobre tu
    proyecto."* (la app clasifica: leer / escribir / ejecutar / red y lo dice).
  - Botones grandes (≥ 56 dp de alto): **Una vez** (verde), **Siempre**
    (azul, con nota "podrás deshacerlo en Ajustes"), **Rechazar** (rojo
    contorno).
  - Efecto inmediato y visible: al aprobar, la tarjeta se convierte en
    "✅ Permiso concedido (una vez)" y el agente continúa (streaming); al
    rechazar, "🚫 Permiso rechazado" y el agente responde que buscará otra
    forma. Vibración háptica al aparecer la tarjeta; notificación push si la
    app está en segundo plano.
- Compositor inferior fijo: campo de texto multilínea + botón enviar circular
  (≥ 48 dp), sugerencias de prompts en sesiones nuevas. Deshabilitado sin
  conexión, con texto explicativo.

### 3.3 Sesiones / historial

- Lista completa agrupada por fecha: **Hoy / Ayer / Esta semana / Antes**.
- Buscador por título ("Buscar en tus conversaciones…").
- Cada fila: título, estado, fecha, nº de mensajes; toque → Chat.
- Gesto/acción secundaria: archivar (no borrar; reversible).
- Estado vacío: ver §6.

### 3.4 Ajustes

- **Conexión**: dirección (enmascarada parcialmente), modo, estado;
  acciones "Probar conexión", "Cambiar modo", "Olvidar conexión" (confirmación
  destructiva). Nota de seguridad: "Guardada cifrada en este teléfono
  (Android Keystore)."
- **Apariencia**: tema **Oscuro (por defecto) / Claro / Sistema**; tamaño de
  letra (deslizador 14–20 pt con vista previa en vivo).
- **Notificaciones**: interruptores "Pedidos de permiso" (recomendado, con
  explicación), "Tarea terminada", "Problemas de conexión".
- **Seguridad** (sección propia, ver §8): bloqueo con PIN/huella (interruptor),
  auto-bloqueo (inmediato / 1 min / 5 min), ocultar contenido en capturas y
  apps recientes (FLAG_SECURE), estado de cifrado de la conexión con
  explicación llana, y acción **"Cerrar sesión en todos los dispositivos"**
  (explicada: cambiar la contraseña del servidor expulsa a todos los que la
  usen; la app pedirá escanear un QR nuevo).
- **Permisos 'Siempre' otorgados**: lista reversible (quitar con un toque).
- **Ayuda**: "Repetir el tour", "Glosario" (hoja con los 5 términos canónicos),
  "Acerca de" (versión, qué es OpenCode Pocket, recordatorio de que el código
  se ejecuta en el PC).

---

## 4. Elementos didácticos

1. **Tour guiado de primera vez** (tras el onboarding, saltable, repetible desde
   Ajustes): 5–6 pasos con foco iluminado sobre el elemento real:
   indicador de conexión → tarjetas de sesión y sus estados → navegación
   inferior → botón Nueva sesión → seguridad (PIN/huella y dónde se guarda la
   llave) → (en chat) tarjeta de permiso y compositor. Cada paso: título
   corto + 1–2 frases llanas. Botones "Siguiente" / "Saltar tour".
2. **Glosario con tooltips**: los términos *sesión, permiso, herramienta,
   streaming* aparecen subrayados punteados donde se usan; al tocarlos, popover
   con la definición canónica (§1). También hoja de glosario completa en Ayuda.
3. **Textos de estado "qué está pasando ahora"**: cada pantalla tiene una línea
   de estado en lenguaje natural (chat: "El agente está buscando archivos…";
   reconexión: "Reconectando… intento 2 de 3"; inactiva: "Esperando tu próximo
   mensaje").
4. **Estados de error con solución sugerida** (patrón: qué pasó → por qué →
   qué hacer):
   - *"No encuentro tu PC. ¿Está encendido y con OpenCode abierto? Si estás en
     modo LAN, comprueba que el teléfono usa el mismo Wi-Fi."* → botón
     "Reintentar" + "Cambiar a modo remoto".
   - *"La contraseña no coincide. Vuelve a escribirla; es la que configuraste
     en OpenCode en tu PC."* → campo reenfocado.
   - *"La dirección no responde. Puede haber cambiado la IP de tu PC."* →
     "Escanear QR de nuevo".
   - Sin conexión prolongada: *"Seguimos sin conexión. Puedes leer tus
     mensajes guardados; reconectaremos solos en cuanto tu PC vuelva."*

---

## 5. Comodidad

- **Tema oscuro por defecto** (cuidado de batería OLED y uso nocturno) + claro
  conmutable en Ajustes y conmutador rápido; contraste AA en ambos.
- **Objetivos táctiles ≥ 48 dp** en todo elemento interactivo; botones de
  permiso ≥ 56 dp; separación mínima 8 dp entre objetivos.
- **Navegación inferior** de 3 pestañas (Inicio · Sesiones · Ajustes), siempre
  visible salvo en Chat (pantalla concentrada con volver arriba a la izquierda,
  alcanzable, y compositor abajo).
- **Vibración háptica** al llegar un pedido de permiso (patrón corto doble) y
  confirmación suave al aprobar; desactivable en Ajustes del sistema.
- **Caché offline** de los últimos mensajes por sesión (lectura sin conexión,
  etiquetada "guardado en tu teléfono").
- Animaciones suaves (150–300 ms, ease-out), respetando "reducir movimiento"
  del sistema; transiciones de pantalla por deslizamiento; nada parpadea más
  de 3 veces/segundo.
- Tipografía del sistema, escala ajustable; área segura (notch/gestos)
  respetada con `env(safe-area-inset-*)`.

---

## 6. Mapa de navegación y estados vacíos

```
Onboarding (solo 1ª vez o tras "Olvidar conexión")
  Paso 1: modo (LAN / Remoto)
  Paso 2: URL (pegar / QR)
  Paso 3: contraseña → Conectar → Éxito
        │
        ▼
  [Tour de primera vez]  ← repetible desde Ajustes › Ayuda
        │
        ▼
┌─────────────────────────────────────────────┐
│ App (barra superior + píldora de conexión)  │
│                                             │
│  INICIO ──tarjeta de sesión──▶ CHAT         │
│    │  ＋ Nueva sesión ───────▶ CHAT (vacío) │
│    │                                        │
│  SESIONES ──fila──▶ CHAT                    │
│    │  (buscar, archivar)                    │
│    │                                        │
│  AJUSTES                                    │
│    ├─ Conexión ─ Olvidar ──▶ ONBOARDING     │
│    ├─ Apariencia (tema, letra)              │
│    ├─ Notificaciones                        │
│    ├─ Permisos "Siempre" (reversibles)      │
│    └─ Ayuda ─ Tour / Glosario               │
│                                             │
│  CHAT ──volver──▶ pantalla de origen        │
│    └─ tarjeta de permiso (Una vez/Siempre/  │
│       Rechazar) con efecto inmediato        │
└─────────────────────────────────────────────┘
Capas transversales: banner de reconexión, tooltips de glosario,
hoja de conexión (toque en la píldora), toasts.
```

### Estados vacíos (todos con ilustración simple, texto llano y acción)

| Pantalla | Estado vacío | Texto + acción |
|---|---|---|
| Inicio sin sesiones | 🌱 | "Aún no hay conversaciones. El agente trabaja en tu PC; empieza pidiéndole algo." → **＋ Nueva sesión** |
| Chat nuevo | 💬 | "Escribe tu primera petición. Ejemplos: «Revisa mi proyecto», «Arregla el error del login»." → chips de sugerencia que rellenan el compositor |
| Sesiones sin resultados | 🔍 | "Ninguna conversación coincide con tu búsqueda." → "Limpiar búsqueda" |
| Sin conexión (chat) | 📴 | "Estás viendo mensajes guardados en tu teléfono. Enviaremos cuando vuelva la conexión." → compositor deshabilitado |
| Permisos "Siempre" vacío | 🛡️ | "No has dado permisos permanentes. Los que apruebes con «Siempre» aparecerán aquí y podrás quitarlos." |

---

## 7. Notas de implementación para la APK (fuera del alcance del prototipo)

- Cliente HTTP del servidor OpenCode local (REST + SSE/eventos para streaming);
  el prototipo simula el streaming con temporizadores y datos falsos.
- Keystore: `EncryptedSharedPreferences` / clave AES en AndroidKeyStore.
- Reconexión: backoff exponencial con tope, escucha de cambios de red
  (`ConnectivityManager`), `WorkManager`/foreground service para notificaciones
  de permisos en segundo plano.
- QR: CameraX + ML Kit (o ZXing) — solo en la app real; el prototipo simula el
  escaneo sin cámara ni red.
- El prototipo (`prototipo.html`) es un único archivo autocontenido, sin
  dependencias externas ni llamadas de red, pensado para abrirse con doble
  clic o desde el navegador del celular (mobile-first ~390 px, responsive).

---

## 8. Seguridad por capas (requisito duro: que solo el usuario tenga acceso)

> Principio: cada capa protege de un atacante distinto, y ninguna capa depende
> de que el usuario haga algo bien cada día. La configuración por defecto es la
> más segura que sigue siendo cómoda.

### 8.1 Capa teléfono (si alguien toma el celular)

- **Bloqueo de app con PIN o huella** (BiometricPrompt de Android): se pide al
  abrir la app y al volver desde segundo plano pasado el tiempo de
  auto-bloqueo (inmediato / 1 min / 5 min; por defecto 1 min). Sin desbloqueo
  no se ve ningún mensaje ni sesión.
- **Android Keystore**: la llave de conexión (token del QR o contraseña) vive
  cifrada con una clave AES-256 que nunca sale del hardware seguro del
  teléfono. No hay texto plano en disco, logs, portapapeles ni analíticas.
- **FLAG_SECURE**: el contenido de la app no aparece en capturas de pantalla,
  grabaciones ni en la miniatura de apps recientes (interruptor en Ajustes ›
  Seguridad, activado por defecto).
- **Sin secretos en el código de la app** (verificado como buena práctica
  oficial de Capacitor): la APK no contiene ninguna credencial; todo se
  introduce en el onboarding.

### 8.2 Capa transporte (si alguien espía la red)

- **Modo remoto por defecto**: túnel OpenTunnel con TLS terminado en el PC del
  usuario. El relay público solo ve el saludo TLS cifrado; nunca el contenido
  ni la clave privada (arquitectura "blind tunnel" documentada en el repo
  oficial). La URL del túnel no es adivinable (no aparece en logs públicos de
  certificados), pero **la URL no es autenticación**: sin la llave, nadie entra.
- **Modo LAN con aviso**: el servidor OpenCode no ofrece TLS nativo
  documentado; en LAN la autenticación viajaría en claro por la Wi-Fi. La app
  muestra un aviso ámbar con explicación llana y recomienda el modo remoto o
  una VPN (Tailscale/WireGuard) si se quiere LAN desde fuera de casa.
- La app **exige https** en modo remoto y rechaza URLs no cifradas ahí.

### 8.3 Capa servidor (si alguien obtiene la URL)

- **Contraseña/token fuerte**: quien no la tenga recibe 401 en todas las
  rutas. La URL del túnel por sí sola no da acceso.
- **Expulsión global**: cambiar la contraseña del servidor
  (`opencode service set password`) cierra TODAS las sesiones firmadas en
  todos los dispositivos (documentado). La app lo explica en lenguaje llano
  en Ajustes › Seguridad › "Cerrar sesión en todos los dispositivos".
- **Apagado remoto**: `opencode service set remote false` corta el túnel por
  completo cuando no se usa. La app muestra el estado y sugiere apagarlo si
  pasa mucho tiempo sin conexión.
- **Permisos del agente intactos**: aunque alguien entrara, el agente sigue
  pidiendo permiso para ejecutar/editar según la configuración del PC; la app
  nunca auto-aprueba nada.

### 8.4 Pantalla de bloqueo (UX)

- Fondo con el logo, teclado numérico grande (≥ 56 dp), puntos de progreso,
  botón de huella prominente, y texto llano: *"Tu teléfono protege esta app.
  Nadie más puede ver tus conversaciones."*
- En el prototipo: PIN de demostración **1234** (con aviso visible de que es
  demo) y botón "Usar huella" simulado.
- Tras 5 intentos fallidos: espera de 30 s con cuenta atrás visible (sin
  borrar datos; el usuario real puede recuperar con su cuenta del sistema).

### 8.5 Modelo de amenaza resumido (qué protege y qué no)

| Ataque | Protección | Límite honesto |
|---|---|---|
| Teléfono robado bloqueado | PIN/huella + Keystore + FLAG_SECURE | Si el usuario desbloquea el teléfono y deja la app abierta, el auto-bloqueo (1 min) reduce la ventana |
| Espía en la Wi-Fi | TLS del túnel (remoto) | LAN sin VPN va en claro: la app avisa y recomienda remoto |
| Alguien conoce la URL del túnel | Contraseña/token (401 sin ella) | Quien tenga la llave tiene control total vía agente: por eso la llave solo vive en el Keystore del teléfono del usuario |
| Relay del túnel curioso | Blind TLS: el relay nunca ve el plaintext | Confianza en la implementación del cliente (código abierto verificable) |
| Permiso aprobado por error | "Una vez" por defecto visual, "Siempre" reversible en Ajustes | El usuario sigue siendo el aprobador; la app explica cada permiso en lenguaje llano |

### 8.6 Notas de implementación (app real)

- Biometría: `BiometricPrompt` nativo vía plugin Capacitor (a verificar en
  ciclo 2; la guía oficial de seguridad de Capacitor remite a Keystore/
  Keychain y a plugins de la comunidad).
- Almacenamiento cifrado: plugin de secure storage respaldado en
  AndroidKeyStore (candidato a verificar en ciclo 2; NO se asume ningún
  plugin concreto como verificado todavía).
- CSP estricta en el WebView (`default-src 'self'`; solo el origen del
  servidor del usuario en `connect-src`), sin recursos remotos de terceros.
- Certificate pinning del dominio del túnel: deseable; en WebView es limitado,
  se evaluará hacerlo con el plugin HTTP nativo de Capacitor en ciclo 2.
- Notificaciones v1: servicio en primer plano con el stream de eventos abierto
  (la app avisa de permisos aunque la pantalla esté apagada). Push con la app
  totalmente cerrada (FCM) queda para una versión posterior: las rutas push
  del servidor son experimentales y de estilo web-push.
