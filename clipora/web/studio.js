/* Clipora Studio — editor de video no lineal tipo CapCut (Video Studio).
   Zonas: barra superior (espacios de trabajo, proyecto, deshacer, lienzo, EditPilot, exportar) · panel izquierdo
   (medios, audio, texto, subtítulos, efectos, transiciones, plantillas, IA, utilidades) · visor en <canvas> ·
   inspector contextual · timeline multipista · EditPilot. Design / AI Studio / Insight están en studio2.js. */
"use strict";
(() => {

// ====================================================================== estado
const ST = {
  p: null, pid: null, hist: [], fut: [], sel: null, t: 0, playing: false, zoom: 60, snap: true, tab: "media",
  inspTab: "basico", ws: "video", pilot: false, safe: "", antes: false, sucio: false, guardadoTimer: null,
  medias: new Map(), imgs: new Map(), picos: new Map(), jobs: [], sistema: null, chat: [], propuesta: null, vista: null,
  bbox: {}, ultHist: 0, raf: 0, ultTick: 0, sondeo: null, tlH: null,
};
const ASPS = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080], "4:5": [1080, 1350], "3:4": [1080, 1440], "21:9": [2520, 1080], "4:3": [1440, 1080], "2:3": [1080, 1620], "2.35:1": [2538, 1080], "2:1": [2160, 1080] };
const ALTO = { video: 58, audio: 46, text: 30, effect: 30 };
const TIPO_NOM = { video: "Video", audio: "Audio", text: "Texto", effect: "Efectos" };
const FILTRO_NOM = { normal: "Normal", bn: "B/N", bn_contraste: "B/N drama", sepia: "Sepia", calido: "Cálido", frio: "Frío", vivido: "Vívido", cine: "Cine", retro: "Retro", dramatico: "Dramático", pastel: "Pastel", noche: "Noche", dorado: "Dorado", teal_orange: "Teal & Orange" };
const FILTRO_CSS = { normal: "", bn: "grayscale(1) contrast(1.08)", bn_contraste: "grayscale(1) contrast(1.35)", sepia: "sepia(1)", calido: "sepia(.22) saturate(1.12)", frio: "hue-rotate(12deg) saturate(.9) brightness(1.02)", vivido: "saturate(1.4) contrast(1.08)", cine: "contrast(1.12) saturate(.82)", retro: "sepia(.35) contrast(.95) saturate(.9)", dramatico: "contrast(1.25) saturate(1.15) brightness(.95)", pastel: "saturate(.75) brightness(1.05) contrast(.92)", noche: "brightness(.85) saturate(.8) hue-rotate(10deg)", dorado: "sepia(.4) saturate(1.25)", teal_orange: "contrast(1.06) saturate(1.15) hue-rotate(-8deg)" };
const EFECTO_NOM = { desenfoque: "Desenfoque", vineta: "Viñeta", bn: "Blanco y negro", sepia: "Sepia", grano: "Grano", flash: "Flash", invertir: "Invertir", nitidez: "Nitidez", vhs: "VHS retro", oscuro: "Oscurecer",
  glitch: "Glitch", lente: "Lente (ojo de pez)", distorsion: "Distorsión", tv: "TV antigua", comic: "Cómic", pixelar: "Pixelar", "sueño": "Sueño", frio: "Frío", calido: "Cálido", posterizar: "Posterizar", ajuste: "Capa de ajuste", mosaico: "Mosaico / censura" };
const EFECTO_CAT = { "Tendencias": ["glitch", "vhs", "flash", "sueño"], "Lente": ["lente", "distorsion", "desenfoque", "vineta"], "Retro": ["vhs", "tv", "sepia", "grano"], "Glitch": ["glitch", "pixelar", "invertir"], "Cómic": ["comic", "posterizar"], "Color": ["bn", "frio", "calido", "oscuro", "nitidez"] };
const TRANS_NOM = { ninguna: "Ninguna", fundido: "Fundido", disolver: "Superposición (disolver)", negro: "Desde negro", blanco: "Destello blanco", luz: "Efecto de luz", zoom: "Zoom", camara: "Cámara (zoom fuerte)", deslizar_izq: "Deslizar ←", deslizar_der: "Deslizar →", deslizar_arriba: "Deslizar ↑", desenfoque: "Desenfoque", glitch: "Glitch", circulo: "Máscara círculo", sacudida: "Sacudida" };
const BLEND_CSS = { normal: "source-over", screen: "screen", multiply: "multiply", overlay: "overlay", lighten: "lighten", darken: "darken", addition: "lighter", difference: "difference", softlight: "soft-light", hardlight: "hard-light", colordodge: "color-dodge", colorburn: "color-burn", exclusion: "exclusion" };
const CURVAS = { "Jump Cut": [[0, 1], [0.45, 1], [0.5, 8], [0.55, 1], [1, 1]], "Montaje": [[0, 1], [0.3, 3], [0.5, 0.4], [0.7, 3], [1, 1]], "Héroe": [[0, 1.5], [0.4, 0.3], [0.6, 0.3], [1, 1.5]], "Bala": [[0, 3], [0.45, 0.2], [0.55, 0.2], [1, 3]], "Salto": [[0, 0.5], [0.5, 4], [1, 0.5]], "Flash in": [[0, 4], [0.35, 1], [1, 1]], "Flash out": [[0, 1], [0.65, 1], [1, 4]] };
const TEXTO_PRESETS = [
  { n: "Título", t: "TÍTULO", size: 110, color: "#FFFFFF", stroke: 7, animation: "pop", uppercase: true },
  { n: "Subtítulo", t: "Escribe aquí", size: 64, color: "#FFFFFF", stroke: 4, animation: "fundido" },
  { n: "Caja roja", t: "NUEVO", size: 72, color: "#FFFFFF", background: "#FF2D55", animation: "rebote", uppercase: true },
  { n: "Amarillo viral", t: "¡MIRA ESTO!", size: 96, color: "#FFE81A", stroke: 8, animation: "pop", uppercase: true },
  { n: "Neón", t: "neón", size: 90, color: "#FF3DDB", stroke: 3, stroke_color: "#2A0033", animation: "fundido" },
  { n: "Máquina", t: "escribiendo...", size: 60, color: "#FFFFFF", background: "#111111", font: "Consolas", animation: "maquina" },
  { n: "Llamado a la acción", t: "SÍGUEME 👉", size: 80, color: "#FFFFFF", background: "#5AA9FF", animation: "deslizar", uppercase: true },
  { n: "Meme", t: "CUANDO...", size: 96, color: "#FFFFFF", stroke: 8, font: "Impact", animation: "ninguna", uppercase: true },
  { n: "Elegante", t: "Elegante", size: 76, color: "#F5E6C4", stroke: 2, font: "Georgia", animation: "fundido" },
];
const FUENTES = ["Arial Black", "Arial", "Impact", "Segoe UI", "Georgia", "Consolas", "Comic Sans MS", "Trebuchet MS", "Verdana", "Times New Roman", "Courier New", "Tahoma"];
const SAFE = {
  tiktok: { n: "TikTok", zonas: [[0, 0, 1, 0.1, "barra superior"], [0.86, 0.3, 0.14, 0.5, "botones"], [0, 0.82, 1, 0.18, "texto y música"]] },
  reels: { n: "Reels", zonas: [[0, 0, 1, 0.09, "cámara/menú"], [0.86, 0.45, 0.14, 0.4, "botones"], [0, 0.8, 1, 0.2, "descripción"]] },
  shorts: { n: "Shorts", zonas: [[0, 0, 1, 0.08, "búsqueda"], [0.85, 0.38, 0.15, 0.45, "botones"], [0, 0.83, 1, 0.17, "título y canal"]] },
};

const uidJ = (p = "") => p + Math.random().toString(36).slice(2, 12);
const asset = (id) => ST.p?.assets.find((a) => a.id === id);
const pistaDe = (cid, p = ST.p) => p?.tracks.find((t) => t.clips.some((c) => c.id === cid));
const clipDe = (cid, p = ST.p) => { for (const t of p?.tracks || []) { const c = t.clips.find((x) => x.id === cid); if (c) return c; } return null; };
const durProy = (p = ST.p) => Math.max(0, ...(p?.tracks || []).flatMap((t) => t.clips.map((c) => c.timeline_end)), ...((p?.captions?.segments) || []).map((s) => s.end));
const fps = () => ST.p?.canvas?.fps || 30;
function tc(s) { s = Math.max(0, s || 0); const f = Math.floor((s % 1) * fps()); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = Math.floor(s) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}<small>:${String(f).padStart(2, "0")}</small>`; }
const tcCorto = (s) => { const m = Math.floor(s / 60), x = s - m * 60; return `${m}:${x < 10 ? "0" : ""}${x.toFixed(x < 10 && ST.zoom > 120 ? 1 : 0)}`; };

// ---------------------------------------------------------------------- velocidad (igual que el render)
function tramos(c) {
  const si = c.source_in || 0, so = c.source_out || 0, t0 = c.timeline_start;
  const sp = c.speed || {};
  if (sp.mode === "curve" && (sp.points || []).length >= 2) {
    const pts = [...sp.points].sort((a, b) => a.t - b.t), n = 8, out = [];
    let s = si, t = t0; const d = (so - si) / n;
    for (let k = 0; k < n; k++) {
      const x = (k + 0.5) / n; let v = pts[pts.length - 1].v;
      for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; if (a.t <= x && x <= b.t) { v = a.v + (b.v - a.v) * (x - a.t) / Math.max(b.t - a.t, 1e-6); break; } }
      v = clamp(v, 0.1, 100); out.push([s, s + d, t, v]); s += d; t += d / v;
    }
    return out;
  }
  const v = clamp(Number(sp.value) || 1, 0.1, 100);
  return [[si, so > si ? so : si + (c.timeline_end - t0) * v, t0, v]];
}
const durVel = (c) => tramos(c).reduce((a, [s0, s1, , v]) => a + (s1 - s0) / v, 0);
function srcT(c, t) {
  for (const [s0, s1, t0, v] of tramos(c)) { const d = (s1 - s0) / v; if (t < t0 + d + 1e-6) { let x = s0 + (t - t0) * v; if (c.reverse) x = (c.source_out || 0) - (x - (c.source_in || 0)); return [x, v]; } }
  return [c.source_out || 0, 1];
}
function kfVal(c, prop, t, base) {
  const kf = (c.keyframes || {})[prop];
  if (!kf || !kf.length) return base;
  const lt = t - c.timeline_start, pts = [...kf].sort((a, b) => a.t - b.t);
  if (lt <= pts[0].t) return pts[0].v;
  for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; if (lt <= b.t) { let x = (lt - a.t) / Math.max(b.t - a.t, 1e-3);
    x = a.ease === "in" ? x * x : a.ease === "out" ? 1 - (1 - x) ** 2 : (a.ease === "inout" || a.ease === "bezier") ? x * x * (3 - 2 * x) : x; return a.v + (b.v - a.v) * x; } }
  return pts[pts.length - 1].v;
}

// ====================================================================== historial y guardado
const instant = () => JSON.stringify({ tracks: ST.p.tracks, captions: ST.p.captions, canvas: ST.p.canvas, markers: ST.p.markers, name: ST.p.name });
function pushHist() { ST.hist.push(instant()); if (ST.hist.length > 300) ST.hist.shift(); ST.fut = []; ST.ultHist = Date.now(); }
function cambio(fn, { tl = true, insp = true } = {}) { pushHist(); fn(); tocado({ tl, insp }); }
function cambioSuave(fn) { if (Date.now() - ST.ultHist > 700) pushHist(); else ST.ultHist = Date.now(); fn(); tocado({ tl: false, insp: false }); }
function tocado({ tl = true, insp = true } = {}) { ST.sucio = true; marcaGuardado(); programarGuardado(); if (tl) pintarTL(); if (insp) pintarInsp(); dibujar(); }
function deshacer() { if (!ST.hist.length) return; ST.fut.push(instant()); Object.assign(ST.p, JSON.parse(ST.hist.pop())); if (ST.sel && !clipDe(ST.sel)) ST.sel = null; tocado(); }
function rehacer() { if (!ST.fut.length) return; ST.hist.push(instant()); Object.assign(ST.p, JSON.parse(ST.fut.pop())); tocado(); }
function marcaGuardado(txt) { const el = $("#st-guardado"); if (el) el.textContent = txt || (ST.sucio ? "Sin guardar…" : "Guardado"); }
function programarGuardado() { clearTimeout(ST.guardadoTimer); ST.guardadoTimer = setTimeout(guardarYa, 1200); }
async function guardarYa() {
  if (!ST.p || !ST.sucio) return;
  clearTimeout(ST.guardadoTimer);
  const p = ST.p; ST.sucio = false; marcaGuardado("Guardando…");
  try {
    const r = await api(`/api/studio/proyectos/${p.project_id}`, { method: "PUT", body: { name: p.name, canvas: p.canvas, tracks: p.tracks, captions: p.captions, markers: p.markers, export: p.export, assets: p.assets } });
    mezclarAssets(r.assets); marcaGuardado("Guardado ✓");
  } catch (e) { ST.sucio = true; marcaGuardado("Error al guardar"); toast(e.message, "err"); }
}
function mezclarAssets(srv) {
  if (!srv || !ST.p) return;
  const loc = new Map(ST.p.assets.map((a) => [a.id, a]));
  ST.p.assets = srv.map((a) => ({ ...(loc.get(a.id) || {}), ...a }));
}

// ====================================================================== entrada: #/studio y #/studio/<pid>/<ws>
async function pgStudio(pid, ws) {
  if (!pid) { cerrarStudio(); return lanzador(); }
  await abrirStudio(pid, ws);
}
RUTAS.studio = (...a) => pgStudio(...a);
TITULOS.studio = "Studio";

async function lanzador() {
  const [ps, tpls] = await Promise.all([api("/api/studio/proyectos"), api("/api/studio/plantillas").catch(() => [])]);
  $("#view").innerHTML = `
    <h1 class="h-hero"><span class="grad">Clipora</span> <span class="grad-2">Studio</span></h1>
    <p class="sub">Editor multipista tipo CapCut: video, audio, subtítulos, diseño gráfico e IA generativa — todo en tu equipo, exporta hasta 8K a 60 FPS.</p>
    <section class="card"><h2 class="card-title">${ico("plus")} Nuevo proyecto de video</h2>
      <div class="st-nuevo-asp">${Object.entries({ "9:16": "TikTok · Reels", "16:9": "YouTube", "1:1": "Cuadrado", "4:5": "Feed", "21:9": "Cine" }).map(([a, n]) => {
        const [w, h] = ASPS[a]; const k = 2.2 / Math.max(w, h);
        return `<button data-st-nuevo="${a}"><i style="width:${w * k}rem;height:${h * k}rem"></i>${a}<small class="muted">${n}</small></button>`; }).join("")}
      <button data-st-ir="design">${ico("palette")}Design Studio<small class="muted">portadas, logos, memes</small></button>
      <button data-st-ir="ai">${ico("sparkle")}AI Studio<small class="muted">video e imagen con IA</small></button>
      <button data-st-ir="insight">${ico("bulb")}Smart Insight<small class="muted">ideas, guiones, plantillas</small></button></div>
    </section>
    <div class="sec-head"><h2 class="h2">${ico("folder")} Mis proyectos del Studio <span class="count">(${ps.length})</span></h2></div>
    <div class="st-home-grid">${ps.map((p) => `<div class="st-proy" data-st-abrir="${p.project_id}">
        <div class="im" style="${p.portada ? `background-image:url('${p.portada}')` : ""}">${p.portada ? "" : ico("film")}</div>
        <div class="tx"><b>${esc(p.name)}</b><small>${p.canvas?.aspect_ratio || ""} · ${fmtDur(p.duracion)} · ${p.n_assets} medios · ${fmtFecha(p.actualizado)}</small>
        <div class="row" style="gap:.3rem;margin-top:.4rem"><button class="btn sm" data-st-dup="${p.project_id}">${ico("copy")}</button><button class="btn sm peligro" data-st-borrar="${p.project_id}">${ico("trash")} Borrar</button></div></div></div>`).join("") || `<div class="vacio">Aún no tienes proyectos del Studio.</div>`}</div>
    <div class="sec-head"><h2 class="h2">${ico("grid")} Empieza con una plantilla</h2><div class="acc"><a class="btn sm" href="#/studio/_/insight">Ver todas</a></div></div>
    <div class="st-home-grid">${tpls.slice(0, 8).map((t) => `<div class="st-tpl" data-st-tpl="${t.id}"><canvas width="240" height="${Math.round(240 * ASPS[t.aspecto][1] / ASPS[t.aspecto][0])}" data-tpl-prev="${t.id}"></canvas><div class="tx"><b>${esc(t.nombre)}</b><small>${t.categorias.map((c) => c.split(":")[1]).join(" · ")}</small></div></div>`).join("")}</div>`;
  window.dibujarPlantillas && window.dibujarPlantillas(tpls);
}
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  const nv = t.closest("[data-st-nuevo]");
  if (nv) { const n = await pedirTexto("Nombre del proyecto", "Mi video", "Crear"); if (!n) return; const p = await api("/api/studio/proyectos", { method: "POST", body: { name: n, aspect: nv.dataset.stNuevo, fps: 30 } }); location.hash = `#/studio/${p.project_id}`; return; }
  const ir = t.closest("[data-st-ir]"); if (ir) { location.hash = `#/studio/_/${ir.dataset.stIr}`; return; }
  const bo = t.closest("[data-st-borrar]");
  if (bo) { ev.stopPropagation(); if (await confirmar("Borrar proyecto del Studio", "Se borran sus medios subidos y renders dentro de la app (las copias exportadas a tu carpeta se mantienen).")) { await api(`/api/studio/proyectos/${bo.dataset.stBorrar}`, { method: "DELETE" }); toast("Proyecto borrado"); lanzador(); } return; }
  const du = t.closest("[data-st-dup]"); if (du) { ev.stopPropagation(); await api(`/api/studio/proyectos/${du.dataset.stDup}/duplicar`, { method: "POST" }); toast("Proyecto duplicado"); lanzador(); return; }
  const ab = t.closest("[data-st-abrir]"); if (ab) { location.hash = `#/studio/${ab.dataset.stAbrir}`; return; }
  const tp = t.closest("[data-st-tpl]"); if (tp && window.usarPlantilla) { window.usarPlantilla(tp.dataset.stTpl); }
});

async function abrirStudio(pid, ws) {
  const root = $("#studio");
  if (!ST.sistema) ST.sistema = await api("/api/studio/sistema").catch(() => ({}));
  if (pid !== "_" && pid !== ST.pid) {
    await guardarYa();
    let p; try { p = await api(`/api/studio/proyectos/${pid}`); } catch (e) { toast(e.message, "err"); location.hash = "#/studio"; return; }
    limpiarMedios(); ST.p = p; ST.pid = pid; ST.hist = []; ST.fut = []; ST.sel = null; ST.t = 0; ST.chat = []; ST.propuesta = null; ST.vista = null;
    ST.zoom = clamp(900 / Math.max(10, durProy()), 8, 160);
  }
  if (pid === "_") { ST.p = ST.p && ST.pid ? ST.p : null; }
  ST.ws = ws || (pid === "_" ? "design" : "video");
  root.hidden = false; document.body.style.overflow = "hidden";
  pintarStudio();
  clearInterval(ST.sondeo); ST.sondeo = setInterval(sondeoStudio, 2000);
}
function cerrarStudio() {
  const root = $("#studio"); if (!root || root.hidden) return;
  pausar(); guardarYa(); root.hidden = true; root.innerHTML = ""; document.body.style.overflow = ""; clearInterval(ST.sondeo); cancelAnimationFrame(ST.raf);
}
window.cerrarStudio = cerrarStudio;
function limpiarMedios() { ST.medias.forEach((m) => { try { m.pause(); m.removeAttribute("src"); m.load(); } catch { /* */ } m.remove(); }); ST.medias.clear(); }

async function sondeoStudio() {
  if ($("#studio").hidden) return;
  const pendientes = ST.p?.assets.some((a) => !["listo", "error"].includes(a.estado));
  const activos = ST.jobs.some((j) => ["en cola", "renderizando"].includes(j.estado));
  try {
    if (activos || pendientes || !ST.jobs.length) { ST.jobs = await api("/api/studio/render"); pintarJobs(); }
    if (pendientes && ST.p && ST.pid) {
      const p = await api(`/api/studio/proyectos/${ST.pid}`);
      const antes = JSON.stringify(ST.p.assets.map((a) => [a.id, a.estado, a.proxy_url, a.tira]));
      mezclarAssets(p.assets);
      if (JSON.stringify(ST.p.assets.map((a) => [a.id, a.estado, a.proxy_url, a.tira])) !== antes) { if (ST.tab === "media" || ST.tab === "audio") pintarPanelIzq(); pintarTL(); dibujar(); }
    }
    // subtítulos generados en segundo plano: se traen al terminar
    for (const j of ST.jobs) if (j.tipo === "subtitulos" && j.estado === "listo" && !j._visto && j.pid === ST.pid) {
      j._visto = true; const p = await api(`/api/studio/proyectos/${ST.pid}`); cambio(() => { ST.p.captions = p.captions; }); toast(`Subtítulos listos (${j.segmentos} frases)`); if (ST.tab === "subs") pintarPanelIzq();
    }
    for (const j of ST.jobs) if (["descarga", "ia", "trim", "convertir", "comprimir", "mejorar", "limpiar-audio", "quitar-fondo-video"].includes(j.tipo) && j.estado === "listo" && !j._visto2 && j.pid === ST.pid) {
      j._visto2 = true; const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets); if (ST.tab === "media") pintarPanelIzq();
    }
  } catch { /* servidor ocupado */ }
}

