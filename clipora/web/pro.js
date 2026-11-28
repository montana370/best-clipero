/* Clipora Studio — funciones Pro: viralidad (Hook/Flow/Value/Trend), resultados, exportar XML/SRT, edición por
   texto, B-roll automático, emojis, kits de marca, línea de tiempo multipista, programador social y espacios de
   trabajo con créditos. Se carga después de app.js y usa sus utilidades ($, api, esc, ico, S, E…). */
"use strict";

S.marcas = []; S.espacios = { espacios: [], actual: "personal", creditos: { limite: 0, usado: 0 } };
S.ordenClips = cargarLocal("clipora.vistaRes", { orden: "viral" }).orden;
S.vistaClips = cargarLocal("clipora.vistaRes2", { vista: "lista" }).vista;
const REDES = { tiktok: "TikTok", youtube: "YouTube Shorts", instagram: "Instagram Reels", linkedin: "LinkedIn", facebook: "Facebook",
  x: "X (Twitter)", pinterest: "Pinterest", threads: "Threads", bluesky: "Bluesky" };
const DESGLOSE = [["hook", "Hook", "Qué tan fuerte engancha en los primeros 3 s"], ["flow", "Flow", "Ritmo y fluidez, sin pausas"],
  ["value", "Value", "Lo que aporta: risa, información, emoción"], ["trend", "Trend", "Picos de reacción que se comparten"]];

async function cargarPro() {
  try { const [m, e] = await Promise.all([api("/api/marcas"), api("/api/espacios")]); S.marcas = m; S.espacios = e; pintarEspacio(); }
  catch { /* servidor ocupado */ }
}

// ====================================================================== espacios y créditos (barra superior)
function pintarEspacio() {
  const el = $("#espacio-sel"); if (!el) return;
  const { espacios, actual, creditos: c } = S.espacios;
  const bajo = c.limite && c.restante !== null && c.restante < c.limite * 0.15;
  el.innerHTML = `<select id="sel-espacio" class="select input" title="Espacio de trabajo">${espacios.map((e) => `<option value="${esc(e.id)}" ${e.id === actual ? "selected" : ""}>${esc(e.nombre)}</option>`).join("")}<option value="__nuevo">+ Nuevo espacio…</option></select>
    <a class="creditos ${bajo ? "bajo" : ""}" href="#/ajustes" data-ir-ajuste="espacios" title="Minutos de video procesados este mes en este espacio">${ico("clock")}<span>${c.limite ? `<b>${Math.round(c.restante)}</b> min restantes` : `<b>${Math.round(c.usado)}</b> min este mes`}</span></a>`;
}
document.addEventListener("change", async (ev) => {
  if (ev.target.id !== "sel-espacio") return;
  let id = ev.target.value;
  if (id === "__nuevo") {
    const nombre = await pedirTexto("Nuevo espacio de trabajo", "", "Crear");
    if (!nombre) { pintarEspacio(); return; }
    id = (await api("/api/espacios", { method: "POST", body: { nombre, creditos: 0 } })).id;
  }
  S.espacios = await api("/api/espacios/actual", { method: "PUT", body: { id } });
  pintarEspacio(); toast(`Espacio: ${S.espacios.espacios.find((e) => e.id === id)?.nombre}`);
  if (S.ruta === "proyecto") location.hash = "#/"; else navegar();
});

// ====================================================================== dashboard
function campoPrompt(clave) {
  return `<div class="prompt-ia">${ico("search")}<input class="input" data-prompt="${clave}" value="${esc(S[clave].prompt || "")}" placeholder="Prompt de búsqueda (opcional): «Encuentra los mejores consejos de marketing»" autocomplete="off"></div>`;
}
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.matches("[data-prompt]")) { const o = S[t.dataset.prompt]; o.prompt = t.value; guardarLocal(`clipora.${t.dataset.prompt}`, o); }
});
// arrastrar un video a la página de inicio
document.addEventListener("dragover", (ev) => {
  if (S.ruta !== "" || !ev.dataTransfer?.types?.includes("Files")) return;
  ev.preventDefault(); document.body.classList.add("soltando");
});
document.addEventListener("dragleave", (ev) => { if (!ev.relatedTarget) document.body.classList.remove("soltando"); });
document.addEventListener("drop", (ev) => {
  document.body.classList.remove("soltando");
  if (S.ruta !== "" || !ev.dataTransfer?.files?.length) return;
  ev.preventDefault();
  const f = [...ev.dataTransfer.files].find((x) => /^video\//.test(x.type) || /\.(mp4|mov|mkv|webm|m4v)$/i.test(x.name));
  if (!f) return toast("Suelta un archivo de video (MP4, MOV, MKV, WEBM)", "err");
  S.archivo = f; const u = $("#url-video"); if (u) u.value = "";
  pintarArchivo();
  $("[data-accion=generar-video]")?.scrollIntoView({ behavior: "smooth", block: "center" });
  toast("Video listo: toca «Generar clips»");
});

const ETAPAS = [["descarga", "Descargando"], ["transcripcion", "Transcribiendo"], ["viralidad", "Analizando viralidad"], ["reencuadre", "Reencuadrando"], ["subtitulos", "Generando subtítulos"]];
function etapasProyecto(p) {
  if (p.tipo === "live" && p.grabando) return "";
  const clips = p.clips || [];
  let idx = ETAPAS.findIndex((e) => e[0] === p.etapa);
  if (idx < 0) { if (!enProceso(p)) return ""; idx = 0; }
  const pendientes = clips.some(clipEnProceso);
  if (p.estado === "listo" && !pendientes) idx = ETAPAS.length;
  const listos = clips.filter((c) => c.estado === "listo").length;
  return `<div class="etapas">${ETAPAS.map(([k, t], i) => {
    const st = i < idx || (k === "descarga" && !p.url && idx > 0) ? "hecho" : i === idx ? (p.estado === "error" ? "error" : "activo") : "";
    const extra = k === "subtitulos" && i === idx && clips.length ? ` · ${listos}/${clips.length}` : "";
    return `<div class="etapa ${st}"><span class="punto">${st === "hecho" ? ico("check") : st === "activo" ? `<span class="spinner"></span>` : i + 1}</span><small>${t}${extra}</small></div>`;
  }).join("")}</div>`;
}

// ====================================================================== viralidad y resultados
function barrasDesglose(d, compacto = false) {
  if (!d) return "";
  return `<div class="desglose ${compacto ? "compacto" : ""}">${DESGLOSE.map(([k, t, ayuda]) => {
    const v = Math.round(d[k] ?? 0);
    return `<div class="dg" title="${ayuda}"><span>${t}</span><div class="dg-barra"><i style="width:${v}%;background:${v >= 75 ? "var(--verde)" : v >= 50 ? "var(--amarillo)" : "var(--rojo)"}"></i></div><b>${v}</b></div>`;
  }).join("")}</div>`;
}
function barrasMini(c) {
  const d = c.desglose; if (!d) return "";
  return `<div class="dg-mini" title="Hook ${d.hook} · Flow ${d.flow} · Value ${d.value} · Trend ${d.trend}">${DESGLOSE.map(([k]) => `<i style="--v:${d[k]}%"></i>`).join("")}</div>`;
}
function textoClip(c) {
  const ws = c.palabras || []; if (!ws.length) return "";
  const pls = c.edicion?.planos || [{ inicio: c.inicio, fin: c.fin }];
  return ws.filter((w) => pls.some((p) => w.ini >= p.inicio - 0.05 && w.ini < p.fin)).map((w) => w.t).join(" ");
}
function controlesResultados() {
  return `<div class="seg" title="Orden">${[["viral", "Más virales"], ["tiempo", "En orden"]].map(([v, t]) => `<button class="${S.ordenClips === v ? "on" : ""}" data-orden-clips="${v}">${t}</button>`).join("")}</div>
    <div class="seg" title="Vista">${[["lista", "Detalle"], ["cuadricula", "Cuadrícula"]].map(([v, t]) => `<button class="${S.vistaClips === v ? "on" : ""}" data-vista-clips="${v}">${t}</button>`).join("")}</div>`;
}
function tarjetaResultado(c, pid) {
  const listo = c.estado === "listo";
  const v = Math.round(c.renderizado || 0);
  const vid = listo ? `<video src="/api/proyectos/${pid}/archivo/${c.archivo}?v=${v}" poster="/api/proyectos/${pid}/archivo/${c.miniatura}?v=${v}" preload="none" controls playsinline></video>`
    : c.estado === "error" ? `<div class="res-estado">${ico("x")}<br>Error al renderizar<br><button class="btn sm" data-accion="rerender" data-p="${pid}" data-c="${c.id}">Reintentar</button></div>`
      : `<div class="res-estado"><div class="ring" style="--p:${c.progreso || 0}"></div>${c.estado === "en cola" ? "En cola" : `Renderizando ${c.progreso || 0}%`}</div>`;
  const texto = textoClip(c);
  const sc = Math.round(c.puntaje || 0);
  return `<article class="res-card" data-rclip="${c.id}" data-sig="${c.estado}-${c.progreso}-${v}-${sc}-${c.titulo.length}-${(c.doblajes || []).map((d) => d.estado).join("")}">
    <div class="res-video">${vid}</div>
    <div class="res-info">
      <div class="res-cab"><div class="score-grande ${sc >= 75 ? "alto" : sc >= 60 ? "medio" : ""}"><b>${sc}</b><small>viral</small></div>
        <div style="min-width:0"><h3>${esc(c.titulo)}</h3><div class="small muted">${fmtDur(c.inicio)} → ${fmtDur(c.fin)} · ${fmtDur(c.duracion)}${c.camara ? ` · ${ico("face")} ${esc(c.camara)}` : ""}</div></div></div>
      ${barrasDesglose(c.desglose)}
      ${c.motivo ? `<p class="small muted" style="margin:.2rem 0 0">${esc(c.motivo)}</p>` : ""}
      <div class="res-trans">${texto ? esc(texto) : `<span class="muted">Sin transcripción${sinSubs(c) ? " · " + esc(MOTIVO_SUBS(c)) : ""}</span>`}</div>
      <div class="res-acc">
        <a class="btn sm primario" href="#/editor/${pid}/${c.id}">${ico("edit")} Editar clip</a>
        ${listo ? `<a class="btn sm" href="/api/proyectos/${pid}/clips/${c.id}/descargar">${ico("download")} Descargar HD</a>` : ""}
        <a class="btn sm" href="/api/proyectos/${pid}/clips/${c.id}/xml" title="Para Premiere Pro o DaVinci Resolve (con los cortes del clip)">${ico("film")} XML</a>
        <a class="btn sm" href="/api/proyectos/${pid}/clips/${c.id}/srt" title="Subtítulos .srt">${ico("text")} SRT</a>
        <button class="btn sm" data-programar="${pid}|${c.id}">${ico("clock")} Programar</button>
        <button class="btn sm" data-doblar="${pid}|${c.id}">🌍 Doblar / traducir</button>
      </div>${htmlDoblajes(c, pid)}</div></article>`;
}
function pintarClipsProyecto(p) {
  const cont = $("#p-clips"); if (!cont) return;
  const busq = p.busqueda || {};
  const ctr = $("#ctrl-res"); if (ctr) ctr.innerHTML = (["buscando"].includes(busq.estado) ? `<span class="small muted"><span class="spinner" style="width:.8rem;height:.8rem"></span> ${esc(busq.mensaje || "")}</span>` : "")
    + (p.tipo === "video" && !enProceso(p) && !p.fuente_borrada ? `<button class="btn sm primario" data-clipanything="${p.id}">${ico("search")} Buscar y recortar</button>` : "") + controlesResultados() + (p.clips.some((c) => c.estado === "listo") ? `<a class="btn sm" href="#/highlights" data-hl-pre="${p.id}">${ico("star")} Highlights</a>` : "");
  const clips = p.clips.slice().sort(S.ordenClips === "tiempo" ? (a, b) => a.inicio - b.inicio : (a, b) => (b.puntaje || 0) - (a.puntaje || 0));
  $("#p-nclips").textContent = `(${clips.length})`;
  if (!clips.length) { cont.className = "grid-clips"; cont.innerHTML = `<div class="vacio" style="grid-column:1/-1">${enProceso(p) ? "Los clips aparecerán aquí en cuanto estén listos." : "Este proyecto no tiene clips."}</div>`; return; }
  if (S.vistaClips !== "lista") {
    cont.className = "grid-clips";
    cont.innerHTML = clips.map((c) => tarjetaClip(c, { pid: p.id, sub: `${fmtDur(c.inicio)} → ${fmtDur(c.fin)}` })).join("");
    return;
  }
  // vista detallada: solo se repintan las tarjetas que cambiaron (no se corta el video que estás viendo)
  if (cont.className !== "lista-res") { cont.className = "lista-res"; cont.innerHTML = ""; }
  const viejos = new Map($$("[data-rclip]", cont).map((el) => [el.dataset.rclip, el]));
  clips.forEach((c) => {
    const html = tarjetaResultado(c, p.id);
    const sig = html.match(/data-sig="([^"]*)"/)[1];
    let el = viejos.get(c.id);
    if (!el || el.dataset.sig !== sig) {
      const tmp = document.createElement("div"); tmp.innerHTML = html; const nuevo = tmp.firstElementChild;
      if (el) el.replaceWith(nuevo); el = nuevo;
    }
    cont.appendChild(el); viejos.delete(c.id);
  });
  viejos.forEach((el) => el.remove());
}
document.addEventListener("click", (ev) => {
  const o = ev.target.closest("[data-orden-clips]");
  if (o) { S.ordenClips = o.dataset.ordenClips; guardarLocal("clipora.vistaRes", { orden: S.ordenClips }); if (S.proy) pintarClipsProyecto(S.proy); return; }
  const v = ev.target.closest("[data-vista-clips]");
  if (v) { S.vistaClips = v.dataset.vistaClips; guardarLocal("clipora.vistaRes2", { vista: S.vistaClips }); if (S.proy) { $("#p-clips").className = ""; pintarClipsProyecto(S.proy); } return; }
  const pr = ev.target.closest("[data-programar]");
  if (pr) { const [pid, cid] = pr.dataset.programar.split("|"); $("#modal-root").innerHTML = ""; abrirProgramar({ pid, cid }); }
});

