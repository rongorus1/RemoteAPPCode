// Prueba de humo REAL en navegador headless (Edge/Chrome) vía CDP.
// Sirve www/, abre la app, recorre el modo demo (onboarding → PIN → chat →
// permisos → streaming → ajustes → bloqueo) y verifica que no haya errores
// de consola ni violaciones de CSP. No necesita Android SDK.
//
// Uso: node scripts/smoke.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8123;
const CDP_PORT = 9223;
const APP_URL = `http://127.0.0.1:${PORT}/`;
const artifacts = join(root, "test-artifacts");
mkdirSync(artifacts, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const consoleErrors = [];
const consoleWarnings = [];
function ok(name, cond, extra = "") {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
  if (!cond) process.exitCode = 1;
}

/* ---------- localizar navegador ---------- */
const candidates = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
];
const browserPath = candidates.find(p => existsSync(p));
if (!browserPath) {
  console.error("No se encontró Edge ni Chrome; no se puede ejecutar la prueba de humo.");
  process.exit(2);
}

/* ---------- servidor estático ---------- */
const server = spawn(process.execPath, [join(root, "scripts", "serve.mjs"), String(PORT)], { stdio: "ignore" });
async function waitHttp(url, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.status < 500) return true; } catch (e) { /* retry */ }
    await sleep(200);
  }
  return false;
}

/* ---------- CDP mínimo sobre WebSocket (Node >= 22) ---------- */
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = []; }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && c.pending.has(msg.id)) {
        const { res, rej } = c.pending.get(msg.id);
        c.pending.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      } else if (msg.method) {
        c.handlers.forEach(h => h(msg));
      }
    };
    return c;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  on(h) { this.handlers.push(h); }
}