// ====================================================================== estructura
function pintarStudio() {
  const p = ST.p, root = $("#studio");
  const enVideo = ST.ws === "video";
  root.innerHTML = `
    <header class="st-top">
      <a class="st-ib" href="#/studio" title="Volver a Clipora">${ico("chev-l")}</a>
      <div class="brand-mini"><i><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg></i>Studio</div>
      <div class="st-ws">${[["video", "film", "Video Studio"], ["design", "palette", "Design Studio"], ["ai", "sparkle", "AI Studio"], ["insight", "bulb", "Insight & Plantillas"]].map(([k, i, n]) =>
        `<button class="${ST.ws === k ? "on" : ""}" data-ws="${k}" title="${n}">${ico(i)}<span>${n}</span></button>`).join("")}</div>
      ${p ? `<input class="st-nombre" id="st-nombre" value="${esc(p.name)}" title="Nombre del proyecto">
        <span class="st-guardado" id="st-guardado">Guardado</span>` : `<span class="muted small">Sin proyecto de video abierto</span>`}
      <span class="grow"></span>
      <span class="st-jobs" id="st-jobs" data-st="ver-jobs"></span>
      ${p && enVideo ? `
        <button class="st-ib" data-st="deshacer" title="Deshacer (Ctrl+Z)">${ico("undo")}</button>
        <button class="st-ib" data-st="rehacer" title="Rehacer (Ctrl+Y)">${ico("redo")}</button>
        <select class="sm-sel" id="st-asp" title="Relación de aspecto del lienzo">${Object.keys(ASPS).map((a) => `<option ${p.canvas.aspect_ratio === a ? "selected" : ""}>${a}</option>`).join("")}</select>
        <select class="sm-sel" id="st-fps" title="Cuadros por segundo">${[24, 25, 30, 50, 60].map((f) => `<option value="${f}" ${p.canvas.fps === f ? "selected" : ""}>${f} FPS</option>`).join("")}</select>
        <button class="st-btn ${ST.pilot ? "on" : ""}" data-st="pilot">${ico("robot")} EditPilot</button>
        <button class="st-btn cta" data-st="exportar">${ico("download")} Exportar</button>` : ""}
    </header>
    <div class="st-ws-cuerpo" id="st-ws">${enVideo ? (p ? htmlVideoStudio() : htmlElegirProyecto()) : ""}</div>`;
  if (!enVideo) { window.pintarEspacioSt && window.pintarEspacioSt(ST.ws); pintarJobs(); return; }
  if (!p) return pintarJobs();
  pintarPanelIzq(); pintarInsp(); pintarTL(); pintarPilot(); ajustarLienzo(); dibujar(); pintarJobs();
  $("#st-lw").addEventListener("scroll", (e) => { $("#st-heads").scrollTop = e.target.scrollTop; });
  new ResizeObserver(() => { ajustarLienzo(); dibujar(); }).observe($("#st-lienzo-wrap"));
}
function htmlElegirProyecto() {
  return `<div style="padding:2rem;overflow:auto"><h2>Abre o crea un proyecto de video</h2><div id="st-elegir" class="st-home-grid"></div></div>`;
}
function htmlVideoStudio() {
  return `<div class="st-cuerpo" style="--tl-h:${ST.tlH || "17rem"}">
    <div class="st-arriba">
      <nav class="st-tabs">${[["media", "film", "Medios"], ["audio", "music", "Audio"], ["texto", "text", "Texto"], ["subs", "hash", "Subtítulos"], ["efectos", "wand", "Efectos"], ["trans", "transition", "Transic."], ["stickers", "star", "Stickers"], ["plantillas", "grid", "Plantillas"], ["marca", "tag", "Marca"], ["ia", "sparkle", "IA"], ["util", "tool", "Utilidades"]].map(([k, i, n]) =>
        `<button class="${ST.tab === k ? "on" : ""}" data-sttab="${k}">${ico(i)}${n}</button>`).join("")}</nav>
      <aside class="st-panel" id="st-panel"></aside>
      <section class="st-visor">
        <div class="st-lienzo-wrap" id="st-lienzo-wrap"><div class="st-lienzo-box" id="st-box"><canvas id="st-cv"></canvas><div class="st-safe" id="st-safe"></div><div id="st-giz"></div></div></div>
        <div class="st-transporte">
          <button class="st-ib" data-st="inicio" title="Inicio (Home)">${ico("skip-b")}</button>
          <button class="st-ib" data-st="frame-atras" title="Cuadro anterior (←)">${ico("step-b")}</button>
          <button class="st-play" data-st="play" id="st-play" title="Reproducir (Espacio)">${ico("play")}</button>
          <button class="st-ib" data-st="frame-adelante" title="Cuadro siguiente (→)">${ico("step-f")}</button>
          <span class="st-tc" id="st-tc"></span><span class="muted small" id="st-dur"></span><span class="grow" style="flex:1"></span>
          <select class="sm-sel" id="st-safe-sel" title="Zonas seguras"><option value="">Zonas seguras: no</option>${Object.entries(SAFE).map(([k, v]) => `<option value="${k}" ${ST.safe === k ? "selected" : ""}>${v.n}</option>`).join("")}</select>
          <button class="st-ib ${ST.antes ? "on" : ""}" data-st="antes" title="Antes / después (color y mejoras)">${ico("split")}</button>
          <button class="st-ib" data-st="pantalla" title="Pantalla completa">${ico("full")}</button>
        </div>
      </section>
      <aside class="st-insp" id="st-insp"></aside>
      <aside class="st-pilot" id="st-pilot" ${ST.pilot ? "" : "hidden"}></aside>
    </div>
    <div class="st-div" id="st-div" title="Arrastra para cambiar el alto del timeline"></div>
    <section class="st-tl">
      <div class="st-tl-bar" id="st-tl-bar">
        <button class="st-ib" data-st="dividir" title="Dividir en el cabezal (S)">${ico("split")}</button>
        <button class="st-ib" data-st="trim-izq" title="Recortar lo de antes del cabezal (Q)">${ico("chev-l")}</button>
        <button class="st-ib" data-st="trim-der" title="Recortar lo de después del cabezal (W)">${ico("chev")}</button>
        <button class="st-ib" data-st="borrar" title="Eliminar (Supr)">${ico("trash")}</button>
        <button class="st-ib" data-st="ripple" title="Eliminar y cerrar el hueco (Shift+Supr)">${ico("cut")}</button>
        <button class="st-ib" data-st="duplicar" title="Duplicar (Ctrl+D)">${ico("copy")}</button>
        <button class="st-ib" data-st="congelar" title="Congelar fotograma">${ico("freeze")}</button>
        <button class="st-ib" data-st="invertir" title="Invertir (reproducir al revés)">${ico("reverse")}</button>
        <button class="st-ib" data-stx="escenas" title="Dividir escenas automáticamente">${ico("scissors")}</button>
        <button class="st-ib" data-stx="separar-audio" title="Separar audio del video">${ico("volume")}</button>
        <button class="st-ib" data-stx="vincular" title="Vincular / desvincular los clips seleccionados (Ctrl+clic para elegir varios)">${ico("link")}</button>
        <button class="st-ib" data-stx="compuesto" title="Crear clip compuesto con los seleccionados (o descomponer)">${ico("layers")}</button>
        <span class="sep"></span>
        <button class="st-ib" data-st="beats" title="Marcadores de beat automáticos (de la música seleccionada)">${ico("music")}</button>
        <button class="st-ib" data-st="marcador" title="Marcador en el cabezal (M)">${ico("marker")}</button>
        <button class="st-ib ${ST.snap ? "on" : ""}" data-st="iman" title="Imán (N)">${ico("magnet")}</button>
        <button class="st-ib ${ST.magnetica !== false ? "on" : ""}" data-stx="magnetica" title="Pista principal magnética (sin huecos)">${ico("rows2")}</button>
        <button class="st-ib" data-stx="comentario" title="Comentario en el cabezal">${ico("mail")}</button>
        <span class="sep"></span>
        <button class="st-btn" data-st="pista-video">${ico("plus")} Video</button><button class="st-btn" data-st="pista-audio">${ico("plus")} Audio</button>
        <button class="st-btn" data-st="pista-text">${ico("plus")} Texto</button><button class="st-btn" data-st="pista-effect">${ico("plus")} FX</button>
        <span style="flex:1"></span>
        <button class="st-ib" data-st="zoom-menos">${ico("zoom-out")}</button><input type="range" id="st-zoom" min="4" max="400" value="${ST.zoom}"><button class="st-ib" data-st="zoom-mas">${ico("zoom-in")}</button>
        <button class="st-btn" data-st="zoom-ajustar">Ajustar</button>
      </div>
      <div class="st-tl-main"><div class="st-heads" id="st-heads"></div><div class="st-lanes-wrap" id="st-lw"><div class="st-lanes" id="st-lanes"></div></div></div>
    </section></div>`;
}

