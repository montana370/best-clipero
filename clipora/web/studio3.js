/* Clipora Studio v3.1 — funciones pro del editor (tipo CapCut):
   recorte/máscaras/retoque, color pro (HSL, curvas, ruedas, LUT con intensidad, igualar color, automático),
   seguimiento de movimiento, reencuadre automático, clips compuestos, vínculos, separar audio, escenas,
   audio pro (balance, canales, aislar voz, cambiador de voz, keyframes de volumen), voz en off con cuenta
   regresiva, teleprompter, stickers, kit de marca y fuentes, biblioteca generada, subtítulos importados /
   bilingües / edición por texto / muletillas, textos pro (brillo, 3D, curvo, burbuja, contador), lienzo
   (color, desenfoque, imagen), comentarios con marca de tiempo, guion a video y video largo a cortos. */
"use strict";
(() => {
const U = window.STU;
const { ST, cambio, cambioSuave, tocado, clipDe, pistaDe, asset, dibujar, pintarTL, pintarInsp, pintarPanelIzq, opServidor, guardarYa, subirArchivos,
  nuevaPista, acomodar, agregarAlTimeline, agregarTexto, kfVal, kfOn, srcT, durProy, irA, pausar, rango, objetivo, EFECTO_NOM, EFECTO_CAT, FILTRO_NOM,
  FUENTES, nuevoClipJ, magnetizar, mezclarAssets, uidJ, tcCorto, cambioVelocidad, dibujarCurva, dibujarTexto, ajustarLienzo, ASPS } = U;

const HSL = [["rojo", "#ff3b3b"], ["naranja", "#ff8a1f"], ["amarillo", "#ffd52e"], ["verde", "#3ddc84"], ["cian", "#2ee6e6"], ["azul", "#3d7bff"], ["morado", "#a970ff"], ["magenta", "#ff3ddb"]];
const VOCES_FX = { "": "Sin efecto", grave: "Voz grave", ardilla: "Ardilla (chipmunk)", monstruo: "Monstruo", eco: "Eco", megafono: "Megáfono", radio: "Radio", telefono: "Teléfono", robot: "Robot", susurro: "Susurro", coro: "Coro", vibrato: "Vibrato", estadio: "Estadio" };
const MASCARAS = [["ninguna", "Ninguna"], ["lineal", "Horizontal"], ["espejo", "Espejo"], ["circulo", "Círculo"], ["rectangulo", "Rectángulo"], ["corazon", "Corazón"], ["estrella", "Estrella"]];
const STICKERS = ["🔥", "😂", "😱", "❤️", "💯", "✨", "👀", "🚀", "💰", "🎉", "⭐", "👉", "👈", "👆", "👇", "✅", "❌", "⚡", "🎯", "😎", "🥳", "👑", "💥", "🤯", "😍", "🙌", "👏", "💪", "🤔", "😭", "🙏", "📌", "📣", "🎵", "🎬", "📸", "💡", "⏰", "🛒", "🎁", "➡️", "⬅️", "⬆️", "⬇️", "↗️", "🔄", "‼️", "❓", "🆕", "🆓"];
const BOTONES = [["suscribete", "SUSCRÍBETE 🔔", "#E3163F", "#FFFFFF"], ["like", "👍 ME GUSTA", "#2E9BFF", "#FFFFFF"], ["sigueme", "SÍGUEME ➜", "#111111", "#FFD52E"], ["comparte", "↗ COMPARTE", "#3DDC84", "#0B1A10"], ["comenta", "💬 COMENTA", "#A970FF", "#FFFFFF"], ["link", "🔗 LINK EN BIO", "#FFFFFF", "#111111"], ["nuevo", "NUEVO", "#FFD52E", "#111111"], ["oferta", "-50% OFERTA", "#FF2D2D", "#FFFFFF"]];
const TEXTO_PRO = [
  { n: "3D", t: "3D TEXTO", extra: { estilo3d: true, color3d: "#B3261E", stroke: 0, uppercase: true, size: 110, color: "#FFE81A" } },
  { n: "Neón", t: "NEÓN", extra: { glow: "#FF3DDB", glow_size: 10, stroke: 2, stroke_color: "#FFFFFF", color: "#FFFFFF", size: 100 } },
  { n: "Cine", t: "UNA HISTORIA", extra: { font: "Georgia", spacing: 18, uppercase: true, stroke: 0, shadow: 4, size: 70, animation: "fundido" } },
  { n: "Redes", t: "@tucuenta", extra: { background: "#FFFFFF", color: "#111111", size: 60, animation: "deslizar" } },
  { n: "Contador", t: "0", extra: { counter: { from: 0, to: 1000, prefix: "", suffix: "", decimals: 0 }, size: 140, color: "#FFFFFF", stroke: 6 } },
  { n: "Curvo", t: "TEXTO CURVO", extra: { curva: 420, size: 72, uppercase: true, stroke: 5 } },
  { n: "Burbuja", t: "¡Hola! 👋", extra: { burbuja: true, burbuja_color: "#FFFFFF", color: "#111111", stroke: 0, size: 70 } },
  { n: "Etiqueta", t: "PASO 1", extra: { background: "#FF8A1F", color: "#FFFFFF", size: 64, uppercase: true } },
];
ST.colorTab = ST.colorTab || "basico"; ST.hslCanal = ST.hslCanal || "rojo"; ST.curvaCanal = ST.curvaCanal || "master"; ST.palSel = ST.palSel || new Set();
ST.magnetica = ST.magnetica ?? true;
let MARCA = null;

// ====================================================================== fuentes propias (kit de marca)
async function cargarMarca() {
  try { MARCA = await api("/api/studio/marca"); } catch { MARCA = { logos: [], paletas: [], fuentes: [] }; }
  for (const f of MARCA.fuentes || []) {
    if (!FUENTES.includes(f.familia)) FUENTES.push(f.familia);
    if (![...document.fonts].some((x) => x.family === f.familia)) { try { const ff = new FontFace(f.familia, `url(${f.url})`); await ff.load(); document.fonts.add(ff); } catch { /* fuente dañada */ } }
  }
  return MARCA;
}
cargarMarca();

// ====================================================================== inspector: pestañas nuevas
function tabs(c, a, tr, base) {
  if (c.text) return [...base, ["estilo", "Estilo pro"], ["seguir", "Seguimiento"]];
  if (c.effect) return c.effect.name === "mosaico" ? [...base, ["seguir", "Seguimiento"]] : base;
  if (tr.type === "audio") return base;
  const i = base.findIndex(([k]) => k === "color");
  const out = [...base]; out.splice(i + 1, 0, ["recorte", "Recorte"], ["mascara", "Máscara"], ["retoque", "Retoque"]);
  return [...out, ["seguir", "Seguimiento"]];
}
const sl = (lbl, path, min, max, step, val, fmt) => rango(lbl, path, min, max, step, val ?? 0, null, fmt || ((x) => (+x).toFixed(2)));
const kfBtn = (c, prop) => `<button class="st-kf ${kfOn(c, prop) ? "on" : ""}" data-sx-kf="${prop}" title="Keyframe en el cabezal">${ico("diamond")}</button>`;
function cuerpo(tab, c, a, tr) {
  if (tab === "color" && !c.text && !c.effect) return colorPro(c, c.color_grading || {}, "color_grading");
  if (tab === "efecto" && c.effect?.name === "ajuste") return `<p class="st-nota">Capa de ajuste: el color se aplica a todo lo que está debajo mientras dure este clip.</p>` + colorPro(c, c.color_grading || {}, "color_grading", true);
  if (tab === "efecto" && c.effect?.name === "mosaico") { const e = c.effect;
    return `<h5 style="margin-top:0">Mosaico / censura</h5><div class="st-filtros">${[["pixel", "Pixelado"], ["blur", "Desenfoque"], ["negro", "Barra negra"]].map(([k, n]) => `<button data-sx-mos="${k}" class="${(e.style || "pixel") === k ? "on" : ""}">${n}</button>`).join("")}</div>
      ${sl("Intensidad", "effect.intensity", 0.05, 1, 0.01, e.intensity ?? 0.6)}${sl("Ancho", "effect.w", 20, ST.p.canvas.width, 1, e.w || 300, (x) => x)}${sl("Alto", "effect.h", 20, ST.p.canvas.height, 1, e.h || 300, (x) => x)}
      ${sl("X", "transform.x", -ST.p.canvas.width / 2, ST.p.canvas.width / 2, 1, c.transform.x || 0, (x) => x)}${sl("Y", "transform.y", -ST.p.canvas.height / 2, ST.p.canvas.height / 2, 1, c.transform.y || 0, (x) => x)}
      <p class="st-nota">Arrástralo en el visor o usa «Seguimiento» para que siga una cara u objeto.</p>`; }
  if (tab === "recorte") { const ck = c.chroma_key || {};
    return `<h5 style="margin-top:0">Chroma Key</h5><label class="st-check"><input type="checkbox" data-kc="chroma_key.enabled" ${ck.enabled ? "checked" : ""}> Quitar un color (pantalla verde/azul)</label>
      ${ck.enabled ? `<div class="row" style="gap:.4rem;align-items:center"><input type="color" class="st-in" style="height:2rem;width:3rem;padding:.1rem" data-k="chroma_key.color" value="${ck.color || "#00ff00"}"><button class="st-btn" data-sx="gotero">${ico("search")} Selector de color</button></div>
        ${sl("Intensidad", "chroma_key.similarity", 0.01, 0.8, 0.01, ck.similarity ?? 0.3)}${sl("Suavizado", "chroma_key.blend", 0, 0.5, 0.01, ck.blend ?? 0.1)}${sl("Sombra (despill)", "chroma_key.shadow", 0, 1, 0.01, ck.shadow ?? 0)}` : ""}
      <h5>Recorte automático (IA)</h5><p class="st-nota">Quita el fondo sin pantalla verde (personas y objetos).</p><button class="st-btn" data-st="ia-quitar-fondo">${ico("person")} Quitar fondo con IA</button>
      <h5>Recorte personalizado</h5><p class="st-nota">Para imágenes: «Abrir en Design Studio» y usa el pincel / borrador. Para video: combina una <b>Máscara</b> con Chroma Key.</p><button class="st-btn" data-sx="abrir-diseno">${ico("brush")} Abrir en Design Studio</button>`; }
  if (tab === "mascara") { const m = c.mask || {};
    return `<h5 style="margin-top:0">Forma</h5><div class="st-filtros">${MASCARAS.map(([k, n]) => `<button data-sx-mask="${k}" class="${(m.shape || "ninguna") === k ? "on" : ""}">${n}</button>`).join("")}</div>
      ${m.shape && m.shape !== "ninguna" ? `${sl("Posición X", "mask.x", -0.6, 0.6, 0.005, m.x || 0)}${sl("Posición Y", "mask.y", -0.6, 0.6, 0.005, m.y || 0)}${sl("Ancho", "mask.w", 0.02, 1.5, 0.005, m.w ?? 0.6)}${sl("Alto", "mask.h", 0.02, 1.5, 0.005, m.h ?? 0.6)}
        ${sl("Rotación", "mask.rotation", -180, 180, 1, m.rotation || 0, (x) => `${x}°`)}${m.shape === "rectangulo" ? sl("Esquinas", "mask.round", 0, 1, 0.01, m.round || 0) : ""}${sl("Difuminado", "mask.feather", 0, 1, 0.01, m.feather || 0)}
        <label class="st-check"><input type="checkbox" data-kc="mask.invert" ${m.invert ? "checked" : ""}> Invertir máscara</label>` : `<p class="st-nota">Elige una forma para mostrar solo una parte del clip.</p>`}`; }
  if (tab === "retoque") { const r = c.retouch || {};
    return `<h5 style="margin-top:0">Rostro</h5>${sl("Suavizar piel", "retouch.suavizar", 0, 1, 0.01, r.suavizar || 0)}${sl("Iluminar", "retouch.iluminar", 0, 1, 0.01, r.iluminar || 0)}
      <p class="st-nota">Suavizar piel usa un filtro bilateral (conserva bordes) y se ve exacto en el render. <b>Blanquear dientes, ojos, quitar ojeras, moldear nariz/mandíbula, maquillaje virtual y estilizar el cuerpo</b> necesitan modelos de malla facial y corporal que no corren en este equipo, así que no están incluidos.</p>`; }
  if (tab === "seguir") return `<h5 style="margin-top:0">Seguimiento de movimiento</h5><p class="st-nota">Fija este ${c.text ? "texto" : c.effect ? "mosaico" : "clip"} a un objeto que se mueve en el video de abajo (cara, producto, persona).</p>
      <ol class="st-nota" style="padding-left:1rem"><li>Pon el cabezal donde empieza el objeto.</li><li>Toca «Marcar el objeto» y dibuja un recuadro sobre él en el visor.</li><li>Se crean keyframes de posición para todo el clip.</li></ol>
      <button class="st-btn cta" data-sx="seguir">${ico("search")} Marcar el objeto</button>
      <label class="st-check"><input type="checkbox" id="sx-seg-escala"> Seguir también el tamaño (distancia)</label>
      ${Object.keys(c.keyframes || {}).length ? `<button class="st-btn" style="margin-top:.4rem" data-sx="quitar-seguimiento">${ico("x")} Quitar seguimiento</button>` : ""}`;
  if (tab === "estilo" && c.text) { const x = c.text;
    return `<h5 style="margin-top:0">Alineación y espaciado</h5><div class="st-filtros">${[["left", "Izquierda"], ["center", "Centro"], ["right", "Derecha"]].map(([k, n]) => `<button data-sx-align="${k}" class="${(x.align || "center") === k ? "on" : ""}">${n}</button>`).join("")}</div>
      ${sl("Espaciado", "text.spacing", -10, 60, 1, x.spacing || 0, (v) => v)}
      <h5>Brillo (glow)</h5><label class="st-check"><input type="checkbox" data-sx-on="glow" ${x.glow ? "checked" : ""}> Activar</label>${x.glow ? `<input type="color" class="st-in" style="height:2rem;padding:.1rem" data-k="text.glow" value="${x.glow}">${sl("Tamaño", "text.glow_size", 1, 30, 1, x.glow_size || 8, (v) => v)}` : ""}
      <h5>3D</h5><label class="st-check"><input type="checkbox" data-kc="text.estilo3d" ${x.estilo3d ? "checked" : ""}> Texto 3D (extrusión)</label>${x.estilo3d ? `<input type="color" class="st-in" style="height:2rem;padding:.1rem" data-k="text.color3d" value="${x.color3d || "#7A1E00"}">` : ""}
      <h5>Texto curvo</h5>${sl("Curvatura", "text.curva", -900, 900, 10, x.curva || 0, (v) => v)}<p class="st-nota">0 = recto. Los textos curvos y las burbujas se convierten en imagen al exportar.</p>
      <h5>Burbuja de diálogo</h5><label class="st-check"><input type="checkbox" data-kc="text.burbuja" ${x.burbuja ? "checked" : ""}> Burbuja</label>${x.burbuja ? `<input type="color" class="st-in" style="height:2rem;padding:.1rem" data-k="text.burbuja_color" value="${x.burbuja_color || "#ffffff"}">` : ""}
      <h5>Contador</h5><label class="st-check"><input type="checkbox" data-sx-on="counter" ${x.counter ? "checked" : ""}> Número animado</label>
      ${x.counter ? `<div class="st-fila"><input class="st-in" type="number" data-k="text.counter.from" value="${x.counter.from ?? 0}" title="Desde"><input class="st-in" type="number" data-k="text.counter.to" value="${x.counter.to ?? 100}" title="Hasta"></div>
        <div class="st-fila3" style="margin-top:.3rem"><input class="st-in" data-k="text.counter.prefix" value="${esc(x.counter.prefix || "")}" placeholder="Prefijo ($)"><input class="st-in" data-k="text.counter.suffix" value="${esc(x.counter.suffix || "")}" placeholder="Sufijo (%)"><input class="st-in" type="number" data-k="text.counter.decimals" value="${x.counter.decimals || 0}" title="Decimales"></div>` : ""}
      <h5>Plantillas de texto</h5><div class="st-chips">${TEXTO_PRO.map((p, i) => `<span class="st-chip" data-sx-tpro="${i}">${esc(p.n)}</span>`).join("")}</div>
      ${(MARCA?.fuentes || []).length ? `<h5>Fuentes de tu marca</h5><div class="st-chips">${MARCA.fuentes.map((f) => `<span class="st-chip" data-sx-fuente="${esc(f.familia)}" style="font-family:'${esc(f.familia)}'">${esc(f.familia)}</span>`).join("")}</div>` : ""}
      ${(MARCA?.paletas || []).length ? `<h5>Colores de tu marca</h5><div class="st-swatches">${MARCA.paletas.flat().map((col) => `<button style="background:${col}" data-sx-col="${col}" title="${col}"></button>`).join("")}</div>` : ""}`; }
  return null;
}
function extra(tab, c, a, tr) {
  if (tab === "basico" && !c.text && !c.effect) { const ai = c.ai_filters || {};
    return `<div class="st-sec"><h5 style="margin-top:0">Acciones rápidas</h5><div class="row" style="gap:.3rem;flex-wrap:wrap"><button class="st-btn" data-sx="rot90">↻ Rotar 90°</button><button class="st-btn" data-sx="rot-90">↺ −90°</button></div>
      <h5>Estabilización</h5><select class="st-in" data-k="ai_filters.stabilize">${[["", "Apagada"], ["minimo", "Mínimo"], ["recomendado", "Recomendado"], ["mas", "Más estable"]].map(([k, n]) => `<option value="${k}" ${String(ai.stabilize || "") === k || (ai.stabilize === true && k === "recomendado") ? "selected" : ""}>${n}</option>`).join("")}</select>
      ${sl("Desenfoque de movimiento", "ai_filters.motion_blur", 0, 1, 0.01, ai.motion_blur || 0)}${sl("Reducir ruido de imagen", "ai_filters.denoise", 0, 1, 0.01, ai.denoise || 0)}
      <label class="st-check"><input type="checkbox" data-kc="ai_filters.deflicker" ${ai.deflicker ? "checked" : ""}> Quitar parpadeo (luces que titilan)</label>
      <h5>Reiluminar (Relight)</h5><select class="st-in" data-k="ai_filters.relight">${[["", "Apagado"], ["facial", "Facial"], ["ambiental", "Ambiental"], ["creativa", "Creativa"]].map(([k, n]) => `<option value="${k}" ${(ai.relight || "") === k ? "selected" : ""}>${n}</option>`).join("")}</select>
      <h5>Reencuadre automático</h5><p class="st-nota">Sigue la cara (o lo que se mueve) para pasar un video horizontal a vertical.</p>
      <div class="row" style="gap:.3rem"><select class="st-in" id="sx-ref-vel" style="width:auto"><option value="0.25">Seguimiento rápido</option><option value="0.5" selected>Normal</option><option value="1">Suave</option></select><button class="st-btn" data-sx="reencuadre">${ico("face")} Reencuadrar</button></div></div>`; }
  if (tab === "audio") { const ai = c.ai_filters || {};
    return `<div class="st-sec"><h5 style="margin-top:0">Más audio</h5>
      <div class="st-range"><span>Volumen kf</span><span class="muted small">keyframe en el cabezal</span><span></span>${kfBtn(c, "volume")}</div>
      ${sl("Balance I/D", "balance", -1, 1, 0.01, c.balance || 0)}
      <label class="st-check"><input type="checkbox" data-kc="normalize" ${c.normalize ? "checked" : ""}> Normalizar sonoridad (−16 LUFS)</label>
      <div class="st-campo"><label>Relleno de canales</label><select class="st-in" data-k="channel">${[["", "Estéreo normal"], ["izq", "Usar el izquierdo en ambos"], ["der", "Usar el derecho en ambos"], ["mono", "Mono"]].map(([k, n]) => `<option value="${k}" ${(c.channel || "") === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="st-campo"><label>Aislamiento vocal</label><select class="st-in" data-k="ai_filters.vocal">${[["", "Normal"], ["aislar", "Solo la voz (rápido)"], ["quitar", "Quitar la voz (karaoke)"]].map(([k, n]) => `<option value="${k}" ${(ai.vocal || "") === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <button class="st-btn" data-sx="separar-voz">${ico("mic")} Separar voz y música en 2 pistas (IA)</button>
      <div class="st-campo" style="margin-top:.5rem"><label>Cambiador de voz</label><select class="st-in" data-k="voice_changer">${Object.entries(VOCES_FX).map(([k, n]) => `<option value="${k}" ${(c.voice_changer || "") === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <p class="st-nota">«Voz a canción» y el comprobador de derechos de autor necesitan servicios en la nube que no están incluidos.</p></div>`; }
  if (tab === "anim" && Object.keys(c.keyframes || {}).length) {
    const eases = Object.values(c.keyframes).flat().map((k) => k.ease || "lineal"); const e = eases.every((x) => x === eases[0]) ? eases[0] : "";
    return `<div class="st-sec"><h5 style="margin-top:0">Curva de los keyframes</h5><div class="st-filtros">${[["lineal", "Lineal"], ["in", "Ease In"], ["out", "Ease Out"], ["inout", "Ease In-Out (Bézier)"]].map(([k, n]) => `<button data-sx-ease="${k}" class="${e === k ? "on" : ""}">${n}</button>`).join("")}</div></div>`; }
  if (tab === "efecto" && c.effect && !["ajuste", "mosaico"].includes(c.effect.name)) return `<div class="st-sec"><h5 style="margin-top:0">Más efectos</h5><div class="st-filtros">${Object.entries(EFECTO_NOM).filter(([k]) => !["ajuste", "mosaico"].includes(k)).map(([k, n]) => `<button data-efecto-set="${k}" class="${c.effect.name === k ? "on" : ""}">${n}</button>`).join("")}</div></div>`;
  if (tab === "ia" && !c.text && !c.effect) return `<div class="st-sec"><h5 style="margin-top:0">Efectos en este clip</h5><div class="st-chips">${Object.entries(EFECTO_NOM).filter(([k]) => !["ajuste", "mosaico"].includes(k)).map(([k, n]) => `<span class="st-chip ${(c.effects || []).some((e) => e.name === k) ? "on" : ""}" data-sx-clipfx="${k}">${n}</span>`).join("")}</div>
    <p class="st-nota">Se aplican solo a este clip (no a toda la pista).</p></div>`;
  return "";
}
function colorPro(c, cg, base, esAjuste = false) {
  const t = ST.colorTab; const p = (k) => `${base}.${k}`;
  let h = `<div class="st-insp-tabs">${[["basico", "Básico"], ["hsl", "HSL"], ["curvas", "Curvas"], ["ruedas", "Ruedas"], ["lut", "LUT y filtros"], ["auto", "Auto / igualar"]].map(([k, n]) => `<button class="${t === k ? "on" : ""}" data-sx-ctab="${k}">${n}</button>`).join("")}</div>`;
  if (t === "basico") {
    const r = (lbl, k, mn = -1, mx = 1) => `<div class="st-range"><span>${lbl}</span><input type="range" min="${mn}" max="${mx}" step="0.01" value="${cg[k] || 0}" data-k="${p(k)}"><output data-o="${p(k)}">${(+(cg[k] || 0)).toFixed(2)}</output>${!esAjuste && ["exposure", "contrast", "saturation"].includes(k) ? kfBtn(c, k) : "<span></span>"}</div>`;
    h += r("Temperatura", "temperature") + r("Matiz", "tint") + r("Saturación", "saturation") + r("Brillo", "brightness") + r("Exposición", "exposure") + r("Contraste", "contrast") +
      r("Altas luces", "highlights") + r("Sombras", "shadows") + r("Blancos", "whites") + r("Negros", "blacks") + r("Iluminación", "brightness") +
      r("Nitidez", "sharpness", 0, 1) + r("Claridad", "clarity") + r("Grano", "grain", 0, 1) + r("Desvanecer", "fade", 0, 1) + r("Viñeta", "vignette", 0, 1);
    h += `<button class="st-btn" data-sx="color-reset">Restablecer</button>`;
  } else if (t === "hsl") {
    const ch = ST.hslCanal; const z = (cg.hsl || {})[ch] || {};
    h += `<div class="st-swatches" style="margin-bottom:.5rem">${HSL.map(([k, col]) => `<button style="background:${col};${ch === k ? "outline:2px solid #fff;outline-offset:2px" : ""}" data-sx-hsl="${k}" title="${k}"></button>`).join("")}</div>
      ${sl("Tono", p(`hsl.${ch}.h`), -1, 1, 0.01, z.h || 0)}${sl("Saturación", p(`hsl.${ch}.s`), -1, 1, 0.01, z.s || 0)}${sl("Luminancia", p(`hsl.${ch}.l`), -1, 1, 0.01, z.l || 0)}
      <p class="st-nota">El HSL por canal se aplica exacto al exportar; el visor lo muestra aproximado.</p>`;
  } else if (t === "curvas") {
    h += `<div class="st-chips" style="margin-bottom:.4rem">${[["master", "RGB", "#fff"], ["r", "Rojo", "#ff5050"], ["g", "Verde", "#50ff80"], ["b", "Azul", "#5aa9ff"]].map(([k, n, col]) => `<span class="st-chip ${ST.curvaCanal === k ? "on" : ""}" data-sx-curva="${k}" style="color:${col}">${n}</span>`).join("")}</div>
      <canvas id="sx-curva" width="260" height="260" style="width:100%;background:#0b0809;border-radius:.5rem;cursor:crosshair;touch-action:none"></canvas>
      <p class="st-nota">Arrastra los puntos; doble clic agrega o quita un punto.</p><button class="st-btn" data-sx="curva-reset">Restablecer curva</button>`;
  } else if (t === "ruedas") {
    const wl = cg.wheels || {};
    for (const [z, n] of [["shadows", "Sombras"], ["midtones", "Medios tonos"], ["highlights", "Altas luces"], ["offset", "Compensación"]]) {
      const v = wl[z] || {}; const col = `rgb(${128 + (v.r || 0) * 127},${128 + (v.g || 0) * 127},${128 + (v.b || 0) * 127})`;
      h += `<h5 style="display:flex;align-items:center;gap:.4rem"><span style="width:.9rem;height:.9rem;border-radius:50%;background:${col};display:inline-block"></span>${n}</h5>${sl("Rojo", p(`wheels.${z}.r`), -1, 1, 0.01, v.r || 0)}${sl("Verde", p(`wheels.${z}.g`), -1, 1, 0.01, v.g || 0)}${sl("Azul", p(`wheels.${z}.b`), -1, 1, 0.01, v.b || 0)}`;
    }
  } else if (t === "lut") {
    h += `<h5 style="margin-top:0">LUT 3D (.cube)</h5><select class="st-in" data-lut-sel><option value="">Sin LUT</option>${ST.p.assets.filter((x) => x.type === "lut").map((x) => `<option value="${x.id}" ${cg.lut === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
      ${sl("Intensidad LUT", p("lut_intensity"), 0, 1, 0.01, cg.lut_intensity ?? 1)}<label class="st-btn" style="margin-top:.3rem">${ico("upload")} Importar LUT<input type="file" accept=".cube" hidden data-subir="lut"></label>
      <h5>Filtros</h5><div class="st-filtros">${Object.entries(FILTRO_NOM).map(([k, n]) => `<button data-sx-filtro="${k}" class="${(cg.filter || "normal") === k ? "on" : ""}">${n}</button>`).join("")}</div>
      ${sl("Intensidad del filtro", p("filter_intensity"), 0, 1, 0.01, cg.filter_intensity ?? 1)}`;
  } else if (t === "auto") {
    const otros = ST.p.tracks.filter((x) => x.type === "video").flatMap((x) => x.clips).filter((x) => x.id !== c.id && asset(x.asset_id) && asset(x.asset_id).type !== "audio");
    h += `<h5 style="margin-top:0">Ajuste automático</h5><p class="st-nota">Corrige exposición, contraste, balance de blancos y saturación en un clic (según el cuadro del cabezal).</p><button class="st-btn cta" data-sx="color-auto" ${esAjuste ? "disabled" : ""}>${ico("sparkle")} Corregir color</button>
      <h5>Igualar color (Color Match)</h5>${esAjuste ? `<p class="st-nota">Disponible en clips de video.</p>` : `<select class="st-in" id="sx-ref">${otros.map((x) => `<option value="${x.id}">${esc(asset(x.asset_id).name)} · ${tcCorto(x.timeline_start)}</option>`).join("") || "<option value=''>No hay otros clips</option>"}</select>
      <button class="st-btn" style="margin-top:.35rem" data-sx="color-match">${ico("palette")} Igualar a este clip</button>${cg.match ? `<button class="st-btn" style="margin-top:.35rem" data-sx="match-quitar">Quitar igualado</button>` : ""}`}
      <h5>Capa de ajuste</h5><p class="st-nota">Para corregir varios clips a la vez: Efectos › «Capa de ajuste».</p>`;
  }
  return h;
}
function despuesInsp(tab, c) {
  if (tab === "vel") curvaVelocidadInteractiva(c);
  if ((tab === "color" || (tab === "efecto" && c.effect?.name === "ajuste")) && ST.colorTab === "curvas") editorCurvas(c);
}

// ---------------------------------------------------------------------- editor de curvas de color
function editorCurvas(c) {
  const cv = $("#sx-curva"); if (!cv) return; const x = cv.getContext("2d"); const ch = ST.curvaCanal;
  const pts = () => { c.color_grading = c.color_grading || {}; c.color_grading.curves = c.color_grading.curves || {}; return (c.color_grading.curves[ch] = c.color_grading.curves[ch] || [[0, 0], [1, 1]]); };
  const col = { master: "#ffffff", r: "#ff5050", g: "#50ff80", b: "#5aa9ff" }[ch];
  const pintar = () => { const W = cv.width, H = cv.height; x.clearRect(0, 0, W, H); x.strokeStyle = "rgba(255,255,255,.1)";
    for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(W * i / 4, 0); x.lineTo(W * i / 4, H); x.moveTo(0, H * i / 4); x.lineTo(W, H * i / 4); x.stroke(); }
    const ps = [...pts()].sort((a, b) => a[0] - b[0]); x.strokeStyle = col; x.lineWidth = 2; x.beginPath(); ps.forEach(([a, b], i) => i ? x.lineTo(a * W, (1 - b) * H) : x.moveTo(a * W, (1 - b) * H)); x.stroke();
    x.fillStyle = col; ps.forEach(([a, b]) => { x.beginPath(); x.arc(a * W, (1 - b) * H, 5, 0, 7); x.fill(); }); };
  pintar();
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)]; };
  cv.onpointerdown = (e) => { const [a, b] = pos(e); const ps = pts(); let i = ps.findIndex(([px, py]) => Math.hypot(px - a, py - b) < 0.05);
    if (i < 0) { cambioSuave(() => { ps.push([a, b]); }); i = ps.length - 1; }
    cv.setPointerCapture(e.pointerId);
    cv.onpointermove = (m) => { const [a2, b2] = pos(m); cambioSuave(() => { ps[i] = [ps[i][0] === 0 || ps[i][0] === 1 ? ps[i][0] : a2, b2]; }); pintar(); dibujar(); };
    cv.onpointerup = () => { cv.onpointermove = null; ps.sort((p1, p2) => p1[0] - p2[0]); }; };
  cv.ondblclick = (e) => { const [a, b] = pos(e); const ps = pts(); const i = ps.findIndex(([px, py]) => Math.hypot(px - a, py - b) < 0.05);
    cambio(() => { if (i > 0 && i < ps.length - 1) ps.splice(i, 1); else if (i < 0) { ps.push([a, b]); ps.sort((p1, p2) => p1[0] - p2[0]); } }); };
}
// ---------------------------------------------------------------------- curva de velocidad editable
function curvaVelocidadInteractiva(c) {
  const cv = $("#st-curva"); if (!cv || c.speed?.mode !== "curve") return; dibujarCurva();
  const yv = (v) => cv.height / 2 - Math.log2(v) / Math.log2(10) * cv.height / 2;
  const vy = (y) => clamp(2 ** ((cv.height / 2 - y) / (cv.height / 2) * Math.log2(10)), 0.1, 10);
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), (e.clientY - r.top) / r.height * cv.height]; };
  cv.onpointerdown = (e) => { const [tx, y] = pos(e); const ps = c.speed.points; const i = ps.findIndex((p) => Math.abs(p.t - tx) < 0.05 && Math.abs(yv(p.v) - y) < 12); if (i < 0) return;
    cv.setPointerCapture(e.pointerId);
    cv.onpointermove = (m) => { const [t2, y2] = pos(m); cambioSuave(() => cambioVelocidad(c, () => { ps[i].v = +vy(y2).toFixed(2); if (i > 0 && i < ps.length - 1) ps[i].t = clamp(t2, ps[i - 1].t + 0.02, ps[i + 1].t - 0.02); c.speed.preset = "Personalizada"; })); dibujarCurva(); };
    cv.onpointerup = () => { cv.onpointermove = null; pintarTL(); }; };
  cv.ondblclick = (e) => { const [tx, y] = pos(e); const ps = c.speed.points; const i = ps.findIndex((p) => Math.abs(p.t - tx) < 0.05);
    cambio(() => cambioVelocidad(c, () => { if (i > 0 && i < ps.length - 1) ps.splice(i, 1); else if (i < 0) { ps.push({ t: +tx.toFixed(3), v: +vy(y).toFixed(2) }); ps.sort((a, b) => a.t - b.t); } })); };
}

// ====================================================================== panel del proyecto: lienzo, tamaño propio y comentarios
function proyectoExtra() {
  const cv = ST.p.canvas; const imgs = ST.p.assets.filter((a) => a.type === "image");
  const com = ST.p.comments || [];
  return `<div class="st-sec"><h5 style="margin-top:0">Lienzo (fondo)</h5><div class="st-filtros">${[["color", "Color sólido"], ["blur", "Desenfoque del video"], ["image", "Imagen"]].map(([k, n]) => `<button data-sx-fondo="${k}" class="${(cv.background_mode || "color") === k ? "on" : ""}">${n}</button>`).join("")}</div>
    ${cv.background_mode === "blur" || cv.background_mode === "image" ? `<div class="st-range"><span>Desenfoque</span><input type="range" min="0" max="1" step="0.01" value="${cv.background_blur ?? 0.6}" data-sxp="background_blur"><output>${(cv.background_blur ?? 0.6).toFixed(2)}</output><span></span></div>` : ""}
    ${cv.background_mode === "image" ? `<select class="st-in" data-sxp="background_asset"><option value="">Elige una imagen de tus medios</option>${imgs.map((a) => `<option value="${a.id}" ${cv.background_asset === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>` : ""}
    <h5>Tamaño personalizado</h5><div class="st-fila3"><input class="st-in" type="number" id="sx-w" value="${cv.width}"><input class="st-in" type="number" id="sx-h" value="${cv.height}"><button class="st-btn" data-sx="tam-propio">Aplicar</button></div>
    <h5>Comentarios (${com.filter((x) => !x.resuelto).length} abiertos)</h5><button class="st-btn" data-stx="comentario">${ico("plus")} Comentario en el cabezal</button>
    <div class="st-lista" style="margin-top:.4rem">${com.map((m, i) => `<div class="st-item" style="${m.resuelto ? "opacity:.55" : ""}"><span class="muted small" style="font-family:var(--mono);cursor:pointer" data-sx-com-ir="${i}">${tcCorto(m.t)}</span><span class="grow" title="${esc(m.texto)}"><b>${esc(m.autor || "")}</b> ${esc(m.texto)}</span>
      <button class="st-ib" data-sx-com-ok="${i}" title="${m.resuelto ? "Reabrir" : "Resolver"}">${ico("check")}</button><button class="st-ib" data-sx-com-del="${i}">${ico("x")}</button></div>`).join("") || `<p class="st-nota">Deja notas con marca de tiempo para ti o tu equipo (se guardan en el proyecto).</p>`}</div></div>`;
}

// ====================================================================== paneles izquierdos nuevos / ampliados
function panelExtra(tab) {
  if (tab === "media") return `<div class="st-sec"><h5 style="margin-top:0">Importar carpeta completa</h5><label class="st-btn">${ico("folder")} Elegir carpeta<input type="file" webkitdirectory directory multiple hidden id="sx-carpeta"></label>
    <h5>Biblioteca integrada</h5><p class="st-nota">Fondos animados, pantallas verdes, intros y outros generados en tu equipo (sin derechos de autor).</p><div class="st-chips" id="sx-biblio"><span class="spinner"></span></div>
    <h5>Stock de video</h5><p class="st-nota">Videos de Pexels con tu clave gratuita (Ajustes › B-roll): botón «Stock (Pexels)» arriba.</p></div>`;
  if (tab === "audio") return `<div class="st-sec"><h5 style="margin-top:0">Grabar voz en off</h5><p class="st-nota">Cuenta regresiva de 3 s, supresión de eco y ruido. Se pone en el cabezal.</p>
    <div class="row" style="gap:.3rem"><button class="st-btn cta" data-sx="voz-off" id="sx-voz-off">${ico("mic")} Grabar voz en off</button><button class="st-btn" data-sx="teleprompter">${ico("text")} Teleprompter</button></div>
    <h5>Separar voz y música</h5><p class="st-nota">Selecciona un clip con audio › inspector Audio › «Separar voz y música».</p>
    <p class="st-nota">Música libre de derechos: usa la tuya o la biblioteca de audio de YouTube; el comprobador de copyright de CapCut es un servicio en la nube que no está incluido.</p></div>`;
  if (tab === "texto") return `<div class="st-sec"><h5 style="margin-top:0">Efectos y plantillas de texto</h5><div class="st-grid">${TEXTO_PRO.map((p, i) => `<div class="st-preset" data-sx-tnuevo="${i}"><b style="${p.extra.glow ? `text-shadow:0 0 8px ${p.extra.glow}` : ""};${p.extra.estilo3d ? "text-shadow:2px 2px 0 #B3261E;color:#FFE81A" : ""};${p.extra.background ? `background:${p.extra.background};color:${p.extra.color};padding:.05rem .3rem;border-radius:.3rem` : ""}">${esc(p.t.slice(0, 11))}</b><small class="muted" style="display:block">${esc(p.n)}</small></div>`).join("")}</div>
    <h5>Mis fuentes</h5><label class="st-btn">${ico("upload")} Subir fuente (.ttf/.otf)<input type="file" accept=".ttf,.otf,.woff,.woff2" hidden id="sx-fuente"></label></div>`;
  if (tab === "subs") { const segs = ST.p.captions?.segments || [];
    return `<div class="st-sec"><h5 style="margin-top:0">Importar subtítulos</h5><label class="st-btn">${ico("upload")} .SRT · .ASS · .LRC · .VTT<input type="file" accept=".srt,.ass,.ssa,.lrc,.vtt" hidden id="sx-subs-imp"></label>
      ${segs.length ? `<h5>Bilingüe</h5><label class="st-check"><input type="checkbox" data-sx-cap="bilingue" ${ST.p.captions.bilingue ? "checked" : ""}> Mostrar segunda línea</label><button class="st-btn" data-sx="bilingue">${ico("sparkle")} Traducir como segunda línea</button>
      <h5>Limpieza</h5><button class="st-btn" data-sx="muletillas">${ico("cut")} Quitar muletillas (eh, este, o sea…)</button>
      <h5>Edición basada en texto</h5><p class="st-nota">Toca palabras para marcarlas y bórralas: se corta ese pedazo del video en todas las pistas.</p>
      <div id="sx-palabras" style="max-height:15rem;overflow:auto;line-height:1.9;font-size:.78rem">${segs.map((s, i) => (s.words?.length ? s.words : [{ word: s.text, start: s.start, end: s.end }]).map((w, j) => `<span data-sx-pal="${i}:${j}" style="cursor:pointer;padding:.1rem .15rem;border-radius:.25rem;${ST.palSel.has(`${i}:${j}`) ? "background:#ff3d6e;color:#fff;text-decoration:line-through" : ""}">${esc(w.word)}</span>`).join(" ")).join(" · ")}</div>
      <button class="st-btn peligro" style="margin-top:.4rem" data-sx="borrar-palabras" ${ST.palSel.size ? "" : "disabled"}>${ico("trash")} Borrar ${ST.palSel.size} palabra(s) del video</button>` : ""}</div>`; }
  if (tab === "efectos") return `<div class="st-sec"><h5 style="margin-top:0">Por categoría</h5>${Object.entries(EFECTO_CAT).map(([cat, ls]) => `<small class="muted">${cat}</small><div class="st-chips" style="margin:.2rem 0 .4rem">${ls.map((k) => `<span class="st-chip" data-efecto="${k}">${EFECTO_NOM[k]}</span>`).join("")}</div>`).join("")}
    <h5>Capas</h5><div class="row" style="gap:.3rem;flex-wrap:wrap"><button class="st-btn" data-sx="capa-ajuste">${ico("sliders")} Capa de ajuste</button><button class="st-btn" data-sx="mosaico">${ico("grid")} Mosaico / censura</button></div>
    <p class="st-nota">Efectos corporales (siluetas, clones, ojos brillantes) necesitan segmentación de cuerpo en tiempo real y no están incluidos.</p></div>`;
  if (tab === "stickers") return panelStickers();
  if (tab === "marca") return panelMarca();
  if (tab === "ia") return `<div class="st-sec"><h5 style="margin-top:0">Guion a video</h5><textarea class="st-in" id="sx-g-idea" placeholder="De qué trata el video…"></textarea>
    <div class="st-fila"><select class="st-in" id="sx-g-dur">${[15, 30, 45, 60].map((d) => `<option value="${d}" ${d === 30 ? "selected" : ""}>${d} s</option>`).join("")}</select><select class="st-in" id="sx-g-voz"><option value="">Voz…</option></select></div>
    <button class="st-btn cta" style="margin-top:.3rem" data-sx="guion-video">${ico("film")} Crear video desde guion</button>
    <p class="st-nota">Escribe el guion (con IA si está activa), genera la voz en off, busca stock en Pexels (si tienes la clave) y pone textos y subtítulos.</p>
    <h5>Video largo a cortos</h5><select class="st-in" id="sx-largo">${ST.p.assets.filter((a) => a.type === "video").map((a) => `<option value="${a.id}">${esc(a.name)} · ${fmtDur(a.metadata?.duration)}</option>`).join("") || "<option value=''>Sube un video</option>"}</select>
    <button class="st-btn" style="margin-top:.3rem" data-sx="a-shorts">${ico("scissors")} Sacar clips virales verticales</button>
    <h5>Grabar con teleprompter</h5><button class="st-btn" data-sx="teleprompter">${ico("text")} Abrir teleprompter</button>
    <h5>Personajes IA (avatares)</h5><p class="st-nota">Presentadores con voz y labios sincronizados: AI Studio › Video › «AI Dialogue Scene» (necesita tu clave del proveedor).</p><button class="st-btn" data-ir-ws="ai">${ico("sparkle")} Ir a AI Studio</button></div>`;
  return "";
}
async function despuesPanel(tab) {
  if (tab === "media") { try { const cat = await api("/api/studio/biblioteca-catalogo"); const el = $("#sx-biblio"); if (el) el.innerHTML = cat.map((x) => `<span class="st-chip" data-sx-lib="${x.id}">${esc(x.nombre)}</span>`).join(""); } catch { /* */ } }
  if (tab === "ia") { try { const v = await api("/api/studio/voces"); const sel = $("#sx-g-voz"); if (sel) sel.innerHTML = [...v.neuronales, ...v.sistema, ...v.propias.filter((x) => x.motor !== "pendiente")].map((x) => `<option value="${esc(x.id)}">${esc(x.nombre)}</option>`).join(""); } catch { /* */ } }
  if (tab === "marca") cargarMarca().then(() => { if (ST.tab === "marca") { const el = $("#st-panel"); if (el) el.innerHTML = panelMarca(); } });
}
function panelStickers() {
  return `<h4>Stickers</h4><h5>Emojis</h5><div class="st-chips">${STICKERS.map((s) => `<span class="st-chip" data-sx-emoji="${s}" style="font-size:1.1rem">${s}</span>`).join("")}</div>
    <h5>Botones de redes y llamadas a la acción</h5><div class="st-grid">${BOTONES.map(([k, t, bg, fg]) => `<div class="st-preset" data-sx-boton="${k}"><span style="background:${bg};color:${fg};padding:.2rem .45rem;border-radius:.4rem;font-weight:800;font-size:.68rem">${esc(t)}</span></div>`).join("")}</div>
    <h5>Censura</h5><button class="st-btn" data-sx="mosaico">${ico("grid")} Mosaico / pixelado</button>
    <h5>Generar sticker con IA</h5><input class="st-in" id="sx-st-prompt" placeholder="un gato con lentes de sol, estilo sticker"><button class="st-btn" style="margin-top:.3rem" data-sx="sticker-ia">${ico("sparkle")} Generar</button>
    <p class="st-nota">Usa tu modelo de imagen de AI Studio; después «Quitar fondo» en el inspector › Recorte.</p>`;
}
function panelMarca() {
  const m = MARCA || { logos: [], paletas: [], fuentes: [] };
  return `<h4>Kit de marca (Brand Kit)</h4><p class="st-nota">Se guarda en tu equipo y sirve en todos tus proyectos.</p>
    <h5>Logos</h5><div class="st-grid">${(m.logos || []).map((l) => `<div class="st-asset" style="background-image:url('${l.url}');background-size:contain;background-color:#1b1416;cursor:pointer" data-sx-logo="${esc(l.archivo)}"><span class="nom">${esc(l.archivo)}</span></div>`).join("")}</div>
    <label class="st-btn" style="margin-top:.4rem">${ico("upload")} Subir logo<input type="file" accept="image/*" hidden id="sx-logo"></label>
    <h5>Paletas</h5>${(m.paletas || []).map((pal, i) => `<div class="row" style="gap:.25rem;margin-bottom:.35rem">${pal.map((col, j) => `<input type="color" value="${col}" data-sx-pal-col="${i}:${j}" style="width:1.9rem;height:1.9rem;border:0;background:none;padding:0">`).join("")}<button class="st-ib" data-sx-pal-del="${i}">${ico("x")}</button></div>`).join("")}
    <button class="st-btn" data-sx="paleta-nueva">${ico("plus")} Paleta</button>
    <h5>Fuentes</h5><div class="st-lista">${(m.fuentes || []).map((f) => `<div class="st-item"><span class="grow" style="font-family:'${esc(f.familia)}';font-size:1rem">${esc(f.familia)}</span><button class="st-ib" data-sx-fuente-del="${esc(f.archivo)}">${ico("x")}</button></div>`).join("") || `<p class="st-nota">Sube tus fuentes .ttf / .otf: aparecen en todos los textos y se usan en el render.</p>`}</div>
    <label class="st-btn" style="margin-top:.4rem">${ico("upload")} Subir fuente<input type="file" accept=".ttf,.otf,.woff,.woff2" hidden id="sx-fuente"></label>
    <p class="st-nota">Sincronización en la nube y colaboración en equipo: el proyecto se puede abrir desde otro equipo de tu red (Ajustes › Automatización › clave de API) y los comentarios con marca de tiempo están en el panel del proyecto.</p>`;
}

// ====================================================================== stickers como imagen
async function crearPng(dibujo, nombre, kind = "sticker") {
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 512; const x = cv.getContext("2d"); dibujo(x, cv);
  const blob = await new Promise((ok) => cv.toBlob(ok, "image/png"));
  const fd = new FormData(); fd.append("archivos", blob, `${nombre}.png`); fd.append("kind", kind);
  const [a] = await api(`/api/studio/proyectos/${ST.pid}/assets`, { method: "POST", body: fd }); ST.p.assets.push(a); return a;
}
async function ponerSticker(a, esc_ = 0.3) {
  await new Promise((r) => setTimeout(r, 300));
  cambio(() => { let tr = ST.p.tracks.filter((t) => t.type === "video").sort((x, y) => y.order - x.order).find((t) => !t.locked && !t.clips.some((c) => c.timeline_start < ST.t + 3 && c.timeline_end > ST.t) && t !== ST.p.tracks.filter((q) => q.type === "video").sort((x, y) => x.order - y.order)[0]) || nuevaPista("video");
    const c = nuevoClipJ({ ...a, metadata: { width: 512, height: 512, duration: 3 } }, ST.t, 3); c.transform.scale = esc_; c.transform.y = -ST.p.canvas.height * 0.15; tr.clips.push(c); acomodar(tr, c); ST.sel = c.id; });
}

// ====================================================================== voz en off y teleprompter
async function grabar({ video = false, guion = "" } = {}) {
  let st;
  try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: video ? { width: 1280, height: 720 } : false }); }
  catch { return toast("No se pudo usar el micrófono/cámara", "err"); }
  const m = modal(`<h3><span class="row" style="gap:.5rem">${ico(video ? "video" : "mic")} ${video ? "Teleprompter" : "Voz en off"}</span></h3>
    ${video ? `<div style="position:relative;background:#000;border-radius:.8rem;overflow:hidden;aspect-ratio:16/9"><video id="tp-v" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video>
      <div id="tp-txt" style="position:absolute;left:8%;right:8%;top:100%;color:#fff;font-weight:800;font-size:${1.6}rem;text-align:center;text-shadow:0 2px 6px #000;line-height:1.5;white-space:pre-wrap">${esc(guion)}</div></div>
      <div class="st-fila" style="margin-top:.5rem"><textarea class="st-in" id="tp-guion" rows="3" placeholder="Pega tu guion aquí">${esc(guion)}</textarea><div><label class="small muted">Velocidad</label><input type="range" id="tp-vel" min="10" max="120" value="40" style="width:100%"><label class="small muted">Tamaño</label><input type="range" id="tp-tam" min="1" max="3.5" step="0.1" value="1.6" style="width:100%"></div></div>`
      : `<div style="display:grid;place-items:center;height:8rem;font-size:3rem;font-weight:900" id="tp-cuenta">🎙</div>`}
    <div class="row" style="justify-content:center;gap:.5rem;margin-top:.6rem"><span id="tp-estado" class="muted"></span></div>
    <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="tp-ok">${ico("mic")} Empezar</button></div>`, { ancho: video, alCerrar: () => { st.getTracks().forEach((x) => x.stop()); clearInterval(scroll); } });
  let scroll = null, rec = null, trozos = [];
  if (video) { $("#tp-v", m.el).srcObject = st; $("#tp-guion", m.el).oninput = (e) => { $("#tp-txt", m.el).textContent = e.target.value; }; $("#tp-tam", m.el).oninput = (e) => { $("#tp-txt", m.el).style.fontSize = `${e.target.value}rem`; }; }
  $("#tp-ok", m.el).onclick = async () => {
    const b = $("#tp-ok", m.el);
    if (rec) { rec.stop(); b.disabled = true; return; }
    for (let i = 3; i > 0; i--) { $("#tp-estado", m.el).textContent = `Empieza en ${i}…`; if (!video) $("#tp-cuenta", m.el).textContent = i; await new Promise((r) => setTimeout(r, 1000)); }
    trozos = []; rec = new MediaRecorder(st, { mimeType: video ? "video/webm" : "audio/webm" }); rec.ondataavailable = (e) => trozos.push(e.data);
    rec.onstop = async () => { clearInterval(scroll); st.getTracks().forEach((x) => x.stop()); $("#tp-estado", m.el).textContent = "Subiendo…";
      const fd = new FormData(); fd.append("archivos", new Blob(trozos, { type: video ? "video/webm" : "audio/webm" }), `${video ? "grabacion" : "voz-en-off"}-${Date.now()}.webm`); fd.append("kind", "voz");
      try { const [a] = await api(`/api/studio/proyectos/${ST.pid}/assets`, { method: "POST", body: fd }); ST.p.assets.push(a); m.cerrar(); toast("Grabación agregada a tus medios ✓");
        setTimeout(async () => { const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets); const a2 = asset(a.id); if (a2?.metadata?.duration) { const t0 = ST.t;
          cambio(() => { const tr = video ? (ST.p.tracks.filter((t) => t.type === "video").sort((x, y) => x.order - y.order)[0] || nuevaPista("video")) : (ST.p.tracks.find((t) => t.type === "audio" && t.name === "Voz") || nuevaPista("audio", "Voz")); const c = nuevoClipJ(a2, t0, a2.metadata.duration); tr.clips.push(c); acomodar(tr, c); }); } pintarPanelIzq(); }, 2500);
      } catch (e) { toast(e.message, "err"); } };
    rec.start(); b.innerHTML = `<span class="rec"></span> Detener`; $("#tp-estado", m.el).textContent = "Grabando…"; if (!video) $("#tp-cuenta", m.el).innerHTML = `<span class="rec" style="width:1.4rem;height:1.4rem"></span>`;
    if (video) { const el = $("#tp-txt", m.el); let y = el.parentElement.clientHeight; scroll = setInterval(() => { y -= +$("#tp-vel", m.el).value / 30; el.style.top = `${y}px`; }, 33); }
  };
}

