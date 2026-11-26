/* Clipora Studio — Design Studio (imágenes, portadas, logos, memes), AI Studio (router multimodelo) y
   Smart Insight & Templates (ideas, guiones, ganchos, plantillas). Usa el estado ST de studio.js. */
"use strict";
(() => {
const { ST, FILTRO_CSS, FILTRO_NOM, FUENTES, ASPS, redondo, pintarJobs } = window.STU;
const studioAPI = window.studioAPI;

function pintarEspacioSt(ws) {
  const el = $("#st-ws"); if (!el) return;
  if (ws === "design") return pintarDiseno(el);
  if (ws === "ai") return pintarIA(el);
  if (ws === "insight") return pintarInsight(el);
}
window.pintarEspacioSt = pintarEspacioSt;
// portada del video / recorte con pincel: abre Design Studio con la imagen de fondo
window.dsPortada = (url, esPortada) => {
  const [W, H] = ST.p ? [ST.p.canvas.width, ST.p.canvas.height] : [1080, 1920];
  DS.d = dsNuevo(W, H, esPortada ? "Portada" : "Recorte"); DS.sel = null; DS.hist = []; DS.portada = !!esPortada;
  if (url) DS.d.capas.push(dsCapa("imagen", { src: url, nombre: "Cuadro", x: W / 2, y: H / 2, w: W, h: H }));
  if (esPortada) DS.d.capas.push(dsCapa("texto", { texto: ST.p?.name || "TÍTULO", tam: Math.round(W / 8), y: H * 0.2, mayus: true, borde: 8 }));
  location.hash = `#/studio/${ST.pid || "_"}/design`;
};

// sin proyecto abierto en Video Studio: elegir uno
new MutationObserver(async () => {
  const el = document.getElementById("st-elegir"); if (!el || el.dataset.ok) return; el.dataset.ok = "1";
  const ps = await api("/api/studio/proyectos");
  el.innerHTML = ps.map((p) => `<div class="st-proy" data-st-abrir="${p.project_id}"><div class="im" style="${p.portada ? `background-image:url('${p.portada}')` : ""}">${p.portada ? "" : ico("film")}</div><div class="tx"><b>${esc(p.name)}</b><small>${p.canvas?.aspect_ratio} · ${fmtDur(p.duracion)}</small></div></div>`).join("")
    + `<div class="st-proy" data-st-nuevo="9:16"><div class="im">${ico("plus")}</div><div class="tx"><b>Nuevo 9:16</b><small>TikTok · Reels · Shorts</small></div></div><div class="st-proy" data-st-nuevo="16:9"><div class="im">${ico("plus")}</div><div class="tx"><b>Nuevo 16:9</b><small>YouTube</small></div></div>`;
}).observe(document.body, { childList: true, subtree: true });

// ====================================================================== DESIGN STUDIO
const DS = { d: null, sel: null, hist: [], fut: [], brush: false, brushSize: 40, mask: null, imgs: new Map(), zoom: 1 };
const DS_TAM = { "Post Instagram 1:1": [1080, 1080], "Historia / Reel 9:16": [1080, 1920], "Miniatura YouTube": [1280, 720], "Post 4:5": [1080, 1350], "Póster A4": [2480, 3508], "Flyer carta": [2550, 3300], "Logo": [1000, 1000], "Banner X / Twitter": [1500, 500], "Portada Facebook": [1640, 624], "Meme": [1080, 1080] };
const STICKERS = ["🔥", "😂", "😱", "❤️", "💯", "✨", "👀", "🚀", "💰", "🎉", "⭐", "👉", "✅", "❌", "⚡", "🎯", "😎", "🥳", "👑", "💥"];
function dsNuevo(w = 1080, h = 1080, nombre = "Diseño sin título") {
  return { id: "ds-" + Math.random().toString(36).slice(2, 10), nombre, ancho: w, alto: h, fondo: "#1a1315", fondo2: "", capas: [] };
}
function dsCapa(tipo, extra = {}) {
  const d = DS.d; const base = { id: "c" + Math.random().toString(36).slice(2, 9), tipo, x: d.ancho / 2, y: d.alto / 2, w: d.ancho * 0.5, h: d.alto * 0.2, rot: 0, op: 1, visible: true, bloq: false, filtros: { brillo: 0, contraste: 0, saturacion: 0, desenfoque: 0 } };
  if (tipo === "texto") Object.assign(base, { texto: "Tu texto", fuente: "Arial Black", tam: Math.round(d.ancho / 10), color: "#FFFFFF", borde: 6, borde_color: "#000000", sombra: 4, fondo: null, mayus: false, alinear: "center" });
  if (tipo === "forma") Object.assign(base, { forma: "rect", color: "#FF8A1F", radio: 24, borde: 0, borde_color: "#FFFFFF", w: d.ancho * 0.4, h: d.ancho * 0.4 });
  if (tipo === "sticker") Object.assign(base, { emoji: "🔥", w: d.ancho * 0.2, h: d.ancho * 0.2 });
  return Object.assign(base, extra);
}
function dsSnap() { DS.hist.push(JSON.stringify(DS.d)); if (DS.hist.length > 150) DS.hist.shift(); DS.fut = []; }
function dsCambio(fn) { dsSnap(); fn(); dsPintar(); }
async function pintarDiseno(el) {
  if (!DS.d) DS.d = dsNuevo(1080, 1080);
  const lista = await api("/api/studio/disenos").catch(() => []);
  el.innerHTML = `<div class="st-diseno">
    <aside class="st-panel">
      <h4>${ico("palette")} Design Studio</h4>
      <div class="st-campo"><label>Nombre</label><input class="st-in" id="ds-nombre" value="${esc(DS.d.nombre)}"></div>
      <h5>Tamaño (Image Resizer)</h5><select class="st-in" id="ds-tam"><option value="">${DS.d.ancho} × ${DS.d.alto}</option>${Object.entries(DS_TAM).map(([n, [w, h]]) => `<option value="${w}x${h}">${n} · ${w}×${h}</option>`).join("")}</select>
      <h5>Agregar</h5><div class="st-grid">
        <div class="st-preset" data-ds="texto">${ico("text")} Texto</div><div class="st-preset" data-ds="forma-rect">${ico("shape")} Rectángulo</div>
        <div class="st-preset" data-ds="forma-circulo">● Círculo</div><label class="st-preset">${ico("image")} Imagen<input type="file" accept="image/*" multiple hidden id="ds-img"></label></div>
      <h5>Stickers</h5><div class="st-chips">${STICKERS.map((s) => `<span class="st-chip" data-ds-sticker="${s}" style="font-size:1rem">${s}</span>`).join("")}</div>
      <h5>Fondo</h5><div class="st-fila"><input type="color" class="st-in" style="height:2rem;padding:.1rem" id="ds-fondo" value="${DS.d.fondo}"><input type="color" class="st-in" style="height:2rem;padding:.1rem" id="ds-fondo2" value="${DS.d.fondo2 || DS.d.fondo}" title="Segundo color (degradado)"></div>
      <label class="st-check"><input type="checkbox" id="ds-grad" ${DS.d.fondo2 ? "checked" : ""}> Degradado</label>
      <h5>Generadores rápidos</h5><div class="st-lista">
        <div class="st-item" data-ds-gen="meme">${ico("text")}<span class="grow"><b>Meme Maker</b><br><small class="muted">Texto arriba y abajo estilo Impact</small></span></div>
        <div class="st-item" data-ds-gen="logo">${ico("star")}<span class="grow"><b>AI Logo Generator</b><br><small class="muted">6 propuestas con tu marca</small></span></div>
        <div class="st-item" data-ds-gen="collage">${ico("grid")}<span class="grow"><b>Combinar imágenes</b><br><small class="muted">Collage de 2, 3 o 4 fotos</small></span></div>
        <div class="st-item" data-ds-gen="poster">${ico("image")}<span class="grow"><b>AI Design</b><br><small class="muted">Póster / flyer / anuncio desde un prompt</small></span></div>
        <div class="st-item" data-ds-gen="miniatura">${ico("video")}<span class="grow"><b>Miniatura YouTube</b><br><small class="muted">Plantilla con texto gigante</small></span></div></div>
      <h5>Mis diseños</h5><div class="st-grid">${lista.map((x) => `<div class="st-asset" style="background-image:url('${x.miniatura}?v=${Math.round(x.actualizado)}');cursor:pointer;background-size:contain;background-color:#0d0a0b" data-ds-abrir="${x.id}"><span class="nom">${esc(x.nombre)}</span><span class="acc" style="display:flex"><button data-ds-borrar="${x.id}">${ico("trash")}</button></span></div>`).join("") || `<span class="st-nota" style="grid-column:1/-1">Aún no guardaste diseños.</span>`}</div>
    </aside>
    <section class="st-diseno-centro" id="ds-centro"><canvas id="ds-cv"></canvas></section>
    <aside class="st-insp" id="ds-insp"></aside></div>`;
  // barra de acciones en la cabecera
  const top = $(".st-top .grow"); if (top && !$("#ds-acc")) top.insertAdjacentHTML("afterend", `<span id="ds-acc" class="row" style="gap:.3rem">
    <button class="st-ib" data-ds="deshacer" title="Deshacer">${ico("undo")}</button><button class="st-ib" data-ds="rehacer" title="Rehacer">${ico("redo")}</button>
    <button class="st-btn" data-ds="nuevo">${ico("plus")} Nuevo</button><button class="st-btn" data-ds="guardar">${ico("check")} Guardar</button>
    <button class="st-btn" data-ds="png">PNG</button><button class="st-btn" data-ds="jpg">JPG</button>
    ${ST.pid ? `<button class="st-btn cta" data-ds="al-video">${ico("film")} Al video</button>` : ""}${DS.portada && ST.pid ? `<button class="st-btn cta" data-ds="portada">${ico("image")} Usar como portada</button>` : ""}</span>`);
  dsPintar();
}
function dsCv() { return $("#ds-cv"); }
function dsEscala() { const cen = $("#ds-centro"); if (!cen) return 1; const r = cen.getBoundingClientRect(); return Math.min((r.width - 40) / DS.d.ancho, (r.height - 40) / DS.d.alto, 1); }
function dsImagen(src) { let im = DS.imgs.get(src); if (!im) { im = new Image(); im.onload = () => dsPintar(); im.src = src; DS.imgs.set(src, im); } return im.complete && im.naturalWidth ? im : null; }
function dsDibujar(ctx, d, sel = null) {
  ctx.save();
  if (d.fondo2) { const g = ctx.createLinearGradient(0, 0, d.ancho, d.alto); g.addColorStop(0, d.fondo); g.addColorStop(1, d.fondo2); ctx.fillStyle = g; } else ctx.fillStyle = d.fondo;
  ctx.fillRect(0, 0, d.ancho, d.alto);
  for (const c of d.capas) {
    if (!c.visible) continue;
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot * Math.PI / 180); ctx.globalAlpha = c.op;
    const f = c.filtros || {}; const fl = [];
    if (f.brillo) fl.push(`brightness(${1 + f.brillo})`); if (f.contraste) fl.push(`contrast(${1 + f.contraste})`); if (f.saturacion) fl.push(`saturate(${1 + f.saturacion})`); if (f.desenfoque) fl.push(`blur(${f.desenfoque}px)`);
    if (c.filtro && FILTRO_CSS[c.filtro]) fl.push(FILTRO_CSS[c.filtro]);
    ctx.filter = fl.join(" ") || "none";
    if (c.tipo === "imagen") { const im = dsImagen(c.src); if (im) ctx.drawImage(im, -c.w / 2, -c.h / 2, c.w, c.h); }
    else if (c.tipo === "forma") { ctx.fillStyle = c.color; ctx.beginPath(); if (c.forma === "circulo") ctx.ellipse(0, 0, c.w / 2, c.h / 2, 0, 0, 7); else redondo(ctx, -c.w / 2, -c.h / 2, c.w, c.h, Math.min(c.radio || 0, c.w / 2, c.h / 2)); ctx.fill(); if (c.borde) { ctx.lineWidth = c.borde; ctx.strokeStyle = c.borde_color; ctx.stroke(); } }
    else if (c.tipo === "sticker") { ctx.font = `${c.h}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(c.emoji, 0, c.h * 0.05); }
    else if (c.tipo === "texto") {
      const txt = c.mayus ? c.texto.toUpperCase() : c.texto; ctx.font = `900 ${c.tam}px "${c.fuente}", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const ls = txt.split("\n"); const lh = c.tam * 1.12; const mw = Math.max(...ls.map((l) => ctx.measureText(l).width), 10); c.w = mw + c.tam * 0.4; c.h = lh * ls.length + c.tam * 0.2;
      if (c.fondo) { ctx.fillStyle = c.fondo; redondo(ctx, -c.w / 2, -c.h / 2, c.w, c.h, c.tam * 0.18); ctx.fill(); }
      ls.forEach((l, i) => { const y = -lh * ls.length / 2 + lh * (i + 0.5); if (c.borde && !c.fondo) { ctx.lineJoin = "round"; ctx.lineWidth = c.borde * 2; ctx.strokeStyle = c.borde_color; ctx.strokeText(l, 0, y); } if (c.sombra && !c.fondo) { ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = c.sombra * 3; ctx.shadowOffsetY = c.sombra; } ctx.fillStyle = c.color; ctx.fillText(l, 0, y); ctx.shadowColor = "transparent"; });
    }
    if (sel === c.id) { ctx.filter = "none"; ctx.globalAlpha = 1; ctx.strokeStyle = "#ffb14a"; ctx.lineWidth = 2 / dsEscala(); ctx.setLineDash([8 / dsEscala(), 6 / dsEscala()]); ctx.strokeRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.setLineDash([]); ctx.fillStyle = "#fff"; const hs = 9 / dsEscala(); ctx.fillRect(c.w / 2 - hs, c.h / 2 - hs, hs * 2, hs * 2); ctx.fillStyle = "#ff8a1f"; ctx.beginPath(); ctx.arc(0, -c.h / 2 - 28 / dsEscala(), hs, 0, 7); ctx.fill(); }
    ctx.restore();
  }
  ctx.restore();
}
function dsPintar() {
  const cv = dsCv(); if (!cv || !DS.d) return; const k = dsEscala();
  cv.width = DS.d.ancho; cv.height = DS.d.alto; cv.style.width = `${DS.d.ancho * k}px`; cv.style.height = `${DS.d.alto * k}px`;
  const ctx = cv.getContext("2d"); dsDibujar(ctx, DS.d, DS.sel);
  if (DS.mask) { ctx.globalAlpha = 0.45; ctx.drawImage(DS.mask, 0, 0); ctx.globalAlpha = 1; }
  dsInsp();
}
function dsInsp() {
  const el = $("#ds-insp"); if (!el) return; const c = DS.d.capas.find((x) => x.id === DS.sel);
  const capas = [...DS.d.capas].reverse().map((x) => `<div class="st-capa ${x.id === DS.sel ? "sel" : ""}" data-ds-capa="${x.id}">${ico({ texto: "text", imagen: "image", forma: "shape", sticker: "star" }[x.tipo])}<span class="grow">${esc(x.tipo === "texto" ? x.texto : x.tipo === "sticker" ? x.emoji : x.nombre || x.tipo)}</span>
    <button class="st-ib" data-ds-cv="${x.id}" data-v="visible">${ico(x.visible ? "eye" : "eye-off")}</button><button class="st-ib" data-ds-cv="${x.id}" data-v="bloq">${ico(x.bloq ? "lock" : "unlock")}</button></div>`).join("");
  let props = "";
  if (c) {
    const r = (lbl, k, min, max, step, val) => `<div class="st-range"><span>${lbl}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-ds-k="${k}"><output>${(+val).toFixed(step < 1 ? 2 : 0)}</output><span></span></div>`;
    props = `<h5>Capa</h5><div class="row" style="gap:.25rem;flex-wrap:wrap"><button class="st-btn" data-ds="subir">↑</button><button class="st-btn" data-ds="bajar">↓</button><button class="st-btn" data-ds="dup">${ico("copy")}</button><button class="st-btn" data-ds="borrar-capa">${ico("trash")}</button><button class="st-btn" data-ds="centrar">Centrar</button></div>
      ${r("X", "x", 0, DS.d.ancho, 1, c.x)}${r("Y", "y", 0, DS.d.alto, 1, c.y)}${c.tipo !== "texto" ? r("Ancho", "w", 10, DS.d.ancho * 2, 1, c.w) + r("Alto", "h", 10, DS.d.alto * 2, 1, c.h) : ""}${r("Rotación", "rot", -180, 180, 1, c.rot)}${r("Opacidad", "op", 0, 1, 0.01, c.op)}`;
    if (c.tipo === "texto") props += `<h5>Texto</h5><textarea class="st-in" data-ds-k="texto">${esc(c.texto)}</textarea>
      <div class="st-fila" style="margin-top:.4rem"><select class="st-in" data-ds-k="fuente">${FUENTES.map((f) => `<option ${c.fuente === f ? "selected" : ""}>${f}</option>`).join("")}</select><input type="color" class="st-in" style="height:2rem;padding:.1rem" data-ds-k="color" value="${c.color}"></div>
      ${r("Tamaño", "tam", 10, 600, 1, c.tam)}${r("Borde", "borde", 0, 30, 1, c.borde)}${r("Sombra", "sombra", 0, 12, 1, c.sombra)}
      <div class="st-fila"><input type="color" class="st-in" style="height:2rem;padding:.1rem" data-ds-k="borde_color" value="${c.borde_color}"><label class="st-check"><input type="checkbox" data-ds-kc="fondo" ${c.fondo ? "checked" : ""}> Caja</label></div>
      ${c.fondo ? `<input type="color" class="st-in" style="height:2rem;padding:.1rem" data-ds-k="fondo" value="${c.fondo}">` : ""}<label class="st-check"><input type="checkbox" data-ds-kc="mayus" ${c.mayus ? "checked" : ""}> MAYÚSCULAS</label>`;
    if (c.tipo === "forma") props += `<h5>Forma</h5><div class="st-fila"><input type="color" class="st-in" style="height:2rem;padding:.1rem" data-ds-k="color" value="${c.color}"><select class="st-in" data-ds-k="forma"><option value="rect" ${c.forma === "rect" ? "selected" : ""}>Rectángulo</option><option value="circulo" ${c.forma === "circulo" ? "selected" : ""}>Círculo</option></select></div>${r("Esquinas", "radio", 0, 500, 1, c.radio || 0)}${r("Borde", "borde", 0, 40, 1, c.borde || 0)}`;
    if (c.tipo === "imagen" || c.tipo === "forma" || c.tipo === "texto") { const f = c.filtros || {}; props += `<h5>Ajustes</h5>${r("Brillo", "filtros.brillo", -1, 1, 0.01, f.brillo || 0)}${r("Contraste", "filtros.contraste", -1, 1, 0.01, f.contraste || 0)}${r("Saturación", "filtros.saturacion", -1, 1, 0.01, f.saturacion || 0)}${r("Desenfoque", "filtros.desenfoque", 0, 40, 0.5, f.desenfoque || 0)}`; }
    if (c.tipo === "imagen") props += `<h5>Filtros</h5><div class="st-filtros">${Object.entries(FILTRO_NOM).map(([k, n]) => `<button data-ds-filtro="${k}" class="${(c.filtro || "normal") === k ? "on" : ""}">${n}</button>`).join("")}</div>
      <h5>IA de imagen</h5><div class="st-lista">
        <div class="st-item" data-ds-ia="quitar-fondo">${ico("person")}<span class="grow">Quitar fondo (PNG transparente)</span></div>
        <div class="st-item" data-ds-ia="rostro">${ico("face")}<span class="grow">Face Cutout (recortar rostro)</span></div>
        <div class="st-item" data-ds-ia="mejorar">${ico("sparkle")}<span class="grow">Image Enhancer</span></div>
        <div class="st-item" data-ds-ia="escalar-2">${ico("4k")}<span class="grow">Upscaler ×2</span></div><div class="st-item" data-ds-ia="escalar-4">${ico("4k")}<span class="grow">Upscaler ×4 (hasta 8K)</span></div>
        <div class="st-item" data-ds-ia="textos">${ico("text")}<span class="grow">AI Text Remover (marcas de agua)</span></div>
        <div class="st-item" data-ds-ia="personas">${ico("users")}<span class="grow">AI People Remover</span></div>
        <div class="st-item ${DS.brush ? "on" : ""}" data-ds="pincel">${ico("brush")}<span class="grow">${DS.brush ? "Pintando… (toca para salir)" : "Inpainting con pincel"}</span></div></div>
      ${DS.brush ? `${r("Pincel", "_pincel", 5, 200, 1, DS.brushSize)}<input class="st-in" id="ds-prompt-ia" placeholder="Opcional: qué poner en la zona (usa AI Studio › Edición consistente)"><div class="row" style="gap:.3rem;margin-top:.4rem"><button class="st-btn cta" data-ds="aplicar-pincel">${ico("wand")} Borrar lo pintado</button><button class="st-btn" data-ds="limpiar-pincel">Limpiar</button></div>` : ""}`;
  }
  el.innerHTML = `<h4>Capas <span class="muted small">${DS.d.capas.length}</span></h4><div class="st-lista">${capas || `<span class="st-nota">Agrega texto, formas, stickers o imágenes.</span>`}</div>${props}`;
}
function dsCapaEn(x, y) { return [...DS.d.capas].reverse().find((c) => { if (!c.visible || c.bloq) return false; const a = -c.rot * Math.PI / 180, dx = x - c.x, dy = y - c.y; const rx = dx * Math.cos(a) - dy * Math.sin(a), ry = dx * Math.sin(a) + dy * Math.cos(a); return Math.abs(rx) <= c.w / 2 && Math.abs(ry) <= c.h / 2; }); }
function dsPuntero(ev) {
  const cv = dsCv(); if (!cv || !ev.target.closest("#ds-cv")) return;
  const r = cv.getBoundingClientRect(); const k = r.width / DS.d.ancho; const P = (m) => [(m.clientX - r.left) / k, (m.clientY - r.top) / k];
  const [x, y] = P(ev);
  if (DS.brush) {
    if (!DS.mask) { DS.mask = document.createElement("canvas"); DS.mask.width = DS.d.ancho; DS.mask.height = DS.d.alto; }
    const mc = DS.mask.getContext("2d"); mc.fillStyle = "rgba(255,40,90,1)"; const pintar = (m) => { const [a, b] = P(m); mc.beginPath(); mc.arc(a, b, DS.brushSize / 2, 0, 7); mc.fill(); dsPintar(); };
    pintar(ev); const up = () => { window.removeEventListener("pointermove", pintar); window.removeEventListener("pointerup", up); }; window.addEventListener("pointermove", pintar); window.addEventListener("pointerup", up); return;
  }
  const sel = DS.d.capas.find((c) => c.id === DS.sel);
  let modo = "mover", c = null;
  if (sel) { const a = -sel.rot * Math.PI / 180, dx = x - sel.x, dy = y - sel.y; const rx = dx * Math.cos(a) - dy * Math.sin(a), ry = dx * Math.sin(a) + dy * Math.cos(a); const hs = 16 / k;
    if (Math.abs(rx - sel.w / 2) < hs && Math.abs(ry - sel.h / 2) < hs) { modo = "esc"; c = sel; } else if (Math.hypot(rx, ry + sel.h / 2 + 28 / k) < hs) { modo = "rot"; c = sel; } }
  if (!c) { c = dsCapaEn(x, y); DS.sel = c?.id || null; dsPintar(); if (!c) return; }
  ev.preventDefault(); dsSnap();
  const x0 = c.x, y0 = c.y, w0 = c.w, h0 = c.h, t0 = c.tam, d0 = Math.hypot(x - c.x, y - c.y) || 1;
  const mv = (m) => { const [a, b] = P(m);
    if (modo === "mover") { c.x = Math.round(x0 + a - x); c.y = Math.round(y0 + b - y); if (Math.abs(c.x - DS.d.ancho / 2) < 10) c.x = DS.d.ancho / 2; if (Math.abs(c.y - DS.d.alto / 2) < 10) c.y = DS.d.alto / 2; }
    else if (modo === "esc") { const f = Math.hypot(a - c.x, b - c.y) / d0; if (c.tipo === "texto") c.tam = Math.max(8, Math.round(t0 * f)); else { c.w = Math.max(8, w0 * f); c.h = Math.max(8, h0 * f); } }
    else { let ang = Math.atan2(b - c.y, a - c.x) * 180 / Math.PI + 90; if (Math.abs(ang % 90) < 4) ang = Math.round(ang / 90) * 90; c.rot = Math.round(ang); }
    dsPintar(); };
  const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
}
function dsExportar(tipo = "png") { const cv = document.createElement("canvas"); cv.width = DS.d.ancho; cv.height = DS.d.alto; dsDibujar(cv.getContext("2d"), DS.d); return cv.toDataURL(tipo === "jpg" ? "image/jpeg" : "image/png", 0.93); }
function dsDescargar(tipo) { const a = document.createElement("a"); a.href = dsExportar(tipo); a.download = `${DS.d.nombre.replace(/[^\w-]+/g, "_")}.${tipo}`; a.click(); }
async function dsGuardar() { await api(`/api/studio/disenos/${DS.d.id}`, { method: "PUT", body: { ...DS.d, png: dsExportar("png") } }); toast("Diseño guardado"); }
function dsAgregarImagenes(files) {
  [...files].forEach((f) => { const r = new FileReader(); r.onload = () => { const im = new Image(); im.onload = () => { const k = Math.min(DS.d.ancho * 0.8 / im.width, DS.d.alto * 0.8 / im.height, 1);
    dsCambio(() => { const c = dsCapa("imagen", { src: r.result, nombre: f.name, w: im.width * k, h: im.height * k }); DS.d.capas.push(c); DS.sel = c.id; }); }; im.src = r.result; }; r.readAsDataURL(f); });
}
async function dsIA(accion, c) {
  const blob = await (await fetch(c.src)).blob(); const fd = new FormData(); fd.append("archivo", blob, "img.png");
  let url = `/api/studio/imagen/${accion}`;
  if (accion.startsWith("escalar")) { fd.append("factor", accion.split("-")[1]); url = "/api/studio/imagen/escalar"; }
  if (accion === "textos" || accion === "personas" || accion === "pincel") { fd.append("modo", accion); url = "/api/studio/imagen/borrar"; }
  if (accion === "pincel") {
    // la máscara del lienzo se lleva a la resolución de la imagen y a su posición
    const im = dsImagen(c.src); const m = document.createElement("canvas"); m.width = im.naturalWidth; m.height = im.naturalHeight; const mx = m.getContext("2d");
    mx.translate(m.width / 2, m.height / 2); mx.scale(im.naturalWidth / c.w, im.naturalHeight / c.h); mx.rotate(-c.rot * Math.PI / 180); mx.translate(-c.x, -c.y); mx.drawImage(DS.mask, 0, 0);
    fd.append("mascara", await new Promise((ok) => m.toBlob(ok, "image/png")), "mask.png");
  }
  toast("Procesando con IA local…");
  const r = await fetch(url, { method: "POST", body: fd }); if (!r.ok) { let d = "Error"; try { d = (await r.json()).detail; } catch { /* */ } throw new Error(d); }
  const out = await r.blob(); const data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(out); });
  const im = await new Promise((ok) => { const x = new Image(); x.onload = () => ok(x); x.src = data; });
  dsCambio(() => { if (accion === "rostro") { const k = c.h / im.height; c.w = im.width * k; } c.src = data; if (accion.startsWith("escalar")) toast(`Ahora mide ${im.width} × ${im.height}`); });
}
function dsGenerador(tipo) {
  if (tipo === "meme") { const a = prompt("Texto de arriba", "CUANDO VES"); if (a === null) return; const b = prompt("Texto de abajo", "QUE YA ES VIERNES");
    dsCambio(() => { Object.assign(DS.d, { ancho: 1080, alto: 1080 }); const cs = DS.d.capas.filter((c) => c.tipo === "imagen"); DS.d.capas = cs; cs.forEach((c) => { const k = Math.max(1080 / c.w, 1080 / c.h); c.w *= k; c.h *= k; c.x = 540; c.y = 540; });
      DS.d.capas.push(dsCapa("texto", { texto: a, fuente: "Impact", tam: 110, mayus: true, y: 110, borde: 8 }), dsCapa("texto", { texto: b || "", fuente: "Impact", tam: 110, mayus: true, y: 970, borde: 8 })); });
    if (!DS.d.capas.some((c) => c.tipo === "imagen")) toast("Agrega tu imagen (botón Imagen) y bájala de capa"); return; }
  if (tipo === "miniatura") { const t = prompt("Texto de la miniatura", "¡NO LO CREERÁS!"); if (!t) return; dsCambio(() => { Object.assign(DS.d, { ancho: 1280, alto: 720, fondo: "#FF2D55", fondo2: "#FFD52E" }); DS.d.capas.push(dsCapa("texto", { texto: t, tam: 130, mayus: true, x: 400, y: 360, borde: 10, rot: -4 }), dsCapa("sticker", { emoji: "😱", x: 1050, y: 360, w: 300, h: 300 })); }); return; }
  if (tipo === "collage") { const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*"; inp.multiple = true; inp.onchange = () => {
      const fs = [...inp.files].slice(0, 4); if (!fs.length) return; const n = fs.length; const W = DS.d.ancho, H = DS.d.alto; const celdas = n === 1 ? [[0, 0, 1, 1]] : n === 2 ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] : n === 3 ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]] : [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
      Promise.all(fs.map((f) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); }))).then((srcs) => dsCambio(() => { srcs.forEach((s, i) => { const [cx, cy, cw, ch] = celdas[i]; DS.d.capas.push(dsCapa("imagen", { src: s, nombre: `Foto ${i + 1}`, x: (cx + cw / 2) * W, y: (cy + ch / 2) * H, w: cw * W - 12, h: ch * H - 12 })); }); }));
    }; inp.click(); return; }
  if (tipo === "logo") { const marca = prompt("Nombre de tu marca", "Clipora"); if (!marca) return; const ini = marca.trim()[0].toUpperCase();
    const paletas = [["#FF3D6E", "#FFD52E"], ["#111111", "#FFFFFF"], ["#5AA9FF", "#0B1A33"], ["#3DDC84", "#0F1E17"], ["#A970FF", "#1B0B2E"], ["#FF8A1F", "#1A0D10"]];
    const fuentes = ["Arial Black", "Georgia", "Impact", "Trebuchet MS", "Consolas", "Segoe UI"];
    const m = modal(`<h3><span class="row" style="gap:.5rem">${ico("star")} Propuestas de logo</span></h3><div class="st-galeria" id="lg"></div><p class="st-nota">Toca una para editarla. Para logos con IA generativa usa AI Studio › Imagen (perfil Detalle y precisión) con «logo minimalista de ${esc(marca)}».</p><div class="modal-pie"><button class="btn" data-cerrar>Cerrar</button></div>`, { ancho: true });
    const props = paletas.map(([a, b], i) => { const d = dsNuevo(1000, 1000, `Logo ${marca}`); d.fondo = b; const forma = i % 2 ? "circulo" : "rect";
      d.capas = [Object.assign({ id: "f" + i, tipo: "forma", forma, color: a, radio: 120, borde: 0, borde_color: "#fff", x: 500, y: 400, w: 380, h: 380, rot: i === 2 ? 45 : 0, op: 1, visible: true, bloq: false, filtros: {} }),
        { id: "i" + i, tipo: "texto", texto: ini, fuente: fuentes[i], tam: 260, color: b, borde: 0, borde_color: "#000", sombra: 0, fondo: null, mayus: true, x: 500, y: 405, w: 300, h: 300, rot: 0, op: 1, visible: true, bloq: false, filtros: {} },
        { id: "t" + i, tipo: "texto", texto: marca, fuente: fuentes[i], tam: 110, color: a, borde: 0, borde_color: "#000", sombra: 0, fondo: null, mayus: i % 3 === 0, x: 500, y: 760, w: 600, h: 120, rot: 0, op: 1, visible: true, bloq: false, filtros: {} }]; return d; });
    $("#lg", m.el).innerHTML = props.map((_, i) => `<canvas width="1000" height="1000" style="width:100%;border-radius:.7rem;cursor:pointer" data-lg="${i}"></canvas>`).join("");
    props.forEach((d, i) => dsDibujar($(`[data-lg="${i}"]`, m.el).getContext("2d"), d));
    m.el.onclick = (e) => { const c = e.target.closest("[data-lg]"); if (!c) return; dsSnap(); DS.d = props[+c.dataset.lg]; DS.sel = null; m.cerrar(); pintarDiseno($("#st-ws")); }; return; }
  if (tipo === "poster") { location.hash = `#/studio/${ST.pid || "_"}/ai`; setTimeout(() => { const p = $("#ai-prompt"); if (p) { p.value = "Póster publicitario moderno para "; p.focus(); } }, 300); }
}
document.addEventListener("pointerdown", (ev) => { if (ST.ws === "design" && !$("#studio").hidden) dsPuntero(ev); });
document.addEventListener("click", async (ev) => {
  if ($("#studio").hidden || ST.ws !== "design") return; const t = ev.target;
  const ab = t.closest("[data-ds-abrir]"); const bo = t.closest("[data-ds-borrar]");
  if (bo) { ev.stopPropagation(); if (await confirmar("Borrar diseño", "¿Seguro?")) { await api(`/api/studio/disenos/${bo.dataset.dsBorrar}`, { method: "DELETE" }); pintarDiseno($("#st-ws")); } return; }
  if (ab) { DS.d = await api(`/api/studio/disenos/${ab.dataset.dsAbrir}`); DS.sel = null; DS.hist = []; pintarDiseno($("#st-ws")); return; }
  const st = t.closest("[data-ds-sticker]"); if (st) { dsCambio(() => { const c = dsCapa("sticker", { emoji: st.dataset.dsSticker }); DS.d.capas.push(c); DS.sel = c.id; }); return; }
  const ca = t.closest("[data-ds-capa]"); const cvb = t.closest("[data-ds-cv]");
  if (cvb) { const c = DS.d.capas.find((x) => x.id === cvb.dataset.dsCv); dsCambio(() => { c[cvb.dataset.v] = !c[cvb.dataset.v]; }); return; }
  if (ca) { DS.sel = ca.dataset.dsCapa; dsPintar(); return; }
  const gen = t.closest("[data-ds-gen]"); if (gen) { dsGenerador(gen.dataset.dsGen); return; }
  const fi = t.closest("[data-ds-filtro]"); const c = DS.d?.capas.find((x) => x.id === DS.sel);
  if (fi && c) { dsCambio(() => { c.filtro = fi.dataset.dsFiltro === "normal" ? "" : fi.dataset.dsFiltro; }); return; }
  const ia = t.closest("[data-ds-ia]"); if (ia && c) { try { await dsIA(ia.dataset.dsIa, c); toast("Listo ✓"); } catch (e) { toast(e.message, "err"); } return; }
  const b = t.closest("[data-ds]"); if (!b) return;
  const a = b.dataset.ds;
  try {
    if (a === "texto") dsCambio(() => { const x = dsCapa("texto"); DS.d.capas.push(x); DS.sel = x.id; });
    if (a === "forma-rect" || a === "forma-circulo") dsCambio(() => { const x = dsCapa("forma", { forma: a === "forma-rect" ? "rect" : "circulo" }); DS.d.capas.push(x); DS.sel = x.id; });
    if (a === "deshacer" && DS.hist.length) { DS.fut.push(JSON.stringify(DS.d)); DS.d = JSON.parse(DS.hist.pop()); dsPintar(); }
    if (a === "rehacer" && DS.fut.length) { DS.hist.push(JSON.stringify(DS.d)); DS.d = JSON.parse(DS.fut.pop()); dsPintar(); }
    if (a === "nuevo") { DS.d = dsNuevo(DS.d.ancho, DS.d.alto); DS.sel = null; DS.hist = []; pintarDiseno($("#st-ws")); }
    if (a === "guardar") { await dsGuardar(); pintarDiseno($("#st-ws")); }
    if (a === "png" || a === "jpg") dsDescargar(a);
    if (a === "portada") { await dsGuardar(); const na = await api(`/api/studio/disenos/${DS.d.id}/al-proyecto`, { method: "POST", body: { pid: ST.pid } }); na.oculto = true; ST.p?.assets.push(na);
      ST.p.cover = na.id; ST.sucio = true; await window.studioAPI.guardarYa(); DS.portada = false; toast("Portada lista ✓: va dentro del MP4 al exportar"); location.hash = `#/studio/${ST.pid}`; return; }
    if (a === "al-video") { await dsGuardar(); const na = await api(`/api/studio/disenos/${DS.d.id}/al-proyecto`, { method: "POST", body: { pid: ST.pid } }); ST.p?.assets.push(na); toast("Enviado a los medios del video ✓"); }
    if (!c) return;
    if (a === "subir" || a === "bajar") dsCambio(() => { const i = DS.d.capas.indexOf(c); const j = clamp(i + (a === "subir" ? 1 : -1), 0, DS.d.capas.length - 1); DS.d.capas.splice(i, 1); DS.d.capas.splice(j, 0, c); });
    if (a === "dup") dsCambio(() => { const x = JSON.parse(JSON.stringify(c)); x.id = "c" + Math.random().toString(36).slice(2, 9); x.x += 30; x.y += 30; DS.d.capas.push(x); DS.sel = x.id; });
    if (a === "borrar-capa") dsCambio(() => { DS.d.capas = DS.d.capas.filter((x) => x.id !== c.id); DS.sel = null; });
    if (a === "centrar") dsCambio(() => { c.x = DS.d.ancho / 2; c.y = DS.d.alto / 2; });
    if (a === "pincel") { DS.brush = !DS.brush; if (!DS.brush) DS.mask = null; dsPintar(); }
    if (a === "limpiar-pincel") { DS.mask = null; dsPintar(); }
    if (a === "aplicar-pincel") { if (!DS.mask) return toast("Pinta sobre lo que quieres borrar", "err"); await dsIA("pincel", c); DS.mask = null; DS.brush = false; dsPintar(); toast("Zona reconstruida ✓"); }
  } catch (e) { toast(e.message, "err"); }
});
document.addEventListener("input", (ev) => {
  if ($("#studio").hidden || ST.ws !== "design" || !DS.d) return; const t = ev.target;
  if (t.id === "ds-nombre") { DS.d.nombre = t.value; return; }
  if (t.id === "ds-fondo" || t.id === "ds-fondo2") { DS.d[t.id === "ds-fondo" ? "fondo" : "fondo2"] = t.value; if (t.id === "ds-fondo2" && !$("#ds-grad").checked) DS.d.fondo2 = ""; dsPintar(); return; }
  const c = DS.d.capas.find((x) => x.id === DS.sel); if (!t.dataset.dsK) return;
  if (t.dataset.dsK === "_pincel") { DS.brushSize = +t.value; return; }
  if (!c) return; if (Date.now() - (DS._ult || 0) > 700) dsSnap(); DS._ult = Date.now();
  const v = t.type === "range" ? +t.value : t.value; const ks = t.dataset.dsK.split(".");
  if (ks.length === 2) { c[ks[0]] = c[ks[0]] || {}; c[ks[0]][ks[1]] = v; } else c[ks[0]] = v;
  const o = t.parentElement.querySelector("output"); if (o) o.textContent = (+v).toFixed(t.step && +t.step < 1 ? 2 : 0);
  const cv = dsCv(); dsDibujar(cv.getContext("2d"), DS.d, DS.sel);
});
document.addEventListener("change", (ev) => {
  if ($("#studio").hidden || ST.ws !== "design" || !DS.d) return; const t = ev.target;
  if (t.id === "ds-img") { dsAgregarImagenes(t.files); t.value = ""; return; }
  if (t.id === "ds-grad") { dsCambio(() => { DS.d.fondo2 = t.checked ? ($("#ds-fondo2").value || "#FF8A1F") : ""; }); return; }
  if (t.id === "ds-tam" && t.value) { const [w, h] = t.value.split("x").map(Number); dsCambio(() => { const kx = w / DS.d.ancho, ky = h / DS.d.alto, k = Math.min(kx, ky); for (const c of DS.d.capas) { c.x *= kx; c.y *= ky; c.w *= k; c.h *= k; if (c.tam) c.tam = Math.round(c.tam * k); } DS.d.ancho = w; DS.d.alto = h; }); pintarDiseno($("#st-ws")); return; }
  const c = DS.d.capas.find((x) => x.id === DS.sel); if (!c) return;
  if (t.dataset.dsKc) { dsCambio(() => { c[t.dataset.dsKc] = t.dataset.dsKc === "fondo" ? (t.checked ? "#000000" : null) : t.checked; }); return; }
  if (t.tagName === "SELECT" || t.type === "color" || t.tagName === "TEXTAREA") dsPintar();
});
document.addEventListener("keydown", (ev) => {
  if ($("#studio").hidden || ST.ws !== "design" || !DS.d || ev.target.closest("input, textarea, select")) return;
  const c = DS.d.capas.find((x) => x.id === DS.sel); const k = ev.key.toLowerCase();
  if ((ev.ctrlKey || ev.metaKey) && k === "z") { ev.preventDefault(); $("[data-ds=deshacer]")?.click(); }
  else if ((ev.ctrlKey || ev.metaKey) && k === "s") { ev.preventDefault(); dsGuardar(); }
  else if (c && (k === "delete" || k === "backspace")) { ev.preventDefault(); dsCambio(() => { DS.d.capas = DS.d.capas.filter((x) => x.id !== c.id); DS.sel = null; }); }
  else if (c && k.startsWith("arrow")) { ev.preventDefault(); const d = ev.shiftKey ? 10 : 1; dsCambio(() => { if (k === "arrowleft") c.x -= d; if (k === "arrowright") c.x += d; if (k === "arrowup") c.y -= d; if (k === "arrowdown") c.y += d; }); }
});
window.addEventListener("resize", () => { if (ST.ws === "design" && !$("#studio").hidden) dsPintar(); });
document.addEventListener("paste", (ev) => { if ($("#studio").hidden || ST.ws !== "design") return; const f = [...(ev.clipboardData?.files || [])].filter((x) => x.type.startsWith("image/")); if (f.length) dsAgregarImagenes(f); });