// ====================================================================== visor
function ajustarLienzo() {
  const wrap = $("#st-lienzo-wrap"), box = $("#st-box"), cv = $("#st-cv"); if (!wrap || !ST.p) return;
  const { width: W, height: H } = ST.p.canvas; const r = wrap.getBoundingClientRect();
  const k = Math.min((r.width - 24) / W, (r.height - 24) / H);
  box.style.width = `${W * k}px`; box.style.height = `${H * k}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(Math.min(W, W * k * dpr)); cv.height = Math.round(cv.width * H / W);
  pintarSafe();
}
function pintarSafe() {
  const el = $("#st-safe"); if (!el) return;
  const s = SAFE[ST.safe]; el.innerHTML = s ? s.zonas.map(([x, y, w, h, n]) => `<div style="left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%"><span>${n}</span></div>`).join("") : "";
}
function medioDe(c, a) {
  if (a.type === "image") {
    let im = ST.imgs.get(a.id);
    if (!im) { im = new Image(); im.onload = () => dibujar(); im.src = a.proxy_url || a.source_url; ST.imgs.set(a.id, im); }
    return im.complete && im.naturalWidth ? im : null;
  }
  let m = ST.medias.get(c.id);
  const src = a.proxy_url || a.source_url;
  if (m && m.dataset.src !== src) { m.remove(); ST.medias.delete(c.id); m = null; }
  if (!m) {
    m = document.createElement(a.type === "audio" ? "audio" : "video");
    m.preload = "auto"; m.playsInline = true; m.crossOrigin = "anonymous"; m.dataset.src = src; m.src = src; m.style.display = "none";
    m.addEventListener("seeked", () => { if (!ST.playing) dibujar(); }); m.addEventListener("loadeddata", () => dibujar());
    document.body.appendChild(m); ST.medias.set(c.id, m);
  }
  return m;
}
function sincronizarMedios(t, forzar = false) {
  const p = ST.vista || ST.p; if (!p) return;
  const vivos = new Set();
  const solo = p.tracks.some((x) => x.solo);
  for (const tr of p.tracks) {
    if (tr.type !== "video" && tr.type !== "audio") continue;
    for (const c of tr.clips) {
      const a = asset(c.asset_id) || p.assets.find((x) => x.id === c.asset_id); if (!a || a.type === "image") continue;
      const activo = t >= c.timeline_start && t < c.timeline_end; const m = medioDe(c, a); vivos.add(c.id);
      if (!activo) { if (!m.paused) m.pause(); continue; }
      const [st, v] = srcT(c, t);
      const silencio = tr.muted || c.muted || (solo && tr.type === "audio" && !tr.solo) || (tr.type === "video" && tr.hidden && false);
      m.volume = clamp(kfVal(c, "volume", t, c.volume ?? 1) * (silencio ? 0 : 1), 0, 1); m.muted = silencio || (c.volume ?? 1) <= 0.001;
      try { m.playbackRate = c.reverse ? 1 : clamp(v, 0.0625, 16); } catch { /* */ }
      if (ST.playing && !c.reverse) {
        if (m.paused) { m.currentTime = st; m.play().catch(() => {}); }
        else if (Math.abs(m.currentTime - st) > 0.3) m.currentTime = st;
      } else if (forzar || Math.abs(m.currentTime - st) > 0.04) { if (!m.paused) m.pause(); if (!m.seeking) m.currentTime = Math.max(0, st); }
    }
  }
  for (const [id, m] of ST.medias) if (!vivos.has(id)) { m.pause(); }
}
let _cvBuf = null, _cvChroma = null, _ruido = null;
function dibujar() {
  const cv = $("#st-cv"); const p = ST.vista || ST.p; if (!cv || !p) return;
  const ctx = cv.getContext("2d"); const { width: W, height: H } = p.canvas; const k = cv.width / W; const t = ST.t;
  _cvBuf = _cvBuf || document.createElement("canvas"); if (_cvBuf.width !== cv.width || _cvBuf.height !== cv.height) { _cvBuf.width = cv.width; _cvBuf.height = cv.height; }
  const b = _cvBuf.getContext("2d");
  b.setTransform(1, 0, 0, 1, 0, 0); b.globalAlpha = 1; b.globalCompositeOperation = "source-over"; b.filter = "none";
  b.fillStyle = p.canvas.background_color || "#000"; b.fillRect(0, 0, cv.width, cv.height);
  ST.bbox = {};
  const modoFondo = p.canvas.background_mode || "color";
  if (modoFondo === "image") { const fa = p.assets.find((x) => x.id === p.canvas.background_asset); const im = fa && medioDe({ id: "_bg" }, fa);
    if (im && im.naturalWidth) { const kk = Math.max(W / im.naturalWidth, H / im.naturalHeight); b.save(); b.filter = `blur(${(p.canvas.background_blur || 0) * 40 * k}px)`; b.drawImage(im, (W - im.naturalWidth * kk) / 2 * k, (H - im.naturalHeight * kk) / 2 * k, im.naturalWidth * kk * k, im.naturalHeight * kk * k); b.restore(); } }
  const vids = p.tracks.filter((x) => x.type === "video" && !x.hidden).sort((a, b2) => (a.order || 0) - (b2.order || 0));
  const principal = vids[0];
  for (const tr of vids) for (const c of clipsDisolver(tr.clips)) {
    if (t < c.timeline_start || t >= c.timeline_end) continue;
    if (c.placeholder || !c.asset_id) { dibujarHueco(b, c, W, H, k); continue; }
    const a = p.assets.find((x) => x.id === c.asset_id); if (!a || a.type === "audio") continue;
    const el = medioDe(c, a); if (!el) continue;
    if (a.type === "video" && el.readyState < 2) continue;
    if (tr === principal && modoFondo === "blur") dibujarFondoBlur(b, el, W, H, k, p.canvas.background_blur ?? 0.6);
    dibujarVisual(b, c, a, el, t, W, H, k);
  }
  // efectos de la pista FX
  const fx = [], mosaicos = []; let vineta = 0, grano = 0, pixel = 0;
  for (const tr of p.tracks) if (tr.type === "effect" && !tr.hidden) for (const c of tr.clips) {
    if (t < c.timeline_start || t >= c.timeline_end) continue;
    const e = c.effect || {}, i = clamp(e.intensity ?? 0.6, 0.05, 1);
    ({ desenfoque: () => fx.push(`blur(${(2 + 18 * i) * k * 0.6}px)`), bn: () => fx.push("grayscale(1)"), sepia: () => fx.push("sepia(1)"), invertir: () => fx.push("invert(1)"),
      flash: () => fx.push(`brightness(${1.15 + i})`), oscuro: () => fx.push(`brightness(${1 - (0.15 + 0.5 * i)})`), nitidez: () => fx.push(`contrast(${1 + 0.15 * i})`),
      vineta: () => { vineta = i; }, grano: () => { grano = i; }, vhs: () => { fx.push("saturate(1.3)"); grano = Math.max(grano, i * 0.6); },
      glitch: () => { fx.push(`hue-rotate(${Math.sin(t * 40) * 40 * i}deg) saturate(1.5)`); grano = Math.max(grano, i * 0.5); }, tv: () => { fx.push("saturate(.85) contrast(1.1)"); grano = Math.max(grano, i * 0.7); },
      comic: () => fx.push("contrast(1.5) saturate(1.7)"), pixelar: () => { pixel = Math.max(pixel, 4 + 40 * i); }, "sueño": () => fx.push(`blur(${(1 + 6 * i) * k}px) brightness(1.06) saturate(1.2)`),
      frio: () => fx.push("hue-rotate(15deg) saturate(.9)"), calido: () => fx.push("sepia(.3) saturate(1.15)"), posterizar: () => fx.push("contrast(1.6) saturate(1.3)"),
      lente: () => fx.push("contrast(1.03)"), distorsion: () => fx.push("contrast(1.03)"), ajuste: () => { const f = cssColor(c.color_grading || {}, false, c); if (f !== "none") fx.push(f); },
      mosaico: () => mosaicos.push(c) }[e.name] || (() => {}))();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  ctx.filter = fx.join(" ") || "none"; ctx.drawImage(_cvBuf, 0, 0); ctx.filter = "none";
  if (pixel) pixelarZona(ctx, 0, 0, cv.width, cv.height, pixel * k);
  for (const m of mosaicos) { const e = m.effect || {}; const tr = m.transform || {}; const sc = tr.scale ?? 1;
    const mw = (e.w || 300) * sc, mh = (e.h || 300) * sc; const mx = W / 2 + kfVal(m, "x", t, tr.x || 0) - mw / 2, my = H / 2 + kfVal(m, "y", t, tr.y || 0) - mh / 2;
    if (e.style === "negro") { ctx.fillStyle = "#000"; ctx.fillRect(mx * k, my * k, mw * k, mh * k); }
    else if (e.style === "blur") { ctx.save(); ctx.beginPath(); ctx.rect(mx * k, my * k, mw * k, mh * k); ctx.clip(); ctx.filter = `blur(${(4 + 30 * (e.intensity ?? 0.6)) * k}px)`; ctx.drawImage(cv, 0, 0); ctx.restore(); }
    else pixelarZona(ctx, mx * k, my * k, mw * k, mh * k, (6 + 40 * (e.intensity ?? 0.6)) * k);
    ST.bbox[m.id] = { x: mx + mw / 2, y: my + mh / 2, w: mw, h: mh, rot: 0 }; }
  if (ST.antes && !ST.playing) { // mitad izquierda sin color ni mejoras
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, cv.width / 2, cv.height); ctx.clip();
    b.fillStyle = p.canvas.background_color || "#000"; b.fillRect(0, 0, cv.width, cv.height);
    for (const tr of vids) for (const c of tr.clips) { if (t < c.timeline_start || t >= c.timeline_end || !c.asset_id) continue; const a = p.assets.find((x) => x.id === c.asset_id); const el = a && medioDe(c, a); if (el && (a.type !== "video" || el.readyState >= 2)) dibujarVisual(b, c, a, el, t, W, H, k, true); }
    ctx.drawImage(_cvBuf, 0, 0); ctx.restore();
  }
  if (vineta) { const g = ctx.createRadialGradient(cv.width / 2, cv.height / 2, Math.min(cv.width, cv.height) * 0.3, cv.width / 2, cv.height / 2, Math.hypot(cv.width, cv.height) / 2); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${0.4 + 0.5 * vineta})`); ctx.fillStyle = g; ctx.fillRect(0, 0, cv.width, cv.height); }
  if (grano) { if (!_ruido) { _ruido = document.createElement("canvas"); _ruido.width = _ruido.height = 256; const r = _ruido.getContext("2d"); const id = r.createImageData(256, 256); for (let i = 0; i < id.data.length; i += 4) { const v = Math.random() * 255; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; } r.putImageData(id, 0, 0); }
    ctx.globalAlpha = 0.08 + 0.2 * grano; ctx.globalCompositeOperation = "overlay"; ctx.fillStyle = ctx.createPattern(_ruido, "repeat"); ctx.translate(Math.random() * 256, Math.random() * 256); ctx.fillRect(-256, -256, cv.width + 512, cv.height + 512); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; }
  dibujarSubs(ctx, p, t, W, H, k);
  for (const tr of p.tracks) if (tr.type === "text" && !tr.hidden) for (const c of tr.clips) if (t >= c.timeline_start && t < c.timeline_end) dibujarTexto(ctx, c, t, W, H, k);
  pintarGizmo(); pintarTC();
}
let _cvPix = null;
function pixelarZona(ctx, x, y, w, h, tam) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); tam = Math.max(2, tam);
  _cvPix = _cvPix || document.createElement("canvas"); const pw = Math.max(1, Math.round(w / tam)), ph = Math.max(1, Math.round(h / tam));
  _cvPix.width = pw; _cvPix.height = ph; const x2 = _cvPix.getContext("2d"); x2.imageSmoothingEnabled = true; x2.drawImage(ctx.canvas, x, y, w, h, 0, 0, pw, ph);
  ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(_cvPix, 0, 0, pw, ph, x, y, w, h); ctx.restore();
}
function dibujarFondoBlur(b, el, W, H, k, cant) {
  const sw = el.videoWidth || el.naturalWidth, sh = el.videoHeight || el.naturalHeight; if (!sw) return;
  const kk = Math.max(W / sw, H / sh); b.save(); b.filter = `blur(${(8 + cant * 30) * k}px)`;
  b.drawImage(el, (W - sw * kk) / 2 * k, (H - sh * kk) / 2 * k, sw * kk * k, sh * kk * k); b.restore();
}
function clipsDisolver(clips) {
  const out = [...clips].sort((a, b) => a.timeline_start - b.timeline_start).map((c) => c);
  for (let i = 1; i < out.length; i++) {
    const c = out[i], prev = out[i - 1]; const ti = c.transition_in || {};
    if (ti.type !== "disolver" || Math.abs(prev.timeline_end - c.timeline_start) > 0.05) continue;
    const d = ti.duration || 0.5; out[i - 1] = { ...prev, timeline_end: prev.timeline_end + d, transition_out: { type: "ninguna" } };
    out[i] = { ...c, transition_in: { type: "fundido", duration: d } };
  }
  return out;
}
// ---- color avanzado en el visor: un filtro SVG (curvas, tono, ruedas, igualar color) por cada ajuste distinto
const _svgFiltros = new Map();
function filtroSVG(cg) {
  const claves = ["highlights", "shadows", "whites", "blacks", "fade", "tint"];
  const usa = claves.some((k) => Math.abs(cg[k] || 0) > 1e-3) || cg.curves || cg.wheels || cg.match;
  if (!usa) return "";
  const key = JSON.stringify([claves.map((k) => cg[k] || 0), cg.curves, cg.wheels, cg.match]);
  if (_svgFiltros.has(key)) return `url(#${_svgFiltros.get(key)})`;
  const curva = (pts) => { if (!pts || pts.length < 2) return (x) => x; const ps = [...pts].sort((a, b) => a[0] - b[0]);
    return (x) => { if (x <= ps[0][0]) return ps[0][1]; for (let i = 0; i < ps.length - 1; i++) if (x <= ps[i + 1][0]) return ps[i][1] + (ps[i + 1][1] - ps[i][1]) * (x - ps[i][0]) / Math.max(ps[i + 1][0] - ps[i][0], 1e-4); return ps[ps.length - 1][1]; }; };
  const g = (k) => cg[k] || 0; const fa = g("fade");
  let tono = [[0, clamp(g("blacks") * 0.08 + fa * 0.22, 0, 0.4)], [0.25, 0.25 + g("shadows") * 0.12], [0.5, 0.5 + (g("shadows") + g("highlights")) * 0.03], [0.75, 0.75 + g("highlights") * 0.12], [1, clamp(1 + g("whites") * 0.08 - fa * 0.08, 0.6, 1)]];
  if (g("whites") > 0) tono[4] = [Math.max(0.86, 1 - g("whites") * 0.12), 1]; if (g("blacks") < 0) tono[0] = [Math.min(0.12, -g("blacks") * 0.12), 0];
  const fT = curva(tono), fM = curva(cg.curves?.master); const wl = cg.wheels || {};
  const tabla = (ch) => { const fC = curva(cg.curves?.[ch]); const m = (cg.match || {})[ch] || [1, 0]; const vals = [];
    for (let i = 0; i <= 16; i++) { const x = i / 16; let v = fM(fT(x));
      v += ((wl.shadows || {})[ch] || 0) * 0.3 * (1 - v) ** 2 + ((wl.midtones || {})[ch] || 0) * 0.3 * 4 * v * (1 - v) + ((wl.highlights || {})[ch] || 0) * 0.3 * v * v + ((wl.offset || {})[ch] || 0) * 0.15;
      if (ch === "g") v -= g("tint") * 0.06; v = fC(clamp(v, 0, 1)); v = v * m[0] + m[1] / 255; vals.push(clamp(v, 0, 1).toFixed(4)); }
    return vals.join(" "); };
  const id = "stf" + _svgFiltros.size; _svgFiltros.set(key, id);
  let svg = document.getElementById("st-svg-filtros");
  if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.id = "st-svg-filtros"; svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.style.position = "absolute"; document.body.appendChild(svg); }
  svg.insertAdjacentHTML("beforeend", `<filter id="${id}" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="table" tableValues="${tabla("r")}"/><feFuncG type="table" tableValues="${tabla("g")}"/><feFuncB type="table" tableValues="${tabla("b")}"/></feComponentTransfer></filter>`);
  return `url(#${id})`;
}
// ---- máscaras (las mismas formas que el render)
function trazarMascara(x, m, w, h) {
  const cx = w * (0.5 + (m.x || 0)), cy = h * (0.5 + (m.y || 0)), sw = w * (m.w ?? 0.6), sh = h * (m.h ?? 0.6);
  x.save(); x.translate(cx, cy); x.rotate((m.rotation || 0) * Math.PI / 180); x.beginPath();
  const f = m.shape;
  if (f === "lineal") { const big = Math.hypot(w, h) * 2; x.rect(-big, -big, big * 2, big); }
  else if (f === "espejo") { const big = Math.hypot(w, h) * 2; x.rect(-big, -sh / 2, big * 2, sh); }
  else if (f === "circulo") x.ellipse(0, 0, Math.max(1, sw / 2), Math.max(1, sh / 2), 0, 0, Math.PI * 2);
  else if (f === "rectangulo") { const r = Math.min(sw, sh) / 2 * (m.round || 0); redondo(x, -sw / 2, -sh / 2, sw, sh, r); }
  else if (f === "corazon") { for (let i = 0; i <= 100; i++) { const tt = i / 100 * Math.PI * 2; const px = 16 * Math.sin(tt) ** 3, py = -(13 * Math.cos(tt) - 5 * Math.cos(2 * tt) - 2 * Math.cos(3 * tt) - Math.cos(4 * tt)); i ? x.lineTo(px / 34 * sw, py / 34 * sh) : x.moveTo(px / 34 * sw, py / 34 * sh); } x.closePath(); }
  else if (f === "estrella") { for (let i = 0; i < 10; i++) { const rr = i % 2 ? 0.2 : 0.5, a = -Math.PI / 2 + i * Math.PI / 5; i ? x.lineTo(Math.cos(a) * sw * rr, Math.sin(a) * sh * rr) : x.moveTo(Math.cos(a) * sw * rr, Math.sin(a) * sh * rr); } x.closePath(); }
  x.restore();
}
let _cvClip = null, _cvMsk = null;
function aplicarMascara(src, sx, sy, sw, sh, w, h, m, filtro) {
  _cvClip = _cvClip || document.createElement("canvas"); _cvMsk = _cvMsk || document.createElement("canvas");
  const pw = Math.max(2, Math.round(Math.min(w, 1400))), ph = Math.max(2, Math.round(pw * h / w));
  _cvClip.width = pw; _cvClip.height = ph; _cvMsk.width = pw; _cvMsk.height = ph;
  const a = _cvClip.getContext("2d"); a.filter = filtro || "none"; a.drawImage(src, sx, sy, sw, sh, 0, 0, pw, ph); a.filter = "none";
  const mk = _cvMsk.getContext("2d"); mk.clearRect(0, 0, pw, ph);
  const pluma = (m.feather || 0) * Math.min(pw, ph) * 0.15; mk.filter = pluma > 0.5 ? `blur(${pluma}px)` : "none";
  if (m.invert) { mk.fillStyle = "#fff"; mk.fillRect(0, 0, pw, ph); mk.globalCompositeOperation = "destination-out"; }
  trazarMascara(mk, m, pw, ph); mk.fillStyle = "#fff"; mk.fill(); mk.globalCompositeOperation = "source-over"; mk.filter = "none";
  a.globalCompositeOperation = "destination-in"; a.drawImage(_cvMsk, 0, 0); a.globalCompositeOperation = "source-over";
  return _cvClip;
}
function dibujarHueco(b, c, W, H, k) {
  b.save(); b.fillStyle = "#1d1619"; b.fillRect(0, 0, W * k, H * k); b.strokeStyle = "#ff8a1f"; b.setLineDash([12, 10]); b.lineWidth = 3; b.strokeRect(20 * k, 20 * k, (W - 40) * k, (H - 40) * k);
  b.fillStyle = "#c4b4b8"; b.font = `700 ${48 * k}px "Plus Jakarta Sans", sans-serif`; b.textAlign = "center"; b.fillText("Arrastra aquí tu video o foto", W * k / 2, H * k / 2); b.restore();
  ST.bbox[c.id] = { x: W / 2, y: H / 2, w: W, h: H, rot: 0 };
}
function cssColor(cg, original, c = null) {
  if (original) return "none";
  const f = []; const t = ST.t;
  const ex = c ? kfVal(c, "exposure", t, cg.exposure || 0) : cg.exposure, co = c ? kfVal(c, "contrast", t, cg.contrast || 0) : cg.contrast, sa = c ? kfVal(c, "saturation", t, cg.saturation || 0) : cg.saturation;
  const svg = filtroSVG(cg); if (svg) f.push(svg);
  if (ex || cg.brightness) f.push(`brightness(${1 + (ex || 0) * 0.5 + (cg.brightness || 0) * 0.4})`);
  if (co) f.push(`contrast(${1 + co * 0.6})`);
  if (sa) f.push(`saturate(${Math.max(0, 1 + sa)})`);
  if (cg.sharpness || cg.clarity) f.push(`contrast(${1 + (cg.sharpness || 0) * 0.05 + (cg.clarity || 0) * 0.08})`);
  if (cg.temperature > 0) f.push(`sepia(${cg.temperature * 0.35})`, `saturate(${1 + cg.temperature * 0.15})`);
  if (cg.temperature < 0) f.push(`hue-rotate(${-cg.temperature * 18}deg)`, `saturate(${1 + cg.temperature * 0.1})`);
  if (cg.filter && FILTRO_CSS[cg.filter]) f.push(FILTRO_CSS[cg.filter]);
  return f.join(" ") || "none";
}
function dibujarVisual(b, c, a, el, t, W, H, k, original = false) {
  const sw = el.videoWidth || el.naturalWidth, sh = el.videoHeight || el.naturalHeight; if (!sw || !sh) return;
  const cr = c.crop && (c.crop.w < 0.999 || c.crop.h < 0.999) ? c.crop : { x: 0, y: 0, w: 1, h: 1 };
  const cw = sw * cr.w, ch = sh * cr.h;
  const fit = c.fit === "cover" ? Math.max(W / cw, H / ch) : Math.min(W / cw, H / ch);
  const tr = c.transform || {};
  let esc = kfVal(c, "scale", t, tr.scale ?? 1), x = kfVal(c, "x", t, tr.x || 0), y = kfVal(c, "y", t, tr.y || 0);
  const rot = kfVal(c, "rotation", t, tr.rotation || 0); let op = kfVal(c, "opacity", t, tr.opacity ?? 1);
  const lt = t - c.timeline_start, dur = c.timeline_end - c.timeline_start;
  const ti = c.transition_in || {}, to = c.transition_out || {}; let tapa = null;
  if (ti.type && ti.type !== "ninguna" && lt < (ti.duration || 0.4)) {
    const pr = lt / (ti.duration || 0.4);
    if (ti.type === "fundido" || ti.type === "disolver") op *= pr; else if (ti.type === "zoom") esc *= 1.25 - 0.25 * pr; else if (ti.type === "camara") esc *= 1.6 - 0.6 * pr;
    else if (ti.type === "sacudida") x += Math.sin(lt * 60) * W * 0.03 * (1 - pr); else if (ti.type === "desenfoque") { op *= pr; ST._blurIn = (1 - pr) * 20; }
    else if (ti.type === "glitch") { ST._glitch = 1 - pr; x += (Math.random() - 0.5) * 40 * (1 - pr); } else if (ti.type === "circulo") ST._circ = pr; else if (ti.type === "luz") tapa = ["255,255,255", 1 - pr];
    else if (ti.type === "deslizar_izq") x += W * (1 - pr); else if (ti.type === "deslizar_der") x -= W * (1 - pr); else if (ti.type === "deslizar_arriba") y += H * (1 - pr);
    else if (ti.type === "negro" || ti.type === "blanco") tapa = [ti.type === "negro" ? "0,0,0" : "255,255,255", 1 - pr];
  }
  if (to.type && to.type !== "ninguna" && dur - lt < (to.duration || 0.4)) {
    const pr = (dur - lt) / (to.duration || 0.4);
    if (to.type === "fundido") op *= pr; else if (to.type === "negro" || to.type === "blanco" || to.type === "luz") tapa = [to.type === "negro" ? "0,0,0" : "255,255,255", 1 - pr];
  }
  const w = cw * fit * esc, h = ch * fit * esc;
  const cx = W / 2 + x, cy = H / 2 + y;
  ST.bbox[c.id] = { x: cx, y: cy, w, h, rot };
  b.save();
  b.setTransform(k, 0, 0, k, 0, 0); b.translate(cx, cy); b.rotate(rot * Math.PI / 180); b.scale(tr.flip_h ? -1 : 1, tr.flip_v ? -1 : 1);
  b.globalAlpha = clamp(op, 0, 1); b.globalCompositeOperation = original ? "source-over" : (BLEND_CSS[c.blend] || "source-over");
  const cg = { ...(c.color_grading || {}) }; const inten = cg.filter_intensity ?? 1;
  const cgSinFiltro = inten < 0.99 ? { ...cg, filter: "" } : cg;
  let filtro = cssColor(cgSinFiltro, original, c); const extra = [];
  if (!original) {
    if (c.ai_filters?.video_enhancer?.enabled) extra.push("contrast(1.04) saturate(1.06)");
    const rl = c.ai_filters?.relight; if (rl === "facial") extra.push("brightness(1.08)"); else if (rl === "ambiental") extra.push("brightness(1.05) contrast(.95)"); else if (rl === "creativa") extra.push("hue-rotate(-10deg) saturate(1.2)");
    if ((c.retouch?.iluminar || 0) > 0) extra.push(`brightness(${1 + c.retouch.iluminar * 0.12})`);
    if ((c.ai_filters?.motion_blur || 0) > 0 && ST.playing) extra.push(`blur(${c.ai_filters.motion_blur * 1.5 * k}px)`);
    for (const e of c.effects || []) { const i = e.intensity ?? 0.6; const m = { bn: "grayscale(1)", sepia: "sepia(1)", invertir: "invert(1)", desenfoque: `blur(${(2 + 18 * i) * k * 0.6}px)`, flash: `brightness(${1.15 + i})`, oscuro: `brightness(${1 - 0.5 * i})`,
      glitch: `hue-rotate(${Math.sin(t * 40) * 40 * i}deg) saturate(1.5)`, comic: "contrast(1.5) saturate(1.7)", "sueño": `blur(${(1 + 6 * i) * k}px) brightness(1.06)`, frio: "hue-rotate(15deg)", calido: "sepia(.3)", posterizar: "contrast(1.6)", vhs: "saturate(1.3)", tv: "saturate(.85)", nitidez: "contrast(1.1)" }[e.name]; if (m) extra.push(m); }
    if (ST._blurIn) { extra.push(`blur(${ST._blurIn * k}px)`); ST._blurIn = 0; }
    if (ST._glitch) { extra.push(`hue-rotate(${ST._glitch * 90}deg) saturate(2)`); ST._glitch = 0; }
  }
  if (extra.length) filtro = (filtro === "none" ? "" : filtro + " ") + extra.join(" ");
  b.filter = filtro;
  let src = el, sx = sw * cr.x, sy = sh * cr.y;
  if (c.chroma_key?.enabled && !original) { src = chroma(el, sw, sh, c.chroma_key); sx *= src.width / sw; sy *= src.height / sh; }
  const kx = src === el ? 1 : src.width / sw;
  const circ = ST._circ; ST._circ = null;
  if (circ != null) { b.save(); b.beginPath(); b.arc(0, 0, Math.hypot(w, h) / 2 * circ, 0, Math.PI * 2); b.clip(); }
  const msk = !original && c.mask?.shape && c.mask.shape !== "ninguna" ? c.mask : null;
  const dibujarCapa = (flt) => {
    if (msk) { const mc = aplicarMascara(src, sx, sy, cw * kx, ch * kx, w * k, h * k, msk, flt); b.filter = "none"; b.drawImage(mc, -w / 2, -h / 2, w, h); }
    else { b.filter = flt; b.drawImage(src, sx, sy, cw * kx, ch * kx, -w / 2, -h / 2, w, h); }
  };
  try {
    dibujarCapa(filtro);
    if (!original && inten < 0.99 && cg.filter && FILTRO_CSS[cg.filter]) { const a0 = b.globalAlpha; b.globalAlpha = a0 * inten; dibujarCapa((filtro === "none" ? "" : filtro + " ") + FILTRO_CSS[cg.filter]); b.globalAlpha = a0; }
  } catch { /* aún sin cuadro */ }
  if (circ != null) b.restore();
  if (tapa) { b.globalCompositeOperation = "source-over"; b.filter = "none"; b.globalAlpha = 1; b.fillStyle = `rgba(${tapa[0]},${tapa[1]})`; b.fillRect(-w / 2, -h / 2, w, h); }
  b.restore();
}
function chroma(el, sw, sh, ck) {
  _cvChroma = _cvChroma || document.createElement("canvas");
  const k = Math.min(1, 480 / Math.max(sw, sh)); const w = Math.max(2, Math.round(sw * k)), h = Math.max(2, Math.round(sh * k));
  _cvChroma.width = w; _cvChroma.height = h; const x = _cvChroma.getContext("2d", { willReadFrequently: true });
  x.drawImage(el, 0, 0, w, h); const id = x.getImageData(0, 0, w, h); const d = id.data;
  const hex = (ck.color || "#00FF00").replace("#", ""); const R = parseInt(hex.slice(0, 2), 16), G = parseInt(hex.slice(2, 4), 16), B = parseInt(hex.slice(4, 6), 16);
  const sim = (ck.similarity ?? 0.3) * 441, bl = Math.max(1, (ck.blend ?? 0.1) * 441);
  for (let i = 0; i < d.length; i += 4) { const dist = Math.hypot(d[i] - R, d[i + 1] - G, d[i + 2] - B); if (dist < sim) d[i + 3] = 0; else if (dist < sim + bl) d[i + 3] = 255 * (dist - sim) / bl; }
  x.putImageData(id, 0, 0); return _cvChroma;
}
function dibujarTexto(ctx, c, t, W, H, k) {
  const tx = c.text || {}; let txt = String(tx.content || ""); if (!txt.trim()) return;
  if (tx.uppercase) txt = txt.toUpperCase();
  const tr = c.transform || {}; const lt = t - c.timeline_start, dur = c.timeline_end - c.timeline_start;
  let sc = tr.scale ?? 1, op = tr.opacity ?? 1, dy = 0, sy = 1;
  const anim = tx.animation || "fundido", ai = Math.min(0.4, dur / 3);
  if (anim === "fundido") op *= Math.min(1, lt / ai, (dur - lt) / Math.min(0.3, dur / 3));
  else if (anim === "pop") { const pr = lt / ai; sc *= pr < 1 ? 0.4 + 0.68 * pr : pr < 1.3 ? 1.08 - 0.08 * (pr - 1) / 0.3 : 1; }
  else if (anim === "deslizar") { const pr = Math.min(1, lt / ai); dy = 80 * (1 - pr); op *= pr; }
  else if (anim === "rebote") { const pr = lt / 0.3; sy = pr < 0.5 ? 1.3 - 0.9 * pr : pr < 1 ? 0.85 + 0.3 * (pr - 0.5) : 1; }
  else if (anim === "maquina") { txt = txt.slice(0, Math.ceil(txt.length * Math.min(1, lt / Math.max(0.3, dur / 2)))); }
  if (tx.counter) { const cn = tx.counter; const dd = Math.max(0.1, cn.duration || dur); const v = (cn.from || 0) + ((cn.to ?? 100) - (cn.from || 0)) * Math.min(1, lt / dd);
    txt = `${cn.prefix || ""}${v.toLocaleString("es", { minimumFractionDigits: cn.decimals || 0, maximumFractionDigits: cn.decimals || 0 })}${cn.suffix || ""}`; }
  const size = (tx.size || 72) * sc;
  ctx.save(); ctx.setTransform(k, 0, 0, k, 0, 0);
  const cx = W / 2 + kfVal(c, "x", t, tr.x || 0), cy = H / 2 + kfVal(c, "y", t, tr.y || 0) + dy;
  ctx.translate(cx, cy); ctx.rotate((tr.rotation || 0) * Math.PI / 180); ctx.scale(1, sy); ctx.globalAlpha = clamp(op, 0, 1);
  ctx.font = `${tx.italic ? "italic " : ""}${tx.bold === false ? 400 : 900} ${size}px "${tx.font || "Arial Black"}", sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  if (tx.spacing) try { ctx.letterSpacing = `${tx.spacing}px`; } catch { /* */ }
  if (tx.curva) { dibujarTextoCurvo(ctx, txt, size, tx); ctx.restore(); ST.bbox[c.id] = { x: cx, y: cy, w: Math.abs(tx.curva) * 2 + size, h: Math.abs(tx.curva) + size * 2, rot: tr.rotation || 0, texto: true }; return; }
  const lineas = []; const maxW = W * 0.9;          // ajuste de línea como en el render (ASS)
  for (const l of txt.split("\n")) { let cur = ""; for (const w of l.split(" ")) { const prueba = cur ? `${cur} ${w}` : w; if (cur && ctx.measureText(prueba).width > maxW) { lineas.push(cur); cur = w; } else cur = prueba; } lineas.push(cur); }
  const lh = size * 1.15; const anchos = lineas.map((l) => ctx.measureText(l).width); const mw = Math.max(...anchos, 10);
  const alto = lh * lineas.length;
  if (tx.burbuja) { const pad = size * 0.45; ctx.fillStyle = tx.burbuja_color || "#FFFFFF"; redondo(ctx, -mw / 2 - pad, -alto / 2 - pad * 0.7, mw + pad * 2, alto + pad * 1.4, size * 0.5); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-mw * 0.15, alto / 2 + pad * 0.6); ctx.lineTo(-mw * 0.32, alto / 2 + pad * 1.6); ctx.lineTo(mw * 0.02, alto / 2 + pad * 0.6); ctx.fill(); }
  else if (tx.background) { ctx.fillStyle = tx.background; const pad = size * 0.25; redondo(ctx, -mw / 2 - pad, -alto / 2 - pad * 0.6, mw + pad * 2, alto + pad * 1.2, size * 0.18); ctx.fill(); }
  const ax = tx.align === "left" ? -mw / 2 : tx.align === "right" ? mw / 2 : 0; ctx.textAlign = tx.align || "center";
  lineas.forEach((l, i) => {
    const yy = -alto / 2 + lh * (i + 0.5);
    if (tx.estilo3d) { ctx.fillStyle = tx.color3d || "#7A1E00"; for (let d = Math.round(size * 0.08); d > 0; d--) ctx.fillText(l, ax + d * 0.7, yy + d); }
    if (tx.glow) { ctx.shadowColor = tx.glow; ctx.shadowBlur = (tx.glow_size || 8) * 2.5; ctx.fillStyle = tx.glow; ctx.fillText(l, ax, yy); ctx.fillText(l, ax, yy); }
    if (!tx.background && !tx.burbuja && (tx.stroke ?? 4) > 0) { ctx.shadowColor = "transparent"; ctx.lineJoin = "round"; ctx.lineWidth = (tx.stroke ?? 4) * 2; ctx.strokeStyle = tx.stroke_color || "#000"; ctx.strokeText(l, ax, yy); }
    if (!tx.background && !tx.burbuja && !tx.glow && (tx.shadow ?? 2) > 0) { ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = tx.shadow * 3; ctx.shadowOffsetY = tx.shadow; }
    ctx.fillStyle = tx.burbuja ? (tx.color === "#FFFFFF" || tx.color === "#ffffff" ? "#111" : tx.color) : (tx.color || "#fff"); ctx.fillText(l, ax, yy); ctx.shadowColor = "transparent";
  });
  ctx.restore();
  ST.bbox[c.id] = { x: cx, y: cy, w: mw + size * 0.5, h: alto + size * 0.3, rot: tr.rotation || 0, texto: true };
}
function dibujarTextoCurvo(ctx, txt, size, tx) {
  const r = tx.curva; const R = Math.abs(r); const letras = [...txt]; const anchos = letras.map((ch) => ctx.measureText(ch).width); const total = anchos.reduce((a, b) => a + b, 0);
  let ang = -total / R / 2; ctx.textAlign = "center";
  letras.forEach((ch, i) => { const a = ang + anchos[i] / R / 2; ctx.save(); ctx.translate(Math.sin(a) * R * Math.sign(r || 1), (r > 0 ? R - Math.cos(a) * R : -(R - Math.cos(a) * R))); ctx.rotate(r > 0 ? a : -a);
    if ((tx.stroke ?? 4) > 0) { ctx.lineJoin = "round"; ctx.lineWidth = (tx.stroke ?? 4) * 2; ctx.strokeStyle = tx.stroke_color || "#000"; ctx.strokeText(ch, 0, 0); }
    if (tx.glow) { ctx.shadowColor = tx.glow; ctx.shadowBlur = (tx.glow_size || 8) * 2.5; }
    ctx.fillStyle = tx.color || "#fff"; ctx.fillText(ch, 0, 0); ctx.restore(); ang += anchos[i] / R; });
}
function redondo(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function bloquesSubs(p) {
  const cap = p.captions || {}; const est = (S.estilos || []).find((e) => e.id === cap.template_id) || (S.estilos || [])[0] || {};
  const n = Math.max(1, est.palabras || 3); const out = [];
  for (const s of cap.segments || []) {
    const ws = (s.words && s.words.length) ? s.words : String(s.text || "").split(/\s+/).filter(Boolean).map((w, i, arr) => ({ word: w, start: s.start + (s.end - s.start) * i / arr.length, end: s.start + (s.end - s.start) * (i + 1) / arr.length }));
    for (let i = 0; i < ws.length; i += n) { const g = ws.slice(i, i + n); out.push({ ini: g[0].start, fin: g[g.length - 1].end, ws: g }); }
  }
  return { out, est };
}
function dibujarSubs(ctx, p, t, W, H, k) {
  const cap = p.captions || {}; if (cap.hidden || !(cap.segments || []).length) return;
  const { out, est } = bloquesSubs(p); const bl = out.find((b) => t >= b.ini - 0.02 && t < b.fin + 0.15); if (!bl) return;
  const tam = (cap.size || est.tam || 70) * (W / 1080) * (W <= H ? 1 : 0.75);
  const y = (cap.y ?? est.posicion ?? 0.72) * H;
  ctx.save(); ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.font = `900 ${tam}px "${est.fuente || "Arial Black"}", sans-serif`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
  const pal = bl.ws.map((w) => est.mayus ? String(w.word).toUpperCase() : String(w.word));
  const anchos = pal.map((w) => ctx.measureText(w + " ").width); const total = anchos.reduce((a, b) => a + b, 0);
  let x = W / 2 - total / 2;
  if (est.fondo) { ctx.fillStyle = est.fondo; redondo(ctx, x - tam * 0.3, y - tam * 0.7, total + tam * 0.45, tam * 1.4, tam * 0.2); ctx.fill(); }
  const pr = Math.min(1, (t - bl.ini) / 0.15); const sc = est.animacion === "rebote" || est.animacion === "zoom" ? 0.85 + 0.15 * pr : 1;
  ctx.translate(W / 2, y); ctx.scale(sc, sc); ctx.translate(-W / 2, -y);
  pal.forEach((w, i) => {
    const activa = t >= bl.ws[i].start && t < bl.ws[i].end + 0.05;
    if (!est.fondo && est.grosor) { ctx.lineJoin = "round"; ctx.lineWidth = est.grosor * 2 * (W / 1080); ctx.strokeStyle = est.borde || "#000"; ctx.strokeText(w, x, y); }
    ctx.fillStyle = activa ? (est.resalte || "#7CFF3A") : (est.color || "#fff"); ctx.fillText(w, x, y); x += anchos[i];
  });
  ctx.restore();
  if (cap.bilingue) { const seg = (cap.segments || []).find((s) => t >= s.start && t < s.end + 0.1); if (seg?.text2) {
    ctx.save(); ctx.setTransform(k, 0, 0, k, 0, 0); const t2 = tam * 0.62; ctx.font = `800 ${t2}px "${est.fuente || "Arial"}", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const y2 = Math.min(0.97, (cap.y ?? est.posicion ?? 0.72) + 0.075) * H; ctx.lineWidth = Math.max(2, t2 * 0.16); ctx.strokeStyle = "#000"; ctx.strokeText(seg.text2, W / 2, y2); ctx.fillStyle = cap.color2 || "#FFE81A"; ctx.fillText(seg.text2, W / 2, y2); ctx.restore(); } }
}
function pintarTC() { const el = $("#st-tc"); if (el) el.innerHTML = tc(ST.t); const d = $("#st-dur"); if (d) d.textContent = `/ ${fmtDur(durProy())}`; moverCabezal(); }