// ====================================================================== programador social
S.cal = { vista: "mes", ref: new Date() };
function inicioSemana(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
function claveDia(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
const DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const MESES_L = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ICO_RED = { tiktok: "TT", youtube: "YT", instagram: "IG", linkedin: "in", facebook: "FB", x: "X", pinterest: "P", threads: "@", bluesky: "BS" };

async function pgCalendario() {
  const [pubs] = await Promise.all([api("/api/publicaciones"), cargarClips()]);
  S.pubs = pubs;
  const listos = S.clips.filter((c) => c.estado === "listo");
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">Programador social</h1>
    <p class="sub">Arrastra tus clips al calendario. Clipora te genera el título, el texto y los hashtags para TikTok, YouTube Shorts, Instagram Reels y LinkedIn, y te avisa a la hora de publicar.</p></div>
    <a class="btn" href="/api/publicaciones.ics" title="Para verlas en Google Calendar, Outlook o el iPhone">${ico("download")} Exportar al calendario (.ics)</a></div>
    <div class="cal-layout">
      <aside class="card cal-clips"><h3 class="card-title" style="font-size:1rem">${ico("film")} Clips listos <span class="count">(${listos.length})</span></h3>
        <p class="small muted" style="margin:-.4rem 0 .8rem">Arrástralos a un día</p>
        <div class="cal-lista">${listos.length ? listos.map((c) => `<div class="cal-clip" draggable="true" data-arr-clip="${c.proyecto}|${c.id}">
          <div class="thumb" style="background-image:url('/api/proyectos/${c.proyecto}/archivo/${c.miniatura}')"></div><div style="min-width:0"><b>${esc(c.titulo)}</b><small>${Math.round(c.puntaje)} viral · ${fmtDur(c.duracion)}</small></div></div>`).join("")
          : `<div class="vacio">Aún no hay clips terminados.</div>`}</div></aside>
      <section class="card cal-main"><div class="cal-cab">
        <div class="row" style="gap:.4rem"><button class="icon-btn" data-cal="prev">${ico("chev-l")}</button><button class="btn sm" data-cal="hoy">Hoy</button><button class="icon-btn" data-cal="next" style="transform:scaleX(-1)">${ico("chev-l")}</button></div>
        <h2 class="h2" id="cal-titulo"></h2>
        <div class="seg">${[["mes", "Mes"], ["semana", "Semana"]].map(([v, t]) => `<button class="${S.cal.vista === v ? "on" : ""}" data-cal-vista="${v}">${t}</button>`).join("")}</div></div>
        <div id="cal-grid"></div></section></div>`;
  pintarCalendario();
}
function pintarCalendario() {
  const g = $("#cal-grid"); if (!g) return;
  const ref = S.cal.ref; const hoy = claveDia(new Date());
  let dias = [];
  if (S.cal.vista === "mes") {
    const ini = inicioSemana(new Date(ref.getFullYear(), ref.getMonth(), 1));
    for (let i = 0; i < 42; i++) { const d = new Date(ini); d.setDate(ini.getDate() + i); dias.push(d); }
    $("#cal-titulo").textContent = `${MESES_L[ref.getMonth()]} ${ref.getFullYear()}`;
  } else {
    const ini = inicioSemana(ref);
    for (let i = 0; i < 7; i++) { const d = new Date(ini); d.setDate(ini.getDate() + i); dias.push(d); }
    const fin = dias[6];
    $("#cal-titulo").textContent = `${ini.getDate()} ${MESES[ini.getMonth()]} – ${fin.getDate()} ${MESES[fin.getMonth()]} ${fin.getFullYear()}`;
  }
  const porDia = {};
  (S.pubs || []).forEach((p) => { const k = claveDia(new Date(p.fecha * 1000)); (porDia[k] = porDia[k] || []).push(p); });
  Object.values(porDia).forEach((l) => l.sort((a, b) => a.fecha - b.fecha));
  g.className = `cal-grid ${S.cal.vista}`;
  g.innerHTML = DIAS.map((d) => `<div class="cal-dn">${d}</div>`).join("") + dias.map((d) => {
    const k = claveDia(d); const fuera = S.cal.vista === "mes" && d.getMonth() !== ref.getMonth();
    return `<div class="cal-dia ${fuera ? "fuera" : ""} ${k === hoy ? "hoy" : ""}" data-dia="${k}"><span class="n">${d.getDate()}</span>
      ${(porDia[k] || []).map((p) => { const t = new Date(p.fecha * 1000);
        return `<div class="cal-pub ${p.estado}" draggable="true" data-pub="${p.id}" title="${esc(p.titulo_clip)}"><span class="h">${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}</span>
          <span class="redes">${(p.redes || []).map((r) => `<i class="red-${r}">${ICO_RED[r]}</i>`).join("")}</span><span class="tt">${esc(p.titulo_clip || "")}</span></div>`; }).join("")}</div>`;
  }).join("");
}
document.addEventListener("click", (ev) => {
  const c = ev.target.closest("[data-cal]");
  if (c) { const r = S.cal.ref; const mes = S.cal.vista === "mes";
    if (c.dataset.cal === "hoy") S.cal.ref = new Date();
    else { const s = c.dataset.cal === "next" ? 1 : -1; S.cal.ref = mes ? new Date(r.getFullYear(), r.getMonth() + s, 1) : new Date(r.getFullYear(), r.getMonth(), r.getDate() + 7 * s); }
    pintarCalendario(); return; }
  const vv = ev.target.closest("[data-cal-vista]");
  if (vv) { S.cal.vista = vv.dataset.calVista; $$("[data-cal-vista]").forEach((b) => b.classList.toggle("on", b === vv)); pintarCalendario(); return; }
  const pub = ev.target.closest("[data-pub]");
  if (pub) { const p = (S.pubs || []).find((x) => x.id === pub.dataset.pub); if (p) abrirProgramar({ pid: p.pid, cid: p.cid }, p); return; }
  const dia = ev.target.closest(".cal-dia");
  if (dia && !ev.target.closest(".cal-pub")) toast("Arrastra un clip de la izquierda a este día");
});
document.addEventListener("dragstart", (ev) => {
  const c = ev.target.closest?.("[data-arr-clip]"); const p = ev.target.closest?.("[data-pub]");
  if (c) ev.dataTransfer.setData("text/clip", c.dataset.arrClip);
  else if (p) ev.dataTransfer.setData("text/pub", p.dataset.pub);
});
document.addEventListener("dragover", (ev) => { const d = ev.target.closest?.(".cal-dia"); if (d) { ev.preventDefault(); $$(".cal-dia.sobre").forEach((x) => x !== d && x.classList.remove("sobre")); d.classList.add("sobre"); } });
document.addEventListener("drop", async (ev) => {
  const d = ev.target.closest?.(".cal-dia"); if (!d) return;
  ev.preventDefault(); d.classList.remove("sobre");
  const [y, m, dd] = d.dataset.dia.split("-").map(Number);
  const clip = ev.dataTransfer.getData("text/clip"); const pubId = ev.dataTransfer.getData("text/pub");
  if (clip) { const [pid, cid] = clip.split("|"); abrirProgramar({ pid, cid, fecha: new Date(y, m - 1, dd, 18, 0) }); }
  else if (pubId) {
    const p = S.pubs.find((x) => x.id === pubId); if (!p) return;
    const t = new Date(p.fecha * 1000); p.fecha = new Date(y, m - 1, dd, t.getHours(), t.getMinutes()).getTime() / 1000;
    await api("/api/publicaciones", { method: "POST", body: p }); toast("Publicación movida"); pintarCalendario();
  }
});
function aLocal(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); }
async function abrirProgramar({ pid, cid, fecha }, pub = null) {
  let c; try { c = await api(`/api/proyectos/${pid}/clips/${cid}`); } catch (e) { return toast(e.message, "err"); }
  const p = pub ? deep(pub) : { pid, cid, fecha: (fecha || new Date(Date.now() + 3600e3)).getTime() / 1000, redes: ["tiktok", "youtube", "instagram"], textos: {}, estado: "programado" };
  let red = p.redes[0] || "tiktok";
  const m = modal(`<h3>${pub ? "Publicación programada" : "Programar en redes"}<button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <div class="prog">
      <div class="prog-clip">${c.estado === "listo" ? `<video src="/api/proyectos/${pid}/archivo/${c.archivo}" controls playsinline preload="metadata"></video>` : `<div class="vacio">El clip aún no está listo</div>`}
        <b style="display:block;margin-top:.6rem">${esc(c.titulo)}</b>${barrasDesglose(c.desglose, true)}</div>
      <div class="prog-form">
        <div class="field-label">Fecha y hora</div><input class="input" type="datetime-local" id="pr-fecha" value="${aLocal(new Date(p.fecha * 1000))}">
        <div class="field-label" style="margin-top:1rem">Redes</div>
        <div class="chips" id="pr-redes">${Object.entries(REDES).map(([k, t]) => `<label class="chip ${p.redes.includes(k) ? "on" : ""}"><input type="checkbox" value="${k}" ${p.redes.includes(k) ? "checked" : ""} hidden>${t}</label>`).join("")}</div>
        <div class="row" style="justify-content:space-between;margin-top:1rem"><div class="seg" id="pr-tabs"></div>
          <button class="btn sm" id="pr-gen">${ico("sparkle")} Generar textos${S.sistema.ia ? " con IA" : ""}</button></div>
        <div id="pr-texto"></div>
      </div></div>
    <div class="modal-pie">${pub ? `<button class="btn peligro" id="pr-del">${ico("trash")}</button><button class="btn" id="pr-hecho">${p.estado === "publicado" ? "Marcar pendiente" : `${ico("check")} Ya lo publiqué`}</button>` : ""}
      <button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="pr-ok">${ico("clock")} Guardar</button></div>`, { ancho: true });
  const tabs = () => {
    const rs = [...$$("#pr-redes input:checked", m.el)].map((i) => i.value); p.redes = rs;
    if (!rs.includes(red)) red = rs[0];
    $("#pr-tabs", m.el).innerHTML = rs.map((r) => `<button class="${r === red ? "on" : ""}" data-red="${r}">${REDES[r]}</button>`).join("");
    const t = p.textos[red] || { titulo: "", copy: "", hashtags: [] };
    $("#pr-texto", m.el).innerHTML = red ? `<div class="field-label" style="margin-top:.8rem">Título</div><input class="input" data-tx="titulo" value="${esc(t.titulo)}">
      <div class="field-label" style="margin-top:.6rem">Texto</div><textarea class="input" rows="4" data-tx="copy">${esc(t.copy)}</textarea>
      <div class="field-label" style="margin-top:.6rem">Hashtags</div><input class="input" data-tx="hashtags" value="${esc((t.hashtags || []).join(" "))}">
      <button class="btn sm" style="margin-top:.6rem" id="pr-copiar">${ico("copy")} Copiar texto de ${REDES[red]}</button>` : `<p class="muted small">Elige al menos una red.</p>`;
  };
  tabs();
  m.el.addEventListener("input", (ev) => { const k = ev.target.dataset.tx; if (!k || !red) return; p.textos[red] = p.textos[red] || { titulo: "", copy: "", hashtags: [] }; p.textos[red][k] = k === "hashtags" ? ev.target.value.split(/\s+/).filter(Boolean) : ev.target.value; });
  m.el.addEventListener("change", (ev) => { if (ev.target.closest("#pr-redes")) { ev.target.closest("label").classList.toggle("on", ev.target.checked); tabs(); } });
  m.el.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-red]"); if (b) { red = b.dataset.red; tabs(); return; }
    if (ev.target.closest("#pr-copiar")) { const t = p.textos[red] || {}; try { await navigator.clipboard.writeText(`${t.titulo || ""}\n\n${t.copy || ""}\n\n${(t.hashtags || []).join(" ")}`.trim()); toast("Copiado"); } catch { toast("No se pudo copiar", "err"); } }
    if (ev.target.closest("#pr-gen")) {
      const g = $("#pr-gen", m.el); g.disabled = true; g.innerHTML = `<span class="spinner"></span> Escribiendo…`;
      try { const r = await api("/api/publicaciones/textos", { method: "POST", body: { pid, cid, redes: p.redes } }); Object.assign(p.textos, r.textos); tabs(); toast(r.fuente === "ia" ? "Textos escritos por la IA" : "Textos generados"); }
      catch (e) { toast(e.message, "err"); }
      g.disabled = false; g.innerHTML = `${ico("sparkle")} Generar textos`;
    }
    if (ev.target.closest("#pr-ok")) {
      p.fecha = new Date($("#pr-fecha", m.el).value).getTime() / 1000;
      if (!p.redes.length) return toast("Elige al menos una red", "err");
      if (!Object.keys(p.textos).length) { try { Object.assign(p.textos, (await api("/api/publicaciones/textos", { method: "POST", body: { pid, cid, redes: p.redes } })).textos); } catch { /* sin textos */ } }
      await api("/api/publicaciones", { method: "POST", body: p }); m.cerrar(); toast("Publicación programada");
      if (S.ruta === "calendario") pgCalendario();
    }
    if (ev.target.closest("#pr-del") && pub) { await api(`/api/publicaciones/${pub.id}`, { method: "DELETE" }); m.cerrar(); toast("Publicación borrada"); pgCalendario(); }
    if (ev.target.closest("#pr-hecho") && pub) { p.estado = p.estado === "publicado" ? "programado" : "publicado"; await api("/api/publicaciones", { method: "POST", body: p }); m.cerrar(); pgCalendario(); }
  });
}
// aviso cuando llega la hora de publicar
async function revisarPublicaciones() {
  let pubs; try { pubs = await api("/api/publicaciones"); } catch { return; }
  const avisadas = cargarLocal("clipora.avisadas", { ids: [] }).ids;
  const ahora = Date.now() / 1000;
  pubs.filter((p) => p.estado === "programado" && p.fecha <= ahora && p.fecha > ahora - 3 * 3600 && !avisadas.includes(p.id)).forEach((p) => {
    avisadas.push(p.id);
    toast(`⏰ Hora de publicar «${p.titulo_clip}» en ${(p.redes || []).map((r) => REDES[r]).join(", ")}`);
    try { if (window.Notification && Notification.permission === "granted") new Notification("Clipora: hora de publicar", { body: p.titulo_clip }); } catch { /* sin permiso */ }
  });
  guardarLocal("clipora.avisadas", { ids: avisadas.slice(-200) });
}
setInterval(revisarPublicaciones, 60000);

// ====================================================================== ajustes: espacios, B-roll, kits de marca
function panelEspacios() {
  const { espacios, actual } = S.espacios;
  return `<section class="card"><h3 class="card-title">${ico("users")} Espacios de trabajo y créditos</h3>
    <p class="muted small">Cada espacio tiene sus propios proyectos, clips y calendario (por ejemplo, uno por cliente o por equipo). Los créditos son los minutos de video que se pueden procesar al mes en ese espacio (0 = sin límite).</p>
    <div class="espacios">${espacios.map((e) => `<div class="espacio ${e.id === actual ? "on" : ""}" data-espacio="${esc(e.id)}">
      <span class="color" style="background:${esc(e.color || "#FF8A1F")}"></span>
      <input class="input" data-esp="nombre" value="${esc(e.nombre)}">
      <label class="small muted">Créditos/mes <input class="input" type="number" min="0" step="10" data-esp="creditos" value="${e.creditos || 0}" style="width:6.5rem;display:inline-block;margin-left:.3rem"></label>
      <span class="small" id="uso-${esc(e.id)}"></span>
      ${e.id === "personal" ? "" : `<button class="icon-btn peligro" data-pro-accion="borrar-espacio">${ico("trash")}</button>`}</div>`).join("")}</div>
    <div class="row" style="margin-top:1rem;gap:.6rem"><button class="btn sm" data-pro-accion="nuevo-espacio">${ico("plus")} Nuevo espacio</button><button class="btn sm primario" data-pro-accion="guardar-espacios">${ico("check")} Guardar espacios</button></div>
    <p class="note">Este mes en «${esc(S.espacios.creditos.nombre || "")}»: ${S.espacios.creditos.usado} min procesados${S.espacios.creditos.limite ? ` de ${S.espacios.creditos.limite}` : ""}.</p></section>`;
}
function panelBroll() {
  const a = S.ajustes;
  return `<section class="card"><h3 class="card-title">${ico("film")} B-roll automático (Pexels)</h3>
    <p class="muted small">Clipora busca videos de archivo gratis en Pexels sobre las palabras clave del clip y los inserta 2–3 s. Necesitas una clave gratuita: entra a <a href="https://www.pexels.com/api/" target="_blank" rel="noopener" style="color:var(--amarillo)">pexels.com/api</a>, crea tu cuenta y copia tu «API Key».</p>
    ${a.pexels_key_guardada ? `<div class="chk" style="margin:.8rem 0"><span class="dot ok"></span><div><b>Clave guardada</b><small>El B-roll automático está listo</small></div></div><button class="btn sm peligro" data-pro-accion="borrar-pexels">${ico("trash")} Quitar clave</button>`
      : `<div class="row" style="margin-top:.8rem"><input class="input grow mono" id="pexels-key" type="password" placeholder="Tu API Key de Pexels" autocomplete="off"><button class="btn primario" data-pro-accion="guardar-pexels">${ico("key")} Guardar</button></div>`}
    <p class="note">Los videos se descargan una sola vez y quedan guardados en tu equipo. Pexels pide dar crédito al autor cuando sea posible.</p></section>`;
}
function panelMarcas() {
  return `<section class="card"><h3 class="card-title">${ico("tag")} Kits de marca</h3>
    <p class="muted small">Un kit guarda tu logo, estilo de subtítulos, posición, color de la barra y mejora de audio. Aplícalo al crear clips (Personalizar) o en el editor con un clic.</p>
    <div class="marcas">${S.marcas.map((m) => `<div class="marca" data-marca="${esc(m.id)}">${m.logo ? `<img src="/api/marcas/logo/${esc(m.logo)}" alt="">` : `<div class="sin-logo">${ico("tag")}</div>`}
      <div style="min-width:0;flex:1"><b>${esc(m.nombre)}</b><small>${esc((S.estilos.find((e) => e.id === m.estilo) || {}).nombre || "Estilo del clip")}${m.ruido ? " · sin ruido" : ""}${m.voz ? " · voz clara" : ""}</small></div>
      <button class="icon-btn" data-pro-accion="editar-marca">${ico("edit")}</button><button class="icon-btn peligro" data-pro-accion="borrar-marca">${ico("trash")}</button></div>`).join("") || `<div class="vacio" style="margin:0">Aún no tienes kits de marca.</div>`}</div>
    <button class="btn sm primario" style="margin-top:1rem" data-pro-accion="nueva-marca">${ico("plus")} Nuevo kit de marca</button></section>`;
}
function editorMarca(base) {
  const m = deep(base || { nombre: "Mi marca", logo_pos: "sup-der", logo_tam: 0.18, logo_opacidad: 0.9, ruido: true, voz: true, barra_color: "#FFD52E" });
  const md = modal(`<h3>${base ? "Editar kit de marca" : "Nuevo kit de marca"}<button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <div class="form-grid">
      <div class="full"><div class="field-label">Nombre</div><input class="input" data-mk="nombre" value="${esc(m.nombre)}"></div>
      <div class="full"><div class="field-label">Logo (PNG con fondo transparente)</div><div class="row"><div class="logo-prev" id="mk-logo">${m.logo ? `<img src="/api/marcas/logo/${esc(m.logo)}">` : ico("tag")}</div>
        <label class="btn sm">${ico("upload")} Subir logo<input type="file" accept="image/png,image/jpeg,image/webp" id="mk-file" hidden></label>${m.logo ? `<button class="btn sm" id="mk-quitar">Quitar</button>` : ""}</div></div>
      <div><div class="field-label">Posición del logo</div><select class="select input" data-mk="logo_pos">${[["sup-der", "Arriba derecha"], ["sup-izq", "Arriba izquierda"], ["inf-der", "Abajo derecha"], ["inf-izq", "Abajo izquierda"]].map(([v, t]) => `<option value="${v}" ${m.logo_pos === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div><div class="field-label">Tamaño <span class="hint">${Math.round(m.logo_tam * 100)}%</span></div><input type="range" min="0.08" max="0.4" step="0.01" data-mk="logo_tam" value="${m.logo_tam}" style="width:100%"></div>
      <div><div class="field-label">Opacidad <span class="hint">${Math.round(m.logo_opacidad * 100)}%</span></div><input type="range" min="0.3" max="1" step="0.05" data-mk="logo_opacidad" value="${m.logo_opacidad}" style="width:100%"></div>
      <div><div class="field-label">Estilo de subtítulos</div><select class="select input" data-mk="estilo"><option value="">— el del clip —</option>${S.estilos.map((e) => `<option value="${e.id}" ${m.estilo === e.id ? "selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
      <div><div class="field-label">Posición de subtítulos</div><select class="select input" data-mk="sub_pos">${[["", "La del estilo"], ["arriba", "Arriba"], ["medio", "Medio"], ["abajo", "Abajo"]].map(([v, t]) => `<option value="${v}" ${(m.sub_pos_nombre || "") === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div><div class="field-label">Color de la barra</div><input type="color" class="input" style="height:2.8rem;padding:.3rem" data-mk="barra_color" value="${esc(m.barra_color || "#FFD52E")}"></div>
      <div class="full row wrap" style="gap:1.4rem"><label class="switch"><input type="checkbox" data-mk="ruido" ${m.ruido ? "checked" : ""}>Reducir ruido de fondo</label><label class="switch"><input type="checkbox" data-mk="voz" ${m.voz ? "checked" : ""}>Mejorar la voz</label></div>
    </div><div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="mk-ok">${ico("check")} Guardar kit</button></div>`, { ancho: true });
  md.el.addEventListener("input", (ev) => {
    const k = ev.target.dataset.mk; if (!k) return;
    let v = ev.target.type === "checkbox" ? ev.target.checked : ev.target.value;
    if (ev.target.type === "range") { v = Number(v); const h = ev.target.closest("div").querySelector(".hint"); if (h) h.textContent = `${Math.round(v * 100)}%`; }
    if (k === "sub_pos") { m.sub_pos_nombre = v; m.sub_pos = POS_SUBS[v] || null; } else m[k] = v;
  });
  md.el.addEventListener("change", async (ev) => {
    if (ev.target.id !== "mk-file" || !ev.target.files[0]) return;
    const fd = new FormData(); fd.append("archivo", ev.target.files[0]);
    try { const r = await api("/api/marcas/logo", { method: "POST", body: fd }); m.logo = r.archivo; $("#mk-logo", md.el).innerHTML = `<img src="/api/marcas/logo/${esc(r.archivo)}">`; }
    catch (e) { toast(e.message, "err"); }
  });
  md.el.addEventListener("click", async (ev) => {
    if (ev.target.closest("#mk-quitar")) { m.logo = ""; $("#mk-logo", md.el).innerHTML = ico("tag"); }
    if (ev.target.closest("#mk-ok")) { await api("/api/marcas", { method: "POST", body: m }); md.cerrar(); await cargarPro(); toast("Kit de marca guardado"); if (S.ruta === "ajustes") $("#aj-panel").innerHTML = panelAjuste("marca"); }
  });
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-pro-accion]"); if (!b) return;
  const a = b.dataset.proAccion;
  try {
    if (a === "nueva-marca") editorMarca(null);
    if (a === "editar-marca") editorMarca(S.marcas.find((m) => m.id === b.closest("[data-marca]").dataset.marca));
    if (a === "borrar-marca" && await confirmar("Borrar kit de marca", "Los clips que ya lo usan conservan sus ajustes.")) { await api(`/api/marcas/${b.closest("[data-marca]").dataset.marca}`, { method: "DELETE" }); await cargarPro(); $("#aj-panel").innerHTML = panelAjuste("marca"); }
    if (a === "guardar-pexels") { const k = $("#pexels-key").value.trim(); if (!k) return toast("Pega tu clave de Pexels", "err"); b.disabled = true; b.innerHTML = `<span class="spinner"></span>`; await api("/api/broll/clave", { method: "PUT", body: { clave: k } }); S.ajustes.pexels_key_guardada = true; $("#aj-panel").innerHTML = panelAjuste("broll"); toast("Clave de Pexels guardada"); }
    if (a === "borrar-pexels") { await api("/api/broll/clave", { method: "PUT", body: { clave: "" } }); S.ajustes.pexels_key_guardada = false; $("#aj-panel").innerHTML = panelAjuste("broll"); }
    if (a === "nuevo-espacio") { const n = await pedirTexto("Nuevo espacio de trabajo", "", "Crear"); if (n) { await api("/api/espacios", { method: "POST", body: { nombre: n, creditos: 0 } }); await cargarPro(); $("#aj-panel").innerHTML = panelAjuste("espacios"); } }
    if (a === "guardar-espacios") {
      for (const el of $$("[data-espacio]")) await api("/api/espacios", { method: "POST", body: { id: el.dataset.espacio, nombre: $("[data-esp=nombre]", el).value, creditos: Number($("[data-esp=creditos]", el).value) || 0, color: S.espacios.espacios.find((e) => e.id === el.dataset.espacio)?.color } });
      await cargarPro(); $("#aj-panel").innerHTML = panelAjuste("espacios"); toast("Espacios guardados");
    }
    if (a === "borrar-espacio" && await confirmar("Borrar espacio", "Solo se puede borrar si no tiene proyectos.")) { await api(`/api/espacios/${b.closest("[data-espacio]").dataset.espacio}`, { method: "DELETE" }); await cargarPro(); $("#aj-panel").innerHTML = panelAjuste("espacios"); }
  } catch (e) { toast(e.message, "err"); b.disabled = false; }
});

// ====================================================================== editor: edición por texto
function palabraCortada(w) { const m = (w.ini + w.fin) / 2; return !E.ed.planos.some((p) => m >= p.inicio && m < p.fin); }
function pintarTexto() {
  const el = $("#ed-texto"); if (!el || !E) return;
  const ws = E.palabras;
  if (!ws.length) {
    el.innerHTML = `<div class="tx-cab"><b>${ico("text")} Transcripción</b></div><div class="tx-vacio">Este clip no tiene transcripción.<br><button class="btn sm" data-ed="transcribir" style="margin-top:.7rem">${ico("sparkle")} Transcribir</button><p class="small muted">Con la transcripción puedes editar el video borrando texto, como en un documento.</p></div>`;
    return;
  }
  const a = E.ed.planos.length ? Math.min(...E.ed.planos.map((p) => p.inicio)) - 4 : 0, b = Math.max(...E.ed.planos.map((p) => p.fin)) + 4;
  let html = "", prev = null;
  ws.forEach((w, i) => {
    if (w.fin < a || w.ini > b) return;
    if (!prev || w.ini - prev.fin > 1.2) html += `${prev ? "</p>" : ""}<p><span class="tx-t">${palabraCortada(w) ? "—" : fmtT(tiempoClip(w.ini))}</span>`;
    const sel = E.txSel && i >= Math.min(E.txSel.a, E.txSel.b) && i <= Math.max(E.txSel.a, E.txSel.b);
    html += `<span class="w ${palabraCortada(w) ? "cut" : ""} ${sel ? "sel" : ""}" data-wi="${i}">${esc(w.t)}</span> `;
    prev = w;
  });
  const nSel = E.txSel ? Math.abs(E.txSel.b - E.txSel.a) + 1 : 0;
  el.innerHTML = `<div class="tx-cab"><b>${ico("text")} Transcripción</b>${nSel ? `<button class="btn sm peligro" data-tx-accion="cortar">${ico("scissors")} Cortar ${nSel}</button>` : `<small>Selecciona y pulsa Supr</small>`}</div>
    <div class="tx-cuerpo" id="tx-cuerpo">${html}</p></div>
    <div class="tx-pie small muted">Arrastra sobre las palabras para seleccionar · <b>Supr</b> corta · clic en una palabra tachada para recuperarla</div>`;
  E.txActual = -1;
}
function cortarSeleccion() {
  if (!E?.txSel) return false;
  const i0 = Math.min(E.txSel.a, E.txSel.b), i1 = Math.max(E.txSel.a, E.txSel.b);
  const a = E.palabras[i0].ini - 0.03, b = E.palabras[i1].fin + 0.03;
  const nuevos = [];
  E.ed.planos.forEach((p) => {
    if (b <= p.inicio || a >= p.fin) { nuevos.push(p); return; }
    if (a - p.inicio >= 0.15) nuevos.push({ ...deep(p), fin: +a.toFixed(3) });
    if (p.fin - b >= 0.15) nuevos.push({ ...deep(p), inicio: +b.toFixed(3) });
  });
  const dur = nuevos.reduce((s, p) => s + p.fin - p.inicio, 0);
  if (dur < 0.8) { toast("No puedes cortar todo el clip", "err"); return true; }
  cambio(() => { E.ed.planos = nuevos; });
  E.txSel = null; E.plano = clamp(E.plano, 0, E.ed.planos.length - 1);
  calcularRango(); pintarLinea(); pintarPanel(); pintarTexto();
  toast(`Cortado: «${E.palabras.slice(i0, i1 + 1).map((w) => w.t).join(" ").slice(0, 60)}»`);
  return true;
}
function recuperarPalabra(i) {
  const w = E.palabras[i]; const pls = E.ed.planos;
  const k = pls.findIndex((p, j) => j + 1 < pls.length && p.fin <= w.ini + 0.05 && pls[j + 1].inicio >= w.fin - 0.05 && pls[j + 1].inicio > p.fin);
  if (k >= 0) { cambio(() => { pls[k].fin = pls[k + 1].fin; pls.splice(k + 1, 1); }); toast("Corte recuperado"); }
  else if (w.fin <= pls[0].inicio + 0.05) { cambio(() => { pls[0].inicio = Math.max(0, +(w.ini - 0.05).toFixed(3)); }); toast("Inicio extendido"); }
  else if (w.ini >= pls[pls.length - 1].fin - 0.05) { cambio(() => { pls[pls.length - 1].fin = +(w.fin + 0.1).toFixed(3); }); toast("Final extendido"); }
  else return;
  calcularRango(); pintarLinea(); pintarTexto();
}
document.addEventListener("pointerdown", (ev) => {
  const w = ev.target.closest?.("#ed-texto .w"); if (!w || !E) return;
  const i = Number(w.dataset.wi);
  if (ev.shiftKey && E.txSel) { E.txSel.b = i; pintarTexto(); return; }
  E.txArr = { i, movio: false };
});
document.addEventListener("pointerover", (ev) => {
  if (!E?.txArr) return;
  const w = ev.target.closest?.("#ed-texto .w"); if (!w) return;
  const i = Number(w.dataset.wi);
  if (i !== E.txArr.i || E.txArr.movio) { E.txArr.movio = true; E.txSel = { a: E.txArr.i, b: i }; $$("#ed-texto .w").forEach((el) => { const j = Number(el.dataset.wi); el.classList.toggle("sel", j >= Math.min(E.txSel.a, i) && j <= Math.max(E.txSel.a, i)); }); }
});
document.addEventListener("pointerup", (ev) => {
  if (!E?.txArr) return;
  const { i, movio } = E.txArr; E.txArr = null;
  if (movio) { pintarTexto(); return; }
  const w = E.palabras[i];
  if (palabraCortada(w)) { recuperarPalabra(i); return; }
  E.txSel = { a: i, b: i }; E.v.pause(); irA(w.ini + 0.01); pintarTexto();
  if (ev.target) { /* clic simple: ir a la palabra */ }
});
document.addEventListener("click", (ev) => {
  if (ev.target.closest("[data-tx-accion=cortar]")) cortarSeleccion();
});
document.addEventListener("keydown", (ev) => {
  if (!E || ev.target.matches("input,textarea,select")) return;
  if ((ev.key === "Delete" || ev.key === "Backspace") && E.txSel) { ev.preventDefault(); ev.stopImmediatePropagation(); cortarSeleccion(); }
  if (ev.key === "Escape" && E.txSel) { E.txSel = null; pintarTexto(); ev.stopImmediatePropagation(); }
}, true);
function marcarPalabraActual() {
  if (!E || !$("#tx-cuerpo")) return;
  const t = E.v.currentTime; const ws = E.palabras;
  let lo = 0, hi = ws.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (ws[m].ini <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  if (k >= 0 && t > ws[k].fin + 0.4) k = -1;
  if (k === E.txActual) return;
  $("#tx-cuerpo .w.act")?.classList.remove("act");
  E.txActual = k;
  const el = k >= 0 ? $(`#tx-cuerpo .w[data-wi="${k}"]`) : null;
  if (el) { el.classList.add("act"); if (!E.v.paused) { const c = $("#tx-cuerpo"); const r = el.offsetTop - c.offsetTop; if (r < c.scrollTop || r > c.scrollTop + c.clientHeight - 30) c.scrollTop = r - 60; } }
}

// ====================================================================== editor: B-roll, emojis, marca y audio
function fuenteDeClip(tc) { let base = 0; for (const p of E.ed.planos) { const d = p.fin - p.inicio; if (tc < base + d) return p.inicio + (tc - base); base += d; } const u = E.ed.planos[E.ed.planos.length - 1]; return u.fin; }
const _imgs = {};
function imagen(url) { if (!_imgs[url]) { const i = new Image(); i.src = url; _imgs[url] = i; } return _imgs[url].complete && _imgs[url].naturalWidth ? _imgs[url] : null; }
const _vids = {};
function videoBroll(archivo) {
  if (!_vids[archivo]) { const v = document.createElement("video"); v.src = `/api/broll/archivo/${encodeURIComponent(archivo)}`; v.muted = true; v.playsInline = true; v.preload = "auto"; _vids[archivo] = v; }
  return _vids[archivo];
}
function dibujarBroll(ctx, cw, ch) {
  if (!E?.ed.broll?.length) return;
  const tc = tiempoClip(E.v.currentTime);
  for (const b of E.ed.broll) {
    const v = videoBroll(b.archivo);
    if (tc >= b.t && tc < b.t + (b.dur || 2.5)) {
      const objetivo = tc - b.t;
      if (Math.abs(v.currentTime - objetivo) > 0.3) v.currentTime = objetivo;
      if (E.v.paused) v.pause(); else if (v.paused) v.play().catch(() => {});
      if (v.videoWidth) {
        const hh = b.modo === "arriba" ? ch / 2 : ch; const s = Math.max(cw / v.videoWidth, hh / v.videoHeight);
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, cw, hh); ctx.clip();
        ctx.drawImage(v, (cw - v.videoWidth * s) / 2, (hh - v.videoHeight * s) / 2, v.videoWidth * s, v.videoHeight * s); ctx.restore();
      }
    } else if (!v.paused) v.pause();
  }
}
function dibujarEmojis(ctx, cw, ch, tOut) {
  if (!E?.ed.emojis?.length || E.ed.emojis_on === false) return;
  const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {};
  const sp = E.ed.sub_pos || { x: 0.5, y: est.posicion ?? 0.72 };
  const lado = cw * 0.14, tam = (est.tam || 70) * cw / 1080;
  let y = ch * sp.y - tam * 1.6 - lado / 2; if (y < ch * 0.12) y = ch * sp.y + lado * 0.7;
  const vel = velE();
  for (const e of E.ed.emojis) {
    if (planoEn(e.t) < 0) continue;
    const a = tiempoClip(e.t) / vel;
    if (tOut < a || tOut > a + 1.3 / vel) continue;
    const img = imagen(`/api/emoji/${e.codigo}.png`);
    const pop = Math.max(0, 1 - (tOut - a) * 6) * lado * 0.25;
    if (img) ctx.drawImage(img, cw * sp.x - lado / 2, y - lado / 2 + pop, lado, lado);
    else { ctx.font = `${lado * 0.8}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(e.caracter || "🙂", cw * sp.x, y + pop); }
  }
}
function dibujarImagenMarca(ctx, cw, ch, archivo, pos, tam, opacidad, xy) {
  const img = imagen(`/api/marcas/logo/${archivo}`); if (!img) return;
  const w = cw * (tam || 0.18), h = w * img.naturalHeight / img.naturalWidth, m = cw * 0.04;
  pos = pos || "sup-der";
  let x = pos === "centro" ? (cw - w) / 2 : pos.endsWith("izq") ? m : cw - w - m;
  let y = pos === "centro" ? (ch - h) / 2 : pos.startsWith("sup") ? ch * 0.04 : ch - h - ch * 0.06;
  if (pos === "manual" && xy) { x = Math.min(Math.max(0, cw * xy[0] - w / 2), cw - w); y = Math.min(Math.max(0, ch * xy[1] - h / 2), ch - h); }
  ctx.save(); ctx.globalAlpha = opacidad; ctx.drawImage(img, x, y, w, h); ctx.restore();
}
function dibujarLogo(ctx, cw, ch) {
  const lg = E?.ed.logo;
  if (lg?.archivo) dibujarImagenMarca(ctx, cw, ch, lg.archivo, lg.pos, lg.tam, lg.opacidad ?? 0.9);
  const a = S.ajustes;
  if (a.marca_agua_img) dibujarImagenMarca(ctx, cw, ch, a.marca_agua_img, a.marca_agua_pos, a.marca_agua_tam ?? 0.2, Math.min(0.8, a.marca_agua_opacidad ?? 0.35), [a.marca_agua_x ?? 0.8, a.marca_agua_y ?? 0.86]);
}
// ====================================================================== marca de agua (texto o imagen, siempre transparente)
function panelMarcaAgua() {
  const a = S.ajustes; const op = Math.min(0.8, a.marca_agua_opacidad ?? 0.35);
  const posiciones = [["sup-izq", "Arriba izq."], ["sup-der", "Arriba der."], ["centro", "Centro"], ["inf-izq", "Abajo izq."], ["inf-der", "Abajo der."], ["manual", "✋ Donde yo quiera"]];
  return `<section class="card"><h3 class="card-title">${ico("tag")} Marca de agua</h3>
    <p class="muted small">Se pone en todos los clips. Sirve para proteger tu contenido o entregar muestras a clientes.</p>
    <div class="form-grid"><div class="full"><div class="field-label">Texto <span class="hint">opcional · arrástralo en la vista previa para ponerlo donde quieras</span></div><input class="input" data-aj="marca_agua" value="${esc(a.marca_agua)}" placeholder="@tucanal"></div></div>
    <div class="field-label" style="margin-top:1.3rem">Imagen <span class="hint">PNG, JPG o WEBP · siempre transparente</span></div>
    <div class="agua">
      <div><div class="agua-prev" id="agua-prev">${a.marca_agua_img ? `<img src="/api/marcas/logo/${esc(a.marca_agua_img)}?v=${Date.now()}" style="opacity:${op}" data-pos="${esc(a.marca_agua_pos || "inf-der")}" data-tam="${a.marca_agua_tam ?? 0.2}" draggable="false">` : `<span class="small muted">Sin imagen</span>`}
        <span class="agua-txt" id="agua-txt" ${a.marca_agua ? "" : "hidden"}>${esc(a.marca_agua || "")}</span></div>
        <p class="small muted" style="margin:.4rem 0 0;text-align:center">✋ Arrastra la imagen o el texto</p>
        ${a.marca_agua_texto_pos === "manual" ? `<button class="btn sm" data-agua-txt-reset style="margin:.3rem auto 0;display:flex">Texto arriba a la derecha</button>` : ""}</div>
      <div class="agua-ctrl">
        <div class="row wrap" style="gap:.5rem"><label class="btn sm primario">${ico("upload")} ${a.marca_agua_img ? "Cambiar imagen" : "Subir imagen"}<input type="file" id="agua-file" accept="image/png,image/jpeg,image/webp" hidden></label>
          ${a.marca_agua_img ? `<button class="btn sm peligro" data-agua="quitar">${ico("trash")} Quitar</button>` : ""}</div>
        <label class="check small" style="margin-top:.7rem"><input type="checkbox" id="agua-fondo" checked> Quitar el fondo liso (blanco, negro…) automáticamente</label>
        <div class="field-label" style="margin-top:1rem">Posición</div>
        <div class="chips">${posiciones.map(([v, t]) => `<button class="chip ${(a.marca_agua_pos || "inf-der") === v ? "on" : ""}" data-agua-pos="${v}">${t}</button>`).join("")}</div>
        <div class="form-grid" style="margin-top:.9rem">
          <div><div class="field-label">Tamaño <span class="hint" data-hint="marca_agua_tam">${Math.round((a.marca_agua_tam ?? 0.2) * 100)}%</span></div><input type="range" min="0.06" max="0.7" step="0.01" data-aj="marca_agua_tam" value="${a.marca_agua_tam ?? 0.2}" style="width:100%"></div>
          <div><div class="field-label">Transparencia <span class="hint" data-hint="marca_agua_opacidad">${Math.round(op * 100)}% visible</span></div><input type="range" min="0.08" max="0.8" step="0.01" data-aj="marca_agua_opacidad" value="${op}" style="width:100%"></div>
        </div>
        <p class="note">Nunca pasa de 80 % de opacidad: siempre se ve el video a través de la marca.</p>
      </div></div></section>`;
}
function vistaAgua() {
  vistaAguaTexto();
  const img = $("#agua-prev img"); if (!img) return;
  const a = S.ajustes; const pos = a.marca_agua_pos || "inf-der";
  img.style.opacity = Math.min(0.8, a.marca_agua_opacidad ?? 0.35);
  img.style.width = `${(a.marca_agua_tam ?? 0.2) * 100}%`;
  img.style.left = pos === "centro" ? "50%" : pos.endsWith("izq") ? "4%" : "auto"; img.style.right = pos.endsWith("der") ? "4%" : "auto";
  img.style.top = pos === "centro" ? "50%" : pos.startsWith("sup") ? "4%" : "auto"; img.style.bottom = pos.startsWith("inf") ? "6%" : "auto";
  img.style.transform = pos === "centro" ? "translate(-50%,-50%)" : "none";
  if (pos === "manual") aguaManual(img, a.marca_agua_x ?? 0.8, a.marca_agua_y ?? 0.86);
}
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.matches("[data-aj=marca_agua_opacidad], [data-aj=marca_agua_tam]")) {
    S.ajustes[t.dataset.aj] = Number(t.value);
    const h = $(`[data-hint="${t.dataset.aj}"]`); if (h) h.textContent = t.dataset.aj === "marca_agua_tam" ? `${Math.round(t.value * 100)}%` : `${Math.round(t.value * 100)}% visible`;
    vistaAgua(); clearTimeout(window._tAgua); window._tAgua = setTimeout(() => api("/api/ajustes", { method: "PUT", body: { [t.dataset.aj]: Number(t.value) } }), 400);
  }
});
document.addEventListener("change", async (ev) => {
  if (ev.target.id !== "agua-file" || !ev.target.files[0]) return;
  const fd = new FormData(); fd.append("archivo", ev.target.files[0]); fd.append("quitar_fondo", $("#agua-fondo")?.checked ? "true" : "false");
  try {
    const r = await api("/api/marca-agua", { method: "POST", body: fd });
    S.ajustes = await api("/api/ajustes"); $("#aj-panel").innerHTML = panelAjuste("vender"); vistaAgua();
    toast(r.fondo_quitado ? "Marca de agua lista (se quitó el fondo)" : "Marca de agua lista");
  } catch (e) { toast(e.message, "err"); }
});
document.addEventListener("click", async (ev) => {
  const p = ev.target.closest("[data-agua-pos]");
  if (p) { S.ajustes.marca_agua_pos = p.dataset.aguaPos; $$("[data-agua-pos]").forEach((b) => b.classList.toggle("on", b === p)); vistaAgua(); await api("/api/ajustes", { method: "PUT", body: { marca_agua_pos: p.dataset.aguaPos } }); return; }
  if (ev.target.closest("[data-agua=quitar]")) { await api("/api/marca-agua", { method: "DELETE" }); S.ajustes = await api("/api/ajustes"); $("#aj-panel").innerHTML = panelAjuste("vender"); toast("Marca de agua quitada"); }
});
new MutationObserver(() => vistaAgua()).observe(document.body, { childList: true, subtree: true });
function htmlProExtra() {
  const ed = E.ed; const tc = tiempoClip(E.v?.currentTime || 0);
  return `<div class="ed-sec"><h4>${ico("film")} B-roll <span class="pro">AUTO</span></h4>
      ${(ed.broll || []).length ? `<div class="items">${ed.broll.map((b, i) => `<div class="item"><span class="mono small">${fmtT(b.t)}</span><b title="${esc(b.query)}">${esc(b.query)}</b>
        <button class="chip ${b.modo === "arriba" ? "on" : ""}" data-broll-modo="${i}" title="Pantalla completa o solo la mitad de arriba">${b.modo === "arriba" ? "Mitad" : "Completo"}</button>
        <button class="icon-btn" data-broll-ir="${i}" title="Ir">${ico("play")}</button><button class="icon-btn peligro" data-broll-del="${i}">${ico("x")}</button></div>`).join("")}</div>` : `<p class="small muted" style="margin:0 0 .6rem">Videos de archivo sobre las palabras clave (Pexels).</p>`}
      <div class="row wrap" style="gap:.4rem"><button class="btn sm" data-ed2="broll-auto">${ico("sparkle")} Auto B-Roll</button><button class="btn sm" data-ed2="broll-aqui">${ico("search")} Buscar aquí (${fmtT(tc)})</button></div></div>
    <div class="ed-sec"><h4>🙂 Emojis automáticos</h4>
      <label class="switch"><input type="checkbox" data-ed2-emojis ${ed.emojis_on !== false ? "checked" : ""}>Mostrar emojis</label>
      ${(ed.emojis || []).length ? `<div class="items" style="margin-top:.6rem">${ed.emojis.map((e, i) => `<div class="item"><span style="font-size:1.2rem">${e.caracter || ""}</span><b>${esc(e.palabra || "")}</b><span class="mono small">${planoEn(e.t) >= 0 ? fmtT(tiempoClip(e.t)) : "cortado"}</span><button class="icon-btn peligro" data-emoji-del="${i}">${ico("x")}</button></div>`).join("")}</div>` : ""}
      <div class="row wrap" style="gap:.4rem;margin-top:.6rem"><button class="btn sm" data-ed2="emojis-auto">${ico("sparkle")} Poner emojis</button><button class="btn sm" data-ed2="emoji-aqui">${ico("plus")} Emoji aquí</button></div></div>
    <div class="ed-sec"><h4>${ico("tag")} Kit de marca y audio</h4>
      <select class="select input" data-ed2-marca><option value="">— sin kit —</option>${S.marcas.map((m) => `<option value="${esc(m.id)}" ${ed.marca === m.id ? "selected" : ""}>${esc(m.nombre)}</option>`).join("")}</select>
      ${S.marcas.length ? "" : `<a class="small" href="#/ajustes" data-ir-ajuste="marca" style="color:var(--amarillo);display:inline-block;margin-top:.4rem" data-ed="ir-estilos">Crear un kit de marca →</a>`}
      ${ed.logo?.archivo ? `<label class="switch" style="margin-top:.7rem"><input type="checkbox" checked data-ed2-logo>Logo del kit</label>` : ""}
      <label class="switch" style="margin-top:.7rem"><input type="checkbox" data-ed2-audio="ruido" ${ed.audio?.ruido ? "checked" : ""}>Reducir ruido de fondo</label>
      <label class="switch" style="margin-top:.5rem"><input type="checkbox" data-ed2-audio="voz" ${ed.audio?.voz ? "checked" : ""}>Mejorar la voz</label></div>`;
}
async function elegirBroll(q) {
  let res; try { res = await api(`/api/broll/buscar?q=${encodeURIComponent(q)}&vertical=${E.W < E.H}`); } catch (e) { toast(e.message, "err"); if (/clave/i.test(e.message)) { tabAjuste = "broll"; } return null; }
  if (!res.length) { toast("Sin resultados en Pexels", "err"); return null; }
  return new Promise((ok) => {
    const m = modal(`<h3>B-roll: «${esc(q)}»<button class="icon-btn" data-cerrar>${ico("x")}</button></h3><div class="broll-res">${res.map((v, i) => `<button class="broll-op" data-i="${i}"><img src="${esc(v.imagen)}" alt=""><small>${esc(v.autor)} · ${v.duracion}s</small></button>`).join("")}</div><p class="small muted">Videos de Pexels (gratis). Toca uno para insertarlo.</p>`, { ancho: true, alCerrar: () => ok(null) });
    m.el.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-i]"); if (!b) return;
      b.innerHTML = `<span class="spinner"></span>`;
      try { const v = res[Number(b.dataset.i)]; const d = await api("/api/broll/descargar", { method: "POST", body: v }); ok({ archivo: d.archivo, credito: v.autor }); m.cerrar(); }
      catch (e) { toast(e.message, "err"); }
    });
  });
}
async function clickPro(ev) {
  if (!E) return;
  const t = ev.target;
  const bm = t.closest("[data-broll-modo]"); if (bm) { const b = E.ed.broll[Number(bm.dataset.brollModo)]; cambio(() => { b.modo = b.modo === "arriba" ? "completo" : "arriba"; }); pintarPanel(); return; }
  const bi = t.closest("[data-broll-ir]"); if (bi) { irA(fuenteDeClip(E.ed.broll[Number(bi.dataset.brollIr)].t + 0.05)); return; }
  const bd = t.closest("[data-broll-del]"); if (bd) { cambio(() => { E.ed.broll.splice(Number(bd.dataset.brollDel), 1); }); pintarPanel(); return; }
  const ed = t.closest("[data-emoji-del]"); if (ed) { cambio(() => { E.ed.emojis.splice(Number(ed.dataset.emojiDel), 1); }); pintarPanel(); return; }
  const b = t.closest("[data-ed2]"); if (!b) return;
  const accion = b.dataset.ed2;
  if (accion === "broll-auto") {
    b.disabled = true; b.innerHTML = `<span class="spinner"></span> Buscando videos…`;
    try { const items = await api(`/api/proyectos/${E.pid}/clips/${E.cid}/broll/auto`, { method: "POST", body: { edicion: E.ed, palabras: E.palabras, titulo: E.titulo } });
      cambio(() => { E.ed.broll = (E.ed.broll || []).concat(items).sort((x, y) => x.t - y.t); }); toast(`${items.length} B-roll insertados`); }
    catch (e) { toast(e.message, "err"); if (/Pexels/.test(e.message)) { if (await confirmar("Falta la clave de Pexels", "El B-roll automático usa videos gratis de Pexels. ¿Abrir Ajustes para pegar tu clave?", "Abrir Ajustes")) { tabAjuste = "broll"; cerrarEditor(false); location.hash = "#/ajustes"; return; } } }
    pintarPanel();
  }
  if (accion === "broll-aqui") {
    const q = await pedirTexto("¿Qué video de archivo buscas?", "", "Buscar"); if (!q) return;
    const r = await elegirBroll(q); if (!r) return;
    const tc = tiempoClip(E.v.currentTime);
    cambio(() => { E.ed.broll = (E.ed.broll || []).concat([{ id: `b-${Date.now()}`, t: +tc.toFixed(2), dur: 2.5, archivo: r.archivo, query: q, modo: "completo", credito: r.credito }]).sort((x, y) => x.t - y.t); });
    pintarPanel(); toast("B-roll insertado");
  }
  if (accion === "emojis-auto") {
    if (!E.palabras.length) return toast("Primero transcribe el clip", "err");
    const r = await api(`/api/proyectos/${E.pid}/clips/${E.cid}/emojis/auto`, { method: "POST", body: { edicion: E.ed, palabras: E.palabras } });
    if (!r.length) return toast("No encontré palabras para emojis en este clip");
    cambio(() => { E.ed.emojis = r; E.ed.emojis_on = true; }); pintarPanel(); toast(`${r.length} emojis puestos`);
  }
  if (accion === "emoji-aqui") {
    const lista = await api("/api/emoji-lista");
    const m = modal(`<h3>Elige un emoji<button class="icon-btn" data-cerrar>${ico("x")}</button></h3><div class="emoji-grid">${lista.map((e) => `<button data-cod="${e.codigo}" title="${esc(e.palabras.join(", "))}">${e.caracter}</button>`).join("")}</div>`);
    m.el.addEventListener("click", (ev2) => {
      const x = ev2.target.closest("[data-cod]"); if (!x) return;
      const e = lista.find((y) => y.codigo === x.dataset.cod); const t = E.v.currentTime;
      cambio(() => { E.ed.emojis = (E.ed.emojis || []).concat([{ t: +t.toFixed(3), codigo: e.codigo, caracter: e.caracter, palabra: "" }]).sort((a, c) => a.t - c.t); E.ed.emojis_on = true; });
      m.cerrar(); pintarPanel();
    });
  }
}
async function inputPro(ev) {
  if (!E) return;
  const t = ev.target;
  if (t.matches("[data-ed2-emojis]")) { cambio(() => { E.ed.emojis_on = t.checked; }); }
  if (t.matches("[data-ed2-audio]")) { cambio(() => { E.ed.audio = { ...(E.ed.audio || {}), [t.dataset.ed2Audio]: t.checked }; }, { redibujar: false }); }
  if (t.matches("[data-ed2-logo]")) { cambio(() => { if (!t.checked) delete E.ed.logo; }); pintarPanel(); }
  if (t.matches("[data-ed2-marca]")) {
    if (!t.value) { cambio(() => { delete E.ed.marca; delete E.ed.logo; }); pintarPanel(); return; }
    const ed = await api(`/api/marcas/${t.value}/aplicar`, { method: "POST", body: { edicion: E.ed } });
    cambio(() => { E.ed = ed; }); pintarPanel(); toast("Kit de marca aplicado");
  }
}
// pistas extra de la línea de tiempo (subtítulos, emojis, B-roll)
function pintarPistasPro() {
  const s = $("#pista-subs"), b = $("#pista-broll"); if (!s || !E?.tlW) return;
  const est = S.estilos.find((e) => e.id === E.ed.estilo) || S.estilos[0] || {};
  s.innerHTML = `<span class="lbl-pista">Subtítulos</span>` + agrupar(E.palabras, est.palabras || 3).map((bl) => `<i style="left:${px(bl[0].ini)}px;width:${Math.max(2, px(bl[bl.length - 1].fin) - px(bl[0].ini))}px" title="${esc(bl.map((w) => w.t).join(" "))}"></i>`).join("")
    + (E.ed.emojis || []).map((e) => `<em style="left:${px(e.t)}px">${e.caracter || "🙂"}</em>`).join("");
  b.innerHTML = `<span class="lbl-pista">B-roll</span>` + (E.ed.broll || []).map((x) => { const a = fuenteDeClip(x.t), z = fuenteDeClip(Math.min(x.t + (x.dur || 2.5), durClip() - 0.01)); return `<i style="left:${px(a)}px;width:${Math.max(4, px(z) - px(a))}px" title="${esc(x.query)}">${esc(x.query)}</i>`; }).join("");
}

// ====================================================================== HIGHLIGHTS (video resumen con los mejores momentos)
S.hl = cargarLocal("clipora.hl", { fuente: "clips", duracion: 60, por_momento: 12, formato: "original", orden: "cronologico",
  transicion: "fundido", titulo: "", subtitulos: false, calidad: "alta" });
S.hlSel = {};          // pid -> "todos" | Set(cid)
const HL_OPC = {
  duracion: [[30, "30 s"], [60, "1 min"], [120, "2 min"], [180, "3 min"], [300, "5 min"], [600, "10 min"]],
  formato: [["original", "Original (horizontal)"], ["9:16", "Vertical 9:16"], ["1:1", "Cuadrado 1:1"], ["4:5", "4:5"], ["16:9", "16:9"]],
  orden: [["cronologico", "En orden de tiempo"], ["viral", "Los mejores primero"]],
  transicion: [["corte", "Corte directo"], ["fundido", "Fundido"], ["negro", "Fundido a negro"], ["blanco", "Destello blanco"], ["deslizar", "Deslizar"], ["zoom", "Zoom"], ["circulo", "Círculo"]],
  calidad: [["rapida", "Rápida"], ["alta", "Alta (recomendada)"], ["maxima", "Máxima (lenta)"]],
};
let hlTimer = null;
async function pgHighlights() {
  const [fuentes, hls] = await Promise.all([api("/api/highlights/fuentes"), api("/api/highlights")]);
  S.hlFuentes = fuentes;
  if (S.hlPre) { S.hlSel = { [S.hlPre]: "todos" }; S.hlPre = null; }
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">${ico("star")} Highlights</h1>
    <p class="sub">Un video resumen en alta calidad con los mejores momentos de tus clips o de tus videos, unidos con transiciones. Ideal para YouTube, recopilaciones o lo mejor de la semana.</p></div></div>
    <div class="hl-layout"><section class="card" id="hl-form"></section><section class="card"><h2 class="h2">${ico("film")} Tus highlights</h2><div id="hl-lista" class="hl-lista"></div></section></div>`;
  pintarFormHl(); pintarListaHl(hls);
  clearInterval(hlTimer);
  hlTimer = setInterval(async () => { if (S.ruta !== "highlights") { clearInterval(hlTimer); return; } try { pintarListaHl(await api("/api/highlights")); } catch { /* */ } }, 2500);
}
function pintarFormHl() {
  const o = S.hl, el = $("#hl-form"); if (!el) return;
  const chips = (k, lista) => `<div class="chips">${lista.map(([v, t]) => `<button class="chip ${String(o[k]) === String(v) ? "on" : ""}" data-hl="${k}" data-v="${v}">${t}</button>`).join("")}</div>`;
  const fs = S.hlFuentes || [];
  const totalSel = Object.keys(S.hlSel).length;
  el.innerHTML = `<h2 class="h2">${ico("sparkle")} Crear highlights</h2>
    <div class="opt-group"><label>¿De dónde salen los momentos?</label>${chips("fuente", [["clips", "De mis clips (los de mejor puntaje)"], ["video", "Del video completo (momentos automáticos)"]])}</div>
    <div class="opt-group"><label>${o.fuente === "clips" ? "Proyectos y clips" : "Videos"} <span class="hint">${totalSel ? `${totalSel} elegido(s)` : "elige al menos uno"}</span></label>
      <div class="hl-fuentes">${fs.length ? fs.map((p) => {
        const sel = S.hlSel[p.id]; const listos = p.clips.filter((c) => c.estado === "listo");
        return `<div class="hl-proy ${sel ? "on" : ""}"><label class="check"><input type="checkbox" data-hl-proy="${p.id}" ${sel ? "checked" : ""}>
          ${p.portada ? `<img src="/api/proyectos/${p.id}/archivo/${p.portada}" alt="">` : ""}<span><b>${esc(p.nombre)}</b><small>${fmtDur(p.duracion)} · ${listos.length} clips listos</small></span></label>
          ${o.fuente === "clips" && sel && listos.length ? `<div class="hl-clips">${listos.sort((a, b) => b.puntaje - a.puntaje).map((c) => `<label class="hl-clip"><input type="checkbox" data-hl-clip="${p.id}|${c.id}" ${sel === "todos" || sel.has(c.id) ? "checked" : ""}>
            <span class="sc">${c.puntaje}</span><span class="tt">${esc(c.titulo)}</span><small>${fmtDur(c.duracion)}</small></label>`).join("")}</div>` : ""}</div>`;
      }).join("") : `<div class="vacio">No hay proyectos con su video original. Crea clips desde Inicio primero.</div>`}</div></div>
    <div class="opt-group"><label>Duración total</label>${chips("duracion", HL_OPC.duracion)}</div>
    <div class="opt-group"><label>Duración de cada momento <span class="hint" id="hl-pm">${o.por_momento} s</span></label><input type="range" min="4" max="30" step="1" value="${o.por_momento}" data-hl-sl="por_momento" style="width:100%"></div>
    <div class="opt-group"><label>Formato</label>${chips("formato", HL_OPC.formato)}</div>
    <div class="opt-group"><label>Orden</label>${chips("orden", HL_OPC.orden)}</div>
    <div class="opt-group"><label>Transición entre momentos</label>${chips("transicion", HL_OPC.transicion)}</div>
    <div class="opt-group"><label>Título al inicio <span class="hint">opcional</span></label><input class="input" data-hl-txt="titulo" value="${esc(o.titulo)}" placeholder="Lo mejor de la semana"></div>
    <div class="opt-group row wrap" style="gap:1.4rem"><label class="switch"><input type="checkbox" data-hl-sw="subtitulos" ${o.subtitulos ? "checked" : ""}>Subtítulos</label></div>
    <div class="opt-group"><label>Calidad</label>${chips("calidad", HL_OPC.calidad)}</div>
    <button class="btn cta" data-hl-crear ${totalSel ? "" : "disabled"}>${ico("star")} Crear highlights</button>
    <p class="note">Se renderiza en alta calidad y con el volumen parejo. Al terminar se guarda también en tu carpeta de salida, en «Highlights».</p>`;
}
function pintarListaHl(hls) {
  const el = $("#hl-lista"); if (!el) return;
  if (!hls.length) { el.innerHTML = `<div class="vacio">${ico("star")}<br>Aún no has creado highlights.</div>`; return; }
  const viejos = new Map($$("[data-hl-id]", el).map((x) => [x.dataset.hlId, x]));
  el.innerHTML = "";
  hls.forEach((h) => {
    const sig = `${h.estado}-${h.progreso}`;
    let card = viejos.get(h.id);
    if (!card || card.dataset.sig !== sig) {
      const listo = h.estado === "listo", err = h.estado === "error";
      const o = h.opciones || {};
      card = document.createElement("article"); card.className = "hl-card"; card.dataset.hlId = h.id; card.dataset.sig = sig;
      card.innerHTML = `<div class="hl-video">${listo ? `<video src="/api/highlights/${h.id}/archivo" poster="/api/highlights/${h.id}/miniatura" preload="none" controls playsinline></video>`
        : err ? `<div class="res-estado">${ico("x")}<br>No se pudo crear</div>` : `<div class="res-estado"><div class="ring" style="--p:${h.progreso || 0}"></div>${esc(h.mensaje || "")}</div>`}</div>
        <div class="hl-info"><b>${esc(h.nombre)}</b>
          <small>${listo ? `${fmtDur(h.duracion)} · ${esc(h.resolucion || "")} · ` : ""}${(h.momentos || []).length} momentos · ${esc((HL_OPC.transicion.find((t) => t[0] === o.transicion) || [])[1] || "")} · ${esc((HL_OPC.formato.find((t) => t[0] === o.formato) || [])[1] || "")}</small>
          ${err ? `<p class="small" style="color:#ff9fb5;margin:.4rem 0 0">${esc(h.mensaje)}</p>` : ""}
          <div class="row wrap" style="gap:.4rem;margin-top:.6rem">${listo ? `<a class="btn sm primario" href="/api/highlights/${h.id}/archivo?descargar=true">${ico("download")} Descargar</a>` : ""}
            <button class="btn sm peligro" data-hl-borrar="${h.id}">${ico("trash")}</button></div></div>`;
    }
    el.appendChild(card);
  });
}
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  const c = t.closest("[data-hl]");
  if (c) { const k = c.dataset.hl; S.hl[k] = ["duracion"].includes(k) ? Number(c.dataset.v) : c.dataset.v; if (k === "fuente") S.hlSel = {}; guardarLocal("clipora.hl", S.hl); pintarFormHl(); return; }
  if (t.closest("[data-hl-crear]")) {
    const b = t.closest("[data-hl-crear]"); b.disabled = true; b.innerHTML = `<span class="spinner"></span> Creando…`;
    const proyectos = Object.keys(S.hlSel);
    const clips = S.hl.fuente === "clips" ? proyectos.flatMap((pid) => S.hlSel[pid] === "todos" ? [] : [...S.hlSel[pid]].map((cid) => ({ pid, cid }))) : [];
    const todosDe = S.hl.fuente === "clips" ? proyectos.filter((pid) => S.hlSel[pid] === "todos") : [];
    // proyectos marcados «todos» + clips sueltos: se mandan como lista de clips para respetar la elección
    const lista = clips.concat(todosDe.flatMap((pid) => (S.hlFuentes.find((p) => p.id === pid)?.clips || []).filter((c) => c.estado === "listo").map((c) => ({ pid, cid: c.id }))));
    try {
      await api("/api/highlights", { method: "POST", body: { ...S.hl, proyectos, clips: S.hl.fuente === "clips" ? lista : [] } });
      toast("Creando tus highlights… te avisamos cuando estén listos"); pintarListaHl(await api("/api/highlights"));
    } catch (e) { toast(e.message, "err"); }
    pintarFormHl(); return;
  }
  const del = t.closest("[data-hl-borrar]");
  if (del && await confirmar("Borrar highlights", "Se borra de la app (la copia en tu carpeta de salida se mantiene).")) { await api(`/api/highlights/${del.dataset.hlBorrar}`, { method: "DELETE" }); pintarListaHl(await api("/api/highlights")); }
  const pre = t.closest("[data-hl-pre]"); if (pre) S.hlPre = pre.dataset.hlPre;
});
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.matches("[data-hl-proy]")) { const pid = t.dataset.hlProy; if (t.checked) S.hlSel[pid] = "todos"; else delete S.hlSel[pid]; pintarFormHl(); }
  if (t.matches("[data-hl-clip]")) {
    const [pid, cid] = t.dataset.hlClip.split("|"); const p = S.hlFuentes.find((x) => x.id === pid);
    let sel = S.hlSel[pid]; if (sel === "todos") sel = new Set(p.clips.filter((c) => c.estado === "listo").map((c) => c.id));
    t.checked ? sel.add(cid) : sel.delete(cid);
    if (!sel.size) delete S.hlSel[pid]; else S.hlSel[pid] = sel;
    pintarFormHl();
  }
  if (t.matches("[data-hl-sw]")) { S.hl[t.dataset.hlSw] = t.checked; guardarLocal("clipora.hl", S.hl); }
});
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.matches("[data-hl-sl]")) { S.hl[t.dataset.hlSl] = Number(t.value); const h = $("#hl-pm"); if (h) h.textContent = `${t.value} s`; guardarLocal("clipora.hl", S.hl); }
  if (t.matches("[data-hl-txt]")) { S.hl[t.dataset.hlTxt] = t.value; guardarLocal("clipora.hl", S.hl); }
});