// ====================================================================== AI STUDIO
const AI = { tipo: "video", modo: "texto", perfil: null, cfg: null, hist: [], ref: null };
async function pintarIA(el) {
  [AI.cfg, AI.hist] = await Promise.all([api("/api/studio/ia/config"), api("/api/studio/ia/historial").catch(() => [])]);
  AI.perfil = AI.perfil && AI.cfg.perfiles[AI.tipo].some((p) => p.id === AI.perfil) ? AI.perfil : AI.cfg.activo[AI.tipo] || AI.cfg.perfiles[AI.tipo][0].id;
  const pf = AI.cfg.perfiles[AI.tipo]; const prov = AI.cfg.proveedores;
  el.innerHTML = `<div class="st-ia"><aside class="st-ia-izq">
      <div class="st-ws" style="margin-bottom:.7rem"><button class="${AI.tipo === "video" ? "on" : ""}" data-ai-tipo="video">${ico("film")} Video IA</button><button class="${AI.tipo === "imagen" ? "on" : ""}" data-ai-tipo="imagen">${ico("image")} Imagen IA</button></div>
      <div class="st-chips" style="margin-bottom:.6rem">${(AI.tipo === "video" ? [["texto", "Texto a video"], ["imagen", "Imagen a video"], ["dialogo", "AI Dialogue Scene"]] : [["texto", "Texto a imagen"], ["edicion", "Edición / Inpainting"]]).map(([k, n]) => `<span class="st-chip ${AI.modo === k ? "on" : ""}" data-ai-modo="${k}">${n}</span>`).join("")}</div>
      <h5>Modelo (selector en 1 clic)</h5>${pf.map((p) => `<div class="st-perfil ${AI.perfil === p.id ? "on" : ""}" data-ai-perfil="${p.id}"><b>${esc(p.nombre)} <span class="st-dot ${prov[p.proveedor]?.clave ? "ok" : ""}" title="${prov[p.proveedor]?.clave ? "Clave lista" : "Falta la clave"}"></span></b><small>${esc(p.estilo)}</small><small>${esc(prov[p.proveedor]?.nombre || p.proveedor)} · <code>${esc(p.modelo)}</code></small></div>`).join("")}
      <div class="st-campo" style="margin-top:.6rem"><label>Prompt</label><textarea class="st-in" id="ai-prompt" rows="5" placeholder="${AI.tipo === "video" ? "Plano cinematográfico de una ciudad lluviosa de noche, neones reflejados, cámara lenta…" : "Retrato de producto sobre mármol, luz suave, tipografía «NUEVO» arriba…"}"></textarea></div>
      ${AI.modo === "dialogo" ? `<div class="st-campo"><label>Guion (PERSONAJE: línea)</label><textarea class="st-in" id="ai-guion" rows="5" placeholder="ANA: ¿Viste lo que pasó?\nLUIS: No puede ser…"></textarea></div><label class="st-check"><input type="checkbox" id="ai-tts"> Además crear las voces con TTS (pista de audio)</label>` : ""}
      ${AI.modo === "imagen" || AI.modo === "edicion" ? `<div class="st-campo"><label>Imagen de referencia</label><input type="file" accept="image/*" class="st-in" id="ai-ref"></div>` : ""}
      ${AI.modo === "edicion" ? `<div class="st-campo"><label>Máscara (PNG: zona transparente = se regenera) — opcional</label><input type="file" accept="image/png" class="st-in" id="ai-mask"></div>` : ""}
      <div class="st-fila3"><div class="st-campo"><label>Aspecto</label><select class="st-in" id="ai-asp">${["9:16", "16:9", "1:1", "4:5"].map((a) => `<option ${ST.p?.canvas?.aspect_ratio === a ? "selected" : ""}>${a}</option>`).join("")}</select></div>
        ${AI.tipo === "video" ? `<div class="st-campo"><label>Duración</label><select class="st-in" id="ai-dur">${[4, 5, 8, 10, 12].map((d) => `<option ${d === 8 ? "selected" : ""}>${d}</option>`).join("")}</select></div>` : "<span></span>"}
        <div class="st-campo"><label>Semilla</label><input class="st-in" id="ai-seed" placeholder="auto"></div></div>
      <button class="st-btn cta" style="width:100%;justify-content:center;padding:.7rem" data-ai="generar">${ico("sparkle")} Generar ${AI.tipo}</button>
      <p class="st-nota">${ST.pid && ST.p ? `El resultado se guarda en los medios de «${esc(ST.p.name)}».` : "Abre un proyecto de video para que el resultado vaya directo a sus medios (si no, queda en la biblioteca)."}</p>
      <h5>Proveedores (claves solo en tu equipo)</h5>
      ${Object.entries(prov).map(([k, v]) => `<div class="st-campo"><label>${esc(v.nombre)} <span class="st-dot ${v.clave ? "ok" : ""}"></span></label><div class="st-fila"><input class="st-in" type="password" placeholder="${v.clave ? "•••••••• (guardada)" : "Pega tu clave de API"}" data-ai-clave="${k}"><input class="st-in" placeholder="URL base" value="${esc(v.base)}" data-ai-base="${k}"></div></div>`).join("")}
      <details><summary class="small muted" style="cursor:pointer">Cambiar el modelo de cada perfil</summary>${Object.values(AI.cfg.perfiles).flat().map((p) => `<div class="st-fila" style="margin-top:.35rem"><span class="small">${esc(p.nombre)}</span><div class="st-fila"><select class="st-in" data-ai-pprov="${p.id}">${Object.keys(prov).map((k) => `<option ${p.proveedor === k ? "selected" : ""}>${k}</option>`).join("")}</select><input class="st-in" value="${esc(p.modelo)}" data-ai-pmod="${p.id}"></div></div>`).join("")}</details>
      <button class="st-btn" style="margin-top:.5rem" data-ai="guardar-cfg">${ico("check")} Guardar proveedores</button>
    </aside>
    <section class="st-ia-der"><h4>Historial (prompts y semillas)</h4><div class="st-galeria">${AI.hist.map((h, i) => `<div class="st-gen">${/\.mp4$/.test(h.archivo) ? `<video src="${h.pid ? `/api/studio/proyectos/${h.pid}/archivo/media/${h.archivo}` : `/api/studio/biblioteca/${h.archivo}`}" muted loop onmouseenter="this.play()" onmouseleave="this.pause()"></video>` : `<img src="${h.pid ? `/api/studio/proyectos/${h.pid}/archivo/media/${h.archivo}` : `/api/studio/biblioteca/${h.archivo}`}" loading="lazy">`}
      <div class="tx"><p>${esc(h.prompt)}</p><small class="muted">${esc(h.modelo)} · semilla ${h.seed}</small><div class="row" style="gap:.25rem;margin-top:.3rem"><button class="st-btn" data-ai-reusar="${i}">Reusar</button></div></div></div>`).join("") || `<p class="st-nota">Aquí aparecen tus generaciones. Todo queda con su prompt, modelo y semilla para repetirlo o variarlo.</p>`}</div></section></div>`;
}
document.addEventListener("click", async (ev) => {
  if ($("#studio").hidden || ST.ws !== "ai") return; const t = ev.target;
  const tp = t.closest("[data-ai-tipo]"); if (tp) { AI.tipo = tp.dataset.aiTipo; AI.modo = "texto"; AI.perfil = null; return pintarIA($("#st-ws")); }
  const md = t.closest("[data-ai-modo]"); if (md) { AI.modo = md.dataset.aiModo; if (AI.modo === "dialogo") AI.perfil = "dialogo"; if (AI.modo === "edicion") AI.perfil = "consistente"; return pintarIA($("#st-ws")); }
  const pf = t.closest("[data-ai-perfil]"); if (pf) { AI.perfil = pf.dataset.aiPerfil; await api("/api/studio/ia/config", { method: "PUT", body: { activo: { [AI.tipo]: AI.perfil } } }); $$("[data-ai-perfil]").forEach((x) => x.classList.toggle("on", x === pf)); return; }
  const ru = t.closest("[data-ai-reusar]"); if (ru) { const h = AI.hist[+ru.dataset.aiReusar]; $("#ai-prompt").value = h.prompt; $("#ai-seed").value = h.seed; toast("Prompt y semilla cargados"); return; }
  const b = t.closest("[data-ai]"); if (!b) return;
  if (b.dataset.ai === "guardar-cfg") {
    const proveedores = {}; $$("[data-ai-clave]").forEach((i) => { proveedores[i.dataset.aiClave] = { ...(proveedores[i.dataset.aiClave] || {}), ...(i.value.trim() ? { clave: i.value.trim() } : {}) }; });
    $$("[data-ai-base]").forEach((i) => { proveedores[i.dataset.aiBase] = { ...(proveedores[i.dataset.aiBase] || {}), base: i.value.trim() }; });
    const perfiles = {}; $$("[data-ai-pprov]").forEach((s) => { perfiles[s.dataset.aiPprov] = { proveedor: s.value, modelo: $(`[data-ai-pmod="${s.dataset.aiPprov}"]`).value.trim() }; });
    await api("/api/studio/ia/config", { method: "PUT", body: { proveedores, perfiles } }); toast("Proveedores guardados"); return pintarIA($("#st-ws"));
  }
  if (b.dataset.ai === "generar") {
    const prompt = $("#ai-prompt").value.trim(); if (!prompt) return toast("Escribe el prompt", "err");
    const fd = new FormData(); fd.append("tipo", AI.tipo); fd.append("perfil", AI.perfil); fd.append("prompt", prompt); fd.append("pid", ST.pid && ST.p ? ST.pid : "");
    fd.append("aspecto", $("#ai-asp").value); fd.append("duracion", $("#ai-dur")?.value || "8"); fd.append("seed", $("#ai-seed").value.trim()); fd.append("guion", $("#ai-guion")?.value || "");
    if ($("#ai-ref")?.files[0]) fd.append("imagen", $("#ai-ref").files[0]); if ($("#ai-mask")?.files[0]) fd.append("mascara", $("#ai-mask").files[0]);
    try {
      const j = await api("/api/studio/ia/generar", { method: "POST", body: fd }); ST.jobs.unshift(j); pintarJobs(); toast("Generando… lo ves en Trabajos (arriba)");
      if (AI.modo === "dialogo" && $("#ai-tts")?.checked && ST.pid) {
        const lineas = ($("#ai-guion").value || "").split("\n").map((l) => l.split(":").slice(1).join(":").trim()).filter(Boolean);
        for (const [i, l] of lineas.entries()) { try { await api(`/api/studio/proyectos/${ST.pid}/tts`, { method: "POST", body: { texto: l, voz: i % 2 ? "edge:es-MX-JorgeNeural" : "edge:es-MX-DaliaNeural" } }); } catch (e) { toast(e.message, "err"); break; } }
        toast("Voces del diálogo creadas en tus medios");
      }
    } catch (e) { toast(e.message, "err"); }
  }
});

