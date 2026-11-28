/* Clipora Studio — interfaz (SPA sin dependencias; hls.js opcional para ver lives). */
"use strict";

// ====================================================================== utilidades
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ico = (n, cls = "") => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const deep = (o) => JSON.parse(JSON.stringify(o));

async function api(url, opts = {}) {
  const o = { ...opts, headers: { ...(opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) } };
  if (o.body && typeof o.body !== "string" && !(o.body instanceof FormData)) o.body = JSON.stringify(o.body);
  const r = await fetch(url, o);
  let j = null;
  try { j = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) throw new Error((j && j.detail) || `Error ${r.status}`);
  return j;
}

function fmtDur(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
}
function fmtT(s) { // con décimas
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60), x = s - m * 60;
  return `${m}:${x.toFixed(1).padStart(4, "0")}`;
}
function fmtMin(s) { return s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 60)} min`; }
function fmtBytes(b) {
  if (!b) return "0 MB";
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b >= 100 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
}
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function fmtFecha(ts) {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  return `${d.getDate()} ${MESES[d.getMonth()]}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function fmtMoneda(n) { return (Number(n) || 0).toLocaleString("es", { style: "currency", currency: S.ajustes.moneda || "USD", maximumFractionDigits: 2 }); }

function toast(msg, tipo = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${tipo}`;
  el.innerHTML = `${ico(tipo === "err" ? "x" : "check")}<span>${esc(msg)}</span>`;
  $("#toasts").append(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = ".3s"; setTimeout(() => el.remove(), 300); }, tipo === "err" ? 6000 : 3200);
}

function modal(html, { ancho = false, alCerrar } = {}) {
  const root = $("#modal-root");
  root.innerHTML = `<div class="modal ${ancho ? "ancho" : ""}" role="dialog">${html}</div>`;
  const cerrar = () => { root.innerHTML = ""; alCerrar && alCerrar(); document.removeEventListener("keydown", tecla); };
  const tecla = (e) => { if (e.key === "Escape") cerrar(); };
  root.onclick = (e) => { if (e.target === root || e.target.closest("[data-cerrar]")) cerrar(); };
  document.addEventListener("keydown", tecla);
  return { el: root.firstElementChild, cerrar };
}
function confirmar(titulo, texto, boton = "Borrar") {
  return new Promise((res) => {
    const m = modal(`<h3>${esc(titulo)}</h3><p class="muted">${esc(texto)}</p>
      <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn peligro" id="ok">${esc(boton)}</button></div>`,
    { alCerrar: () => res(false) });
    $("#ok", m.el).onclick = () => { res(true); m.cerrar(); }; // primero «sí»: al cerrar se resolvía «no» y nunca se borraba nada
  });
}
function pedirTexto(titulo, valor = "", boton = "Guardar") {
  return new Promise((res) => {
    const m = modal(`<h3>${esc(titulo)}</h3><input class="input" id="txt" value="${esc(valor)}">
      <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="ok">${esc(boton)}</button></div>`,
    { alCerrar: () => res(null) });
    const inp = $("#txt", m.el); inp.focus(); inp.select();
    const ok = () => { const v = inp.value.trim(); res(v || null); m.cerrar(); };
    $("#ok", m.el).onclick = ok;
    inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
  });
}

// ====================================================================== estado
const DEF_PERSO = { duracion: "15-60", formato: "9:16", modo: "con-ia", tipo: "automatico", division: "auto", estilo: "pop-verde", subtitulos: true, detectar_rostros: true, cantidad: 0,
  censura: "no", censura_nivel: "normal", unico: "apagado", quitar_silencios: false, gancho: false, barra: false, enfasis: false, subs_pos: "estilo" };
const RES_NOM = { "720": "720p", "1080": "1080p", "1440": "2K", "2160": "4K", "2880": "5K", "4320": "8K" };
const RES_INFO = [["720", "720p", "720 × 1280 · borrador rápido"], ["1080", "1080p", "1080 × 1920 · estándar"], ["1440", "2K", "1440 × 2560 · nítido"],
  ["2160", "4K", "2160 × 3840 · máxima calidad"], ["2880", "5K", "2880 × 5120 · ultra (lento)"], ["4320", "8K", "4320 × 7680 · extremo (muy lento)"]];
const resNom = () => RES_NOM[S.ajustes.render_resolucion] || "";
const ANIM_NOM = { rebote: "Rebote", aparecer: "Aparecer", maquina: "Máquina de escribir", karaoke: "Karaoke", zoom: "Zoom pop", deslizar: "Deslizar", sacudir: "Sacudir", brillo: "Brillo neón" };
const FORMATOS = ["9:16", "4:5", "3:4", "2:3", "1:1", "4:3", "16:9", "21:9"];
function cargarLocal(k, d) { try { return { ...d, ...(JSON.parse(localStorage.getItem(k)) || {}) }; } catch { return { ...d }; } }
function guardarLocal(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } }

const S = {
  proyectos: [], stats: { clips: 0, segundos: 0, lives: 0, videos: 0 }, clips: [], estilos: [], ajustes: {}, sistema: {},
  filtro: "todos", filtroClips: "todos", busqueda: "",
  persoLive: cargarLocal("clipora.persoLive", { ...DEF_PERSO, cantidad: 0 }),
  persoVideo: cargarLocal("clipora.persoVideo", DEF_PERSO),
  abierto: { live: false, video: false }, seleccion: new Set(), modoSel: false, ruta: "", archivo: null,
};

const OPC = {
  duracion: [["15-30", "15–30 s"], ["15-60", "15–60 s"], ["30-60", "30–60 s"], ["60-90", "60–90 s"], ["60-180", "1–3 min"], ["180-300", "3–5 min"], ["300-600", "5–10 min"]],
  formato: [["9:16", "Vertical 9:16"], ["4:5", "4:5"], ["3:4", "3:4"], ["2:3", "2:3"], ["1:1", "Cuadrado 1:1"], ["4:3", "4:3"], ["16:9", "Horizontal 16:9"], ["21:9", "Cine 21:9"]],
  censura: [["no", "Sin censura"], ["texto", "Solo en el texto"], ["pitido", "Texto + pitido 🔊"], ["silencio", "Texto + silencio"]],
  censura_nivel: [["suave", "Suave (solo lo más fuerte)"], ["normal", "Normal"], ["estricto", "Estricto (también insultos leves)"]],
  unico: [["apagado", "Apagado", "El clip sale igual al original.", "x"], ["suave", "Suave", "Velocidad +3 %, tono, zoom y color leves. Casi imperceptible.", "sparkle"],
    ["medio", "Medio", "+ espejo a veces, giro leve, encuadre en movimiento, viñeta y grano.", "bolt"], ["fuerte", "Fuerte", "+ espejo, voz más distinta, marco y color marcado.", "star"],
    ["extremo", "Extremo", "Todo al máximo: para resubir contenido muy vigilado.", "shield"]],
  division: [["auto", "Automática (director)"], ["director", "Director: 1 o 2 cámaras"], ["camara", "Sigue al que habla"], ["1", "1 persona"], ["2", "Dividida 2"], ["3", "Dividida en 3"], ["esquina", "Persona en esquina"], ["gameplay", "Gameplay"], ["ajustar", "Pantalla completa"]],
  subs_pos: [["estilo", "Como el estilo"], ["arriba", "Arriba"], ["medio", "En el medio"], ["abajo", "Abajo"], ["manual", "Donde yo quiera"]],
  cantidad: [[0, "Todos los buenos"], [5, "5 clips"], [10, "10 clips"], [20, "20 clips"], [40, "40 clips"]],
  modo: [["sin-ia", "Sin IA", "Picos de audio y energía. Rápido y gratis.", "bolt"], ["con-ia", "Con IA", "Ve todo el video, puntúa cada momento y saca todos los buenos con título.", "sparkle"], ["con-agente", "Con mi agente", "La IA sigue tus instrucciones de Ajustes › Agente.", "robot"]],
};
const DIV_ICO = { "1": "person", "2": "rows2", "3": "rows3", esquina: "pip", gameplay: "game", ajustar: "fit", auto: "sparkle", camara: "face", director: "users" };
const POS_SUBS = { estilo: null, arriba: { x: 0.5, y: 0.24 }, medio: { x: 0.5, y: 0.55 }, abajo: { x: 0.5, y: 0.84 } };
const DIV_NOM = Object.fromEntries(OPC.division);

// ====================================================================== router
const RUTAS = {
  "": pgInicio, trabajos: pgTrabajos, descargas: pgDescargas, rostros: pgRostros, estilos: pgEstilos,
  edicion: pgEdicion, ventas: pgVentas, ajustes: pgAjustes, soporte: pgSoporte, proyecto: pgProyecto, editor: abrirEditor,
  calendario: (...a) => pgCalendario(...a), highlights: (...a) => pgHighlights(...a), camweb: (...a) => pgCamweb(...a),
};
const TITULOS = { "": "Inicio", trabajos: "Trabajos realizados", descargas: "Descargas y grabaciones", rostros: "Rostros guardados", estilos: "Estilos de subtítulos", edicion: "Edición", ventas: "Ventas", ajustes: "Ajustes", soporte: "Soporte y contacto", proyecto: "Proyecto", calendario: "Programador social", highlights: "Highlights", camweb: "Cámara web" };