// ====================================================================== ClipAnything: buscar un tema y recortar
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-clipanything]"); if (!b) return;
  const pid = b.dataset.clipanything;
  const m = modal(`<h3>${ico("search")} Buscar y recortar <span class="pro">CLIPANYTHING</span><button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <p class="muted small" style="margin-top:0">Escribe lo que quieres sacar del video y Clipora crea clips solo de esas partes.</p>
    <input class="input" id="ca-q" placeholder="Ej.: cuando habla de dinero · los momentos graciosos · la historia del accidente">
    <div class="chips" style="margin:.6rem 0 1rem">${["los momentos más graciosos", "consejos prácticos", "cuando se enojan", "las historias personales", "las frases más fuertes"].map((t) => `<button class="chip" data-ca-sug="${t}">${t}</button>`).join("")}</div>
    <div class="form-grid"><div><div class="field-label">¿Cuántos clips?</div><select class="select input" id="ca-n">${[1, 2, 3, 5, 8, 10].map((n) => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div><div class="field-label">Duración</div><select class="select input" id="ca-d">${OPC.duracion.map(([v, t]) => `<option value="${v}" ${v === "15-60" ? "selected" : ""}>${t}</option>`).join("")}</select></div></div>
    <p class="note">${S.sistema.ia ? "Con IA: Claude entiende la idea aunque no se digan esas palabras exactas." : "Sin IA busca esas palabras en lo que se dice (actívala en Ajustes › IA para que entienda ideas)."}</p>
    <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="ca-ok">${ico("scissors")} Buscar y recortar</button></div>`);
  const q = $("#ca-q", m.el); q.focus();
  m.el.addEventListener("click", async (e2) => {
    const s = e2.target.closest("[data-ca-sug]"); if (s) { q.value = s.dataset.caSug; q.focus(); return; }
    if (!e2.target.closest("#ca-ok")) return;
    try { await api(`/api/proyectos/${pid}/buscar`, { method: "POST", body: { consulta: q.value, cantidad: Number($("#ca-n", m.el).value), duracion: $("#ca-d", m.el).value } }); m.cerrar(); toast("Buscando en el video… los clips aparecerán aquí"); }
    catch (er) { toast(er.message, "err"); }
  });
  q.onkeydown = (e2) => { if (e2.key === "Enter") $("#ca-ok", m.el).click(); };
});

