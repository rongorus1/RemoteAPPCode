// Cliente real del servidor OpenCode del PC.
// Todo el HTTP/SSE pasa por el plugin nativo OpenCodeBridge (OkHttp):
//   - sin CORS (el WebView nunca hace peticiones de red; CSP connect-src 'none')
//   - Basic auth (usuario "opencode", contraseña/token) gestionada en nativo
// Contratos verificados en design/INVESTIGACION.md (OpenAPI oficial).
import { OpenCodeBridge } from "./bridge.js";

const BACKOFF_MS = [1000, 2000, 5000, 15000]; // tope 15 s, indefinido

export class OpenCodeClient {
  constructor({ baseUrl, credential, onEvent, onConn }) {
    this.baseUrl = baseUrl;
    this.credential = credential;
    this.onEvent = onEvent;   // (evt) => void  — eventos SSE ya parseados
    this.onConn = onConn;     // (state, attempt) => void — connected|reconnecting|offline|autherror
    this.stopped = true;
    this.attempt = 0;
    this.timer = null;
    this.listenersWired = false;
    this.gen = 0;          // generación del stream nativo (ignora cierres de streams viejos)
    this.connecting = false;
    this.everConnected = false;
  }

  async configure() {
    await OpenCodeBridge.configure({ baseUrl: this.baseUrl, credential: this.credential });
  }

  wireListeners() {
    if (this.listenersWired) return;
    this.listenersWired = true;
    OpenCodeBridge.addListener("event", evt => {
      try { this.onEvent(evt); } catch (e) { console.error("event handler", e); }
    });
    OpenCodeBridge.addListener("streamState", st => {
      // Solo reintentar si el cierre es del stream actual (gen) y no estamos ya conectando.
      if (st && st.state === "closed" && !this.stopped && st.gen === this.gen) this.scheduleRetry();
    });
  }

  /* ---------- REST ---------- */

  async request(method, path, body, accept) {
    const args = { method, path };
    if (body !== undefined) args.body = JSON.stringify(body);
    if (accept) args.accept = accept;
    // El plugin resuelve {status, ok, data}; rechaza con code "network" si no hay red.
    return OpenCodeBridge.request(args);
  }

  async verify() {
    const r = await this.request("GET", "/api/info");
    if (r.status === 401 || r.status === 403) { const e = new Error("auth"); e.code = "auth"; throw e; }
    if (!r.ok) { const e = new Error("http " + r.status); e.code = "http"; e.status = r.status; throw e; }
    return r.data;
  }

  async listSessions() {
    const r = await this.request("GET", "/api/session");
    if (!r.ok) throw httpError(r);
    const d = r.data;
    return Array.isArray(d) ? d : (d && (d.data || d.sessions)) || [];
  }

  async createSession() {
    const r = await this.request("POST", "/api/session", {});
    if (!r.ok) throw httpError(r);
    // v2 responde { data: Session.Info }
    return (r.data && r.data.data) || r.data;
  }

  async getMessages(sessionId, limit = 100) {
    // v2 pagina por cursor: order=desc trae los más recientes; los devolvemos en orden cronológico.
    const r = await this.request("GET", `/api/session/${encodeURIComponent(sessionId)}/message?limit=${limit}&order=desc`);
    if (!r.ok) throw httpError(r);
    const d = r.data;
    const arr = Array.isArray(d) ? d : (d && d.data) || [];
    return arr.slice().reverse();
  }

  async listPermissions(sessionId) {
    const r = await this.request("GET", `/api/session/${encodeURIComponent(sessionId)}/permission`);
    if (!r.ok) throw httpError(r);
    const d = r.data;
    return Array.isArray(d) ? d : (d && d.data) || [];
  }

  async listModels() {
    const r = await this.request("GET", "/api/model");
    if (!r.ok) throw httpError(r);
    const d = r.data;
    return Array.isArray(d) ? d : (d && d.data) || [];
  }

  async listProviders() {
    const r = await this.request("GET", "/api/provider");
    if (!r.ok) throw httpError(r);
    const d = r.data;
    return Array.isArray(d) ? d : (d && d.data) || [];
  }