// ====================================================================== SMART INSIGHT & TEMPLATES
const IN = { d: { ideas: [] }, filtro: "", guion: null, tpls: [] };
const COLS = [["idea", "Ideas"], ["referencia", "Referencias"], ["guion", "Guiones"], ["hook", "Ganchos"]];
async function pintarInsight(el) {
  [IN.d, IN.tpls] = await Promise.all([api("/api/studio/insight"), api("/api/studio/plantillas")]);
  const cats = [...new Set(IN.tpls.flatMap((t) => t.categorias))];
  const grupos = { uso: "Por uso", rol: "Por proyecto / rol", ocasion: "Por ocasión" };
  el.innerHTML = `<div class="st-insight"><aside class="st-ia-izq">
      <h4>${ico("bulb")} Generar guion con IA</h4>
      <div class="st-campo"><label>Idea</label><textarea class="st-in" id="in-idea" rows="3" placeholder="3 errores que cometen los nuevos emprendedores…"></textarea></div>
      <div class="st-fila3"><select class="st-in" id="in-plat">${["TikTok", "Reels", "YouTube Shorts", "YouTube", "LinkedIn"].map((x) => `<option>${x}</option>`).join("")}</select><select class="st-in" id="in-dur">${[15, 30, 45, 60, 90].map((x) => `<option ${x === 30 ? "selected" : ""} value="${x}">${x} s</option>`).join("")}</select><select class="st-in" id="in-tono">${["enérgico", "divertido", "serio", "inspirador", "educativo", "polémico"].map((x) => `<option>${x}</option>`).join("")}</select></div>
      <button class="st-btn cta" style="width:100%;justify-content:center" data-in="guion">${ico("sparkle")} Escribir guion y ganchos</button>
      <div id="in-res" class="st-guion" style="margin-top:.7rem">${IN.guion ? htmlGuion(IN.guion) : ""}</div>
      <h4 style="margin-top:1.2rem">${ico("grid")} Plantillas</h4>
      <div class="st-chips" style="margin-bottom:.5rem"><span class="st-chip ${!IN.filtro ? "on" : ""}" data-in-f="">Todas</span>${Object.entries(grupos).map(([g, n]) => `<span class="muted small" style="width:100%;margin-top:.3rem">${n}</span>${cats.filter((c) => c.startsWith(g + ":")).map((c) => `<span class="st-chip ${IN.filtro === c ? "on" : ""}" data-in-f="${esc(c)}">${esc(c.split(":")[1])}</span>`).join("")}`).join("")}</div>
      <div class="st-grid">${IN.tpls.filter((t) => !IN.filtro || t.categorias.includes(IN.filtro)).map((t) => `<div class="st-tpl" data-st-tpl="${t.id}"><canvas width="240" height="${Math.round(240 * ASPS[t.aspecto][1] / ASPS[t.aspecto][0])}" data-tpl-prev="${t.id}"></canvas><div class="tx"><b>${esc(t.nombre)}</b><small>${t.aspecto} · ${Math.round(t.duracion)} s</small></div></div>`).join("")}</div>
    </aside>
    <section style="overflow:auto"><div class="row" style="padding:.9rem .9rem 0;gap:.4rem"><h4 style="margin:0">Tablero de ideas</h4><span style="flex:1"></span><button class="st-btn" data-in="nota">${ico("plus")} Nota</button><button class="st-btn" data-in="ref">${ico("link")} Referencia</button><button class="st-btn" data-in="hook">${ico("bolt")} Gancho</button></div>
      <div class="st-tablero">${COLS.map(([k, n]) => `<div class="st-col"><h5>${n} <span>${IN.d.ideas.filter((x) => x.tipo === k).length}</span></h5>${IN.d.ideas.filter((x) => x.tipo === k).map((x) => `<div class="st-nota-card"><b>${esc(x.titulo || "")}</b><p>${esc(x.texto || "")}</p>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener" class="small" style="color:var(--naranja)">${esc(x.url.slice(0, 50))}</a>` : ""}
        <div class="acc">${COLS.filter(([c]) => c !== k).map(([c, cn]) => `<button class="st-ib" title="Mover a ${cn}" data-in-mover="${x.id}" data-a="${c}">${cn[0]}</button>`).join("")}${x.guion ? `<button class="st-ib" title="Crear proyecto con este guion" data-in-proy="${x.id}">${ico("film")}</button>` : ""}<button class="st-ib" data-in-borrar="${x.id}">${ico("trash")}</button></div></div>`).join("")}</div>`).join("")}</div></section></div>`;
  dibujarPlantillas(IN.tpls);
}
function htmlGuion(g) {
  return `<div class="st-card-prev" style="border-color:var(--line-2);background:rgba(255,255,255,.03)"><b>${esc(g.titulo)}</b> ${g.ia ? `<span class="pro">IA</span>` : ""}
    <h5>Ganchos (primeros 3 s)</h5><ol style="margin:.2rem 0;padding-left:1.1rem">${g.ganchos.map((h) => `<li>${esc(h)}</li>`).join("")}</ol>
    <p class="st-nota">${esc(g.analisis_gancho || "")}</p>
    <table><tr><th>Tiempo</th><th>Visual</th><th>Voz</th><th>Texto</th></tr>${g.escenas.map((e) => `<tr><td>${esc(e.tiempo)}</td><td>${esc(e.visual)}</td><td>${esc(e.voz)}</td><td>${esc(e.texto_pantalla)}</td></tr>`).join("")}</table>
    <p class="st-nota">🎵 ${esc(g.musica)} · CTA: ${esc(g.cta)}<br>${g.hashtags.map(esc).join(" ")}</p>
    <div class="row" style="gap:.3rem"><button class="st-btn" data-in="guardar-guion">${ico("check")} Al tablero</button><button class="st-btn cta" data-in="proy-guion">${ico("film")} Crear proyecto</button></div></div>`;
}
async function guardarIdeas() { IN.d = await api("/api/studio/insight", { method: "PUT", body: IN.d }); pintarInsight($("#st-ws")); }
async function proyectoDesdeGuion(g) {
  const p = await api("/api/studio/proyectos", { method: "POST", body: { name: g.titulo.slice(0, 80), aspect: "9:16" } });
  const H = p.canvas.height; let t = 0; const txt = p.tracks.find((x) => x.type === "text"); const vid = p.tracks.find((x) => x.type === "video");
  const mk = (ini, dur, extra) => ({ ...studioAPI.nuevoClipJ(null, ini, dur), ...extra });
  txt.clips.push(mk(0, 3, { asset_id: undefined, text: { content: g.ganchos[0] || g.titulo, font: "Arial Black", size: 92, color: "#FFFFFF", stroke: 0, background: "#FF2D55", bold: true, uppercase: true, animation: "pop" }, transform: { x: 0, y: -H * 0.28, scale: 1, rotation: 0, opacity: 1 } }));
  for (const e of g.escenas) { const m = String(e.tiempo).match(/(\d+)\D+(\d+)/); const d = m ? Math.max(1, +m[2] - +m[1]) : 4;
    vid.clips.push(mk(t, d, { placeholder: true, fit: "cover" })); if (e.texto_pantalla) txt.clips.push(mk(t + (t ? 0 : 3), Math.max(1, d - (t ? 0 : 3)), { text: { content: e.texto_pantalla, font: "Arial Black", size: 70, color: "#FFFFFF", stroke: 6, stroke_color: "#000000", bold: true, animation: "fundido" }, transform: { x: 0, y: H * 0.18, scale: 1, rotation: 0, opacity: 1 } }));
    (p.markers = p.markers || []).push({ id: "m" + t, t, nombre: e.visual.slice(0, 40) }); t += d; }
  await api(`/api/studio/proyectos/${p.project_id}`, { method: "PUT", body: { tracks: p.tracks, markers: p.markers } });
  toast("Proyecto creado: arrastra tus clips a los huecos"); location.hash = `#/studio/${p.project_id}`;
}
document.addEventListener("click", async (ev) => {
  if ($("#studio").hidden || ST.ws !== "insight") return; const t = ev.target;
  const f = t.closest("[data-in-f]"); if (f) { IN.filtro = f.dataset.inF; return pintarInsight($("#st-ws")); }
  const mv = t.closest("[data-in-mover]"); if (mv) { IN.d.ideas.find((x) => x.id === mv.dataset.inMover).tipo = mv.dataset.a; return guardarIdeas(); }
  const bo = t.closest("[data-in-borrar]"); if (bo) { IN.d.ideas = IN.d.ideas.filter((x) => x.id !== bo.dataset.inBorrar); return guardarIdeas(); }
  const pr = t.closest("[data-in-proy]"); if (pr) { return proyectoDesdeGuion(IN.d.ideas.find((x) => x.id === pr.dataset.inProy).guion); }
  const b = t.closest("[data-in]"); if (!b) return; const a = b.dataset.in;
  try {
    if (a === "guion") { const idea = $("#in-idea").value.trim(); if (!idea) return toast("Escribe la idea", "err"); b.disabled = true; b.innerHTML = `<span class="spinner"></span> Escribiendo…`;
      IN.guion = await api("/api/studio/insight/guion", { method: "POST", body: { idea, plataforma: $("#in-plat").value, duracion: +$("#in-dur").value, tono: $("#in-tono").value } }); $("#in-res").innerHTML = htmlGuion(IN.guion); b.disabled = false; b.innerHTML = `${ico("sparkle")} Escribir guion y ganchos`; }
    if (a === "guardar-guion" && IN.guion) { IN.d.ideas.unshift({ id: "i" + Date.now(), tipo: "guion", titulo: IN.guion.titulo, texto: IN.guion.escenas.map((e) => `${e.tiempo}: ${e.voz}`).join("\n"), guion: IN.guion, fecha: Date.now() / 1000 });
      IN.guion.ganchos.forEach((h) => IN.d.ideas.unshift({ id: "h" + Math.random().toString(36).slice(2, 8), tipo: "hook", titulo: "Gancho", texto: h })); await guardarIdeas(); toast("Guardado en el tablero"); }
    if (a === "proy-guion" && IN.guion) await proyectoDesdeGuion(IN.guion);
    if (a === "nota" || a === "ref" || a === "hook") { const titulo = await pedirTexto(a === "ref" ? "Título de la referencia" : a === "hook" ? "Gancho" : "Título de la idea", ""); if (!titulo) return;
      const url = a === "ref" ? (prompt("Link (opcional)") || "") : ""; const texto = a === "hook" ? titulo : (prompt("Notas (opcional)") || "");
      IN.d.ideas.unshift({ id: "i" + Date.now(), tipo: a === "nota" ? "idea" : a === "ref" ? "referencia" : "hook", titulo: a === "hook" ? "Gancho" : titulo, texto, url, fecha: Date.now() / 1000 }); await guardarIdeas(); }
  } catch (e) { toast(e.message, "err"); b.disabled = false; }
});