// gizmo de transformación sobre el lienzo
function pintarGizmo() {
  const g = $("#st-giz"); if (!g) return;
  const c = ST.sel && clipDe(ST.sel); const bb = c && ST.bbox[c.id];
  if (!bb || !ST.p || ST.vista) { g.innerHTML = ""; return; }
  const k = $("#st-box").clientWidth / ST.p.canvas.width;
  g.innerHTML = `<div class="st-gizmo" style="left:${(bb.x - bb.w / 2) * k}px;top:${(bb.y - bb.h / 2) * k}px;width:${bb.w * k}px;height:${bb.h * k}px;transform:rotate(${bb.rot}deg)"><i class="esc" data-giz="esc"></i><i class="rot" data-giz="rot"></i></div>`;
}
function setProp(c, prop, v) {
  const kf = (c.keyframes || {})[prop];
  if (kf && kf.length && !c.text) {
    const lt = +(ST.t - c.timeline_start).toFixed(2); const ex = kf.find((p) => Math.abs(p.t - lt) < 0.04);
    if (ex) ex.v = v; else { kf.push({ t: lt, v }); kf.sort((a, b) => a.t - b.t); }
  } else c.transform[prop] = v;
}
function interaccionLienzo(ev) {
  if (!ST.p || ST.vista) return;
  const box = $("#st-box"); const r = box.getBoundingClientRect(); const k = r.width / ST.p.canvas.width;
  const px = (ev.clientX - r.left) / k, py = (ev.clientY - r.top) / k;
  const giz = ev.target.dataset?.giz;
  let c = ST.sel && clipDe(ST.sel);
  if (!giz) {
    // clic: elegir lo de más arriba bajo el puntero (textos primero)
    const orden = [...(ST.p.tracks.filter((x) => x.type === "text").flatMap((x) => x.clips)), ...ST.p.tracks.filter((x) => x.type === "video").sort((a, b) => (b.order || 0) - (a.order || 0)).flatMap((x) => x.clips)];
    const hit = orden.find((cc) => { const bb = ST.bbox[cc.id]; if (!bb || ST.t < cc.timeline_start || ST.t >= cc.timeline_end || pistaDe(cc.id)?.locked) return false;
      const a = -bb.rot * Math.PI / 180, dx = px - bb.x, dy = py - bb.y; const rx = dx * Math.cos(a) - dy * Math.sin(a), ry = dx * Math.sin(a) + dy * Math.cos(a); return Math.abs(rx) <= bb.w / 2 && Math.abs(ry) <= bb.h / 2; });
    if (!hit) { if (ST.sel) { ST.sel = null; pintarInsp(); pintarTL(); dibujar(); } return; }
    if (hit.id !== ST.sel) { ST.sel = hit.id; pintarInsp(); pintarTL(); }
    c = hit;
  }
  if (!c || !c.transform) return;
  ev.preventDefault(); pushHist();
  const bb = ST.bbox[c.id] || { x: ST.p.canvas.width / 2, y: ST.p.canvas.height / 2 };
  const x0 = kfVal(c, "x", ST.t, c.transform.x || 0), y0 = kfVal(c, "y", ST.t, c.transform.y || 0), s0 = kfVal(c, "scale", ST.t, c.transform.scale ?? 1);
  const d0 = Math.hypot(px - bb.x, py - bb.y) || 1;
  const W = ST.p.canvas.width, H = ST.p.canvas.height;
  const mover = (m) => {
    const qx = (m.clientX - r.left) / k, qy = (m.clientY - r.top) / k; const g = $("#st-giz");
    if (giz === "esc") setProp(c, "scale", +clamp(s0 * Math.hypot(qx - bb.x, qy - bb.y) / d0, 0.02, 20).toFixed(3));
    else if (giz === "rot") { let ang = Math.atan2(qy - bb.y, qx - bb.x) * 180 / Math.PI + 90; if (Math.abs(ang % 90) < 4) ang = Math.round(ang / 90) * 90; setProp(c, "rotation", +ang.toFixed(1)); }
    else {
      let nx = x0 + qx - px, ny = y0 + qy - py; let gv = "", gh = "";
      if (Math.abs(nx) < 14) { nx = 0; gv = '<div class="st-guia v"></div>'; } if (Math.abs(ny) < 14) { ny = 0; gh = '<div class="st-guia h"></div>'; }
      if (Math.abs(ny - (H * 0.3)) < 14) ny = H * 0.3; if (Math.abs(ny + H * 0.3) < 14) ny = -H * 0.3; if (Math.abs(nx - W * 0.3) < 14) nx = W * 0.3; if (Math.abs(nx + W * 0.3) < 14) nx = -W * 0.3;
      setProp(c, "x", Math.round(nx)); setProp(c, "y", Math.round(ny)); dibujar(); g.insertAdjacentHTML("beforeend", gv + gh); return;
    }
    dibujar();
  };
  const soltar = () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); ST.sucio = true; programarGuardado(); marcaGuardado(); pintarInsp(); dibujar(); };
  window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar);
}

// ====================================================================== reproducción
function play() {
  if (!ST.p) return; if (ST.t >= durProy() - 0.05) ST.t = 0;
  ST.playing = true; ST.ultTick = performance.now(); $("#st-play") && ($("#st-play").innerHTML = ico("pause"));
  sincronizarMedios(ST.t, true); cancelAnimationFrame(ST.raf); ST.raf = requestAnimationFrame(tick);
}
function pausar() {
  ST.playing = false; cancelAnimationFrame(ST.raf); ST.medias.forEach((m) => m.pause());
  const b = $("#st-play"); if (b) b.innerHTML = ico("play"); dibujar();
}
function tick(now) {
  if (!ST.playing) return;
  const dt = (now - ST.ultTick) / 1000; ST.ultTick = now; ST.t += dt;
  const fin = durProy(); if (ST.t >= fin) { ST.t = fin; pausar(); sincronizarMedios(ST.t, true); return; }
  // los clips invertidos se muestran buscando cada cuadro
  for (const tr of (ST.vista || ST.p).tracks) for (const c of tr.clips) if (c.reverse && ST.t >= c.timeline_start && ST.t < c.timeline_end) { const m = ST.medias.get(c.id); if (m && !m.seeking) m.currentTime = srcT(c, ST.t)[0]; }
  sincronizarMedios(ST.t); dibujar(); ST.raf = requestAnimationFrame(tick);
}
function irA(t) { ST.t = clamp(t, 0, Math.max(durProy(), 0)); sincronizarMedios(ST.t, true); dibujar(); if (ST.sel) pintarInspValores(); }

// ====================================================================== timeline
const filasTL = (p = ST.p) => [
  ...p.tracks.filter((t) => t.type === "effect").sort((a, b) => b.order - a.order),
  ...p.tracks.filter((t) => t.type === "text").sort((a, b) => b.order - a.order),
  ...p.tracks.filter((t) => t.type === "video").sort((a, b) => b.order - a.order),
  ...p.tracks.filter((t) => t.type === "audio").sort((a, b) => a.order - b.order),
];
function pintarTL() {
  const lanes = $("#st-lanes"), heads = $("#st-heads"); if (!lanes || !ST.p) return;
  const p = ST.vista || ST.p; const z = ST.zoom; const fin = Math.max(durProy(p) + 20, 60);
  const ancho = fin * z; lanes.style.width = `${ancho}px`;
  const paso = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * z >= 70) || 600;
  let regla = `<div class="st-regla" id="st-regla" style="width:${ancho}px">`;
  for (let s = 0; s <= fin; s += paso) regla += `<i style="left:${s * z}px;height:.45rem"></i><span style="left:${s * z}px">${tcCorto(s)}</span>`;
  for (const m of p.markers || []) regla += `<div class="st-marca" style="left:${m.t * z}px" title="${esc(m.nombre || "Marcador")}"></div>`;
  for (const m of p.comments || []) regla += `<div class="st-marca" style="left:${m.t * z}px;background:${m.resuelto ? "#3ddc84" : "#ffd52e"}" title="💬 ${esc(m.texto || "")}"></div>`;
  regla += "</div>";
  const filas = filasTL(p);
  heads.innerHTML = `<div class="reg"></div>` + filas.map((t) => `<div class="st-head" style="height:${ALTO[t.type]}px" data-head="${t.id}">
    <span class="n" title="${TIPO_NOM[t.type]}">${esc(t.name)}</span>
    ${t.type !== "effect" && t.type !== "text" ? `<button class="st-ib ${t.muted ? "on" : ""}" data-pista="muted" title="Silenciar">${ico(t.muted ? "mute" : "volume")}</button>` : ""}
    ${t.type === "audio" ? `<button class="st-ib ${t.solo ? "on" : ""}" data-pista="solo" title="Solo">${ico("headphones")}</button>` : `<button class="st-ib ${t.hidden ? "on" : ""}" data-pista="hidden" title="Ocultar">${ico(t.hidden ? "eye-off" : "eye")}</button>`}
    <button class="st-ib ${t.locked ? "on" : ""}" data-pista="locked" title="Bloquear">${ico(t.locked ? "lock" : "unlock")}</button>
    ${t.clips.length ? "" : `<button class="st-ib" data-pista="quitar" title="Quitar pista vacía">${ico("x")}</button>`}</div>`).join("");
  lanes.innerHTML = regla + filas.map((t) => `<div class="st-lane ${t.locked ? "bloq" : ""}" data-lane="${t.id}" data-tipo="${t.type}" style="height:${ALTO[t.type]}px">${t.clips.map((c) => htmlClip(c, t, z)).join("")}</div>`).join("")
    + `<div class="st-cabezal" id="st-cab"></div>`;
  for (const t of filas) for (const c of t.clips) { const a = asset(c.asset_id); if (a && (a.type === "audio" || (t.type === "audio"))) dibujarOnda(c, a); }
  moverCabezal(); $("#st-zoom") && ($("#st-zoom").value = ST.zoom);
}
function htmlClip(c, t, z) {
  const a = asset(c.asset_id); const w = Math.max(4, (c.timeline_end - c.timeline_start) * z);
  let cls = t.type, et = "", estilo = "";
  if (t.type === "video") {
    if (c.placeholder || !a) { cls += " ph"; et = `${ico("plus")} Arrastra un medio aquí`; }
    else {
      cls = a.type === "image" ? "image" : "video"; et = `${ico(a.type === "image" ? "image" : "video")} ${esc(a.name)}${(c.speed?.value || 1) !== 1 || c.speed?.mode === "curve" ? ` · ${c.speed.mode === "curve" ? "curva" : c.speed.value + "×"}` : ""}${c.reverse ? " · ⟲" : ""}`;
      if (a.tira && a.tira_n) { const v = c.speed?.value || 1; const total = (a.metadata?.duration || 1) * z / v; estilo = `background-image:url('${a.tira}');background-size:${total}px 100%;background-position:${-(c.source_in || 0) * z / v}px 0;background-repeat:no-repeat`; }
      else if (a.thumb) estilo = `background-image:url('${a.thumb}');background-size:auto 100%;background-repeat:repeat-x`;
    }
  } else if (t.type === "audio") { cls += a?.kind === "music" ? " music" : ""; et = `${ico(a?.kind === "music" ? "music" : a?.kind === "voz" ? "mic" : "volume")} ${esc(a?.name || "Audio")}${c.volume !== undefined && c.volume !== 1 ? ` · ${Math.round(c.volume * 100)}%` : ""}`; }
  else if (t.type === "text") et = `${ico("text")} ${esc(c.text?.content || "Texto")}`;
  else et = `${ico("wand")} ${esc(EFECTO_NOM[c.effect?.name] || c.effect?.name || "Efecto")}`;
  const kfs = Object.values(c.keyframes || {}).flat().map((k) => `<span class="kfm" style="left:${k.t * z}px"></span>`).join("");
  const tin = c.transition_in?.type && c.transition_in.type !== "ninguna" ? `<span class="tr" style="width:${(c.transition_in.duration || 0.4) * z}px"></span>` : "";
  let beats = "";
  if (a?.metadata?.beats?.length && t.type === "audio") { const v = c.speed?.value || 1; beats = a.metadata.beats.filter((b) => b >= (c.source_in || 0) && b <= (c.source_out || 0)).map((b) => `<span class="st-beat" style="left:${(b - (c.source_in || 0)) / v * z}px"></span>`).join(""); }
  if (c.link) et = `${ico("link")} ${et}`;
  if (c.compound) et = `${ico("layers")} ${et}`;
  return `<div class="st-clip ${cls} ${ST.sel === c.id ? "sel" : ""} ${ST.multi?.has(c.id) ? "sel" : ""}" data-stc="${c.id}" style="left:${c.timeline_start * z}px;width:${w}px;${estilo}">
    ${t.type === "audio" ? `<canvas class="onda" data-onda="${c.id}"></canvas>` : ""}${tin}${beats}${kfs}<span class="et">${et}</span>
    <span class="asa l" data-asa="l"></span><span class="asa r" data-asa="r"></span></div>`;
}
async function dibujarOnda(c, a) {
  if (!a.picos) return;
  let pk = ST.picos.get(a.id);
  if (!pk) { try { pk = await (await fetch(a.picos)).json(); ST.picos.set(a.id, pk); } catch { return; } }
  const cv = document.querySelector(`[data-onda="${c.id}"]`); if (!cv) return;
  const w = cv.clientWidth, h = cv.clientHeight; cv.width = w; cv.height = h; const x = cv.getContext("2d");
  x.fillStyle = a.kind === "music" ? "rgba(190,160,255,.8)" : "rgba(110,240,170,.8)";
  const pps = 20, v = c.speed?.value || 1, si = c.source_in || 0, dur = (c.timeline_end - c.timeline_start);
  for (let i = 0; i < w; i++) { const s = si + (i / w) * dur * v; const val = pk[Math.floor(s * pps)] || 0; const hh = Math.max(1, val * h * (c.volume ?? 1)); x.fillRect(i, h - hh, 1, hh); }
}
function moverCabezal() {
  const cab = $("#st-cab"); if (!cab) return; const x = ST.t * ST.zoom; cab.style.left = `${x}px`;
  const lw = $("#st-lw"); if (ST.playing && lw && (x < lw.scrollLeft || x > lw.scrollLeft + lw.clientWidth - 40)) lw.scrollLeft = x - 60;
}
function bordes(excepto) {
  const p = ST.p; const out = [0, ST.t, ...(p.markers || []).map((m) => m.t)];
  for (const t of p.tracks) for (const c of t.clips) if (c.id !== excepto) out.push(c.timeline_start, c.timeline_end);
  for (const t of p.tracks) if (t.type === "audio") for (const c of t.clips) { const a = asset(c.asset_id); const v = c.speed?.value || 1; for (const b of a?.metadata?.beats || []) if (b >= c.source_in && b <= c.source_out) out.push(c.timeline_start + (b - c.source_in) / v); }
  return out;
}
function iman(v, cands, umbral) { let mejor = null, d = umbral; for (const c of cands) { const x = Math.abs(c - v); if (x < d) { d = x; mejor = c; } } return mejor; }
const compatible = (tipoPista, c) => { const a = asset(c.asset_id); if (c.text) return tipoPista === "text"; if (c.effect) return tipoPista === "effect"; if (!a) return tipoPista === "video"; return a.type === "audio" ? tipoPista === "audio" : tipoPista === "video"; };
function solapa(t, c) { return t.clips.some((x) => x.id !== c.id && x.timeline_start < c.timeline_end - 1e-3 && x.timeline_end > c.timeline_start + 1e-3); }
function nuevaPista(tipo, nombre) {
  const n = ST.p.tracks.filter((t) => t.type === tipo).length + 1;
  const t = { id: uidJ("trk_"), type: tipo, name: nombre || `${{ video: "V", audio: "A", text: "T", effect: "FX" }[tipo]}${n}`, order: Math.max(0, ...ST.p.tracks.map((x) => x.order || 0)) + 1, muted: false, hidden: false, locked: false, solo: false, clips: [] };
  ST.p.tracks.push(t); return t;
}
function acomodar(t, c) {
  // si queda encima de otro clip en la misma pista, se pasa a otra pista compatible libre (o a una nueva)
  if (!solapa(t, c)) return t;
  const otra = ST.p.tracks.filter((x) => x.type === t.type && x.id !== t.id && !x.locked).find((x) => !solapa(x, c));
  const dest = otra || nuevaPista(t.type);
  t.clips = t.clips.filter((x) => x.id !== c.id); dest.clips.push(c); return dest;
}
function interaccionTL(ev) {
  const lw = $("#st-lw"); const lanes = $("#st-lanes"); if (!lanes) return;
  const r = lanes.getBoundingClientRect(); const tDe = (x) => Math.max(0, (x - r.left) / ST.zoom);
  if (ev.target.closest("#st-regla") || (!ev.target.closest(".st-clip") && ev.target.closest(".st-lanes"))) {
    if (!ev.target.closest("#st-regla") && ST.sel) { ST.sel = null; pintarInsp(); pintarTL(); }
    pausar(); irA(tDe(ev.clientX));
    const mv = (m) => irA(tDe(m.clientX)); const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); return;
  }
  const el = ev.target.closest(".st-clip"); if (!el) return;
  const c = clipDe(el.dataset.stc); let t = pistaDe(c.id); if (!c || !t) return;
  ST.multi = ST.multi || new Set();
  if (ev.ctrlKey || ev.metaKey || ev.shiftKey) { if (ST.multi.has(c.id)) ST.multi.delete(c.id); else ST.multi.add(c.id); if (ST.sel && ST.sel !== c.id) ST.multi.add(ST.sel); ST.sel = c.id; pintarTL(); pintarInsp(); return; }
  if (!ST.multi.has(c.id)) ST.multi.clear();
  if (ST.sel !== c.id) { ST.sel = c.id; pintarInsp(); $$(".st-clip.sel").forEach((x) => x.classList.remove("sel")); el.classList.add("sel"); dibujar(); }
  if (t.locked) return;
  ev.preventDefault();
  const asa = ev.target.dataset.asa; const x0 = ev.clientX; const s0 = c.timeline_start, e0 = c.timeline_end, si0 = c.source_in || 0, so0 = c.source_out || 0;
  const a = asset(c.asset_id); const v = c.speed?.value || 1; const max = a && a.type !== "image" ? (a.metadata?.duration || 1e9) : 1e9;
  const cands = ST.snap ? bordes(c.id) : []; const umbral = 9 / ST.zoom; let movido = false;
  // los clips vinculados (y los elegidos con Ctrl+clic) se mueven juntos
  const compañeros = asa ? [] : ST.p.tracks.flatMap((x) => x.clips).filter((x) => x.id !== c.id && ((c.link && x.link === c.link) || ST.multi?.has(x.id))).map((x) => ({ c: x, s: x.timeline_start, e: x.timeline_end }));
  const mv = (m) => {
    const dt = (m.clientX - x0) / ST.zoom; if (!movido && Math.abs(m.clientX - x0) < 3) return;
    if (!movido) { pushHist(); movido = true; }
    let snapAt = null;
    if (asa === "l") {
      let ns = clamp(s0 + dt, Math.max(0, s0 - si0 / v), e0 - 0.1); const sn = ST.snap && iman(ns, cands, umbral); if (sn !== null && sn !== false) { ns = sn; snapAt = sn; }
      if (c.text || c.effect || (a && a.type === "image")) c.timeline_start = +ns.toFixed(3); else { c.source_in = +(si0 + (ns - s0) * v).toFixed(3); c.timeline_start = +ns.toFixed(3); }
    } else if (asa === "r") {
      let ne = clamp(e0 + dt, s0 + 0.1, c.text || c.effect || a?.type === "image" ? 1e9 : s0 + (max - si0) / v); const sn = ST.snap && iman(ne, cands, umbral); if (sn !== null && sn !== false) { ne = sn; snapAt = sn; }
      c.timeline_end = +ne.toFixed(3); if (!(c.text || c.effect)) c.source_out = +(si0 + (ne - s0) * v).toFixed(3);
    } else {
      let ns = Math.max(0, s0 + dt); const d = e0 - s0;
      if (ST.snap) { const a1 = iman(ns, cands, umbral), a2 = iman(ns + d, cands, umbral); if (a1 !== null) { ns = a1; snapAt = a1; } else if (a2 !== null) { ns = a2 - d; snapAt = a2; } }
      c.timeline_start = +ns.toFixed(3); c.timeline_end = +(ns + d).toFixed(3);
      const delta = c.timeline_start - s0;
      for (const o of compañeros) { o.c.timeline_start = +(o.s + delta).toFixed(3); o.c.timeline_end = +(o.e + delta).toFixed(3); const oe = document.querySelector(`[data-stc="${o.c.id}"]`); if (oe) oe.style.left = `${o.c.timeline_start * ST.zoom}px`; }
      const bajo = document.elementFromPoint(m.clientX, m.clientY)?.closest(".st-lane");
      if (bajo && bajo.dataset.lane !== t.id) { const nt = ST.p.tracks.find((x) => x.id === bajo.dataset.lane); if (nt && !nt.locked && compatible(nt.type, c)) { t.clips = t.clips.filter((x) => x.id !== c.id); nt.clips.push(c); t = nt; bajo.appendChild(el); } }
    }
    el.style.left = `${c.timeline_start * ST.zoom}px`; el.style.width = `${(c.timeline_end - c.timeline_start) * ST.zoom}px`;
    $$(".st-snapline").forEach((x) => x.remove()); if (snapAt !== null) lanes.insertAdjacentHTML("beforeend", `<div class="st-snapline" style="left:${snapAt * ST.zoom}px"></div>`);
    if (asa) irA(asa === "l" ? c.timeline_start : c.timeline_end - 0.01); else dibujar();
  };
  const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); $$(".st-snapline").forEach((x) => x.remove());
    if (movido) { acomodar(t, c); magnetizar(); tocado(); } };
  window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  void lw;
}