async function navegar() {
  const partes = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  const [ruta, ...args] = partes;
  document.body.classList.remove("menu-abierto");
  if (ruta !== "editor") cerrarEditor(false);
  if (ruta !== "studio" && window.cerrarStudio) window.cerrarStudio();
  S.ruta = ruta;
  const nav = ruta === "proyecto" ? "" : ruta;
  $$("[data-ruta]").forEach((a) => a.classList.toggle("activo", (a.dataset.ruta === "inicio" ? "" : a.dataset.ruta) === nav && a.closest(".nav")));
  $("#crumbs").innerHTML = `<span>Clipora</span><span>/</span><b>${esc(TITULOS[ruta] || "Inicio")}</b>`;
  const fn = RUTAS[ruta] || pgInicio;
  if (ruta === "editor") return fn(...args);
  limpiarPlayer();
  const v = $("#view");
  v.style.animation = "none"; void v.offsetWidth; v.style.animation = "";
  await fn(...args);
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", navegar);

// ====================================================================== datos
async function cargarProyectos() {
  const r = await api("/api/proyectos");
  S.proyectos = r.proyectos; S.stats = r.stats;
  const vivos = S.proyectos.filter((p) => p.grabando);
  const pill = $("#pill-live");
  pill.hidden = !vivos.length;
  if (vivos.length) { pill.href = `#/proyecto/${vivos[0].id}`; $("#pill-live-txt").textContent = vivos.length > 1 ? `${vivos.length} lives` : (vivos[0].duracion_live > 0 ? `En vivo · ${fmtDur(vivos[0].duracion_live)}` : "Conectando…"); }
  return r;
}
async function cargarClips() { S.clips = await api("/api/clips"); return S.clips; }
async function cargarBase() {
  const [aj, est, sis] = await Promise.all([api("/api/ajustes"), api("/api/estilos"), api("/api/sistema")]);
  S.ajustes = aj; S.estilos = est; S.sistema = sis; S.sistema.ia_listo = !!(sis.ia && sis.whisper);
  $("#side-version").textContent = `Clipora v${sis.version}`;
  if (window.cargarPro) await cargarPro();
  const fila = RES_INFO.find((r) => r[0] === String(aj.render_resolucion));
  $("#side-res").textContent = fila ? fila[2].split(" · ")[0] + ` · ${fila[1]}` : "";
  const falta = [!sis.ffmpeg && "ffmpeg", !sis.ytdlp && "yt-dlp"].filter(Boolean);
  $("#sys-estado").innerHTML = falta.length ? `<span class="dot warn"></span><span>Falta: ${falta.join(", ")}</span>`
    : `<span class="dot ok"></span><span>Listo${sis.whisper ? " · subtítulos" : ""}${sis.ia ? " · IA" : ""}</span>`;
}

const sinSubs = (c) => c.estado !== "error" && c.subs !== "apagado" && c.edicion?.subtitulos !== false
  && (Array.isArray(c.palabras) ? c.palabras.length : (c.n_palabras ?? 1)) === 0;
const MOTIVO_SUBS = (c) => (c.subs && !["ok", "apagado"].includes(c.subs)) ? c.subs : "Este clip no tiene subtítulos";
const enProceso = (p) => ["pendiente", "descargando", "analizando", "conectando", "grabando", "procesando"].includes(p.estado);
const clipEnProceso = (c) => ["en cola", "renderizando"].includes(c.estado);

// sondeo: refresca sólo lo que está en pantalla
let sondeo = null;
function programarSondeo() {
  clearTimeout(sondeo);
  sondeo = setTimeout(async () => {
    try {
      if (!$("#editor").hidden) return programarSondeo();
      if (S.ruta === "") { await cargarProyectos(); await cargarClips(); pintarListaProyectos(); pintarStatsYUltimos(); }
      else if (S.ruta === "proyecto") await refrescarProyecto();
      else if (["trabajos", "edicion"].includes(S.ruta) && S.clips.some(clipEnProceso)) { await cargarClips(); S.ruta === "trabajos" ? pintarGridTrabajos() : null; }
      else await cargarProyectos();
    } catch { /* servidor ocupado */ }
    programarSondeo();
  }, 2500);
}

// ====================================================================== componentes
function personalizar(clave, esLive) {
  const o = S[clave];
  const resumen = [`clips de ${OPC.duracion.find((d) => d[0] === o.duracion)?.[1] || o.duracion}`, o.formato,
    o.modo === "sin-ia" ? "sin IA" : o.modo === "con-ia" ? "con IA" : "mi agente",
    esLive ? `tipo ${o.tipo === "automatico" ? "automático" : "manual"}` : (o.cantidad ? `${o.cantidad} clips` : "todos los buenos"), (DIV_NOM[o.division] || "").toLowerCase(),
    o.censura && o.censura !== "no" ? "censura" : "", o.unico && o.unico !== "apagado" ? `único ${o.unico}` : "",
    [o.quitar_silencios && "sin pausas", o.gancho && "gancho", o.barra && "barra", o.enfasis && "zoom"].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const iaFalta = (o.modo === "con-ia" || o.modo === "con-agente") && S.sistema.ia_listo === false;
  const chips = (campo, lista) => `<div class="chips">${lista.map(([v, t]) => `<button class="chip ${String(o[campo]) === String(v) ? "on" : ""}" data-perso="${clave}" data-campo="${campo}" data-valor="${v}">${t}</button>`).join("")}</div>`;
  return `<div class="perso ${S.abierto[esLive ? "live" : "video"] ? "abierto" : ""}" data-perso-box="${esLive ? "live" : "video"}">
    <div class="perso-head" data-accion="toggle-perso">${ico("sliders")}<b>Personalizar</b><span class="resumen">${esc(resumen)}</span>${ico("chev")}</div>
    <div class="perso-body">
      <div class="opt-group"><label>Duración de cada clip</label>${chips("duracion", OPC.duracion)}</div>
      <div class="opt-group"><label>Idioma del video</label>${chips("idioma", [["", "Como en Ajustes"], ["es", "Español"], ["en", "Inglés"], ["pt", "Portugués"], ["auto", "Detectar"]])}</div>
      <div class="opt-group"><label>Formato</label>${chips("formato", OPC.formato)}</div>
      <div class="opt-group"><label>Velocidad del video</label>${chips("velocidad", VELOCIDADES)}</div>
      <div class="opt-group"><label>Color del video</label>${chips("filtro", FILTROS)}</div>
      <div class="opt-group"><label>División de la pantalla</label>${chips("division", OPC.division)}
        ${["auto", "director", "camara"].includes(o.division) ? `<p class="small muted" style="margin:.5rem 0 0">${ico("face")} ${o.division === "camara" ? "La cámara sigue a la persona que está hablando y la mantiene centrada aunque se mueva." : "Cuando habla una persona, la cámara la sigue; cuando conversan dos o más, la pantalla se divide en dos con quienes hablan, siempre bien encuadrados."} Funciona en videos y en lives.</p>` : ""}</div>
      <div class="opt-group"><label>Cómo elegir los momentos</label><div class="mode-cards">${OPC.modo.map(([v, t, d, i]) =>
        `<button class="mode ${o.modo === v ? "on" : ""}" data-perso="${clave}" data-campo="modo" data-valor="${v}"><b>${ico(i)}${t}</b><small>${d}</small></button>`).join("")}</div>
        ${iaFalta ? `<div class="aviso aviso-accion">${ico("sparkle")}<span>El modo con IA aún no está activado en este equipo: sin él se usará el modo sin IA.</span><a class="btn sm primario" href="#/ajustes" data-ir-ajuste="ia">${ico("bolt")} Activar IA</a></div>` : ""}</div>
      ${esLive ? `<div class="opt-group"><label>Tipo de clipeo</label>${chips("tipo", [["automatico", "Automático (corta solo en los picos)"], ["manual", "Manual (tú decides cuándo)"]])}</div>`
        : `<div class="opt-group"><label>Cantidad</label>${chips("cantidad", OPC.cantidad)}</div>`}
      <div class="opt-group"><label>Estilo de subtítulos</label>${chips("estilo", S.estilos.map((e) => [e.id, e.nombre]))}</div>
      <div class="opt-group"><label>Posición de los subtítulos <span class="hint">en el editor los puedes arrastrar a donde quieras</span></label>${chips("subs_pos", OPC.subs_pos)}${o.subs_pos === "manual" ? padSubsOpciones(clave, o) : ""}</div>
      <div class="opt-group row wrap" style="gap:1.4rem">
        <label class="switch"><input type="checkbox" data-perso="${clave}" data-campo="subtitulos" ${o.subtitulos ? "checked" : ""}>Subtítulos automáticos</label>
        <label class="switch"><input type="checkbox" data-perso="${clave}" data-campo="detectar_rostros" ${o.detectar_rostros ? "checked" : ""}>Detectar rostros${esLive ? " mientras graba" : ""}</label>
      </div>
      <div class="opt-group"><label>${ico("beep")} Censurar malas palabras</label>${chips("censura", OPC.censura)}
        ${o.censura && o.censura !== "no" ? `<div style="margin-top:.5rem">${chips("censura_nivel", OPC.censura_nivel)}</div>` : ""}</div>
      <div class="opt-group"><label>${ico("shield")} Clip único <span class="pro">ANTI-COPIA</span> <span class="hint">cada clip sale con velocidad, voz, encuadre y color distintos al original</span></label>
        <div class="mode-cards cinco">${OPC.unico.map(([v, t, d, i]) => `<button class="mode ${o.unico === v ? "on" : ""}" data-perso="${clave}" data-campo="unico" data-valor="${v}"><b>${ico(i)}${t}</b><small>${d}</small></button>`).join("")}</div></div>
      ${(S.marcas || []).length ? `<div class="opt-group"><label>${ico("tag")} Kit de marca</label>${chips("marca", [["", "Ninguno"]].concat(S.marcas.map((m) => [m.id, m.nombre])))}</div>` : ""}
      <div class="opt-group"><label>${ico("wand")} Edición pro <span class="pro">PREMIUM</span></label><div class="extras">
        ${[["quitar_silencios", "cut", "Cortar silencios", "Quita las pausas: el clip va directo al grano (jump cuts)"], ["gancho", "text", "Título gancho", "El título aparece grande los primeros 3 s"],
          ["barra", "ruler", "Barra de progreso", "Una barra que avanza: la gente se queda hasta el final"], ["enfasis", "bolt", "Zoom en los picos", "Golpes de zoom cuando suben los gritos o las risas"],
          ["emojis", "sparkle", "Emojis automáticos", "Emojis a color sobre las palabras clave"], ["broll", "film", "Auto B-Roll", "Videos de archivo (Pexels) sobre los temas que se mencionan"]].map(([k, i, t, d]) =>
          `<label class="extra ${o[k] ? "on" : ""}"><input type="checkbox" data-perso="${clave}" data-campo="${k}" ${o[k] ? "checked" : ""}>${ico(i)}<span><b>${t}</b><small>${d}</small></span></label>`).join("")}</div></div>
    </div></div>`;
}

function tarjetaClip(c, { pid, sel = false, sub = "" } = {}) {
  const p = pid || c.proyecto;
  const img = c.miniatura ? `/api/proyectos/${p}/archivo/${c.miniatura}?v=${Math.round(c.renderizado || 0)}` : "";
  const proc = clipEnProceso(c);
  const estado = c.estado === "error" ? `<div class="clip-estado"><div>${ico("x")}<br>Error al renderizar<br><button class="btn sm" data-accion="rerender" data-p="${p}" data-c="${c.id}" style="margin-top:.5rem">Reintentar</button></div></div>`
    : proc ? `<div class="clip-estado"><div><div class="ring" style="--p:${c.progreso || 0}"></div>${c.estado === "en cola" ? "En cola" : `Renderizando ${c.progreso || 0}%`}</div></div>` : "";
  return `<div class="clip ${sel ? "sel" : ""}" data-clip="${c.id}" data-p="${p}">
    <div class="clip-img" style="${img ? `background-image:url('${img}')` : ""}"></div>
    <div class="clip-top"><span class="score ${c.puntaje >= 75 ? "alto" : ""}">${ico("star", "")} ${Math.round(c.puntaje || 0)}</span><span class="dur">${fmtDur(c.duracion)}</span></div>
    ${sinSubs(c) && !proc ? `<span class="sin-subs" title="${esc(MOTIVO_SUBS(c))}">${ico("text")} Sin subtítulos</span>` : ""}
    <div class="clip-body"><div class="clip-title">${esc(c.titulo)}</div><div class="clip-sub">${esc(sub || c.proyecto_nombre || "")}</div>${barrasMini(c)}</div>
    ${S.modoSel ? `<div class="marca-sel">${sel ? ico("check") : ""}</div>` : `<div class="clip-hover">
      <button class="icon-btn" title="Ver" data-accion="ver-clip">${ico("play")}</button>
      <button class="icon-btn" title="Editar" data-accion="editar-clip">${ico("edit")}</button>
      ${sinSubs(c) ? `<button class="icon-btn" title="Generar subtítulos" data-accion="subtitular-clip">${ico("text")}</button>` : ""}
      ${c.estado === "listo" ? `<a class="icon-btn" title="Descargar" href="/api/proyectos/${p}/clips/${c.id}/descargar" data-stop>${ico("download")}</a>` : ""}</div>`}
    ${estado}</div>`;
}

function tarjetaProyecto(p) {
  const tag = p.tipo === "live" ? `<span class="tag live">${ico("live")} Live</span>` : `<span class="tag video">${ico("video")} Video</span>`;
  const est = p.estado === "error" ? `<span class="tag err">Error</span>` : p.grabando ? `<span class="tag live"><span class="rec"></span> Grabando</span>`
    : enProceso(p) ? `<span class="tag run">${esc(p.estado)}</span>` : "";
  const img = p.portada ? `background-image:url('/api/proyectos/${p.id}/archivo/${p.portada}')` : "";
  const modo = { "sin-ia": "Sin IA", "con-ia": "Con IA", "con-agente": "Mi agente" }[p.opciones?.modo] || "";
  return `<div class="proy" data-proy="${p.id}">
    <a class="proy-thumb" href="#/proyecto/${p.id}" style="${img}">${img ? "" : ico(p.tipo === "live" ? "live" : "video")}</a>
    <div class="proy-info"><div class="row" style="gap:.35rem">${tag}${est}</div>
      <a href="#/proyecto/${p.id}"><div class="proy-nombre">${esc(p.nombre)}</div></a>
      <div class="proy-meta">${fmtFecha(p.creado)} · ${modo} · ${p.n_clips} clips${p.grabando ? ` · ${fmtDur(p.duracion_live)}` : ""}</div>
      ${enProceso(p) && !p.grabando ? `<div class="barra"><i style="width:${p.progreso || 2}%"></i></div><div class="proy-meta" style="margin-top:.3rem">${esc(p.mensaje || "")}</div>` : ""}
      ${p.estado === "error" ? `<div class="proy-meta" style="color:#ff8aa6;white-space:normal">${esc((p.mensaje || "").slice(0, 160))}</div>` : ""}
    </div>
    <div class="proy-acc">
      <a class="btn sm" href="#/proyecto/${p.id}">Abrir</a>
      <button class="icon-btn" title="Renombrar" data-accion="renombrar-proy">${ico("edit")}</button>
      <button class="icon-btn peligro" title="Borrar" data-accion="borrar-proy">${ico("trash")}</button>
    </div></div>`;
}

// ====================================================================== INICIO
async function pgInicio() {
  await Promise.all([cargarProyectos(), cargarClips()]);
  $("#view").innerHTML = `
    <h1 class="h-hero"><span class="grad">¿Qué vamos a</span> <span class="grad-2">clipear</span> hoy?</h1>
    <p class="sub">Pega un link y Clipora encuentra los mejores momentos — en vertical, con subtítulos y hasta 4K.</p>
    ${bannerSubs()}
    <div class="grid-home">
      <div class="stack">
        <section class="card">
          <h2 class="card-title"><span class="ico ico-live"><span class="rec"></span></span>Clips de un live</h2>
          <div class="field-label"><span class="dot-src"></span>Link del live <span class="hint">Twitch, Kick, YouTube Live, TikTok Live…</span></div>
          <div class="row"><input class="input grow" id="url-live" placeholder="https://www.twitch.tv/canal  ·  https://kick.com/canal  ·  link de YouTube Live" autocomplete="off"><button class="icon-btn" title="Borrar el link" data-accion="limpiar-link" data-campo="url-live">${ico("x")}</button></div>
          ${campoPrompt("persoLive")}
          ${personalizar("persoLive", true)}
          <button class="btn cta" data-accion="empezar-live">${ico("live")} Empezar a grabar</button>
          <p class="note">La conexión tarda de 10 a 20 segundos. Luego ves el live aquí mismo y generas los clips cuando quieras.</p>
        </section>
        <section class="card">
          <h2 class="card-title"><span class="ico ico-video">${ico("film")}</span>Clips de un video grabado</h2>
          <div class="field-label"><span class="dot-src" style="background:var(--brand-2)"></span>Video <span class="hint">YouTube, Vimeo, Twitch, Kick, Rumble, TikTok, X, Facebook, LinkedIn, Zoom, Loom, Google Drive, Dropbox… o un archivo</span></div>
          <div class="row"><input class="input grow" id="url-video" placeholder="Link de YouTube, Vimeo, Zoom, Loom, Google Drive, Dropbox…" autocomplete="off"><button class="icon-btn" title="Borrar el link" data-accion="limpiar-link" data-campo="url-video">${ico("x")}</button>
            <label class="btn">${ico("upload")} Subir archivo<input type="file" id="archivo" accept="video/*,.mkv,.mov,.mp4,.webm" hidden></label></div>
          <div class="small muted" id="archivo-nombre" style="margin-top:.5rem">o arrastra el video aquí</div>
          ${campoPrompt("persoVideo")}
          ${personalizar("persoVideo", false)}
          <button class="btn cta amarillo" data-accion="generar-video">${ico("sparkle")} Generar clips</button>
        </section>
      </div>
      <section class="card">
        <div class="row"><h2 class="h2">${ico("folder")} Mis proyectos <span class="count" id="n-proy"></span></h2></div>
        <div class="filtros">${[["todos", "Todos", ""], ["live", "Lives", '<span class="rec"></span>'], ["video", "Videos", ico("video")]].map(([v, t, i]) =>
          `<button class="filtro ${S.filtro === v ? "on" : ""}" data-filtro="${v}">${i}${t}</button>`).join("")}</div>
        <div class="lista-proy" id="lista-proy"></div>
      </section>
    </div>
    <div class="stats" id="stats"></div>
    <div class="sec-head"><h2 class="h2">${ico("clock")} Últimos trabajos</h2><div class="acc"><a class="btn sm" href="#/trabajos">Ver todos</a></div></div>
    <div class="strip" id="ultimos"></div>`;
  pintarListaProyectos(); pintarStatsYUltimos();
  pintarArchivo();
}
function pintarArchivo() {
  const el = $("#archivo-nombre"); if (!el) return;
  el.innerHTML = S.archivo ? `Archivo: <b>${esc(S.archivo.name)}</b> (${fmtBytes(S.archivo.size)}) <button class="btn sm peligro" data-accion="quitar-archivo" style="margin-left:.4rem">${ico("x")} Quitar</button>` : "o arrastra el video aquí";
}
function pintarListaProyectos() {
  const el = $("#lista-proy"); if (!el) return;
  const ps = S.proyectos.filter((p) => S.filtro === "todos" || p.tipo === S.filtro);
  $("#n-proy").textContent = `(${S.proyectos.length})`;
  const html = ps.length ? ps.map(tarjetaProyecto).join("") : `<div class="vacio">${ico("folder")}<br>Aún no hay proyectos.<br>Pega un link a la izquierda para empezar.</div>`;
  // solo se redibuja si algo cambió: si no, un clic en «Borrar» justo durante el refresco se perdía
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
}
function pintarStatsYUltimos() {
  const st = $("#stats"); if (!st) return;
  st.innerHTML = `<span>${ico("scissors")}<b>${S.stats.clips}</b> clips listos</span><span>${ico("clock")}<b>${fmtMin(S.stats.segundos)}</b> de clips</span>
    <span>${ico("live")}<b>${S.stats.lives}</b> lives</span><span>${ico("video")}<b>${S.stats.videos}</b> videos</span>`;
  const ult = S.clips.slice(0, 14);
  const html = ult.length ? ult.map((c) => tarjetaClip(c)).join("") : `<div class="vacio" style="grid-column:1/-1;width:100%">Tus clips aparecerán aquí.</div>`;
  const u = $("#ultimos"); if (u._html !== html) { u.innerHTML = html; u._html = html; }
}

// ====================================================================== PROYECTO
let hls = null;
function soltarVideos() {
  limpiarPlayer();
  $$("video, audio").forEach((v) => { try { v.pause(); v.removeAttribute("src"); v.load(); } catch { /* */ } });
}
function limpiarPlayer() { if (hls) { hls.destroy(); hls = null; } if (fotoTimer) { clearInterval(fotoTimer); fotoTimer = null; } }

async function pgProyecto(pid) {
  let p;
  try { p = await api(`/api/proyectos/${pid}`); } catch { $("#view").innerHTML = `<div class="vacio">Proyecto no encontrado.</div>`; return; }
  S.proy = p;
  $("#crumbs b").textContent = p.nombre;
  $("#view").innerHTML = `
    <div class="page-head"><div><div class="row" style="gap:.4rem;margin-bottom:.6rem">${p.tipo === "live" ? `<span class="tag live">${ico("live")} Live</span>` : `<span class="tag video">${ico("video")} Video</span>`}<span id="p-estado"></span></div>
      <h1 class="h-hero" style="font-size:2rem" id="p-nombre">${esc(p.nombre)}</h1><p class="sub" id="p-sub"></p></div>
      <div class="row"><button class="btn" data-accion="renombrar-proy" data-pid="${p.id}">${ico("edit")} Renombrar</button>
      <button class="btn peligro" data-accion="borrar-proy" data-pid="${p.id}">${ico("trash")} Borrar</button></div></div>
    <div class="proy-head">
      <div class="card" style="padding:.8rem"><div class="player" id="player"><div class="vacio" style="border:0;height:100%;display:grid;place-items:center" id="player-vacio"><div><span class="spinner"></span><br><br><span id="player-msg">Preparando video…</span></div></div></div></div>
      <div class="card" id="p-panel"></div>
    </div>
    <div class="sec-head"><h2 class="h2">${ico("scissors")} Clips <span class="count" id="p-nclips"></span></h2>
      <div class="acc"><span id="ctrl-res" class="row" style="gap:.4rem"></span><button class="btn sm" data-accion="clip-manual" data-pid="${p.id}">${ico("plus")} Clip a mano</button></div></div>
    <div class="grid-clips" id="p-clips"></div>`;
  pintarProyecto(p);
}
async function refrescarProyecto() {
  if (!S.proy) return;
  const p = await api(`/api/proyectos/${S.proy.id}`);
  const antes = S.proy; S.proy = p;
  pintarProyecto(p, antes);
}
function pintarProyecto(p, antes) {
  $("#p-estado").innerHTML = p.estado === "error" ? `<span class="tag err">Error</span>` : p.grabando ? `<span class="tag live"><span class="rec"></span> Grabando</span>`
    : enProceso(p) ? `<span class="tag run"><span class="spinner" style="width:.7rem;height:.7rem"></span> ${esc(p.estado)}</span>` : `<span class="tag ok">${ico("check")} Listo</span>`;
  $("#p-sub").textContent = `${fmtFecha(p.creado)}${p.canal ? " · " + p.canal : ""}${p.plataforma ? " · " + p.plataforma : ""}${p.info?.ancho ? ` · fuente ${p.info.ancho}×${p.info.alto}` : ""}`;
  $("#p-nombre").textContent = p.nombre;
  const op = p.opciones || {};
  const enVivo = p.grabando;
  $("#p-panel").innerHTML = `${etapasProyecto(p)}
    ${enVivo ? `<h3 class="card-title" style="margin-bottom:.4rem"><span class="ico ico-live"><span class="rec"></span></span>En vivo · ${fmtDur(p.duracion_live)}</h3>
      ${op.tipo === "automatico" ? panelAuto(p) : `<p class="muted small" style="margin:0 0 1rem">Clipeo manual: toca un botón para guardar lo último que pasó (puedes activar el automático al crear el live).</p>`}
      <div class="small muted" style="margin:${op.tipo === "automatico" ? "1rem 0 .5rem" : "0 0 .5rem"}">${op.tipo === "automatico" ? "¿Viste algo bueno? También puedes guardarlo al instante (opcional):" : ""}</div>
      <div class="big-actions">${[[30, "30 s"], [60, "1 min"], [120, "2 min"]].map(([s, t]) => `<button class="btn ${op.tipo === "automatico" ? "sm" : "cta"}" style="${op.tipo === "automatico" ? "" : "padding:.85rem .5rem"}" data-accion="clip-live" data-seg="${s}">${ico("scissors")} Últimos ${t}</button>`).join("")}</div>
      <button class="btn peligro" style="width:100%;margin-top:.8rem" data-accion="detener-live">${ico("x")} Terminar live</button><hr style="border:0;border-top:1px solid var(--line);margin:1.2rem 0">` : ""}
    ${enProceso(p) && !enVivo ? `<div class="field-label"><span class="spinner"></span> ${esc(p.mensaje || "")}</div><div class="barra" style="height:.5rem"><i style="width:${p.progreso || 2}%"></i></div><hr style="border:0;border-top:1px solid var(--line);margin:1.2rem 0">` : ""}
    ${p.estado === "error" ? `<div class="aviso" style="background:rgba(255,61,110,.08);border-color:rgba(255,61,110,.35);color:#ff9fb5;margin:0 0 1rem">${esc(p.mensaje)}</div>` : ""}
    <dl class="kv">
      <dt>Clips</dt><dd>${p.n_listos} listos de ${p.n_clips}</dd>
      <dt>Duración de clips</dt><dd>${OPC.duracion.find((d) => d[0] === op.duracion)?.[1] || "-"}</dd>
      <dt>Formato</dt><dd>${esc(op.formato || "9:16")} · ${resNom()}</dd>
      <dt>Modo</dt><dd>${{ "sin-ia": "Sin IA", "con-ia": "Con IA", "con-agente": "Con mi agente" }[op.modo] || ""}</dd>
      <dt>División</dt><dd>${DIV_NOM[op.division] || "Automática"}</dd>
      ${op.censura && op.censura !== "no" ? `<dt>Censura</dt><dd>${OPC.censura.find((c) => c[0] === op.censura)?.[1] || ""}</dd>` : ""}
      ${op.unico && op.unico !== "apagado" ? `<dt>Clip único</dt><dd>${ico("shield")} ${OPC.unico.find((c) => c[0] === op.unico)?.[1] || ""}</dd>` : ""}
      <dt>Fuente</dt><dd title="${esc(p.url || "")}">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : "Archivo subido"}</dd>
    </dl>
    ${p.aviso ? `<div class="aviso">${esc(p.aviso)}${p.aviso_ia ? `<div class="row wrap" style="margin-top:.7rem;gap:.5rem">
        ${S.sistema.ia_listo ? "" : `<a class="btn sm primario" href="#/ajustes" data-ir-ajuste="ia">${ico("bolt")} Activar IA en un clic</a>`}
        <button class="btn sm ${S.sistema.ia_listo ? "primario" : ""}" data-accion="reprocesar" data-modo="con-ia" data-pid="${p.id}">${ico("sparkle")} Volver a generar con IA</button></div>` : ""}</div>` : ""}
    ${avisoSubs(p)}
    ${p.tipo === "video" && !enProceso(p) && (p.estado !== "error" || p.info) && !p.fuente_borrada ? `<div class="row wrap" style="margin-top:1rem;gap:.5rem">
      <button class="btn sm" data-accion="reprocesar" data-pid="${p.id}" title="Vuelve a buscar los momentos con las opciones actuales (no descarga otra vez)">${ico("redo")} Volver a generar clips</button></div>` : ""}`;
  // reproductor
  const necesitaPlayer = p.vista && (!antes || antes.vista !== p.vista || !$("#player video"));
  if (p.estado === "error" && !p.vista) pintarErrorPlayer(p);
  else if (necesitaPlayer) montarPlayer(p);
  else if (!p.vista) {
    if (!$("#player-msg")) $("#player").innerHTML = `<div class="vacio" style="border:0;height:100%;display:grid;place-items:center"><div><span class="spinner"></span><br><br><span id="player-msg"></span></div></div>`;
    $("#player-msg").textContent = p.mensaje || "Preparando…";
  }
  pintarClipsProyecto(p);
}
function panelAuto(p) {
  const falta = Math.max(0, Math.round((p.proximo_auto || 0) - (p.duracion_live || 0)));
  const total = p.proximo_auto || 1;
  const pct = Math.min(100, Math.round(((p.duracion_live || 0) / total) * 100));
  return `<div class="auto-box">
    <div class="row" style="gap:.6rem"><span class="auto-dot"></span><b>Clipeo automático encendido</b>
      <span class="tag ok" style="margin-left:auto">${p.clips_auto || 0} clips automáticos</span></div>
    <div class="small muted" style="margin:.45rem 0 .6rem">No tienes que tocar nada: la app revisa el live y saca sus mejores momentos sola, sin parar, hasta que toques «Terminar live».</div>
    <div class="row small" style="justify-content:space-between"><span>${p.analizando ? `<span class="spinner" style="width:.8rem;height:.8rem"></span> Eligiendo el mejor momento…` : `Próximo clip automático en <b>${fmtDur(falta)}</b>`}</span></div>
    <div class="barra" style="height:.45rem"><i style="width:${p.analizando ? 100 : pct}%"></i></div></div>`;
}
function avisoSubs(p) {
  const faltan = (p.clips || []).filter((c) => sinSubs(c) && !clipEnProceso(c));
  if (!faltan.length) return "";
  if (!S.sistema.whisper) return `<div class="aviso">${ico("text")} ${faltan.length} clip(s) sin subtítulos: falta el motor de subtítulos en este equipo.
    <button class="btn sm primario" style="margin-top:.6rem" data-accion="instalar-subs">${ico("download")} Instalar subtítulos</button></div>`;
  return `<div class="aviso">${ico("text")} ${faltan.length} clip(s) sin subtítulos${faltan[0].subs && faltan[0].subs !== "ok" ? ` (${esc(MOTIVO_SUBS(faltan[0]))})` : ""}.
    <button class="btn sm primario" style="margin-top:.6rem" data-accion="subtitular-proy">${ico("sparkle")} Generar subtítulos</button></div>`;
}
function bannerSubs() {
  if (S.sistema.whisper || S.sistema.ffmpeg === undefined) return "";
  return `<div class="aviso" style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap;margin:1.2rem 0 0">${ico("text")}
    <span style="flex:1;min-width:14rem">Los <b>subtítulos automáticos</b> no están instalados: tus clips saldrán sin texto. Se instalan en un clic (unos 200 MB).</span>
    <button class="btn sm primario" data-accion="instalar-subs">${ico("download")} Instalar subtítulos</button></div>`;
}
async function instalarSubs(btn) {
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Instalando…`; }
  await api("/api/sistema/instalar-subtitulos", { method: "POST" });
  toast("Instalando el motor de subtítulos… puede tardar unos minutos");
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await api("/api/sistema/instalar-subtitulos");
    if (st.estado === "listo" || st.instalado) { await cargarBase(); toast("¡Subtítulos instalados! Ya puedes generarlos en tus clips"); refrescarVista(); return; }
    if (st.estado === "error") { toast(`No se pudo instalar: ${st.mensaje.slice(-160)}`, "err"); if (btn) { btn.disabled = false; btn.textContent = "Reintentar"; } return; }
  }
}
function pintarErrorPlayer(p) {
  $("#player").innerHTML = `<div class="err-live"><div class="err-ico">${ico("x")}</div>
    <h3>${p.tipo === "live" ? "No se pudo grabar el live" : "No se pudo procesar el video"}</h3>
    <p>${esc(p.mensaje || "")}</p>
    <div class="row wrap" style="justify-content:center">
      ${p.tipo === "live" ? `<button class="btn primario" data-accion="reintentar-live" data-pid="${p.id}">${ico("redo")} Reintentar</button>` : ""}
      <button class="btn" data-accion="actualizar-descargador">${ico("download")} Actualizar descargador</button>
      <a class="btn" href="#/ajustes" data-accion-ajuste="descargas">${ico("gear")} Cookies del navegador</a>
    </div>
    ${p.detalle ? `<details><summary>Ver detalle técnico</summary><pre>${esc(p.detalle)}</pre></details>` : ""}</div>`;
}
async function actualizarDescargador(btn) {
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Actualizando…`; }
  await api("/api/sistema/actualizar-descargador", { method: "POST" });
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500));
    const st = await api("/api/sistema/actualizar-descargador");
    if (st.estado === "listo") { toast(st.mensaje); if (btn) { btn.disabled = false; btn.innerHTML = `${ico("check")} Actualizado`; } await cargarBase(); return; }
    if (st.estado === "error") { toast("No se pudo actualizar: " + st.mensaje.slice(-140), "err"); if (btn) { btn.disabled = false; btn.textContent = "Reintentar"; } return; }
  }
}
let fotoTimer = null;
function crearHls(vid, url, enVivo, onFallo) {
  // hls.js va incluido en la app (/static/vendor): no depende de internet ni de bloqueadores
  if (window.Hls && Hls.isSupported()) {
    const h = new Hls({ liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 10, maxBufferLength: 20,
      manifestLoadingMaxRetry: 6, levelLoadingMaxRetry: 6, fragLoadingMaxRetry: 6, enableWorker: true });
    let recuperaciones = 0;
    h.on(Hls.Events.ERROR, (_e, d) => {
      if (!d.fatal) return;
      if (recuperaciones++ > 4) { onFallo && onFallo(d.details); return; }
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) setTimeout(() => h.startLoad(), 1500);
      else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
      else onFallo && onFallo(d.details);
    });
    if (enVivo) h.on(Hls.Events.MANIFEST_PARSED, () => { vid.muted = true; vid.play().catch(() => {}); });
    h.loadSource(url); h.attachMedia(vid);
    return h;
  }
  if (vid.canPlayType("application/vnd.apple.mpegurl")) {   // Safari / iPhone / Chrome con HLS propio
    vid.src = url;
    if (enVivo) { vid.muted = true; vid.addEventListener("loadedmetadata", () => vid.play().catch(() => {}), { once: true }); }
    return null;
  }
  onFallo && onFallo("sin soporte HLS");
  return null;
}
async function montarPlayer(p) {
  let v;
  try { v = await api(`/api/proyectos/${p.id}/vista`); } catch { return; }
  limpiarPlayer();
  $("#player").innerHTML = `<video id="vid" controls playsinline muted preload="auto"></video>
    <img id="vid-foto" class="vid-foto" alt="" hidden>
    <div id="vid-estado" class="vid-estado" hidden><span class="spinner"></span><span>Cargando el video en vivo…</span></div>
    ${p.grabando ? `<div class="live-badge"><span class="rec"></span>EN VIVO</div>` : ""}`;
  const vid = $("#vid");
  if (!v.hls) { vid.src = v.url; return; }
  const estado = $("#vid-estado"); estado.hidden = false;
  const pasarAFoto = (motivo) => {
    // respaldo: si el navegador no puede reproducir el live, se muestra la imagen más reciente cada 2 s
    if (fotoTimer) return;
    estado.hidden = false;
    estado.innerHTML = `${ico("video")}<span>Vista previa en fotos (el video no se pudo reproducir aquí: ${esc(motivo)}). La grabación sigue normal.</span>`;
    const img = $("#vid-foto"); img.hidden = false; vid.style.visibility = "hidden";
    const refrescar = () => { if (!document.body.contains(img)) { clearInterval(fotoTimer); fotoTimer = null; return; } img.src = `/api/proyectos/${p.id}/live/foto.jpg?t=${Date.now()}`; };
    refrescar(); fotoTimer = setInterval(refrescar, 2000);
  };
  let avanzo = false;
  vid.addEventListener("timeupdate", () => { if (vid.currentTime > 0.2) { avanzo = true; if (!fotoTimer) estado.hidden = true; } });
  vid.addEventListener("playing", () => { if (!fotoTimer) estado.hidden = true; });
  hls = crearHls(vid, v.url, p.grabando, pasarAFoto);
  // si a los 10 s no avanza, se insiste con play(); a los 20 s se pasa a la vista en fotos
  setTimeout(() => { if (!avanzo && document.body.contains(vid)) { vid.muted = true; vid.play().catch(() => {}); } }, 10000);
  setTimeout(() => { if (!avanzo && document.body.contains(vid) && p.grabando) pasarAFoto("el navegador no lo reprodujo"); }, 20000);
}