  async setModel(sessionId, model) {
    const r = await this.request("POST", `/api/session/${encodeURIComponent(sessionId)}/model`, { model });
    if (!r.ok && r.status !== 204) throw httpError(r);
    return true;
  }

  async sendPrompt(sessionId, text) {
    const r = await this.request("POST", `/api/session/${encodeURIComponent(sessionId)}/prompt`, { text });
    if (!r.ok) throw httpError(r);
    return r.data;
  }

  async replyPermission(sessionId, requestId, decision) {
    const r = await this.request("POST",
      `/api/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(requestId)}/reply`,
      { decision });
    if (!r.ok && r.status !== 204) throw httpError(r);
    return true;
  }

  async interrupt(sessionId) {
    const r = await this.request("POST", `/api/session/${encodeURIComponent(sessionId)}/interrupt`, {});
    if (!r.ok) throw httpError(r);
    return r.data;
  }

  /* ---------- Stream SSE con reconexión (backoff 1→2→5→15 s) ---------- */

  start() {
    this.stopped = false;
    this.attempt = 0;
    this.wireListeners();
    this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    OpenCodeBridge.closeStream().catch(() => {});
  }

  retryNow() {
    if (this.stopped) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.attempt = 0;
    this.connect();
  }

  async connect() {
    if (this.stopped || this.connecting) return;
    this.connecting = true;
    this.onConn(this.everConnected ? "reconnecting" : "connecting", this.attempt + 1);
    try {
      // openStream resuelve cuando el servidor responde 200 con text/event-stream.
      // Los eventos llegan por el listener "event"; el cierre por "streamState".
      const res = await OpenCodeBridge.openStream({});
      this.connecting = false;
      if (this.stopped) { OpenCodeBridge.closeStream().catch(() => {}); return; }
      this.gen = (res && res.gen) || 0;
      this.attempt = 0;
      this.everConnected = true;
      this.onConn("connected", 0);
    } catch (e) {
      this.connecting = false;
      if (this.stopped) return;
      if (e && e.code === "auth") { this.onConn("autherror", 0); return; }
      this.scheduleRetry();
    }
  }

  scheduleRetry() {
    if (this.stopped || this.timer || this.connecting) return;
    this.attempt++;
    const delay = BACKOFF_MS[Math.min(this.attempt - 1, BACKOFF_MS.length - 1)];
    this.onConn("reconnecting", this.attempt);
    this.timer = setTimeout(() => { this.timer = null; this.connect(); }, delay);
  }
}

function httpError(r) {
  const e = new Error("http " + r.status);
  e.code = r.status === 401 || r.status === 403 ? "auth" : "http";
  e.status = r.status;
  return e;
}

// Canje del código de `opencode pair` por token permanente (verificado en OpenAPI:
// "requests that accept JSON receive a session token to use as the password").
export async function exchangePairCode(baseUrl, code) {
  await OpenCodeBridge.configure({ baseUrl, credential: "" });
  const r = await OpenCodeBridge.request({
    method: "GET",
    path: "/auth/connect/" + encodeURIComponent(code),
    accept: "application/json"
  });
  if (r.status === 401 || r.status === 403 || r.status === 404 || r.status === 410) {
    const e = new Error("pair_invalid"); e.code = "pair"; throw e;
  }
  if (!r.ok) { const e = new Error("http " + r.status); e.code = "http"; throw e; }
  const d = r.data || {};
  const token = d.token || d.sessionToken || d.password;
  if (!token || typeof token !== "string") { const e = new Error("pair_no_token"); e.code = "pair"; throw e; }
  return token;
}

// Extrae {baseUrl, code} de un enlace de emparejamiento pegado (…/auth/connect/<code>).
export function parsePairLink(text) {
  const t = String(text || "").trim();
  const m = t.match(/\/auth\/connect\/([A-Za-z0-9._~-]+)/);
  if (!m) return null;
  let baseUrl = null;
  try { baseUrl = new URL(t).origin; } catch (e) { /* el usuario pegó solo el código o ruta */ }
  return { baseUrl, code: m[1] };
}