// ---------------------------------------------------------------------- acciones de edición
function objetivo() { const c = ST.sel && clipDe(ST.sel); return c ? [c] : []; }
function dividirEn(c, t) {
  const tr = pistaDe(c.id); if (!tr || tr.locked || t <= c.timeline_start + 0.03 || t >= c.timeline_end - 0.03) return null;
  const v = c.speed?.value || 1; const corte = (c.source_in || 0) + (t - c.timeline_start) * v;
  const b = deep(c); b.id = uidJ("clip_"); c.timeline_end = +t.toFixed(3); c.source_out = +corte.toFixed(3); c.transition_out = { type: "ninguna", duration: 0.4 };
  b.timeline_start = +t.toFixed(3); b.source_in = +corte.toFixed(3); b.transition_in = { type: "ninguna", duration: 0.4 }; b.keyframes = {};
  tr.clips.splice(tr.clips.indexOf(c) + 1, 0, b); return b;
}
function accionTL(a) {
  const p = ST.p; if (!p) return;
  switch (a) {
    case "dividir": {
      const cs = objetivo().length ? objetivo() : p.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.filter((c) => ST.t > c.timeline_start && ST.t < c.timeline_end));
      if (!cs.length) return toast("Pon el cabezal sobre un clip para dividir", "err");
      cambio(() => { let ult = null; cs.forEach((c) => { ult = dividirEn(c, ST.t) || ult; }); if (ult) ST.sel = ult.id; }); break;
    }
    case "trim-izq": case "trim-der": {
      const c = objetivo()[0]; if (!c || ST.t <= c.timeline_start || ST.t >= c.timeline_end) return toast("Selecciona un clip y pon el cabezal dentro", "err");
      cambio(() => { const tr = pistaDe(c.id); const b = dividirEn(c, ST.t); if (!b) return; if (a === "trim-izq") { tr.clips = tr.clips.filter((x) => x.id !== c.id); const d = b.timeline_start - c.timeline_start; ripple(tr, b.timeline_start, d); ST.sel = b.id; } else { tr.clips = tr.clips.filter((x) => x.id !== b.id); } }); break;
    }
    case "borrar": case "ripple": {
      const c = objetivo()[0]; if (!c) return; const tr = pistaDe(c.id); if (tr.locked) return toast("La pista está bloqueada", "err");
      cambio(() => { const ids = new Set([c.id, ...(ST.multi || [])]); for (const x of ST.p.tracks.flatMap((q) => q.clips)) if (c.link && x.link === c.link) ids.add(x.id);
        for (const q of ST.p.tracks) if (!q.locked) q.clips = q.clips.filter((x) => !ids.has(x.id)); if (a === "ripple") ripple(tr, c.timeline_end, c.timeline_end - c.timeline_start); ST.sel = null; ST.multi?.clear(); magnetizar(); }); break;
    }
    case "duplicar": {
      const c = objetivo()[0]; if (!c) return; cambio(() => { const tr = pistaDe(c.id); const b = deep(c); b.id = uidJ("clip_"); const d = c.timeline_end - c.timeline_start; b.timeline_start = c.timeline_end; b.timeline_end = c.timeline_end + d; tr.clips.push(b); acomodar(tr, b); ST.sel = b.id; }); break;
    }
    case "invertir": { const c = objetivo()[0]; if (!c || c.text || c.effect) return toast("Selecciona un clip de video o audio", "err"); cambio(() => { c.reverse = !c.reverse; }); toast(c.reverse ? "Clip invertido (al revés)" : "Clip normal"); break; }
    case "congelar": congelar(); break;
    case "beats": detectarBeats(); break;
    case "marcador": cambio(() => { (p.markers = p.markers || []).push({ id: uidJ("m_"), t: +ST.t.toFixed(3), nombre: `Marcador ${(p.markers || []).length + 1}` }); }); break;
    case "iman": ST.snap = !ST.snap; $("[data-st=iman]")?.classList.toggle("on", ST.snap); toast(ST.snap ? "Imán activado" : "Imán apagado"); break;
    case "pista-video": case "pista-audio": case "pista-text": case "pista-effect": cambio(() => nuevaPista(a.split("-")[1])); break;
    case "zoom-mas": ST.zoom = clamp(ST.zoom * 1.3, 4, 400); pintarTL(); break;
    case "zoom-menos": ST.zoom = clamp(ST.zoom / 1.3, 4, 400); pintarTL(); break;
    case "zoom-ajustar": ST.zoom = clamp(($("#st-lw").clientWidth - 40) / Math.max(5, durProy()), 4, 400); pintarTL(); break;
  }
}
function magnetizar() {
  // pista principal magnética: los clips de V1 quedan pegados, sin huecos
  if (ST.magnetica === false || !ST.p) return;
  const v1 = ST.p.tracks.filter((x) => x.type === "video").sort((a, b) => a.order - b.order)[0]; if (!v1) return;
  let t = 0; for (const x of [...v1.clips].sort((a, b) => a.timeline_start - b.timeline_start)) { const d = x.timeline_end - x.timeline_start; x.timeline_start = +t.toFixed(3); x.timeline_end = +(t + d).toFixed(3); t += d; }
}
function ripple(tr, desde, d) { for (const x of tr.clips) if (x.timeline_start >= desde - 1e-3) { x.timeline_start = +(x.timeline_start - d).toFixed(3); x.timeline_end = +(x.timeline_end - d).toFixed(3); } }
async function congelar() {
  const c = objetivo()[0]; const a = c && asset(c.asset_id);
  if (!c || !a || a.type !== "video" || ST.t <= c.timeline_start || ST.t >= c.timeline_end) return toast("Selecciona un clip de video con el cabezal encima", "err");
  toast("Congelando el fotograma…");
  const na = await api(`/api/studio/proyectos/${ST.pid}/congelar`, { method: "POST", body: { asset_id: a.id, t: srcT(c, ST.t)[0] } });
  ST.p.assets.push(na);
  cambio(() => { const tr = pistaDe(c.id); const b = dividirEn(c, ST.t); const d = 2; for (const x of tr.clips) if (x.timeline_start >= ST.t - 1e-3) { x.timeline_start += d; x.timeline_end += d; }
    const f = nuevoClipJ(na, ST.t, d); f.transform = deep(c.transform); f.color_grading = deep(c.color_grading || {}); tr.clips.push(f); ST.sel = f.id; void b; });
}
async function detectarBeats() {
  const c = objetivo()[0]; let a = c && asset(c.asset_id);
  if (!a || a.type !== "audio") a = ST.p.assets.find((x) => x.type === "audio" && x.kind === "music") || ST.p.assets.find((x) => x.type === "audio");
  if (!a) return toast("Sube una canción en la pestaña Audio", "err");
  toast("Detectando beats…"); const b = await api(`/api/studio/proyectos/${ST.pid}/assets/${a.id}/beats`);
  a.metadata = { ...(a.metadata || {}), beats: b.beats, bpm: b.bpm }; pintarTL(); toast(`${b.beats.length} beats · ${b.bpm} BPM (el imán se pega a ellos)`);
}
function nuevoClipJ(a, ini, dur, extra = {}) {
  const md = a?.metadata || {};
  return { id: uidJ("clip_"), asset_id: a ? a.id : null, timeline_start: +ini.toFixed(3), timeline_end: +(ini + dur).toFixed(3), source_in: 0, source_out: +(a?.type === "image" ? dur : Math.min(dur, md.duration || dur)).toFixed(3),
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flip_h: false, flip_v: false }, speed: { mode: "constant", value: 1, points: [] }, volume: a?.kind === "music" ? 0.6 : 1, fade_in: 0, fade_out: 0,
    ai_filters: { remove_background: false, video_enhancer: { enabled: false, target_resolution: "4k" }, noise_remover: false, voice_enhancer: false },
    color_grading: { exposure: 0, contrast: 0, saturation: 0, temperature: 0, filter: "", lut: null }, transition_in: { type: "ninguna", duration: 0.4 }, transition_out: { type: "ninguna", duration: 0.4 }, keyframes: {}, blend: "normal", ...extra };
}
function agregarAlTimeline(a, en = null, pistaId = null) {
  if (a.estado === "error") return toast("Ese medio tuvo un error", "err");
  if (a.type === "lut") return toast("Los LUT se aplican desde el inspector › Color", "err");
  const dur = a.type === "image" ? 4 : (a.metadata?.duration || 5);
  cambio(() => {
    const tipo = a.type === "audio" ? "audio" : "video";
    let tr = pistaId ? ST.p.tracks.find((t) => t.id === pistaId && t.type === tipo) : null;
    // un hueco de plantilla seleccionado o bajo el cabezal se reemplaza por el medio
    const hueco = !pistaId && tipo === "video" && (clipDe(ST.sel)?.placeholder ? clipDe(ST.sel) : ST.p.tracks.filter((t) => t.type === "video").flatMap((t) => t.clips).find((c) => c.placeholder && ST.t >= c.timeline_start && ST.t < c.timeline_end));
    if (hueco) { const d = hueco.timeline_end - hueco.timeline_start; Object.assign(hueco, { asset_id: a.id, placeholder: false, source_in: 0, source_out: a.type === "image" ? d : Math.min(d, a.metadata?.duration || d) }); hueco.timeline_end = hueco.timeline_start + (a.type === "image" ? d : Math.min(d, a.metadata?.duration || d)); ST.sel = hueco.id; return; }
    tr = tr || ST.p.tracks.filter((t) => t.type === tipo && !t.locked).sort((x, y) => x.order - y.order)[0] || nuevaPista(tipo);
    let ini = en ?? (tipo === "video" && tr === ST.p.tracks.filter((t) => t.type === "video").sort((x, y) => x.order - y.order)[0] ? Math.max(0, ...tr.clips.map((c) => c.timeline_end)) : ST.t);
    const c = nuevoClipJ(a, ini, dur, a.kind === "music" ? { fade_in: 0.3, fade_out: 1 } : {}); tr.clips.push(c); acomodar(tr, c); ST.sel = c.id;
  });
  if (!ST.playing) irA(ST.t);
}
function agregarTexto(pr, en = null) {
  cambio(() => {
    const tr = ST.p.tracks.find((t) => t.type === "text" && !t.locked && !t.clips.some((c) => c.timeline_start < (en ?? ST.t) + 3 && c.timeline_end > (en ?? ST.t))) || nuevaPista("text");
    const c = nuevoClipJ(null, en ?? ST.t, 3); delete c.asset_id;
    c.text = { content: pr.t, font: pr.font || "Arial Black", size: pr.size || 80, color: pr.color || "#FFFFFF", stroke: pr.stroke ?? 0, stroke_color: pr.stroke_color || "#000000", shadow: 2, background: pr.background || null, bold: true, italic: false, uppercase: !!pr.uppercase, animation: pr.animation || "pop" };
    tr.clips.push(c); ST.sel = c.id; ST.inspTab = "texto";
  });
}

