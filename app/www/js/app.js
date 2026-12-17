"use strict";
/* ============================================================
   OpenCode Pocket — app real (Capacitor 9)
   UI portada del prototipo (design/prototipo.html).
   Dos backends:
     - real: servidor OpenCode del PC vía plugin nativo OpenCodeBridge
     - demo: datos falsos (sin servidor), portado del prototipo
   PIN demo: 1234. La credencial real NUNCA toca localStorage.
   ============================================================ */
import { isNative, OpenCodeBridge, SecureStore, AppLock, Update, DeviceNotifications } from "./bridge.js";
import { loadPrefs, savePrefs, autoLockMs, cache, loadAlways, saveAlways, LS } from "./store.js";
import { OpenCodeClient, exchangePairCode, parsePairLink } from "./api.js";
import { demoSessions, runDemoAgent, demoDecide } from "./demo.js";

const $ = (sel, root) => (root || document).querySelector(sel);
const phone = $("#phone");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const vibrate = p => { try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(p); } catch (e) { /* noop */ } };

/* ---------------- estado ---------------- */
const S = {
  screen: "onboarding", sub: null,
  backend: null,            // "demo" | "real"
  client: null,
  prefs: loadPrefs(),
  conn: "offline", connAttempt: 0,
  mode: "remote", url: "",
  sessions: [], activeId: null, chatRun: 0,
  ob: freshOb(),
  lock: { entry: "", fails: 0, until: 0 },
  always: loadAlways(),
  tourStep: -1,
  bio: { biometric: false, deviceCredential: false, combined: false },
  hasPin: false,
  unlocked: false,
  pinSetup: null,
  appVersion: "1.4.0",
  update: null,
  models: null, providers: null, modelsAt: 0,
  notif: { granted: false, enabled: false, sdk: 0, loaded: false }
};
function freshOb() {
  return { step: 1, mode: "remote", tab: "url", url: "", link: "", keyTab: "pair", key: "", code: "", busy: false, err: "" };
}
let hiddenAt = 0;
let sessionQuery = "";

const GLOSSARY = {
  "sesión": "Una conversación o trabajo con el agente. Cada tarea tiene su propia sesión.",
  "permiso": "El agente pide permiso antes de ejecutar comandos o editar archivos en tu PC. Tú decides: Una vez, Siempre o Rechazar.",
  "herramienta": "Una acción que el agente hace por ti: leer archivos, ejecutar comandos, buscar en el proyecto.",
  "streaming": "La respuesta llega palabra a palabra, mientras el agente la escribe. No hace falta esperar al final.",
  "servidor": "El programa OpenCode que corre en tu PC. La app solo le habla; el trabajo ocurre en el PC."
};
const term = t => `<span class="term" data-term="${t}">${t}</span>`;

const STATUS_META = {
  working:    { cls: "working",    label: "Trabajando",        desc: "El agente está escribiendo o usando herramientas ahora mismo." },
  permission: { cls: "permission", label: "Esperando permiso", desc: "El agente necesita tu aprobación para continuar." },
  idle:       { cls: "idle",       label: "Inactiva",          desc: "Terminó o está esperando tu próximo mensaje." }
};
const statusChip = st => { const m = STATUS_META[st] || STATUS_META.idle; return `<span class="chip ${m.cls}"><span class="dot"></span>${m.label}</span>`; };

/* ---------------- utilidades de UI ---------------- */
function toast(msg) {
  let wrap = $(".toasts", phone);
  if (!wrap) { wrap = document.createElement("div"); wrap.className = "toasts"; phone.appendChild(wrap); }
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  wrap.appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .3s"; setTimeout(() => t.remove(), 320); }, 2600);
}

/* ---------------- notificaciones del dispositivo (Android) ---------------- */
const notifReady = () => isNative && S.notif.granted && S.notif.enabled;
const clipText = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const sessionTitle = sid => { const s = S.sessions.find(x => x.id === sid); return (s && s.title) || "Conversación"; };
let notifAskQueued = false;
let notifAskDone = false;
async function refreshNotifStatus() {
  if (!isNative) { S.notif = { granted: true, enabled: true, sdk: 0, loaded: true }; return S.notif; }
  try {
    const st = await DeviceNotifications.status();
    S.notif = { granted: !!st.granted, enabled: !!st.enabled, sdk: st.sdk || 0, loaded: true };
  } catch (e) {
    S.notif = { granted: false, enabled: false, sdk: 0, loaded: true };
  }
  return S.notif;
}
async function requestDeviceNotifPermission(fromUser) {
  if (!isNative) {
    if (fromUser) toast("Las notificaciones del dispositivo están en la app Android.");
    return false;
  }
  try {
    const st = await DeviceNotifications.requestPermission();
    S.notif = { granted: !!st.granted, enabled: !!st.enabled, sdk: st.sdk || 0, loaded: true };
    const ok = S.notif.granted && S.notif.enabled;
    if (ok) { if (fromUser) toast("🔔 Notificaciones activadas"); }
    else if (fromUser) toast("🔕 Sin permiso de notificaciones. Puedes activarlo en Ajustes de Android.");
    if (S.screen === "settings" && S.sub === "notifications") render();
    return ok;
  } catch (e) {
    if (fromUser) toast("No se pudo pedir el permiso de notificaciones");
    return false;
  }
}
function queueNotifPermissionCheck() {
  if (!isNative || notifAskQueued || notifAskDone) return;
  if (!S.backend || S.screen === "onboarding" || S.screen === "lock") return;
  notifAskQueued = true;
  setTimeout(async () => {
    notifAskQueued = false;
    if (notifAskDone) return;
    notifAskDone = true;
    await refreshNotifStatus();
    if (!notifReady() && !S.prefs.notifAsked) {
      S.prefs.notifAsked = true; savePrefs(S.prefs);
      await requestDeviceNotifPermission(false);
    }
    if (S.screen === "settings" && S.sub === "notifications") render();
  }, 700);
}
function deviceNotify({ key, title, body, sessionId, channel, tag }) {
  if (!notifReady()) return false;
  const t = tag || `ocp:${key}:${sessionId || "global"}`;
  try {
    const p = DeviceNotifications.show({
      id: 1001, tag: t, title, body,
      channel: channel || "alerts", sessionId: sessionId || ""
    });
    if (p && p.then) p.then(r => {
      if (r && r.shown === false && r.reason === "permission") {
        refreshNotifStatus().then(() => { if (S.screen === "settings" && S.sub === "notifications") render(); });
      }
    }).catch(() => {});
    return true;
  } catch (e) { return false; }
}
async function handleOpenedNotification() {
  if (!isNative || S.backend !== "real" || !S.unlocked) return;
  let r = null;
  try { r = await DeviceNotifications.getOpenedSession(); } catch (e) { return; }
  const sid = r && r.sessionId;
  if (!sid) return;
  if (!S.sessions.some(x => x.id === sid)) {
    try { await loadSessions(); } catch (e) { /* seguimos con marcador local */ }
  }
  let s = S.sessions.find(x => x.id === sid);
  if (!s) {
    s = { id: sid, title: "Conversación", status: "idle", ts: Date.now(), snippet: "", msgs: [], isNew: false };
    S.sessions.unshift(s);
  }
  S.activeId = sid; S.screen = "chat"; S.sub = null; render(); loadHistory(s);
}
function sheet(html) {
  closeSheet();
  const ov = document.createElement("div"); ov.className = "overlay"; ov.id = "overlay";
  ov.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  ov.addEventListener("click", e => { if (e.target === ov) closeSheet(); });
  phone.appendChild(ov);
  return ov;
}
function closeSheet() { const ov = $("#overlay"); if (ov) ov.remove(); }
function confirmSheet(title, text, okLabel, onOk, danger) {
  const ov = sheet(`<h3>${esc(title)}</h3><p class="muted small" style="line-height:1.5;margin-bottom:16px">${text}</p>
    <button class="btn ${danger ? "danger" : "primary"}" id="cf-ok">${esc(okLabel)}</button>
    <button class="btn ghost" id="cf-no" style="margin-top:8px">Cancelar</button>`);
  $("#cf-ok", ov).onclick = () => { closeSheet(); onOk(); };
  $("#cf-no", ov).onclick = closeSheet;
}
function glossarySheet(t) {
  sheet(`<h3>📚 ${esc(t.charAt(0).toUpperCase() + t.slice(1))}</h3>
    <p class="small" style="line-height:1.6">${esc(GLOSSARY[t] || "")}</p>
    <button class="btn ghost" style="margin-top:14px" data-close-sheet>Entendido</button>`);
}
document.addEventListener("click", e => {
  if (e.target.closest("[data-close-sheet]")) closeSheet();
  const t = e.target.closest("[data-term]");
  if (t) glossarySheet(t.dataset.term);
});

function applyTheme() {
  let th = S.prefs.theme;
  if (th === "system") th = (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) ? "light" : "dark";
  phone.dataset.theme = th === "light" ? "light" : "dark";
  phone.style.setProperty("--fs", (15 * S.prefs.font) + "px");
}
window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", () => { if (S.prefs.theme === "system") applyTheme(); });

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches";
}
function ageLabel(ts) {
  if (!ts) return "";
  const d = Date.now() - ts;
  if (d < 60000) return "ahora";
  if (d < 3600000) return "hace " + Math.floor(d / 60000) + " min";
  if (d < 86400000) return "hace " + Math.floor(d / 3600000) + " h";
  if (d < 2 * 86400000) return "ayer";
  return "hace " + Math.floor(d / 86400000) + " días";
}
function groupLabel(ts) {
  if (!ts) return "Antes";
  const now = new Date(); const t = new Date(ts);
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = day(now) - day(t);
  if (diff <= 0) return "Hoy";
  if (diff <= 86400000) return "Ayer";
  if (diff <= 6 * 86400000) return "Esta semana";
  return "Antes";
}
const maskUrl = u => String(u || "").replace(/^(https?:\/\/)([^.]{6})[^.]*/, "$1$2…");
const canSend = () => S.backend === "demo" ? (S.conn === "demo" || S.conn === "connected") : S.conn === "connected";

/* ---------------- conexión (píldora + banner) ---------------- */
function connPill() {
  if (S.backend === "demo" && S.conn === "demo")
    return `<button class="connpill demo" id="connpill"><span class="dot"></span>Demo · datos falsos</button>`;
  const map = {
    connected:    { txt: S.mode === "remote" ? "Conectado · Remoto" : "Conectado · LAN", cls: "" },
    connecting:   { txt: "Conectando…", cls: "reconnecting" },
    reconnecting: { txt: "Reconectando…", cls: "reconnecting" },
    offline:      { txt: "Sin conexión", cls: "offline" },
    autherror:    { txt: "Llave no válida", cls: "offline" }
  };
  const m = map[S.conn] || map.offline;
  return `<button class="connpill ${m.cls}" id="connpill"><span class="dot"></span>${m.txt}</button>`;
}
function connBanner() {
  if (S.conn === "connecting")
    return `<div class="banner warn"><span class="spinner"></span><span>Conectando con tu PC…</span></div>`;
  if (S.conn === "reconnecting")
    return `<div class="banner warn"><span class="spinner"></span><span>Se perdió la conexión con tu PC. Reconectando… <b>intento ${S.connAttempt}</b>. Tus mensajes guardados siguen visibles.</span></div>`;
  if (S.conn === "offline")
    return `<div class="banner bad">📴 Sin conexión. Puedes leer tus mensajes guardados; reconectaremos solos en cuanto tu PC vuelva.</div>`;
  if (S.conn === "autherror")
    return `<div class="banner bad">🔑 La llave guardada ya no es válida (puede que cambiaras la contraseña en tu PC). Ve a Ajustes › Conexión y configura de nuevo.</div>`;
  return "";
}
function setConn(state, attempt) {
  const prev = S.conn;
  const wasDisconnected = prev === "reconnecting" || prev === "connecting";
  S.conn = state; S.connAttempt = attempt || 0;
  patchConn();
  if (wasDisconnected && state === "connected") {
    const b = $("#connbanner");
    if (b) {
      b.innerHTML = `<div class="banner good" id="restored">✅ Conexión restablecida</div>`;
      setTimeout(() => { const x = $("#restored"); if (x) { x.style.opacity = "0"; x.style.transition = "opacity .5s"; setTimeout(() => { x.remove(); patchConn(); }, 520); } }, 2000);
    }
    toast("Conexión restablecida");
  }
  // Al conectar (primera vez o tras reconectar) resincronizar con el servidor:
  // sesiones + historial de la conversación abierta (por si se perdieron eventos).
  if (state === "connected" && prev !== "connected" && S.backend === "real") {
    loadSessions().catch(() => {});
    ensureModels(false).catch(() => {});
    const open = S.sessions.find(x => x.id === S.activeId);
    if (open && S.screen === "chat" && S.unlocked) loadHistory(open);
  }
  if (state === "autherror") toast("🔑 La llave ya no es válida. Configura la conexión de nuevo.");
  else if (state === "offline" && prev === "connected" && S.prefs.notifConn) {
    toast("📴 Se perdió la conexión con tu PC");
    deviceNotify({ key: "conn", title: "📴 Se perdió la conexión", body: "No se encuentra tu PC. La app seguirá intentando reconectar.", channel: "done", tag: "ocp:conn" });
  }
}
function patchConn() {
  const pill = $("#connpill"); if (pill) pill.outerHTML = connPill();
  const np = $("#connpill"); if (np) np.onclick = connectionSheet;
  const b = $("#connbanner"); if (b) b.innerHTML = connBanner();
  if (S.screen === "chat") {
    const s = S.sessions.find(x => x.id === S.activeId);
    const ta = $("#composer"); const sb = $("#sendbtn");
    const ok = canSend();
    if (ta) { ta.disabled = !ok; ta.placeholder = ok ? "Escribe tu petición…" : "Sin conexión: no se puede enviar"; }
    if (sb) sb.disabled = !ok;
    const sl = $("#statusline"); if (sl && s) sl.innerHTML = chatStatusText(s);
  }
}
function connectionSheet() {
  const secure = S.mode === "remote";
  const isDemo = S.backend === "demo";
  const ov = sheet(`
    <h3>🔗 Tu conexión</h3>
    <div class="card" style="margin-bottom:12px">
      <div class="spread"><span class="muted small">Modo</span><b class="small">${isDemo ? "Demo (datos falsos)" : S.mode === "remote" ? "Túnel remoto" : "LAN (misma Wi-Fi)"}</b></div>
      <div class="divider"></div>
      <div class="spread"><span class="muted small">Dirección</span><b class="small">${esc(isDemo ? "—" : maskUrl(S.url))}</b></div>
      <div class="divider"></div>
      <div class="spread"><span class="muted small">Estado</span><b class="small">${S.conn === "connected" || S.conn === "demo" ? "🟢 Conectado" : S.conn === "reconnecting" || S.conn === "connecting" ? "🟡 Reconectando" : "🔴 Sin conexión"}</b></div>
    </div>
    <div class="banner ${secure || isDemo ? "good" : "warn"}" style="margin:0 0 14px">
      ${isDemo ? "🧪 Modo demo: nada de esto sale de tu teléfono." : secure ? "🔒 Cifrado de extremo a extremo: nadie en medio puede leer tus mensajes." : "⚠️ En LAN sin VPN la conexión no va cifrada. Recomendado: modo remoto."}
    </div>
    <button class="btn" id="cs-test">Probar conexión</button>
    ${isDemo ? `<button class="btn" style="margin-top:8px" id="cs-drop">Simular caída (demo)</button>
    <button class="btn" style="margin-top:8px" id="cs-offline">${S.conn === "offline" ? "Volver a conectar (demo)" : "Simular sin conexión (demo)"}</button>` : ""}
    <button class="btn danger" style="margin-top:8px" id="cs-forget">${isDemo ? "Salir del modo demo" : "Olvidar conexión"}</button>`);
  $("#cs-test", ov).onclick = async () => {
    closeSheet();
    if (isDemo) { toast(S.conn === "offline" ? "⚠️ Ahora mismo no hay conexión (demo)" : "✅ Tu PC responde correctamente (demo)"); return; }
    try { await S.client.verify(); toast("✅ Tu PC responde correctamente"); }
    catch (e) { toast(e.code === "auth" ? "🔑 La llave no coincide" : "⚠️ No encuentro tu PC. ¿Está encendido y con OpenCode abierto?"); }
  };
  if (isDemo) {
    $("#cs-drop", ov).onclick = simulateDrop;
    $("#cs-offline", ov).onclick = () => {
      closeSheet();
      S.conn = S.conn === "offline" ? "demo" : "offline";
      render();
      toast(S.conn === "offline" ? "Modo sin conexión (demo)" : "Conexión restablecida (demo)");
    };
  }
  $("#cs-forget", ov).onclick = () => confirmSheet(
    isDemo ? "¿Salir del modo demo?" : "¿Olvidar esta conexión?",
    isDemo ? "Volverás a la pantalla de configuración. No hay datos reales que borrar."
           : "Se borrará la llave guardada en este teléfono y volverás a la pantalla de configuración. Tus conversaciones en el PC no se tocan.",
    isDemo ? "Salir del demo" : "Olvidar conexión", doForget, true);
}
let reconnTimer = null;
function simulateDrop() {
  closeSheet();
  S.conn = "reconnecting"; render();
  let n = 1;
  const tick = () => {
    if (n >= 3) {
      S.conn = "demo"; render();
      toast("Conexión restablecida (demo)");
      return;
    }
    n++; S.connAttempt = n; patchConn();
    reconnTimer = setTimeout(tick, 1400);
  };
  S.connAttempt = 1;
  reconnTimer = setTimeout(tick, 1400);
}
function doForget() {
  if (S.client) { S.client.stop(); S.client = null; }
  if (isNative) {
    SecureStore.remove({ key: "connection" }).catch(() => {});
    DeviceNotifications.cancelAll().catch(() => {});
  }
  cache.clearAll();
  S.prefs.onboarded = false; S.prefs.demo = false; savePrefs(S.prefs);
  S.backend = null; S.sessions = []; S.activeId = null; S.url = "";
  S.ob = freshOb(); S.unlocked = false;
  S.screen = "onboarding"; S.sub = null; render();
}