// ====================================================================== seguimiento de movimiento (dibujar la zona en el visor)
function elegirZona() {
  return new Promise((ok) => {
    const box = $("#st-box"); if (!box) return ok(null);
    const capa = document.createElement("div"); capa.style.cssText = "position:absolute;inset:0;cursor:crosshair;z-index:20;background:rgba(0,0,0,.25)";
    capa.innerHTML = `<div style="position:absolute;top:.5rem;left:50%;transform:translateX(-50%);background:#000c;color:#fff;padding:.3rem .6rem;border-radius:.5rem;font-size:.75rem">Dibuja un recuadro sobre el objeto · Esc cancela</div><div id="zona" style="position:absolute;border:2px solid #3df0ff;background:rgba(61,240,255,.12);display:none"></div>`;
    box.appendChild(capa); const r = box.getBoundingClientRect(); const z = capa.querySelector("#zona"); let x0, y0;
    const fin = (v) => { capa.remove(); document.removeEventListener("keydown", tecla); ok(v); };
    const tecla = (e) => { if (e.key === "Escape") fin(null); }; document.addEventListener("keydown", tecla);
    capa.onpointerdown = (e) => { x0 = e.clientX - r.left; y0 = e.clientY - r.top; z.style.display = "block"; capa.setPointerCapture(e.pointerId);
      capa.onpointermove = (m) => { const x1 = m.clientX - r.left, y1 = m.clientY - r.top; Object.assign(z.style, { left: `${Math.min(x0, x1)}px`, top: `${Math.min(y0, y1)}px`, width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px` }); };
      capa.onpointerup = (m) => { const x1 = m.clientX - r.left, y1 = m.clientY - r.top; const k = r.width / ST.p.canvas.width;
        if (Math.abs(x1 - x0) < 6 || Math.abs(y1 - y0) < 6) return fin(null); fin({ x: Math.min(x0, x1) / k, y: Math.min(y0, y1) / k, w: Math.abs(x1 - x0) / k, h: Math.abs(y1 - y0) / k }); }; };
  });
}
async function seguir(c) {
  const fuente = ST.p.tracks.filter((t) => t.type === "video" && !t.hidden).sort((a, b) => a.order - b.order).flatMap((t) => t.clips)
    .find((x) => x.id !== c.id && asset(x.asset_id)?.type === "video" && ST.t >= x.timeline_start && ST.t < x.timeline_end);
  if (!fuente) return toast("Pon el cabezal sobre el video donde está el objeto", "err");
  pausar(); dibujar(); const bb = ST.bbox[fuente.id]; if (!bb) return toast("El video aún no se ve en el visor", "err");
  const zona = await elegirZona(); if (!zona) return;
  const cr = fuente.crop && (fuente.crop.w < 0.999 || fuente.crop.h < 0.999) ? fuente.crop : { x: 0, y: 0, w: 1, h: 1 };
  const aCanvas = (nx, ny) => [bb.x - bb.w / 2 + ((nx - cr.x) / cr.w) * bb.w, bb.y - bb.h / 2 + ((ny - cr.y) / cr.h) * bb.h];
  const aNorm = (px, py) => [cr.x + ((px - (bb.x - bb.w / 2)) / bb.w) * cr.w, cr.y + ((py - (bb.y - bb.h / 2)) / bb.h) * cr.h];
  const [nx, ny] = aNorm(zona.x, zona.y); const [nx2, ny2] = aNorm(zona.x + zona.w, zona.y + zona.h);
  const t0 = Math.max(ST.t, c.timeline_start), t1 = Math.min(c.timeline_end, fuente.timeline_end);
  if (t1 - t0 < 0.2) return toast("El clip y el video casi no coinciden en el tiempo", "err");
  toast("Siguiendo el objeto… (unos segundos)");
  try {
    const r = await api(`/api/studio/proyectos/${ST.pid}/seguimiento`, { method: "POST", body: { asset_id: fuente.asset_id, inicio: srcT(fuente, t0)[0], fin: srcT(fuente, t1)[0], caja: { x: nx, y: ny, w: nx2 - nx, h: ny2 - ny } } });
    if (!r.puntos.length) return toast("No se pudo seguir el objeto", "err");
    const v = fuente.speed?.value || 1; const conEscala = $("#sx-seg-escala")?.checked; const w0 = r.puntos[0].w;
    const pasos = Math.max(1, Math.ceil(r.puntos.length / 80));
    cambio(() => {
      const kx = [], ky = [], ks = [];
      r.puntos.forEach((pt, i) => { if (i % pasos && i !== r.puntos.length - 1) return;
        const tl = fuente.timeline_start + (pt.t - (fuente.source_in || 0)) / v - c.timeline_start; if (tl < -0.01) return;
        const [px, py] = aCanvas(pt.cx, pt.cy); const W = ST.p.canvas.width, H = ST.p.canvas.height;
        kx.push({ t: +tl.toFixed(2), v: Math.round(px - W / 2) }); ky.push({ t: +tl.toFixed(2), v: Math.round(py - H / 2) });
        if (conEscala && w0 > 0) ks.push({ t: +tl.toFixed(2), v: +((c.transform.scale ?? 1) * pt.w / w0).toFixed(3) }); });
      c.keyframes = { ...(c.keyframes || {}), x: kx, y: ky }; if (ks.length && !c.text) c.keyframes.scale = ks;
      if (c.effect?.name === "mosaico") { c.effect.w = Math.round(zona.w); c.effect.h = Math.round(zona.h); }
    });
    toast(`Seguimiento listo: ${r.puntos.length} posiciones ✓`);
  } catch (e) { toast(e.message, "err"); }
}

// ====================================================================== reencuadre automático
async function reencuadrar(c) {
  const a = asset(c.asset_id); if (!a || a.type !== "video") return toast("Selecciona un clip de video", "err");
  toast("Buscando la cara en el video…");
  try {
    const r = await api(`/api/studio/proyectos/${ST.pid}/reencuadre`, { method: "POST", body: { asset_id: a.id, inicio: c.source_in || 0, fin: c.source_out || a.metadata.duration, paso: +($("#sx-ref-vel")?.value || 0.5) } });
    if (!r.puntos.length) return toast("No se encontró nada que seguir", "err");
    const W = ST.p.canvas.width, H = ST.p.canvas.height; const sw = a.metadata.width, sh = a.metadata.height;
    const fit = Math.max(W / sw, H / sh) * (c.transform.scale ?? 1); const w = sw * fit, h = sh * fit; const v = c.speed?.value || 1;
    const suave = r.puntos.map((p, i, arr) => { const ve = arr.slice(Math.max(0, i - 1), i + 2); return { t: p.t, cx: ve.reduce((s, q) => s + q.cx, 0) / ve.length, cy: ve.reduce((s, q) => s + q.cy, 0) / ve.length }; });
    cambio(() => { c.fit = "cover"; c.crop = { x: 0, y: 0, w: 1, h: 1 };
      c.keyframes = { ...(c.keyframes || {}), x: suave.map((p) => ({ t: +((p.t - (c.source_in || 0)) / v).toFixed(2), v: Math.round(clamp((0.5 - p.cx) * w, -(w - W) / 2, (w - W) / 2)), ease: "inout" })) };
      if (h > H + 2) c.keyframes.y = suave.map((p) => ({ t: +((p.t - (c.source_in || 0)) / v).toFixed(2), v: Math.round(clamp((0.5 - p.cy) * h, -(h - H) / 2, (h - H) / 2)), ease: "inout" })); });
    toast(`Reencuadre listo (${r.puntos.filter((p) => p.cara).length} detecciones de cara) ✓`);
  } catch (e) { toast(e.message, "err"); }
}

// ====================================================================== trabajos que hay que esperar
async function esperarJob(j, onListo) {
  ST.jobs.unshift(j); U.pintarJobs();
  for (let i = 0; i < 3600; i++) { await new Promise((r) => setTimeout(r, 1500)); let x; try { x = await api(`/api/studio/render/${j.id}`); } catch { continue; }
    if (x.estado === "listo") return onListo(x); if (["error", "cancelado"].includes(x.estado)) { toast(x.mensaje || "Falló", "err"); return null; } }
}

// ====================================================================== textos curvos / burbuja → PNG antes de exportar
async function antesDeExportar() {
  const W = ST.p.canvas.width, H = ST.p.canvas.height;
  for (const tr of ST.p.tracks) if (tr.type === "text") for (const c of tr.clips) {
    const tx = c.text || {};
    if (!(tx.curva || tx.burbuja)) { if (tx.png_asset) delete tx.png_asset; continue; }
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const ctx = cv.getContext("2d");
    const copia = { ...deep(c), timeline_start: 0, timeline_end: 10, transform: { x: 0, y: 0, scale: c.transform?.scale ?? 1, rotation: 0, opacity: 1 }, keyframes: {} };
    copia.text.animation = "ninguna"; const bb0 = ST.bbox[c.id]; dibujarTexto(ctx, copia, 5, W, H, 1); const bb = ST.bbox[copia.id]; ST.bbox[c.id] = bb0;
    if (!bb) continue; const pad = 20; const x0 = Math.max(0, Math.floor(W / 2 - bb.w / 2 - pad)), y0 = Math.max(0, Math.floor(H / 2 - bb.h / 2 - pad));
    const w = Math.min(W - x0, Math.ceil(bb.w + pad * 2)), h = Math.min(H - y0, Math.ceil(bb.h + pad * 2));
    const out = document.createElement("canvas"); out.width = w; out.height = h; out.getContext("2d").drawImage(cv, x0, y0, w, h, 0, 0, w, h);
    const fd = new FormData(); fd.append("archivo", await new Promise((ok) => out.toBlob(ok, "image/png")), "texto.png");
    const a = await api(`/api/studio/proyectos/${ST.pid}/texto-png/${c.id}`, { method: "PUT", body: fd });
    if (!asset(a.id)) ST.p.assets.push(a);
    tx.png_asset = a.id; tx.png_w = w; tx.png_h = h; ST.sucio = true;
  }
}

// ====================================================================== importar subtítulos
function parsearSubs(txt, nombre) {
  const segs = []; const tsec = (s) => { const m = s.trim().replace(",", ".").match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/); return m ? (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) : 0; };
  if (/\.lrc$/i.test(nombre)) {
    const ls = [...txt.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\](.*)/g)].map((m) => ({ t: +m[1] * 60 + +m[2], text: m[3].trim() })).filter((x) => x.text);
    ls.forEach((l, i) => segs.push({ start: l.t, end: ls[i + 1]?.t ?? l.t + 3, text: l.text }));
  } else if (/\.(ass|ssa)$/i.test(nombre)) {
    for (const m of txt.matchAll(/^Dialogue:\s*[^,]*,([^,]+),([^,]+),(?:[^,]*,){6}(.*)$/gm)) segs.push({ start: tsec(m[1]), end: tsec(m[2]), text: m[3].replace(/\{[^}]*\}/g, "").replace(/\\N/g, " ").trim() });
  } else {
    for (const b of txt.replace(/\r/g, "").split(/\n\n+/)) { const m = b.match(/([\d:.,]+)\s*-->\s*([\d:.,]+)[^\n]*\n([\s\S]+)/); if (m) segs.push({ start: tsec(m[1]), end: tsec(m[2]), text: m[3].replace(/<[^>]+>/g, "").replace(/\n/g, " ").trim() }); }
  }
  return segs.filter((s) => s.text && s.end > s.start).map((s) => ({ id: uidJ("seg_"), ...s, words: s.text.split(/\s+/).map((w, i, arr) => ({ word: w, start: +(s.start + (s.end - s.start) * i / arr.length).toFixed(3), end: +(s.start + (s.end - s.start) * (i + 1) / arr.length).toFixed(3) })) }));
}

// ====================================================================== eventos
document.addEventListener("click", async (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !root.contains(ev.target) || !ST.p || ST.ws !== "video") return;
  const t = ev.target; const c = ST.sel && clipDe(ST.sel);
  const q = (sel) => t.closest(sel);
  let x;
  try {
    if ((x = q("[data-asset-acc=rep]"))) { ev.stopPropagation(); const a = asset(x.closest("[data-asset]").dataset.asset); if (!c || c.text || c.effect) return toast("Selecciona primero el clip a reemplazar", "err");
      const d = c.timeline_end - c.timeline_start; cambio(() => { c.asset_id = a.id; c.placeholder = false; c.source_in = 0; c.source_out = a.type === "image" ? d : Math.min(d * (c.speed?.value || 1), a.metadata?.duration || d); c.timeline_end = c.timeline_start + (a.type === "image" ? d : c.source_out / (c.speed?.value || 1)); }); toast("Clip reemplazado"); return; }
    if ((x = q("[data-sx-ctab]"))) { ST.colorTab = x.dataset.sxCtab; pintarInsp(); return; }
    if ((x = q("[data-sx-hsl]"))) { ST.hslCanal = x.dataset.sxHsl; pintarInsp(); return; }
    if ((x = q("[data-sx-curva]"))) { ST.curvaCanal = x.dataset.sxCurva; pintarInsp(); return; }
    if ((x = q("[data-sx-mask]")) && c) { cambio(() => { c.mask = { x: 0, y: 0, w: 0.6, h: 0.6, feather: 0.1, ...(c.mask || {}), shape: x.dataset.sxMask }; }); return; }
    if ((x = q("[data-sx-mos]")) && c) { cambio(() => { c.effect.style = x.dataset.sxMos; }); return; }
    if ((x = q("[data-sx-align]")) && c) { cambio(() => { c.text.align = x.dataset.sxAlign; }); return; }
    if ((x = q("[data-sx-ease]")) && c) { cambio(() => { for (const ks of Object.values(c.keyframes || {})) ks.forEach((k) => { k.ease = x.dataset.sxEase === "lineal" ? undefined : x.dataset.sxEase; }); }); return; }
    if ((x = q("[data-sx-filtro]")) && c) { cambio(() => { c.color_grading = { ...(c.color_grading || {}), filter: x.dataset.sxFiltro === "normal" ? "" : x.dataset.sxFiltro }; }); return; }
    if ((x = q("[data-sx-clipfx]")) && c) { const n = x.dataset.sxClipfx; cambio(() => { const fx = c.effects = c.effects || []; const i = fx.findIndex((e) => e.name === n); if (i >= 0) fx.splice(i, 1); else fx.push({ name: n, intensity: 0.6 }); }); return; }
    if ((x = q("[data-sx-kf]")) && c) { const prop = x.dataset.sxKf; const lt = +(ST.t - c.timeline_start).toFixed(2);
      const base = prop === "volume" ? (c.volume ?? 1) : (c.color_grading || {})[prop] || 0;
      cambio(() => { c.keyframes = c.keyframes || {}; const arr = c.keyframes[prop] = c.keyframes[prop] || []; const i = arr.findIndex((k) => Math.abs(k.t - lt) < 0.04);
        if (i >= 0) arr.splice(i, 1); else { arr.push({ t: lt, v: kfVal(c, prop, ST.t, base) }); arr.sort((a, b) => a.t - b.t); } if (!arr.length) delete c.keyframes[prop]; }); return; }
    if ((x = q("[data-sx-tpro]")) && c) { const pr = TEXTO_PRO[+x.dataset.sxTpro]; cambio(() => { Object.assign(c.text, deep(pr.extra)); }); return; }
    if ((x = q("[data-sx-tnuevo]"))) { const pr = TEXTO_PRO[+x.dataset.sxTnuevo]; agregarTexto({ t: pr.t, ...pr.extra, size: pr.extra.size }); const nc = clipDe(ST.sel); if (nc) cambio(() => { Object.assign(nc.text, deep(pr.extra)); }); return; }
    if ((x = q("[data-sx-fuente]")) && c) { cambio(() => { c.text.font = x.dataset.sxFuente; }); return; }
    if ((x = q("[data-sx-col]")) && c) { cambio(() => { c.text.color = x.dataset.sxCol; }); return; }
    if ((x = q("[data-sx-fondo]"))) { cambio(() => { ST.p.canvas.background_mode = x.dataset.sxFondo; }); return; }
    if ((x = q("[data-sx-com-ir]"))) { irA(ST.p.comments[+x.dataset.sxComIr].t); return; }
    if ((x = q("[data-sx-com-ok]"))) { cambio(() => { const m = ST.p.comments[+x.dataset.sxComOk]; m.resuelto = !m.resuelto; }); return; }
    if ((x = q("[data-sx-com-del]"))) { cambio(() => { ST.p.comments.splice(+x.dataset.sxComDel, 1); }); return; }
    if ((x = q("[data-sx-lib]"))) { const j = await api(`/api/studio/proyectos/${ST.pid}/biblioteca`, { method: "POST", body: { tipo: x.dataset.sxLib, duracion: 10 } }); toast("Generando… aparece en tus medios"); esperarJob(j, async () => { const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets); if (ST.tab === "media") pintarPanelIzq(); }); return; }
    if ((x = q("[data-sx-pal]"))) { const k = x.dataset.sxPal; ST.palSel.has(k) ? ST.palSel.delete(k) : ST.palSel.add(k); pintarPanelIzq(); return; }
    if ((x = q("[data-sx-emoji]"))) { const e = x.dataset.sxEmoji; const a = await crearPng((ctx) => { ctx.font = '400px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(e, 256, 280); }, `sticker-${[...e].map((ch) => ch.codePointAt(0).toString(16)).join("-")}`); await ponerSticker(a, 0.3); return; }
    if ((x = q("[data-sx-boton]"))) { const [, txt, bg, fg] = BOTONES.find((b) => b[0] === x.dataset.sxBoton);
      const a = await crearPng((ctx) => { ctx.font = '900 64px "Arial Black",sans-serif'; const w = Math.min(500, ctx.measureText(txt).width + 70); ctx.fillStyle = bg; U.redondo(ctx, 256 - w / 2, 206, w, 100, 50); ctx.fill(); ctx.fillStyle = fg; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(txt, 256, 258, w - 40); }, `boton-${x.dataset.sxBoton}`);
      await ponerSticker(a, 0.55); return; }
    if ((x = q("[data-sx-logo]"))) { const a = await api(`/api/studio/proyectos/${ST.pid}/marca-logo`, { method: "POST", body: { archivo: x.dataset.sxLogo } }); ST.p.assets.push(a); await ponerSticker(a, 0.25); toast("Logo agregado"); return; }
    if ((x = q("[data-sx-pal-del]"))) { MARCA.paletas.splice(+x.dataset.sxPalDel, 1); MARCA = await api("/api/studio/marca", { method: "PUT", body: { paletas: MARCA.paletas } }); pintarPanelIzq(); return; }
    if ((x = q("[data-sx-fuente-del]"))) { MARCA = await api(`/api/studio/fuentes/${encodeURIComponent(x.dataset.sxFuenteDel)}`, { method: "DELETE" }); pintarPanelIzq(); return; }
    if ((x = q("[data-stx]"))) return accionX(x.dataset.stx);
    if ((x = q("[data-sx]"))) return accionSx(x.dataset.sx, x, c);
  } catch (e) { toast(e.message, "err"); }
});
async function accionX(a) {
  const c = ST.sel && clipDe(ST.sel);
  if (a === "magnetica") { ST.magnetica = !ST.magnetica; document.querySelector("[data-stx=magnetica]")?.classList.toggle("on", ST.magnetica); if (ST.magnetica) cambio(() => magnetizar()); toast(ST.magnetica ? "Pista principal magnética" : "Pista principal libre"); return; }
  if (a === "comentario") { const txt = await pedirTexto(`Comentario en ${tcCorto(ST.t)}`, ""); if (!txt) return; cambio(() => { (ST.p.comments = ST.p.comments || []).push({ id: uidJ("com_"), t: +ST.t.toFixed(2), texto: txt, autor: (S.ajustes?.equipo || [])[0] || "Yo", fecha: Date.now() / 1000, resuelto: false }); }); toast("Comentario agregado"); return; }
  if (a === "escenas") { if (!c || asset(c.asset_id)?.type !== "video") return toast("Selecciona un clip de video", "err"); await opServidor("dividir_escenas", { clip_id: c.id }); return; }
  if (a === "separar-audio") { const as = c && asset(c.asset_id); if (!as || as.type !== "video" || !as.metadata?.has_audio) return toast("Selecciona un clip de video con sonido", "err");
    cambio(() => { const link = c.link || uidJ("lk_"); c.link = link; const tr = ST.p.tracks.find((t) => t.type === "audio" && !t.locked && !t.clips.some((x) => x.timeline_start < c.timeline_end && x.timeline_end > c.timeline_start)) || nuevaPista("audio");
      const au = { ...deep(c), id: uidJ("clip_"), link, transform: undefined, keyframes: {}, mask: undefined, effects: [] }; tr.clips.push(au); c.muted = true; c.volume = 0; }); toast("Audio separado (quedan vinculados)"); return; }
  if (a === "vincular") { const ids = new Set([...(ST.multi || []), ...(c ? [c.id] : [])]);
    if (ids.size >= 2) { const link = uidJ("lk_"); cambio(() => { for (const id of ids) clipDe(id).link = link; }); toast(`${ids.size} clips vinculados`); }
    else if (c?.link) { const l = c.link; cambio(() => { for (const x of ST.p.tracks.flatMap((t) => t.clips)) if (x.link === l) delete x.link; }); toast("Clips desvinculados"); }
    else toast("Elige varios clips con Ctrl + clic", "err"); return; }
  if (a === "compuesto") {
    if (c?.compound) { // descomponer
      const comp = c.compound; const d = c.timeline_start - comp.inicio;
      cambio(() => { const tr = pistaDe(c.id); tr.clips = tr.clips.filter((x) => x.id !== c.id);
        for (const o of comp.clips) { const orig = deep(o.clip); orig.timeline_start += d; orig.timeline_end += d; let dest = ST.p.tracks.find((t) => t.id === o.track_id) || ST.p.tracks.find((t) => t.type === o.track_type) || nuevaPista(o.track_type); dest.clips.push(orig); acomodar(dest, orig); } ST.sel = null; });
      toast("Clip compuesto descompuesto"); return; }
    const ids = [...new Set([...(ST.multi || []), ...(c ? [c.id] : [])])]; if (ids.length < 2) return toast("Elige 2 o más clips con Ctrl + clic", "err");
    await antesDeExportar(); await guardarYa();
    const j = await api(`/api/studio/proyectos/${ST.pid}/compuesto`, { method: "POST", body: { clip_ids: ids, proyecto: ST.p } }); toast("Creando el clip compuesto…");
    esperarJob(j, async (r) => { const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets); const na = asset(r.asset_id);
      cambio(() => { const set = new Set(ids); const pistaOrig = r.originales.find((o) => o.track_type === "video")?.track_id;
        for (const t of ST.p.tracks) t.clips = t.clips.filter((x) => !set.has(x.id));
        const tr = ST.p.tracks.find((t) => t.id === pistaOrig) || ST.p.tracks.filter((t) => t.type === "video").sort((x, y) => x.order - y.order)[0] || nuevaPista("video");
        const cc = nuevoClipJ(na || { id: r.asset_id, type: "video", metadata: { duration: r.fin - r.inicio } }, r.inicio, r.fin - r.inicio); cc.compound = { clips: r.originales, inicio: r.inicio };
        tr.clips.push(cc); acomodar(tr, cc); ST.sel = cc.id; ST.multi?.clear(); });
      toast("Clip compuesto listo ✓ (vuelve a tocar el botón para descomponerlo)"); });
  }
}
async function accionSx(a, b, c) {
  if (a === "rot90" || a === "rot-90") { cambio(() => { c.transform.rotation = (((c.transform.rotation || 0) + (a === "rot90" ? 90 : -90)) + 540) % 360 - 180; }); return; }
  if (a === "reencuadre") return reencuadrar(c);
  if (a === "seguir") return seguir(c);
  if (a === "quitar-seguimiento") { cambio(() => { delete c.keyframes.x; delete c.keyframes.y; delete c.keyframes.scale; }); return; }
  if (a === "color-reset") { cambio(() => { const lut = c.color_grading?.lut; c.color_grading = { lut }; }); return; }
  if (a === "curva-reset") { cambio(() => { if (c.color_grading?.curves) delete c.color_grading.curves[ST.curvaCanal]; }); return; }
  if (a === "color-auto") { const r = await api(`/api/studio/proyectos/${ST.pid}/color-auto`, { method: "POST", body: { asset_id: c.asset_id, t: srcT(c, clamp(ST.t, c.timeline_start, c.timeline_end - 0.01))[0] } }); cambio(() => { c.color_grading = { ...(c.color_grading || {}), ...r.color_grading }; }); toast("Color corregido ✓"); return; }
  if (a === "color-match") { const ref = clipDe($("#sx-ref")?.value); if (!ref) return toast("Elige el clip de referencia", "err");
    const r = await api(`/api/studio/proyectos/${ST.pid}/color-match`, { method: "POST", body: { asset_id: c.asset_id, t: srcT(c, clamp(ST.t, c.timeline_start, c.timeline_end - 0.01))[0], ref_asset_id: ref.asset_id, ref_t: ((ref.source_in || 0) + (ref.source_out || 0)) / 2 } });
    cambio(() => { c.color_grading = { ...(c.color_grading || {}), match: r.match }; }); toast("Color igualado ✓"); return; }
  if (a === "match-quitar") { cambio(() => { delete c.color_grading.match; }); return; }
  if (a === "gotero") { toast("Toca el color a quitar en el visor"); const cv = $("#st-cv"); const fn = (e) => { const r = cv.getBoundingClientRect(); const px = cv.getContext("2d").getImageData((e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height, 1, 1).data;
      cambio(() => { c.chroma_key.color = "#" + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, "0")).join(""); }); }; cv.addEventListener("pointerdown", fn, { once: true, capture: true }); return; }
  if (a === "abrir-diseno") { const as = asset(c?.asset_id); if (!as || as.type !== "image") return toast("El recorte con pincel es para imágenes", "err"); window.dsPortada?.(as.source_url, false); return; }
  if (a === "separar-voz") { const as = c && asset(c.asset_id); if (!as) return;
    const est = await api("/api/studio/pro/estado"); if (!est.demucs && await confirmar("Separar con IA (Demucs)", "Para una separación de calidad de estudio hay que instalar Demucs (~1-2 GB, una sola vez). Sin instalarlo se usa un método rápido por canales (funciona mejor con música estéreo).", "Instalar Demucs")) {
      toast("Instalando Demucs… (varios minutos)"); try { await api("/api/studio/audio/instalar-demucs", { method: "POST" }); toast("Demucs instalado ✓"); } catch (e) { toast(e.message, "err"); } }
    const j = await api(`/api/studio/proyectos/${ST.pid}/separar-voz`, { method: "POST", body: { asset_id: as.id } }); toast("Separando voz y música…");
    esperarJob(j, async (r) => { const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets);
      cambio(() => { for (const [kind, id] of Object.entries(r.assets)) { const na = asset(id); const tr = ST.p.tracks.find((t) => t.type === "audio" && !t.locked && !t.clips.some((x) => x.timeline_start < c.timeline_end && x.timeline_end > c.timeline_start)) || nuevaPista("audio", kind === "voz" ? "Voz" : "Música");
        const cc = { ...deep(c), id: uidJ("clip_"), asset_id: id, muted: false, volume: 1, link: c.link }; delete cc.transform; tr.clips.push(cc); if (na) na.kind = kind; } c.muted = true; });
      toast(`Voz y música separadas (${r.metodo}) ✓`); }); return; }
  if (a === "voz-off") return grabar({ video: false });
  if (a === "teleprompter") return grabar({ video: true, guion: "" });
  if (a === "capa-ajuste") { cambio(() => { const tr = ST.p.tracks.find((t) => t.type === "effect" && !t.locked) || nuevaPista("effect"); const cc = nuevoClipJ(null, ST.t, 3); delete cc.asset_id; cc.effect = { name: "ajuste", intensity: 1 }; cc.color_grading = { exposure: 0, contrast: 0.1, saturation: 0.1 }; tr.clips.push(cc); acomodar(tr, cc); ST.sel = cc.id; ST.inspTab = "efecto"; }); return; }
  if (a === "mosaico") { cambio(() => { const tr = ST.p.tracks.find((t) => t.type === "effect" && !t.locked) || nuevaPista("effect"); const cc = nuevoClipJ(null, ST.t, 3); delete cc.asset_id; cc.effect = { name: "mosaico", intensity: 0.6, w: 300, h: 300, style: "pixel" }; tr.clips.push(cc); acomodar(tr, cc); ST.sel = cc.id; ST.inspTab = "efecto"; }); toast("Arrástralo sobre lo que quieres tapar o usa Seguimiento"); return; }
  if (a === "sticker-ia") { location.hash = `#/studio/${ST.pid}/ai`; setTimeout(() => { const p = $("#ai-prompt"); if (p) p.value = `Sticker estilo calcomanía, borde blanco grueso, fondo blanco liso: ${$("#sx-st-prompt")?.value || ""}`; }, 400); return; }
  if (a === "tam-propio") { const w = Math.round(+$("#sx-w").value / 2) * 2, h = Math.round(+$("#sx-h").value / 2) * 2; if (w < 64 || h < 64 || w > 8192 || h > 8192) return toast("Tamaño entre 64 y 8192", "err");
    cambio(() => { Object.assign(ST.p.canvas, { width: w, height: h, aspect_ratio: `${w}x${h}` }); }); ajustarLienzo(); dibujar(); return; }
  if (a === "bilingue") { const idioma = $("#st-sub-trad")?.value || "en"; toast("Traduciendo…"); const r = await api(`/api/studio/proyectos/${ST.pid}/subtitulos/traducir`, { method: "POST", body: { idioma } });
    cambio(() => { for (const s of ST.p.captions.segments) s.text2 = r.segments.filter((x) => x.start < s.end - 0.05 && x.end > s.start + 0.05).map((x) => x.text).join(" "); ST.p.captions.bilingue = true; }); pintarPanelIzq(); toast("Segunda línea lista ✓"); return; }
  if (a === "muletillas") { await opServidor("quitar_muletillas", {}); pintarPanelIzq(); return; }
  if (a === "borrar-palabras") { const segs = ST.p.captions.segments; const rangos = [...ST.palSel].map((k) => { const [i, j] = k.split(":").map(Number); const s = segs[i]; const w = s.words?.length ? s.words[j] : { start: s.start, end: s.end }; return [Math.max(0, w.start - 0.02), w.end + 0.02]; });
    const unidos = rangos.sort((x, y) => x[0] - y[0]).reduce((acc, r) => { const u = acc[acc.length - 1]; if (u && r[0] <= u[1] + 0.05) u[1] = Math.max(u[1], r[1]); else acc.push([...r]); return acc; }, []);
    ST.palSel.clear(); await opServidor("cortar_rangos", { rangos: unidos }); pintarPanelIzq(); return; }
  if (a === "guion-video") { const idea = $("#sx-g-idea").value.trim(); if (!idea) return toast("Escribe la idea", "err"); b.disabled = true; b.innerHTML = `<span class="spinner"></span> Escribiendo guion…`;
    try { const g = await api("/api/studio/insight/guion", { method: "POST", body: { idea, plataforma: "TikTok", duracion: +$("#sx-g-dur").value, tono: "enérgico" } }); await guardarYa();
      const j = await api(`/api/studio/proyectos/${ST.pid}/guion-a-video`, { method: "POST", body: { guion: g, voz: $("#sx-g-voz").value } }); toast("Armando el video (voz, stock y textos)… no edites mientras tanto");
      esperarJob(j, async () => { const p = await api(`/api/studio/proyectos/${ST.pid}`); mezclarAssets(p.assets); cambio(() => { ST.p.tracks = p.tracks; ST.p.captions = p.captions; }); toast("Video armado desde el guion ✓"); });
    } finally { b.disabled = false; b.innerHTML = `${ico("film")} Crear video desde guion`; } return; }
  if (a === "a-shorts") { const id = $("#sx-largo").value; if (!id) return; const r = await api(`/api/studio/proyectos/${ST.pid}/a-shorts`, { method: "POST", body: { asset_id: id } });
    toast("Buscando los mejores momentos en Clipora…"); if (await confirmar("Video largo a cortos", "Clipora está sacando los clips verticales con subtítulos. ¿Quieres ver el progreso ahora?", "Ver")) location.hash = `#/proyecto/${r.clipora_id}`; return; }
  if (a === "paleta-nueva") { MARCA.paletas = [...(MARCA.paletas || []), ["#FF3D6E", "#FF8A1F", "#FFD52E", "#FFFFFF", "#111111"]]; MARCA = await api("/api/studio/marca", { method: "PUT", body: { paletas: MARCA.paletas } }); pintarPanelIzq(); return; }
}
document.addEventListener("input", (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !root.contains(ev.target) || !ST.p) return;
  const t = ev.target;
  if (t.dataset.sxp) { cambioSuave(() => { ST.p.canvas[t.dataset.sxp] = t.type === "range" ? +t.value : t.value; }); const o = t.parentElement.querySelector("output"); if (o) o.textContent = (+t.value).toFixed(2); dibujar(); }
});
document.addEventListener("change", async (ev) => {
  const root = $("#studio"); if (!root || root.hidden || !root.contains(ev.target) || !ST.p) return;
  const t = ev.target; const c = ST.sel && clipDe(ST.sel);
  try {
    if (t.id === "sx-carpeta") { const fs = [...t.files].filter((f) => /\.(mp4|mov|mkv|webm|m4v|avi|mp3|wav|m4a|aac|ogg|flac|png|jpe?g|webp|cube)$/i.test(f.name)); t.value = ""; if (!fs.length) return toast("No hay medios en esa carpeta", "err");
      for (let i = 0; i < fs.length; i += 6) await subirArchivos(fs.slice(i, i + 6)); return; }
    if (t.id === "sx-fuente" && t.files[0]) { const fd = new FormData(); fd.append("archivo", t.files[0]); MARCA = await api("/api/studio/fuentes", { method: "POST", body: fd }); await cargarMarca(); toast("Fuente agregada ✓"); pintarPanelIzq(); return; }
    if (t.id === "sx-logo" && t.files[0]) { const fd = new FormData(); fd.append("archivo", t.files[0]); MARCA = await api("/api/studio/marca/logo", { method: "POST", body: fd }); toast("Logo guardado ✓"); pintarPanelIzq(); return; }
    if (t.matches("[data-sx-pal-col]")) { const [i, j] = t.dataset.sxPalCol.split(":").map(Number); MARCA.paletas[i][j] = t.value; MARCA = await api("/api/studio/marca", { method: "PUT", body: { paletas: MARCA.paletas } }); return; }
    if (t.id === "sx-subs-imp" && t.files[0]) { const f = t.files[0]; const segs = parsearSubs(await f.text(), f.name); t.value = ""; if (!segs.length) return toast("No se encontraron subtítulos en el archivo", "err");
      cambio(() => { ST.p.captions = { ...(ST.p.captions || {}), segments: segs }; }); pintarPanelIzq(); toast(`${segs.length} subtítulos importados ✓`); return; }
    if (t.matches("[data-sx-cap]")) { cambio(() => { ST.p.captions[t.dataset.sxCap] = t.checked; }); return; }
    if (t.matches("[data-sx-on]") && c) { const k = t.dataset.sxOn; cambio(() => { if (!t.checked) delete c.text[k]; else c.text[k] = k === "glow" ? "#FF3DDB" : { from: 0, to: 100, prefix: "", suffix: "", decimals: 0 }; }); return; }
    if (t.dataset.k?.startsWith("text.counter.") && c) { const k = t.dataset.k.split(".")[2]; cambio(() => { c.text.counter[k] = ["from", "to", "decimals"].includes(k) ? +t.value : t.value; }); return; }
  } catch (e) { toast(e.message, "err"); }
});

window.STX = { tabs, cuerpo, extra, despuesInsp, proyectoExtra, panelExtra, despuesPanel, antesDeExportar,
  disenarPortada: () => { const a = asset(ST.p.cover); window.dsPortada?.(a?.source_url || null, true); } };
})();