// ====================================================================== palabras clave en los subtítulos (vista previa)
const _NO_CLAVE = new Set("porque entonces tambien cuando donde estaba estamos estoy tienes tengo tiene hacer hacia sobre aunque despues antes mientras siempre nunca todos todas nosotros ellos ellas usted ustedes quiero quieres puedo puede pueden decir dijo digo bueno vamos verdad gente cosas solamente realmente simplemente because really there their about would could should which these those".split(" "));
function claveDelBloque(b) {
  let mejor = -1, puntos = 0;
  b.forEach((w, j) => {
    const n = (w.t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (!n || _NO_CLAVE.has(n)) return;
    const p = /\d/.test(n) || /[$%]/.test(w.t) ? 10 : n.length >= 6 ? n.length : 0;
    if (p > puntos) { mejor = j; puntos = p; }
  });
  return mejor;
}

// ====================================================================== doblaje y subtítulos traducidos
function htmlDoblajes(c, pid) {
  const ds = c.doblajes || []; if (!ds.length) return "";
  return `<div class="doblajes"><div class="small muted" style="margin:.8rem 0 .3rem">🌍 Doblajes</div>${ds.map((d) => `<div class="item"><b>${esc(d.idioma.toUpperCase())}</b>
    <span class="small ${d.estado === "error" ? "" : "muted"}" style="flex:1;${d.estado === "error" ? "color:#ff9fb5" : ""}">${d.estado === "listo" ? "Listo" : esc(d.mensaje || d.estado)}</span>
    ${d.estado === "listo" ? `<a class="btn sm" href="/api/proyectos/${pid}/archivo/${d.archivo}" download>${ico("download")}</a>` : d.estado === "error" ? "" : `<span class="spinner" style="width:.8rem;height:.8rem"></span>`}</div>`).join("")}</div>`;
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-doblar]"); if (!b) return;
  const [pid, cid] = b.dataset.doblar.split("|");
  let info; try { info = await api("/api/doblaje/idiomas"); } catch (e) { return toast(e.message, "err"); }
  $("#modal-root").innerHTML = "";
  const m = modal(`<h3>🌍 Doblar o traducir<button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <div class="field-label">Idioma</div><select class="select input" id="db-idioma">${Object.entries(info.idiomas).map(([k, v]) => `<option value="${k}" ${k === "en" ? "selected" : ""}>${v}</option>`).join("")}</select>
    <div class="dob-ops">
      <button class="mode" id="db-doblar" ${info.clave ? "" : "disabled"}><b>🎙️ Doblar la voz</b><small>${info.clave ? "ElevenLabs traduce y dobla conservando el timbre de quien habla." + (info.whisper ? " Lleva subtítulos en el idioma nuevo." : " (Instala Whisper para que lleve subtítulos.)") : "Necesita tu clave de ElevenLabs: Ajustes › Doblaje."}</small></button>
      <button class="mode" id="db-traducir" ${info.ia ? "" : "disabled"}><b>${ico("text")} Solo subtítulos traducidos</b><small>${info.ia ? "Claude traduce los subtítulos y se crea una copia del clip (la voz queda igual)." : "Necesita la IA activada: Ajustes › IA."}</small></button>
    </div>
    ${info.clave ? "" : `<a class="btn sm" href="#/ajustes" data-ir-ajuste="doblaje" data-cerrar style="margin-top:.8rem">${ico("key")} Poner clave de ElevenLabs</a>`}`);
  m.el.addEventListener("click", async (e2) => {
    const idioma = $("#db-idioma", m.el).value;
    try {
      if (e2.target.closest("#db-doblar")) { await api(`/api/proyectos/${pid}/clips/${cid}/doblar`, { method: "POST", body: { idioma } }); m.cerrar(); toast("Doblando… lo verás en el clip (tarda unos minutos)"); }
      if (e2.target.closest("#db-traducir")) { const e = e2.target.closest("#db-traducir"); e.disabled = true; e.innerHTML = `<span class="spinner"></span> Traduciendo…`; await api(`/api/proyectos/${pid}/clips/${cid}/traducir`, { method: "POST", body: { idioma } }); m.cerrar(); toast("Copia con subtítulos traducidos creada, renderizando…"); if (S.ruta === "proyecto") refrescarVista(); }
    } catch (er) { toast(er.message, "err"); }
  });
});
function panelDoblaje() {
  const a = S.ajustes;
  return `<section class="card"><h3 class="card-title">🌍 Doblaje con IA (ElevenLabs)</h3>
    <p class="muted small">Traduce y dobla tus clips a otros idiomas conservando el timbre de voz original. Usa tu cuenta de ElevenLabs (tiene plan gratis con minutos limitados): entra a <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noopener" style="color:var(--amarillo)">elevenlabs.io › API Keys</a> y crea una clave.</p>
    ${a.elevenlabs_guardada ? `<div class="chk" style="margin:.8rem 0"><span class="dot ok"></span><div><b>Clave guardada</b><small>El doblaje está listo: abre un clip › «Doblar / traducir»</small></div></div><button class="btn sm peligro" data-pro-accion="borrar-eleven">${ico("trash")} Quitar clave</button>`
      : `<div class="row" style="margin-top:.8rem"><input class="input grow mono" id="eleven-key" type="password" placeholder="Tu API key de ElevenLabs" autocomplete="off"><button class="btn primario" data-pro-accion="guardar-eleven">${ico("key")} Guardar</button></div>`}
    <p class="note">Sin clave también puedes crear copias con <b>subtítulos traducidos</b> por Claude (sin cambiar la voz).</p></section>`;
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-pro-accion=guardar-eleven], [data-pro-accion=borrar-eleven]"); if (!b) return;
  try {
    const quitar = b.dataset.proAccion === "borrar-eleven";
    const k = quitar ? "" : $("#eleven-key").value.trim(); if (!quitar && !k) return toast("Pega tu clave de ElevenLabs", "err");
    b.disabled = true; const r = await api("/api/doblaje/clave", { method: "PUT", body: { clave: k } });
    S.ajustes.elevenlabs_guardada = !quitar; $("#aj-panel").innerHTML = panelAjuste("doblaje"); toast(r.mensaje);
  } catch (e) { toast(e.message, "err"); b.disabled = false; }
});