// ====================================================================== TRABAJOS
async function pgTrabajos() {
  await cargarClips();
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Trabajos realizados</h1><p class="sub">Todos tus clips terminados. Toca uno para verlo, descargarlo o editarlo.</p></div>
    <div class="filtros" id="f-clips">${[["todos", "Todos"], ["live", "De lives"], ["video", "De videos"], ["proceso", "En proceso"], ["top", "Mejor puntaje"]].map(([v, t]) =>
      `<button class="filtro ${S.filtroClips === v ? "on" : ""}" data-filtro-clips="${v}">${t}</button>`).join("")}</div></div>
    <div class="grid-clips" id="g-trabajos"></div>`;
  pintarGridTrabajos();
}
function pintarGridTrabajos() {
  const el = $("#g-trabajos"); if (!el) return;
  const q = S.busqueda.toLowerCase();
  let cs = S.clips.filter((c) => !q || c.titulo.toLowerCase().includes(q) || (c.proyecto_nombre || "").toLowerCase().includes(q));
  if (S.filtroClips === "live") cs = cs.filter((c) => c.tipo === "live");
  if (S.filtroClips === "video") cs = cs.filter((c) => c.tipo === "video");
  if (S.filtroClips === "proceso") cs = cs.filter(clipEnProceso);
  if (S.filtroClips === "top") cs = cs.slice().sort((a, b) => b.puntaje - a.puntaje);
  el.innerHTML = cs.length ? cs.map((c) => tarjetaClip(c)).join("") : `<div class="vacio" style="grid-column:1/-1">${ico("film")}<br>No hay clips${q ? ` para “${esc(q)}”` : ""}.</div>`;
}

async function verClip(pid, cid) {
  const c = await api(`/api/proyectos/${pid}/clips/${cid}`);
  const listo = c.estado === "listo";
  const m = modal(`<h3>${esc(c.titulo)}<button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <div class="visor">${listo ? `<video src="/api/proyectos/${pid}/archivo/${c.archivo}?v=${Math.round(c.renderizado || 0)}" controls autoplay playsinline></video>` : `<div class="vacio">El clip aún no está listo (${esc(c.estado)}).</div>`}
      <div><dl class="kv">
        <dt>Duración</dt><dd>${fmtDur(c.duracion)}</dd><dt>En el original</dt><dd>${fmtDur(c.inicio)} → ${fmtDur(c.fin)}</dd>
        <dt>Resolución</dt><dd>${esc(c.resolucion || "-")}</dd><dt>Puntaje</dt><dd>${Math.round(c.puntaje)} / 99</dd>
        <dt>Creado</dt><dd>${fmtFecha(c.creado)}</dd>${c.exportado ? `<dt>Guardado en</dt><dd title="${esc(c.exportado)}">${esc(c.exportado)}</dd>` : ""}
        ${c.unico_aplicado ? `<dt>Clip único</dt><dd>${ico("shield")} ${esc(c.unico_aplicado.nivel)} · ×${c.unico_aplicado.velocidad} · ${c.unico_aplicado.tono > 0 ? "+" : ""}${c.unico_aplicado.tono} tonos${c.unico_aplicado.espejo ? " · espejo" : ""}</dd>` : ""}
        ${c.camara ? `<dt>Cámara</dt><dd>${ico("face")} ${esc(c.camara)}</dd>` : ""}
        ${c.censuradas ? `<dt>Censura</dt><dd>${ico("beep")} ${c.censuradas} palabra(s) tapadas</dd>` : ""}
      </dl>${barrasDesglose(c.desglose)}${htmlDoblajes(c, pid)}${c.motivo ? `<p class="muted small" style="margin-top:1rem">${esc(c.motivo)}</p>` : ""}
      <div class="publicar" id="publicar">${c.publicacion ? htmlPublicacion(c.publicacion) : `<button class="btn sm" id="gen-pub">${ico("hash")} Descripción y hashtags para publicar</button>`}</div>
      <div class="row wrap" style="margin-top:1.4rem">
        ${listo ? `<a class="btn primario" href="/api/proyectos/${pid}/clips/${cid}/descargar">${ico("download")} Descargar MP4</a>` : ""}
        <a class="btn" href="#/editor/${pid}/${cid}" data-cerrar>${ico("edit")} Editar</a>
        <a class="btn" href="/api/proyectos/${pid}/clips/${cid}/xml" title="Premiere Pro / DaVinci Resolve">${ico("film")} XML</a>
        <a class="btn" href="/api/proyectos/${pid}/clips/${cid}/srt">${ico("text")} SRT</a>
        <button class="btn" data-programar="${pid}|${cid}">${ico("clock")} Programar</button>
        <button class="btn" data-doblar="${pid}|${cid}">🌍 Doblar / traducir</button>
        <button class="btn" id="dup">${ico("copy")} Duplicar</button>
        <button class="btn" id="var" title="Crea 3 versiones distintas del mismo clip (cada una con su transformación única) para publicar en varias cuentas">${ico("layers")} 3 variantes únicas</button>
        <button class="btn peligro" id="del">${ico("trash")}</button>
      </div></div></div>`, { ancho: true });
  const pub = $("#publicar", m.el);
  pub.addEventListener("click", async (ev) => {
    const cp = ev.target.closest("[data-copiar]");
    if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copiar); toast("Copiado"); } catch { toast("No se pudo copiar", "err"); } return; }
    if (ev.target.closest("#gen-pub, #regen-pub")) {
      pub.innerHTML = `<span class="spinner"></span> <span class="small muted">Escribiendo descripción…</span>`;
      try { pub.innerHTML = htmlPublicacion(await api(`/api/proyectos/${pid}/clips/${cid}/descripcion`, { method: "POST" })); }
      catch (e) { toast(e.message, "err"); pub.innerHTML = ""; }
    }
  });
  $("#var", m.el).onclick = async () => { await api(`/api/proyectos/${pid}/clips/${cid}/variantes`, { method: "POST", body: { n: 3 } }); m.cerrar(); toast("Creando 3 variantes únicas… se renderizan solas"); refrescarVista(); };
  $("#dup", m.el).onclick = async () => { await api(`/api/proyectos/${pid}/clips/${cid}/duplicar`, { method: "POST" }); m.cerrar(); toast("Clip duplicado"); refrescarVista(); };
  $("#del", m.el).onclick = async () => { m.cerrar(); if (await confirmar("Borrar clip", "Se borrará el clip de Clipora (la copia en tu carpeta de salida se mantiene).")) { soltarVideos(); await api(`/api/proyectos/${pid}/clips/${cid}`, { method: "DELETE" }); toast("Clip borrado"); refrescarVista(); } };
}
function htmlPublicacion(d) {
  const tags = (d.hashtags || []).join(" ");
  const todo = `${d.descripcion || ""}\n\n${tags}`.trim();
  return `<div class="pub-box"><div class="row" style="justify-content:space-between"><b class="small">${ico("hash")} Para publicar ${d.fuente === "ia" ? `<span class="pro">IA</span>` : ""}</b>
      <span class="row" style="gap:.3rem"><button class="btn sm" data-copiar="${esc(todo)}">${ico("copy")} Copiar todo</button><button class="icon-btn" id="regen-pub" title="Generar otra">${ico("redo")}</button></span></div>
    <p class="small" style="margin:.5rem 0">${esc(d.descripcion || "")}</p><div class="tags">${(d.hashtags || []).map((h) => `<span>${esc(h)}</span>`).join("")}</div>
    ${(d.titulos || []).length ? `<div class="small muted" style="margin-top:.6rem">Títulos alternos:</div>${d.titulos.map((t) => `<div class="small alt-tit" data-copiar="${esc(t)}" title="Copiar">${esc(t)}</div>`).join("")}` : ""}</div>`;
}
async function refrescarVista() { const y = scrollY; await navegar(); scrollTo(0, y); }

// ====================================================================== DESCARGAS
async function pgDescargas() {
  const a = await api("/api/almacenamiento");
  const usado = a.clips + a.otros, tot = usado + a.libre;
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Descargas y grabaciones</h1>
    <p class="sub">Cada video o live descargado queda guardado en su proyecto hasta que tú lo borres. Puedes sacar la fuente pesada y conservar los clips.</p></div></div>
    <section class="card"><div class="row"><h2 class="h2">${ico("disk")} Almacenamiento</h2><span class="muted small" style="margin-left:auto">${fmtBytes(a.libre)} libres en el disco</span></div>
      <div class="disco"><i style="width:${(a.clips / tot) * 100}%;background:var(--naranja)"></i><i style="width:${(a.otros / tot) * 100}%;background:var(--morado)"></i></div>
      <div class="leyenda"><span><i style="background:var(--naranja)"></i>Clips <b>${fmtBytes(a.clips)}</b></span><span><i style="background:var(--morado)"></i>Videos, análisis y otros <b>${fmtBytes(a.otros)}</b></span><span><i style="background:rgba(255,255,255,.15)"></i>Libre <b>${fmtBytes(a.libre)}</b></span></div></section>
    <section class="card" style="margin-top:1.2rem;padding:.6rem 1rem">${a.proyectos.length ? `<table class="tabla"><thead><tr><th>Proyecto</th><th>Tipo</th><th>Fecha</th><th class="num">Clips</th><th class="num">Tamaño</th><th></th></tr></thead><tbody>
      ${a.proyectos.map((p) => `<tr><td><a href="#/proyecto/${p.id}"><b>${esc(p.nombre)}</b></a></td><td>${p.tipo === "live" ? '<span class="tag live">Live</span>' : '<span class="tag video">Video</span>'}</td>
        <td class="muted">${fmtFecha(p.creado)}</td><td class="num">${p.n_clips}</td><td class="num">${fmtBytes(p.bytes)}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-accion="limpiar" data-pid="${p.id}" title="Borra el video original y cachés, conserva los clips">${ico("sparkle")} Liberar espacio</button>
        <button class="btn sm peligro" data-accion="borrar-proy" data-pid="${p.id}">${ico("trash")} Borrar</button></td></tr>`).join("")}</tbody></table>`
      : `<div class="vacio" style="margin:.6rem 0">Nada descargado todavía.</div>`}</section>`;
}