// ---------------------------------------------------------------------- plantillas (vista previa y uso)
function dibujarPlantillas(tpls) {
  for (const t of tpls) for (const cv of document.querySelectorAll(`[data-tpl-prev="${t.id}"]`)) {
    const x = cv.getContext("2d"); const [W, H] = ASPS[t.aspecto]; const k = cv.width / W; x.fillStyle = t.fondo; x.fillRect(0, 0, cv.width, cv.height);
    x.strokeStyle = "rgba(255,255,255,.18)"; x.setLineDash([6, 5]); x.strokeRect(8, 8, cv.width - 16, cv.height - 16); x.setLineDash([]);
    for (const [txt, , , y, color] of t.textos.slice(0, 3)) { const s = txt.replace(/\{\{(\w+)\}\}/g, (_, n) => n.toUpperCase()); x.font = `900 ${Math.min(30, 300 / Math.max(6, s.length))}px "Arial Black", sans-serif`; x.textAlign = "center"; x.fillStyle = color; x.strokeStyle = "#000"; x.lineWidth = 3; x.strokeText(s, cv.width / 2, cv.height / 2 + y * k * H / 1920); x.fillText(s, cv.width / 2, cv.height / 2 + y * k * H / 1920); }
  }
}
window.dibujarPlantillas = dibujarPlantillas;
async function usarPlantilla(id) {
  const t = (IN.tpls.length ? IN.tpls : await api("/api/studio/plantillas")).find((x) => x.id === id); if (!t) return;
  const m = modal(`<h3><span class="row" style="gap:.5rem">${ico("grid")} ${esc(t.nombre)}</span></h3><p class="muted small">${t.aspecto} · ${t.slots} huecos para tus medios · ${Math.round(t.duracion)} s</p>
    ${t.placeholders.map((p) => `<div class="st-campo"><label>${esc(p)}</label><input class="st-in" data-ph="${esc(p)}" placeholder="${esc(p)}"></div>`).join("")}
    <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="tp-ok">Usar plantilla</button></div>`);
  $("#tp-ok", m.el).onclick = async () => { const valores = {}; $$("[data-ph]", m.el).forEach((i) => { valores[i.dataset.ph] = i.value.trim(); });
    const p = await api("/api/studio/proyectos", { method: "POST", body: { name: t.nombre, template_id: id, valores } }); m.cerrar(); toast("Proyecto creado: arrastra tus medios a los huecos rayados"); location.hash = `#/studio/${p.project_id}`; };
}
window.usarPlantilla = usarPlantilla;
})();