// ====================================================================== automatización: webhooks y API
const RECETAS = [["Zapier", "Webhooks by Zapier › Catch Hook: copia la dirección y pégala aquí."], ["Make", "Módulo Webhooks › Custom webhook."],
  ["Slack", "Apps › Incoming Webhooks: recibes un mensaje por cada aviso."], ["Discord", "Canal › Integraciones › Webhooks."], ["Activepieces / n8n", "Disparador «Webhook»."]];
async function pintarAutomatizacion(hsLocal) {
  const el = $("#panel-auto"); if (!el) return;
  let d; try { d = await api("/api/automatizacion"); } catch (e) { el.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; return; }
  if (hsLocal) d.webhooks = hsLocal;
  S.auto = d;
  const filas = (d.webhooks.length ? d.webhooks : [{ url: "", nombre: "", eventos: Object.keys(d.eventos) }]);
  el.innerHTML = `<section class="card"><h3 class="card-title">${ico("bolt")} Automatización (Zapier, Make, Slack…)</h3>
    <p class="muted small">Clipora avisa a otras apps cuando pasa algo. Con Zapier o Make puedes, por ejemplo, publicar el clip en tus redes, guardarlo en Google Drive o anotarlo en Google Sheets.</p>
    <div id="hooks">${filas.map((h, i) => `<div class="hook" data-hook="${i}">
      <div class="row"><input class="input" data-h="nombre" value="${esc(h.nombre || "")}" placeholder="Nombre (opcional)" style="max-width:12rem"><input class="input grow mono" data-h="url" value="${esc(h.url)}" placeholder="https://hooks.zapier.com/…"></div>
      <div class="chips" style="margin-top:.5rem">${Object.entries(d.eventos).map(([k, t]) => `<label class="chip ${h.eventos?.includes(k) ? "on" : ""}"><input type="checkbox" data-ev="${k}" ${h.eventos?.includes(k) ? "checked" : ""} hidden>${t}</label>`).join("")}</div>
      <div class="row" style="margin-top:.5rem;gap:.4rem"><button class="btn sm" data-hook-probar>${ico("send")} Probar</button><button class="btn sm peligro" data-hook-quitar>${ico("trash")}</button></div></div>`).join("")}</div>
    <div class="row" style="gap:.5rem;margin-top:.8rem"><button class="btn sm" data-hook-agregar>${ico("plus")} Otro webhook</button><button class="btn sm primario" data-hook-guardar>${ico("check")} Guardar</button></div>
    <details class="faq" style="margin-top:1rem"><summary>¿Dónde consigo la dirección del webhook?${ico("chev")}</summary><div class="small">${RECETAS.map(([a, b]) => `<p><b>${a}:</b> ${b}</p>`).join("")}</div></details></section>
  <section class="card" style="margin-top:1.2rem"><h3 class="card-title">${ico("cpu")} API de Clipora</h3>
    <p class="muted small">Todo lo que hace la app está disponible como API REST en <span class="mono">http://127.0.0.1:${location.port || 8790}/api/…</span> (desde este equipo no pide clave). Para usarla desde otro equipo de tu red, crea una clave y envíala como <span class="mono">Authorization: Bearer …</span>.</p>
    <div class="row wrap" style="gap:.5rem">${d.token ? `<span class="tag ok">Clave creada · ${esc(d.token_mascara)}</span><button class="btn sm" data-token="nuevo">Cambiar clave</button><button class="btn sm peligro" data-token="quitar">Quitar</button>` : `<button class="btn sm primario" data-token="nuevo">${ico("key")} Crear clave de API</button>`}</div>
    <div class="cmd" style="margin-top:.8rem;white-space:pre-wrap">${esc(`# crear clips de un link
curl -X POST http://127.0.0.1:${location.port || 8790}/api/proyectos/video -H "Content-Type: application/json" -d '{"url":"https://youtu.be/…","opciones":{"modo":"con-ia","cantidad":5}}'
# ver proyectos y clips
curl http://127.0.0.1:${location.port || 8790}/api/proyectos
# buscar un tema y recortar (ClipAnything)
curl -X POST http://127.0.0.1:${location.port || 8790}/api/proyectos/<id>/buscar -H "Content-Type: application/json" -d '{"consulta":"cuando habla de dinero"}'`)}</div></section>`;
}
function leerHooks() {
  return $$("[data-hook]").map((el) => ({ nombre: $("[data-h=nombre]", el).value.trim(), url: $("[data-h=url]", el).value.trim(), eventos: $$("[data-ev]:checked", el).map((x) => x.dataset.ev) }));
}
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  const tk = t.closest("[data-token]");
  if (tk) { if (tk.dataset.token === "quitar" && !(await confirmar("Quitar la clave de API", "Desde otros equipos se podrá usar la API sin clave.", "Quitar"))) return;
    const r = await api(`/api/automatizacion/token${tk.dataset.token === "quitar" ? "?quitar=true" : ""}`, { method: "POST" });
    if (r.token) { try { await navigator.clipboard.writeText(r.token); } catch { /* */ } modal(`<h3>Tu clave de API</h3><p class="small muted">Guárdala: no se vuelve a mostrar completa (ya está copiada).</p><div class="cmd">${esc(r.token)}</div><div class="modal-pie"><button class="btn primario" data-cerrar>Listo</button></div>`); }
    pintarAutomatizacion(); return; }
  if (t.closest("[data-hook-agregar]")) { const hs = leerHooks(); hs.push({ url: "", nombre: "", eventos: Object.keys(S.auto.eventos) }); pintarAutomatizacion(hs); return; }
  if (t.closest("[data-hook-quitar]")) { const i = Number(t.closest("[data-hook]").dataset.hook); const hs = leerHooks(); hs.splice(i, 1); await api("/api/automatizacion/webhooks", { method: "PUT", body: { webhooks: hs } }).then(() => { toast("Webhook quitado"); pintarAutomatizacion(); }).catch((e) => toast(e.message, "err")); return; }
  if (t.closest("[data-hook-guardar]")) { try { await api("/api/automatizacion/webhooks", { method: "PUT", body: { webhooks: leerHooks() } }); toast("Automatización guardada"); pintarAutomatizacion(); } catch (e) { toast(e.message, "err"); } return; }
  if (t.closest("[data-hook-probar]")) { const url = $("[data-h=url]", t.closest("[data-hook]")).value.trim(); if (!url) return toast("Pega la dirección del webhook", "err");
    const r = await api("/api/automatizacion/probar", { method: "POST", body: { url } }); toast(r.ok ? `Conectado (${r.mensaje}). Revisa tu Zapier/Make/Slack.` : `No respondió: ${r.mensaje}`, r.ok ? "ok" : "err"); }
});
document.addEventListener("change", (ev) => { const t = ev.target; if (t.matches("[data-ev]")) t.closest("label").classList.toggle("on", t.checked); });
new MutationObserver(() => { const el = $("#panel-auto"); if (el && el.querySelector(".spinner") && !el.dataset.cargando) { el.dataset.cargando = "1"; pintarAutomatizacion(); } }).observe(document.body, { childList: true, subtree: true });