// ====================================================================== ROSTROS
async function pgRostros() {
  const rs = await api("/api/rostros");
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Rostros guardados</h1>
    <p class="sub">Las caras que Clipora detecta para encuadrar a cada persona. Ponles nombre y marca tus favoritos.</p></div></div>
    ${rs.length ? `<div class="grid-rostros">${rs.map((r) => `<div class="card rostro" data-rostro="${esc(r.id)}"><img src="${r.img}" alt="" loading="lazy">
      <input class="input" value="${esc(r.nombre)}" placeholder="Nombre…" data-rostro-nombre>
      <div class="row" style="justify-content:space-between;margin-top:.5rem"><span class="small muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.proyecto || "")}</span>
      <button class="icon-btn" data-accion="fav-rostro" style="${r.favorito ? "color:var(--amarillo)" : ""}">${ico("star")}</button></div></div>`).join("")}</div>`
      : `<div class="vacio">${ico("face")}<br>Aún no hay rostros. Se guardan al generar clips con “Detectar rostros” activado.</div>`}`;
}

// ====================================================================== ESTILOS
function previewEstilo(e, texto = "así se ven tus subtítulos", tam = 1.6) {
  if (e.resaltar_claves && texto === "así se ven tus subtítulos") texto = "esto cambió tu vida";
  const pal = (e.mayus ? texto.toUpperCase() : texto).split(" ").slice(0, Math.max(2, e.palabras || 3));
  const sombra = e.fondo ? "none" : `${(e.grosor || 0) * 0.06}rem ${(e.grosor || 0) * 0.06}rem 0 ${e.borde}`;
  const stroke = e.fondo ? "0" : `${Math.max(1, (e.grosor || 0) * 0.5)}px ${e.borde}`;
  const base = `font-family:'${e.fuente}',Arial Black,sans-serif;font-weight:${/black|bold/i.test(e.fuente) ? 900 : 700};font-size:${tam}rem;color:${e.color};-webkit-text-stroke:${stroke};paint-order:stroke fill;text-shadow:${sombra};`;
  const kc = e.resaltar_claves && typeof claveDelBloque === "function" ? claveDelBloque(pal.map((t) => ({ t }))) : -1;
  const caja = e.fondo ? `background:${e.fondo}e6;padding:.15em .4em;border-radius:.25em;box-decoration-break:clone;-webkit-box-decoration-break:clone;` : "";
  return `<div class="sub-prev" data-anim="${e.animacion}" style="${base}"><span style="${caja}">${pal.map((w, i) => `<span data-w="${i}"${i === kc ? ` data-clave style="color:${e.clave_color || "#FFE81A"}"` : ""}>${esc(w)}</span>`).join(" ")}</span></div>`;
}
let animEstilos = null;
function animarEstilos() {
  clearInterval(animEstilos);
  let k = 0;
  animEstilos = setInterval(() => {
    const prevs = $$(".sub-prev");
    if (!prevs.length) return clearInterval(animEstilos);
    k++;
    prevs.forEach((p) => {
      const est = S.estilos.find((e) => e.id === p.closest("[data-estilo]")?.dataset.estilo) || S.estilos.find((e) => e.id === p.dataset.est);
      if (!est) return;
      const ws = $$("[data-w]", p); const i = k % (ws.length + 1);
      const an = est.animacion;
      ws.forEach((w, j) => {
        const act = j === i;
        w.style.display = "inline-block"; w.style.transition = "transform .12s, color .2s, text-shadow .15s";
        w.style.color = act || (an === "karaoke" && j < i) ? est.resalte : est.color;
        if (w.hasAttribute("data-clave") && !act) w.style.color = est.clave_color || "#FFE81A";
        w.style.transform = !act ? "none" : an === "rebote" ? "scale(1.15)" : an === "zoom" ? "scale(1.3)" : an === "sacudir" ? `rotate(${k % 2 ? 5 : -5}deg)` : "none";
        w.style.textShadow = act && an === "brillo" ? `0 0 .35em ${est.resalte}, 0 0 .7em ${est.resalte}` : "";
        w.style.visibility = an === "maquina" && j > i ? "hidden" : "visible";
      });
      if (an === "deslizar") { p.style.transition = i === 0 ? "none" : "transform .18s"; p.style.transform = i === 0 ? "translateY(.4em)" : "none"; }
    });
  }, 420);
}
async function pgEstilos() {
  S.estilos = await api("/api/estilos");
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Estilos de subtítulos</h1>
    <p class="sub">Tus estilos: fuente, colores, borde, fondo, cómo entra cada bloque y cómo se resalta la palabra que se dice. Se aplican con un clic en cualquier clip y en el editor.</p></div>
    <button class="btn primario" data-accion="nuevo-estilo">${ico("plus")} Nuevo estilo</button></div>
    <div class="grid-estilos">${S.estilos.map((e) => `<div class="card estilo" data-estilo="${e.id}"><div class="estilo-prev">${previewEstilo(e)}</div>
      <div class="estilo-pie"><div style="flex:1;min-width:0"><b>${esc(e.nombre)}</b><small>${e.fabrica ? "De fábrica" : "Tuyo"} · ${esc(e.fuente)} · ${ANIM_NOM[e.animacion] || ""}</small></div>
      ${e.fabrica ? "" : `<button class="icon-btn" data-accion="editar-estilo" title="Editar">${ico("edit")}</button><button class="icon-btn peligro" data-accion="borrar-estilo" title="Borrar">${ico("trash")}</button>`}
      <button class="btn sm" data-accion="duplicar-estilo">${ico("copy")} Duplicar</button></div></div>`).join("")}</div>`;
  animarEstilos();
}
function editorEstilo(base) {
  const e = deep(base);
  const campo = (k, lbl, html) => `<div><div class="field-label">${lbl}</div>${html}</div>`;
  const m = modal(`<h3>${e.id && !e.fabrica ? "Editar estilo" : "Nuevo estilo"}<button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <div class="estilo-prev" id="ep" style="margin-bottom:1.2rem;height:9rem"></div>
    <div class="form-grid">
      ${campo("nombre", "Nombre", `<input class="input" data-k="nombre" value="${esc(e.nombre)}">`)}
      ${campo("fuente", "Fuente", `<select class="select input" data-k="fuente">${["Arial Black", "Arial", "Impact", "Segoe UI Semibold", "Montserrat", "Poppins", "Bebas Neue", "Anton", "Oswald", "Consolas", "Georgia", "Times New Roman", "Verdana", "Trebuchet MS", "Comic Sans MS"].map((f) => `<option ${f === e.fuente ? "selected" : ""}>${f}</option>`).join("")}</select>`)}
      ${campo("color", "Color del texto", `<input type="color" class="input" style="height:2.8rem;padding:.3rem" data-k="color" value="${e.color}">`)}
      ${campo("resalte", "Palabra que se dice", `<input type="color" class="input" style="height:2.8rem;padding:.3rem" data-k="resalte" value="${e.resalte}">`)}
      ${campo("borde", "Borde", `<input type="color" class="input" style="height:2.8rem;padding:.3rem" data-k="borde" value="${e.borde}">`)}
      ${campo("grosor", `Grosor del borde <span class="hint">${e.grosor}</span>`, `<input type="range" min="0" max="10" step="1" data-k="grosor" value="${e.grosor}" style="width:100%">`)}
      ${campo("tam", `Tamaño <span class="hint">${e.tam}</span>`, `<input type="range" min="36" max="120" data-k="tam" value="${e.tam}" style="width:100%">`)}
      ${campo("palabras", `Palabras por bloque <span class="hint">${e.palabras}</span>`, `<input type="range" min="1" max="8" data-k="palabras" value="${e.palabras}" style="width:100%">`)}
      ${campo("posicion", `Altura en pantalla <span class="hint">${Math.round(e.posicion * 100)}%</span>`, `<input type="range" min="0.15" max="0.9" step="0.01" data-k="posicion" value="${e.posicion}" style="width:100%">`)}
      <div class="full">${padEstilo(e)}</div>
      ${campo("animacion", "Cómo entra", `<select class="select input" data-k="animacion">${Object.entries(ANIM_NOM).map(([v, t]) => `<option value="${v}" ${v === e.animacion ? "selected" : ""}>${t}</option>`).join("")}</select>`)}
      <div class="full row wrap" style="gap:1.4rem"><label class="switch"><input type="checkbox" data-k="mayus" ${e.mayus ? "checked" : ""}>MAYÚSCULAS</label>
        <label class="switch"><input type="checkbox" data-k="resaltar_claves" ${e.resaltar_claves ? "checked" : ""}>Resaltar palabras clave</label>
        <input type="color" class="input" style="height:2.4rem;width:4rem;padding:.25rem" data-k="clave_color" value="${e.clave_color || "#FFE81A"}" title="Color de las palabras clave">
        <label class="switch"><input type="checkbox" data-k="caja" ${e.fondo ? "checked" : ""}>Caja de fondo</label>
        <input type="color" class="input" style="height:2.4rem;width:4rem;padding:.25rem" data-k="fondo" value="${e.fondo || "#000000"}"></div>
    </div>
    <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="ok">${ico("check")} Guardar estilo</button></div>`, { ancho: true });
  const pintar = () => { $("#ep", m.el).innerHTML = `<div data-estilo="__tmp">${previewEstilo(e, "así se ven tus subtítulos", 2)}</div>`; };
  S.estilos = S.estilos.filter((x) => x.id !== "__tmp").concat([{ ...e, id: "__tmp" }]);
  m.el.addEventListener("input", (ev) => {
    const k = ev.target.dataset.k; if (!k) return;
    let v = ev.target.type === "checkbox" ? ev.target.checked : ev.target.value;
    if (["grosor", "tam", "palabras", "posicion"].includes(k)) { v = Number(v); const h = ev.target.closest("div").querySelector(".hint"); if (h) h.textContent = k === "posicion" ? `${Math.round(v * 100)}%` : v; }
    if (k === "caja") e.fondo = v ? $("[data-k=fondo]", m.el).value : null;
    else if (k === "fondo") { if ($("[data-k=caja]", m.el).checked) e.fondo = v; }
    else e[k] = v;
    S.estilos = S.estilos.filter((x) => x.id !== "__tmp").concat([{ ...e, id: "__tmp" }]);
    pintar();
  });
  pintar(); animarEstilos();
  $("#ok", m.el).onclick = async () => {
    if (base.fabrica) delete e.id;
    await api("/api/estilos", { method: "POST", body: e });
    m.cerrar(); toast("Estilo guardado"); pgEstilos();
  };
}

// ====================================================================== EDICIÓN (biblioteca)
async function pgEdicion() {
  await cargarClips();
  const editados = S.clips.filter((c) => c.editado).sort((a, b) => b.editado - a.editado);
  const listos = S.clips.filter((c) => c.estado !== "error");
  const ult = editados[0];
  const img = (c) => c.miniatura ? `/api/proyectos/${c.proyecto}/archivo/${c.miniatura}` : "";
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">${ico("scissors")} Edición</h1>
    <p class="sub">Toca un clip para abrirlo en el editor de video: línea de tiempo, encuadre de cada parte de la pantalla, división de personas y subtítulos. Para usar varios, usa «Seleccionar».</p></div></div>
    ${ult ? `<a class="card continuar" href="#/editor/${ult.proyecto}/${ult.id}"><div class="thumb" style="background-image:url('${img(ult)}')"></div>
      <div style="min-width:0"><div class="small muted">Continuar donde lo dejaste</div><div style="font-weight:800;font-size:1.15rem;margin:.2rem 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ult.titulo)}</div>
      <div class="small muted">${fmtDur(ult.duracion)} · ${esc(ult.edicion?.formato || "9:16")} · editado ${fmtFecha(ult.editado)}</div></div><span class="btn primario">${ico("play")} Continuar</span></a>` : ""}
    ${editados.length ? `<div class="sec"><div class="sec-head"><h2 class="h2">Tus ediciones <span class="count">(${editados.length})</span></h2></div><div class="strip">${editados.map((c) => tarjetaClip(c)).join("")}</div></div>` : ""}
    <div class="sec"><div class="sec-head"><h2 class="h2">Clips realizados <span class="count">· toca uno para editarlo</span></h2>
      <div class="acc" id="acc-sel">${barraSeleccion()}</div></div>
      <div class="grid-clips" id="g-edicion">${listos.map((c) => tarjetaClip(c, { sel: S.seleccion.has(c.id) })).join("") || `<div class="vacio" style="grid-column:1/-1">Todavía no hay clips.</div>`}</div></div>`;
}
function barraSeleccion() {
  if (!S.modoSel) return `<button class="btn sm" data-accion="modo-sel">${ico("select")} Seleccionar</button>`;
  return `<span class="small muted" style="align-self:center">${S.seleccion.size} seleccionados</span>
    <button class="btn sm" data-accion="sel-estilo" ${S.seleccion.size ? "" : "disabled"}>${ico("text")} Aplicar estilo</button>
    <button class="btn sm" data-accion="sel-render" ${S.seleccion.size ? "" : "disabled"}>${ico("4k")} Re-renderizar</button>
    <button class="btn sm peligro" data-accion="sel-borrar" ${S.seleccion.size ? "" : "disabled"}>${ico("trash")}</button>
    <button class="btn sm" data-accion="modo-sel">Listo</button>`;
}

// ====================================================================== VENTAS
async function pgVentas() {
  const vs = (await api("/api/ventas")).sort((a, b) => b.fecha - a.fecha);
  const mes = new Date(); const ini = new Date(mes.getFullYear(), mes.getMonth(), 1).getTime() / 1000;
  const pagadas = vs.filter((v) => v.estado === "pagado");
  const kpi = (l, v) => `<div class="card kpi"><div class="lbl">${l}</div><div class="val">${v}</div></div>`;
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Ventas</h1><p class="sub">Lleva el control de los clips que vendes a creadores y marcas.</p></div>
    <button class="btn primario" data-accion="nueva-venta">${ico("plus")} Registrar venta</button></div>
    <div class="kpis">${kpi("Ingresos del mes", fmtMoneda(pagadas.filter((v) => v.fecha >= ini).reduce((a, v) => a + Number(v.monto || 0), 0)))}
      ${kpi("Total cobrado", fmtMoneda(pagadas.reduce((a, v) => a + Number(v.monto || 0), 0)))}
      ${kpi("Por cobrar", fmtMoneda(vs.filter((v) => v.estado !== "pagado").reduce((a, v) => a + Number(v.monto || 0), 0)))}
      ${kpi("Clips vendidos", vs.reduce((a, v) => a + Number(v.clips || 0), 0))}</div>
    <section class="card" style="padding:.6rem 1rem">${vs.length ? `<table class="tabla"><thead><tr><th>Cliente</th><th>Concepto</th><th>Fecha</th><th class="num">Clips</th><th class="num">Monto</th><th>Estado</th><th></th></tr></thead><tbody>
      ${vs.map((v) => `<tr data-venta="${v.id}"><td><b>${esc(v.cliente)}</b></td><td class="muted">${esc(v.concepto || "")}</td><td class="muted">${fmtFecha(v.fecha)}</td><td class="num">${v.clips || 0}</td><td class="num">${fmtMoneda(v.monto)}</td>
        <td><button class="tag ${v.estado === "pagado" ? "ok" : "run"}" style="border:0;cursor:pointer" data-accion="estado-venta">${v.estado === "pagado" ? "Pagado" : "Pendiente"}</button></td>
        <td style="text-align:right"><button class="icon-btn peligro" data-accion="borrar-venta">${ico("trash")}</button></td></tr>`).join("")}</tbody></table>`
      : `<div class="vacio" style="margin:.6rem 0">${ico("tag")}<br>Sin ventas registradas.</div>`}</section>`;
}
function nuevaVenta() {
  const m = modal(`<h3>Registrar venta<button class="icon-btn" data-cerrar>${ico("x")}</button></h3><div class="form-grid">
    <div class="full"><div class="field-label">Cliente</div><input class="input" id="v-cli" placeholder="Nombre del creador o marca"></div>
    <div class="full"><div class="field-label">Concepto</div><input class="input" id="v-con" placeholder="Paquete de 20 clips del live…"></div>
    <div><div class="field-label">Clips</div><input class="input" id="v-clips" type="number" min="0" value="10"></div>
    <div><div class="field-label">Monto</div><input class="input" id="v-monto" type="number" min="0" step="0.01" value="0"></div>
    <div class="full"><label class="check"><input type="checkbox" id="v-pag"> Ya está pagado</label></div></div>
    <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="ok">Guardar</button></div>`);
  $("#ok", m.el).onclick = async () => {
    const cliente = $("#v-cli", m.el).value.trim();
    if (!cliente) return toast("Escribe el cliente", "err");
    await api("/api/ventas", { method: "POST", body: { cliente, concepto: $("#v-con", m.el).value, clips: Number($("#v-clips", m.el).value), monto: Number($("#v-monto", m.el).value), estado: $("#v-pag", m.el).checked ? "pagado" : "pendiente" } });
    m.cerrar(); toast("Venta registrada"); pgVentas();
  };
}

// ====================================================================== AJUSTES
let tabAjuste = "carpeta";
async function pgAjustes() {
  S.ajustes = await api("/api/ajustes");
  const tabs = [["carpeta", "Carpeta", "folder"], ["margenes", "Márgenes", "ruler"], ["agente", "Agente", "robot"], ["ia", "IA", "sparkle"], ["censura", "Censura", "beep"], ["marca", "Kits de marca", "tag"], ["broll", "B-roll", "film"], ["espacios", "Espacios", "users"], ["doblaje", "Doblaje", "volume"], ["automatizacion", "Automatización", "bolt"], ["vender", "Marca de agua", "dollar"],
    ["render", "Render", "4k"], ["rendimiento", "Rendimiento", "cpu"], ["descargas", "Descargas", "download"], ["equipo", "Equipo", "users"]];
  if (tabAjuste === "ia") { try { S.ia = await api("/api/ia/estado"); } catch { /* sin servidor */ } }
  $("#view").innerHTML = `<div class="page-head"><div><a class="small muted" href="#/">← Volver al inicio</a><h1 class="h-hero" style="font-size:2rem;margin-top:.4rem">Ajustes</h1></div></div>
    <div class="ajustes"><div><div class="tabs-v">${tabs.map(([k, t, i]) => `<button class="${tabAjuste === k ? "on" : ""}" data-tab-ajuste="${k}">${ico(i)}${t}</button>`).join("")}</div>
      <button class="btn blanco" style="width:100%;margin-top:1rem" data-accion="guardar-ajustes">${ico("check")} Guardar cambios</button></div>
      <div id="aj-panel">${panelAjuste(tabAjuste)}</div></div>`;
  if (tabAjuste === "rendimiento") { medirRAM(); clearInterval(medidorTimer); medidorTimer = setInterval(medirRAM, 2000); }
}
function panelAjuste(k) {
  const a = S.ajustes;
  const sl = (key, lbl, min, max, step, fmt = (v) => v) => `<div><div class="field-label">${lbl} <span class="hint" data-hint="${key}">${fmt(a[key])}</span></div><input type="range" style="width:100%" data-aj="${key}" min="${min}" max="${max}" step="${step}" value="${a[key]}" data-fmt="${key}"></div>`;
  const P = {
    carpeta: `<section class="card"><h3 class="card-title">${ico("folder")} Carpeta de salida</h3>
      <p class="muted small">Cada clip terminado se copia aquí, en una subcarpeta por proyecto (por ejemplo <span class="mono">Mi live/Título del clip.mp4</span>). Los proyectos y fuentes quedan dentro de la app.</p>
      <input class="input mono" data-aj="carpeta_salida" value="${esc(a.carpeta_salida)}">
      <label class="check" style="margin-top:1rem"><input type="checkbox" data-aj="guardar_grabacion_completa" ${a.guardar_grabacion_completa ? "checked" : ""}> Al terminar un live, guardar también la grabación COMPLETA (un MP4 grande) en esa carpeta. Normalmente no hace falta.</label></section>`,
    margenes: `<section class="card"><h3 class="card-title">${ico("ruler")} Márgenes seguros</h3><p class="muted small">Zona libre para que la interfaz de TikTok/Reels no tape tus subtítulos ni tu marca.</p>
      <div class="form-grid">${sl("margen_sup", "Arriba", 0, 0.2, 0.01, (v) => `${Math.round(v * 100)}%`)}${sl("margen_inf", "Abajo", 0, 0.3, 0.01, (v) => `${Math.round(v * 100)}%`)}${sl("margen_lat", "Laterales", 0, 0.15, 0.01, (v) => `${Math.round(v * 100)}%`)}</div></section>`,
    agente: `<section class="card"><h3 class="card-title">${ico("robot")} Tu agente</h3><p class="muted small">En modo «Con mi agente» la IA sigue estas instrucciones para elegir los clips: qué buscar, qué evitar, el tono de los títulos…</p>
      <textarea class="input" rows="8" data-aj="agente_instrucciones">${esc(a.agente_instrucciones)}</textarea></section>`,
    ia: panelIA(),
    marca: panelMarcas(),
    broll: panelBroll(),
    espacios: panelEspacios(),
    doblaje: panelDoblaje(),
    automatizacion: `<div id="panel-auto"><section class="card"><span class="spinner"></span></section></div>`,
    rendimiento: `<section class="card"><h3 class="card-title">${ico("cpu")} Rendimiento: RAM y CPU</h3>
      <p class="muted small">Elige cómo trabaja Clipora con tu equipo. Si la PC se pone lenta o se queda sin memoria, usa «Bajo consumo de RAM».</p>
      <div class="mode-cards" style="grid-template-columns:repeat(2,minmax(0,1fr))">${[["bajo", "Bajo consumo de RAM", "Usa más la CPU y poca memoria: cada toma se renderiza por separado, un clip a la vez, el audio se transcribe por bloques y Whisper se libera de la memoria al terminar. Recomendado.", "cpu"],
        ["normal", "Rápido (más RAM)", "Todo en una sola pasada y dos clips a la vez. Un poco más rápido, pero en 4K o con muchas tomas puede usar varios GB de RAM.", "bolt"]].map(([v, t, d, i]) =>
        `<button class="mode ${(a.modo_ram || "bajo") === v ? "on" : ""}" data-modo-ram="${v}"><b>${ico(i)}${t}</b><small>${d}</small></button>`).join("")}</div>
      <div class="field-label" style="margin-top:1.4rem">En este momento</div><div id="medidor-ram" class="medidor"><span class="small muted">Midiendo…</span></div></section>`,
    censura: `<section class="card"><h3 class="card-title">${ico("beep")} Censura de malas palabras</h3>
      <p class="muted small">Se activa al crear el proyecto (Personalizar › Censurar) o en el editor de cada clip. Tapa la palabra en el subtítulo (<span class="mono">m****a</span>) y, si quieres, pone un pitido o silencio justo encima en el audio. Reconoce groserías del español latino, caribeño y dominicano y del inglés.</p>
      <div class="form-grid"><div class="full"><div class="field-label">Censurar también estas palabras <span class="hint">separadas por coma</span></div><textarea class="input" rows="3" data-aj="censura_extra" placeholder="palabra1, palabra2…">${esc(a.censura_extra || "")}</textarea></div>
      <div class="full"><div class="field-label">Nunca censurar <span class="hint">p. ej. si «coño» es normal en tu audiencia</span></div><textarea class="input" rows="2" data-aj="censura_permitir" placeholder="palabra1, palabra2…">${esc(a.censura_permitir || "")}</textarea></div></div>
      <div class="field-label" style="margin-top:1rem">Prueba</div><div class="row"><input class="input grow" id="prueba-censura" placeholder="Escribe una frase para ver cómo queda…"><button class="btn" data-accion="probar-censura">${ico("beep")} Probar</button></div>
      <div class="cmd" id="res-censura" style="margin-top:.6rem;white-space:normal" hidden></div></section>`,
    vender: panelMarcaAgua(),
    render: `<section class="card"><h3 class="card-title">${ico("4k")} Calidad de render</h3>
      <div class="res-cards seis">${RES_INFO.map(([v, t, d]) =>
        `<button class="res ${String(a.render_resolucion) === v ? "on" : ""}" data-res="${v}"><b>${t}</b><small>${d}</small></button>`).join("")}</div>
      <div class="form-grid" style="margin-top:1.2rem">
        <div><div class="field-label">Códec</div><select class="select input" data-aj="render_codec">${[["h264", "H.264 · funciona en todo (recomendado)"], ["h265", `H.265 / HEVC · ~40% más liviano${S.sistema.h265 === false ? " (no disponible)" : ""}`]].map(([v, t]) => `<option value="${v}" ${a.render_codec === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div><div class="field-label">Color de la barra de progreso</div><input type="color" class="input" style="height:2.8rem;padding:.3rem" data-aj="barra_color" value="${esc(a.barra_color || "#FFD52E")}"></div>
        <div class="full"><label class="check"><input type="checkbox" data-aj="audio_normalizar" ${a.audio_normalizar !== false ? "checked" : ""}> Normalizar el volumen a −14 LUFS (el que usan TikTok, Reels y Shorts): ni muy bajo ni saturado.</label></div>
        <div class="full"><label class="check"><input type="checkbox" data-aj="metadatos_unicos" ${a.metadatos_unicos !== false ? "checked" : ""}> Borrar los metadatos de la fuente y grabar una huella única en cada clip.</label></div>
        <div><div class="field-label">Cuadros por segundo</div><select class="select input" data-aj="render_fps">${[24, 25, 30, 50, 60].map((v) => `<option ${Number(a.render_fps) === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div><div class="field-label">Velocidad del encoder</div><select class="select input" data-aj="render_preset">${[["veryfast", "Muy rápido"], ["fast", "Rápido"], ["medium", "Equilibrado"], ["slow", "Máxima calidad (lento)"]].map(([v, t]) => `<option value="${v}" ${a.render_preset === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        ${sl("render_calidad", "Calidad (CRF, menor = mejor)", 14, 30, 1)}</div>
      <p class="note">Para 4K u 8K real conviene descargar la fuente en 2160p (pestaña Descargas). Si la fuente es menor, se escala con Lanczos. 5K y 8K tardan mucho más y pesan bastante: úsalos solo si tu cliente los pide.</p></section>`,
    descargas: `<section class="card"><h3 class="card-title">${ico("download")} Descargas</h3><div class="form-grid">
      <div><div class="field-label">Calidad máxima a descargar</div><select class="select input" data-aj="descarga_calidad">${[["720", "720p"], ["1080", "1080p"], ["1440", "1440p (2K)"], ["2160", "2160p (4K)"], ["4320", "4320p (8K, si existe)"]].map(([v, t]) => `<option value="${v}" ${a.descarga_calidad === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="full"><label class="check"><input type="checkbox" data-aj="auto_actualizar_descargador" ${a.auto_actualizar_descargador !== false ? "checked" : ""}> Actualizar el descargador automáticamente (recomendado: YouTube cambia seguido)</label></div>
      <div><div class="field-label">Cookies del navegador <span class="hint">si YouTube pide «no eres un bot», o para lives privados</span></div><select class="select input" data-aj="cookies_navegador">${[["", "No usar"], ["chrome", "Chrome"], ["edge", "Edge"], ["firefox", "Firefox"], ["brave", "Brave"], ["safari", "Safari"]].map(([v, t]) => `<option value="${v}" ${a.cookies_navegador === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="full"><div class="field-label">Cookies de YouTube (cookies.txt) <span class="hint">${a.cookies_txt ? "✅ subido: se usa en todas las descargas" : "no subido"}</span></div>
        <div class="row" style="gap:.5rem;flex-wrap:wrap"><label class="btn sm">${ico("download")} Subir cookies.txt<input type="file" id="aj-cookies-file" accept=".txt,text/plain" hidden></label>
        ${a.cookies_txt ? `<button class="btn sm" data-accion="borrar-cookies">${ico("x")} Quitar</button>` : ""}</div>
        <p class="note">Si la app está en internet (Railway) YouTube bloquea al servidor con «no eres un bot» y la opción del navegador de arriba no sirve. Solución: en tu PC instala la extensión «Get cookies.txt LOCALLY» (Chrome/Edge/Firefox), abre youtube.com con tu sesión iniciada (mejor una cuenta secundaria), exporta las cookies en formato Netscape y sube aquí el archivo. Si un día vuelve el error, expórtalo y súbelo otra vez.</p></div>
      <div class="full"><div class="field-label">Proxy (opcional) <span class="hint">si aun con cookies YouTube bloquea al servidor</span></div><input class="input" data-aj="proxy" placeholder="http://usuario:clave@host:puerto" value="${esc(a.proxy || "")}"></div></div></section>`,
    equipo: `<section class="card"><h3 class="card-title">${ico("users")} Equipo</h3><p class="muted small">Personas que editan contigo (para organizar ventas y entregas).</p>
      <div id="equipo">${(a.equipo || []).map((n, i) => `<div class="row" style="margin-bottom:.5rem"><input class="input grow" data-equipo="${i}" value="${esc(n)}"><button class="icon-btn peligro" data-accion="quitar-equipo" data-i="${i}">${ico("x")}</button></div>`).join("")}</div>
      <button class="btn sm" data-accion="agregar-equipo">${ico("plus")} Agregar persona</button></section>`,
  };
  return P[k];
}
let medidorTimer = null;
async function medirRAM() {
  const el = $("#medidor-ram");
  if (!el) { clearInterval(medidorTimer); medidorTimer = null; return; }
  let m; try { m = await api("/api/sistema/memoria"); } catch { return; }
  if (!m.disponible) { el.innerHTML = `<span class="small muted">Para ver el consumo instala psutil (se instala solo al abrir con CLIPORA_INICIAR).</span>`; return; }
  const usado = m.total - m.libre, clip = m.app + m.ffmpeg;
  const pct = (x) => `${Math.min(100, (x / m.total) * 100).toFixed(1)}%`;
  el.innerHTML = `<div class="disco"><i style="width:${pct(clip)};background:var(--naranja)"></i><i style="width:${pct(Math.max(usado - clip, 0))};background:rgba(255,255,255,.18)"></i></div>
    <div class="leyenda"><span><i style="background:var(--naranja)"></i>Clipora <b>${fmtBytes(clip)}</b> <small class="muted">(app ${fmtBytes(m.app)} · FFmpeg ${fmtBytes(m.ffmpeg)})</small></span>
      <span><i style="background:rgba(255,255,255,.18)"></i>Otros programas <b>${fmtBytes(Math.max(usado - clip, 0))}</b></span><span>Libre <b>${fmtBytes(m.libre)}</b> de ${fmtBytes(m.total)}</span>
      <span>${ico("cpu")} CPU <b>${Math.round(m.cpu)}%</b> · ${m.nucleos} núcleos</span></div>`;
}
function panelIA() {
  const a = S.ajustes, ia = S.ia || {};
  const inst = ia.instalacion || {};
  const instalando = inst.estado === "instalando";
  const paso = (n, ok, titulo, cuerpo) => `<div class="paso-ia ${ok ? "ok" : ""}"><span class="n">${ok ? ico("check") : n}</span><div><b>${titulo}</b>${cuerpo}</div></div>`;
  return `<section class="card"><h3 class="card-title">${ico("sparkle")} Modo con IA ${ia.listo ? `<span class="tag ok" style="margin-left:.4rem">${ico("check")} Activo</span>` : ""}</h3>
    <p class="muted small">Con IA, Clipora transcribe todo el video y Claude elige los mejores momentos, les pone título y gancho. Se activa en dos pasos:</p>
    <div class="pasos-ia">
      ${paso(1, ia.whisper && ia.anthropic, "Instalar los motores", ia.whisper && ia.anthropic ? `<small>Whisper y el conector de Claude están instalados.</small>`
        : `<small>${instalando ? esc(inst.mensaje) : `Falta: ${[!ia.whisper && "Whisper (transcripción, ~200 MB)", !ia.anthropic && "conector de Claude"].filter(Boolean).join(" y ")}.`}</small>
           ${inst.estado === "error" ? `<pre class="cmd" style="margin-top:.5rem;max-height:7rem">${esc(inst.mensaje)}</pre>` : ""}
           <button class="btn sm primario" style="margin-top:.6rem" data-accion="instalar-ia" ${instalando ? "disabled" : ""}>${instalando ? `<span class="spinner"></span> Instalando…` : `${ico("download")} Instalar todo`}</button>`)}
      ${paso(2, ia.clave, "Tu clave de Anthropic", ia.clave ? `<small>${ia.origen === "entorno" ? "Se está usando la variable de entorno ANTHROPIC_API_KEY" : ia.origen === "perfil" ? "Se está usando tu perfil de Anthropic" : "Guardada en este equipo"} <span class="mono">${esc(ia.mascara || "")}</span></small>
           <div class="row wrap" style="margin-top:.6rem;gap:.5rem"><button class="btn sm" data-accion="probar-clave">${ico("check")} Probar</button>${ia.origen === "app" ? `<button class="btn sm peligro" data-accion="borrar-clave">${ico("trash")} Quitar</button>` : ""}</div>`
        : `<small>Créala en <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com › API Keys</a> y pégala aquí. Se guarda solo en este equipo (nunca en el navegador).</small>
           <div class="row" style="margin-top:.6rem"><input class="input grow mono" id="clave-ia" type="password" placeholder="sk-ant-…" autocomplete="off" spellcheck="false"><button class="btn primario" data-accion="guardar-clave">${ico("key")} Guardar</button></div>`)}
    </div>
    <div class="form-grid" style="margin-top:1.4rem"><div><div class="field-label">Modelo de IA</div><select class="select input" data-aj="ia_modelo">${[["claude-opus-5-5", "Claude Opus 5.5 (recomendado)"], ["claude-sonnet-5-5", "Claude Sonnet 5.5 (más barato)"], ["claude-haiku-5-5", "Claude Haiku 5.5 (el más barato)"]].map(([v, t]) => `<option value="${v}" ${a.ia_modelo === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div><div class="field-label">Modelo de transcripción</div><select class="select input" data-aj="whisper_modelo">${["tiny", "base", "small", "medium", "large-v3"].map((v) => `<option ${a.whisper_modelo === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      <div><div class="field-label">Idioma</div><select class="select input" data-aj="idioma">${[["es", "Español"], ["en", "Inglés"], ["pt", "Portugués"], ["", "Detectar"]].map(([v, t]) => `<option value="${v}" ${a.idioma === v ? "selected" : ""}>${t}</option>`).join("")}</select></div></div>
    <p class="note">La IA cobra por uso a tu cuenta de Anthropic. Si Claude rechaza un contenido, el servidor reintenta solo con otro modelo. Sin IA la app sigue funcionando gratis.</p></section>`;
}
async function instalarIA(btn) {
  await api("/api/ia/instalar", { method: "POST" });
  toast("Instalando Whisper y el conector de Claude… puede tardar unos minutos");
  for (;;) {
    S.ia = await api("/api/ia/estado");
    if (S.ruta === "ajustes" && tabAjuste === "ia") { leerAjustes(); $("#aj-panel").innerHTML = panelAjuste("ia"); }
    const st = S.ia.instalacion || {};
    if (st.estado === "listo" || (S.ia.whisper && S.ia.anthropic)) { await cargarBase(); toast("¡Listo! Motores de IA instalados"); if (S.ruta === "ajustes") $("#aj-panel").innerHTML = panelAjuste("ia"); return; }
    if (st.estado === "error") { toast("No se pudo instalar: " + (st.mensaje || "").slice(-140), "err"); return; }
    await new Promise((r) => setTimeout(r, 3000));
  }
}
function chk(ok, titulo, sub) { return `<div class="chk"><span class="dot ${ok ? "ok" : "warn"}"></span><div><b>${titulo}</b><small>${esc(sub)}</small></div></div>`; }
function leerAjustes() {
  $$("[data-aj]").forEach((el) => {
    const k = el.dataset.aj;
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.type === "range" || k === "render_fps") v = Number(v);
    S.ajustes[k] = v;
  });
  if ($("#equipo")) S.ajustes.equipo = $$("[data-equipo]").map((i) => i.value.trim()).filter(Boolean);
}

// ====================================================================== SOPORTE
async function pgSoporte() {
  S.sistema = await api("/api/sistema");
  const s = S.sistema;
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Soporte y contacto</h1><p class="sub">Estado del sistema, atajos y respuestas rápidas. Funciona en Windows, macOS (incluida MacBook) y Linux.</p></div></div>
    <section class="card"><h3 class="card-title">${ico("cpu")} Estado del sistema</h3><div class="checks">
      ${chk(s.ffmpeg, "FFmpeg", s.ffmpeg ? "Instalado" : "Necesario para cortar y renderizar")}${chk(s.ytdlp, "yt-dlp", s.ytdlp ? "Instalado" : "Necesario para links")}
      ${chk(s.deno, "Motor de YouTube (Deno)", s.deno ? "Instalado" : "Toca «Actualizar descargador»")}${chk(s.rostros, "Detección de rostros", s.rostros ? "OpenCV listo" : "pip install opencv-python-headless")}${chk(s.whisper, "Subtítulos automáticos", s.whisper ? "Whisper listo" : "pip install faster-whisper")}
      ${chk(s.ia, "IA (Claude)", s.ia ? "Lista" : "Opcional: actívala en Ajustes › IA")}${chk(s.h265, "Códec H.265", s.h265 ? "Disponible" : "No incluido en tu FFmpeg")}${chk(true, "Versión", `Clipora ${s.version} · ${s.so}`)}</div>
      <button class="btn" style="margin-top:1.2rem;margin-right:.6rem" data-accion="actualizar-descargador">${ico("download")} Actualizar descargador (YouTube, Twitch, Kick…)</button>
      ${s.whisper ? "" : `<button class="btn primario" style="margin-top:1.2rem" data-accion="instalar-subs">${ico("download")} Instalar subtítulos automáticos</button>`}
      ${s.ia && s.whisper ? "" : `<a class="btn" style="margin-top:1.2rem;margin-left:.6rem" href="#/ajustes" data-ir-ajuste="ia">${ico("sparkle")} Activar el modo con IA</a>`}
      <div class="field-label" style="margin-top:1.4rem">Instalar todo de una vez</div><div class="cmd">pip install -r clipora/requirements.txt</div></section>
    <section class="card" style="margin-top:1.2rem"><h3 class="card-title">${ico("help")} Preguntas frecuentes</h3>
      ${[["¿Qué links funcionan?", "YouTube (videos y lives), Vimeo, Twitch, Kick, Rumble, TikTok, X (Twitter), Facebook, LinkedIn, grabaciones de Zoom (link para compartir) y Loom, Google Drive y Dropbox (el archivo debe estar compartido con «cualquiera con el enlace») y cientos más. También puedes subir o arrastrar un archivo MP4, MOV, MKV o WEBM."],
        ["¿Qué es ClipAnything?", "En un proyecto toca «Buscar y recortar» y escribe lo que buscas («cuando habla de dinero», «los chistes», «la parte del accidente»): Clipora saca clips solo de esas partes. Con IA entiende la idea; sin IA busca las palabras en la transcripción."],
        ["¿Cómo doblo un clip a otro idioma?", "Abre el clip y toca «Doblar / traducir». Con tu clave de ElevenLabs (Ajustes › Doblaje) dobla la voz conservando el timbre de quien habla y le pone subtítulos en el idioma nuevo. Sin esa clave puedes crear una copia con los subtítulos traducidos por Claude."],
        ["¿Se conecta con Zapier, Make o Slack?", "Sí: en Ajustes › Automatización pegas la dirección de un webhook (Zapier «Catch Hook», Make, Activepieces, n8n, Slack o Discord) y eliges los avisos: proyecto listo, clip listo, highlights, doblaje y hora de publicar. Desde ahí puedes publicar en tus redes o anotar en Google Sheets."],
        ["¿Cómo funciona el clipeo de lives?", "Clipora graba el live mientras lo ves aquí mismo. En modo automático corta solo cuando detecta picos (risas, gritos, reacciones); en manual tú tocas «Últimos 30 s / 1 min / 2 min»."],
        ["¿Los clips salen en 4K u 8K?", "Sí: en Ajustes › Render elige entre 720p, 1080p, 2K, 4K, 5K y 8K, y H.264 o H.265. Para máxima nitidez descarga la fuente en 2160p."],
        ["¿Cómo activo el modo con IA?", "Ajustes › IA: toca «Instalar todo» (Whisper + conector de Claude) y pega tu clave de Anthropic (console.anthropic.com › API Keys). Luego, en un proyecto hecho sin IA, toca «Volver a generar con IA»: no se descarga otra vez."],
        ["¿Necesito pagar la IA?", "No. El modo «Sin IA» es gratis y local. Los modos con IA usan tu propia clave de Anthropic."],
        ["¿Qué hace «Clip único»?", "Cada clip sale con una variación propia: velocidad un poco distinta, voz con otro tono, espejo, zoom con encuadre en movimiento, giro leve, color, grano, marco, una huella de audio casi inaudible y metadatos nuevos. Así el clip no es una copia exacta del original. «3 variantes únicas» crea varias versiones distintas del mismo clip para publicar en varias cuentas."],
        ["¿Qué significa el puntaje viral?", "Cada clip tiene un puntaje de 0 a 100 y 4 barras: Hook (qué tan fuerte engancha en los primeros 3 s), Flow (ritmo sin pausas), Value (lo que aporta) y Trend (picos de reacción). Con IA los da Claude; sin IA se calculan con el audio y la transcripción."],
        ["¿Cómo edito borrando texto?", "En el editor, a la izquierda está la transcripción. Arrastra sobre las palabras para seleccionarlas y pulsa Supr: ese pedazo se corta del video. Las palabras cortadas salen tachadas; tócalas para recuperarlas."],
        ["¿Puedo abrir el clip en Premiere o DaVinci?", "Sí: «XML» descarga una secuencia con los cortes del clip sobre tu video original (Premiere: Archivo › Importar; DaVinci: Archivo › Importar línea de tiempo). «SRT» descarga los subtítulos."],
        ["Mi PC se pone lenta o se queda sin RAM", "En Ajustes › Rendimiento elige «Bajo consumo de RAM» (viene activado): renderiza cada toma por separado y un clip a la vez, transcribe el audio por bloques y libera Whisper de la memoria al terminar. Usa más la CPU y tarda un poco más, pero la memoria se mantiene baja. Ahí mismo ves cuánta RAM y CPU usa Clipora en vivo."],
        ["¿Cómo edito hablándole a Claude?", "Abre cualquier clip en el editor: la primera pestaña es «Claude». Escribe o dicta (botón del micrófono) lo que quieres, por ejemplo «quita los primeros 3 segundos», «termina cuando dice gracias», «subtítulos rojos arriba», «que la cámara siga al que habla» o «censura las groserías», y Claude lo aplica al instante. Con «Manos libres» escucha tu voz todo el tiempo. Cada cambio se deshace con Ctrl+Z. Necesita la IA activada (Ajustes › IA)."],
        ["¿La cámara sigue a quien habla?", "Sí. Con la división «Automática (director)» la cámara sigue a la persona que está hablando y la mantiene centrada aunque se mueva; cuando conversan dos o más, la pantalla se divide en dos con quienes hablan. «Sigue al que habla» usa siempre una sola cámara. Funciona en videos y lives, y en el editor se puede recalcular o ajustar a mano."],
        ["¿Puedo poner los subtítulos donde quiera?", "Sí: en Personalizar eliges arriba, en el medio o abajo, y en el editor (pestaña Subtítulos) los arrastras con el mouse a cualquier parte o usas los deslizadores de altura y lado."],
        ["¿Cómo censuro las groserías?", "En Personalizar › Censurar malas palabras, o en el editor (pestaña Subtítulos). Tapa la palabra en el texto (m****a) y pone un pitido o silencio exacto en el audio. En Ajustes › Censura agregas palabras propias o permites otras."],
        ["¿Dónde quedan mis clips?", "En la carpeta de salida (Ajustes › Carpeta), una subcarpeta por proyecto, y también dentro de la app hasta que los borres."]].map(([q, a]) =>
        `<details class="faq"><summary>${q}${ico("chev")}</summary><p>${a}</p></details>`).join("")}</section>
    <section class="card" style="margin-top:1.2rem"><h3 class="card-title">${ico("scissors")} Atajos del editor</h3>
      <div class="kv" style="max-width:32rem"><dt><kbd>Espacio</kbd></dt><dd>Reproducir / pausar</dd><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Un fotograma (con <kbd>Shift</kbd>: 1 segundo)</dd>
      <dt><kbd>S</kbd></dt><dd>Dividir el plano en el cabezal</dd><dt><kbd>Supr</kbd></dt><dd>Borrar plano seleccionado</dd><dt><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd></dt><dd>Deshacer / rehacer</dd>
      <dt>Arrastrar en la vista</dt><dd>Mover el encuadre de esa parte</dd><dt>Rueda del ratón</dt><dd>Zoom del encuadre</dd></div></section>`;
}

// ====================================================================== acciones globales
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  if (t.closest("[data-stop]")) return;
  const perso = t.closest("button[data-perso]");
  if (perso) {
    const o = S[perso.dataset.perso]; const campo = perso.dataset.campo;
    o[campo] = campo === "cantidad" || campo === "velocidad" ? Number(perso.dataset.valor) : perso.dataset.valor;
    guardarLocal(`clipora.${perso.dataset.perso}`, o);
    const box = perso.closest(".perso"); const esLive = box.dataset.persoBox === "live";
    box.outerHTML = personalizar(perso.dataset.perso, esLive);
    return;
  }
  const f = t.closest("[data-filtro]");
  if (f) { S.filtro = f.dataset.filtro; $$("[data-filtro]").forEach((b) => b.classList.toggle("on", b === f)); pintarListaProyectos(); return; }
  const fc = t.closest("[data-filtro-clips]");
  if (fc) { S.filtroClips = fc.dataset.filtroClips; $$("[data-filtro-clips]").forEach((b) => b.classList.toggle("on", b === fc)); pintarGridTrabajos(); return; }
  const ira = t.closest("[data-ir-ajuste], [data-accion-ajuste]");
  if (ira) tabAjuste = ira.dataset.irAjuste || ira.dataset.accionAjuste;
  const ta = t.closest("[data-tab-ajuste]");
  if (ta && ta.dataset.tabAjuste === "rendimiento") setTimeout(() => { medirRAM(); clearInterval(medidorTimer); medidorTimer = setInterval(medirRAM, 2000); }, 50);
  if (ta) { leerAjustes(); tabAjuste = ta.dataset.tabAjuste; if (tabAjuste === "ia") { try { S.ia = await api("/api/ia/estado"); } catch { /* */ } } $$("[data-tab-ajuste]").forEach((b) => b.classList.toggle("on", b === ta)); $("#aj-panel").innerHTML = panelAjuste(tabAjuste); return; }
  const mr = t.closest("[data-modo-ram]");
  if (mr) { S.ajustes.modo_ram = mr.dataset.modoRam; $$("[data-modo-ram]").forEach((b) => b.classList.toggle("on", b === mr)); S.ajustes = await api("/api/ajustes", { method: "PUT", body: { modo_ram: S.ajustes.modo_ram } }); toast(S.ajustes.modo_ram === "bajo" ? "Modo bajo consumo de RAM activado" : "Modo rápido activado"); return; }
  const rs = t.closest("[data-res]");
  if (rs) { S.ajustes.render_resolucion = rs.dataset.res; $$("[data-res]").forEach((b) => b.classList.toggle("on", b === rs)); return; }

  const acc = t.closest("[data-accion]");
  const clipEl = t.closest("[data-clip]");
  if (!acc && clipEl) {
    const { clip, p } = clipEl.dataset;
    if (S.modoSel) { S.seleccion.has(clip) ? S.seleccion.delete(clip) : S.seleccion.add(clip); clipEl.classList.toggle("sel"); clipEl.querySelector(".marca-sel").innerHTML = S.seleccion.has(clip) ? ico("check") : ""; $("#acc-sel").innerHTML = barraSeleccion(); return; }
    if (S.ruta === "edicion") location.hash = `#/editor/${p}/${clip}`; else verClip(p, clip);
    return;
  }
  if (!acc) return;
  const a = acc.dataset.accion;
  const pid = acc.dataset.pid || t.closest("[data-proy]")?.dataset.proy;
  try {
    switch (a) {
      case "menu": document.body.classList.add("menu-abierto"); break;
      case "cerrar-menu": document.body.classList.remove("menu-abierto"); break;
      case "quitar-archivo": { S.archivo = null; const f = $("#archivo"); if (f) f.value = ""; pintarArchivo(); toast("Archivo quitado"); break; }
      case "limpiar-link": { const i = $(`#${acc.dataset.campo}`); if (i) { i.value = ""; i.focus(); } break; }
      case "toggle-perso": { const box = acc.closest(".perso"); box.classList.toggle("abierto"); S.abierto[box.dataset.persoBox] = box.classList.contains("abierto"); break; }
      case "empezar-live": {
        const url = $("#url-live").value.trim();
        if (!url) { $("#url-live").focus(); return toast("Pega el link del live", "err"); }
        acc.disabled = true; acc.innerHTML = `<span class="spinner"></span> Conectando…`;
        const p = await api("/api/proyectos/live", { method: "POST", body: { url, opciones: S.persoLive } });
        toast("Conectando con el live…"); location.hash = `#/proyecto/${p.id}`; break;
      }
      case "generar-video": {
        const url = $("#url-video").value.trim();
        if (!url && !S.archivo) { $("#url-video").focus(); return toast("Pega un link o sube un archivo", "err"); }
        acc.disabled = true;
        let p;
        if (S.archivo && !url) {
          const fd = new FormData(); fd.append("archivo", S.archivo); fd.append("opciones", JSON.stringify(S.persoVideo));
          acc.innerHTML = `<span class="spinner"></span> Subiendo… 0%`;
          p = await subirConProgreso(fd, (x) => { acc.innerHTML = `<span class="spinner"></span> Subiendo… ${Math.round(x * 100)}%`; });
          S.archivo = null;
        } else {
          acc.innerHTML = `<span class="spinner"></span> Empezando…`;
          p = await api("/api/proyectos/video", { method: "POST", body: { url, opciones: S.persoVideo } });
        }
        toast("¡Listo! Estamos buscando los mejores momentos"); location.hash = `#/proyecto/${p.id}`; break;
      }
      case "renombrar-proy": {
        const p = S.proyectos.find((x) => x.id === pid) || S.proy;
        const n = await pedirTexto("Renombrar proyecto", p?.nombre || "");
        if (n) { await api(`/api/proyectos/${pid}`, { method: "PATCH", body: { nombre: n } }); toast("Proyecto renombrado"); refrescarVista(); }
        break;
      }
      case "borrar-proy":
        if (await confirmar("Borrar proyecto", "Se borran el video, la grabación y los clips dentro de la app. Las copias en tu carpeta de salida no se tocan.")) {
          soltarVideos(); // el navegador suelta el archivo: en Windows un video abierto no se puede borrar
          acc.disabled = true;
          await api(`/api/proyectos/${pid}`, { method: "DELETE" }); toast("Proyecto borrado");
          S.proyectos = S.proyectos.filter((x) => x.id !== pid); S.clips = S.clips.filter((c) => c.proyecto !== pid);
          $$(`[data-proy="${pid}"]`).forEach((el) => el.remove());
          if (S.ruta === "proyecto") location.hash = "#/"; else refrescarVista();
        }
        break;
      case "limpiar":
        if (await confirmar("Liberar espacio", "Se borra el video original y las cachés. Los clips terminados se conservan, pero ya no podrás re-editarlos.", "Liberar")) {
          await api(`/api/almacenamiento/${pid}/limpiar`, { method: "POST" }); toast("Espacio liberado"); pgDescargas();
        }
        break;
      case "clip-live": {
        await api(`/api/proyectos/${S.proy.id}/live/clip`, { method: "POST", body: { segundos: Number(acc.dataset.seg) } });
        toast(`Clip de los últimos ${acc.dataset.seg} s en camino ✂️`); break;
      }
      case "detener-live":
        if (await confirmar("Terminar live", "Se detiene la grabación. Los clips ya hechos se conservan y podrás seguir creando clips del video grabado.", "Terminar")) {
          await api(`/api/proyectos/${S.proy.id}/live/detener`, { method: "POST" }); toast("Cerrando la grabación…");
        }
        break;
      case "clip-manual": location.hash = `#/editor/${S.proy.id}/nuevo`; break;
      case "ver-clip": verClip(clipEl.dataset.p, clipEl.dataset.clip); break;
      case "editar-clip": location.hash = `#/editor/${clipEl.dataset.p}/${clipEl.dataset.clip}`; break;
      case "rerender": await api(`/api/proyectos/${acc.dataset.p}/clips/${acc.dataset.c}/render`, { method: "POST" }); toast("Renderizando de nuevo"); break;
      case "fav-rostro": case "nombre-rostro": {
        const card = acc.closest("[data-rostro]");
        const fav = !acc.style.color; acc.style.color = fav ? "var(--amarillo)" : "";
        await api("/api/rostros", { method: "PUT", body: { id: card.dataset.rostro, nombre: $("[data-rostro-nombre]", card).value, favorito: fav } }); break;
      }
      case "nuevo-estilo": editorEstilo({ ...S.estilos[0], nombre: "Mi estilo", fabrica: true }); break;
      case "duplicar-estilo": { const e = S.estilos.find((x) => x.id === acc.closest("[data-estilo]").dataset.estilo); editorEstilo({ ...e, nombre: `${e.nombre} (copia)`, fabrica: true }); break; }
      case "editar-estilo": editorEstilo(S.estilos.find((x) => x.id === acc.closest("[data-estilo]").dataset.estilo)); break;
      case "borrar-estilo": if (await confirmar("Borrar estilo", "Los clips que lo usan pasarán al estilo por defecto.")) { await api(`/api/estilos/${acc.closest("[data-estilo]").dataset.estilo}`, { method: "DELETE" }); pgEstilos(); } break;
      case "modo-sel": S.modoSel = !S.modoSel; S.seleccion.clear(); pgEdicion(); break;
      case "sel-render": for (const c of S.clips.filter((c) => S.seleccion.has(c.id))) await api(`/api/proyectos/${c.proyecto}/clips/${c.id}/render`, { method: "POST" }); toast(`${S.seleccion.size} clips renderizándose`); S.modoSel = false; S.seleccion.clear(); pgEdicion(); break;
      case "sel-borrar":
        if (await confirmar("Borrar clips", `Se borrarán ${S.seleccion.size} clips.`)) { for (const c of S.clips.filter((c) => S.seleccion.has(c.id))) await api(`/api/proyectos/${c.proyecto}/clips/${c.id}`, { method: "DELETE" }); S.modoSel = false; S.seleccion.clear(); toast("Clips borrados"); pgEdicion(); }
        break;
      case "sel-estilo": elegirEstiloLote(); break;
      case "nueva-venta": nuevaVenta(); break;
      case "actualizar-descargador": await actualizarDescargador(acc); break;
      case "reintentar-live": await api(`/api/proyectos/${pid}/live/reintentar`, { method: "POST" }); toast("Reintentando conectar con el live…");
        $("#player").innerHTML = `<div class="vacio" style="border:0;height:100%;display:grid;place-items:center"><div><span class="spinner"></span><br><br><span id="player-msg">Reintentando…</span></div></div>`; break;
      case "instalar-subs": await instalarSubs(acc); break;
      case "instalar-ia": acc.disabled = true; acc.innerHTML = `<span class="spinner"></span> Instalando…`; await instalarIA(acc); break;
      case "guardar-clave": {
        const clave = $("#clave-ia").value.trim(); if (!clave) { $("#clave-ia").focus(); return toast("Pega tu clave de Anthropic", "err"); }
        acc.disabled = true; acc.innerHTML = `<span class="spinner"></span> Comprobando…`;
        const r = await api("/api/ia/clave", { method: "PUT", body: { clave } });
        S.ia = r; await cargarBase(); leerAjustes(); $("#aj-panel").innerHTML = panelAjuste("ia"); toast(r.mensaje || "Clave guardada"); break;
      }
      case "probar-clave": { acc.disabled = true; const r = await api("/api/ia/probar", { method: "POST" }); toast(r.mensaje, r.ok ? "ok" : "err"); acc.disabled = false; break; }
      case "borrar-clave":
        if (await confirmar("Quitar la clave", "El modo con IA dejará de funcionar hasta que pegues otra clave.", "Quitar")) {
          S.ia = await api("/api/ia/clave", { method: "DELETE" }); await cargarBase(); $("#aj-panel").innerHTML = panelAjuste("ia"); toast("Clave quitada");
        }
        break;
      case "probar-censura": {
        leerAjustes(); await api("/api/ajustes", { method: "PUT", body: S.ajustes });
        const txt = $("#prueba-censura").value.trim() || "qué mierda tan buena, coño, fuck yeah";
        const r = await api("/api/censura/contar", { method: "POST", body: { palabras: txt.split(/\s+/).map((t, i) => ({ t, ini: i, fin: i + 0.5 })) } });
        const out = $("#res-censura"); out.hidden = false; out.textContent = `${r.palabras.map((w) => w.t).join(" ")}   →  ${r.n} palabra(s) con pitido`; break;
      }
      case "reprocesar": {
        const modo = acc.dataset.modo;
        if (modo === "con-ia" && !S.sistema.ia_listo) { tabAjuste = "ia"; location.hash = "#/ajustes"; return toast("Primero activa la IA (dos pasos)", "err"); }
        if (!(await confirmar("Volver a generar clips", "Se buscan otra vez los mejores momentos con las opciones actuales" + (modo ? " (con IA)" : "") + ". Los clips que editaste se conservan; los demás se reemplazan.", "Generar"))) break;
        await api(`/api/proyectos/${pid}/reprocesar`, { method: "POST", body: modo ? { modo } : {} }); toast("Buscando los mejores momentos otra vez…"); refrescarVista(); break;
      }
      case "subtitular-proy": {
        const r = await api(`/api/proyectos/${S.proy.id}/subtitulos`, { method: "POST" });
        toast(`Generando subtítulos para ${r.clips} clip(s)… se vuelven a renderizar solos`); acc.disabled = true; break;
      }
      case "subtitular-clip": {
        acc.innerHTML = `<span class="spinner"></span>`;
        await api(`/api/proyectos/${clipEl.dataset.p}/clips/${clipEl.dataset.clip}/transcribir?renderizar=true`, { method: "POST" });
        toast("Subtítulos generados, renderizando…"); refrescarVista(); break;
      }
      case "estado-venta": { const id = acc.closest("[data-venta]").dataset.venta; const vs = await api("/api/ventas"); const v = vs.find((x) => x.id === id); v.estado = v.estado === "pagado" ? "pendiente" : "pagado"; await api("/api/ventas", { method: "POST", body: v }); pgVentas(); break; }
      case "borrar-venta": if (await confirmar("Borrar venta", "¿Seguro?")) { await api(`/api/ventas/${acc.closest("[data-venta]").dataset.venta}`, { method: "DELETE" }); pgVentas(); } break;
      case "guardar-ajustes": leerAjustes(); S.ajustes = await api("/api/ajustes", { method: "PUT", body: S.ajustes }); await cargarBase(); toast("Ajustes guardados"); break;
      case "agregar-equipo": leerAjustes(); S.ajustes.equipo = [...(S.ajustes.equipo || []), ""]; $("#aj-panel").innerHTML = panelAjuste("equipo"); break;
      case "quitar-equipo": leerAjustes(); S.ajustes.equipo.splice(Number(acc.dataset.i), 1); $("#aj-panel").innerHTML = panelAjuste("equipo"); break;
    }
  } catch (e) { toast(e.message, "err"); acc.disabled = false; if (a === "empezar-live" || a === "generar-video") navegar(); }
});
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.id === "archivo" && t.files[0]) { S.archivo = t.files[0]; $("#url-video").value = ""; pintarArchivo(); }
  if (t.matches("input[type=checkbox][data-perso]")) {
    const o = S[t.dataset.perso]; o[t.dataset.campo] = t.checked; guardarLocal(`clipora.${t.dataset.perso}`, o);
    const box = t.closest(".perso"); if (box) box.outerHTML = personalizar(t.dataset.perso, box.dataset.persoBox === "live");
  }
  if (t.matches("[data-rostro-nombre]")) { const card = t.closest("[data-rostro]"); api("/api/rostros", { method: "PUT", body: { id: card.dataset.rostro, nombre: t.value, favorito: !!$("[data-accion=fav-rostro]", card).style.color } }).then(() => toast("Nombre guardado")); }
});
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.matches("input[type=range][data-aj]")) { const h = $(`[data-hint="${t.dataset.aj}"]`); if (h) h.textContent = t.dataset.aj.startsWith("margen") ? `${Math.round(t.value * 100)}%` : t.value; }
});
$("#buscar").addEventListener("input", (e) => {
  S.busqueda = e.target.value.trim();
  if (S.ruta !== "trabajos") { location.hash = "#/trabajos"; } else pintarGridTrabajos();
});

function subirConProgreso(fd, onProg) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/proyectos/archivo");
    x.upload.onprogress = (e) => e.lengthComputable && onProg(e.loaded / e.total);
    x.onload = () => { try { const j = JSON.parse(x.responseText); x.status < 300 ? res(j) : rej(new Error(j.detail || "Error al subir")); } catch { rej(new Error("Error al subir")); } };
    x.onerror = () => rej(new Error("Error de red al subir"));
    x.send(fd);
  });
}
function elegirEstiloLote() {
  const m = modal(`<h3>Aplicar estilo a ${S.seleccion.size} clips<button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <div class="grid-estilos" style="grid-template-columns:repeat(2,1fr)">${S.estilos.map((e) => `<button class="card estilo" data-estilo="${e.id}" style="text-align:left"><div class="estilo-prev" style="height:5.5rem">${previewEstilo(e, "así se ven", 1.2)}</div><b style="display:block;margin-top:.5rem">${esc(e.nombre)}</b></button>`).join("")}</div>`, { ancho: true });
  animarEstilos();
  m.el.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-estilo]"); if (!b) return;
    for (const c of S.clips.filter((c) => S.seleccion.has(c.id))) {
      const full = await api(`/api/proyectos/${c.proyecto}/clips/${c.id}`);
      full.edicion.estilo = b.dataset.estilo;
      await api(`/api/proyectos/${c.proyecto}/clips/${c.id}`, { method: "PUT", body: { edicion: full.edicion, renderizar: true } });
    }
    m.cerrar(); toast("Estilo aplicado, renderizando…"); S.modoSel = false; S.seleccion.clear(); pgEdicion();
  });
}

