// Modo demo: datos falsos y agente simulado (portado del prototipo).
// Se usa cuando no hay conexión configurada o el usuario elige "Probar sin servidor".
// No hace ninguna petición de red.
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function demoSessions() {
  return [
    { id: "s1", title: "Arreglar el error del login", status: "permission", ts: Date.now() - 120000, demo: true,
      snippet: "El agente necesita tu aprobación para ejecutar un comando",
      msgs: [
        { kind: "user", text: "El login falla con el botón nuevo. Arréglalo, por favor." },
        { kind: "tool", tid: "t1", icon: "📖", label: "Leyó 3 archivos", detail: "src/login.js · src/auth.js · tests/login.test.js", note: "Esto ocurrió en tu PC" },
        { kind: "text", text: "Encontré el problema: el botón nuevo llama a una función que cambió de nombre. Ya preparé la corrección y quiero comprobar que no rompe nada." },
        { kind: "permission", id: "p1", state: "pending", action: "execute", cmd: "npm test",
          why: "Sirve para comprobar que los cambios no rompen nada. Ejecuta las pruebas de tu proyecto." }
      ] },
    { id: "s2", title: "Revisar el proyecto RongoBoost", status: "working", ts: Date.now() - 300000, demo: true,
      snippet: "El agente está leyendo los archivos de la carpeta src…",
      msgs: [
        { kind: "user", text: "Revisa el proyecto RongoBoost y dime si hay algo mejorable." },
        { kind: "tool", tid: "t2", icon: "🔍", label: "Buscó en el proyecto", detail: "Buscó «TODO» y «FIXME» en 134 archivos", note: "Esto ocurrió en tu PC" },
        { kind: "status", text: "El agente está leyendo los archivos de la carpeta src…" }
      ] },
    { id: "s3", title: "Ideas para el juego de Roblox", status: "idle", ts: Date.now() - 86400000, demo: true,
      snippet: "Terminó: te dejó 3 ideas con pros y contras",
      msgs: [
        { kind: "user", text: "Dame 3 ideas para el juego idle de Roblox." },
        { kind: "text", text: "Aquí tienes 3 ideas con pros y contras:\n\n1. Mascotas coleccionables — fácil de entender, monetiza bien.\n2. Mundo compartido con amigos — más social, más trabajo.\n3. Eventos por temporadas — retención alta, requiere planificación." }
      ] },
    { id: "s4", title: "Limpiar temporales del PC", status: "idle", ts: Date.now() - 3 * 86400000, demo: true,
      snippet: "Terminó: 2,6 GB liberados",
      msgs: [
        { kind: "user", text: "Limpia los temporales del PC, sin tocar nada de trabajo." },
        { kind: "text", text: "Listo: liberé 2,6 GB de archivos temporales. No toqué nada de tus carpetas de trabajo." }
      ] }
  ];
}

// ctx lo provee app.js: {alive, push, setStatus, setChip, streamText, render, toast, vibrate}
export async function runDemoAgent(s, ctx) {
  ctx.setStatus(`⚙️ Qué pasa ahora: el agente está pensando… <span class="thinking"><i></i><i></i><i></i></span>`);
  await sleep(1000); if (!ctx.alive()) return;

  ctx.push({ kind: "tool", tid: "t" + Date.now(), icon: "🔍", label: "Buscó en el proyecto", detail: "Buscó palabras clave relacionadas con tu petición en 12 archivos", note: "Esto ocurrió en tu PC" });
  ctx.setStatus("⚙️ Qué pasa ahora: el agente está leyendo archivos de tu proyecto.");
  await sleep(700); if (!ctx.alive()) return;

  await ctx.streamText("Ya identifiqué lo que hay que hacer. Preparé los cambios y ahora quiero comprobar que todo sigue funcionando.");
  if (!ctx.alive()) return;

  const perm = { kind: "permission", id: "p" + Date.now(), state: "pending", action: "execute", cmd: "npm test",
    why: "Sirve para comprobar que los cambios no rompen nada. Ejecuta las pruebas de tu proyecto." };
  ctx.push(perm);
  s.status = "permission"; s.snippet = "El agente necesita tu aprobación para ejecutar un comando";
  ctx.setStatus("🛡️ El agente necesita tu permiso para continuar.");
  ctx.setChip("permission");
  ctx.vibrate([25, 50, 25]);
  ctx.toast("🛡️ El agente pide permiso");
}

export async function demoDecide(s, m, decision, ctx) {
  if (decision === "reject") {
    s.status = "working"; ctx.render();
    ctx.setStatus("⚙️ Qué pasa ahora: el agente busca otra forma.");
    await sleep(900); if (!ctx.alive()) return;
    ctx.push({ kind: "text", text: "Entendido, no ejecutaré nada. Puedo revisar el código manualmente y proponerte una alternativa que no necesite ese comando." });
    s.status = "idle"; s.snippet = "Permiso rechazado: el agente propone una alternativa";
    ctx.setStatus("💬 Esperando tu próximo mensaje.");
    ctx.setChip("idle");
    return;
  }
  s.status = "working"; ctx.render();
  ctx.setStatus("⚙️ Qué pasa ahora: el agente está ejecutando el comando aprobado.");
  await sleep(800); if (!ctx.alive()) return;
  ctx.push({ kind: "tool", tid: "t" + Date.now(), icon: "⌨️", label: "Ejecutó un comando", detail: "$ " + m.cmd + "\n\n12 pruebas pasaron · 0 fallaron (4,2 s)", note: "Esto ocurrió en tu PC, con tu permiso" });
  await sleep(600); if (!ctx.alive()) return;
  const acc = await ctx.streamText("Listo: todas las pruebas pasan. El problema quedó corregido y no se tocó nada más. ¿Quieres que revise algo más?");
  if (!ctx.alive()) return;
  s.status = "idle"; s.snippet = "Terminó: " + acc.slice(0, 60) + "…";
  ctx.setStatus("💬 Esperando tu próximo mensaje.");
  ctx.setChip("idle");
  ctx.toast("✅ Tarea terminada");
}