// ====================================================================== posiciones a mano: subtítulos y marca de agua
// Pantalla de muestra donde arrastras un elemento. `ancla`: "abajo" (subtítulos, la línea base) o "centro".
const PADS = {};
function padHtml(clave, { x, y, aspecto = "9 / 16", contenido, ancla = "centro", ancho = "11rem" }) {
  return `<div class="pad-pos" data-pad="${clave}" style="aspect-ratio:${aspecto};width:${ancho}">
    <div class="pad-item ${ancla}" style="left:${x * 100}%;top:${y * 100}%">${contenido}</div><span class="pad-guia"></span></div>`;
}
let padArr = null;
document.addEventListener("pointerdown", (ev) => {
  const pad = ev.target.closest("[data-pad]"); if (!pad || !PADS[pad.dataset.pad]) return;
  ev.preventDefault(); padArr = pad; pad.setPointerCapture?.(ev.pointerId); padMover(ev);
});
document.addEventListener("pointermove", (ev) => { if (padArr) padMover(ev); });
document.addEventListener("pointerup", () => { if (!padArr) return; const def = PADS[padArr.dataset.pad]; const it = $(".pad-item", padArr); padArr = null; def.alSoltar?.(Number(it.dataset.x), Number(it.dataset.y)); });
function padMover(ev) {
  const def = PADS[padArr.dataset.pad]; const r = padArr.getBoundingClientRect();
  let x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
  const [x0, x1, y0, y1] = def.limites || [0.05, 0.95, 0.05, 0.95];
  x = Math.min(Math.max(x, x0), x1); y = Math.min(Math.max(y, y0), y1);
  if (Math.abs(x - 0.5) < 0.03) x = 0.5;                                  // se pega al centro
  x = +x.toFixed(3); y = +y.toFixed(3);
  const it = $(".pad-item", padArr); it.style.left = `${x * 100}%`; it.style.top = `${y * 100}%`; it.dataset.x = x; it.dataset.y = y;
  padArr.classList.toggle("centrado", x === 0.5);
  def.alMover?.(x, y);
}
const _aspecto = (fmt) => ({ "9:16": "9 / 16", "4:5": "4 / 5", "3:4": "3 / 4", "2:3": "2 / 3", "1:1": "1 / 1", "4:3": "4 / 3", "16:9": "16 / 9", "21:9": "21 / 9" }[fmt] || "9 / 16");