// =====================================================================================================
// ============================================ EDITOR ==================================================
// =====================================================================================================
let E = null;

async function abrirEditor(pid, cid) {
  const ed = $("#editor");
  ed.hidden = false; document.body.style.overflow = "hidden";
  ed.innerHTML = `<div style="display:grid;place-items:center;height:100vh"><div><span class="spinner" style="width:2rem;height:2rem"></span></div></div>`;
  let p, c;
  try {
    p = await api(`/api/proyectos/${pid}`);
    if (cid === "nuevo") {
      const d = p.info?.duracion || 60; const ini = p.grabando ? Math.max(0, (p.duracion_live || d) - 60) : 0;
      toast("Creando clip…");
      c = await api(`/api/proyectos/${pid}/clips`, { method: "POST", body: { inicio: ini, fin: Math.min(d, ini + 30), titulo: "Clip a mano" } });
      history.replaceState(null, "", `#/editor/${pid}/${c.id}`);
    } else c = await api(`/api/proyectos/${pid}/clips/${cid}`);
  } catch (e) { toast(e.message, "err"); history.back(); return; }
  if (!p.vista || p.fuente_borrada) { toast("La fuente de este proyecto ya no está disponible para editar", "err"); cerrarEditor(); return; }
  if (!S.estilos.length) S.estilos = await api("/api/estilos");
  const vista = await api(`/api/proyectos/${pid}/vista`);
  E = {
    pid, cid, p, c, ed: deep(c.edicion), palabras: deep(c.palabras || []), titulo: c.titulo, info: p.info,
    hist: [], fut: [], plano: 0, parte: 0, tab: S.sistema.ia ? "ia" : "plano", chat: [], W: 1080, H: 1920, dur: p.info.duracion || 0,
    guardando: false, sucio: false, zoom: 1, raf: 0, vista, txSel: null,
  };
  [E.W, E.H] = tamSalida(E.ed.formato);
  E.ed.censura = { activo: false, texto: "asteriscos", nivel: "normal", audio: "pitido", ...(E.ed.censura || {}) };
  E.ed.unico = { nivel: "apagado", semilla: cid, manual: {}, ...(E.ed.unico || {}) };
  E.ed.extras = { gancho: false, barra: false, enfasis: false, ...(E.ed.extras || {}) };
  E.ed.broll = E.ed.broll || []; E.ed.emojis = E.ed.emojis || [];
  E.un = { activo: false };
  pintarEditor();
  actualizarUnico(); actualizarCensura();
}
function volClip() { return E?.ed?.volumen == null ? 1 : Number(E.ed.volumen); }
function volumenVista() { if (E?.v) E.v.volume = clamp(volClip(), 0, 1); }
async function actualizarUnico() {
  if (!E) return;
  try { E.un = await api("/api/unico/vista", { method: "POST", body: E.ed.unico }); } catch { E.un = { activo: false }; }
  if (!E) return;
  if (E.v) { E.v.playbackRate = E.v.defaultPlaybackRate = clamp(velE(), 0.25, 4); volumenVista(); }
  if (E.tab === "pro") pintarPanel();
  dibujar();
}
let tCens = null;
function actualizarCensura() {
  clearTimeout(tCens);
  tCens = setTimeout(async () => {
    if (!E) return;
    if (!E.ed.censura.activo || !E.palabras.length) { E.palCens = null; E.nCens = 0; dibujar(); if (E.tab === "subs") pintarPanel(); return; }
    try {
      const r = await api("/api/censura/contar", { method: "POST", body: { palabras: E.palabras, texto: E.ed.censura.texto, nivel: E.ed.censura.nivel } });
      if (!E) return; E.palCens = r.palabras; E.nCens = r.n;
    } catch { E.palCens = null; }
    dibujar(); if (E.tab === "subs") pintarPanel();
  }, 250);
}
const velE = () => (E.un && E.un.activo ? E.un.velocidad || 1 : 1) * (Number(E.ed?.velocidad) || 1);
const FILTRO_CSS = { bn: "grayscale(1) contrast(1.08)", bn_contraste: "grayscale(1) contrast(1.35)", sepia: "sepia(1)", calido: "sepia(.22) saturate(1.12)",
  frio: "hue-rotate(-14deg) saturate(.95) brightness(1.02)", vivido: "saturate(1.4) contrast(1.08)", cine: "contrast(1.12) saturate(.82) brightness(.97)", retro: "sepia(.35) contrast(.95) saturate(.9)" };
const FILTROS = [["normal", "Normal"], ["bn", "Blanco y negro"], ["bn_contraste", "B/N dramático"], ["sepia", "Sepia"], ["calido", "Cálido"], ["frio", "Frío"], ["vivido", "Vívido"], ["cine", "Cine"], ["retro", "Retro"]];
const VELOCIDADES = [[0.5, "0.5×"], [0.75, "0.75×"], [1, "1×"], [1.25, "1.25×"], [1.5, "1.5×"], [2, "2×"]];
function tamSalida(f) { const [a, b] = (f || "9:16").split(":").map(Number); return a <= b ? [1080, Math.round(1080 * b / a)] : [Math.round(1080 * a / b), 1080]; }

function cerrarEditor(volver = true) {
  if (!E && $("#editor").hidden) return;
  if (E) { cancelAnimationFrame(E.raf); if (E.hls) E.hls.destroy(); if (E.sucio) guardarEdicion(false); }
  document.removeEventListener("keydown", teclasEditor);
  if (reconocedor) { try { reconocedor.abort(); } catch { /* */ } reconocedor = null; }
  E = null;
  $("#editor").hidden = true; $("#editor").innerHTML = ""; document.body.style.overflow = "";
  if (volver && location.hash.startsWith("#/editor")) history.length > 1 ? history.back() : (location.hash = "#/edicion");
}