/* ---------------- render principal ---------------- */
function render() {
  applyTheme();
  let html = "";
  if (!S.backend || S.screen === "onboarding") html = viewOnboarding();
  else if (S.screen === "lock") html = viewLock();
  else if (S.screen === "home") html = viewHome();
  else if (S.screen === "sessions") html = viewSessions();
  else if (S.screen === "settings") html = viewSettings();
  else if (S.screen === "chat") html = viewChat();
  else html = viewHome();
  phone.innerHTML = html;
  bindCommon();
  if (!S.backend || S.screen === "onboarding") bindOnboarding();
  else if (S.screen === "lock") bindLock();
  else if (S.screen === "home") bindHome();
  else if (S.screen === "sessions") bindSessions();
  else if (S.screen === "settings") bindSettings();
  else if (S.screen === "chat") bindChat();
  if (S.screen === "home" && S.backend && S.tourStep >= 0) drawTour();
  if (isNative) queueNotifPermissionCheck();
}
function bindCommon() {
  const pill = $("#connpill"); if (pill) pill.onclick = connectionSheet;
  document.querySelectorAll("[data-nav]").forEach(b => b.onclick = () => { S.screen = b.dataset.nav; S.sub = null; render(); });
  document.querySelectorAll("[data-back]").forEach(b => b.onclick = () => { S.sub = null; S.screen = b.dataset.back; render(); });
}
function bottomNav(active) {
  const items = [["home", "🏠", "Inicio"], ["sessions", "💬", "Sesiones"], ["settings", "⚙️", "Ajustes"]];
  return `<nav class="bottomnav">${items.map(([id, ico, label]) =>
    `<button data-nav="${id}" class="${active === id ? "active" : ""}"><span class="ico">${ico}</span>${label}</button>`).join("")}</nav>`;
}
function topbar(title) {
  return `<div class="topbar"><h1>${title}</h1>${connPill()}</div><div id="connbanner">${connBanner()}</div>`;
}

/* ---------------- bloqueo ---------------- */
function viewLock() {
  const L = S.lock;
  const lockedOut = L.until > Date.now();
  const secs = Math.ceil((L.until - Date.now()) / 1000);
  const demo = S.backend === "demo";
  const showPad = demo || S.hasPin;
  const showBio = demo || S.bio.biometric || S.bio.deviceCredential || S.bio.combined;
  return `<div class="screen">
    <div class="demo-ribbon">${demo ? "Modo demo · datos falsos · PIN demo: 1234" : "Protegido · solo tú puedes abrir esta app"}</div>
    <div class="lockwrap">
      <div class="locklogo">🤖</div>
      <b style="font-size:1.2em">OpenCode Pocket</b>
      <p class="muted small" style="text-align:center;max-width:280px;line-height:1.5">Tu teléfono protege esta app. Nadie más puede ver tus conversaciones.</p>
      ${showPad ? `
      <div class="pindots" id="pindots">${[0, 1, 2, 3].map(i => `<span class="${i < L.entry.length ? "on" : ""}"></span>`).join("")}</div>
      ${lockedOut
        ? `<p class="small" style="color:var(--amber)">Demasiados intentos. Espera <b id="locksecs">${secs}</b> s.</p>`
        : `<p class="muted tiny">Escribe tu PIN${showBio ? " o usa tu huella" : ""}</p>`}
      <div class="pinpad" id="pinpad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-digit="${n}">${n}</button>`).join("")}
        ${showBio ? `<button class="fn" data-act="bio">👆 Huella</button>` : `<button class="fn" data-act="noop"></button>`}
        <button data-digit="0">0</button>
        <button class="fn" data-act="del">⌫ Borrar</button>
      </div>
      ${L.fails > 0 && !lockedOut ? `<p class="tiny" style="color:var(--red)">PIN incorrecto (${L.fails}/5)</p>` : ""}`
      : `<div style="margin-top:24px;width:100%;max-width:280px">
          <button class="btn primary" id="lock-bio">👆 Desbloquear con huella / sistema</button>
          <p class="muted tiny" style="margin-top:10px;text-align:center">Usas el bloqueo de tu teléfono (huella, cara o PIN del sistema).</p>
        </div>`}
    </div>
  </div>`;
}
function bindLock() {
  const pad = $("#pinpad");
  if (pad) {
    pad.querySelectorAll("[data-digit]").forEach(b => b.onclick = () => pinDigit(b.dataset.digit));
    const bio = pad.querySelector('[data-act="bio"]'); if (bio) bio.onclick = tryBio;
    const del = pad.querySelector('[data-act="del"]'); if (del) del.onclick = () => { S.lock.entry = S.lock.entry.slice(0, -1); refreshPinDots(); };
  }
  const bigBio = $("#lock-bio"); if (bigBio) bigBio.onclick = tryBio;
}
function refreshPinDots() {
  const d = $("#pindots"); if (!d) return;
  [...d.children].forEach((sp, i) => sp.classList.toggle("on", i < S.lock.entry.length));
}
async function pinDigit(n) {
  const L = S.lock;
  if (L.until > Date.now()) return;
  if (L.entry.length >= 4) return;
  L.entry += n; refreshPinDots(); vibrate(12);
  if (L.entry.length === 4) {
    const pin = L.entry;
    await sleep(160);
    let ok = false;
    if (S.backend === "demo") ok = pin === "1234";
    else {
      try { const r = await AppLock.verifyPin({ pin }); ok = !!(r && r.ok); }
      catch (e) { ok = false; }
    }
    L.entry = "";
    if (ok) { L.fails = 0; unlock(); }
    else {
      L.fails++;
      const w = $(".lockwrap"); if (w) { w.classList.add("shake"); setTimeout(() => w.classList.remove("shake"), 350); }
      vibrate([40, 60, 40]);
      if (L.fails >= 5) { L.until = Date.now() + 30000; L.fails = 0; render(); startLockCountdown(); }
      else render();
    }
  }
}
function startLockCountdown() {
  const iv = setInterval(() => {
    const el = $("#locksecs");
    if (!el) { clearInterval(iv); return; }
    const left = Math.ceil((S.lock.until - Date.now()) / 1000);
    if (left <= 0) { clearInterval(iv); render(); }
    else el.textContent = left;
  }, 500);
}
async function tryBio() {
  if (S.lock.until > Date.now()) return;
  if (S.backend === "demo") {
    toast("Leyendo huella… (demo)");
    await sleep(800);
    S.lock.entry = ""; S.lock.fails = 0; unlock();
    return;
  }
  try {
    await AppLock.authenticate({ title: "Desbloquea OpenCode Pocket", subtitle: "Confirma que eres tú para ver tus conversaciones" });
    S.lock.entry = ""; S.lock.fails = 0; unlock();
  } catch (e) {
    // cancelado por el usuario o error: no pasa nada, puede usar el PIN
    if (e && e.code === "auth_error") toast("No se pudo verificar. Prueba de nuevo o usa tu PIN.");
  }
}
function unlock() {
  S.unlocked = true; hiddenAt = 0;
  S.screen = "home"; render();
  if (!S.prefs.tourDone) setTimeout(startTour, 450);
  setTimeout(handleOpenedNotification, 150);
}
function lockNow() {
  S.unlocked = false; S.lock.entry = ""; S.lock.fails = 0;
  S.screen = "lock"; S.sub = null; render();
}