// subtítulos «donde yo quiera» al crear clips
function padSubsOpciones(clave, o) {
  const x = o.subs_x ?? 0.5, y = o.subs_y ?? 0.75;
  PADS[`subs-${clave}`] = {
    limites: [0.22, 0.78, 0.12, 0.97],
    alMover: (nx, ny) => { o.subs_x = nx; o.subs_y = ny; },
    alSoltar: () => guardarLocal(`clipora.${clave}`, o),
  };
  return `<div class="pad-caja">${padHtml(`subs-${clave}`, { x, y, aspecto: _aspecto(o.formato), ancla: "abajo", ancho: o.formato === "16:9" || o.formato === "21:9" ? "15rem" : "8.5rem",
    contenido: `<span class="pad-sub">ASÍ SE <b>VERÁN</b></span>` })}
    <p class="small muted" style="margin:0">Arrastra los subtítulos a donde quieras en el video: arriba, al medio, a un lado… Se usa en todos los clips de este proyecto.</p></div>`;
}

// editor de estilos: lado y altura en pantalla
function padEstilo(e) {
  PADS.estilo = {
    limites: [0.22, 0.78, 0.15, 0.9],
    alMover: (x, y) => {
      e.posicion = y; e.posicion_x = x;
      const r = $("[data-k=posicion]"); if (r) { r.value = y; const h = r.closest("div").querySelector(".hint"); if (h) h.textContent = `${Math.round(y * 100)}%`; }
    },
  };
  return `<div class="field-label">Posición en pantalla <span class="hint">arrástralo: altura y lado</span></div>
    <div class="pad-caja">${padHtml("estilo", { x: e.posicion_x ?? 0.5, y: e.posicion ?? 0.72, ancla: "abajo", ancho: "7.5rem",
      contenido: `<span class="pad-sub" style="color:${esc(e.color || "#fff")}">ASÍ SE <b style="color:${esc(e.resalte || "#2BFF7A")}">VEN</b></span>` })}
    <p class="small muted" style="margin:0">Arriba, en el medio, abajo o a un lado: así quedan en todos los clips con este estilo.</p></div>`;
}
// si mueves el control «Altura en pantalla», la muestra se mueve también
document.addEventListener("input", (ev) => {
  if (!ev.target.matches("[data-k=posicion]")) return;
  const it = $('[data-pad="estilo"] .pad-item'); if (it) it.style.top = `${Number(ev.target.value) * 100}%`;
});

// marca de agua: arrastrar la imagen o el texto en la vista previa
function aguaManual(img, x, y) {
  Object.assign(img.style, { left: `${x * 100}%`, top: `${y * 100}%`, right: "auto", bottom: "auto", transform: "translate(-50%,-50%)" });
}
function vistaAguaTexto() {
  const t = $("#agua-txt"); if (!t) return;
  const a = S.ajustes; t.hidden = !a.marca_agua;
  if (t.textContent !== (a.marca_agua || "")) t.textContent = a.marca_agua || "";      // sin cambios no se toca (evita un bucle con el observador)
  if (a.marca_agua_texto_pos === "manual") aguaManual(t, a.marca_agua_texto_x ?? 0.8, a.marca_agua_texto_y ?? 0.06);
  else Object.assign(t.style, { left: "auto", right: "5%", top: "6%", bottom: "auto", transform: "none" });
}
let aguaArr = null;
document.addEventListener("pointerdown", (ev) => {
  const prev = ev.target.closest("#agua-prev"); if (!prev) return;
  const el = ev.target.closest("#agua-txt") || ev.target.closest("#agua-prev img") || (S.ajustes.marca_agua_img ? $("#agua-prev img") : (S.ajustes.marca_agua ? $("#agua-txt") : null));
  if (!el) return;
  ev.preventDefault(); aguaArr = { el, prev, txt: el.id === "agua-txt" }; prev.setPointerCapture?.(ev.pointerId); aguaMover(ev);
});
document.addEventListener("pointermove", (ev) => { if (aguaArr) aguaMover(ev); });
document.addEventListener("pointerup", async () => {
  if (!aguaArr) return; const { txt } = aguaArr; aguaArr = null; const a = S.ajustes;
  const cambios = txt ? { marca_agua_texto_pos: "manual", marca_agua_texto_x: a.marca_agua_texto_x, marca_agua_texto_y: a.marca_agua_texto_y }
    : { marca_agua_pos: "manual", marca_agua_x: a.marca_agua_x, marca_agua_y: a.marca_agua_y };
  try { await api("/api/ajustes", { method: "PUT", body: cambios }); } catch (e) { toast(e.message, "err"); }
  if (txt && !$("[data-agua-txt-reset]")) { $("#aj-panel").innerHTML = panelAjuste("vender"); vistaAgua(); }
});
function aguaMover(ev) {
  const { el, prev, txt } = aguaArr; const r = prev.getBoundingClientRect();
  const x = +Math.min(Math.max((ev.clientX - r.left) / r.width, 0.03), 0.97).toFixed(3);
  const y = +Math.min(Math.max((ev.clientY - r.top) / r.height, 0.03), 0.97).toFixed(3);
  const a = S.ajustes;
  if (txt) { a.marca_agua_texto_pos = "manual"; a.marca_agua_texto_x = x; a.marca_agua_texto_y = y; }
  else { a.marca_agua_pos = "manual"; a.marca_agua_x = x; a.marca_agua_y = y; $$("[data-agua-pos]").forEach((b) => b.classList.toggle("on", b.dataset.aguaPos === "manual")); }
  aguaManual(el, x, y);
}
document.addEventListener("input", (ev) => { if (ev.target.matches("[data-aj=marca_agua]")) { S.ajustes.marca_agua = ev.target.value; vistaAguaTexto(); } });
document.addEventListener("click", async (ev) => {
  if (!ev.target.closest("[data-agua-txt-reset]")) return;
  S.ajustes.marca_agua_texto_pos = "sup-der"; await api("/api/ajustes", { method: "PUT", body: { marca_agua_texto_pos: "sup-der" } });
  $("#aj-panel").innerHTML = panelAjuste("vender"); vistaAgua();
});