function pintarEditor() {
  const ed = $("#editor");
  ed.innerHTML = `
  <div class="ed-top">
    <button class="icon-btn" data-ed="cerrar" title="Volver">${ico("chev-l")}</button>
    <input class="ed-titulo" id="ed-titulo" value="${esc(E.titulo)}" spellcheck="false">
    <span class="guardado" id="ed-guardado">${ico("check")} Guardado</span>
    <div style="margin-left:auto" class="row">
      <select class="select input ed-formato" id="ed-formato" title="Formato">${FORMATOS.map((f) => `<option ${E.ed.formato === f ? "selected" : ""}>${f}</option>`).join("")}</select>
      <a class="btn sm" href="/api/proyectos/${E.pid}/clips/${E.cid}/descargar" ${E.c.estado === "listo" ? "" : "hidden"} id="ed-desc">${ico("download")}</a>
      <button class="btn primario" data-ed="exportar">${ico("4k")} Exportar ${resNom()}</button>
    </div>
  </div>
  <div class="ed-cuerpo con-texto">
    <aside class="ed-texto" id="ed-texto"></aside>
    <div class="ed-escena"><div class="lienzo-wrap" id="lw">
      <div class="lienzo" id="lienzo"><canvas id="cv"></canvas><div id="zonas"></div><div class="subs-mano" id="subs-mano" title="Arrastra para mover los subtítulos"><span>${ico("text")} Arrástrame</span></div></div>
      <div class="controles"><button class="icon-btn" data-ed="inicio" title="Al inicio">${ico("skip-b")}</button>
        <button class="play" data-ed="play" id="btn-play">${ico("play")}</button>
        <span class="tiempo" id="ed-tiempo">0:00.0 / 0:00.0</span>
        <button class="icon-btn" data-ed="mute" id="btn-mute">${ico("volume")}</button></div>
    </div><video id="ed-vid" playsinline preload="auto" crossorigin="anonymous" style="display:none"></video></div>
    <aside class="ed-panel" id="ed-panel"></aside>
  </div>
  <div class="ed-linea">
    <div class="ed-tools">
      <button class="btn sm" data-ed="deshacer" title="Deshacer (Ctrl+Z)">${ico("undo")}</button>
      <button class="btn sm" data-ed="rehacer" title="Rehacer (Ctrl+Y)">${ico("redo")}</button><span class="sep"></span>
      <button class="btn sm" data-ed="dividir" title="Dividir (S)">${ico("split")} Dividir</button>
      <button class="btn sm" data-ed="borrar-plano" title="Borrar plano (Supr)">${ico("trash")} Borrar plano</button><span class="sep"></span>
      <button class="btn sm" data-ed="zoom-menos">−</button><button class="btn sm" data-ed="zoom-mas">+</button>
      <span class="atajos">Espacio reproducir · Ctrl+Z / Ctrl+Y · ← → un fotograma · S dividir · arrastra los bordes amarillos para recortar · en la vista previa, arrastra dentro de una parte para moverla</span>
    </div>
    <div class="tl" id="tl"><div class="tl-in" id="tl-in">
      <div class="regla" id="regla"></div>
      <div class="pista" id="pista"></div><div id="planos-tl"></div>
      <div class="onda"><canvas id="onda"></canvas></div>
      <div class="pista-pro" id="pista-subs"></div><div class="pista-pro broll" id="pista-broll"></div>
      <div class="cabezal" id="cabezal"></div>
    </div></div>
  </div>`;
  // video
  const v = $("#ed-vid");
  E.v = v;
  if (E.vista.hls) {
    E.hls = crearHls(v, E.vista.url, false, (m) => toast(`No se pudo cargar la vista previa del live (${m})`, "err"));
  } else v.src = E.vista.url;
  v.addEventListener("loadedmetadata", () => { if (!E) return; E.dur = Math.max(E.dur, v.duration || 0); irA(E.ed.planos[0].inicio); calcularRango(); pintarLinea(); });
  v.addEventListener("seeked", () => E && dibujar());
  v.addEventListener("play", () => { $("#btn-play").innerHTML = ico("pause"); });
  v.addEventListener("pause", () => { $("#btn-play").innerHTML = ico("play"); });
  E.cv = $("#cv"); E.ctx = E.cv.getContext("2d");
  ajustarLienzo(); calcularRango(); pintarPanel(); pintarLinea(); pintarTexto();
  new ResizeObserver(() => { if (E) { ajustarLienzo(); pintarLinea(); } }).observe($(".ed-escena"));
  ed.onclick = clickEditor; ed.oninput = inputEditor;
  const mano = $("#subs-mano");
  mano.onpointerdown = (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const r = $("#lienzo").getBoundingClientRect();
    E.hist.push(snap()); E.fut = []; mano.setPointerCapture(ev.pointerId); mano.classList.add("arrastrando");
    const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {};
    const p0 = E.ed.sub_pos || { x: est.posicion_x ?? 0.5, y: est.posicion ?? 0.72 }; const x0 = ev.clientX, y0 = ev.clientY;
    mano.onpointermove = (m) => ponerPosSubs(p0.x + (m.clientX - x0) / r.width, p0.y + (m.clientY - y0) / r.height, { guardar: false });
    mano.onpointerup = () => { mano.onpointermove = null; mano.classList.remove("arrastrando"); E.sucio = true; marcarGuardado(false); programarGuardado(); if (E.tab === "subs") pintarPanel(); };
  };
  $("#ed-titulo").onchange = (e) => { cambio(() => { E.titulo = e.target.value; }); };
  document.addEventListener("keydown", teclasEditor);
  bucle();
}

function ajustarLienzo() {
  const lw = $("#lw"); if (!lw) return;
  const esc_ = lw.parentElement; const cs = getComputedStyle(esc_);
  const maxH = esc_.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 64;
  const maxW = esc_.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 8;
  let h = maxH, w = h * E.W / E.H;
  if (w > maxW) { w = maxW; h = w * E.H / E.W; }
  const l = $("#lienzo"); l.style.width = `${w}px`; l.style.height = `${h}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  E.cv.width = Math.round(w * dpr); E.cv.height = Math.round(h * dpr);
  pintarZonas(); dibujar();
}

// ------------------------------------------------------------ historial / guardado
function snap() { return JSON.stringify({ ed: E.ed, palabras: E.palabras, titulo: E.titulo }); }
function cambio(fn, { redibujar = true } = {}) {
  E.hist.push(snap()); if (E.hist.length > 120) E.hist.shift(); E.fut = [];
  fn(); E.sucio = true; marcarGuardado(false); programarGuardado(); pintarTexto();
  if (E.ed.censura?.activo) actualizarCensura();
  if (redibujar) { pintarZonas(); pintarPlanosTL(); dibujar(); }
}
function restaurar(s) { const o = JSON.parse(s); E.ed = o.ed; E.palabras = o.palabras; E.titulo = o.titulo; E.txSel = null; setTimeout(pintarTexto, 0); actualizarUnico(); actualizarCensura(); $("#ed-titulo").value = E.titulo; E.plano = Math.min(E.plano, E.ed.planos.length - 1); E.sucio = true; programarGuardado(); pintarPanel(); pintarZonas(); pintarLinea(); dibujar(); }
function deshacer() { if (!E.hist.length) return; E.fut.push(snap()); restaurar(E.hist.pop()); }
function rehacer() { if (!E.fut.length) return; E.hist.push(snap()); restaurar(E.fut.pop()); }
let tGuardar = null;
function programarGuardado() { clearTimeout(tGuardar); tGuardar = setTimeout(() => guardarEdicion(false), 900); }
function marcarGuardado(ok) { const g = $("#ed-guardado"); if (g) g.innerHTML = ok ? `${ico("check")} Guardado` : `<span class="spinner" style="width:.8rem;height:.8rem"></span> Guardando…`; }
async function guardarEdicion(renderizar) {
  if (!E) return;
  const { pid, cid } = E;
  const body = { edicion: E.ed, palabras: E.palabras, titulo: E.titulo, renderizar };
  E.sucio = false;
  try { await api(`/api/proyectos/${pid}/clips/${cid}`, { method: "PUT", body }); if (E) marcarGuardado(true); }
  catch (e) { toast(`No se pudo guardar: ${e.message}`, "err"); if (E) E.sucio = true; }
}

// ------------------------------------------------------------ reproducción
function planoEn(t) { return E.ed.planos.findIndex((p) => t >= p.inicio - 0.001 && t < p.fin); }
function irA(t) { E.v.currentTime = clamp(t, 0, E.dur || 1e9); const i = planoEn(t); if (i >= 0 && i !== E.plano) { E.plano = i; pintarPanel(); pintarZonas(); } }
function bucle() {
  if (!E) return;
  const v = E.v, t = v.currentTime;
  if (!v.paused) {
    const i = planoEn(t);
    if (i < 0) { // fuera de un plano: saltar al siguiente
      const sig = E.ed.planos.find((p) => p.inicio > t);
      if (sig) v.currentTime = sig.inicio; else { v.pause(); v.currentTime = E.ed.planos[0].inicio; }
    } else if (i !== E.plano) { E.plano = i; pintarPanel(); pintarZonas(); }
  }
  dibujar(); moverCabezal(); marcarPalabraActual();
  E.raf = requestAnimationFrame(bucle);
}
function tiempoClip(t) { // tiempo dentro del clip final (sumando planos)
  let acc = 0;
  for (const p of E.ed.planos) { if (t >= p.fin) acc += p.fin - p.inicio; else { if (t > p.inicio) acc += t - p.inicio; break; } }
  return acc;
}
const durClip = () => E.ed.planos.reduce((a, p) => a + p.fin - p.inicio, 0);

// ------------------------------------------------------------ dibujo del lienzo
function dibujar() {
  if (!E || !E.ctx) return;
  const ctx = E.ctx, cw = E.cv.width, ch = E.cv.height, v = E.v;
  const pl = E.ed.planos[E.plano] || E.ed.planos[0];
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cw, ch);
  const vw = v.videoWidth, vh = v.videoHeight;
  const un = E.un || {};
  ctx.save();
  if (un.activo && vw) {
    // misma transformación que el render final: espejo, giro, zoom que «respira» y color
    const tc = tiempoClip(v.currentTime) / velE();
    const z = Math.max(1, un.zoom || 1) * (un.rotacion ? 1 + Math.abs(un.rotacion) * 0.045 : 1);
    const m = (un.movimiento || 0) * (z - 1) / 2;
    ctx.translate(cw / 2 + cw * m * Math.sin(2 * Math.PI * tc / 7.3), ch / 2 + ch * m * Math.cos(2 * Math.PI * tc / 9.1));
    if (un.rotacion) ctx.rotate(un.rotacion * Math.PI / 180);
    ctx.scale(z * (un.espejo ? -1 : 1), z);
    ctx.translate(-cw / 2, -ch / 2);
    ctx.filter = `brightness(${1 + (un.brillo || 0) * 2}) contrast(${un.contraste || 1}) saturate(${un.saturacion || 1}) hue-rotate(${un.matiz || 0}deg)`;
  }
  const fcss = FILTRO_CSS[E.ed.filtro];
  if (fcss) ctx.filter = (ctx.filter && ctx.filter !== "none" ? ctx.filter + " " : "") + fcss;
  if (vw && vh) {
    const fondo = pl.fondo || E.ed.fondo || "desenfocado";
    if (fondo !== "negro") {
      const s = Math.max(cw / vw, ch / vh);
      ctx.save(); ctx.filter = `blur(${Math.round(cw / 28)}px) brightness(.82) saturate(1.15)`;
      ctx.drawImage(v, (cw - vw * s) / 2 - cw * .05, (ch - vh * s) / 2 - ch * .05, vw * s * 1.1, vh * s * 1.1); ctx.restore();
    }
    for (const pa of pl.partes) {
      const c = pa.ruta ? cropEnRuta(pa, v.currentTime) : pa.crop, d = pa.dest;
      ctx.drawImage(v, c.x * vw, c.y * vh, c.w * vw, c.h * vh, Math.round(d.x * cw), Math.round(d.y * ch), Math.round(d.w * cw), Math.round(d.h * ch));
    }
  }
  ctx.restore();
  if (un.activo && un.vineta) { const g = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.hypot(cw, ch) / 2); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.45)"); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch); }
  dibujarBroll(ctx, cw, ch);
  if (un.activo && un.marco) { ctx.strokeStyle = un.marco_color || "#fff"; ctx.globalAlpha = 0.85; ctx.lineWidth = Math.max(3, cw * 0.016); ctx.strokeRect(0, 0, cw, ch); ctx.globalAlpha = 1; }
  E.subCaja = null;
  if (E.ed.subtitulos !== false) dibujarSubs(ctx, cw, ch, v.currentTime);
  moverManoSubs();
  const tOut = tiempoClip(v.currentTime) / velE(), dOut = durClip() / velE();
  if (E.ed.extras?.gancho && tOut < 2.8) dibujarGancho(ctx, cw, ch, tOut);
  if (E.ed.extras?.barra) {
    const h = Math.max(4, ch * 0.007), y = E.ed.extras.barra_pos === "arriba" ? ch * 0.012 : ch - h - ch * 0.012;
    ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(0, y, cw, h);
    ctx.fillStyle = E.ed.extras.barra_color || S.ajustes.barra_color || "#FFD52E"; ctx.fillRect(0, y, cw * clamp(tOut / Math.max(dOut, 0.1), 0, 1), h);
  }
  if (S.ajustes.marca_agua) { ctx.save(); ctx.font = `800 ${Math.round(cw * 0.032)}px Arial`; ctx.textAlign = "right"; ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.strokeStyle = "rgba(0,0,0,.5)"; ctx.lineWidth = cw * 0.004; let y = ch * (S.ajustes.margen_sup || .06) + cw * .03, xm = cw * .95; if (S.ajustes.marca_agua_texto_pos === "manual") { ctx.textAlign = "center"; ctx.textBaseline = "middle"; xm = cw * (S.ajustes.marca_agua_texto_x ?? 0.8); y = ch * (S.ajustes.marca_agua_texto_y ?? 0.06); } ctx.strokeText(S.ajustes.marca_agua, xm, y); ctx.fillText(S.ajustes.marca_agua, xm, y); ctx.restore(); }
  dibujarEmojis(ctx, cw, ch, tOut); dibujarLogo(ctx, cw, ch);
  const tt = $("#ed-tiempo"); if (tt) tt.textContent = `${fmtT(tOut)} / ${fmtT(dOut)}${velE() !== 1 ? ` · ×${velE().toFixed(2)}` : ""}`;
}

function moverManoSubs() {
  const m = $("#subs-mano"); if (!m || !E) return;
  if (E.ed.subtitulos === false) { m.hidden = true; return; }
  m.hidden = false;
  const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {};
  const sp = E.ed.sub_pos || { x: est.posicion_x ?? 0.5, y: est.posicion ?? 0.72 };
  const c = E.subCaja || { x: sp.x, y: sp.y, w: 0.6, h: 0.07 };
  m.style.left = `${c.x * 100}%`; m.style.top = `${c.y * 100}%`;
  m.style.width = `${Math.max(c.w, 0.25) * 100 + 4}%`; m.style.height = `${Math.max(c.h, 0.05) * 100 + 1.5}%`;
  m.classList.toggle("vacia", !E.subCaja);
}
function ponerPosSubs(x, y, { guardar = true } = {}) {
  E.ed.sub_pos = { x: +clamp(x, 0.1, 0.9).toFixed(3), y: +clamp(y, 0.1, 0.97).toFixed(3) };
  if (Math.abs(E.ed.sub_pos.x - 0.5) < 0.025) E.ed.sub_pos.x = 0.5;      // se pega al centro
  if (guardar) { E.sucio = true; marcarGuardado(false); programarGuardado(); }
  dibujar();
}
function cropEnRuta(pa) {
  // sin movimiento de cámara: posición fija (mediana de la ruta guardada), igual que el video final
  const med = (a) => { const s = a.slice().sort((p, q) => p - q); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const x = med(pa.ruta.map((r) => r[1])), y = med(pa.ruta.map((r) => r[2]));
  return { ...pa.crop, x: clamp(x, 0, 1 - pa.crop.w), y: clamp(y, 0, 1 - pa.crop.h) };
}
function agrupar(ws, n) {
  const out = []; let cur = [];
  ws.forEach((w) => {
    if (cur.length && (cur.length >= n || w.ini - cur[cur.length - 1].fin > 0.7)) { out.push(cur); cur = []; }
    cur.push(w);
    if (/[.?!,]$/.test(w.t) && cur.length >= Math.max(1, n - 1)) { out.push(cur); cur = []; }
  });
  if (cur.length) out.push(cur);
  return out;
}
function dibujarGancho(ctx, cw, ch, t) {
  const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {};
  const txt = (E.ed.extras.gancho_texto || E.c.gancho || E.titulo || "").toUpperCase().slice(0, 90); if (!txt) return;
  const esc_ = cw / 1080, tam = (est.tam || 70) * esc_ * 0.92 * (E.W > E.H ? 0.75 : 1);
  ctx.save(); ctx.globalAlpha = t > 2.55 ? clamp((2.8 - t) / 0.25, 0, 1) : 1;
  ctx.font = `900 ${tam}px "${est.fuente || "Arial Black"}", "Arial Black", Arial, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "top";
  const maxW = cw * 0.84, pal = txt.split(" "), lineas = []; let cur = "";
  pal.forEach((w) => { const prueba = cur ? cur + " " + w : w; if (ctx.measureText(prueba).width > maxW && cur) { lineas.push(cur); cur = w; } else cur = prueba; });
  if (cur) lineas.push(cur);
  const lh = tam * 1.15, pad = tam * 0.22;
  let y0 = ch * ((S.ajustes.margen_sup ?? 0.06) + 0.09);
  { // nunca encima de los subtítulos (misma regla que el video final)
    const tamS = (est.tam || 70) * cw / 1080 * (E.W > E.H ? 0.75 : 1), baseS = ch * (E.ed.sub_pos?.y ?? est.posicion ?? 0.72), altoS = 2 * tamS * 1.25;
    const altoG = lineas.length * lh + 2 * pad;
    if (y0 < baseS + ch * 0.02 && y0 + altoG > baseS - altoS - ch * 0.02) {
      const abajo = baseS + ch * 0.03, arriba = baseS - altoS - ch * 0.03 - altoG;
      y0 = abajo + altoG <= ch * 0.9 ? abajo : Math.max(ch * 0.03, arriba);
    }
  }
  let res = est.resalte || "#FF3D6E"; if (/^#fff(fff)?$/i.test(res)) res = "#FF3D6E";
  const lum = (h) => { const n = parseInt(h.slice(1).padEnd(6, "0").slice(0, 6), 16); return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };
  const [caja, color] = lum(res) < 0.6 ? [res, "#fff"] : ["#111", res];
  const s_ = t < 0.16 ? 0.8 + 0.2 * (t / 0.16) : 1;
  ctx.translate(cw / 2, y0); ctx.scale(s_, s_); ctx.translate(-cw / 2, -y0);
  lineas.forEach((l, i) => { const w = ctx.measureText(l).width; ctx.fillStyle = caja; rr(ctx, cw / 2 - w / 2 - pad, y0 + i * lh - pad * 0.4, w + pad * 2, lh + pad * 0.3, tam * 0.15); ctx.fill(); ctx.fillStyle = color; ctx.fillText(l, cw / 2, y0 + i * lh); });
  ctx.restore();
}
function dibujarSubs(ctx, cw, ch, t) {
  const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0];
  const fuentePal = E.ed.censura?.activo && E.palCens ? E.palCens : E.palabras;
  if (!est || !fuentePal.length) return;
  const bloques = agrupar(fuentePal, est.palabras || 3);
  const b = bloques.find((bl, i) => t >= bl[0].ini && t < (bl[bl.length - 1].fin + 0.25) && (i + 1 >= bloques.length || t < bloques[i + 1][0].ini));
  if (!b) return;
  let act = b.findIndex((w, i) => t >= w.ini && (i + 1 >= b.length || t < b[i + 1].ini));
  const kClave = est.resaltar_claves ? claveDelBloque(b) : -1;
  if (act < 0) act = 0;
  const esc_ = cw / 1080;
  const tam = est.tam * esc_ * (E.W > E.H ? 0.75 : 1);
  const peso = /black|bold|impact/i.test(est.fuente) ? 900 : 700;
  ctx.save();
  ctx.font = `${peso} ${tam}px "${est.fuente}", "Arial Black", Arial, sans-serif`;
  ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const palabras = b.map((w) => est.mayus ? w.t.toUpperCase() : w.t);
  const maxW = cw * (1 - 2 * (S.ajustes.margen_lat ?? .06));
  const trazo = !est.fondo && est.grosor ? est.grosor * 2 * esc_ : 0;
  const esp = ctx.measureText(" ").width + trazo * 0.7 + (["rebote", "zoom", "sacudir"].includes(est.animacion) ? tam * 0.1 : tam * 0.03);
  const lineas = []; let cur = [], ancho = 0;
  palabras.forEach((p, i) => { const w = ctx.measureText(p).width; if (cur.length && ancho + esp + w > maxW) { lineas.push(cur); cur = []; ancho = 0; } cur.push({ p, i, w }); ancho += (cur.length > 1 ? esp : 0) + w; });
  if (cur.length) lineas.push(cur);
  const sp = E.ed.sub_pos || { x: est.posicion_x ?? 0.5, y: est.posicion };
  const lh = tam * 1.18; const y0 = ch * sp.y - lh * 0.55 - (lineas.length - 1) * lh;
  const anchoMax = Math.max(...lineas.map((ln) => ln.reduce((a, x) => a + x.w, 0) + esp * (ln.length - 1)));
  E.subCaja = { x: sp.x, y: sp.y, w: anchoMax / cw, h: (lineas.length * lh) / ch };
  const prog = clamp((t - b[0].ini) / 0.11, 0, 1);
  lineas.forEach((ln, li) => {
    const anchoL = ln.reduce((a, x) => a + x.w, 0) + esp * (ln.length - 1);
    let x = clamp(cw * sp.x - anchoL / 2, cw * 0.02, cw * 0.98 - anchoL); const y = y0 + li * lh;
    if (est.fondo) { ctx.fillStyle = est.fondo + "e0"; const pad = tam * .22; rr(ctx, x - pad, y - lh / 2 - pad * .1, anchoL + pad * 2, lh + pad * .2, tam * .2); ctx.fill(); }
    ln.forEach(({ p, i, w }) => {
      const an = est.animacion;
      if (an === "maquina" && i > act) return;
      const activo = i === act;
      const w0 = b[i]; const pw = activo ? clamp((t - w0.ini) / Math.max(0.06, w0.fin - w0.ini), 0, 1) : 0;
      ctx.save(); ctx.translate(x + w / 2, y + (an === "deslizar" && prog < 1 ? (1 - prog) * tam * 0.5 : 0));
      let s = 1;
      if (an === "rebote") s = (li === 0 && i === 0 && prog < 1 ? 0.7 + 0.3 * prog : 1) * (activo ? 1.08 : 1);
      if (an === "zoom") s = (li === 0 && i === 0 && prog < 1 ? 0.7 + 0.3 * prog : 1) * (activo ? 1.18 : 1);
      if (an === "sacudir" && activo) ctx.rotate((pw < 0.33 ? -5 : pw < 0.66 ? 5 : 0) * Math.PI / 180);
      ctx.scale(s, s);
      if (an === "aparecer" || an === "deslizar" || an === "karaoke") ctx.globalAlpha = 0.3 + 0.7 * prog;
      if (!est.fondo && est.grosor) { ctx.lineWidth = est.grosor * 2 * esc_ * (an === "brillo" && activo ? 1.6 : 1); ctx.strokeStyle = an === "brillo" && activo ? est.resalte : est.borde;
        if (an === "brillo" && activo) { ctx.shadowColor = est.resalte; ctx.shadowBlur = 18 * esc_; } ctx.strokeText(p, -w / 2, 0); ctx.shadowBlur = 0; }
      if (est.sombra && !est.fondo) { ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowOffsetY = est.sombra * esc_ * 1.5; }
      ctx.fillStyle = an === "karaoke" ? (i < act ? est.resalte : activo ? mezclar(est.color, est.resalte, pw) : est.color) : (activo ? est.resalte : est.color);
      if (i === kClave) ctx.fillStyle = est.clave_color || "#FFE81A";
      ctx.fillText(p, -w / 2, 0);
      ctx.restore(); x += w + esp;
    });
  });
  ctx.restore();
}
function mezclar(a, b, k) {
  const h = (c) => { c = (c || "#fff").replace("#", ""); if (c.length === 3) c = [...c].map((x) => x + x).join(""); return [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)); };
  const x = h(a), y = h(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(",")})`;
}
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

// ------------------------------------------------------------ zonas (arrastrar encuadre)
function pintarZonas() {
  const z = $("#zonas"); if (!z || !E) return;
  const pl = E.ed.planos[E.plano] || E.ed.planos[0];
  z.innerHTML = pl.partes.map((pa, i) => { const d = pa.dest; return `<div class="zona ${i === E.parte ? "on" : ""}" data-zona="${i}" style="left:${d.x * 100}%;top:${d.y * 100}%;width:${d.w * 100}%;height:${d.h * 100}%"><span class="lbl">Parte ${i + 1}</span></div>`; }).join("");
  $$(".zona", z).forEach((el) => {
    el.onpointerdown = (ev) => {
      ev.preventDefault();
      const i = Number(el.dataset.zona); E.parte = i; $$(".zona", z).forEach((x) => x.classList.toggle("on", x === el)); pintarPanel();
      const pa = (E.ed.planos[E.plano]).partes[i];
      const r = el.getBoundingClientRect(); const x0 = ev.clientX, y0 = ev.clientY; const c0 = { ...pa.crop };
      let empezado = false;
      el.setPointerCapture(ev.pointerId);
      el.onpointermove = (m) => {
        const dx = (m.clientX - x0) / r.width, dy = (m.clientY - y0) / r.height;
        if (!empezado && Math.hypot(m.clientX - x0, m.clientY - y0) < 3) return;
        if (!empezado) { empezado = true; E.hist.push(snap()); E.fut = []; if (pa.ruta) { pa.crop = cropEnRuta(pa, E.v.currentTime); delete pa.ruta; c0.x = pa.crop.x; c0.y = pa.crop.y; } }
        pa.crop.x = clamp(c0.x - dx * c0.w, 0, 1 - c0.w); pa.crop.y = clamp(c0.y - dy * c0.h, 0, 1 - c0.h); dibujar();
      };
      el.onpointerup = () => { el.onpointermove = null; if (empezado) { E.sucio = true; marcarGuardado(false); programarGuardado(); } };
    };
    el.onwheel = (ev) => { ev.preventDefault(); const i = Number(el.dataset.zona); zoomParte(i, ev.deltaY > 0 ? 1.06 : 1 / 1.06); };
  });
}
function zoomParte(i, f) {
  const pa = E.ed.planos[E.plano].partes[i]; if (pa.ruta) { pa.crop = cropEnRuta(pa, E.v.currentTime); delete pa.ruta; } const c = pa.crop;
  let w = c.w * f, h = c.h * f;
  if (w > 1 || h > 1) { const k = Math.min(1 / w, 1 / h); w *= k; h *= k; }
  if (w < 0.05) return;
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  cambio(() => { pa.crop = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h }; }, { redibujar: false });
  dibujar(); const z = $(`[data-zoom-parte="${i}"]`); if (z) z.value = String(1 / Math.max(w, h));
}

// ------------------------------------------------------------ panel derecho
// ------------------------------------------------------------ editar con Claude (chat en tiempo real)
const SUGERENCIAS_IA = ["Quita los primeros 2 segundos", "Subtítulos amarillos y grandes en el medio", "Censura las groserías con pitido",
  "Que la cámara siga al que habla", "Corta los silencios", "Ponle título gancho y barra de progreso", "Hazlo único nivel fuerte", "Termina cuando dice la última frase"];
function htmlChat() {
  return `<div class="ia-chat">
    <div class="ia-log" id="ia-log"></div>
    <div class="ia-sug">${SUGERENCIAS_IA.map((t) => `<button class="chip" data-ia-sug="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    <div class="ia-entrada">
      <textarea class="input" id="ia-txt" rows="2" placeholder="Dile a Claude qué cambiar… (Enter para enviar)"></textarea>
      <div class="ia-botones">
        <button class="icon-btn ${E.escuchando ? "grabando" : ""}" data-ed="ia-mic" title="Dictar con la voz">${ico("mic")}</button>
        <button class="btn primario sm" data-ed="ia-enviar" ${E.iaOcupado ? "disabled" : ""}>${E.iaOcupado ? `<span class="spinner"></span>` : ico("send")}</button>
      </div>
    </div>
    <label class="check small" style="margin-top:.5rem"><input type="checkbox" data-ia-manos ${E.manosLibres ? "checked" : ""}> Manos libres: escucha tu voz y aplica cada instrucción sin tocar nada</label>
  </div>`;
}
function pintarChat() {
  const log = $("#ia-log"); if (!log || !E) return;
  E.chat = E.chat || [];
  log.innerHTML = E.chat.length ? E.chat.map((m) => m.rol === "accion"
    ? `<div class="ia-accion ${m.error ? "err" : ""}">${ico(m.error ? "x" : "check")}<span>${esc(m.texto)}</span></div>`
    : `<div class="ia-msg ${m.rol}">${esc(m.texto) || (m.rol === "assistant" ? `<span class="spinner"></span>` : "")}${m.ajustes ? `<div style="margin-top:.5rem"><a class="btn sm primario" href="#/ajustes" data-ir-ajuste="ia">${ico("bolt")} Activar IA</a></div>` : ""}</div>`).join("")
    : `<div class="ia-vacio">${ico("sparkle")}<b>Edita hablándole a Claude</b><span>Pídele cambios con tus palabras: recortar, quitar partes, subtítulos, colores, cámara, censura, efectos… Los cambios se ven al instante y cada uno se puede deshacer con Ctrl+Z.</span></div>`;
  log.scrollTop = log.scrollHeight;
  const bt = $("[data-ed=ia-enviar]"); if (bt) { bt.disabled = !!E.iaOcupado; bt.innerHTML = E.iaOcupado ? `<span class="spinner"></span>` : ico("send"); }
}
function aplicarEstadoIA(st) {
  if (!E || !st) return;
  const antesFormato = E.ed.formato;
  cambio(() => { E.ed = st.edicion; E.palabras = st.palabras || []; E.titulo = st.titulo || E.titulo; }, { redibujar: false });
  $("#ed-titulo").value = E.titulo;
  E.plano = clamp(E.plano, 0, E.ed.planos.length - 1); E.parte = 0;
  if (E.ed.formato !== antesFormato) { [E.W, E.H] = tamSalida(E.ed.formato); $("#ed-formato").value = E.ed.formato; ajustarLienzo(); }
  calcularRango(); pintarLinea(); pintarZonas(); actualizarUnico(); actualizarCensura(); dibujar();
  if (planoEn(E.v.currentTime) < 0) irA(E.ed.planos[0].inicio);
}
async function enviarIA(texto) {
  texto = (texto || "").trim();
  if (!E || !texto || E.iaOcupado) return;
  E.chat = E.chat || [];
  const historial = E.chat.filter((m) => m.rol === "user" || m.rol === "assistant").map((m) => ({ rol: m.rol, texto: m.texto }));
  E.chat.push({ rol: "user", texto }); const resp = { rol: "assistant", texto: "" }; E.chat.push(resp);
  E.iaOcupado = true; E.chatBorrador = ""; const ta = $("#ia-txt"); if (ta) ta.value = ""; pintarChat();
  await guardarEdicion(false);
  const { pid, cid } = E;
  try {
    const r = await fetch(`/api/proyectos/${pid}/clips/${cid}/asistente`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mensaje: texto, historial, estado: { edicion: E.ed, palabras: E.palabras, titulo: E.titulo } }) });
    if (!r.ok) { let d = {}; try { d = await r.json(); } catch { /* */ } resp.texto = d.detail || `Error ${r.status}`; resp.ajustes = /Ajustes/.test(resp.texto); throw null; }
    const lector = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done } = await lector.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.indexOf("\n\n")) >= 0) {
        const linea = buf.slice(0, k).trim(); buf = buf.slice(k + 2);
        if (!linea.startsWith("data:") || !E || E.cid !== cid) continue;
        const ev = JSON.parse(linea.slice(5));
        if (ev.tipo === "texto") { resp.texto += ev.texto; }
        else if (ev.tipo === "accion") {
          if (ev.estilos) S.estilos = ev.estilos;
          const i = E.chat.indexOf(resp); E.chat.splice(i, 0, { rol: "accion", texto: ev.resultado, error: ev.resultado.startsWith("ERROR") });
          if (!ev.resultado.startsWith("ERROR")) aplicarEstadoIA(ev.estado);
        } else if (ev.tipo === "error") { resp.texto = (resp.texto ? resp.texto + "\n" : "") + "⚠ " + ev.mensaje; }
        else if (ev.tipo === "fin" && ev.renderizar) { await guardarEdicion(true); toast(`Renderizando en ${resNom()}…`); }
        pintarChat();
      }
    }
    if (!resp.texto) resp.texto = "Listo.";
  } catch (e) { if (e) resp.texto = resp.texto || e.message || "No se pudo conectar"; }
  if (!E || E.cid !== cid) return;
  E.iaOcupado = false; pintarChat();
  if (E.manosLibres) setTimeout(() => escucharVoz(true), 400);
}
let reconocedor = null;
function escucharVoz(auto = false) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast("Tu navegador no permite dictar por voz (usa Chrome o Edge)", "err"); if (E) E.manosLibres = false; return; }
  if (!E || E.iaOcupado) return;
  if (reconocedor) { try { reconocedor.stop(); } catch { /* */ } reconocedor = null; E.escuchando = false; if (!auto) { const b = $("[data-ed=ia-mic]"); if (b) b.classList.remove("grabando"); return; } }
  const r = new SR(); reconocedor = r;
  r.lang = { es: "es-ES", en: "en-US", pt: "pt-BR" }[S.ajustes.idioma] || "es-ES"; r.interimResults = true; r.continuous = false;
  E.escuchando = true; const b = $("[data-ed=ia-mic]"); if (b) b.classList.add("grabando");
  let final = "";
  r.onresult = (ev) => { let parcial = ""; for (const x of ev.results) { if (x.isFinal) final = x[0].transcript; else parcial += x[0].transcript; } const ta = $("#ia-txt"); if (ta) ta.value = final || parcial; };
  r.onerror = (ev) => { if (ev.error !== "no-speech" && ev.error !== "aborted") toast(`Micrófono: ${ev.error}`, "err"); };
  r.onend = () => { reconocedor = null; if (!E) return; E.escuchando = false; const bb = $("[data-ed=ia-mic]"); if (bb) bb.classList.remove("grabando");
    if (final.trim()) enviarIA(final); else if (E.manosLibres && !E.iaOcupado) setTimeout(() => escucharVoz(true), 300); };
  try { r.start(); } catch { reconocedor = null; E.escuchando = false; }
}