let browser, cdp;
try {
  if (!(await waitHttp(APP_URL))) throw new Error("El servidor estático no arrancó");

  const tempBase = existsSync("C:\\Users\\User\\AppData\\Local\\Temp\\opencode")
    ? "C:\\Users\\User\\AppData\\Local\\Temp\\opencode" : tmpdir();
  const profile = mkdtempSync(join(tempBase, "ocp-smoke-"));
  browser = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
    "--window-size=420,860", "about:blank"
  ], { stdio: "ignore" });

  if (!(await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`, 15000)))
    throw new Error("El navegador headless no expuso CDP");
  const ver = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
  cdp = await CDP.connect(ver.webSocketDebuggerUrl);

  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Log.enable", {}, sessionId);

  cdp.on(msg => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      consoleErrors.push("EXCEPTION: " + (d.exception?.description || d.text));
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      consoleErrors.push("console.error: " + msg.params.args.map(a => a.value ?? a.description ?? "").join(" "));
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "warning") {
      consoleWarnings.push(msg.params.args.map(a => a.value ?? a.description ?? "").join(" "));
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      consoleErrors.push("log: " + msg.params.entry.text);
    }
  });

  const evalJS = async (expression, awaitPromise = false) => {
    const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, sessionId);
    if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const waitFor = async (expression, ms = 12000, label = expression) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await evalJS(expression)) return true; } catch (e) { /* aún no */ }
      await sleep(150);
    }
    throw new Error("Timeout esperando: " + label);
  };
  const click = sel => evalJS(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const shot = async name => {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
    writeFileSync(join(artifacts, name + ".png"), Buffer.from(data, "base64"));
  };

  /* ---------- recorrido ---------- */
  await cdp.send("Page.navigate", { url: APP_URL }, sessionId);
  await waitFor(`!!document.querySelector('[data-mode]')`, 15000, "onboarding paso 1");
  ok("Onboarding visible (paso 1, tarjetas de modo)", true);
  ok("CSP estricta presente", await evalJS(`!!document.querySelector('meta[http-equiv="Content-Security-Policy"]')`));
  ok("Sin plugins nativos en escritorio → modo demo anunciado", await evalJS(`document.body.textContent.includes('modo demo')`));

  // entrar en demo
  ok("Botón 'Probar sin servidor' funciona", await click("#ob-demo"));
  await waitFor(`document.querySelectorAll('.sessioncard').length >= 4`, 8000, "home demo con 4 sesiones");
  ok("Home demo: 4 tarjetas de sesión", true);
  await shot("01-home-demo");

  // saltar tour si aparece
  await sleep(600);
  if (await evalJS(`!!document.querySelector('#tour-skip')`)) await click("#tour-skip");

  // sesión con permiso pendiente (s1)
  await evalJS(`document.querySelector('.sessioncard').click()`);
  await waitFor(`!!document.querySelector('.permcard[data-perm]')`, 8000, "tarjeta de permiso");
  ok("Chat demo: tarjeta de permiso pendiente visible", true);
  await shot("02-permiso-pendiente");
  await click('.permcard [data-decision="once"]');
  await waitFor(`!!document.querySelector('.permcard.done')`, 8000, "permiso concedido");
  ok("Permiso 'Una vez' → tarjeta concedida", true);
  await waitFor(`!!document.querySelector('.chathead .chip.idle')`, 20000, "streaming demo termina (chip inactiva)");
  ok("Streaming palabra a palabra completes → sesión inactiva", true);
  await shot("03-chat-terminado");

  // nueva sesión + rechazo de permiso
  await click("#chat-back");
  await waitFor(`!!document.querySelector('.fab')`, 5000, "volver a home");
  await click(".fab");
  await waitFor(`!!document.querySelector('#composer')`, 5000, "chat nuevo");
  await evalJS(`(() => { const ta = document.querySelector('#composer'); ta.value = 'Prueba de humo OMEGA'; ta.dispatchEvent(new Event('input')); return true; })()`);
  await click("#sendbtn");
  await waitFor(`!!document.querySelector('.permcard[data-perm]')`, 15000, "permiso tras enviar (demo)");
  ok("Enviar mensaje demo → agente simulado pide permiso", true);
  await click('.permcard [data-decision="reject"]');
  await waitFor(`!!document.querySelector('.permcard.rejected')`, 8000, "permiso rechazado");
  ok("Permiso 'Rechazar' → tarjeta rechazada", true);
  await waitFor(`!!document.querySelector('.chathead .chip.idle')`, 15000, "alternativa tras rechazo");
  ok("Tras rechazo el agente propone alternativa y queda inactivo", true);

  // sesiones y ajustes
  await click("#chat-back");
  await click('[data-nav="sessions"]');
  await waitFor(`document.querySelectorAll('.listrow').length >= 4`, 5000, "lista de sesiones");
  ok("Pantalla Sesiones: lista agrupada", true);
  await click('[data-nav="settings"]');
  await waitFor(`!!document.querySelector('[data-sub="appearance"]')`, 5000, "ajustes");
  await click('[data-sub="appearance"]');
  await click('[data-theme-set="light"]');
  await waitFor(`document.querySelector('#phone').dataset.theme === 'light'`, 3000, "tema claro");
  ok("Apariencia: cambio a tema claro en vivo", true);
  await click('[data-theme-set="dark"]');
  await click('[data-back="settings"]');

  // notificaciones: permisos del dispositivo y 5 tipos de aviso
  await click('[data-sub="notifications"]');
  await waitFor(`document.querySelectorAll('[data-notif]').length === 5`, 3000, "ajustes de notificaciones");
  ok("Ajustes › Notificaciones: 5 tipos de aviso configurables", true);
  ok("Avisos de permiso, pregunta, interrupción y fin activados por defecto", await evalJS(`["notifPerm","notifQuestion","notifInterrupted","notifDone"].every(k => document.querySelector('[data-notif="' + k + '"]').checked)`));
  ok("Aviso de conexión desactivado por defecto", await evalJS(`!document.querySelector('[data-notif="notifConn"]').checked`));
  await evalJS(`(() => { const i = document.querySelector('[data-notif="notifDone"]'); i.checked = false; i.dispatchEvent(new Event("change")); return true; })()`);
  await waitFor(`JSON.parse(localStorage.getItem('ocp_prefs')).notifDone === false`, 2000, "pref notifDone false");
  ok("Preferencia de notificación se guarda en localStorage", true);
  await evalJS(`(() => { const i = document.querySelector('[data-notif="notifDone"]'); i.checked = true; i.dispatchEvent(new Event("change")); return true; })()`);
  await waitFor(`JSON.parse(localStorage.getItem('ocp_prefs')).notifDone === true`, 2000, "pref notifDone true");
  await click('[data-back="settings"]');
  await waitFor(`!!document.querySelector('[data-sub="security"]')`, 3000, "volver a ajustes");

  // bloqueo + PIN demo
  await click('[data-sub="security"]');
  await waitFor(`!!document.querySelector('#sec-locknow')`, 3000, "seguridad");
  await click("#sec-locknow");
  await waitFor(`!!document.querySelector('#pinpad')`, 3000, "pantalla de bloqueo");
  ok("Bloqueo de app: pantalla de PIN", true);
  for (const d of ["1", "2", "3", "4"]) {
    await click(`#pinpad [data-digit="${d}"]`);
    await sleep(60);
  }
  await waitFor(`window.__ocp && window.__ocp.screen() === 'home'`, 6000, "desbloqueo con PIN 1234");
  ok("PIN demo 1234 desbloquea la app", true);
  await shot("04-home-final");

  // onboarding completo de 3 pasos (escritorio: conectar simulado → demo)
  await evalJS(`localStorage.clear()`);
  await cdp.send("Page.navigate", { url: APP_URL }, sessionId);
  await waitFor(`!!document.querySelector('[data-mode]')`, 10000, "onboarding tras recarga");
  await click('[data-mode="lan"]');
  await click("#ob-next");
  await waitFor(`!!document.querySelector('#ob-url')`, 3000, "paso 2 URL");
  ok("Onboarding paso 1→2 (Continuar sin URL previa)", true);
  await click("#ob-example");
  await click("#ob-next");
  await waitFor(`!!document.querySelector('#ob-connect')`, 3000, "paso 3 llave");
  ok("Onboarding paso 2→3 (dirección de ejemplo)", true);
  await click('[data-keytab="manual"]');
  await evalJS(`(() => { const k = document.querySelector('#ob-key'); if (!k) return false; k.value = 'demo-pass'; return true; })()`);
  await click("#ob-connect");
  await waitFor(`document.querySelectorAll('.sessioncard').length >= 4`, 10000, "home demo tras conectar");
  ok("Onboarding paso 3→home (Conectar simulado en escritorio)", true);

  // estado final sin errores
  ok("Cero errores de consola / excepciones / violaciones CSP", consoleErrors.length === 0,
    consoleErrors.length ? consoleErrors.slice(0, 5).join(" | ") : "0 errores");
  if (consoleWarnings.length) console.log("Avisos (no fallos):", consoleWarnings.slice(0, 5));

  const failed = results.filter(r => !r.pass).length;
  console.log(`\n[smoke] ${results.length - failed}/${results.length} pruebas PASS · artefactos en test-artifacts/`);
  process.exitCode = failed ? 1 : 0;
} catch (e) {
  console.error("[smoke] ERROR:", e.message);
  if (consoleErrors.length) console.error("Errores de consola capturados:", consoleErrors.slice(0, 8));
  process.exitCode = 1;
} finally {
  try { if (cdp) await cdp.send("Browser.close"); } catch (e) { /* noop */ }
  try { browser?.kill(); } catch (e) { /* noop */ }
  try { server.kill(); } catch (e) { /* noop */ }
  setTimeout(() => process.exit(process.exitCode || 0), 500);
}