// ====================================================================== panel izquierdo
function pintarPanelIzq() {
  const el = $("#st-panel"); if (!el) return;
  const f = { media: panelMedia, audio: panelAudio, texto: panelTexto, subs: panelSubs, efectos: panelEfectos, trans: panelTrans, plantillas: panelPlantillas, ia: panelIA, util: panelUtil }[ST.tab];
  el.innerHTML = (f ? f() : "") + (window.STX?.panelExtra?.(ST.tab) || "");
  window.STX?.despuesPanel?.(ST.tab); if (ST.tab === "audio") cargarVoces(); if (ST.tab === "plantillas") cargarPlantillasPanel();
}
function cardAsset(a) {
  const d = a.metadata?.duration; const estado = a.estado === "error" ? `<div class="estado">⚠ ${esc((a.error || "error").slice(0, 60))}</div>` : !["listo"].includes(a.estado) && !(a.type === "audio" && a.estado === "analizando") ? `<div class="estado"><span class="spinner"></span>${esc(a.estado || "")}</div>` : "";
  const fondo = a.type === "image" ? `background-image:url('${a.source_url}')` : a.thumb ? `background-image:url('${a.thumb}')` : "";
  return `<div class="st-asset ${a.type === "audio" ? "audio" : ""}" draggable="true" data-asset="${a.id}" style="${fondo}" title="${esc(a.name)}">
    ${a.type === "audio" ? `<svg class="big"><use href="#i-${a.kind === "music" ? "music" : a.kind === "voz" ? "mic" : "volume"}"/></svg>` : ""}
    ${a.kind ? `<span class="kind">${esc({ music: "música", voz: "voz", sfx: "sfx", ai_generated: "IA", stock: "stock", freeze: "congelado", design: "diseño", lut: "LUT" }[a.kind] || a.kind)}</span>` : ""}
    ${d && a.type !== "image" ? `<span class="dur">${fmtDur(d)}</span>` : ""}<span class="nom">${esc(a.name)}</span>
    <span class="acc"><button data-asset-acc="add" title="Agregar al timeline">${ico("plus")}</button><button data-asset-acc="rep" title="Reemplazar el clip seleccionado por este medio">${ico("reverse")}</button><button data-asset-acc="ren" title="Renombrar">${ico("edit")}</button><button data-asset-acc="del" title="Borrar">${ico("trash")}</button></span>${estado}</div>`;
}
function panelMedia() {
  const vis = ST.p.assets.filter((a) => a.type !== "audio" && a.type !== "lut" && !a.oculto);
  return `<h4>Medios <span class="muted small">${vis.length}</span></h4>
    <label class="st-subir">${ico("upload")}<b>Subir videos o fotos</b><small>o arrástralos a la ventana · MP4, MOV, MKV, WEBM, PNG, JPG</small><input type="file" multiple accept="video/*,image/*,.mkv,.mov" hidden data-subir=""></label>
    <div class="row" style="gap:.35rem;margin-bottom:.6rem"><input class="st-in" id="st-url" placeholder="Link de YouTube, TikTok, Drive…"><button class="st-btn" data-st="importar-url">${ico("link")}</button></div>
    <div class="st-chips" style="margin-bottom:.6rem"><span class="st-chip" data-st="de-clipora">${ico("scissors")} De mis clips de Clipora</span><span class="st-chip" data-st="stock">${ico("search")} Stock (Pexels)</span><span class="st-chip" data-ir-ws="ai">${ico("sparkle")} Generar con IA</span></div>
    <div class="st-grid">${vis.map(cardAsset).join("") || `<div class="st-nota" style="grid-column:1/-1">Sube tus clips para empezar. Doble clic o «+» para ponerlos en el timeline.</div>`}</div>`;
}
function panelAudio() {
  const au = ST.p.assets.filter((a) => a.type === "audio");
  return `<h4>Audio</h4>
    <label class="st-subir">${ico("music")}<b>Subir música o audio</b><small>MP3, WAV, M4A… se detectan los beats solos</small><input type="file" multiple accept="audio/*" hidden data-subir="music"></label>
    <div class="st-grid">${au.map(cardAsset).join("")}</div>
    <h5>Efectos de sonido</h5><div class="st-chips">${(ST.sistema?.sfx || []).map((s) => `<span class="st-chip" data-sfx="${s}">${ico("volume")} ${s}</span>`).join("")}</div>
    <h5>Texto a voz (TTS)</h5>
    <div class="st-campo"><textarea class="st-in" id="st-tts-txt" placeholder="Escribe el guion que se va a leer…"></textarea></div>
    <div class="st-campo"><label>Voz</label><select class="st-in" id="st-tts-voz"><option>Cargando voces…</option></select></div>
    <div class="st-fila"><div class="st-campo"><label>Velocidad <output id="o-vel">1.0×</output></label><input type="range" id="st-tts-vel" min="0.6" max="1.6" step="0.05" value="1" oninput="$('#o-vel').textContent=(+this.value).toFixed(2)+'×'"></div>
      <div class="st-campo"><label>Tono <output id="o-tono">0</output></label><input type="range" id="st-tts-tono" min="-6" max="6" step="1" value="0" oninput="$('#o-tono').textContent=this.value"></div></div>
    <div class="st-campo"><label>Emoción (voces ElevenLabs)</label><select class="st-in" id="st-tts-emo"><option value="">Natural</option><option value="alegre">Alegre</option><option value="serio">Serio</option><option value="dramatico">Dramático</option><option value="calmado">Calmado</option></select></div>
    <button class="st-btn cta" style="width:100%;justify-content:center" data-st="tts">${ico("mic")} Generar voz</button>
    <div id="st-voces-extra"></div>
    <h5>Clonar mi voz (Custom Voices)</h5>
    <p class="st-nota">Graba o sube 15-60 s hablando claro. Con tu clave de ElevenLabs (Ajustes › Doblaje) se crea un clon reutilizable en todas las voces.</p>
    <div class="row" style="gap:.35rem"><button class="st-btn" data-st="grabar-voz" id="st-grabar">${ico("mic")} Grabar</button><label class="st-btn">${ico("upload")} Subir muestra<input type="file" accept="audio/*" hidden id="st-muestra"></label></div>`;
}
async function cargarVoces() {
  try {
    const v = await api("/api/studio/voces"); const sel = $("#st-tts-voz"); if (!sel) return;
    sel.innerHTML = [v.propias.length ? `<optgroup label="Mis voces">${v.propias.map((x) => `<option value="${esc(x.id)}" ${x.motor === "pendiente" ? "disabled" : ""}>${esc(x.nombre)}${x.motor === "pendiente" ? " (falta clave ElevenLabs)" : ""}</option>`).join("")}</optgroup>` : "",
      v.neuronales.length ? `<optgroup label="Neuronales (70+ idiomas)">${v.neuronales.map((x) => `<option value="${x.id}">${esc(x.nombre)}</option>`).join("")}</optgroup>` : "",
      v.sistema.length ? `<optgroup label="Del sistema (sin internet)">${v.sistema.map((x) => `<option value="${esc(x.id)}">${esc(x.nombre)}</option>`).join("")}</optgroup>` : ""].join("");
    $("#st-voces-extra").innerHTML = v.edge_instalado ? "" : `<p class="st-nota">Instala las <b>voces neuronales</b> (gratis, 300+ voces naturales en 70+ idiomas, incluye español latino y dominicano).</p><button class="st-btn" data-st="instalar-voces">${ico("download")} Instalar voces neuronales</button>`;
  } catch { /* */ }
}
function panelTexto() {
  return `<h4>Texto</h4><div class="st-grid">${TEXTO_PRESETS.map((p, i) => `<div class="st-preset" data-texto="${i}"><span style="font-family:'${p.font || "Arial Black"}';font-weight:900;color:${p.color};${p.background ? `background:${p.background};padding:.1rem .35rem;border-radius:.3rem;` : `-webkit-text-stroke:${p.stroke ? 1 : 0}px #000;`}">${esc(p.t.slice(0, 12))}</span><small class="muted" style="display:block">${esc(p.n)}</small></div>`).join("")}</div>
    <p class="st-nota">Se agrega en el cabezal. Muévelo en el visor y edítalo a la derecha.</p>
    <h5>Gancho de los primeros 3 s</h5><div class="row" style="gap:.35rem"><input class="st-in" id="st-gancho" placeholder="¡No vas a creer esto!"><button class="st-btn" data-op="gancho">${ico("bolt")}</button></div>`;
}
function panelSubs() {
  const cap = ST.p.captions || {}; const segs = cap.segments || [];
  return `<h4>Subtítulos automáticos</h4>
    <div class="st-fila"><div class="st-campo"><label>Idioma del audio</label><select class="st-in" id="st-sub-idioma">${[["es", "Español"], ["en", "Inglés"], ["pt", "Portugués"], ["fr", "Francés"], ["it", "Italiano"], ["de", "Alemán"], ["auto", "Detectar"]].map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></div>
      <div class="st-campo"><label>Traducir a</label><select class="st-in" id="st-sub-trad"><option value="">No traducir</option>${[["en", "Inglés"], ["es", "Español"], ["pt", "Portugués"], ["fr", "Francés"], ["it", "Italiano"], ["de", "Alemán"], ["ja", "Japonés"], ["ko", "Coreano"], ["zh", "Chino"], ["ar", "Árabe"], ["hi", "Hindi"], ["ru", "Ruso"]].map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></div></div>
    <label class="st-check"><input type="checkbox" id="st-sub-bil"> Bilingüe (la traducción como segunda línea)</label>
    <label class="st-check"><input type="checkbox" id="st-sub-letras"> Letras automáticas (incluir la música)</label>
    <button class="st-btn cta" style="width:100%;justify-content:center" data-st="auto-subs">${ico("sparkle")} Generar subtítulos (Whisper)</button>
    ${segs.length ? `<div class="row" style="gap:.3rem;margin-top:.5rem;flex-wrap:wrap"><a class="st-btn" href="/api/studio/proyectos/${ST.pid}/subtitulos.srt">.SRT</a><a class="st-btn" href="/api/studio/proyectos/${ST.pid}/subtitulos.vtt">.VTT</a><a class="st-btn" href="/api/studio/proyectos/${ST.pid}/subtitulos.txt">.TXT</a>
      <button class="st-btn" data-st="traducir-subs">${ico("sparkle")} Traducir</button><label class="st-check"><input type="checkbox" data-cap="hidden" ${cap.hidden ? "checked" : ""}> Ocultar</label></div>` : ""}
    <h5>Plantilla de subtítulos</h5>
    <div class="st-grid">${(S.estilos || []).map((e) => `<div class="st-preset ${cap.template_id === e.id ? "on" : ""}" data-sub-estilo="${e.id}" style="${cap.template_id === e.id ? "border-color:var(--naranja)" : ""}"><span style="font-family:'${e.fuente}';font-weight:900;color:${e.color};${e.fondo ? `background:${e.fondo};padding:.05rem .3rem;border-radius:.25rem` : ""}">${e.mayus ? "HOLA" : "Hola"} <span style="color:${e.resalte}">${e.mayus ? "MUNDO" : "mundo"}</span></span><small class="muted" style="display:block;font-size:.6rem">${esc(e.nombre)}</small></div>`).join("")}</div>
    <div class="st-campo" style="margin-top:.6rem"><label>Altura <output>${Math.round((cap.y ?? 0.72) * 100)}%</output></label><input type="range" min="0.08" max="0.95" step="0.01" value="${cap.y ?? 0.72}" data-cap="y"></div>
    <div class="st-campo"><label>Tamaño <output>${cap.size || "estilo"}</output></label><input type="range" min="30" max="160" step="2" value="${cap.size || 74}" data-cap="size"></div>
    <h5>Frases (${segs.length})</h5>
    <div class="st-lista">${segs.map((s, i) => `<div class="st-item" data-seg="${i}"><span class="muted small" style="font-family:var(--mono);cursor:pointer" data-seg-ir="${i}">${tcCorto(s.start)}</span><input class="st-in" value="${esc(s.text)}" data-seg-txt="${i}"><button class="st-ib" data-seg-del="${i}">${ico("x")}</button></div>`).join("") || `<p class="st-nota">Aún no hay subtítulos. Toca «Generar» (necesita el motor de Ajustes › IA).</p>`}</div>
    ${segs.length ? `<button class="st-btn" style="margin-top:.4rem" data-st="seg-nuevo">${ico("plus")} Frase en el cabezal</button>` : `<button class="st-btn" style="margin-top:.4rem" data-st="seg-nuevo">${ico("plus")} Escribir a mano</button>`}`;
}
function panelEfectos() {
  const c = objetivo()[0];
  return `<h4>Filtros de color</h4><p class="st-nota">${c && !c.text && !c.effect ? "Se aplican al clip seleccionado." : "Selecciona un clip de video para aplicar un filtro."}</p>
    <div class="st-filtros">${Object.entries(FILTRO_NOM).map(([k, n]) => `<button data-filtro-st="${k}" class="${c?.color_grading?.filter === k ? "on" : ""}">${n}</button>`).join("")}</div>
    <h5>Efectos (pista FX)</h5><p class="st-nota">Se agregan 2 s en el cabezal y afectan a todo lo que está debajo.</p>
    <div class="st-filtros">${Object.entries(EFECTO_NOM).map(([k, n]) => `<button data-efecto="${k}">${n}</button>`).join("")}</div>
    <h5>LUTs (.cube)</h5><label class="st-subir" style="padding:.6rem">${ico("upload")} Subir LUT<input type="file" accept=".cube" hidden data-subir="lut"></label>
    <div class="st-lista">${ST.p.assets.filter((a) => a.type === "lut").map((a) => `<div class="st-item" data-lut="${a.id}">${ico("palette")}<span class="grow">${esc(a.name)}</span><span class="muted small">aplicar</span></div>`).join("")}</div>`;
}
function panelTrans() {
  return `<h4>Transiciones</h4><p class="st-nota">Entrada del clip seleccionado (o en todos los clips de la pista principal).</p>
    <div class="st-campo"><label>Duración <output id="o-trd">0.4 s</output></label><input type="range" id="st-tr-dur" min="0.1" max="2" step="0.05" value="0.4" oninput="$('#o-trd').textContent=this.value+' s'"></div>
    <div class="st-filtros">${Object.entries(TRANS_NOM).map(([k, n]) => `<button data-trans="${k}">${n}</button>`).join("")}</div>
    <button class="st-btn" style="margin-top:.6rem" data-st="trans-todos">${ico("transition")} Aplicar a todos los clips</button>`;
}
function panelPlantillas() { return `<h4>Plantillas</h4><p class="st-nota">Crea un proyecto nuevo con la plantilla; luego arrastra tus medios a los huecos.</p><div class="st-lista" id="st-tpl-lista"><span class="spinner"></span></div>`; }
async function cargarPlantillasPanel() {
  const ts = await api("/api/studio/plantillas"); const el = $("#st-tpl-lista"); if (!el) return;
  el.innerHTML = ts.map((t) => `<div class="st-item" data-st-tpl="${t.id}">${ico("grid")}<span class="grow"><b>${esc(t.nombre)}</b><br><small class="muted">${t.aspecto} · ${t.categorias.map((c) => c.split(":")[1]).join(", ")}</small></span></div>`).join("");
}
function panelIA() {
  const s = ST.sistema || {};
  return `<h4>Herramientas IA</h4>
    <div class="st-lista">
      <div class="st-item" data-op="auto_editar">${ico("sparkle")}<span class="grow"><b>Smart Editor</b><br><small class="muted">Arma el video solo: escenas, ritmo, música y transiciones</small></span></div>
      <div class="st-item" data-op="quitar_silencios">${ico("cut")}<span class="grow"><b>Cortar silencios</b><br><small class="muted">Quita las pausas muertas (jump cuts)</small></span></div>
      <div class="st-item" data-op="sincronizar_beats">${ico("music")}<span class="grow"><b>Cortes al ritmo</b><br><small class="muted">Synced Beats con la música del proyecto</small></span></div>
      <div class="st-item" data-st="auto-subs">${ico("hash")}<span class="grow"><b>Auto Captions</b><br><small class="muted">${s.whisper ? "Whisper listo" : "Instala el motor en Ajustes › IA"}</small></span></div>
      <div class="st-item" data-op="mejorar_iluminacion">${ico("sparkle")}<span class="grow"><b>Mejorar luz y color</b><br><small class="muted">Video Enhancer en todos los clips</small></span></div>
      <div class="st-item" data-op="limpiar_audio">${ico("mic")}<span class="grow"><b>Quitar ruido + voz clara</b><br><small class="muted">Noise Remover y Voice Enhancer</small></span></div>
      <div class="st-item" data-st="ia-quitar-fondo">${ico("person")}<span class="grow"><b>Quitar fondo (video/imagen)</b><br><small class="muted">${s.rembg ? "Motor IA listo" : "Chroma key o instala el motor IA"}</small></span></div>
      <div class="st-item" data-st="ia-mejorar">${ico("4k")}<span class="grow"><b>Video Enhancer 4K/8K</b><br><small class="muted">Súper resolución, ruido, nitidez, estabilización</small></span></div>
      <div class="st-item" data-ir-ws="design">${ico("brush")}<span class="grow"><b>Inpainting / borrar objetos</b><br><small class="muted">En Design Studio</small></span></div>
      <div class="st-item" data-ir-ws="ai">${ico("film")}<span class="grow"><b>Generar video / imagen</b><br><small class="muted">AI Studio multimodelo</small></span></div>
    </div>`;
}
function panelUtil() {
  const vs = ST.p.assets.filter((a) => a.type !== "lut");
  const opts = vs.map((a) => `<option value="${a.id}" ${ST.sel && clipDe(ST.sel)?.asset_id === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  return `<h4>Utilidades</h4><div class="st-campo"><label>Medio</label><select class="st-in" id="st-u-asset">${opts}</select></div>
    <h5>Video Trimmer (sin recodificar)</h5><div class="st-fila"><input class="st-in" id="st-u-ini" placeholder="Inicio (s)" value="0"><input class="st-in" id="st-u-fin" placeholder="Fin (s)"></div>
    <label class="st-check"><input type="checkbox" id="st-u-exacto"> Corte exacto al cuadro (recodifica)</label><button class="st-btn" data-util="trim">${ico("scissors")} Recortar</button>
    <h5>Video Converter</h5><div class="st-fila"><select class="st-in" id="st-u-fmt">${["mp4", "mov", "webm", "gif", "mp3", "wav", "m4a"].map((f) => `<option>${f}</option>`).join("")}</select><select class="st-in" id="st-u-alto"><option value="">Misma resolución</option>${[480, 720, 1080, 1440, 2160].map((h) => `<option value="${h}">${h}p</option>`).join("")}</select></div>
    <button class="st-btn" data-util="convertir">${ico("reverse")} Convertir</button>
    <h5>Compress Video</h5><div class="st-fila"><select class="st-in" id="st-u-cal"><option value="media">Calidad media</option><option value="baja">Ligero</option><option value="alta">Alta</option></select><input class="st-in" id="st-u-mb" placeholder="Peso objetivo (MB)"></div>
    <button class="st-btn" data-util="comprimir">${ico("download")} Comprimir</button>
    <h5>Transcribir a texto</h5><button class="st-btn" data-util="transcribir">${ico("text")} .SRT · .VTT · .TXT</button>
    <h5>Audio</h5><button class="st-btn" data-util="limpiar-audio">${ico("mic")} Quitar ruido y mejorar voz</button>
    <div id="st-u-res" style="margin-top:.6rem"></div>`;
}

// ====================================================================== inspector
function pintarInsp() {
  const el = $("#st-insp"); if (!el || !ST.p) return;
  const c = ST.sel && clipDe(ST.sel);
  if (!c) { el.innerHTML = inspProyecto() + (window.STX?.proyectoExtra?.() || ""); return; }
  const tr = pistaDe(c.id); const a = asset(c.asset_id);
  let tabs;
  if (c.text) tabs = [["texto", "Texto"], ["anim", "Animación"]];
  else if (c.effect) tabs = [["efecto", "Efecto"]];
  else if (tr.type === "audio") tabs = [["audio", "Audio"], ["vel", "Velocidad"]];
  else tabs = [["basico", "Básico"], ["vel", "Velocidad"], ["color", "Color"], ["anim", "Animación"], ["ia", "IA"], ...(a?.metadata?.has_audio ? [["audio", "Audio"]] : [])];
  if (window.STX?.tabs) tabs = window.STX.tabs(c, a, tr, tabs);
  if (!tabs.some(([k]) => k === ST.inspTab)) ST.inspTab = tabs[0][0];
  el.innerHTML = `<div class="st-insp-tabs">${tabs.map(([k, n]) => `<button class="${ST.inspTab === k ? "on" : ""}" data-itab="${k}">${n}</button>`).join("")}</div><div id="st-insp-cuerpo">${window.STX?.cuerpo?.(ST.inspTab, c, a, tr) ?? inspCuerpo(c, a, tr)}${window.STX?.extra?.(ST.inspTab, c, a, tr) || ""}</div>`;
  window.STX?.despuesInsp?.(ST.inspTab, c);
}
const rango = (lbl, path, min, max, step, val, kf = null, fmt = (v) => v) => `<div class="st-range"><span>${lbl}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-k="${path}"><output data-o="${path}">${fmt(val)}</output>${kf ? `<button class="st-kf ${kf.on ? "on" : ""}" data-kf="${kf.prop}" title="Keyframe en el cabezal">${ico("diamond")}</button>` : "<span></span>"}</div>`;
function kfOn(c, prop) { const lt = ST.t - c.timeline_start; return ((c.keyframes || {})[prop] || []).some((k) => Math.abs(k.t - lt) < 0.04); }
function inspCuerpo(c, a, tr) {
  const T = c.transform || {}; const t = ST.t;
  const v = (prop, base) => +kfVal(c, prop, t, base).toFixed(3);
  switch (ST.inspTab) {
    case "basico": return `<h5 style="margin-top:0">Transformación</h5>
      ${rango("X", "transform.x", -ST.p.canvas.width, ST.p.canvas.width, 1, v("x", T.x || 0), { prop: "x", on: kfOn(c, "x") })}
      ${rango("Y", "transform.y", -ST.p.canvas.height, ST.p.canvas.height, 1, v("y", T.y || 0), { prop: "y", on: kfOn(c, "y") })}
      ${rango("Escala", "transform.scale", 0.05, 5, 0.01, v("scale", T.scale ?? 1), { prop: "scale", on: kfOn(c, "scale") }, (x) => `${Math.round(x * 100)}%`)}
      ${rango("Rotación", "transform.rotation", -180, 180, 0.5, v("rotation", T.rotation || 0), { prop: "rotation", on: kfOn(c, "rotation") }, (x) => `${x}°`)}
      ${rango("Opacidad", "transform.opacity", 0, 1, 0.01, v("opacity", T.opacity ?? 1), { prop: "opacity", on: kfOn(c, "opacity") }, (x) => `${Math.round(x * 100)}%`)}
      <div class="row" style="gap:.3rem;flex-wrap:wrap;margin:.4rem 0"><button class="st-btn ${T.flip_h ? "on" : ""}" data-flip="flip_h">⇋ Espejo</button><button class="st-btn ${T.flip_v ? "on" : ""}" data-flip="flip_v">⇵ Vertical</button>
        <button class="st-btn ${c.fit === "cover" ? "on" : ""}" data-fit="cover">Llenar</button><button class="st-btn ${c.fit !== "cover" ? "on" : ""}" data-fit="contain">Ajustar</button><button class="st-btn" data-st="centrar">Centrar</button></div>
      <h5>Recorte</h5>${["x", "y", "w", "h"].map((k) => rango({ x: "Izq.", y: "Arriba", w: "Ancho", h: "Alto" }[k], `crop.${k}`, 0, 1, 0.01, (c.crop || { x: 0, y: 0, w: 1, h: 1 })[k], null, (x) => `${Math.round(x * 100)}%`)).join("")}
      <div class="st-chips">${[["Original", null], ["9:16", 9 / 16], ["1:1", 1], ["16:9", 16 / 9], ["4:5", 0.8]].map(([n, r]) => `<span class="st-chip" data-crop-asp="${r ?? ""}">${n}</span>`).join("")}</div>
      <h5>Modo de fusión</h5><select class="st-in" data-k="blend">${Object.keys(BLEND_CSS).map((b) => `<option value="${b}" ${c.blend === b ? "selected" : ""}>${{ normal: "Normal", screen: "Pantalla", multiply: "Multiplicar", overlay: "Superponer", lighten: "Aclarar", darken: "Oscurecer", addition: "Añadir", difference: "Diferencia", softlight: "Luz suave", hardlight: "Luz fuerte", colordodge: "Sobreexponer color", colorburn: "Subexponer color", exclusion: "Exclusión" }[b]}</option>`).join("")}</select>
      <p class="st-nota">Tiempo: ${tcCorto(c.timeline_start)} → ${tcCorto(c.timeline_end)} · origen ${(c.source_in || 0).toFixed(2)}-${(c.source_out || 0).toFixed(2)} s</p>`;
    case "vel": { const sp = c.speed || { mode: "constant", value: 1 };
      return `<h5 style="margin-top:0">Velocidad constante</h5>${rango("Velocidad", "speed.value", 0.1, 100, 0.05, sp.mode === "curve" ? 1 : sp.value, null, (x) => `${(+x).toFixed(2)}×`)}
        <label class="st-check"><input type="checkbox" data-kc="speed.keep_pitch" ${sp.keep_pitch !== false ? "checked" : ""}> Mantener el tono de la voz</label>
        <label class="st-check"><input type="checkbox" data-kc="speed.optical_flow" ${sp.optical_flow ? "checked" : ""}> Flujo óptico (cámara lenta fluida, en el render)</label>
        <div class="st-chips">${[0.1, 0.25, 0.5, 1, 1.5, 2, 3, 5, 10, 25, 50, 100].map((x) => `<span class="st-chip ${sp.mode !== "curve" && sp.value === x ? "on" : ""}" data-stvel="${x}">${x}×</span>`).join("")}</div>
        <h5>Curva de velocidad (rampa)</h5><div class="st-chips">${Object.keys(CURVAS).map((n) => `<span class="st-chip ${sp.preset === n ? "on" : ""}" data-curva="${n}">${n}</span>`).join("")}<span class="st-chip" data-curva="">Quitar</span></div>
        ${sp.mode === "curve" ? `<canvas id="st-curva" width="260" height="110" style="width:100%;margin-top:.5rem;background:#0b0809;border-radius:.5rem;cursor:crosshair" title="Arrastra los puntos · doble clic agrega/quita"></canvas><p class="st-nota">Arrastra los nodos para editar la curva; doble clic para agregar o quitar un nodo.</p>` : ""}
        <p class="st-nota">Al cambiar la velocidad, los clips de después en la misma pista se corren solos.</p>`; }
    case "color": { const cg = c.color_grading || {};
      return `<h5 style="margin-top:0">Ajuste de color</h5>${rango("Exposición", "color_grading.exposure", -1, 1, 0.01, cg.exposure || 0)}${rango("Contraste", "color_grading.contrast", -1, 1, 0.01, cg.contrast || 0)}${rango("Saturación", "color_grading.saturation", -1, 1, 0.01, cg.saturation || 0)}${rango("Temperatura", "color_grading.temperature", -1, 1, 0.01, cg.temperature || 0)}
        <h5>Filtro</h5><div class="st-filtros">${Object.entries(FILTRO_NOM).map(([k, n]) => `<button data-filtro-st="${k}" class="${(cg.filter || "normal") === k ? "on" : ""}">${n}</button>`).join("")}</div>
        <h5>LUT</h5><select class="st-in" data-lut-sel><option value="">Sin LUT</option>${ST.p.assets.filter((x) => x.type === "lut").map((x) => `<option value="${x.id}" ${cg.lut === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <p class="st-nota">Los LUT .cube se aplican en el render final. Usa ${ico("split")} en el visor para ver antes/después.</p>
        <button class="st-btn" data-st="color-reset">Restablecer</button>`; }
    case "anim": {
      if (c.text) return `<h5 style="margin-top:0">Animación de entrada</h5><div class="st-filtros">${["fundido", "pop", "deslizar", "rebote", "maquina", "ninguna"].map((k) => `<button data-txt-anim="${k}" class="${c.text.animation === k ? "on" : ""}">${{ fundido: "Fundido", pop: "Pop", deslizar: "Deslizar", rebote: "Rebote", maquina: "Máquina", ninguna: "Ninguna" }[k]}</button>`).join("")}</div>`;
      const ti = c.transition_in || {}, to = c.transition_out || {};
      return `<h5 style="margin-top:0">Entrada</h5><select class="st-in" data-k="transition_in.type">${Object.entries(TRANS_NOM).map(([k, n]) => `<option value="${k}" ${ti.type === k ? "selected" : ""}>${n}</option>`).join("")}</select>${rango("Duración", "transition_in.duration", 0.1, 2, 0.05, ti.duration || 0.4, null, (x) => `${x} s`)}
        <h5>Salida</h5><select class="st-in" data-k="transition_out.type">${Object.entries(TRANS_NOM).filter(([k]) => ["ninguna", "fundido", "negro", "blanco"].includes(k)).map(([k, n]) => `<option value="${k}" ${to.type === k ? "selected" : ""}>${n}</option>`).join("")}</select>${rango("Duración", "transition_out.duration", 0.1, 2, 0.05, to.duration || 0.4, null, (x) => `${x} s`)}
        <h5>Combos</h5><div class="st-chips">${["Zoom lento", "Ken Burns", "Sacudida", "Rebote"].map((n) => `<span class="st-chip" data-combo="${n}">${n}</span>`).join("")}<span class="st-chip" data-combo="">Quitar keyframes</span></div>
        <h5>Keyframes</h5><p class="st-nota">Toca ${ico("diamond")} junto a X, Y, Escala, Rotación u Opacidad (pestaña Básico) para poner un keyframe en el cabezal. Con keyframes, mover el clip en el visor crea uno nuevo.</p>
        <div class="st-lista">${Object.entries(c.keyframes || {}).flatMap(([p, ks]) => ks.map((k, i) => `<div class="st-item"><b style="width:4.5rem">${p}</b><span class="grow">${(c.timeline_start + k.t).toFixed(2)} s → ${(+k.v).toFixed(2)}</span><button class="st-ib" data-kf-del="${p}:${i}">${ico("x")}</button></div>`)).join("") || `<span class="muted small">Sin keyframes</span>`}</div>`; }
    case "ia": { const ai = c.ai_filters || {}; const ck = c.chroma_key || {};
      return `<h5 style="margin-top:0">Recorte inteligente</h5>
        <label class="st-check"><input type="checkbox" data-kc="chroma_key.enabled" ${ck.enabled ? "checked" : ""}> Chroma key (fondo verde/azul)</label>
        ${ck.enabled ? `<div class="st-fila"><input type="color" class="st-in" style="height:2rem;padding:.1rem" data-k="chroma_key.color" value="${ck.color || "#00ff00"}"><span></span></div>${rango("Similitud", "chroma_key.similarity", 0.01, 0.8, 0.01, ck.similarity ?? 0.3)}${rango("Suavizado", "chroma_key.blend", 0, 0.5, 0.01, ck.blend ?? 0.1)}` : ""}
        <button class="st-btn" data-st="ia-quitar-fondo">${ico("person")} Quitar fondo con IA (sin pantalla verde)</button>
        <h5>Video Enhancer</h5>
        <label class="st-check"><input type="checkbox" data-kc="ai_filters.video_enhancer.enabled" ${ai.video_enhancer?.enabled ? "checked" : ""}> Reducir ruido + nitidez (en el render)</label>
        <label class="st-check"><input type="checkbox" data-kc="ai_filters.stabilize" ${ai.stabilize ? "checked" : ""}> Estabilizar</label>
        <button class="st-btn" data-st="ia-mejorar">${ico("4k")} Súper resolución 4K / 8K (crea un medio nuevo)</button>`; }
    case "audio": { const ai = c.ai_filters || {};
      return `<h5 style="margin-top:0">Audio</h5>${rango("Volumen", "volume", 0, 2, 0.01, c.volume ?? 1, null, (x) => `${Math.round(x * 100)}%`)}${rango("Fundido in", "fade_in", 0, 5, 0.1, c.fade_in || 0, null, (x) => `${x} s`)}${rango("Fundido out", "fade_out", 0, 5, 0.1, c.fade_out || 0, null, (x) => `${x} s`)}${rango("Tono", "pitch", -12, 12, 1, c.pitch || 0, null, (x) => `${x > 0 ? "+" : ""}${x} st`)}
        <label class="st-check"><input type="checkbox" data-kc="ai_filters.noise_remover" ${ai.noise_remover ? "checked" : ""}> Eliminar ruido de fondo (viento, eco, estática)</label>
        <label class="st-check"><input type="checkbox" data-kc="ai_filters.voice_enhancer" ${ai.voice_enhancer ? "checked" : ""}> Mejorar voz (calidad de estudio)</label>
        <label class="st-check"><input type="checkbox" data-kc="muted" ${c.muted ? "checked" : ""}> Silenciar este clip</label>
        ${a?.type === "audio" ? `<h5>Ritmo</h5><p class="st-nota">${a.metadata?.beats?.length ? `${a.metadata.beats.length} beats · ${a.metadata.bpm} BPM` : "Sin beats detectados"}</p><button class="st-btn" data-st="beats">${ico("music")} Detectar beats</button> <button class="st-btn" data-op="sincronizar_beats">Cortar video al ritmo</button>
          <label class="st-check"><input type="checkbox" data-asset-kind="music" ${a.kind === "music" ? "checked" : ""}> Es música (no se transcribe)</label>` : ""}`; }
    case "texto": { const x = c.text;
      return `<div class="st-campo"><textarea class="st-in" data-k="text.content" rows="3">${esc(x.content)}</textarea></div>
        <div class="st-fila"><select class="st-in" data-k="text.font">${FUENTES.map((f) => `<option ${x.font === f ? "selected" : ""} style="font-family:'${f}'">${f}</option>`).join("")}</select><input type="color" class="st-in" style="height:2.1rem;padding:.1rem" data-k="text.color" value="${x.color || "#ffffff"}"></div>
        ${rango("Tamaño", "text.size", 16, 300, 1, x.size || 72)}${rango("Borde", "text.stroke", 0, 20, 0.5, x.stroke ?? 4)}
        <div class="st-fila"><div class="st-campo"><label>Color borde</label><input type="color" class="st-in" style="height:2rem;padding:.1rem" data-k="text.stroke_color" value="${x.stroke_color || "#000000"}"></div><div class="st-campo"><label>Sombra</label><input type="range" min="0" max="10" step="0.5" value="${x.shadow ?? 2}" data-k="text.shadow"></div></div>
        <label class="st-check"><input type="checkbox" data-kc="text.bg_on" ${x.background ? "checked" : ""}> Fondo (caja)</label>${x.background ? `<input type="color" class="st-in" style="height:2rem;padding:.1rem" data-k="text.background" value="${x.background}">` : ""}
        <div class="row" style="gap:.3rem;flex-wrap:wrap;margin:.4rem 0"><button class="st-btn ${x.bold !== false ? "on" : ""}" data-txt-b="bold"><b>N</b></button><button class="st-btn ${x.italic ? "on" : ""}" data-txt-b="italic"><i>K</i></button><button class="st-btn ${x.uppercase ? "on" : ""}" data-txt-b="uppercase">AA</button></div>
        <h5>Posición</h5>${rango("X", "transform.x", -ST.p.canvas.width / 2, ST.p.canvas.width / 2, 1, T.x || 0)}${rango("Y", "transform.y", -ST.p.canvas.height / 2, ST.p.canvas.height / 2, 1, T.y || 0)}${rango("Escala", "transform.scale", 0.2, 4, 0.01, T.scale ?? 1)}${rango("Rotación", "transform.rotation", -180, 180, 1, T.rotation || 0)}${rango("Opacidad", "transform.opacity", 0, 1, 0.01, T.opacity ?? 1)}
        <h5>Estilos rápidos</h5><div class="st-chips">${TEXTO_PRESETS.map((p, i) => `<span class="st-chip" data-txt-preset="${i}">${esc(p.n)}</span>`).join("")}</div>`; }
    case "efecto": { const e = c.effect || {};
      return `<div class="st-filtros">${Object.entries(EFECTO_NOM).map(([k, n]) => `<button data-efecto-set="${k}" class="${e.name === k ? "on" : ""}">${n}</button>`).join("")}</div>${rango("Intensidad", "effect.intensity", 0.05, 1, 0.01, e.intensity ?? 0.6, null, (x) => `${Math.round(x * 100)}%`)}`; }
  }
  return "";
}
function pintarInspValores() {
  const c = ST.sel && clipDe(ST.sel); if (!c || ST.inspTab !== "basico") return;
  for (const prop of ["x", "y", "scale", "rotation", "opacity"]) {
    const inp = document.querySelector(`[data-k="transform.${prop}"]`); if (!inp) continue;
    const v = +kfVal(c, prop, ST.t, c.transform[prop] ?? (prop === "scale" || prop === "opacity" ? 1 : 0)).toFixed(3); inp.value = v;
    const kb = document.querySelector(`[data-kf="${prop}"]`); if (kb) kb.classList.toggle("on", kfOn(c, prop));
  }
}
function inspProyecto() {
  const p = ST.p; const cap = p.captions || {};
  return `<h4>Proyecto</h4><div class="st-campo"><label>Nombre</label><input class="st-in" data-stproy="name" value="${esc(p.name)}"></div>
    <div class="st-campo"><label>Lienzo</label><div class="st-mod-grid">${Object.keys(ASPS).map((a) => `<button class="${p.canvas.aspect_ratio === a ? "on" : ""}" data-asp="${a}">${a}</button>`).join("")}</div></div>
    <div class="st-campo"><label>Color de fondo</label><input type="color" class="st-in" style="height:2.1rem;padding:.1rem" data-stproy="background_color" value="${p.canvas.background_color || "#000000"}"></div>
    <p class="st-nota">${p.canvas.width} × ${p.canvas.height} · ${p.canvas.fps} FPS · ${fmtDur(durProy())} · ${p.assets.length} medios · subtítulos: ${(cap.segments || []).length}</p>
    <h5>Atajos</h5><p class="st-nota"><b>Espacio</b> reproducir · <b>S</b> dividir · <b>Q/W</b> recortar · <b>Supr</b> borrar · <b>Shift+Supr</b> borrar y cerrar hueco · <b>Ctrl+D</b> duplicar · <b>Ctrl+Z/Y</b> deshacer/rehacer · <b>← →</b> cuadro · <b>M</b> marcador · <b>N</b> imán · <b>+ −</b> zoom</p>
    <h5>Plugins y API</h5><p class="st-nota">Asistentes externos pueden editar este proyecto con la API REST: <a href="/api/studio/plugin.json" target="_blank" style="color:var(--naranja)">manifiesto del plugin</a>. Webhook «Studio: video exportado» en Ajustes › Automatización.</p>`;
}
function setRuta(o, ruta, v) { const ks = ruta.split("."); let x = o; for (let i = 0; i < ks.length - 1; i++) { x[ks[i]] = x[ks[i]] ?? {}; x = x[ks[i]]; } x[ks[ks.length - 1]] = v; }
function cambioVelocidad(c, fn) {
  const tr = pistaDe(c.id); const finAntes = c.timeline_end;
  fn(); c.timeline_end = +(c.timeline_start + durVel(c)).toFixed(3); const d = c.timeline_end - finAntes;
  for (const x of tr.clips) if (x.id !== c.id && x.timeline_start >= finAntes - 1e-3) { x.timeline_start = +(x.timeline_start + d).toFixed(3); x.timeline_end = +(x.timeline_end + d).toFixed(3); }
}
function dibujarCurva() {
  const cv = $("#st-curva"); const c = ST.sel && clipDe(ST.sel); if (!cv || !c?.speed?.points) return; const x = cv.getContext("2d");
  x.clearRect(0, 0, cv.width, cv.height); x.strokeStyle = "rgba(255,255,255,.15)"; x.beginPath(); x.moveTo(0, cv.height / 2); x.lineTo(cv.width, cv.height / 2); x.stroke();
  const y = (v) => cv.height / 2 - Math.log2(v) / Math.log2(10) * cv.height / 2;
  x.strokeStyle = "#ff8a1f"; x.lineWidth = 2; x.beginPath(); c.speed.points.forEach((p, i) => { const px = p.t * cv.width; i ? x.lineTo(px, y(p.v)) : x.moveTo(px, y(p.v)); }); x.stroke();
  x.fillStyle = "#ffd52e"; c.speed.points.forEach((p) => { x.beginPath(); x.arc(p.t * cv.width, y(p.v), 4, 0, 7); x.fill(); });
}

// ====================================================================== EditPilot
function pintarPilot() {
  const el = $("#st-pilot"); if (!el) return;
  el.innerHTML = `<div class="st-pilot-head"><b>${ico("robot")} EditPilot ${ST.sistema?.ia ? `<span class="pro">IA</span>` : `<span class="muted small">(sin IA: frases básicas)</span>`}</b>
      <div class="st-fases"><button data-fase="1">1 · Empieza con tu idea</button><button data-fase="2">2 · Dale forma en el timeline</button><button data-fase="3">3 · Toques finales</button></div></div>
    <div class="st-chat" id="st-chat">${ST.chat.map(htmlMsg).join("") || `<div class="st-msg ia">Hola 👋 Dime qué quieres y edito el timeline por ti. Ejemplos:\n• «Recorta silencios, sincroniza los clips al ritmo de A1 y pon subtítulos traducidos al inglés»\n• «Pon un gancho que diga "esto cambió mi vida"»\n• «Mejora la iluminación y agrega transiciones de zoom»\nAntes de aplicar te muestro los cambios.</div>`}</div>
    <div class="st-pilot-in"><textarea class="st-in" id="st-pilot-txt" placeholder="Escribe una instrucción… (Enter envía)"></textarea>${"webkitSpeechRecognition" in window || "SpeechRecognition" in window ? `<button class="st-ib" data-st="pilot-voz" title="Dictar">${ico("mic")}</button>` : ""}<button class="st-btn cta" data-st="pilot-enviar">${ico("send")}</button></div>`;
  const ch = $("#st-chat"); ch.scrollTop = ch.scrollHeight;
}
function htmlMsg(m, i) {
  if (m.rol === "user") return `<div class="st-msg yo">${esc(m.texto)}</div>`;
  let h = `<div class="st-msg ia">${esc(m.texto)}${m.plan ? `\n\n${esc(m.plan)}` : ""}</div>`;
  if (m.cambios?.length) h += `<div class="st-card-prev"><b>${ico("sparkle")} Cambios propuestos</b><ul>${m.cambios.map((c) => `<li class="${c.ok ? "" : "mal"}">${esc(c.op.replace(/_/g, " "))}: ${esc(c.detalle || "")}</li>`).join("")}</ul>
    ${m.estado === "pendiente" ? `<div class="row" style="gap:.3rem"><button class="st-btn cta" data-pilot-aplicar="${i}">${ico("check")} Aplicar</button><button class="st-btn ${ST.vista && ST.propuestaIdx === i ? "on" : ""}" data-pilot-ver="${i}">${ico("eye")} Vista previa</button><button class="st-btn" data-pilot-descartar="${i}">Descartar</button></div>` : `<small class="muted">${m.estado === "aplicado" ? "✓ Aplicado (Ctrl+Z para deshacer)" : "Descartado"}</small>`}</div>`;
  return h;
}
async function enviarPilot(txt) {
  txt = (txt ?? $("#st-pilot-txt")?.value ?? "").trim(); if (!txt) return;
  await guardarYa();
  ST.chat.push({ rol: "user", texto: txt }); ST.chat.push({ rol: "assistant", texto: "Pensando…", cargando: true }); pintarPilot();
  try {
    const r = await api(`/api/studio/proyectos/${ST.pid}/editpilot`, { method: "POST", body: { mensaje: txt, historial: ST.chat.filter((m) => !m.cargando).map((m) => ({ rol: m.rol, texto: m.texto })), proyecto: ST.p } });
    ST.chat.pop(); ST.chat.push({ rol: "assistant", texto: r.respuesta, plan: r.plan, cambios: r.cambios, proyecto: r.proyecto, estado: r.cambios.length ? "pendiente" : "info" });
  } catch (e) { ST.chat.pop(); ST.chat.push({ rol: "assistant", texto: `⚠ ${e.message}` }); }
  pintarPilot();
}
function aplicarPropuesta(i) {
  const m = ST.chat[i]; if (!m?.proyecto) return; ST.vista = null; ST.propuestaIdx = null;
  cambio(() => { const q = m.proyecto; ST.p.tracks = q.tracks; ST.p.captions = q.captions; ST.p.canvas = q.canvas;
    const ids = new Set(ST.p.assets.map((a) => a.id)); for (const a of q.assets) if (!ids.has(a.id)) ST.p.assets.push(a); else Object.assign(ST.p.assets.find((x) => x.id === a.id), { metadata: a.metadata });
    (ST.p.ai_history = ST.p.ai_history || []).push({ role: "user", prompt: ST.chat[i - 1]?.texto, applied_patch: m.cambios }); });
  m.estado = "aplicado"; ajustarLienzo(); pintarPilot(); toast("Cambios aplicados"); guardarYa();
}

// ====================================================================== exportar y trabajos
function pintarJobs() {
  const el = $("#st-jobs"); if (!el) return;
  const act = ST.jobs.filter((j) => ["en cola", "renderizando"].includes(j.estado));
  el.innerHTML = act.length ? `<span class="spinner"></span> ${act.length} trabajo(s) · ${Math.round(act[0].progreso || 0)}%` : ST.jobs.length ? `<span class="muted">${ico("check")} Trabajos</span>` : "";
  const lista = $("#st-jobs-lista"); if (lista) lista.innerHTML = htmlJobs();
}
function htmlJobs() {
  return ST.jobs.slice(0, 25).map((j) => `<div class="st-job"><div class="row" style="justify-content:space-between;gap:.4rem"><b>${esc(j.nombre)}</b><span class="muted">${esc(j.estado)}</span></div>
    <div class="muted small">${esc((j.mensaje || "").slice(0, 200))}</div>${["en cola", "renderizando"].includes(j.estado) ? `<div class="barra"><i style="width:${j.progreso || 1}%"></i></div><button class="st-btn" style="margin-top:.3rem" data-job-cancelar="${j.id}">Cancelar</button>` : ""}
    ${j.estado === "listo" && j.archivo ? `<div class="row" style="gap:.3rem;margin-top:.3rem"><a class="st-btn" href="${j.archivo}" download>${ico("download")} Descargar</a>${j.peso ? `<span class="muted small">${fmtBytes(j.peso)}</span>` : ""}${j.copia ? `<span class="muted small" title="${esc(j.copia)}">copiado a tu carpeta</span>` : ""}</div>` : ""}
    ${j.textos ? `<div class="row" style="gap:.3rem;margin-top:.3rem">${Object.entries(j.textos).map(([k, u]) => `<a class="st-btn" href="${u}" download>.${k.toUpperCase()}</a>`).join("")}</div>` : ""}</div>`).join("") || `<p class="muted small">No hay trabajos todavía.</p>`;
}
function modalExportar() {
  const e = ST.p.export || {}; const enc = ST.sistema?.encoders || {}; const gpu = Object.entries(enc).filter(([k, v]) => v && /nvenc|qsv|amf|videotoolbox/.test(k)).map(([k]) => k);
  const m = modal(`<h3><span class="row" style="gap:.5rem">${ico("download")} Exportar video</span></h3>
    <div class="st-fila"><div class="st-campo"><label>Resolución</label><select class="st-in" id="ex-res">${[["480", "480p"], ["720", "720p"], ["1080", "1080p"], ["1440", "2K"], ["2160", "4K"], ["4320", "8K"]].map(([k, n]) => `<option value="${k}" ${String(e.resolucion || "1080") === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="st-campo"><label>FPS</label><select class="st-in" id="ex-fps">${[24, 25, 30, 50, 60].map((f) => `<option ${(e.fps || ST.p.canvas.fps) === f ? "selected" : ""}>${f}</option>`).join("")}</select></div></div>
    <div class="st-fila"><div class="st-campo"><label>Formato</label><select class="st-in" id="ex-fmt">${[["mp4", "MP4"], ["mov", "MOV"], ["webm", "WebM"], ["gif", "GIF"], ["mp3", "Solo audio MP3"], ["wav", "Solo audio WAV"], ["aac", "Solo audio AAC"], ["flac", "Solo audio FLAC"]].map(([k, n]) => `<option value="${k}" ${e.formato === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="st-campo"><label>Códec</label><select class="st-in" id="ex-codec">${[["h264", "H.264"], ["h265", `H.265 / HEVC${enc.libx265 === false ? " (no disponible)" : ""}`], ["av1", "AV1"], ["prores", "ProRes 422 HQ"], ["vp9", "VP9"]].map(([k, n]) => `<option value="${k}" ${e.codec === k ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
    <div class="st-fila"><div class="st-campo"><label>Calidad</label><select class="st-in" id="ex-cal">${[["baja", "Ligera"], ["media", "Media"], ["alta", "Alta"], ["maxima", "Máxima"]].map(([k, n]) => `<option value="${k}" ${(e.calidad || "alta") === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="st-campo"><label>Bitrate</label><select class="st-in" id="ex-brn"><option value="">Según la calidad</option>${[["bajo", "Bajo"], ["recomendado", "Recomendado"], ["alto", "Alto"], ["custom", "Personalizado"]].map(([k, n]) => `<option value="${k}" ${(["bajo", "recomendado", "alto"].includes(e.bitrate) ? e.bitrate : e.bitrate ? "custom" : "") === k ? "selected" : ""}>${n}</option>`).join("")}</select><input class="st-in" id="ex-br" placeholder="Personalizado, ej. 12M" value="${esc(["bajo", "recomendado", "alto"].includes(e.bitrate) ? "" : e.bitrate || "")}"></div></div>
    <div class="st-fila"><div class="st-campo"><label>Espacio de color</label><select class="st-in" id="ex-hdr"><option value="">SDR (Rec.709)</option><option value="hlg" ${e.hdr === "hlg" ? "selected" : ""}>HDR · HLG (10 bits)</option><option value="pq" ${e.hdr === "pq" ? "selected" : ""}>HDR · PQ / HDR10 (10 bits)</option></select></div>
      <div class="st-campo"><label>Portada (Cover)</label><div class="row" style="gap:.3rem"><button class="st-btn" id="ex-cover-frame">${ico("image")} Del cabezal</button><button class="st-btn" id="ex-cover-design">${ico("palette")} Diseñar</button></div><small class="muted">${ST.p.cover ? "✓ Portada lista (va dentro del MP4)" : "Sin portada"}</small></div></div>
    <div class="st-campo"><label>Compresión inteligente: peso objetivo (MB, opcional)</label><input class="st-in" id="ex-mb" placeholder="ej. 50" value="${esc(e.peso_mb || "")}"></div>
    <label class="st-check"><input type="checkbox" id="ex-gpu" ${gpu.length ? "" : "disabled"} ${e.hw === "gpu" ? "checked" : ""}> Acelerar con la GPU ${gpu.length ? `(${gpu.join(", ")})` : "(no se detectó NVENC / QSV / AMF)"}</label>
    <label class="st-check"><input type="checkbox" id="ex-norm" ${e.normalizar === false ? "" : "checked"}> Volumen normalizado a −14 LUFS (redes sociales)</label>
    <p class="st-nota">${ST.p.canvas.aspect_ratio} · ${fmtDur(durProy())} · se guarda también en tu carpeta de salida › «Clipora Studio». Los renders van en cola de fondo: puedes seguir editando.</p>
    <h5>Cola de render</h5><div class="st-jobs-lista" id="st-jobs-lista">${htmlJobs()}</div>
    <div class="modal-pie"><button class="btn" data-cerrar>Cerrar</button><button class="btn primario" id="ex-ok">${ico("download")} Exportar</button></div>`, { ancho: true });
  $("#ex-cover-frame", m.el).onclick = async () => { const c = ST.p.tracks.filter((x) => x.type === "video").sort((a, b) => a.order - b.order).flatMap((x) => x.clips).find((x) => ST.t >= x.timeline_start && ST.t < x.timeline_end && asset(x.asset_id)?.type === "video");
    if (!c) return toast("Pon el cabezal sobre un clip de video", "err"); const na = await api(`/api/studio/proyectos/${ST.pid}/congelar`, { method: "POST", body: { asset_id: c.asset_id, t: srcT(c, ST.t)[0] } });
    na.oculto = true; ST.p.assets.push(na); ST.p.cover = na.id; ST.sucio = true; await guardarYa(); toast("Portada lista ✓ (edítala con «Diseñar»)"); m.cerrar(); modalExportar(); };
  $("#ex-cover-design", m.el).onclick = () => { m.cerrar(); window.STX?.disenarPortada?.(); };
  $("#ex-ok", m.el).onclick = async () => {
    const brn = $("#ex-brn").value;
    const o = { resolucion: $("#ex-res").value, fps: +$("#ex-fps").value, formato: $("#ex-fmt").value, codec: $("#ex-codec").value, calidad: $("#ex-cal").value, bitrate: brn && brn !== "custom" ? brn : ($("#ex-br").value.trim() || null), peso_mb: +$("#ex-mb").value || null, hw: $("#ex-gpu").checked ? "gpu" : "auto", normalizar: $("#ex-norm").checked, hdr: $("#ex-hdr").value || null };
    if (o.resolucion === "4320" && !(await confirmar("Exportar en 8K", "El 8K tarda mucho y usa bastante disco. ¿Seguir?", "Exportar"))) return;
    try { await window.STX?.antesDeExportar?.(); } catch (er) { console.warn(er); }
    await guardarYa(); ST.p.export = o;
    try { const j = await api(`/api/studio/proyectos/${ST.pid}/exportar`, { method: "POST", body: o }); ST.jobs.unshift(j); pintarJobs(); toast("Exportando en segundo plano…"); } catch (er) { toast(er.message, "err"); }
  };
}

// ====================================================================== eventos
async function subirArchivos(files, kind = "") {
  if (!files.length || !ST.pid) return;
  const fd = new FormData(); [...files].forEach((f) => fd.append("archivos", f)); fd.append("kind", kind);
  toast(`Subiendo ${files.length} archivo(s)…`);
  try { const r = await api(`/api/studio/proyectos/${ST.pid}/assets`, { method: "POST", body: fd }); ST.p.assets.push(...r.filter((a) => !asset(a.id))); pintarPanelIzq(); toast("Subido: se está preparando (proxy, miniaturas, onda)"); } catch (e) { toast(e.message, "err"); }
}
async function opServidor(op, args = {}) {
  await guardarYa(); toast("Trabajando…");
  try { const r = await api(`/api/studio/proyectos/${ST.pid}/operacion`, { method: "POST", body: { op, args, proyecto: ST.p } });
    cambio(() => { ST.p.tracks = r.proyecto.tracks; ST.p.captions = r.proyecto.captions; ST.p.canvas = r.proyecto.canvas; const ids = new Set(ST.p.assets.map((a) => a.id)); for (const a of r.proyecto.assets) if (!ids.has(a.id)) ST.p.assets.push(a); });
    toast(r.detalle); ajustarLienzo(); guardarYa();
  } catch (e) { toast(e.message, "err"); }
}
async function correrUtil(tipo, extra = {}) {
  const aid = $("#st-u-asset")?.value || extra.asset_id; if (!aid) return toast("Elige un medio", "err");
  const body = { asset_id: aid, ...extra };
  if (tipo === "trim") Object.assign(body, { inicio: +$("#st-u-ini").value || 0, fin: +$("#st-u-fin").value || asset(aid)?.metadata?.duration || 0, exacto: $("#st-u-exacto").checked });
  if (tipo === "convertir") Object.assign(body, { formato: $("#st-u-fmt").value, alto: $("#st-u-alto").value || null });
  if (tipo === "comprimir") Object.assign(body, { formato: "mp4", calidad: $("#st-u-cal").value, peso_mb: +$("#st-u-mb").value || null });
  try { const j = await api(`/api/studio/proyectos/${ST.pid}/herramientas/${tipo}`, { method: "POST", body }); ST.jobs.unshift(j); pintarJobs(); toast("En la cola de trabajos (arriba a la derecha)"); } catch (e) { toast(e.message, "err"); }
}
let grabador = null;
async function grabarVoz(btn) {
  if (grabador) { grabador.stop(); return; }
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true }); const trozos = [];
    grabador = new MediaRecorder(st); grabador.ondataavailable = (e) => trozos.push(e.data);
    grabador.onstop = async () => { st.getTracks().forEach((x) => x.stop()); grabador = null; btn.innerHTML = `${ico("mic")} Grabar`;
      const nombre = await pedirTexto("Nombre de la voz", "Mi voz", "Crear"); if (!nombre) return;
      const fd = new FormData(); fd.append("nombre", nombre); fd.append("muestra", new Blob(trozos, { type: "audio/webm" }), "muestra.webm");
      try { const r = await api("/api/studio/voces/clonar", { method: "POST", body: fd }); toast(r.motor === "elevenlabs" ? "Voz clonada ✓" : "Muestra guardada. Agrega tu clave de ElevenLabs para clonarla."); cargarVoces(); } catch (e) { toast(e.message, "err"); } };
    grabador.start(); btn.innerHTML = `<span class="rec"></span> Detener`; toast("Grabando… habla 30-60 s y toca Detener");
  } catch { toast("No se pudo usar el micrófono", "err"); }
}

document.addEventListener("click", async (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !root.contains(ev.target)) return;
  const t = ev.target;
  const ws = t.closest("[data-ws]"); if (ws) { const w = ws.dataset.ws; location.hash = `#/studio/${ST.pid && ST.p ? ST.pid : "_"}${w === "video" ? "" : "/" + w}`; return; }
  const irws = t.closest("[data-ir-ws]"); if (irws) { location.hash = `#/studio/${ST.pid || "_"}/${irws.dataset.irWs}`; return; }
  const tab = t.closest("[data-sttab]"); if (tab) { ST.tab = tab.dataset.sttab; $$("[data-sttab]").forEach((b) => b.classList.toggle("on", b === tab)); pintarPanelIzq(); return; }
  const itab = t.closest("[data-itab]"); if (itab) { ST.inspTab = itab.dataset.itab; pintarInsp(); if (ST.inspTab === "vel") dibujarCurva(); return; }
  if (!ST.p) return;
  const c = ST.sel && clipDe(ST.sel);
  const pa = t.closest("[data-pista]");
  if (pa) { const tr = ST.p.tracks.find((x) => x.id === pa.closest("[data-head]").dataset.head); const k = pa.dataset.pista;
    if (k === "quitar") cambio(() => { ST.p.tracks = ST.p.tracks.filter((x) => x.id !== tr.id); }); else cambio(() => { tr[k] = !tr[k]; }); sincronizarMedios(ST.t, true); return; }
  const aa = t.closest("[data-asset-acc]");
  if (aa) { ev.stopPropagation(); const a = asset(aa.closest("[data-asset]").dataset.asset); const k = aa.dataset.assetAcc;
    if (k === "add") agregarAlTimeline(a);
    if (k === "ren") { const n = await pedirTexto("Nombre del medio", a.name); if (n) { a.name = n; tocado(); pintarPanelIzq(); } }
    if (k === "del" && await confirmar("Borrar medio", "Se quita del proyecto y de los clips del timeline que lo usan.")) { const m = [...ST.medias.entries()].filter(([id]) => clipDe(id)?.asset_id === a.id); m.forEach(([id, el]) => { el.pause(); el.removeAttribute("src"); el.load(); el.remove(); ST.medias.delete(id); });
      await api(`/api/studio/proyectos/${ST.pid}/assets/${a.id}`, { method: "DELETE" }); ST.p.assets = ST.p.assets.filter((x) => x.id !== a.id); ST.p.tracks.forEach((tr) => { tr.clips = tr.clips.filter((x) => x.asset_id !== a.id); }); if (ST.sel && !clipDe(ST.sel)) ST.sel = null; pintarPanelIzq(); pintarTL(); pintarInsp(); dibujar(); toast("Medio borrado"); }
    return; }
  const tx = t.closest("[data-texto]"); if (tx) { agregarTexto(TEXTO_PRESETS[+tx.dataset.texto]); return; }
  const sfx = t.closest("[data-sfx]"); if (sfx) { const a = await api(`/api/studio/proyectos/${ST.pid}/sfx`, { method: "POST", body: { nombre: sfx.dataset.sfx } }); ST.p.assets.push(a); cambio(() => { let tr = ST.p.tracks.find((x) => x.type === "audio" && x.name === "SFX") || nuevaPista("audio", "SFX"); const cc = nuevoClipJ(a, ST.t, a.metadata.duration); tr.clips.push(cc); acomodar(tr, cc); }); pintarPanelIzq(); return; }
  const fl = t.closest("[data-filtro-st]"); if (fl) { if (!c || c.text || c.effect) return toast("Selecciona un clip de video", "err"); cambio(() => { c.color_grading = { ...(c.color_grading || {}), filter: fl.dataset.filtroSt === "normal" ? "" : fl.dataset.filtroSt }; }); if (ST.tab === "efectos") pintarPanelIzq(); return; }
  const ef = t.closest("[data-efecto]"); if (ef) { cambio(() => { const tr = ST.p.tracks.find((x) => x.type === "effect" && !x.locked) || nuevaPista("effect"); const cc = nuevoClipJ(null, ST.t, ef.dataset.efecto === "flash" ? 0.4 : 2); delete cc.asset_id; cc.effect = { name: ef.dataset.efecto, intensity: 0.6 }; tr.clips.push(cc); acomodar(tr, cc); ST.sel = cc.id; }); return; }
  const efs = t.closest("[data-efecto-set]"); if (efs && c) { cambio(() => { c.effect.name = efs.dataset.efectoSet; }); return; }
  const tra = t.closest("[data-trans]"); if (tra) { const d = +$("#st-tr-dur").value; if (!c || c.text || c.effect) return toast("Selecciona un clip (o usa «Aplicar a todos»)", "err"); cambio(() => { c.transition_in = { type: tra.dataset.trans, duration: d }; }); return; }
  const lut = t.closest("[data-lut]"); if (lut) { if (!c || c.text || c.effect) return toast("Selecciona un clip de video", "err"); cambio(() => { c.color_grading = { ...(c.color_grading || {}), lut: lut.dataset.lut, lut_path: null }; }); toast("LUT aplicado (se ve en el render)"); return; }
  const se = t.closest("[data-sub-estilo]"); if (se) { cambio(() => { ST.p.captions = { ...(ST.p.captions || {}), template_id: se.dataset.subEstilo }; }); pintarPanelIzq(); return; }
  const sgi = t.closest("[data-seg-ir]"); if (sgi) { irA(ST.p.captions.segments[+sgi.dataset.segIr].start + 0.01); return; }
  const sgd = t.closest("[data-seg-del]"); if (sgd) { cambio(() => { ST.p.captions.segments.splice(+sgd.dataset.segDel, 1); }); pintarPanelIzq(); return; }
  const fp = t.closest("[data-flip]"); if (fp && c) { cambio(() => { c.transform[fp.dataset.flip] = !c.transform[fp.dataset.flip]; }); return; }
  const fi = t.closest("[data-fit]"); if (fi && c) { cambio(() => { c.fit = fi.dataset.fit; }); return; }
  const ca = t.closest("[data-crop-asp]"); if (ca && c) { const a = asset(c.asset_id); const r = +ca.dataset.cropAsp; cambio(() => { if (!r) { c.crop = { x: 0, y: 0, w: 1, h: 1 }; return; } const ar = (a.metadata.width || 16) / (a.metadata.height || 9); if (ar > r) { const w = r / ar; c.crop = { x: (1 - w) / 2, y: 0, w, h: 1 }; } else { const h = ar / r; c.crop = { x: 0, y: (1 - h) / 2, w: 1, h }; } }); return; }
  const kf = t.closest("[data-kf]"); if (kf && c) { const prop = kf.dataset.kf; const lt = +(ST.t - c.timeline_start).toFixed(2); cambio(() => { c.keyframes = c.keyframes || {}; const arr = c.keyframes[prop] = c.keyframes[prop] || []; const i = arr.findIndex((k) => Math.abs(k.t - lt) < 0.04);
      if (i >= 0) arr.splice(i, 1); else { arr.push({ t: lt, v: kfVal(c, prop, ST.t, c.transform[prop] ?? (prop === "scale" || prop === "opacity" ? 1 : 0)) }); arr.sort((a, b) => a.t - b.t); } if (!arr.length) delete c.keyframes[prop]; }); return; }
  const kd = t.closest("[data-kf-del]"); if (kd && c) { const [p, i] = kd.dataset.kfDel.split(":"); cambio(() => { c.keyframes[p].splice(+i, 1); if (!c.keyframes[p].length) delete c.keyframes[p]; }); return; }
  const cb = t.closest("[data-combo]"); if (cb && c) { const d = c.timeline_end - c.timeline_start; cambio(() => { c.keyframes = {
      "Zoom lento": { scale: [{ t: 0, v: 1 }, { t: d, v: 1.15 }] }, "Ken Burns": { scale: [{ t: 0, v: 1.1 }, { t: d, v: 1.25 }], x: [{ t: 0, v: -60 }, { t: d, v: 60 }] },
      "Sacudida": { x: [0, 0.05, 0.1, 0.15, 0.2, 0.25].map((tt, i) => ({ t: tt, v: i % 2 ? 18 : -18 })).concat([{ t: 0.3, v: 0 }]) }, "Rebote": { scale: [{ t: 0, v: 0.6 }, { t: 0.18, v: 1.12 }, { t: 0.32, v: 0.96 }, { t: 0.45, v: 1 }] }, "": {} }[cb.dataset.combo]; }); return; }
  const vl = t.closest("[data-stvel]"); if (vl && c) { cambio(() => cambioVelocidad(c, () => { c.speed = { mode: "constant", value: +vl.dataset.stvel, points: [] }; })); return; }
  const cu = t.closest("[data-curva]"); if (cu && c) { const n = cu.dataset.curva; cambio(() => cambioVelocidad(c, () => { c.speed = n ? { mode: "curve", value: 1, preset: n, points: CURVAS[n].map(([tt, v]) => ({ t: tt, v })) } : { mode: "constant", value: 1, points: [] }; })); dibujarCurva(); return; }
  const ta = t.closest("[data-txt-anim]"); if (ta && c) { cambio(() => { c.text.animation = ta.dataset.txtAnim; }); return; }
  const tb = t.closest("[data-txt-b]"); if (tb && c) { const k = tb.dataset.txtB; cambio(() => { c.text[k] = k === "bold" ? c.text.bold === false : !c.text[k]; }); return; }
  const tp = t.closest("[data-txt-preset]"); if (tp && c) { const pr = TEXTO_PRESETS[+tp.dataset.txtPreset]; cambio(() => { Object.assign(c.text, { font: pr.font || "Arial Black", size: pr.size, color: pr.color, stroke: pr.stroke ?? 0, stroke_color: pr.stroke_color || "#000000", background: pr.background || null, uppercase: !!pr.uppercase, animation: pr.animation }); }); return; }
  const as = t.closest("[data-asp]"); if (as) { cambio(() => { const [w, h] = ASPS[as.dataset.asp]; Object.assign(ST.p.canvas, { width: w, height: h, aspect_ratio: as.dataset.asp }); }); ajustarLienzo(); dibujar(); $("#st-asp").value = as.dataset.asp; return; }
  const op = t.closest("[data-op]"); if (op) { const args = op.dataset.op === "gancho" ? { texto: $("#st-gancho")?.value || "¡Mira esto! 👀" } : {}; opServidor(op.dataset.op, args); return; }
  const ut = t.closest("[data-util]"); if (ut) { correrUtil(ut.dataset.util); return; }
  const fa = t.closest("[data-fase]"); if (fa) { const f = fa.dataset.fase; const txt = $("#st-pilot-txt");
    txt.value = f === "1" ? "Quiero crear un video de [tema] para TikTok, tono [divertido], de 30 s. Arma el plan y el guion." : f === "2" ? "Recorta los silencios, sincroniza los cortes al ritmo de la música y agrega subtítulos dinámicos" : "Mejora la iluminación, pon un gancho en los primeros 3 segundos, transiciones suaves y un whoosh al inicio"; txt.focus(); return; }
  const pap = t.closest("[data-pilot-aplicar]"); if (pap) { aplicarPropuesta(+pap.dataset.pilotAplicar); return; }
  const pv = t.closest("[data-pilot-ver]"); if (pv) { const i = +pv.dataset.pilotVer; if (ST.vista && ST.propuestaIdx === i) { ST.vista = null; ST.propuestaIdx = null; } else { ST.vista = ST.chat[i].proyecto; ST.propuestaIdx = i; } pintarTL(); dibujar(); pintarPilot(); return; }
  const pd = t.closest("[data-pilot-descartar]"); if (pd) { ST.chat[+pd.dataset.pilotDescartar].estado = "descartado"; ST.vista = null; pintarTL(); dibujar(); pintarPilot(); return; }
  const jc = t.closest("[data-job-cancelar]"); if (jc) { await api(`/api/studio/render/${jc.dataset.jobCancelar}/cancelar`, { method: "POST" }); return; }
  const ia = t.closest("[data-asset-kind]"); if (ia) return;
  const b = t.closest("[data-st]"); if (!b) return;
  const a = b.dataset.st;
  try {
    switch (a) {
      case "deshacer": deshacer(); break;
      case "rehacer": rehacer(); break;
      case "play": ST.playing ? pausar() : play(); break;
      case "inicio": pausar(); irA(0); break;
      case "frame-atras": pausar(); irA(ST.t - 1 / fps()); break;
      case "frame-adelante": pausar(); irA(ST.t + 1 / fps()); break;
      case "antes": ST.antes = !ST.antes; b.classList.toggle("on", ST.antes); dibujar(); break;
      case "pantalla": $("#st-lienzo-wrap").requestFullscreen?.(); break;
      case "pilot": ST.pilot = !ST.pilot; $("#st-pilot").hidden = !ST.pilot; b.classList.toggle("on", ST.pilot); pintarPilot(); setTimeout(() => { ajustarLienzo(); dibujar(); }, 30); break;
      case "pilot-enviar": { const v = $("#st-pilot-txt").value; $("#st-pilot-txt").value = ""; enviarPilot(v); break; }
      case "pilot-voz": { const R = window.SpeechRecognition || window.webkitSpeechRecognition; const r = new R(); r.lang = "es-ES"; r.onresult = (e) => { $("#st-pilot-txt").value = e.results[0][0].transcript; enviarPilot(); }; r.start(); toast("Te escucho…"); break; }
      case "exportar": modalExportar(); break;
      case "ver-jobs": modal(`<h3>Trabajos</h3><div class="st-jobs-lista" id="st-jobs-lista">${htmlJobs()}</div><div class="modal-pie"><button class="btn" data-cerrar>Cerrar</button></div>`, { ancho: true }); break;
      case "importar-url": { const url = $("#st-url").value.trim(); if (!url) return; const j = await api(`/api/studio/proyectos/${ST.pid}/assets/url`, { method: "POST", body: { url } }); ST.jobs.unshift(j); pintarJobs(); $("#st-url").value = ""; toast("Descargando el video…"); break; }
      case "de-clipora": modalClipora(); break;
      case "stock": modalStock(); break;
      case "tts": { const txt = $("#st-tts-txt").value.trim(); if (!txt) return toast("Escribe el texto", "err"); b.disabled = true; b.innerHTML = `<span class="spinner"></span> Generando…`;
        try { const na = await api(`/api/studio/proyectos/${ST.pid}/tts`, { method: "POST", body: { texto: txt, voz: $("#st-tts-voz").value, velocidad: +$("#st-tts-vel").value, tono: +$("#st-tts-tono").value, emocion: $("#st-tts-emo").value } });
          ST.p.assets.push(na); const dur = Math.max(1, txt.split(/\s+/).length / 2.6); cambio(() => { const tr = ST.p.tracks.find((x) => x.type === "audio" && x.name === "Voz") || nuevaPista("audio", "Voz"); const cc = nuevoClipJ(na, ST.t, dur); tr.clips.push(cc); acomodar(tr, cc); }); toast("Voz agregada al timeline"); pintarPanelIzq();
          setTimeout(async () => { const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets); const a2 = asset(na.id); for (const tr of ST.p.tracks) for (const cc of tr.clips) if (cc.asset_id === na.id && a2?.metadata?.duration) { cc.source_out = a2.metadata.duration; cc.timeline_end = cc.timeline_start + a2.metadata.duration; } pintarTL(); }, 2500);
        } catch (e) { toast(e.message, "err"); } finally { b.disabled = false; b.innerHTML = `${ico("mic")} Generar voz`; } break; }
      case "instalar-voces": b.disabled = true; b.innerHTML = `<span class="spinner"></span> Instalando…`; try { const r = await api("/api/studio/voces/instalar", { method: "POST" }); toast(r.mensaje); ST.sistema = await api("/api/studio/sistema"); cargarVoces(); } catch (e) { toast(e.message, "err"); b.disabled = false; } break;
      case "grabar-voz": grabarVoz(b); break;
      case "auto-subs": { const j = await api(`/api/studio/proyectos/${ST.pid}/subtitulos`, { method: "POST", body: { idioma: $("#st-sub-idioma")?.value || "es", traducir: $("#st-sub-trad")?.value || null, bilingue: !!$("#st-sub-bil")?.checked, letras: !!$("#st-sub-letras")?.checked } }).catch((e) => { toast(e.message, "err"); return null; }); if (j) { await guardarYa(); ST.jobs.unshift(j); pintarJobs(); toast("Transcribiendo… los subtítulos aparecen solos al terminar"); } break; }
      case "traducir-subs": { const idioma = $("#st-sub-trad").value || "en"; toast("Traduciendo…"); const r = await api(`/api/studio/proyectos/${ST.pid}/subtitulos/traducir`, { method: "POST", body: { idioma } }); cambio(() => { ST.p.captions.segments = r.segments; ST.p.captions.language = r.language; }); pintarPanelIzq(); toast("Subtítulos traducidos"); break; }
      case "seg-nuevo": { const txt = await pedirTexto("Texto de la frase", ""); if (!txt) return; cambio(() => { const segs = (ST.p.captions = ST.p.captions || { segments: [] }).segments = ST.p.captions.segments || []; segs.push({ id: uidJ("seg_"), start: +ST.t.toFixed(2), end: +(ST.t + 2).toFixed(2), text: txt, words: [] }); segs.sort((x, y) => x.start - y.start); }); pintarPanelIzq(); break; }
      case "trans-todos": { const d = +($("#st-tr-dur")?.value || 0.4); const tipo = prompt("Tipo de transición (fundido, negro, blanco, zoom, deslizar_izq, deslizar_der)", "fundido"); if (!tipo || !TRANS_NOM[tipo]) return; opServidor("transiciones", { tipo, duracion: d }); break; }
      case "centrar": if (c) cambio(() => { c.transform.x = 0; c.transform.y = 0; if (c.keyframes) { delete c.keyframes.x; delete c.keyframes.y; } }); break;
      case "color-reset": if (c) cambio(() => { c.color_grading = { exposure: 0, contrast: 0, saturation: 0, temperature: 0, filter: "", lut: null }; }); break;
      case "ia-quitar-fondo": { const a2 = c && asset(c.asset_id); if (!a2) return toast("Selecciona el clip (video o imagen)", "err");
        if (a2.type === "image") { toast("Quitando el fondo…"); const blob = await (await fetch(a2.source_url)).blob(); const fd = new FormData(); fd.append("archivo", blob, "img.png"); const r = await fetch("/api/studio/imagen/quitar-fondo", { method: "POST", body: fd }); if (!r.ok) return toast((await r.json()).detail, "err");
          const fd2 = new FormData(); fd2.append("archivos", await r.blob(), `${a2.name.replace(/\.\w+$/, "")}-sin-fondo.png`); fd2.append("kind", "ai_generated"); const [na] = await api(`/api/studio/proyectos/${ST.pid}/assets`, { method: "POST", body: fd2 }); ST.p.assets.push(na); cambio(() => { c.asset_id = na.id; }); toast("Fondo quitado ✓"); break; }
        if (!ST.sistema?.rembg) { if (await confirmar("Quitar fondo con IA", "Hace falta instalar el motor de IA (rembg, ~200 MB, una sola vez). Mientras tanto puedes usar Chroma Key si el fondo es de un color.", "Instalar")) { toast("Instalando el motor… (unos minutos)"); try { const r = await api("/api/studio/imagen/instalar-rembg", { method: "POST" }); toast(r.mensaje); ST.sistema = await api("/api/studio/sistema"); } catch (e) { toast(e.message, "err"); } } break; }
        correrUtil("quitar-fondo-video", { asset_id: a2.id }); break; }
      case "ia-mejorar": { const a2 = c && asset(c.asset_id); if (!a2 || a2.type !== "video") return toast("Selecciona un clip de video", "err");
        const alto = prompt("Resolución de salida: 1080, 1440, 2160 (4K) o 4320 (8K)", "2160"); if (!alto) return; correrUtil("mejorar", { asset_id: a2.id, alto: +alto, estabilizar: confirm("¿Estabilizar también?"), nitidez: true, denoise: true }); break; }
      default: accionTL(a);
    }
  } catch (e) { toast(e.message, "err"); }
});
async function modalClipora() {
  const ps = await api("/api/studio/clipora");
  const m = modal(`<h3><span class="row" style="gap:.5rem">${ico("scissors")} Traer de Clipora</span></h3><div class="st-lista" style="max-height:60vh;overflow:auto">${ps.map((p) => `<div><b class="small">${esc(p.nombre)}</b>${p.fuente ? `<div class="st-item" data-cl-p="${p.id}">${ico("video")}<span class="grow">Video original completo</span></div>` : ""}${p.clips.map((c) => `<div class="st-item" data-cl-p="${p.id}" data-cl-c="${c.id}">${ico("film")}<span class="grow">${esc(c.titulo)}</span><small class="muted">${fmtDur(c.duracion)}</small></div>`).join("")}</div>`).join("") || "<p class='muted'>No hay proyectos.</p>"}</div><div class="modal-pie"><button class="btn" data-cerrar>Cerrar</button></div>`, { ancho: true });
  m.el.onclick = async (e) => { const it = e.target.closest("[data-cl-p]"); if (!it) return; try { const a = await api(`/api/studio/proyectos/${ST.pid}/assets/clipora`, { method: "POST", body: { proyecto: it.dataset.clP, clip: it.dataset.clC || null } }); ST.p.assets.push(a); toast("Agregado a tus medios"); pintarPanelIzq(); m.cerrar(); } catch (er) { toast(er.message, "err"); } };
}
async function modalStock() {
  const m = modal(`<h3><span class="row" style="gap:.5rem">${ico("search")} Biblioteca de stock (Pexels)</span></h3><div class="row" style="gap:.4rem"><input class="st-in" id="stk-q" placeholder="ciudad de noche, café, playa…"><button class="btn primario" id="stk-b">Buscar</button></div><div class="st-grid" id="stk-r" style="margin-top:.7rem;grid-template-columns:repeat(4,1fr)"></div><div class="modal-pie"><button class="btn" data-cerrar>Cerrar</button></div>`, { ancho: true });
  let res = [];
  const buscar = async () => { const q = $("#stk-q").value.trim(); if (!q) return; $("#stk-r").innerHTML = `<span class="spinner"></span>`;
    try { res = await api(`/api/broll/buscar?q=${encodeURIComponent(q)}&vertical=${ST.p.canvas.height > ST.p.canvas.width}`); $("#stk-r").innerHTML = res.map((v, i) => `<div class="st-asset" style="background-image:url('${v.imagen}');cursor:pointer" data-stk="${i}"><span class="dur">${v.duracion}s</span><span class="nom">${esc(v.autor)}</span></div>`).join(""); }
    catch (e) { $("#stk-r").innerHTML = `<p class="st-nota">${esc(e.message)}</p>`; } };
  $("#stk-b").onclick = buscar; $("#stk-q").onkeydown = (e) => { if (e.key === "Enter") buscar(); };
  $("#stk-r").onclick = async (e) => { const it = e.target.closest("[data-stk]"); if (!it) return; it.style.opacity = ".4"; try { const a = await api(`/api/studio/proyectos/${ST.pid}/stock`, { method: "POST", body: res[+it.dataset.stk] }); ST.p.assets.push(a); toast("Agregado a tus medios"); pintarPanelIzq(); } catch (er) { toast(er.message, "err"); } it.style.opacity = "1"; };
}
document.addEventListener("input", (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !root.contains(ev.target) || !ST.p) return;
  const t = ev.target; const c = ST.sel && clipDe(ST.sel);
  if (t.id === "st-nombre") { ST.p.name = t.value; ST.sucio = true; programarGuardado(); return; }
  if (t.id === "st-zoom") { ST.zoom = +t.value; pintarTL(); return; }
  if (t.dataset.stproy) { cambioSuave(() => { if (t.dataset.stproy === "name") { ST.p.name = t.value; $("#st-nombre").value = t.value; } else ST.p.canvas[t.dataset.stproy] = t.value; }); dibujar(); return; }
  if (t.dataset.cap) { cambioSuave(() => { ST.p.captions = ST.p.captions || {}; ST.p.captions[t.dataset.cap] = t.type === "checkbox" ? t.checked : +t.value; }); const o = t.parentElement.querySelector("output"); if (o) o.textContent = t.dataset.cap === "y" ? `${Math.round(t.value * 100)}%` : t.value; dibujar(); return; }
  if (t.dataset.segTxt !== undefined) { const s = ST.p.captions.segments[+t.dataset.segTxt]; cambioSuave(() => { s.text = t.value; const pal = t.value.split(/\s+/).filter(Boolean); if (s.words?.length) { const d = (s.end - s.start) / Math.max(1, pal.length); s.words = pal.map((w, i) => ({ word: w, start: +(s.start + i * d).toFixed(3), end: +(s.start + (i + 1) * d).toFixed(3) })); } }); dibujar(); return; }
  if (!c) return;
  if (t.dataset.k) {
    const ruta = t.dataset.k; let v = t.type === "range" || t.type === "number" ? +t.value : t.value;
    if (ruta === "speed.value") { cambioSuave(() => cambioVelocidad(c, () => { c.speed = { mode: "constant", value: v, points: [] }; })); pintarTL(); }
    else if (ruta.startsWith("transform.") && ["x", "y", "scale", "rotation", "opacity"].includes(ruta.split(".")[1]) && !c.text) cambioSuave(() => setProp(c, ruta.split(".")[1], v));
    else cambioSuave(() => setRuta(c, ruta, v));
    const o = document.querySelector(`[data-o="${ruta}"]`); if (o) o.textContent = ruta.includes("scale") || ruta.includes("opacity") || ruta.includes("volume") ? `${Math.round(v * 100)}%` : ruta.includes("crop") ? `${Math.round(v * 100)}%` : v;
    if (ruta.startsWith("text.content")) { const et = document.querySelector(`[data-stc="${c.id}"] .et`); if (et) et.innerHTML = `${ico("text")} ${esc(v)}`; }
    if (ruta === "volume") dibujarOnda(c, asset(c.asset_id));
    sincronizarMedios(ST.t); dibujar();
  }
});
document.addEventListener("change", (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !root.contains(ev.target)) return;
  const t = ev.target; const c = ST.sel && clipDe(ST.sel);
  if (t.matches("[data-subir]")) { subirArchivos(t.files, t.dataset.subir); t.value = ""; return; }
  if (t.id === "st-muestra" && t.files[0]) { (async () => { const nombre = await pedirTexto("Nombre de la voz", t.files[0].name.replace(/\.\w+$/, ""), "Crear"); if (!nombre) return; const fd = new FormData(); fd.append("nombre", nombre); fd.append("muestra", t.files[0]); try { const r = await api("/api/studio/voces/clonar", { method: "POST", body: fd }); toast(r.motor === "elevenlabs" ? "Voz clonada ✓" : "Muestra guardada. Agrega tu clave de ElevenLabs para clonarla."); cargarVoces(); } catch (e) { toast(e.message, "err"); } })(); return; }
  if (t.id === "st-asp") { cambio(() => { const [w, h] = ASPS[t.value]; Object.assign(ST.p.canvas, { width: w, height: h, aspect_ratio: t.value }); }); ajustarLienzo(); dibujar(); return; }
  if (t.id === "st-fps") { cambio(() => { ST.p.canvas.fps = +t.value; }); return; }
  if (t.id === "st-safe-sel") { ST.safe = t.value; pintarSafe(); return; }
  if (t.matches("[data-asset-kind]")) { const a = asset(c?.asset_id); if (a) { a.kind = t.checked ? "music" : ""; ST.sucio = true; programarGuardado(); pintarTL(); } return; }
  if (t.matches("[data-lut-sel]") && c) { cambio(() => { c.color_grading = { ...(c.color_grading || {}), lut: t.value || null }; }); return; }
  if (t.dataset.kc && c) { cambio(() => { if (t.dataset.kc === "text.bg_on") c.text.background = t.checked ? "#000000" : null; else setRuta(c, t.dataset.kc, t.checked); }); sincronizarMedios(ST.t, true); return; }
  if (t.tagName === "SELECT" && t.dataset.k && c) { pintarTL(); pintarInsp(); }
  if (t.dataset.k?.startsWith("text.") && c) pintarTL();
});
document.addEventListener("pointerdown", (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !ST.p) return;
  if (ev.target.closest("#st-box")) return interaccionLienzo(ev);
  if (ev.target.closest("#st-lanes")) return interaccionTL(ev);
  if (ev.target.id === "st-div") { const y0 = ev.clientY; const cu = $(".st-cuerpo"); const h0 = $(".st-tl").getBoundingClientRect().height;
    const mv = (m) => { ST.tlH = `${clamp(h0 - (m.clientY - y0), 120, window.innerHeight * 0.7)}px`; cu.style.setProperty("--tl-h", ST.tlH); ajustarLienzo(); dibujar(); };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); }; window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); }
});
document.addEventListener("dragstart", (ev) => { const a = ev.target.closest?.("[data-asset]"); if (a) ev.dataTransfer.setData("text/clipora-asset", a.dataset.asset); });
document.addEventListener("dragover", (ev) => {
  const root = $("#studio"); if (!root || root.hidden) return;
  const lane = ev.target.closest?.(".st-lane"); $$(".st-lane.drop").forEach((x) => x !== lane && x.classList.remove("drop"));
  if (lane || ev.dataTransfer.types.includes("Files")) { ev.preventDefault(); lane?.classList.add("drop"); }
});
document.addEventListener("drop", (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !ST.p) return;
  ev.preventDefault(); ev.stopPropagation(); $$(".st-lane.drop").forEach((x) => x.classList.remove("drop"));
  if (ev.dataTransfer.files?.length && ST.ws === "video") { const f = [...ev.dataTransfer.files]; subirArchivos(f, f.every((x) => x.type.startsWith("audio")) ? "music" : ""); return; }
  const id = ev.dataTransfer.getData("text/clipora-asset"); if (!id) return; const a = asset(id); if (!a) return;
  const lane = ev.target.closest(".st-lane"); const r = $("#st-lanes").getBoundingClientRect(); const t = Math.max(0, (ev.clientX - r.left) / ST.zoom);
  const hueco = ev.target.closest(".st-clip.ph"); if (hueco) { ST.sel = hueco.dataset.stc; agregarAlTimeline(a); return; }
  agregarAlTimeline(a, lane ? t : null, lane?.dataset.lane);
}, true);
document.addEventListener("keydown", (ev) => {
  const root = $("#studio"); if (!root || root.hidden || ST.ws !== "video" || !ST.p) return;
  if (ev.target.closest("input, textarea, select, [contenteditable]")) { if (ev.key === "Enter" && ev.target.id === "st-pilot-txt" && !ev.shiftKey) { ev.preventDefault(); const v = ev.target.value; ev.target.value = ""; enviarPilot(v); } return; }
  if ($("#modal-root").children.length) return;
  const k = ev.key.toLowerCase(); const ctrl = ev.ctrlKey || ev.metaKey;
  if (k === " ") { ev.preventDefault(); ST.playing ? pausar() : play(); }
  else if (ctrl && k === "z") { ev.preventDefault(); ev.shiftKey ? rehacer() : deshacer(); }
  else if (ctrl && k === "y") { ev.preventDefault(); rehacer(); }
  else if (ctrl && k === "d") { ev.preventDefault(); accionTL("duplicar"); }
  else if (ctrl && k === "s") { ev.preventDefault(); guardarYa(); }
  else if (k === "s") accionTL("dividir");
  else if (k === "q") accionTL("trim-izq");
  else if (k === "w") accionTL("trim-der");
  else if (k === "delete" || k === "backspace") { ev.preventDefault(); accionTL(ev.shiftKey ? "ripple" : "borrar"); }
  else if (k === "arrowleft") { ev.preventDefault(); pausar(); irA(ST.t - (ev.shiftKey ? 1 : 1 / fps())); }
  else if (k === "arrowright") { ev.preventDefault(); pausar(); irA(ST.t + (ev.shiftKey ? 1 : 1 / fps())); }
  else if (k === "home") irA(0);
  else if (k === "end") irA(durProy());
  else if (k === "m") accionTL("marcador");
  else if (k === "n") accionTL("iman");
  else if (k === "+" || k === "=") accionTL("zoom-mas");
  else if (k === "-") accionTL("zoom-menos");
  else if (k === "escape") { ST.sel = null; pintarInsp(); pintarTL(); dibujar(); }
});
window.addEventListener("beforeunload", () => { if (ST.sucio) guardarYa(); });
document.addEventListener("wheel", (ev) => { if (!ev.target.closest?.("#st-lw") || !(ev.ctrlKey || ev.altKey)) return; ev.preventDefault(); ST.zoom = clamp(ST.zoom * (ev.deltaY < 0 ? 1.15 : 0.87), 4, 400); pintarTL(); }, { passive: false });

window.ST = ST; window.studioAPI = { abrirStudio, pintarStudio, agregarAlTimeline, guardarYa, mezclarAssets, nuevoClipJ, ASPS, pausar };
window.STU = { ST, FILTRO_CSS, FILTRO_NOM, FUENTES, ASPS, redondo, pintarJobs, nuevoClipJ, cambio, cambioSuave, tocado, clipDe, pistaDe, asset, dibujar, pintarTL, pintarInsp,
  pintarPanelIzq, opServidor, guardarYa, subirArchivos, nuevaPista, acomodar, agregarAlTimeline, agregarTexto, dividirEn, ripple, kfVal, kfOn, srcT, durProy, irA, pausar, rango, setRuta,
  objetivo, dibujarTexto, correrUtil, EFECTO_NOM, EFECTO_CAT, TRANS_NOM, BLEND_CSS, TEXTO_PRESETS, magnetizar, mezclarAssets, modalExportar, cssColor, uidJ, fps, tcCorto, dibujarCurva, cambioVelocidad, CURVAS, ajustarLienzo };
})();