function pintarPanel() {
  const el = $("#ed-panel"); if (!el || !E) return;
  const pl = E.ed.planos[E.plano] || E.ed.planos[0];
  const tabs = `<div class="ed-tabs">${[["ia", "Claude"], ["plano", "Plano"], ["subs", "Subtítulos"], ["pro", "Pro"], ["clip", "Clip"]].map(([k, t]) => `<button class="${E.tab === k ? "on" : ""}" data-tab="${k}">${t}</button>`).join("")}</div>`;
  let html = "";
  if (E.tab === "ia") {
    el.innerHTML = tabs + htmlChat(); pintarChat(); const ta = $("#ia-txt"); if (ta) { ta.value = E.chatBorrador || ""; } return;
  }
  if (E.tab === "plano") {
    html = `<div class="ed-sec"><div class="plano-t">Plano ${E.plano + 1} de ${E.ed.planos.length}</div><div class="small muted mono">${fmtT(pl.inicio)} → ${fmtT(pl.fin)} del original · ${(pl.fin - pl.inicio).toFixed(1)} s</div></div>
    ${pl.partes.some((pa) => pa.ruta) ? `<div class="ed-sec"><span class="tag ok">${ico("face")} La cámara sigue a ${pl.division === "2" ? "las dos personas" : "quien habla"}</span></div>` : ""}
    <div class="ed-sec"><h4>Cámara inteligente <span class="pro">NUEVO</span></h4><div class="divs">${[["director", "Director: 1 o 2 cámaras"], ["camara", "Sigue al que habla"]].map(([v, t]) =>
      `<button class="div-op ${pl.camara === v ? "on" : ""}" data-division="${v}">${ico(DIV_ICO[v])}${t}</button>`).join("")}</div>
      <p class="small muted" style="margin:.6rem 0 0">Se aplica a todo el clip: detecta quién habla y arma las tomas solo (se puede deshacer).</p></div>
    <div class="ed-sec"><h4>División de la pantalla</h4><div class="divs">${[["1", "1 persona"], ["2", "Dividida 2"], ["3", "Dividida en 3"], ["esquina", "Persona en esquina"], ["gameplay", "Gameplay"], ["ajustar", "Completa"]].map(([v, t]) =>
      `<button class="div-op ${pl.division === v ? "on" : ""}" data-division="${v}">${ico(DIV_ICO[v])}${t}</button>`).join("")}</div>
      <label class="check small" style="margin-top:.8rem"><input type="checkbox" data-todos-planos checked> Aplicar a todos los planos</label></div>
    <div class="ed-sec"><h4>Partes · toca una en la vista</h4><div class="partes">${pl.partes.map((pa, i) => `<div class="parte ${i === E.parte ? "on" : ""}" data-parte="${i}"><b>${i === 0 && pl.division === "gameplay" ? "Pantalla" : `Parte ${i + 1}`}</b>
      <input type="range" min="1" max="4" step="0.01" value="${(1 / Math.max(pa.crop.w, pa.crop.h)).toFixed(2)}" data-zoom-parte="${i}" title="Zoom"><button class="icon-btn" data-centrar="${i}" title="Centrar">${ico("fit")}</button></div>`).join("")}</div>
      <p class="small muted" style="margin:.7rem 0 0">Arrastra dentro de la vista para mover el encuadre · rueda para zoom.</p></div>
    <div class="ed-sec"><h4>Fondo</h4><div class="seg">${[["desenfocado", "Desenfocado"], ["negro", "Negro"]].map(([v, t]) => `<button class="${(pl.fondo || E.ed.fondo || "desenfocado") === v ? "on" : ""}" data-fondo="${v}">${t}</button>`).join("")}</div></div>`;
  } else if (E.tab === "subs") {
    const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0];
    const bloques = agrupar(E.palabras, est?.palabras || 3);
    const t = E.v?.currentTime || 0;
    const cz = E.ed.censura;
    html = `<div class="ed-sec"><label class="switch"><input type="checkbox" data-subs ${E.ed.subtitulos !== false ? "checked" : ""}>Mostrar subtítulos</label></div>
    <div class="ed-sec"><h4>${ico("beep")} Censura <span>${cz.activo && E.palabras.length ? `<span class="tag ${E.nCens ? "run" : "ok"}">${E.nCens || 0} palabra(s)</span>` : ""}</span></h4>
      <label class="switch"><input type="checkbox" data-cens="activo" ${cz.activo ? "checked" : ""}>Censurar malas palabras</label>
      ${cz.activo ? `<div class="form-grid" style="margin-top:.8rem;gap:.6rem">
        <div><div class="field-label">En el texto</div><select class="select input" data-cens="texto">${[["asteriscos", "m****a"], ["simbolos", "#$%&!"], ["pitido", "[BIP]"], ["ocultar", "Ocultar"], ["nada", "Dejarla"]].map(([v, t]) => `<option value="${v}" ${cz.texto === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div><div class="field-label">En el audio</div><select class="select input" data-cens="audio">${[["pitido", "Pitido"], ["silencio", "Silencio"], ["nada", "Nada"]].map(([v, t]) => `<option value="${v}" ${cz.audio === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div class="full"><div class="field-label">Nivel</div><select class="select input" data-cens="nivel">${OPC.censura_nivel.map(([v, t]) => `<option value="${v}" ${cz.nivel === v ? "selected" : ""}>${t}</option>`).join("")}</select></div></div>
        ${E.palabras.length ? "" : `<p class="small muted" style="margin:.6rem 0 0">Necesita subtítulos: toca «Transcribir» abajo.</p>`}` : ""}</div>
    <div class="ed-sec"><h4>Posición <span class="small muted" style="text-transform:none;letter-spacing:0">o arrástralos en el video</span></h4>
      <div class="chips">${[["estilo", "Del estilo"], ["arriba", "Arriba"], ["medio", "Medio"], ["abajo", "Abajo"]].map(([k, t]) => {
        const p = POS_SUBS[k]; const on = k === "estilo" ? !E.ed.sub_pos : E.ed.sub_pos && Math.abs(E.ed.sub_pos.y - p.y) < 0.01 && Math.abs(E.ed.sub_pos.x - 0.5) < 0.01;
        return `<button class="chip ${on ? "on" : ""}" data-subpos="${k}">${t}</button>`; }).join("")}</div>
      ${(() => { const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {}; const sp = E.ed.sub_pos || { x: est.posicion_x ?? 0.5, y: est.posicion ?? 0.72 };
        return `<div class="pro-sl"><div class="field-label">Altura <span class="hint">${Math.round(sp.y * 100)}%</span></div><input type="range" min="0.1" max="0.97" step="0.005" value="${sp.y}" data-subpos-eje="y" style="width:100%"></div>
        <div class="pro-sl"><div class="field-label">Lado <span class="hint">${sp.x === 0.5 ? "centro" : `${Math.round(sp.x * 100)}%`}</span></div><input type="range" min="0.1" max="0.9" step="0.005" value="${sp.x}" data-subpos-eje="x" style="width:100%"></div>`; })()}</div>
    <div class="ed-sec"><h4>Estilo</h4><div class="mini-estilos">${S.estilos.map((e) => `<button class="mini-estilo ${E.ed.estilo === e.id ? "on" : ""}" data-estilo-ed="${e.id}" title="${esc(e.nombre)}">${previewEstilo(e, "así se", 0.82)}</button>`).join("")}</div>
      <a class="small" href="#/estilos" style="display:inline-block;margin-top:.6rem;color:var(--amarillo)" data-ed="ir-estilos">Crear o editar estilos →</a></div>
    <div class="ed-sec"><h4>Texto <span><button class="btn sm" data-ed="transcribir">${ico("sparkle")} Transcribir</button></span></h4>
      ${bloques.length ? `<div class="bloques">${bloques.map((b, i) => `<div class="bloque ${t >= b[0].ini && t <= b[b.length - 1].fin ? "act" : ""}"><span class="t" data-ir="${b[0].ini}">${fmtT(tiempoClip(b[0].ini))}</span>
        <input class="input" data-bloque="${i}" value="${esc(b.map((w) => w.t).join(" "))}"></div>`).join("")}</div>`
        : `<p class="small muted">Este clip no tiene subtítulos. Toca «Transcribir» (requiere Whisper) o escribe uno en el cabezal:</p>`}
      <div class="row" style="margin-top:.7rem"><input class="input grow" id="nuevo-sub" placeholder="Texto en el cabezal…" style="padding:.5rem .7rem;font-size:.82rem"><button class="btn sm" data-ed="agregar-sub">${ico("plus")}</button></div></div>`;
  } else if (E.tab === "pro") {
    const u = E.ed.unico, un = E.un || {}, ex = E.ed.extras, man = u.manual || {};
    const val = (k, d) => (man[k] ?? un[k] ?? d);
    const sl = (k, lbl, min, max, step, d, fmt) => `<div class="pro-sl"><div class="field-label">${lbl} <span class="hint">${fmt(val(k, d))}</span>${man[k] !== undefined ? ` <span class="pro">manual</span>` : ""}</div>
      <input type="range" min="${min}" max="${max}" step="${step}" value="${val(k, d)}" data-unico-man="${k}" style="width:100%"></div>`;
    const vel = Number(E.ed.velocidad) || 1;
    html = `<div class="ed-sec"><h4>${ico("clock")} Velocidad <span class="hint" style="text-transform:none">×${vel.toFixed(2)}</span></h4>
      <div class="chips">${VELOCIDADES.map(([v, t]) => `<button class="chip ${Math.abs(vel - v) < 0.001 ? "on" : ""}" data-vel="${v}">${t}</button>`).join("")}</div>
      <input type="range" min="0.25" max="3" step="0.05" value="${vel}" data-vel-sl style="width:100%;margin-top:.6rem">
      <p class="small muted" style="margin:.3rem 0 0">Menos de 1× = cámara lenta · más de 1× = más rápido. La voz mantiene su tono.</p></div>
    <div class="ed-sec"><h4>${ico("volume")} Volumen <span class="hint" style="text-transform:none">${Math.round(volClip() * 100)} %</span></h4>
      <div class="chips">${[[0, "Silencio"], [0.5, "50 %"], [0.75, "75 %"], [1, "100 %"], [1.5, "150 %"], [2, "200 %"]].map(([v, t]) => `<button class="chip ${Math.abs(volClip() - v) < 0.001 ? "on" : ""}" data-vol="${v}">${t}</button>`).join("")}</div>
      <input type="range" min="0" max="2" step="0.05" value="${volClip()}" data-vol-sl style="width:100%;margin-top:.6rem">
      <p class="small muted" style="margin:.3rem 0 0">Sube o baja el sonido del clip (voces incluidas). Más de 100 % se limita para que no se sature.</p></div>
    <div class="ed-sec"><h4>${ico("sliders")} Color del video</h4><div class="chips">${FILTROS.map(([v, t]) => `<button class="chip ${(E.ed.filtro || "normal") === v ? "on" : ""}" data-filtro-ed="${v}">${t}</button>`).join("")}</div></div>
    <div class="ed-sec"><h4>${ico("shield")} Clip único <span class="pro">ANTI-COPIA</span></h4>
      <p class="small muted" style="margin:0 0 .7rem">Cambia velocidad, voz, encuadre y color para que las plataformas no lo detecten como copia. Cada clip lleva su propia variación.</p>
      <div class="chips">${OPC.unico.map(([v, t]) => `<button class="chip ${u.nivel === v ? "on" : ""}" data-unico-nivel="${v}">${t}</button>`).join("")}</div>
      ${un.activo ? `<div class="unico-datos">${[["Velocidad", `×${(un.velocidad || 1).toFixed(3)}`], ["Voz", `${un.tono > 0 ? "+" : ""}${un.tono || 0} semitonos`], ["Espejo", un.espejo ? "Sí" : "No"], ["Zoom", `${Math.round(((un.zoom || 1) - 1) * 100)} %`],
          ["Giro", `${un.rotacion || 0}°`], ["Color", `${un.matiz ? `matiz ${un.matiz}° · ` : ""}sat ×${un.saturacion || 1}`], ["Grano", un.grano || "No"], ["Huella de audio", un.huella_audio ? "Sí" : "No"]].map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join("")}</div>
        <button class="btn sm" style="margin-top:.7rem" data-ed="otra-variacion">${ico("redo")} Otra variación</button>` : ""}
      <details class="ajuste-fino" ${Object.keys(man).length ? "open" : ""}><summary>Ajuste fino a mano</summary>
        ${sl("velocidad", "Velocidad", 0.8, 1.25, 0.005, 1, (v) => `×${Number(v).toFixed(3)}`)}
        ${sl("tono", "Tono de la voz", -4, 4, 0.1, 0, (v) => `${v > 0 ? "+" : ""}${Number(v).toFixed(1)} st`)}
        ${sl("zoom", "Zoom", 1, 1.3, 0.005, 1, (v) => `${Math.round((v - 1) * 100)} %`)}
        ${sl("rotacion", "Giro", -3, 3, 0.1, 0, (v) => `${Number(v).toFixed(1)}°`)}
        ${sl("saturacion", "Saturación", 0.7, 1.5, 0.01, 1, (v) => `×${Number(v).toFixed(2)}`)}
        <div class="row wrap" style="gap:1rem;margin-top:.6rem"><label class="switch"><input type="checkbox" data-unico-bool="espejo" ${val("espejo", false) ? "checked" : ""}>Espejo</label>
          <label class="switch"><input type="checkbox" data-unico-bool="huella_audio" ${val("huella_audio", false) ? "checked" : ""}>Huella de audio</label></div>
        ${Object.keys(man).length ? `<button class="btn sm" style="margin-top:.7rem" data-ed="unico-reset">Quitar ajustes a mano</button>` : ""}</details></div>
    <div class="ed-sec"><h4>${ico("wand")} Edición pro</h4>
      <label class="switch"><input type="checkbox" data-extra="gancho" ${ex.gancho ? "checked" : ""}>Título gancho (primeros 3 s)</label>
      ${ex.gancho ? `<input class="input" style="margin-top:.5rem;font-size:.85rem" data-extra-txt="gancho_texto" value="${esc(ex.gancho_texto || E.c.gancho || E.titulo)}" placeholder="Texto del gancho">` : ""}
      <label class="switch" style="margin-top:.8rem"><input type="checkbox" data-extra="barra" ${ex.barra ? "checked" : ""}>Barra de progreso</label>
      ${ex.barra ? `<div class="row" style="margin-top:.5rem;gap:.5rem"><div class="seg">${[["abajo", "Abajo"], ["arriba", "Arriba"]].map(([v, t]) => `<button class="${(ex.barra_pos || "abajo") === v ? "on" : ""}" data-barra-pos="${v}">${t}</button>`).join("")}</div>
        <input type="color" class="input" style="height:2.2rem;width:3.4rem;padding:.2rem" data-extra-txt="barra_color" value="${esc(ex.barra_color || S.ajustes.barra_color || "#FFD52E")}"></div>` : ""}
      <label class="switch" style="margin-top:.8rem"><input type="checkbox" data-extra="enfasis" ${ex.enfasis ? "checked" : ""}>Zoom en los picos de volumen</label>
      <button class="btn" style="width:100%;margin-top:1rem" data-ed="quitar-silencios">${ico("cut")} Cortar silencios ahora</button>
      <p class="small muted" style="margin:.5rem 0 0">Quita las pausas largas y deja el clip directo al grano. Se puede deshacer (Ctrl+Z).</p></div>${htmlProExtra()}`;
  } else {
    const c = E.c;
    html = `<div class="ed-sec"><h4>Clip</h4><dl class="kv"><dt>Duración final</dt><dd>${fmtT(durClip())}</dd><dt>Planos</dt><dd>${E.ed.planos.length}</dd>
      <dt>Salida</dt><dd>${E.ed.formato} · ${resNom()}</dd><dt>Estado</dt><dd>${esc(c.estado)}</dd><dt>Puntaje</dt><dd>${Math.round(c.puntaje)}</dd></dl>
      ${c.motivo ? `<p class="small muted" style="margin-top:.8rem">${esc(c.motivo)}</p>` : ""}</div>
    <div class="ed-sec"><h4>Rostros detectados</h4>${(c.rostros || []).length ? `<div class="small muted">${c.rostros.length} persona(s): ${c.rostros.map((r) => `${Math.round(r.cx * 100)}%`).join(", ")} del ancho</div>` : `<div class="small muted">Ninguno (encuadre centrado).</div>`}</div>
    <div class="ed-sec"><button class="btn" style="width:100%" data-ed="exportar">${ico("4k")} Guardar y renderizar</button>
      <button class="btn peligro" style="width:100%;margin-top:.6rem" data-ed="borrar-clip">${ico("trash")} Borrar clip</button></div>`;
  }
  el.innerHTML = tabs + html;
}

async function cambiarDivision(div, todos) {
  if (div === "camara" || div === "director") {
    toast("Analizando quién habla en el clip…");
    try {
      await guardarEdicion(false);
      const r = await api(`/api/proyectos/${E.pid}/clips/${E.cid}/camara`, { method: "POST", body: { modo: div } });
      cambio(() => { E.ed.planos = r.planos; }); E.plano = 0; E.parte = 0; calcularRango(); pintarLinea(); pintarPanel(); toast(r.resumen);
    } catch (e) { toast(e.message, "err"); }
    return;
  }
  const idxs = todos ? E.ed.planos.map((_, i) => i) : [E.plano];
  const r = await api("/api/division", { method: "POST", body: { proyecto: E.pid, clip: E.cid, division: div, formato: E.ed.formato } });
  cambio(() => { idxs.forEach((i) => { E.ed.planos[i].division = div; E.ed.planos[i].partes = deep(r.partes); delete E.ed.planos[i].camara; }); });
  E.parte = 0; pintarPanel();
}
async function cambiarFormato(f) {
  toast("Reencuadrando para " + f + "…");
  let r;
  try { r = await api(`/api/proyectos/${E.pid}/clips/${E.cid}/reencuadrar`, { method: "POST", body: { formato: f, planos: E.ed.planos } }); }
  catch (e) { toast(e.message, "err"); $("#ed-formato").value = E.ed.formato; return; }
  cambio(() => { E.ed.formato = f; E.ed.planos = r.planos; });
  E.plano = clamp(E.plano, 0, E.ed.planos.length - 1); calcularRango(); pintarLinea();
  [E.W, E.H] = tamSalida(f);
  $("#ed-formato").value = f;
  ajustarLienzo(); pintarPanel();
}

async function clickEditor(ev) {
  const t = ev.target;
  if (t.closest("[data-ed2], [data-broll-modo], [data-broll-ir], [data-broll-del], [data-emoji-del]")) { clickPro(ev); return; }
  const tab = t.closest("[data-tab]"); if (tab) { E.tab = tab.dataset.tab; pintarPanel(); return; }
  const un = t.closest("[data-unico-nivel]"); if (un) { cambio(() => { E.ed.unico.nivel = un.dataset.unicoNivel; }, { redibujar: false }); actualizarUnico(); pintarPanel(); return; }
  const vo = t.closest("[data-vol]"); if (vo) { cambio(() => { E.ed.volumen = Number(vo.dataset.vol); }); volumenVista(); pintarPanel(); return; }
  const vb = t.closest("[data-vel]"); if (vb) { cambio(() => { E.ed.velocidad = Number(vb.dataset.vel); }); actualizarUnico(); pintarPanel(); return; }
  const fb = t.closest("[data-filtro-ed]"); if (fb) { cambio(() => { E.ed.filtro = fb.dataset.filtroEd; }); pintarPanel(); return; }
  const sg = t.closest("[data-ia-sug]"); if (sg) { enviarIA(sg.dataset.iaSug); return; }
  const spb = t.closest("[data-subpos]"); if (spb) { cambio(() => { const p = POS_SUBS[spb.dataset.subpos]; E.ed.sub_pos = p ? { ...p } : null; }); pintarPanel(); return; }
  const bp = t.closest("[data-barra-pos]"); if (bp) { cambio(() => { E.ed.extras.barra_pos = bp.dataset.barraPos; }); pintarPanel(); return; }
  const dv = t.closest("[data-division]"); if (dv) { cambiarDivision(dv.dataset.division, $("[data-todos-planos]")?.checked); return; }
  const fo = t.closest("[data-fondo]"); if (fo) { cambio(() => { E.ed.fondo = fo.dataset.fondo; E.ed.planos.forEach((p) => { delete p.fondo; }); }); pintarPanel(); return; }
  const es = t.closest("[data-estilo-ed]"); if (es) { cambio(() => { E.ed.estilo = es.dataset.estiloEd; }); pintarPanel(); return; }
  const pa = t.closest("[data-parte]"); if (pa && !t.closest("input,button")) { E.parte = Number(pa.dataset.parte); pintarPanel(); pintarZonas(); return; }
  const ce = t.closest("[data-centrar]"); if (ce) { const p = E.ed.planos[E.plano].partes[Number(ce.dataset.centrar)]; cambio(() => { delete p.ruta; p.crop.x = (1 - p.crop.w) / 2; p.crop.y = (1 - p.crop.h) / 2; }); return; }
  const ir = t.closest("[data-ir]"); if (ir) { irA(Number(ir.dataset.ir) + 0.01); return; }
  const b = t.closest("[data-ed]"); if (!b) return;
  const v = E.v;
  switch (b.dataset.ed) {
    case "cerrar": cerrarEditor(); break;
    case "play": if (v.paused) { if (planoEn(v.currentTime) < 0) v.currentTime = E.ed.planos[0].inicio; v.play(); } else v.pause(); break;
    case "inicio": v.pause(); irA(E.ed.planos[0].inicio); break;
    case "mute": v.muted = !v.muted; b.innerHTML = ico(v.muted ? "mute" : "volume"); break;
    case "deshacer": deshacer(); break;
    case "rehacer": rehacer(); break;
    case "dividir": dividir(); break;
    case "borrar-plano": borrarPlano(); break;
    case "zoom-mas": E.zoom = Math.min(E.zoom * 1.5, 12); pintarLinea(); break;
    case "zoom-menos": E.zoom = Math.max(E.zoom / 1.5, 1); pintarLinea(); break;
    case "ir-estilos": cerrarEditor(false); break;
    case "exportar": await guardarEdicion(true); toast(`Renderizando en ${resNom()}… lo verás en el proyecto`); { const pid = E.pid; cerrarEditor(false); location.hash = `#/proyecto/${pid}`; } break;
    case "borrar-clip": if (await confirmar("Borrar clip", "¿Seguro?")) { soltarVideos(); await api(`/api/proyectos/${E.pid}/clips/${E.cid}`, { method: "DELETE" }); const pid = E.pid; E.sucio = false; cerrarEditor(false); location.hash = `#/proyecto/${pid}`; } break;
    case "transcribir": {
      b.innerHTML = `<span class="spinner"></span>`;
      try { await guardarEdicion(false); const c = await api(`/api/proyectos/${E.pid}/clips/${E.cid}/transcribir`, { method: "POST" }); cambio(() => { E.palabras = c.palabras || []; }); toast(`${E.palabras.length} palabras transcritas`); }
      catch (e) { toast(e.message, "err"); if (!S.sistema.whisper) instalarSubs(null); }
      pintarPanel(); break;
    }
    case "ia-enviar": enviarIA($("#ia-txt")?.value); break;
    case "ia-mic": escucharVoz(); break;
    case "otra-variacion": cambio(() => { E.ed.unico.semilla = Math.random().toString(36).slice(2, 12); }, { redibujar: false }); actualizarUnico(); toast("Nueva variación"); break;
    case "unico-reset": cambio(() => { E.ed.unico.manual = {}; }, { redibujar: false }); actualizarUnico(); pintarPanel(); break;
    case "quitar-silencios": {
      b.disabled = true; b.innerHTML = `<span class="spinner"></span> Buscando pausas…`;
      try {
        await guardarEdicion(false);
        const r = await api(`/api/proyectos/${E.pid}/clips/${E.cid}/quitar-silencios`, { method: "POST" });
        if (r.ahorro < 0.3) toast("No hay pausas largas que cortar en este clip");
        else { cambio(() => { E.ed.planos = r.planos; }); E.plano = 0; calcularRango(); pintarLinea(); toast(`${r.cortes} cortes · ${r.ahorro.toFixed(1)} s menos`); }
      } catch (e) { toast(e.message, "err"); }
      pintarPanel(); break;
    }
    case "agregar-sub": {
      const txt = $("#nuevo-sub").value.trim(); if (!txt) return;
      const ws = txt.split(/\s+/); const t0 = v.currentTime; const d = Math.max(0.3, Math.min(0.45, 2.4 / ws.length));
      cambio(() => { E.palabras = E.palabras.concat(ws.map((w, i) => ({ t: w, ini: +(t0 + i * d).toFixed(3), fin: +(t0 + (i + 1) * d - 0.03).toFixed(3) }))).sort((a, b) => a.ini - b.ini); });
      pintarPanel(); break;
    }
  }
}
function inputEditor(ev) {
  const t = ev.target;
  if (t.matches("[data-ed2-emojis], [data-ed2-audio], [data-ed2-logo], [data-ed2-marca]")) { inputPro(ev); return; }
  if (t.matches("[data-zoom-parte]")) {
    const i = Number(t.dataset.zoomParte); const pa = E.ed.planos[E.plano].partes[i]; if (pa.ruta) { pa.crop = cropEnRuta(pa, E.v.currentTime); delete pa.ruta; } const c = pa.crop;
    const z = Number(t.value); const asp = c.w / c.h; let w, h;
    if (asp >= 1) { w = 1 / z; h = w / asp; } else { h = 1 / z; w = h * asp; }
    if (w > 1 || h > 1) { const k = Math.min(1 / w, 1 / h); w *= k; h *= k; }
    const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
    pa.crop = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
    E.sucio = true; marcarGuardado(false); programarGuardado(); dibujar();
  }
  if (t.matches("[data-subs]")) cambio(() => { E.ed.subtitulos = t.checked; });
  if (t.id === "ed-formato") { cambiarFormato(t.value); return; }
  if (t.id === "ia-txt") { E.chatBorrador = t.value; return; }
  if (t.matches("[data-vol-sl]")) {
    if (!E._volSnap) { E.hist.push(snap()); E.fut = []; E._volSnap = true; setTimeout(() => { if (E) E._volSnap = false; }, 900); }
    E.ed.volumen = Number(t.value); volumenVista();
    const h = t.closest(".ed-sec").querySelector(".hint"); if (h) h.textContent = `${Math.round(Number(t.value) * 100)} %`;
    $$("[data-vol]").forEach((b) => b.classList.toggle("on", Math.abs(Number(b.dataset.vol) - Number(t.value)) < 0.001));
    E.sucio = true; marcarGuardado(false); programarGuardado(); return;
  }
  if (t.matches("[data-vel-sl]")) {
    if (!E._velSnap) { E.hist.push(snap()); E.fut = []; E._velSnap = true; setTimeout(() => { if (E) E._velSnap = false; }, 900); }
    E.ed.velocidad = Number(t.value); E.v.playbackRate = clamp(velE(), 0.25, 4);
    const h = t.closest(".ed-sec").querySelector(".hint"); if (h) h.textContent = `×${Number(t.value).toFixed(2)}`;
    $$("[data-vel]").forEach((b) => b.classList.toggle("on", Math.abs(Number(b.dataset.vel) - Number(t.value)) < 0.001));
    E.sucio = true; marcarGuardado(false); programarGuardado(); return;
  }
  if (t.matches("[data-ia-manos]")) { E.manosLibres = t.checked; if (t.checked) escucharVoz(true); else if (reconocedor) { try { reconocedor.stop(); } catch { /* */ } } return; }
  if (t.matches("[data-subpos-eje]")) {
    if (!E._posSnap) { E.hist.push(snap()); E.fut = []; E._posSnap = true; setTimeout(() => { if (E) E._posSnap = false; }, 800); }
    const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {}; const sp = E.ed.sub_pos || { x: est.posicion_x ?? 0.5, y: est.posicion ?? 0.72 };
    const v = Number(t.value); ponerPosSubs(t.dataset.subposEje === "x" ? v : sp.x, t.dataset.subposEje === "y" ? v : sp.y);
    const h = t.parentElement.querySelector(".hint"); if (h) h.textContent = t.dataset.subposEje === "y" ? `${Math.round(v * 100)}%` : (E.ed.sub_pos.x === 0.5 ? "centro" : `${Math.round(v * 100)}%`);
  }
  if (t.matches("[data-cens]")) {
    const k = t.dataset.cens; cambio(() => { E.ed.censura[k] = t.type === "checkbox" ? t.checked : t.value; });
    actualizarCensura(); if (t.type === "checkbox") pintarPanel();
  }
  if (t.matches("[data-unico-man]")) {
    const k = t.dataset.unicoMan; const v = Number(t.value);
    if (!E._manSnap) { E.hist.push(snap()); E.fut = []; E._manSnap = true; }
    E.ed.unico.manual = { ...(E.ed.unico.manual || {}), [k]: v };
    const h = t.parentElement.querySelector(".hint"); if (h) h.textContent = k === "velocidad" ? `×${v.toFixed(3)}` : k === "tono" ? `${v > 0 ? "+" : ""}${v.toFixed(1)} st` : k === "zoom" ? `${Math.round((v - 1) * 100)} %` : k === "rotacion" ? `${v.toFixed(1)}°` : `×${v.toFixed(2)}`;
    E.sucio = true; marcarGuardado(false); programarGuardado();
    clearTimeout(E._tUn); E._tUn = setTimeout(() => { E._manSnap = false; actualizarUnico(); }, 220);
  }
  if (t.matches("[data-unico-bool]")) { const k = t.dataset.unicoBool; cambio(() => { E.ed.unico.manual = { ...(E.ed.unico.manual || {}), [k]: t.checked }; }, { redibujar: false }); actualizarUnico(); }
  if (t.matches("[data-extra]")) { cambio(() => { E.ed.extras[t.dataset.extra] = t.checked; }); pintarPanel(); }
  if (t.matches("[data-extra-txt]")) { const k = t.dataset.extraTxt; E.ed.extras[k] = t.value; E.sucio = true; marcarGuardado(false); programarGuardado(); dibujar(); }
}
document.addEventListener("change", (ev) => {
  if (!E) return;
  const t = ev.target;
  if (t.matches("[data-bloque]")) {
    const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0];
    const bloques = agrupar(E.palabras, est.palabras || 3); const b = bloques[Number(t.dataset.bloque)]; if (!b) return;
    const ini = b[0].ini, fin = b[b.length - 1].fin; const nuevas = t.value.trim().split(/\s+/).filter(Boolean);
    const d = (fin - ini) / Math.max(nuevas.length, 1);
    cambio(() => {
      const fuera = E.palabras.filter((w) => !b.includes(w));
      E.palabras = fuera.concat(nuevas.map((w, i) => ({ t: w, ini: +(ini + i * d).toFixed(3), fin: +(ini + (i + 1) * d - 0.02).toFixed(3) }))).sort((a, c) => a.ini - c.ini);
    });
    pintarPanel();
  }
});

function dividir() {
  const t = E.v.currentTime; const i = planoEn(t);
  if (i < 0) return toast("Pon el cabezal dentro de un plano", "err");
  const p = E.ed.planos[i];
  if (t - p.inicio < 0.3 || p.fin - t < 0.3) return toast("Muy cerca del borde del plano", "err");
  cambio(() => { const nuevo = deep(p); nuevo.inicio = +t.toFixed(3); p.fin = +t.toFixed(3); E.ed.planos.splice(i + 1, 0, nuevo); });
  E.plano = i + 1; pintarPanel(); pintarPlanosTL(); toast("Plano dividido: ahora puedes cambiar su encuadre o borrarlo");
}
function borrarPlano() {
  if (E.ed.planos.length <= 1) return toast("El clip necesita al menos un plano", "err");
  cambio(() => { E.ed.planos.splice(E.plano, 1); });
  E.plano = Math.max(0, E.plano - 1); irA(E.ed.planos[E.plano].inicio); pintarPanel(); pintarPlanosTL();
}

function teclasEditor(ev) {
  if (E && ev.target.id === "ia-txt" && ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); enviarIA(ev.target.value); return; }
  if (!E || ev.target.matches("input,textarea,select")) return;
  const v = E.v; const k = ev.key.toLowerCase();
  if (k === " ") { ev.preventDefault(); $("[data-ed=play]").click(); }
  else if (k === "arrowleft" || k === "arrowright") { ev.preventDefault(); v.pause(); irA(v.currentTime + (k === "arrowleft" ? -1 : 1) * (ev.shiftKey ? 1 : 1 / (E.info.fps || 30))); }
  else if ((ev.ctrlKey || ev.metaKey) && k === "z") { ev.preventDefault(); ev.shiftKey ? rehacer() : deshacer(); }
  else if ((ev.ctrlKey || ev.metaKey) && k === "y") { ev.preventDefault(); rehacer(); }
  else if (k === "s" && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); dividir(); }
  else if (k === "delete" || k === "backspace") { ev.preventDefault(); borrarPlano(); }
  else if (k === "escape") cerrarEditor();
}

