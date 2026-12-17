// Preferencias y caché local (localStorage). NUNCA credenciales aquí:
// la llave de conexión solo vive en SecureStore (nativo, cifrado con Keystore).
export const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* cuota llena: ignorar */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* noop */ } }
};

const PREFS_KEY = "ocp_prefs";
const DEFAULTS = {
  theme: "dark",          // dark | light
  font: 1,                // escala de letra
  autoLock: "1 min",      // inmediato | 1 min | 5 min
  flagSecure: true,       // ocultar en capturas/apps recientes
  pinEnabled: true,       // bloqueo de app activo
  bioOnly: false,         // solo huella del sistema (sin PIN propio)
  notifPerm: true,
  notifQuestion: true,
  notifInterrupted: true,
  notifDone: true,
  notifConn: false,
  notifAsked: false,     // ya se pidió permiso de notificaciones a Android
  demo: false,            // modo demo (datos falsos)
  onboarded: false,
  tourDone: false,
  dyk: false,             // tarjeta "¿sabías que?" descartada
  mode: "remote"          // remote | lan (informativo en demo)
};

export function loadPrefs() {
  try {
    const raw = LS.get(PREFS_KEY, null);
    return Object.assign({}, DEFAULTS, raw ? JSON.parse(raw) : {});
  } catch (e) { return Object.assign({}, DEFAULTS); }
}
export function savePrefs(p) { LS.set(PREFS_KEY, JSON.stringify(p)); }

export function autoLockMs(v) {
  return v === "inmediato" ? 0 : v === "5 min" ? 300000 : 60000;
}

/* ---------- caché offline (solo mensajes/metadatos, sin secretos) ---------- */
const SESSIONS_KEY = "ocp_c_sessions";
const MSGS_PREFIX = "ocp_c_msgs_";
const ALWAYS_KEY = "ocp_always";

export const cache = {
  saveSessions(list) {
    // metadatos ligeros, sin mensajes
    const slim = list.map(s => ({ id: s.id, title: s.title, status: s.status, ts: s.ts, snippet: s.snippet, demo: s.demo || false }));
    LS.set(SESSIONS_KEY, JSON.stringify(slim.slice(0, 60)));
  },
  loadSessions() {
    try { const v = JSON.parse(LS.get(SESSIONS_KEY, "null")); return Array.isArray(v) ? v : null; } catch (e) { return null; }
  },
  saveMessages(id, msgs) {
    const slim = msgs.slice(-80).map(m => {
      const c = Object.assign({}, m);
      delete c.raw; delete c.el;
      return c;
    });
    LS.set(MSGS_PREFIX + id, JSON.stringify(slim));
  },
  loadMessages(id) {
    try { const v = JSON.parse(LS.get(MSGS_PREFIX + id, "null")); return Array.isArray(v) ? v : null; } catch (e) { return null; }
  },
  clearAll() {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k === SESSIONS_KEY || k.startsWith(MSGS_PREFIX))) keys.push(k);
      }
      keys.forEach(k => localStorage.removeItem(k));
    } catch (e) { /* noop */ }
  }
};

export function loadAlways() {
  try { const v = JSON.parse(LS.get(ALWAYS_KEY, "[]")); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
export function saveAlways(list) { LS.set(ALWAYS_KEY, JSON.stringify(list.slice(0, 100))); }