/* ---------------- onboarding ---------------- */
function viewOnboarding() {
  const ob = S.ob;
  const demo = !isNative;
  const steps = `<div class="steps">${[1, 2, 3, 4].map(i => `<span class="${i <= ob.step ? "on" : ""}"></span>`).join("")}</div>`;
  let body = "";
  if (ob.step === 1) {
    body = `<div class="content">
      <h2 style="margin:10px 0 6px">¿Dónde está tu PC?</h2>
      <p class="muted small" style="margin-bottom:16px;line-height:1.5">Elige cómo se hablarán tu teléfono y tu PC. Podrás cambiarlo luego en Ajustes.</p>
      <div class="modecard ${ob.mode === "lan" ? "sel" : ""}" data-mode="lan">
        <b>📶 LAN — misma Wi-Fi</b>
        <span class="muted small">Tu teléfono y tu PC están conectados al mismo Wi-Fi. Es la opción más rápida. Ojo: sin VPN no va cifrada.</span>
      </div>
      <div class="modecard ${ob.mode === "remote" ? "sel" : ""}" data-mode="remote">
        <b>🌍 Túnel remoto — desde cualquier lugar</b>
        <span class="muted small">Usas una dirección pública cifrada (https) que apunta a tu PC. Recomendado: funciona fuera de casa y va cifrado de extremo a extremo.</span>
      </div>
      <button class="btn ghost" id="ob-what">¿Qué es esto?</button>
      <button class="btn primary" id="ob-next" style="margin-top:6px">Continuar</button>
      <button class="btn ghost" id="ob-demo" style="margin-top:6px">🧪 Probar sin servidor (modo demo)</button>
    </div>`;
  } else if (ob.step === 2) {
    body = `<div class="content">
      <h2 style="margin:10px 0 6px">Dirección del servidor</h2>
      <p class="muted small" style="margin-bottom:14px;line-height:1.5">Es la dirección de OpenCode en tu PC. La ves con <b>opencode service status</b> o en el enlace de <b>opencode pair</b>.</p>
      <div class="tabs">
        <button class="${ob.tab === "url" ? "sel" : ""}" data-tab="url">⌨️ Pegar URL</button>
        <button class="${ob.tab === "link" ? "sel" : ""}" data-tab="link">🔗 Enlace de emparejamiento</button>
      </div>
      ${ob.tab === "url"
        ? `<input class="field" id="ob-url" placeholder="${ob.mode === "lan" ? "http://192.168.1.50:4096" : "https://mi-tunel.opentunnel.xyz"}" value="${esc(ob.url)}">
           <button class="btn ghost" id="ob-example" style="margin-top:8px">Usar dirección de ejemplo</button>
           <button class="btn primary" id="ob-next" style="margin-top:14px">Continuar</button>`
        : `<textarea class="field" id="ob-link" placeholder="Pega aquí el enlace completo que muestra «opencode pair» en tu PC (contiene /auth/connect/…)">${esc(ob.link)}</textarea>
           <p class="tiny muted" style="margin:8px 0 12px;line-height:1.5">En el PC: ejecuta <b>opencode pair</b> y copia el enlace (o el texto del QR). La app extrae la dirección y el código de una sola vez.</p>
           <button class="btn primary" id="ob-uselink">Usar este enlace</button>`}
      ${ob.err ? `<div class="banner bad" style="margin:12px 0 0">${esc(ob.err)}</div>` : ""}
      <button class="btn ghost" id="ob-prev">Atrás</button>
    </div>`;
  } else if (ob.step === 3) {
    body = `<div class="content">
      <h2 style="margin:10px 0 6px">La llave, una sola vez</h2>
      <div class="tabs">
        <button class="${ob.keyTab === "pair" ? "sel" : ""}" data-keytab="pair">🔗 Enlace / QR de pair</button>
        <button class="${ob.keyTab === "manual" ? "sel" : ""}" data-keytab="manual">🔑 Contraseña manual</button>
      </div>
      ${ob.keyTab === "pair"
        ? (ob.code
          ? `<div class="banner good" style="margin:0 0 14px">🔑 Código detectado: <b>${esc(ob.code.slice(0, 6))}…</b> Al conectar, el servidor lo canjeará por un token permanente. No tienes que escribir nada.</div>`
          : `<textarea class="field" id="ob-pair" placeholder="Pega el enlace de «opencode pair» (…/auth/connect/…) o solo el código">${esc(ob.link)}</textarea>
             <p class="tiny muted" style="margin:8px 0 0;line-height:1.5">El código es de un solo uso y caduca en minutos: genera uno nuevo en tu PC si hace falta.</p>`)
        : `<p class="muted small" style="margin-bottom:10px;line-height:1.5">Escribe la contraseña de tu servidor OpenCode (la que configuraste en tu PC).</p>
           <input class="field" id="ob-key" type="password" placeholder="Contraseña del servidor" value="${esc(ob.key)}">`}
      <div class="card" style="margin-top:14px">
        <p class="small" style="line-height:1.6">🔐 <b>Se guarda cifrada dentro de tu teléfono</b> (Android Keystore). No se vuelve a pedir ni se envía a ningún otro sitio. Nunca más verás un enlace que caduca.</p>
      </div>
      ${ob.err ? `<div class="banner bad" style="margin:12px 0 0">${esc(ob.err)}</div>` : ""}
      <button class="btn primary" id="ob-connect" style="margin-top:14px" ${ob.busy ? "disabled" : ""}>${ob.busy ? `<span class="spinner"></span> Comprobando la conexión…` : "Conectar"}</button>
      <button class="btn ghost" id="ob-prev">Atrás</button>
    </div>`;
  } else if (ob.step === 4) {
    const bioOk = isNative && (S.bio.biometric || S.bio.deviceCredential || S.bio.combined);
    body = `<div class="content" style="display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center">
      <div style="font-size:3.4em;margin-bottom:10px">✅</div>
      <h2 style="margin-bottom:8px">¡Conectado!</h2>
      <p class="muted small" style="line-height:1.6;max-width:300px;margin-bottom:20px">Tu teléfono recordará esta conexión para siempre. Se reconectará solo cuando lo necesites.</p>
      <div class="card" style="text-align:left;width:100%">
        <b class="small">🛡️ Último paso: protege la app</b>
        <p class="muted tiny" style="margin:6px 0 12px;line-height:1.5">Configura un PIN o huella para que solo tú puedas abrir OpenCode Pocket, incluso si alguien toma tu teléfono desbloqueado.</p>
        <button class="btn primary" id="ob-pin">Configurar PIN</button>
        ${bioOk ? `<button class="btn" style="margin-top:8px" id="ob-bio">👆 Usar solo la huella / bloqueo del sistema</button>` : ""}
        <button class="btn ghost" id="ob-skipsec" style="margin-top:6px">Ahora no (puedes hacerlo en Ajustes › Seguridad)</button>
      </div>
    </div>`;
  }
  const ribbon = S.backend === "demo" ? "Modo demo · datos falsos · sin conexión real"
    : isNative ? "Configura tu conexión · la llave se guarda cifrada en este teléfono"
    : "Versión web de prueba · sin plugins nativos · modo demo";
  return `<div class="screen">
    <div class="demo-ribbon">${ribbon}</div>
    <div class="topbar"><h1>OpenCode Pocket</h1></div>
    ${steps}${body}
  </div>`;
}
function bindOnboarding() {
  const ob = S.ob;
  document.querySelectorAll("[data-mode]").forEach(c => c.onclick = () => { ob.mode = c.dataset.mode; ob.err = ""; render(); });
  document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { ob.tab = b.dataset.tab; ob.err = ""; render(); });
  document.querySelectorAll("[data-keytab]").forEach(b => b.onclick = () => { ob.keyTab = b.dataset.keytab; ob.err = ""; render(); });
  const next = $("#ob-next"); if (next) next.onclick = () => {
    ob.err = "";
    if (ob.step === 1) { ob.step = 2; render(); return; }
    const inp = $("#ob-url");
    ob.url = inp ? inp.value.trim() : ob.url;
    if (!ob.url) { ob.err = "Escribe la dirección o usa la de ejemplo."; render(); return; }
    const v = validateUrl(ob.url, ob.mode);
    if (v) { ob.err = v; render(); return; }
    // si pegó un enlace de pair en el campo URL, extraer código automáticamente
    const pl = parsePairLink(ob.url);
    if (pl) { ob.code = pl.code; ob.url = pl.baseUrl || ob.url; ob.keyTab = "pair"; }
    ob.step = 3; render();
  };
  const uselink = $("#ob-uselink"); if (uselink) uselink.onclick = () => {
    const ta = $("#ob-link"); ob.link = ta ? ta.value.trim() : ob.link;
    ob.err = "";
    if (S.backend === "demo" || !isNative) {
      // demo: simular lectura del QR
      ob.url = "https://mi-tunel.opentunnel.xyz";
      ob.code = "demo-code"; ob.keyTab = "pair"; ob.step = 3; render();
      toast("Enlace leído (demo): dirección y código obtenidos");
      return;
    }
    const pl = parsePairLink(ob.link);
    if (!pl) { ob.err = "Ese texto no contiene un enlace de emparejamiento (/auth/connect/…). Cópialo completo desde tu PC."; render(); return; }
    if (pl.baseUrl) {
      const v = validateUrl(pl.baseUrl, ob.mode);
      if (v) { ob.err = v; render(); return; }
      ob.url = pl.baseUrl;
    } else if (!ob.url) {
      ob.err = "El enlace no incluye la dirección del servidor. Pégala también en la pestaña «Pegar URL»."; render(); return;
    }
    ob.code = pl.code; ob.keyTab = "pair"; ob.step = 3; render();
    toast("Código de emparejamiento detectado");
  };
  const prev = $("#ob-prev"); if (prev) prev.onclick = () => { ob.err = ""; ob.step = Math.max(1, ob.step - 1); render(); };
  const what = $("#ob-what"); if (what) what.onclick = () => sheet(`
    <h3>¿Qué es esto?</h3>
    <p class="small" style="line-height:1.6;margin-bottom:10px">OpenCode es un agente de programación que vive en tu PC. Esta app es su control remoto: conversas, ves lo que hace y apruebas permisos.</p>
    <p class="small" style="line-height:1.6;margin-bottom:10px"><b>LAN:</b> teléfono y PC en el mismo Wi-Fi. Rápido, pero sin VPN el tráfico no va cifrado.</p>
    <p class="small" style="line-height:1.6"><b>Túnel remoto:</b> una dirección https cifrada de extremo a extremo que llega a tu PC desde cualquier lugar. Es la opción recomendada.</p>
    <button class="btn ghost" style="margin-top:14px" data-close-sheet>Entendido</button>`);
  const ex = $("#ob-example"); if (ex) ex.onclick = () => {
    ob.url = ob.mode === "lan" ? "http://192.168.1.50:4096" : "https://mi-tunel.opentunnel.xyz";
    render(); toast("Dirección de ejemplo cargada (no es un servidor real)");
  };
  const demoBtn = $("#ob-demo"); if (demoBtn) demoBtn.onclick = () => enterDemo(false);
  const pairInput = $("#ob-pair");
  if (pairInput) pairInput.addEventListener("input", () => {
    ob.link = pairInput.value;
    const pl = parsePairLink(pairInput.value);
    if (pl) { ob.code = pl.code; if (pl.baseUrl) ob.url = pl.baseUrl; }
    else ob.code = /^[\w.~-]{6,}$/.test(pairInput.value.trim()) ? pairInput.value.trim() : "";
  });
  const conn = $("#ob-connect"); if (conn) conn.onclick = () => connectAction();
  const pin = $("#ob-pin"); if (pin) pin.onclick = () => {
    if (!isNative || S.backend === "demo") {
      S.prefs.pinEnabled = true; savePrefs(S.prefs);
      toast("PIN configurado (demo: 1234)");
      finishOnboarding();
      return;
    }
    sheetPinSetup(async pin => {
      try {
        await AppLock.setPin({ pin });
        S.hasPin = true; S.prefs.pinEnabled = true; S.prefs.bioOnly = false; savePrefs(S.prefs);
        toast("PIN guardado de forma segura");
        finishOnboarding();
      } catch (e) { toast("No se pudo guardar el PIN: " + (e.message || "error")); }
    });
  };
  const bio = $("#ob-bio"); if (bio) bio.onclick = () => {
    S.prefs.pinEnabled = true; S.prefs.bioOnly = true; savePrefs(S.prefs);
    toast("Usarás el bloqueo de tu teléfono");
    finishOnboarding();
  };
  const skip = $("#ob-skipsec"); if (skip) skip.onclick = () => {
    S.prefs.pinEnabled = false; S.prefs.bioOnly = false; savePrefs(S.prefs);
    finishOnboarding();
  };
}
function validateUrl(url, mode) {
  let u;
  try { u = new URL(url); } catch (e) { return "La dirección no es válida. Ejemplo: http://192.168.1.50:4096"; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "La dirección debe empezar por http:// o https://";
  if (mode === "remote" && u.protocol !== "https:") return "En modo remoto la dirección debe ser https:// (cifrada). Nunca uses http:// fuera de casa.";
  return "";
}
async function connectAction() {
  const ob = S.ob;
  ob.err = "";
  const keyInput = $("#ob-key"); if (keyInput) ob.key = keyInput.value;
  const pairInput = $("#ob-pair");
  if (pairInput && !ob.code) {
    const pl = parsePairLink(pairInput.value);
    if (pl) { ob.code = pl.code; if (pl.baseUrl) ob.url = pl.baseUrl; }
    else if (/^[\w.~-]{6,}$/.test(pairInput.value.trim())) ob.code = pairInput.value.trim();
  }
  if (!ob.url) { ob.err = "Falta la dirección del servidor (paso 2)."; render(); return; }
  const v = validateUrl(ob.url, ob.mode);
  if (v) { ob.err = v; render(); return; }

  if (!isNative) {
    // escritorio sin nativo: solo demo
    ob.busy = true; render();
    await sleep(1200);
    ob.busy = false;
    enterDemo(false);
    return;
  }
  if (ob.keyTab === "pair" && !ob.code) { ob.err = "Pega el enlace de «opencode pair» o el código. Si caducó, genera otro en tu PC."; render(); return; }
  if (ob.keyTab === "manual" && !ob.key) { ob.err = "Escribe la contraseña del servidor."; render(); return; }

  ob.busy = true; render();
  try {
    let credential;
    if (ob.keyTab === "pair") {
      try { credential = await exchangePairCode(ob.url, ob.code); }
      catch (e) {
        if (e.code === "pair") throw new Error("El enlace de emparejamiento no es válido o ya se usó. Genera otro con «opencode pair» en tu PC.");
        if (e.code === "network") throw new Error("No encuentro tu PC. ¿Está encendido, con OpenCode abierto y en la misma red (LAN) o con el túnel activo (remoto)?");
        throw new Error("El servidor respondió con un error al canjear el código. Genera un enlace nuevo con «opencode pair».");
      }
    } else {
      credential = ob.key;
    }
    const client = new OpenCodeClient({ baseUrl: ob.url, credential, onEvent: handleServerEvent, onConn: setConn });
    await client.configure();
    try { await client.verify(); }
    catch (e) {
      if (e.code === "auth") throw new Error("La contraseña no coincide. Vuelve a escribirla; es la que configuraste en OpenCode en tu PC.");
      throw new Error("La dirección no responde. Puede haber cambiado la IP de tu PC o el túnel. Revisa «opencode service status».");
    }
    // verificado: detener el cliente anterior (si se reconfiguraba desde Ajustes)
    // y guardar la nueva conexión cifrada (solo nativo, Keystore)
    if (S.client) S.client.stop();
    await SecureStore.set({ key: "connection", value: JSON.stringify({ baseUrl: ob.url, mode: ob.mode, credential }) });
    S.client = client; S.backend = "real"; S.mode = ob.mode; S.url = ob.url;
    S.prefs.demo = false; S.prefs.onboarded = true; S.prefs.mode = ob.mode; savePrefs(S.prefs);
    ob.busy = false; ob.step = 4; render();
  } catch (e) {
    ob.busy = false;
    ob.err = e.message || "No se pudo conectar.";
    render();
  }
}
function finishOnboarding() {
  S.unlocked = true;
  S.screen = "home"; S.sub = null; render();
  if (!S.prefs.tourDone) setTimeout(startTour, 400);
  if (S.backend === "real" && S.client) {
    loadSessions().catch(() => {});
    S.client.start();
  }
}
function sheetPinSetup(onDone) {
  const st = { stage: 1, first: "", entry: "" };
  const ov = sheet(`
    <h3>🛡️ Crea tu PIN</h3>
    <p class="muted small" id="pinsetup-msg" style="margin-bottom:6px">4 dígitos. Se guarda cifrado en este teléfono; nunca se envía a ningún sitio.</p>
    <div class="pindots" id="pindots" style="justify-content:center">${[0, 1, 2, 3].map(() => `<span></span>`).join("")}</div>
    <div class="pinpad" id="pinpad" style="justify-content:center;margin:0 auto">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-digit="${n}">${n}</button>`).join("")}
      <button class="fn" data-act="cancel">Cancelar</button>
      <button data-digit="0">0</button>
      <button class="fn" data-act="del">⌫</button>
    </div>`);
  const dots = () => { const d = $("#pindots", ov); if (d) [...d.children].forEach((sp, i) => sp.classList.toggle("on", i < st.entry.length)); };
  const finish = () => {
    if (st.stage === 1) {
      st.first = st.entry; st.entry = ""; st.stage = 2;
      $("#pinsetup-msg", ov).textContent = "Repítelo para confirmar.";
      dots();
    } else {
      if (st.entry === st.first) { closeSheet(); onDone(st.entry); }
      else {
        st.entry = ""; st.stage = 1; st.first = "";
        $("#pinsetup-msg", ov).textContent = "No coincidieron. Empieza de nuevo: crea tu PIN de 4 dígitos.";
        dots(); vibrate([40, 60, 40]);
      }
    }
  };
  ov.querySelectorAll("[data-digit]").forEach(b => b.onclick = () => {
    if (st.entry.length >= 4) return;
    st.entry += b.dataset.digit; dots(); vibrate(12);
    if (st.entry.length === 4) setTimeout(finish, 180);
  });
  ov.querySelector('[data-act="del"]').onclick = () => { st.entry = st.entry.slice(0, -1); dots(); };
  ov.querySelector('[data-act="cancel"]').onclick = closeSheet;
}

/* ---------------- modo demo ---------------- */
function enterDemo(resume) {
  S.backend = "demo"; S.conn = "demo";
  S.mode = S.prefs.mode || "remote"; S.url = "";
  S.sessions = demoSessions();
  S.prefs.demo = true; S.prefs.onboarded = true; savePrefs(S.prefs);
  S.hasPin = false;
  S.unlocked = true;
  S.screen = "home"; S.sub = null; render();
  if (!S.prefs.tourDone && !resume) setTimeout(startTour, 400);
  toast(resume ? "Modo demo: datos falsos" : "Modo demo activado: datos falsos, sin servidor");
}

/* ---------------- arranque real ---------------- */
async function startReal(conn, resume) {
  S.backend = "real"; S.mode = conn.mode || "remote"; S.url = conn.baseUrl;
  S.client = new OpenCodeClient({ baseUrl: conn.baseUrl, credential: conn.credential, onEvent: handleServerEvent, onConn: setConn });
  await S.client.configure();
  try { const r = await AppLock.hasPin(); S.hasPin = !!(r && r.has); } catch (e) { S.hasPin = false; }
  if (S.hasPin) { S.prefs.pinEnabled = true; S.prefs.bioOnly = false; }
  else if (S.prefs.bioOnly && (S.bio.biometric || S.bio.deviceCredential || S.bio.combined)) S.prefs.pinEnabled = true;
  else S.prefs.pinEnabled = false;
  savePrefs(S.prefs);
  S.unlocked = !S.prefs.pinEnabled;
  S.screen = S.prefs.pinEnabled ? "lock" : "home";
  // caché offline primero (lectura inmediata sin red)
  const cached = cache.loadSessions();
  if (cached && cached.length) {
    S.sessions = cached.filter(x => !x.demo).map(x => ({ id: x.id, title: x.title, status: x.status === "permission" ? "permission" : "idle", ts: x.ts, snippet: x.snippet || "", msgs: [], isNew: false }));
  }
  render();
  if (!S.prefs.pinEnabled && !S.prefs.tourDone) setTimeout(startTour, 500);
  loadSessions().catch(() => { setConn("offline", 0); });
  S.client.start();
}

/* ---------------- datos reales: sesiones e historial ---------------- */
function mapSession(x) {
  const t = (x.time && (x.time.updated || x.time.created)) || x.updatedAt || x.updated || Date.now();
  const ts = typeof t === "number" ? t : Date.parse(t) || Date.now();
  // v2: el estado se deduce de time.busy vs time.idle (no hay campo status)
  const tm = x.time || {};
  const working = typeof tm.busy === "number" && tm.busy > (tm.idle || 0);
  const model = x.model && x.model.id ? { id: x.model.id, providerID: x.model.providerID || "", variant: x.model.variant || "" } : null;
  return { id: x.id, title: x.title || "", status: working ? "working" : "idle", ts, snippet: "Toca para ver la conversación", msgs: [], isNew: false, model };
}
async function loadSessions() {
  if (!S.client) return;
  const list = await S.client.listSessions();
  const mapped = list.map(mapSession).filter(s => s.id);
  const refresh = [];
  for (const m of mapped) {
    const old = S.sessions.find(x => x.id === m.id);
    if (old) {
      const pendingPerm = old.msgs.some(x => x.kind === "permission" && x.state === "pending");
      // El estado lo manda el servidor (time.busy/idle); solo un permiso pendiente manda sobre él.
      if (pendingPerm) m.status = "permission";
      // terminó mientras no estábamos mirando (o se perdió el evento): refrescar historial
      if (old.status === "working" && m.status === "idle") refresh.push(m.id);
      m.msgs = old.msgs;
      m.snippet = old.snippet !== "Toca para ver la conversación" ? old.snippet : m.snippet;
      if (!m.model && old.model) m.model = old.model;
      // si el servidor aún no tiene título, conservar el título local (p. ej. primer mensaje)
      if (!m.title && old.title) m.title = old.title;
    } else {
      const cm = cache.loadMessages(m.id);
      if (cm && cm.some(x => x.kind === "permission" && x.state === "pending")) m.status = "permission";
    }
    if (!m.title) m.title = "Conversación";
  }
  mapped.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const sig = arr => arr.map(s => [s.id, s.title, s.status, s.ts, s.snippet].join("|")).join(";");
  const changed = sig(mapped) !== sig(S.sessions);
  S.sessions = mapped;
  cache.saveSessions(mapped);
  if (changed && (S.screen === "home" || S.screen === "sessions")) render();
  for (const id of refresh) {
    const s = S.sessions.find(x => x.id === id);
    if (s) loadHistory(s);
  }
}
function toolMeta(name) {
  switch (String(name || "").toLowerCase()) {
    case "read": return { icon: "📖", label: "Leyó archivos" };
    case "bash": case "shell": return { icon: "⌨️", label: "Ejecutó un comando" };
    case "grep": case "glob": case "codesearch": case "list": return { icon: "🔍", label: "Buscó en el proyecto" };
    case "edit": case "write": case "patch": case "multiedit": return { icon: "✏️", label: "Editó archivos" };
    case "webfetch": case "websearch": return { icon: "🌐", label: "Consultó la web" };
    case "task": return { icon: "🤖", label: "Delegó en otro agente" };
    default: return { icon: "🔧", label: name ? "Usó una herramienta: " + name : "Usó una herramienta" };
  }
}
function detailFromState(state) {
  if (!state) return "";
  if (state.title) return String(state.title);
  const parts = [];
  if (state.input) parts.push(typeof state.input === "string" ? state.input : JSON.stringify(state.input, null, 1));
  if (Array.isArray(state.content)) {
    const txt = state.content.filter(c => c && c.type === "text" && c.text).map(c => c.text).join("\n");
    if (txt) parts.push(txt);
  }
  if (state.error) {
    const e = state.error;
    parts.push(typeof e === "string" ? e : (e.message || e.title || JSON.stringify(e)));
  }
  if (state.output) parts.push(typeof state.output === "string" ? state.output : JSON.stringify(state.output));
  return parts.join("\n→ ").slice(0, 1500);
}
function mapHistory(items) {
  const out = [];
  const arr = Array.isArray(items) ? items : [];
  for (const it of arr) {
    if (!it) continue;
    // Formato v2 (OpenCode >=2): mensaje plano {type, text?, content?}
    const t = it.type;
    if (t === "user") {
      const text = it.text || (it.metadata && it.metadata.displayText) || "";
      if (text) out.push({ kind: "user", text: String(text) });
      continue;
    }
    if (t === "assistant" && Array.isArray(it.content)) {
      for (const part of it.content) {
        if (part.type === "text" && part.text) {
          out.push({ kind: "text", text: String(part.text) });
        } else if (part.type === "tool") {
          const meta = toolMeta(part.name);
          const st = part.state || {};
          const status = st.status === "completed" ? "" : st.status === "running" ? " (en curso)" : st.status === "error" ? " (con error)" : "";
          out.push({ kind: "tool", tid: part.id || "t" + out.length, icon: meta.icon,
            label: meta.label + status,
            detail: detailFromState(st) || String(part.name || ""), note: "Esto ocurrió en tu PC",
            needsPerm: st.status === "pending" });
        }
      }
      continue;
    }
    if (t && t !== "assistant") continue; // synthetic/system/skill/shell/idle: sin burbuja
    // Formato legado {info, parts[]}
    const info = it.info || it;
    const role = info.role;
    const parts = it.parts || info.parts || [];
    let any = false;
    for (const part of parts) {
      if (part.type === "text" && part.text) {
        out.push({ kind: role === "user" ? "user" : "text", text: String(part.text) });
        any = true;
      } else if (part.type === "tool") {
        const meta = toolMeta(part.tool);
        const st = part.state || {};
        out.push({ kind: "tool", tid: part.callID || part.id || "t" + out.length, icon: meta.icon,
          label: meta.label + (st.status === "running" ? " (en curso)" : st.status === "error" ? " (con error)" : ""),
          detail: detailFromState(st) || String(part.tool || ""), note: "Esto ocurrió en tu PC",
          needsPerm: st.status === "pending" });
        any = true;
      }
    }
    if (!any && typeof info.content === "string" && info.content) {
      out.push({ kind: role === "user" ? "user" : "text", text: info.content });
    }
  }
  return out;
}
async function loadHistory(s) {
  if (S.backend !== "real" || !S.client) return;
  const sl = $("#statusline"); if (sl && S.activeId === s.id) sl.innerHTML = "⏳ Cargando mensajes de tu PC…";
  try {
    const items = await S.client.getMessages(s.id);
    const mapped = mapHistory(items);
    // permisos pendientes en el servidor (p. ej. pedidos antes de conectar)
    let perms = [];
    try { perms = await S.client.listPermissions(s.id); } catch (e) { perms = []; }
    const permMsgs = perms.map(permFromRequest).filter(m => m.id);
    // conservar permisos pendientes vivos que aún no estén en el historial ni en la lista
    const pending = s.msgs.filter(m => m.kind === "permission" && m.state === "pending" &&
      !mapped.some(x => x.kind === "permission" && x.id === m.id) &&
      !permMsgs.some(x => x.id === m.id));
    s.msgs = mapped.concat(permMsgs, pending);
    if (s.msgs.some(m => m.kind === "permission" && m.state === "pending")) s.status = "permission";
    const lastText = [...s.msgs].reverse().find(m => m.kind === "text");
    if (lastText) s.snippet = lastText.text.slice(0, 80);
    cache.saveMessages(s.id, s.msgs);
    if (S.activeId === s.id && S.screen === "chat") { render(); }
    else if (S.screen === "home" || S.screen === "sessions") render();
  } catch (e) {
    const cm = cache.loadMessages(s.id);
    if (cm) { s.msgs = cm; if (S.activeId === s.id && S.screen === "chat") render(); toast("📴 Mostrando mensajes guardados en tu teléfono"); }
    else if (sl && S.activeId === s.id) sl.innerHTML = "⚠️ No se pudieron cargar los mensajes. Revisa la conexión.";
  }
}

/* ---------------- eventos del servidor (SSE nativo) ---------------- */
function handleServerEvent(evt) {
  if (!evt || S.backend !== "real") return;
  const d = evt.data;
  const type = (d && typeof d === "object" && d.type) || evt.event || "";
  // v2: el payload va en d.data; el formato antiguo lo ponía en d.properties
  const p = (d && typeof d === "object" && d.data && typeof d.data === "object") ? d.data
    : ((d && typeof d === "object" && d.properties) || d || {});
  const sid = p.sessionID || p.sessionId || p.sessionID;
  switch (type) {
    case "session.text.delta":
      appendDelta(sid, p.assistantMessageID || p.messageID || "live", String(p.delta || ""));
      break;
    case "session.idle":
      finalizeSession(sid, "done");
      syncSessionAfterRun(sid);
      break;
    case "session.status": {
      const st = typeof p.status === "string" ? p.status : (p.status && p.status.type) || "";
      const s = S.sessions.find(x => x.id === sid);
      if (s && st) {
        if (st === "idle") finalizeSession(sid, "done");
        else { s.status = "working"; if (chatOpen(sid)) { setChip("working"); setStatusText("⚙️ Qué pasa ahora: el agente está trabajando en tu PC."); } }
      }
      break;
    }
    case "session.updated": {
      const s = S.sessions.find(x => x.id === sid);
      if (s) {
        if (p.title || (p.info && p.info.title)) s.title = p.title || p.info.title;
        if (p.time && p.time.updated) s.ts = p.time.updated;
        if (S.screen === "home" || S.screen === "sessions") render();
        else if (chatOpen(sid)) { const t = $(".chathead .t b"); if (t) t.textContent = s.title; }
      } else loadSessions().catch(() => {});
      break;
    }
    case "session.deleted": {
      S.sessions = S.sessions.filter(x => x.id !== sid);
      if (S.activeId === sid) { S.screen = "home"; S.activeId = null; }
      render();
      break;
    }
    case "session.renamed": {
      const s = S.sessions.find(x => x.id === sid);
      if (s && p.title) {
        s.title = p.title;
        if (S.screen === "home" || S.screen === "sessions") render();
        else if (chatOpen(sid)) { const t = $(".chathead .t b"); if (t) t.textContent = s.title; }
      }
      break;
    }
    case "session.execution.started": {
      const s = S.sessions.find(x => x.id === sid);
      if (s) {
        s.status = "working";
        if (chatOpen(sid)) { setChip("working"); setStatusText("⚙️ Qué pasa ahora: el agente está trabajando en tu PC."); }
        else if (S.screen === "home" || S.screen === "sessions") render();
      } else {
        loadSessions().catch(() => {});
      }
      break;
    }
    case "session.execution.succeeded":
      finalizeSession(sid, "done");
      syncSessionAfterRun(sid);
      break;
    case "session.execution.failed": {
      const err = p.error || {};
      const detail = typeof err === "string" ? err : (err.message || err.title || (err.data && err.data.message) || "");
      finalizeSession(sid, "failed", detail);
      syncSessionAfterRun(sid);
      break;
    }
    case "session.execution.interrupted":
      finalizeSession(sid, "interrupted", p.reason || "");
      syncSessionAfterRun(sid);
      break;
    case "session.model.selected": {
      const s = S.sessions.find(x => x.id === sid);
      if (s && p.model && p.model.id) {
        s.model = { id: p.model.id, providerID: p.model.providerID || "", variant: p.model.variant || "" };
      }
      break;
    }
    case "session.error": {
      const err = p.error || {};
      const detail = typeof err === "string" ? err : (err.message || err.title || "");
      finalizeSession(sid, "failed", detail);
      syncSessionAfterRun(sid);
      break;
    }
    case "form.created":
    case "question.asked":
      handleQuestionEvent(p);
      break;
    case "permission.asked":
      addPermission(p);
      break;
    case "permission.replied":
      resolvePermissionEvent(p);
      break;
    default:
      if (type.indexOf("session.tool.") === 0) toolEvent(p, type);
      break;
  }
}
const chatOpen = sid => S.screen === "chat" && S.activeId === sid;
function scrollChat() { const l = $("#msglist"); if (l) l.scrollTop = l.scrollHeight; }
function setStatusText(html) { const el = $("#statusline"); if (el) el.innerHTML = html; }
function setChip(st) { const chip = $(".chathead .chip"); if (chip) chip.outerHTML = statusChip(st); }

function appendDelta(sid, mid, delta) {
  const s = S.sessions.find(x => x.id === sid);
  if (!s || !delta) return;
  if (s.status !== "working") { s.status = "working"; if (chatOpen(sid)) setChip("working"); }
  let m = s.msgs.find(x => x.kind === "text" && x.mid === mid);
  if (!m) {
    s.msgs = s.msgs.filter(x => x.kind !== "status");
    m = { kind: "text", mid, text: "" };
    s.msgs.push(m);
  }
  m.text += delta;
  if (chatOpen(sid)) {
    const list = $("#msglist");
    if (list) {
      let el = list.querySelector(`.msg.agent[data-mid="${CSS.escape(mid)}"]`);
      if (!el) { el = document.createElement("div"); el.className = "msg agent"; el.dataset.mid = mid; list.appendChild(el); }
      el.innerHTML = esc(m.text) + '<span class="cursor"></span>';
      scrollChat();
    }
    setStatusText("⚙️ Qué pasa ahora: el agente está escribiendo su respuesta.");
  }
}
function finalizeSession(sid, outcome = "done", detail = "") {
  const s = S.sessions.find(x => x.id === sid);
  if (!s) return;
  const wasWorking = s.status === "working";
  s.status = s.msgs.some(m => m.kind === "permission" && m.state === "pending") ? "permission" : "idle";
  s.msgs = s.msgs.filter(m => m.kind !== "status");
  const lastText = [...s.msgs].reverse().find(m => m.kind === "text");
  if (lastText) s.snippet = lastText.text.slice(0, 80);
  s.ts = Date.now();
  cache.saveMessages(s.id, s.msgs);
  cache.saveSessions(S.sessions);
  if (chatOpen(sid)) {
    refreshMsgList(s);
    setChip(s.status);
    setStatusText(s.status === "permission" ? "🛡️ El agente necesita tu permiso para continuar." : "💬 Esperando tu próximo mensaje.");
  } else if (S.screen === "home" || S.screen === "sessions") render();
  if (!wasWorking || s.status !== "idle") return;
  if (outcome === "interrupted") {
    // Si el usuario acaba de interrumpir desde esta app, no hace falta otra alerta.
    const local = s._interruptingAt && Date.now() - s._interruptingAt < 10000;
    s._interruptingAt = 0;
    if (detail === "user" && local) return;
    if (!S.prefs.notifInterrupted) return;
    const reason = { user: "Interrumpida por el usuario", shutdown: "El PC se apagó o reinició",
      superseded: "Reemplazada por una nueva ejecución", inactivity: "Interrumpida por inactividad" }[detail] || "La ejecución se interrumpió";
    toast("⏹ Tarea interrumpida"); vibrate([30, 60, 30]);
    deviceNotify({ key: "interrupted", title: "⏹ Tarea interrumpida", body: `${sessionTitle(sid)} · ${reason}`, sessionId: sid, channel: "alerts" });
  } else if (outcome === "failed") {
    s._interruptingAt = 0;
    if (!S.prefs.notifInterrupted) return;
    const why = clipText(detail || "El agente reportó un error", 140);
    toast("⚠️ La tarea falló"); vibrate([30, 60, 30]);
    deviceNotify({ key: "failed", title: "⚠️ La tarea falló", body: `${sessionTitle(sid)} · ${why}`, sessionId: sid, channel: "alerts" });
  } else {
    s._interruptingAt = 0;
    if (!S.prefs.notifDone) return;
    toast("✅ Tarea terminada"); vibrate(15);
    deviceNotify({ key: "done", title: "✅ Tarea terminada", body: `${sessionTitle(sid)} · ${lastText ? clipText(lastText.text, 140) : "El agente terminó de trabajar."}`, sessionId: sid, channel: "done" });
  }
}
// Al terminar una ejecución, resincronizar desde el servidor pasado un instante:
// así el texto final aparece aunque se hayan perdido deltas SSE o el evento de cierre.
const syncTimers = new Map();
function syncSessionAfterRun(sid) {
  if (!sid) return;
  if (syncTimers.has(sid)) clearTimeout(syncTimers.get(sid));
  syncTimers.set(sid, setTimeout(() => {
    syncTimers.delete(sid);
    const s = S.sessions.find(x => x.id === sid);
    if (s) loadHistory(s);
    loadSessions().catch(() => {});
  }, 400));
}
function refreshMsgList(s) {
  const list = $("#msglist");
  if (!list) return;
  list.innerHTML = s.msgs.map(renderMsg).join("") + (s.msgs.length === 0 ? emptyChat() : "");
  bindMsgInteractions();
  scrollChat();
}
function permFromRequest(p) {
  const res = Array.isArray(p.resources) ? p.resources.filter(Boolean).map(String) : [];
  const meta = p.metadata || {};
  const action = String(p.action || p.type || meta.type || "other").toLowerCase();
  const cmd = res.length ? res.join(", ")
    : (meta.command || meta.filePath || meta.file || meta.url || p.pattern || p.message || p.title || JSON.stringify(meta).slice(0, 160));
  return { kind: "permission", id: p.id, state: "pending", action, cmd: String(cmd),
    why: String(p.message || p.title || "El agente necesita tu aprobación para continuar."), raw: p };
}
function addPermission(p) {
  const sid = p.sessionID || p.sessionId;
  const s = S.sessions.find(x => x.id === sid);
  if (!s) { loadSessions().catch(() => {}); return; }
  if (!p.id || s.msgs.some(m => m.kind === "permission" && m.id === p.id)) return;
  const perm = permFromRequest(p);
  s.msgs.push(perm);
  s.status = "permission";
  s.snippet = "El agente necesita tu aprobación para continuar";
  s.ts = Date.now();
  cache.saveMessages(s.id, s.msgs);
  if (chatOpen(sid)) {
    const list = $("#msglist");
    if (list) { list.insertAdjacentHTML("beforeend", renderMsg(perm)); bindMsgInteractions(); scrollChat(); }
    setChip("permission");
    setStatusText("🛡️ El agente necesita tu permiso para continuar.");
  } else if (S.screen === "home" || S.screen === "sessions") render();
  if (S.prefs.notifPerm) {
    vibrate([25, 50, 25]); toast("🛡️ El agente pide permiso");
    deviceNotify({
      key: "perm", title: "🛡️ El agente pide permiso",
      body: `${s.title || "Conversación"} · ${clipText(perm.cmd || perm.action, 140)}`,
      sessionId: sid, channel: "alerts"
    });
  }
}
function handleQuestionEvent(p) {
  const form = (p && p.form) || p || {};
  const sid = form.sessionID || p.sessionID || p.sessionId || "";
  const title = String(form.title || p.title || "El agente tiene una pregunta");
  const s = S.sessions.find(x => x.id === sid);
  if (s) {
    s.snippet = "Pregunta: " + title; s.ts = Date.now();
    cache.saveSessions(S.sessions);
    if (S.screen === "home" || S.screen === "sessions") render();
  }
  if (!S.prefs.notifQuestion) return;
  toast("❓ " + clipText(title, 80));
  vibrate([25, 50, 25]);
  deviceNotify({
    key: "question", title: "❓ El agente te pregunta",
    body: `${s ? (s.title || "Conversación") : "Conversación"} · ${clipText(title, 140)}`,
    sessionId: sid, channel: "alerts", tag: `ocp:q:${form.id || sid || "form"}`
  });
}
function resolvePermissionEvent(p) {
  const id = p.id || p.requestID;
  const decision = p.decision || p.reply || "once";
  for (const s of S.sessions) {
    const m = s.msgs.find(x => x.kind === "permission" && x.id === id);
    if (m && m.state === "pending") {
      m.state = decision === "reject" ? "reject" : decision === "always" ? "always" : "once";
      if (!s.msgs.some(x => x.kind === "permission" && x.state === "pending")) s.status = "working";
      cache.saveMessages(s.id, s.msgs);
      if (chatOpen(s.id)) refreshMsgList(s);
      else if (S.screen === "home" || S.screen === "sessions") render();
      return;
    }
  }
}
function toolEvent(p, type) {
  const sid = p.sessionID || p.sessionId;
  const s = S.sessions.find(x => x.id === sid);
  if (!s) return;
  const tid = p.callID || p.callId || p.id || (String(p.name || "t") + "-" + s.msgs.length);
  if (!S.toolNames) S.toolNames = {};
  if (p.name) S.toolNames[tid] = p.name;
  const name = p.name || p.tool || S.toolNames[tid] || "";
  const status = type && type.endsWith(".success") ? "completed"
    : type && type.endsWith(".failed") ? "error" : "running";
  const st = p.state || { status, input: p.input, content: p.content, error: p.error };
  const meta = toolMeta(name);
  const suffix = st.status === "running" ? " (en curso)" : st.status === "error" ? " (con error)" : "";
  let m = s.msgs.find(x => x.kind === "tool" && x.tid === tid);
  if (!m) {
    m = { kind: "tool", tid, icon: meta.icon, label: meta.label + suffix, detail: detailFromState(st), note: "Esto ocurrió en tu PC", needsPerm: st.status === "pending" };
    s.msgs.push(m);
  } else {
    m.label = meta.label + suffix;
    const det = detailFromState(st);
    if (det) m.detail = det;
    m.needsPerm = st.status === "pending";
  }
  s.status = s.msgs.some(x => x.kind === "permission" && x.state === "pending") ? "permission" : "working";
  if (chatOpen(sid)) { refreshMsgList(s); setStatusText("⚙️ Qué pasa ahora: el agente está usando herramientas en tu PC."); }
}

/* ---------------- inicio ---------------- */
function viewHome() {
  const act = S.sessions.filter(s => s.status !== "archived");
  const waiting = act.filter(s => s.status === "permission").length;
  const working = act.filter(s => s.status === "working").length;
  const sorted = [...act].sort((a, b) => {
    const u = x => x.status === "permission" ? 0 : x.status === "working" ? 1 : 2;
    return u(a) - u(b) || (b.ts || 0) - (a.ts || 0);
  });
  return `<div class="screen">
    ${topbar("OpenCode Pocket")}
    <div class="content">
      <p class="muted small" style="margin:6px 2px 2px">${greeting()} 👋</p>
      <p class="small" style="margin:0 2px 14px"><b>${act.length} ${term("sesión")}${act.length === 1 ? "" : "es"}</b> · ${waiting ? `<span style="color:var(--amber)">${waiting} esperando tu ${term("permiso")}</span>` : "ninguna esperando permiso"}${working ? ` · ${working} trabajando` : ""}</p>
      ${!S.prefs.dyk ? `<div class="card didyouknow spread">
        <p class="small" style="line-height:1.5;flex:1">💡 <b>¿Sabías que…?</b> El agente trabaja en tu PC, no en tu teléfono. Aquí solo conversas y apruebas.</p>
        <button class="backbtn" id="dyk-close" aria-label="Descartar">✕</button>
      </div>` : ""}
      ${sorted.length === 0 ? `<div class="empty"><span class="big">🌱</span>Aún no hay conversaciones. El agente trabaja en tu PC; empieza pidiéndole algo.<br><br><button class="btn primary" data-newsession style="max-width:240px;margin:0 auto">＋ Nueva sesión</button></div>` : ""}
      ${sorted.map(s => `<div class="card sessioncard ${s.status === "permission" ? "urgent" : ""}" data-session="${esc(s.id)}">
        <div class="spread" style="margin-bottom:6px"><h3>${esc(s.title)}</h3>${statusChip(s.status)}</div>
        <p class="muted small" style="line-height:1.45;margin-bottom:8px">${esc(s.snippet || "")}</p>
        <span class="tiny muted">${esc(ageLabel(s.ts))}</span>
      </div>`).join("")}
    </div>
    <button class="fab" data-newsession>＋ Nueva sesión</button>
    ${bottomNav("home")}
  </div>`;
}
function bindHome() {
  document.querySelectorAll("[data-session]").forEach(c => c.onclick = () => openSession(c.dataset.session));
  document.querySelectorAll("[data-newsession]").forEach(b => b.onclick = newSession);
  const dyk = $("#dyk-close"); if (dyk) dyk.onclick = e => { e.stopPropagation(); S.prefs.dyk = true; savePrefs(S.prefs); render(); };
}
function openSession(id) {
  S.activeId = id; S.screen = "chat"; S.chatRun++; render();
  const s = S.sessions.find(x => x.id === id);
  if (s && S.backend === "real") {
    if (!s.msgs.length) {
      const cm = cache.loadMessages(id);
      if (cm) { s.msgs = cm; render(); }
    }
    // REST funciona aunque el SSE aún esté reconectando; si falla, loadHistory usa la caché.
    loadHistory(s);
  }
}
function newSession() {
  const id = (S.backend === "real" ? "local-" : "n") + Date.now();
  const dm = S.prefs.defaultModel && S.prefs.defaultModel.id ? { id: S.prefs.defaultModel.id, providerID: S.prefs.defaultModel.providerID, variant: S.prefs.defaultModel.variant || "" } : null;
  S.sessions.unshift({ id, title: "Nueva conversación", status: "idle", ts: Date.now(), snippet: "Esperando tu primera petición", msgs: [], isNew: true, model: dm });
  openSession(id);
}

/* ---------------- modelos (selector por sesión) ---------------- */
const VARIANT_LABEL = { minimal: "Mínimo", low: "Bajo", medium: "Medio", high: "Alto", xhigh: "Muy alto", max: "Máximo", none: "Sin razonamiento" };
const isFreeModel = m => Array.isArray(m && m.cost)
  ? m.cost.every(c => !c || ((!c.input || c.input === 0) && (!c.output || c.output === 0)))
  : !(m && m.cost);
async function ensureModels(force) {
  if (S.backend !== "real" || !S.client) return false;
  if (S.models && !force && Date.now() - S.modelsAt < 300000) return true;
  const [models, providers] = await Promise.all([S.client.listModels(), S.client.listProviders()]);
  const enabled = new Set((providers || []).filter(p => p && p.activation === "enabled").map(p => p.id));
  S.providers = providers || [];
  // Solo proveedores activados en tu PC: OpenCode API (gratis) y OpenCode Go.
  S.models = (models || []).filter(m => m && m.enabled !== false && enabled.has(m.providerID));
  S.modelsAt = Date.now();
  return true;
}
function modelName(ref) {
  if (!ref || !ref.id) return "Predeterminado del servidor";
  const def = (S.models || []).find(x => x.id === ref.id && x.providerID === ref.providerID);
  return (def && def.name) || ref.id;
}
function modelSummary(ref) {
  if (!ref || !ref.id) return "Predeterminado del servidor";
  const v = ref.variant && ref.variant !== "default" ? " · " + (VARIANT_LABEL[ref.variant] || ref.variant) : "";
  return modelName(ref) + v;
}
async function openModelPicker(s) {
  if (S.backend !== "real") { toast("El selector de modelos está disponible con tu servidor OpenCode real."); return; }
  let ov = sheet(`<h3>🧠 Elegir modelo</h3><p class="muted small"><span class="spinner"></span> Cargando modelos de tu PC…</p>`);
  try { await ensureModels(false); }
  catch (e) {
    ov = sheet(`<h3>🧠 Elegir modelo</h3>
      <div class="banner bad" style="margin:0 0 12px">No se pudo cargar la lista de modelos. Revisa la conexión con tu PC.</div>
      <button class="btn" id="mdl-retry">Reintentar</button>
      <button class="btn ghost" style="margin-top:8px" data-close-sheet>Cerrar</button>`);
    const rb = $("#mdl-retry", ov); if (rb) rb.onclick = () => { closeSheet(); openModelPicker(s); };
    return;
  }
  drawModelPicker(s);
}
function drawModelPicker(s) {
  const cur = s.model || null;
  const groups = [];
  const defs = [{ id: "opencode", title: "🆓 Gratis · OpenCode" }, { id: "opencode-go", title: "🚀 OpenCode Go" }];
  for (const d of defs) {
    const list = (S.models || []).filter(m => m.providerID === d.id);
    if (list.length) groups.push({ title: d.title, list });
  }
  const extra = (S.models || []).filter(m => !defs.some(d => d.id === m.providerID));
  if (extra.length) {
    const byProv = {};
    for (const m of extra) (byProv[m.providerID] = byProv[m.providerID] || []).push(m);
    for (const [pid, list] of Object.entries(byProv)) {
      const p = (S.providers || []).find(x => x.id === pid);
      groups.push({ title: "🔌 " + ((p && p.name) || pid), list });
    }
  }
  const row = m => {
    const on = cur && cur.id === m.id && cur.providerID === m.providerID;
    const free = isFreeModel(m);
    const variants = Array.isArray(m.variants) ? m.variants.map(v => v.id || v).filter(v => v && v !== "none") : [];
    const ctx = m.limit && m.limit.context ? Math.round(m.limit.context / 1000) + "k ctx" : "";
    return `<button class="listrow" data-mpick="${esc(m.providerID + "|" + m.id)}" style="width:100%;background:none;border:0;border-bottom:1px solid var(--line);text-align:left;color:inherit;font:inherit">
      <span class="ico">${on ? "✅" : free ? "🆓" : "🧠"}</span>
      <div class="txt"><b>${esc(m.name || m.id)}${on ? " · actual" : ""}</b>
        <span class="tiny muted">${esc(m.id)}${ctx ? " · " + esc(ctx) : ""}${variants.length ? " · " + variants.length + " variantes" : ""}</span></div>
    </button>`;
  };
  const ov = sheet(`<h3>🧠 Elegir modelo</h3>
    <p class="tiny muted" style="margin-bottom:10px;line-height:1.5">Modelo para esta sesión: <b>${esc(s.title)}</b>. Se aplica desde tu próximo mensaje.</p>
    ${groups.map(g => `<div class="grouphead" style="margin-top:6px">${esc(g.title)} <span class="tiny muted">(${g.list.length})</span></div>${g.list.map(row).join("")}`).join("")}
    <div class="row" style="gap:8px;margin-top:14px">
      <button class="btn ghost" id="mdl-refresh" style="flex:1">↻ Actualizar</button>
      <button class="btn ghost" id="mdl-close" style="flex:1">Cerrar</button>
    </div>`);
  $("#mdl-close", ov).onclick = closeSheet;
  const rf = $("#mdl-refresh", ov);
  if (rf) rf.onclick = async () => { closeSheet(); try { await ensureModels(true); drawModelPicker(s); } catch (e) { toast("No se pudo actualizar la lista"); openModelPicker(s); } };
  ov.querySelectorAll("[data-mpick]").forEach(b => b.onclick = () => {
    const parts = b.dataset.mpick.split("|");
    const m = (S.models || []).find(x => x.providerID === parts[0] && x.id === parts[1]);
    if (!m) return;
    const vars = Array.isArray(m.variants) ? m.variants.map(v => v.id || v).filter(Boolean) : [];
    if (vars.length) openVariantPicker(s, m);
    else applyModel(s, m, "");
  });
}
function openVariantPicker(s, m) {
  const cur = s.model;
  const sameModel = cur && cur.id === m.id && cur.providerID === m.providerID;
  const curVariant = sameModel && cur.variant && cur.variant !== "default" ? cur.variant : "";
  const vars = (m.variants || []).map(v => v.id || v).filter(Boolean);
  const vRow = (id, label, sub) => {
    const on = curVariant === id;
    return `<button class="listrow" data-vpick="${esc(id)}" style="width:100%;background:none;border:0;border-bottom:1px solid var(--line);text-align:left;color:inherit;font:inherit">
      <span class="ico">${on ? "✅" : "·"}</span>
      <div class="txt"><b>${esc(label)}</b><span class="tiny muted">${esc(sub)}</span></div>
    </button>`;
  };
  const ov = sheet(`<h3>🧠 ${esc(m.name || m.id)}</h3>
    <p class="tiny muted" style="margin-bottom:8px;line-height:1.5">Nivel de razonamiento para esta sesión.</p>
    ${vRow("", "Automática", "El servidor elige el nivel por defecto")}
    ${vars.map(v => vRow(v, VARIANT_LABEL[v] || v, v)).join("")}
    <button class="btn ghost" style="margin-top:12px" id="var-back">← Otro modelo</button>`);
  $("#var-back", ov).onclick = () => { closeSheet(); drawModelPicker(s); };
  ov.querySelectorAll("[data-vpick]").forEach(b => b.onclick = () => applyModel(s, m, b.dataset.vpick));
}
async function applyModel(s, model, variant) {
  const ref = { id: model.id, providerID: model.providerID };
  if (variant) ref.variant = variant;
  closeSheet();
  const label = (model.name || model.id) + (variant ? " · " + (VARIANT_LABEL[variant] || variant) : "");
  if (S.backend !== "real" || !S.client) { s.model = ref; toast("🧠 " + label); render(); return; }
  if (s.isNew) {
    s.model = ref;
    S.prefs.defaultModel = ref; savePrefs(S.prefs);
    toast("🧠 " + label);
    render();
    return;
  }
  try {
    await S.client.setModel(s.id, ref);
    s.model = ref;
    S.prefs.defaultModel = ref; savePrefs(S.prefs);
    toast("🧠 " + label);
    if (S.screen === "chat" && S.activeId === s.id) render();
  } catch (e) {
    toast("⚠️ No se pudo cambiar el modelo. Revisa la conexión.");
  }
}

/* ---------------- chat ---------------- */
function viewChat() {
  const s = S.sessions.find(x => x.id === S.activeId);
  if (!s) { S.screen = "home"; return viewHome(); }
  const ok = canSend();
  return `<div class="screen">
    <div class="chathead">
      <button class="backbtn" id="chat-back" aria-label="Volver">←</button>
      <div class="t"><b>${esc(s.title)}</b><span class="tiny muted">${s.status === "permission" ? "Necesita tu aprobación" : s.status === "working" ? "El agente está trabajando" : "Esperando tu próximo mensaje"}</span></div>
      ${statusChip(s.status)}
      <button class="backbtn" id="chat-menu" aria-label="Menú">⋯</button>
    </div>
    <div class="statusline" id="statusline">${chatStatusText(s)}</div>
    <div id="connbanner">${connBanner()}</div>
    <div class="msglist" id="msglist">${s.msgs.map(renderMsg).join("")}${s.msgs.length === 0 ? emptyChat() : ""}</div>
    <div class="composer">
      <textarea id="composer" rows="1" placeholder="${ok ? "Escribe tu petición…" : "Sin conexión: no se puede enviar"}" ${ok ? "" : "disabled"}></textarea>
      <button class="sendbtn" id="sendbtn" ${ok ? "" : "disabled"} aria-label="Enviar">➤</button>
    </div>
  </div>`;
}
function emptyChat() {
  return `<div class="empty" style="padding:30px 10px"><span class="big">💬</span>Escribe tu primera petición.<br><span class="tiny">El agente trabajará en tu PC y te pedirá permiso antes de tocar nada.</span>
    <div class="suggest" style="justify-content:center">
      <button data-suggest="Revisa mi proyecto y dime qué mejorarías">Revisa mi proyecto</button>
      <button data-suggest="Arregla el error del login">Arregla el error del login</button>
      <button data-suggest="¿Qué hiciste ayer en el proyecto?">¿Qué hiciste ayer?</button>
    </div></div>`;
}
function chatStatusText(s) {
  if (S.backend === "real" && S.conn !== "connected") return "📴 Estás viendo mensajes guardados en tu teléfono.";
  if (S.conn === "offline") return "📴 Estás viendo mensajes guardados en tu teléfono.";
  if (s.status === "permission") return "🛡️ El agente necesita tu permiso para continuar.";
  if (s.status === "working") return "⚙️ Qué pasa ahora: el agente está trabajando en tu PC.";
  return "💬 Esperando tu próximo mensaje.";
}
function renderMsg(m) {
  if (m.kind === "user") return `<div class="msg user">${esc(m.text)}</div>`;
  if (m.kind === "text") {
    const cached = S.backend === "real" && S.conn !== "connected";
    return `<div class="msg agent" ${m.mid ? `data-mid="${esc(m.mid)}"` : ""}>${esc(m.text)}${cached ? `<div class="cachedlabel">guardado en tu teléfono</div>` : ""}</div>`;
  }
  if (m.kind === "status") return `<div class="msg agent"><span class="thinking"><i></i><i></i><i></i></span> <span class="muted small">${esc(m.text)}</span></div>`;
  if (m.kind === "tool") return `<div class="toolcard ${m.open ? "open" : ""} ${m.needsPerm ? "needsperm" : ""}" data-tool="${esc(m.tid || "")}">
      <div class="head"><span>${m.icon}</span><span>${esc(m.label)}</span><span class="arr">▸</span></div>
      <div class="body"><code>${esc(m.detail || "")}</code><span class="tiny">${esc(m.note || "Esto ocurrió en tu PC")}</span></div>
    </div>`;
  if (m.kind === "permission") return renderPermission(m);
  return "";
}
function renderPermission(m) {
  if (m.state === "pending") {
    const kindTxt = m.action === "execute" || m.action === "bash" ? "Quiere ejecutar un comando en tu PC"
      : m.action === "write" || m.action === "edit" ? "Quiere editar archivos en tu PC"
      : m.action === "read" ? "Quiere leer archivos de tu PC"
      : m.action === "webfetch" || m.action === "network" ? "Quiere consultar la red desde tu PC"
      : "Quiere realizar una acción en tu PC";
    return `<div class="permcard" data-perm="${esc(m.id)}">
      <h4>🛡️ El agente pide ${term("permiso")}</h4>
      <p>${kindTxt}: <code>${esc(m.cmd)}</code></p>
      <p class="muted">${esc(m.why)}</p>
      <div class="actions">
        <button class="btn primary" data-decision="once">Una vez</button>
        <button class="btn blue" data-decision="always">Siempre <span class="tiny" style="font-weight:400">(podrás deshacerlo en Ajustes)</span></button>
        <button class="btn danger" data-decision="reject">Rechazar</button>
      </div>
    </div>`;
  }
  if (m.state === "once" || m.state === "always")
    return `<div class="permcard done"><h4 style="color:var(--accent)">✅ Permiso concedido (${m.state === "once" ? "una vez" : "siempre"})</h4><p class="muted small"><code>${esc(m.cmd)}</code> — el agente continuó su trabajo.</p></div>`;
  return `<div class="permcard rejected"><h4 style="color:var(--red)">🚫 Permiso rechazado</h4><p class="muted small">No se ejecutó nada. El agente buscará otra forma.</p></div>`;
}
function bindChat() {
  const s = S.sessions.find(x => x.id === S.activeId); if (!s) return;
  $("#chat-back").onclick = () => { S.chatRun++; S.screen = "home"; render(); };
  $("#chat-menu").onclick = () => {
    const ov = sheet(`<h3>${esc(s.title)}</h3>
      <button class="btn" id="cm-model">🧠 Modelo: ${esc(modelSummary(s.model))}</button>
      <button class="btn" style="margin-top:8px" id="cm-interrupt">⏹ Interrumpir al agente</button>
      <button class="btn" style="margin-top:8px" id="cm-info">ℹ️ Información de la sesión</button>
      <button class="btn ghost" style="margin-top:8px" data-close-sheet>Cerrar</button>`);
    $("#cm-model", ov).onclick = () => { closeSheet(); openModelPicker(s); };
    $("#cm-interrupt", ov).onclick = async () => {
      closeSheet(); S.chatRun++;
      if (S.backend === "real") {
        s._interruptingAt = Date.now();
        try { await S.client.interrupt(s.id); } catch (e) { s._interruptingAt = 0; toast("No se pudo interrumpir: revisa la conexión"); return; }
      }
      s.status = "idle"; s.snippet = "Interrumpiste al agente";
      s.msgs = s.msgs.filter(m => m.kind !== "status");
      s.msgs.push({ kind: "text", text: "⏹ Interrumpiste al agente. Quedó todo como estaba hasta ese punto." });
      cache.saveMessages(s.id, s.msgs);
      render(); toast("Agente interrumpido");
    };
    $("#cm-info", ov).onclick = () => {
      closeSheet();
      sheet(`<h3>ℹ️ Sobre esta ${term("sesión")}</h3>
        <p class="small muted" style="line-height:1.7">Título: ${esc(s.title)}<br>Estado: ${(STATUS_META[s.status] || STATUS_META.idle).label}<br>Modelo: ${esc(modelSummary(s.model))}<br>Mensajes: ${s.msgs.length}<br>Todo el trabajo ocurre en tu PC; el teléfono solo conversa y aprueba.</p>
        <button class="btn ghost" style="margin-top:14px" data-close-sheet>Cerrar</button>`);
    };
  };
  const ta = $("#composer");
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 120) + "px"; });
  ta.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendFromComposer(); } });
  $("#sendbtn").onclick = sendFromComposer;
  document.querySelectorAll("[data-suggest]").forEach(b => b.onclick = () => { ta.value = b.dataset.suggest; sendFromComposer(); });
  bindMsgInteractions();
  scrollChat();
}
function bindMsgInteractions() {
  document.querySelectorAll(".toolcard .head").forEach(h => h.onclick = () => h.parentElement.classList.toggle("open"));
  document.querySelectorAll(".permcard[data-perm]").forEach(card => {
    const s = S.sessions.find(x => x.id === S.activeId); if (!s) return;
    const m = s.msgs.find(x => x.kind === "permission" && x.id === card.dataset.perm);
    if (!m || m.state !== "pending") return;
    card.querySelectorAll("[data-decision]").forEach(b => b.onclick = () => decidePermission(m, b.dataset.decision));
  });
}
// Helpers de DOM compartidos por demo y real (ctx del agente simulado)
function chatCtx(s) {
  const run = S.chatRun;
  return {
    alive: () => S.chatRun === run && S.screen === "chat" && S.activeId === s.id,
    push: m => {
      s.msgs.push(m);
      const l = $("#msglist");
      if (l && S.activeId === s.id) { l.insertAdjacentHTML("beforeend", renderMsg(m)); bindMsgInteractions(); scrollChat(); }
    },
    setStatus: html => { if (S.activeId === s.id) setStatusText(html); },
    setChip: st => { if (S.activeId === s.id) setChip(st); },
    render: () => { if (S.activeId === s.id && S.screen === "chat") render(); },
    toast, vibrate,
    streamText: async text => {
      const words = String(text).split(" ");
      const l = $("#msglist");
      const mid = "demo-" + Date.now();
      let bubble = null;
      if (l && S.activeId === s.id) {
        bubble = document.createElement("div"); bubble.className = "msg agent"; bubble.dataset.mid = mid;
        l.appendChild(bubble); scrollChat();
      }
      let acc = "";
      for (const w of words) {
        if (S.chatRun !== run || S.screen !== "chat" || S.activeId !== s.id) break;
        acc += (acc ? " " : "") + w;
        if (bubble) { bubble.innerHTML = esc(acc) + '<span class="cursor"></span>'; scrollChat(); }
        await sleep(45);
      }
      if (bubble) bubble.innerHTML = esc(acc);
      s.msgs.push({ kind: "text", mid, text: acc });
      return acc;
    }
  };
}
async function sendFromComposer() {
  const ta = $("#composer"); if (!ta || ta.disabled) return;
  const text = ta.value.trim(); if (!text) return;
  const s = S.sessions.find(x => x.id === S.activeId); if (!s) return;
  if (!canSend()) { toast("📴 Sin conexión: no se puede enviar. Tus mensajes guardados siguen visibles."); return; }
  if (s.isNew && !s.demo) { s.title = text.length > 38 ? text.slice(0, 38) + "…" : text; }
  else if (s.isNew) { s.isNew = false; s.title = text.length > 38 ? text.slice(0, 38) + "…" : text; }
  s.msgs = s.msgs.filter(m => m.kind !== "status");
  s.msgs.push({ kind: "user", text });
  s.status = "working"; s.snippet = "El agente está pensando…"; s.ts = Date.now();
  ta.value = ""; render();

  if (S.backend === "demo") {
    S.chatRun++;
    runDemoAgent(s, chatCtx(s));
    return;
  }
  // real
  try {
    if (s.isNew) {
      const created = await S.client.createSession();
      const newId = (created && (created.id || (created.session && created.session.id))) || null;
      if (!newId) throw new Error("El servidor no devolvió el id de la sesión");
      s.id = newId; S.activeId = newId; s.isNew = false;
      // aplicar el modelo elegido antes del primer mensaje
      if (s.model && s.model.id) {
        try { await S.client.setModel(s.id, s.model); } catch (e) { /* seguir con el modelo por defecto */ }
      }
    }
    await S.client.sendPrompt(s.id, text);
    cache.saveMessages(s.id, s.msgs);
    // el resto llega por eventos SSE (streaming, herramientas, permisos);
    // refrescar la lista por si el evento de inicio no llega
    loadSessions().catch(() => {});
  } catch (e) {
    s.status = "idle";
    const msg = e.code === "auth" ? "🔑 La llave no coincide. Revisa Ajustes › Conexión."
      : e.code === "network" || e.message === "network" ? "📴 No encuentro tu PC. ¿Está encendido y con OpenCode abierto?"
      : "⚠️ No se pudo enviar el mensaje. Inténtalo de nuevo.";
    s.msgs.push({ kind: "text", text: msg });
    toast(msg);
    if (S.screen === "chat" && S.activeId === s.id) render();
  }
}
async function decidePermission(m, decision) {
  const s = S.sessions.find(x => x.id === S.activeId); if (!s) return;
  m.state = decision;
  vibrate(decision === "reject" ? [40] : 20);
  if (decision === "always") {
    S.always.push({ id: "a" + Date.now(), label: (m.action === "execute" || m.action === "bash" ? "Ejecutar «" + m.cmd + "»" : m.cmd), when: "ahora", sessionId: s.id });
    saveAlways(S.always);
    toast("Permiso guardado. Puedes quitarlo en Ajustes › Permisos «Siempre».");
  }
  if (S.backend === "demo") {
    S.chatRun++;
    if (S.screen === "chat") render();
    demoDecide(s, m, decision, chatCtx(s));
    return;
  }
  if (S.screen === "chat") render();
  try {
    await S.client.replyPermission(s.id, m.id, decision);
    cache.saveMessages(s.id, s.msgs);
    if (decision === "reject") { s.status = "working"; setChipSafe("working"); setStatusText("⚙️ Qué pasa ahora: el agente busca otra forma."); }
    else { s.status = "working"; setChipSafe("working"); setStatusText("⚙️ Qué pasa ahora: el agente continúa con tu permiso."); }
  } catch (e) {
    m.state = "pending";
    toast("⚠️ No se pudo enviar tu decisión. Revisa la conexión e inténtalo de nuevo.");
    if (S.screen === "chat") render();
  }
}
function setChipSafe(st) { if (S.screen === "chat") setChip(st); }

/* ---------------- sesiones ---------------- */
function viewSessions() {
  const q = sessionQuery.toLowerCase();
  const all = S.sessions.filter(s => s.status !== "archived" && (!q || s.title.toLowerCase().includes(q)));
  const groups = ["Hoy", "Ayer", "Esta semana", "Antes"];
  let body = "";
  if (all.length === 0) {
    body = q
      ? `<div class="empty"><span class="big">🔍</span>Ninguna conversación coincide con tu búsqueda.<br><br><button class="btn" id="clear-q" style="max-width:220px;margin:0 auto">Limpiar búsqueda</button></div>`
      : `<div class="empty"><span class="big">🌱</span>Aún no hay conversaciones.<br><br><button class="btn primary" data-newsession style="max-width:240px;margin:0 auto">＋ Nueva sesión</button></div>`;
  } else {
    for (const g of groups) {
      const items = all.filter(s => groupLabel(s.ts) === g);
      if (!items.length) continue;
      body += `<div class="grouphead">${g}</div>` + items.map(s => `
        <div class="listrow" data-session="${esc(s.id)}">
          <span class="ico">${s.status === "permission" ? "🛡️" : s.status === "working" ? "⚙️" : "💬"}</span>
          <div class="txt"><b>${esc(s.title)}</b><span class="tiny muted">${esc(ageLabel(s.ts))} · ${(STATUS_META[s.status] || STATUS_META.idle).label}</span></div>
          <button class="archivebtn" data-archive="${esc(s.id)}" aria-label="Archivar" title="Archivar (no se borra)">🗄️</button>
        </div>`).join("");
    }
  }
  return `<div class="screen">
    ${topbar("Sesiones")}
    <div class="content">
      <input class="field searchfield" id="sq" placeholder="Buscar en tus conversaciones…" value="${esc(sessionQuery)}">
      ${body}
    </div>
    ${bottomNav("sessions")}
  </div>`;
}
function bindSessions() {
  const sq = $("#sq");
  if (sq) sq.addEventListener("input", () => {
    sessionQuery = sq.value;
    const pos = sq.selectionStart;
    render();
    const n = $("#sq"); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
  });
  const cq = $("#clear-q"); if (cq) cq.onclick = () => { sessionQuery = ""; render(); };
  document.querySelectorAll("[data-session]").forEach(r => r.onclick = e => {
    if (e.target.closest("[data-archive]")) return;
    openSession(r.dataset.session);
  });
  document.querySelectorAll("[data-archive]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const s = S.sessions.find(x => x.id === b.dataset.archive); if (!s) return;
    confirmSheet("¿Archivar esta conversación?", "No se borra nada: solo sale de tu lista. El historial sigue en tu PC.", "Archivar", () => {
      s.status = "archived"; render(); toast("Conversación archivada (solo en este teléfono)");
    });
  });
  document.querySelectorAll("[data-newsession]").forEach(b => b.onclick = newSession);
}

/* ---------------- ajustes ---------------- */
function viewSettings() {
  if (S.sub) return viewSettingsSub();
  const isDemo = S.backend === "demo";
  const notifSummary = !S.prefs.notifPerm ? "Silenciadas" : (isNative && !(S.notif.granted && S.notif.enabled)) ? "Permiso del dispositivo pendiente" : "Avisos activados";
  const rows = [
    ["connection", "🔗", "Conexión", isDemo ? "Modo demo (datos falsos)" : S.conn === "connected" ? "Conectado · " + (S.mode === "remote" ? "túnel remoto" : "LAN") : "Sin conexión"],
    ["security", "🛡️", "Seguridad", S.prefs.pinEnabled ? "Bloqueo activado" : "Bloqueo desactivado"],
    ["appearance", "🎨", "Apariencia", (S.prefs.theme === "light" ? "Tema claro" : S.prefs.theme === "system" ? "Tema del sistema" : "Tema oscuro") + " · letra " + Math.round(15 * S.prefs.font) + " pt"],
    ["notifications", "🔔", "Notificaciones", notifSummary],
    ["always", "✅", "Permisos «Siempre»", S.always.length + " otorgados (reversibles)"],
    ["updates", "⬆️", "Actualizaciones", S.update && S.update.available ? `v${S.update.latest} disponible · descargar` : "Buscar actualizaciones en GitHub"],
    ["help", "❓", "Ayuda", "Tour, glosario y acerca de"]
  ];
  return `<div class="screen">
    ${topbar("Ajustes")}
    <div class="content">
      ${rows.map(([id, ico, t, d]) => `<div class="listrow" data-sub="${id}">
        <span class="ico">${ico}</span><div class="txt"><b>${t}</b><span class="tiny muted">${esc(d)}</span></div><span class="arr">▸</span>
      </div>`).join("")}
      <p class="tiny muted" style="text-align:center;margin-top:22px;line-height:1.6">OpenCode Pocket · ${esc(S.appVersion)}${isDemo ? " · modo demo" : ""}<br>El código se ejecuta en tu PC; este teléfono es el control remoto.</p>
    </div>
    ${bottomNav("settings")}
  </div>`;
}
function subHead(title) {
  return `<div class="topbar"><button class="backbtn" data-back="settings" aria-label="Volver">←</button><h1>${title}</h1>${connPill()}</div><div id="connbanner">${connBanner()}</div>`;
}
function viewSettingsSub() {
  const sub = S.sub;
  const isDemo = S.backend === "demo";
  const secure = S.mode === "remote";
  let body = "";
  if (sub === "connection") {
    body = `<div class="content">
      <div class="card">
        <div class="spread"><span class="muted small">Modo</span><b class="small">${isDemo ? "Demo" : S.mode === "remote" ? "Túnel remoto" : "LAN"}</b></div>
        <div class="divider"></div>
        <div class="spread"><span class="muted small">Dirección</span><b class="small">${esc(isDemo ? "—" : maskUrl(S.url))}</b></div>
        <div class="divider"></div>
        <div class="spread"><span class="muted small">Llave</span><b class="small">${isDemo ? "🧪 No hay llave (demo)" : "🔐 Guardada cifrada (Keystore)"}</b></div>
      </div>
      ${isDemo ? "" : `<div class="banner ${secure ? "good" : "warn"}" style="margin:0 0 14px">${secure ? "🔒 Cifrado de extremo a extremo: el relay del túnel nunca ve tus mensajes." : "⚠️ LAN sin VPN: la conexión no va cifrada. Recomendado: modo remoto."}</div>`}
      <button class="btn" id="set-test">Probar conexión</button>
      ${isDemo
        ? `<button class="btn" style="margin-top:8px" id="set-exit">Configurar un servidor real</button>`
        : `<button class="btn" style="margin-top:8px" id="set-mode">Cambiar modo / dirección</button>`}
      <button class="btn danger" style="margin-top:8px" id="set-forget">${isDemo ? "Salir del modo demo" : "Olvidar conexión"}</button>
    </div>`;
  } else if (sub === "security") {
    body = `<div class="content">
      <div class="card">
        <div class="setting"><div class="txt"><b>Bloqueo con PIN / huella</b><span class="tiny muted">Solo tú puedes abrir la app, aunque alguien tome tu teléfono desbloqueado.</span></div>
          <label class="switch"><input type="checkbox" id="sec-pin" ${S.prefs.pinEnabled ? "checked" : ""}><span class="track"></span><span class="knob"></span></label></div>
        <div class="setting"><div class="txt"><b>Auto-bloqueo</b><span class="tiny muted">Cuánto tarda en pedir el PIN al salir de la app.</span></div>
          <select class="field" id="sec-autolock" style="width:auto;min-height:44px;padding:8px 10px">
            ${["inmediato", "1 min", "5 min"].map(o => `<option ${S.prefs.autoLock === o ? "selected" : ""}>${o}</option>`).join("")}
          </select></div>
        <div class="setting"><div class="txt"><b>Ocultar en capturas y apps recientes</b><span class="tiny muted">El contenido de la app no aparece en capturas ni en la miniatura de apps recientes (FLAG_SECURE).</span></div>
          <label class="switch"><input type="checkbox" id="sec-flag" ${S.prefs.flagSecure ? "checked" : ""}><span class="track"></span><span class="knob"></span></label></div>
      </div>
      ${isDemo ? "" : `<div class="banner ${secure ? "good" : "warn"}" style="margin:0 0 14px">${secure ? "🔒 Tu conexión va cifrada de extremo a extremo." : "⚠️ Tu conexión LAN no va cifrada. Cambia a modo remoto en Conexión."}</div>`}
      <button class="btn" id="sec-locknow">🔒 Bloquear ahora</button>
      <button class="btn danger" style="margin-top:8px" id="sec-signout">Cerrar sesión en todos los dispositivos</button>
      <p class="tiny muted" style="margin-top:10px;line-height:1.6">Cambiar la contraseña del servidor expulsa a todos los dispositivos que la usen. Después, escanea un QR nuevo para volver a entrar. Tus conversaciones no se borran.</p>
    </div>`;
  } else if (sub === "appearance") {
    body = `<div class="content">
      <div class="card">
        <b class="small">Tema</b>
        <div class="tabs" style="margin-top:10px">
          <button class="${S.prefs.theme === "dark" ? "sel" : ""}" data-theme-set="dark">🌙 Oscuro</button>
          <button class="${S.prefs.theme === "light" ? "sel" : ""}" data-theme-set="light">☀️ Claro</button>
          <button class="${S.prefs.theme === "system" ? "sel" : ""}" data-theme-set="system">🖥️ Sistema</button>
        </div>
        <p class="tiny muted">El oscuro cuida la batería y la vista de noche.</p>
      </div>
      <div class="card">
        <b class="small">Tamaño de letra</b>
        <input type="range" id="font-range" min="0.9" max="1.35" step="0.05" value="${S.prefs.font}">
        <div class="previewbox" id="font-preview">Así se leerán tus mensajes. El agente trabaja en tu PC y te avisa aquí.</div>
      </div>
    </div>`;
  } else if (sub === "notifications") {
    const items = [
      ["notifPerm", "Solicitud de permiso", "Cuando el agente necesita tu aprobación para ejecutar una acción."],
      ["notifQuestion", "Pregunta del agente", "Cuando el agente te hace una pregunta en una conversación."],
      ["notifInterrupted", "Tarea interrumpida o con error", "Si la ejecución se interrumpe o falla."],
      ["notifDone", "Tarea terminada", "Un aviso cuando el agente acaba lo que le pediste."],
      ["notifConn", "Problemas de conexión", "Avisa si se pierde el contacto con tu PC."]
    ];
    const ok = S.notif.granted && S.notif.enabled;
    const permCard = isNative
      ? `<div class="card">
          <div class="spread"><span class="small"><b>Permiso del dispositivo</b></span><b class="small">${ok ? "✅ Activado" : "🔕 No concedido"}</b></div>
          <p class="tiny muted" style="margin:8px 0 0;line-height:1.5">${ok ? "Android permite que OpenCode Pocket muestre notificaciones." : "Android necesita tu permiso para mostrar notificaciones de la app."}</p>
          ${ok ? `<button class="btn" id="notif-test" style="margin-top:10px">Enviar aviso de prueba</button>`
               : `<button class="btn primary" id="notif-ask" style="margin-top:10px">Permitir notificaciones</button>
                  <button class="btn ghost" id="notif-settings" style="margin-top:8px">Abrir ajustes de Android</button>`}
        </div>`
      : `<div class="banner good" style="margin:0 0 12px">En el navegador de escritorio solo existe la demo; las notificaciones del dispositivo están en la app Android.</div>`;
    body = `<div class="content">${permCard}<div class="card">
      ${items.map(([k, t, d]) => `<div class="setting"><div class="txt"><b>${t}</b><span class="tiny muted">${d}</span></div>
        <label class="switch"><input type="checkbox" data-notif="${k}" ${S.prefs[k] ? "checked" : ""}><span class="track"></span><span class="knob"></span></label></div>`).join("")}
    </div>
    <p class="tiny muted" style="margin:10px 2px;line-height:1.6">Los avisos usan las notificaciones de Android (canales «Permisos, preguntas e interrupciones» y «Tareas y conexión»). Con la app abierta también verás toast y vibración.</p></div>`;
  } else if (sub === "always") {
    body = `<div class="content">
      <p class="small muted" style="margin:6px 2px 12px;line-height:1.5">Los permisos que aprobaste con «Siempre». Quita cualquiera con un toque; el agente volverá a pedirlo.</p>
      ${S.always.length === 0
        ? `<div class="empty"><span class="big">🛡️</span>No has dado permisos permanentes. Los que apruebes con «Siempre» aparecerán aquí y podrás quitarlos.</div>`
        : `<div class="card">${S.always.map(a => `<div class="setting"><div class="txt"><b>${esc(a.label)}</b><span class="tiny muted">Otorgado ${esc(a.when)}</span></div><button class="btn danger" style="width:auto;min-height:44px;padding:8px 14px" data-revoke="${esc(a.id)}">Quitar</button></div>`).join("")}</div>`}
      ${S.backend === "real" ? `<p class="tiny muted" style="margin:10px 2px;line-height:1.6">Nota: esta lista es tu registro local. La revocación definitiva de un permiso «Siempre» se gestiona en la configuración de permisos de OpenCode en tu PC.</p>` : ""}
    </div>`;
  } else if (sub === "updates") {
    const u = S.update || {};
    const cur = u.current || S.appVersion || "1.1.0";
    const latest = u.latest ? esc(u.latest) : "sin consultar";
    body = `<div class="content">
      <div class="card">
        <div class="spread"><span class="muted small">Versión instalada</span><b class="small">v${esc(cur)}</b></div>
        <div class="divider"></div>
        <div class="spread"><span class="muted small">Última en GitHub</span><b class="small">${u.latest ? "v" + latest : latest}</b></div>
      </div>
      ${u.available
        ? `<div class="banner good" style="margin:0 0 14px">⬆️ Hay una versión nueva (v${latest}). Descárgala desde GitHub e instálala encima: se conservan tu conexión y tus ajustes.</div>`
        : `<p class="tiny muted" style="margin:0 2px 12px;line-height:1.6">La app se actualiza desde GitHub Releases. Al instalar una versión nueva se conservan tu conexión y tus ajustes.</p>`}
      <button class="btn" id="upd-check">Buscar actualizaciones</button>
      ${u.available ? `<button class="btn primary" id="upd-download" style="margin-top:8px">⬇️ Descargar v${latest} (APK)</button>` : ""}
      <button class="btn ghost" id="upd-page" style="margin-top:8px">Ver releases en GitHub</button>
      ${u.page ? `<p class="tiny muted" style="margin-top:10px;word-break:break-all">${esc(u.page)}</p>` : ""}
    </div>`;
  } else if (sub === "help") {
    body = `<div class="content">
      <div class="listrow" id="help-tour"><span class="ico">🧭</span><div class="txt"><b>Repetir el tour</b><span class="tiny muted">Vuelve a ver la guía paso a paso</span></div><span class="arr">▸</span></div>
      <div class="listrow" id="help-gloss"><span class="ico">📚</span><div class="txt"><b>Glosario</b><span class="tiny muted">Los 5 términos, en lenguaje llano</span></div><span class="arr">▸</span></div>
      <div class="listrow" id="help-about"><span class="ico">ℹ️</span><div class="txt"><b>Acerca de</b><span class="tiny muted">Qué es OpenCode Pocket</span></div><span class="arr">▸</span></div>
    </div>`;
  } else if (sub === "glossary") {
    body = `<div class="content">
      ${Object.entries(GLOSSARY).map(([t, d]) => `<div class="card"><b class="small">${t.charAt(0).toUpperCase() + t.slice(1)}</b><p class="small muted" style="margin-top:6px;line-height:1.6">${esc(d)}</p></div>`).join("")}
    </div>`;
  } else if (sub === "about") {
    body = `<div class="content" style="text-align:center">
      <div style="font-size:3em;margin:20px 0 8px">🤖</div>
      <b>OpenCode Pocket</b>
      <p class="tiny muted" style="margin:4px 0 18px">v${esc(S.appVersion)} · ${S.backend === "demo" ? "modo demo (datos falsos)" : "conectado a tu PC"}</p>
      <div class="card" style="text-align:left">
        <p class="small" style="line-height:1.7">El control remoto de OpenCode, el agente de programación que vive en tu PC. Conversa, mira lo que hace y aprueba permisos desde tu teléfono, con una conexión que se configura una sola vez.</p>
        <div class="divider"></div>
        <p class="tiny muted" style="line-height:1.7">🔐 Tu llave vive cifrada en este teléfono (Android Keystore).<br>🌍 El túnel remoto cifra todo de extremo a extremo.<br>🛡️ Solo tú tienes acceso: PIN/huella + contraseña del servidor.</p>
      </div>
    </div>`;
  }
  const titles = { connection: "Conexión", security: "Seguridad", appearance: "Apariencia", notifications: "Notificaciones", always: "Permisos «Siempre»", updates: "Actualizaciones", help: "Ayuda", glossary: "Glosario", about: "Acerca de" };
  return `<div class="screen">${subHead(titles[sub] || "Ajustes")}${body}</div>`;
}
function bindSettings() {
  document.querySelectorAll("[data-sub]").forEach(r => r.onclick = () => { S.sub = r.dataset.sub; render(); });
  const sub = S.sub;
  const isDemo = S.backend === "demo";
  if (sub === "connection") {
    $("#set-test").onclick = async () => {
      if (isDemo) { toast(S.conn === "offline" ? "⚠️ Ahora mismo no hay conexión (demo)" : "✅ Tu PC responde correctamente (demo)"); return; }
      try { await S.client.verify(); toast("✅ Tu PC responde correctamente"); setConn("connected", 0); }
      catch (e) { toast(e.code === "auth" ? "🔑 La llave no coincide" : "⚠️ No encuentro tu PC"); }
    };
    const exit = $("#set-exit"); if (exit) exit.onclick = () => { doForget(); };
    const mode = $("#set-mode"); if (mode) mode.onclick = () => {
      // reconfigurar conservando la conexión actual hasta que la nueva se verifique
      S.ob = freshOb();
      S.ob.mode = S.mode; S.ob.url = S.url;
      S.screen = "onboarding"; S.sub = null; render();
      toast("Configura la nueva conexión; la anterior sigue activa hasta que conectes");
    };
    $("#set-forget").onclick = () => confirmSheet(
      isDemo ? "¿Salir del modo demo?" : "¿Olvidar esta conexión?",
      isDemo ? "Volverás a la pantalla de configuración." : "Se borrará la llave guardada en este teléfono y volverás a la configuración inicial. Tus conversaciones en el PC no se tocan.",
      isDemo ? "Salir del demo" : "Olvidar conexión", doForget, true);
  } else if (sub === "security") {
    $("#sec-pin").onchange = e => {
      const on = e.target.checked;
      if (!on) {
        S.prefs.pinEnabled = false; S.prefs.bioOnly = false; savePrefs(S.prefs);
        if (isNative && S.hasPin) AppLock.clearPin().then(() => { S.hasPin = false; }).catch(() => {});
        toast("Bloqueo desactivado");
        render();
        return;
      }
      if (!isNative || isDemo) {
        S.prefs.pinEnabled = true; savePrefs(S.prefs);
        toast("Bloqueo activado (demo: PIN 1234)"); render(); return;
      }
      if (S.hasPin) { S.prefs.pinEnabled = true; savePrefs(S.prefs); toast("Bloqueo activado"); render(); return; }
      sheetPinSetup(async pin => {
        try {
          await AppLock.setPin({ pin });
          S.hasPin = true; S.prefs.pinEnabled = true; S.prefs.bioOnly = false; savePrefs(S.prefs);
          toast("PIN guardado de forma segura"); render();
        } catch (err) { toast("No se pudo guardar el PIN"); render(); }
      });
    };
    $("#sec-autolock").onchange = e => { S.prefs.autoLock = e.target.value; savePrefs(S.prefs); toast("Auto-bloqueo: " + S.prefs.autoLock); };
    $("#sec-flag").onchange = e => {
      S.prefs.flagSecure = e.target.checked; savePrefs(S.prefs);
      if (isNative) AppLock.setFlagSecure({ enabled: S.prefs.flagSecure }).catch(() => {});
      toast(S.prefs.flagSecure ? "Contenido oculto en capturas" : "Contenido visible en capturas");
    };
    $("#sec-locknow").onclick = () => {
      if (!S.prefs.pinEnabled) { toast("Activa el bloqueo primero"); return; }
      lockNow();
    };
    $("#sec-signout").onclick = () => {
      if (isDemo) {
        confirmSheet("¿Cerrar sesión en todos los dispositivos?",
          "En la app real, esto cambia la contraseña del servidor OpenCode: todos los dispositivos que la usen quedarán fuera, incluido este. Para volver a entrar, escanearás un QR nuevo desde tu PC. Tus conversaciones no se borran.",
          "Expulsar a todos", () => { toast("Sesiones cerradas (demo). Escanea un QR nuevo para entrar."); doForget(); }, true);
        return;
      }
      confirmSheet("Cerrar sesión en todos los dispositivos",
        "Por seguridad, el cambio se hace en tu PC: ejecuta <b>opencode service set password</b> para poner una contraseña nueva. Eso expulsa a todos los dispositivos que usen la anterior, incluido este teléfono. Después, aquí, olvida la conexión y pega un enlace nuevo de <b>opencode pair</b>. Tus conversaciones no se borran.",
        "Entendido, olvidar conexión aquí", () => { doForget(); toast("En tu PC: «opencode service set password» y luego «opencode pair»"); }, true);
    };
  } else if (sub === "appearance") {
    document.querySelectorAll("[data-theme-set]").forEach(b => b.onclick = () => { S.prefs.theme = b.dataset.themeSet; savePrefs(S.prefs); render(); });
    const r = $("#font-range");
    if (r) r.oninput = () => {
      S.prefs.font = parseFloat(r.value); savePrefs(S.prefs);
      phone.style.setProperty("--fs", (15 * S.prefs.font) + "px");
    };
  } else if (sub === "notifications") {
    document.querySelectorAll("[data-notif]").forEach(i => i.onchange = async () => {
      S.prefs[i.dataset.notif] = i.checked; savePrefs(S.prefs); toast("Notificaciones actualizadas");
      if (i.checked && isNative && !notifReady()) await requestDeviceNotifPermission(true);
    });
    const ask = $("#notif-ask"); if (ask) ask.onclick = () => requestDeviceNotifPermission(true);
    const st = $("#notif-settings"); if (st) st.onclick = () => DeviceNotifications.openSettings().catch(() => toast("No se pudieron abrir los ajustes de Android"));
    const test = $("#notif-test"); if (test) test.onclick = () => {
      const sent = deviceNotify({ key: "test", title: "🔔 OpenCode Pocket", body: "Las notificaciones funcionan correctamente.", channel: "alerts", tag: "ocp:test" });
      toast(sent ? "Aviso de prueba enviado" : "Activa el permiso de notificaciones primero");
    };
  } else if (sub === "always") {
    document.querySelectorAll("[data-revoke]").forEach(b => b.onclick = () => {
      S.always = S.always.filter(a => a.id !== b.dataset.revoke);
      saveAlways(S.always);
      render();
      toast(isDemo ? "Permiso quitado: el agente volverá a pedirlo" : "Quitado de tu lista. La revocación definitiva se gestiona en tu PC.");
    });
  } else if (sub === "updates") {
    const open = async url => {
      if (!url) return;
      try {
        if (isNative) await Update.openUrl({ url });
        else window.open(url, "_blank", "noopener");
      } catch (e) { toast("No se pudo abrir el enlace"); }
    };
    $("#upd-check").onclick = async () => { toast("Buscando actualizaciones…"); await checkUpdates(true); };
    const dl = $("#upd-download");
    if (dl) dl.onclick = () => open((S.update && S.update.url) || (S.update && S.update.page));
    $("#upd-page").onclick = () => open((S.update && S.update.page) || "https://github.com/rongorus1/RemoteAPPCode/releases");
  } else if (sub === "help") {
    $("#help-tour").onclick = () => { S.screen = "home"; S.sub = null; render(); setTimeout(startTour, 300); };
    $("#help-gloss").onclick = () => { S.sub = "glossary"; render(); };
    $("#help-about").onclick = () => { S.sub = "about"; render(); };
  }
}

/* ---------------- tour ---------------- */
const TOUR = [
  { sel: "#connpill", title: "Tu conexión, siempre visible", text: "Este punto te dice si el teléfono está hablando con tu PC. Verde = conectado. Si se cae, la app se reconecta sola." },
  { sel: ".sessioncard", title: "Tus conversaciones", text: "Cada tarjeta es una sesión: un trabajo con el agente. El color te dice si está trabajando, esperando tu permiso o inactiva." },
  { sel: ".fab", title: "Pídele algo", text: "Con «Nueva sesión» empiezas una conversación. El agente trabaja en tu PC; tú solo conversas." },
  { sel: ".bottomnav", title: "Todo al alcance del pulgar", text: "Inicio, Sesiones y Ajustes. En Ajustes › Seguridad controlas el PIN, la huella y quién tiene acceso." },
  { sel: "#connpill", title: "Solo tú tienes acceso", text: "Tu llave se guarda cifrada en este teléfono, la app se bloquea con PIN/huella y el túnel remoto cifra todo. Nadie más puede entrar." }
];
function startTour() { S.tourStep = 0; drawTour(); }
function drawTour() {
  document.querySelectorAll(".tourspot,.tourbox").forEach(e => e.remove());
  if (S.tourStep < 0 || S.tourStep >= TOUR.length) {
    S.tourStep = -1; S.prefs.tourDone = true; savePrefs(S.prefs);
    return;
  }
  const step = TOUR[S.tourStep];
  const target = $(step.sel, phone);
  if (!target) { S.tourStep++; drawTour(); return; }
  const r = target.getBoundingClientRect();
  const pr = phone.getBoundingClientRect();
  const spot = document.createElement("div"); spot.className = "tourspot";
  spot.style.left = (r.left - pr.left - 6) + "px";
  spot.style.top = (r.top - pr.top - 6) + "px";
  spot.style.width = (r.width + 12) + "px";
  spot.style.height = (r.height + 12) + "px";
  phone.appendChild(spot);
  const box = document.createElement("div"); box.className = "tourbox";
  box.innerHTML = `<b>Paso ${S.tourStep + 1} de ${TOUR.length} · ${esc(step.title)}</b><p>${esc(step.text)}</p>
    <div class="row"><button class="btn ghost" id="tour-skip" style="flex:1">Saltar tour</button><button class="btn primary" id="tour-next" style="flex:1">${S.tourStep === TOUR.length - 1 ? "¡Listo!" : "Siguiente"}</button></div>`;
  phone.appendChild(box);
  const below = r.bottom - pr.top + 14;
  const boxH = 170;
  box.style.left = "16px";
  box.style.top = (below + boxH > pr.height - 20 ? Math.max(12, r.top - pr.top - boxH - 10) : below) + "px";
  $("#tour-next").onclick = () => { S.tourStep++; drawTour(); };
  $("#tour-skip").onclick = () => { S.tourStep = -1; S.prefs.tourDone = true; savePrefs(S.prefs); document.querySelectorAll(".tourspot,.tourbox").forEach(e => e.remove()); };
}

/* ---------------- ciclo de vida: auto-bloqueo y reanudación ---------------- */
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
  } else {
    if (S.backend && S.unlocked && S.prefs.pinEnabled && hiddenAt &&
        Date.now() - hiddenAt >= autoLockMs(S.prefs.autoLock)) {
      lockNow();
    }
    hiddenAt = 0;
    if (isNative) {
      refreshNotifStatus().then(() => { if (S.screen === "settings" && S.sub === "notifications") render(); });
      setTimeout(handleOpenedNotification, 100);
    }
    if (S.backend === "real" && S.client) {
      S.client.retryNow();
      if (S.conn === "connected") {
        loadSessions().catch(() => {});
        const s = S.sessions.find(x => x.id === S.activeId);
        if (s && S.screen === "chat" && S.unlocked) loadHistory(s);
      }
    }
  }
});

// Respaldo de sincronización: si el SSE se queda callado o se pierde un evento,
// la lista de sesiones y su estado se refrescan igualmente cada 15 s en primer plano.
setInterval(() => {
  if (document.visibilityState !== "visible" || S.backend !== "real" || !S.client || S.conn !== "connected" || !S.unlocked) return;
  loadSessions().catch(() => {});
}, 15000);

/* ---------------- actualizaciones (GitHub Releases) ---------------- */
async function checkUpdates(manual) {
  if (!isNative) {
    if (manual) toast("Las actualizaciones desde GitHub están disponibles en la app Android.");
    return null;
  }
  try {
    const r = await Update.check();
    S.update = r && typeof r === "object" ? r : null;
    if (S.update && S.update.current) S.appVersion = S.update.current;
    S.prefs.updatesCheckedAt = Date.now();
    savePrefs(S.prefs);
    if (manual) {
      toast(S.update && S.update.available ? `⬆️ Nueva versión ${S.update.latest} disponible` : "✅ Tienes la última versión");
      if (S.screen === "settings") render();
    } else if (S.update && S.update.available) {
      toast(`⬆️ Actualización ${S.update.latest} disponible · Ajustes › Actualizaciones`);
    }
    return S.update;
  } catch (e) {
    if (manual) toast("⚠️ No se pudo consultar GitHub. Revisa tu conexión.");
    return null;
  }
}
function autoCheckUpdates() {
  const last = S.prefs.updatesCheckedAt || 0;
  if (Date.now() - last < 86400000) return;
  checkUpdates(false);
}

/* ---------------- arranque ---------------- */
async function boot() {
  applyTheme();
  if (isNative) {
    Update.info().then(r => { if (r && r.version) S.appVersion = r.version; }).catch(() => {});
    refreshNotifStatus().catch(() => {});
    setTimeout(autoCheckUpdates, 4000);
  }
  if (isNative) {
    try {
      const av = await AppLock.isAvailable();
      S.bio = { biometric: !!av.biometric, deviceCredential: !!av.deviceCredential, combined: !!av.combined };
    } catch (e) { S.bio = { biometric: false, deviceCredential: false, combined: false }; }
    AppLock.setFlagSecure({ enabled: S.prefs.flagSecure }).catch(() => {});
    let conn = null;
    try {
      const r = await SecureStore.get({ key: "connection" });
      if (r && r.value) conn = JSON.parse(r.value);
    } catch (e) {
      // vault ilegible (p.ej. clave regenerada): no hay fallback en claro
      toast("No se pudo leer la conexión guardada. Configúrala de nuevo.");
      try { await SecureStore.clear(); } catch (e2) { /* noop */ }
    }
    if (conn && conn.baseUrl && conn.credential) {
      try { await startReal(conn, true); setTimeout(handleOpenedNotification, 300); return; }
      catch (e) { toast("No se pudo restaurar la conexión. Configúrala de nuevo."); }
    }
    if (S.prefs.demo && S.prefs.onboarded) { enterDemo(true); return; }
    S.screen = "onboarding"; render();
  } else {
    // navegador de escritorio: sin nativo, solo demo
    if (S.prefs.demo && S.prefs.onboarded) { enterDemo(true); return; }
    S.screen = "onboarding"; render();
  }
}

// Gancho mínimo de depuración/pruebas (sin credenciales ni datos sensibles).
window.__ocp = {
  version: "1.4.0",
  screen: () => S.screen,
  backend: () => S.backend,
  conn: () => S.conn,
  sessions: () => S.sessions.map(s => ({ id: s.id, title: s.title, status: s.status })),
  notif: () => ({ granted: S.notif.granted, enabled: S.notif.enabled, prefs: { perm: S.prefs.notifPerm, question: S.prefs.notifQuestion, interrupted: S.prefs.notifInterrupted, done: S.prefs.notifDone, conn: S.prefs.notifConn } })
};

boot();