// ------------------------------------------------------------ línea de tiempo
function calcularRango() {
  const a = Math.min(...E.ed.planos.map((p) => p.inicio)), b = Math.max(...E.ed.planos.map((p) => p.fin));
  const pad = Math.max(6, (b - a) * 0.35);
  E.ra = Math.max(0, a - pad); E.rb = Math.min(E.dur || b + pad, b + pad);
  if (E.rb - E.ra < 2) E.rb = E.ra + 2;
  E.tira = null;
  api(`/api/proyectos/${E.pid}/clips/${E.cid}/linea?inicio=${E.ra.toFixed(2)}&fin=${E.rb.toFixed(2)}`).then((r) => { if (!E) return; E.tira = r; pintarLinea(); }).catch(() => {});
}
const px = (t) => (t - E.ra) / (E.rb - E.ra) * E.tlW;
const tDePx = (x) => E.ra + x / E.tlW * (E.rb - E.ra);
function pintarLinea() {
  const tl = $("#tl"); if (!tl || !E) return;
  E.tlW = tl.clientWidth * E.zoom;
  $("#tl-in").style.width = `${E.tlW}px`;
  // regla
  const len = E.rb - E.ra; const objetivo = E.tlW / 90; const pasos = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const paso = pasos.find((p) => len / p <= objetivo) || 600;
  let r = ""; for (let t = Math.ceil(E.ra / paso) * paso; t <= E.rb; t += paso) r += `<span style="left:${px(t)}px">${fmtDur(t)}</span>`;
  $("#regla").innerHTML = r;
  const pista = $("#pista");
  if (E.tira?.tira) { pista.style.backgroundImage = `url('${E.tira.tira}')`; pista.style.backgroundSize = "100% 100%"; pista.style.backgroundRepeat = "no-repeat"; }
  pintarPlanosTL();
  // onda
  const cv = $("#onda"); const dpr = window.devicePixelRatio || 1;
  cv.width = E.tlW * dpr; cv.height = cv.clientHeight * dpr;
  const c = cv.getContext("2d"); c.clearRect(0, 0, cv.width, cv.height);
  const onda = E.tira?.onda || [];
  if (onda.length) {
    const bw = cv.width / onda.length; const mid = cv.height / 2;
    const g = c.createLinearGradient(0, 0, 0, cv.height); g.addColorStop(0, "#5ff0d4"); g.addColorStop(1, "#2bb5a0");
    c.fillStyle = g;
    onda.forEach((v_, i) => { const t = E.ra + (i / onda.length) * len; const h = Math.max(1, v_ * cv.height * 0.9); c.globalAlpha = planoEn(t) >= 0 ? 1 : 0.28; c.fillRect(i * bw, mid - h / 2, Math.max(1, bw - dpr * .6), h); });
  }
  // clic para buscar
  const inn = $("#tl-in");
  inn.onpointerdown = (ev) => {
    if (ev.target.closest(".asa") || ev.target.closest(".plano-seg")) return;
    const rect = inn.getBoundingClientRect();
    const mover = (m) => { E.v.pause(); irA(clamp(tDePx(m.clientX - rect.left), E.ra, E.rb)); };
    mover(ev); inn.setPointerCapture(ev.pointerId);
    inn.onpointermove = mover; inn.onpointerup = () => { inn.onpointermove = null; };
  };
}
function pintarPlanosTL() {
  const cont = $("#planos-tl"); if (!cont || !E.tlW) return;
  pintarPistasPro();
  const pistaTop = $("#pista").offsetTop;
  cont.innerHTML = E.ed.planos.map((p, i) => `<div class="plano-seg ${i === E.plano ? "" : "otro"}" data-plano="${i}" style="left:${px(p.inicio)}px;width:${px(p.fin) - px(p.inicio)}px;top:${pistaTop}px">
    <span class="n">${i + 1}</span><span class="asa i" data-asa="i"></span><span class="asa d" data-asa="d"></span></div>`).join("");
  $$(".plano-seg", cont).forEach((el) => {
    el.onpointerdown = (ev) => {
      const i = Number(el.dataset.plano); const asa = ev.target.dataset.asa;
      const rect = $("#tl-in").getBoundingClientRect();
      if (!asa) { E.plano = i; pintarPanel(); pintarZonas(); pintarPlanosTL(); E.v.pause(); irA(clamp(tDePx(ev.clientX - rect.left), E.ed.planos[i].inicio, E.ed.planos[i].fin - 0.01)); return; }
      ev.stopPropagation(); E.hist.push(snap()); E.fut = [];
      const p = E.ed.planos[i]; const prev = E.ed.planos[i - 1], next = E.ed.planos[i + 1];
      el.setPointerCapture(ev.pointerId);
      el.onpointermove = (m) => {
        const t = +tDePx(m.clientX - rect.left).toFixed(2);
        if (asa === "i") p.inicio = clamp(t, prev ? prev.fin : 0, p.fin - 0.5);
        else p.fin = clamp(t, p.inicio + 0.5, next ? next.inicio : E.dur || 1e9);
        el.style.left = `${px(p.inicio)}px`; el.style.width = `${px(p.fin) - px(p.inicio)}px`;
        E.v.currentTime = asa === "i" ? p.inicio : p.fin - 0.04;
      };
      el.onpointerup = () => { el.onpointermove = null; E.sucio = true; marcarGuardado(false); programarGuardado(); pintarPanel(); pintarLinea();
        if (p.inicio - E.ra < 2 || E.rb - p.fin < 2) calcularRango(); };
    };
  });
}
function moverCabezal() {
  const cab = $("#cabezal"); if (!cab || !E.tlW) return;
  const x = px(E.v.currentTime); cab.style.left = `${x}px`;
  if (!E.v.paused) { const tl = $("#tl"); if (x < tl.scrollLeft || x > tl.scrollLeft + tl.clientWidth - 30) tl.scrollLeft = x - 40; }
}

// ====================================================================== arranque
(async function () {
  try { await cargarBase(); } catch (e) { toast("No se pudo conectar con Clipora", "err"); }
  await navegar();
  programarSondeo();
})();

// cookies.txt de YouTube (Ajustes › Descargas)
document.addEventListener("change", async (ev) => {
  if (ev.target.id !== "aj-cookies-file" || !ev.target.files[0]) return;
  const fd = new FormData(); fd.append("archivo", ev.target.files[0]);
  try { await api("/api/ajustes/cookies", { method: "POST", body: fd }); toast("Cookies de YouTube guardadas"); }
  catch (e) { toast(e.message, "err"); }
  if (typeof pgAjustes === "function" && S.ruta === "ajustes") pgAjustes();
});
document.addEventListener("click", async (ev) => {
  if (!ev.target.closest('[data-accion="borrar-cookies"]')) return;
  try { await api("/api/ajustes/cookies", { method: "DELETE" }); toast("Cookies quitadas"); } catch (e) { toast(e.message, "err"); }
  if (typeof pgAjustes === "function" && S.ruta === "ajustes") pgAjustes();
});
