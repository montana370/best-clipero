// ====================================================================== Mi cámara mientras veo el live (y dentro de los clips)
// En la página del proyecto (live o video): enciendes tu cámara, eliges dónde va en los clips y la forma, y mientras
// ves la transmisión se graba en pedazos que se suben solos. Cada clip que sale lleva tu cámara de ese momento.
"use strict";

const CV = { pid: "", cfg: null, on: false, sid: "", stream: null, rec: null, n: 0, t0: 0, muestras: [], tMuestra: null, tEnvio: null, tTrozo: null, tEstado: null, estado: null, subiendo: 0 };
const CV_FORMAS = [["circulo", "Círculo", 1], ["cuadrada", "Cuadrada", 1], ["vertical", "Vertical", 3 / 4], ["ancha-redondeada", "Ancha", 16 / 9], ["ancha", "Ancha recta", 16 / 9]];
const CV_LUGARES = [["Abajo der.", 0.78, 0.8], ["Abajo izq.", 0.22, 0.8], ["Arriba der.", 0.78, 0.2], ["Arriba izq.", 0.22, 0.2], ["Centro abajo", 0.5, 0.78]];
const _cvAspecto = (fmt) => { const [a, b] = String(fmt || "9:16").split(":").map(Number); return a && b ? a / b : 9 / 16; };

function cvProporcion() { return (CV_FORMAS.find((f) => f[0] === CV.cfg.forma) || CV_FORMAS[0])[2]; }
function cvAltoNorm() { const fa = _cvAspecto(S.proy?.opciones?.formato); return (CV.cfg.tam / cvProporcion()) * fa; }   // alto de la cámara / alto del clip
function cvLimites() { const w = CV.cfg.tam, h = Math.min(1, cvAltoNorm()); return [w / 2, 1 - w / 2, h / 2, 1 - h / 2]; }

async function cvMontar() {
  const pl = $("#player"); if (!pl || $("#camvivo") || S.ruta !== "proyecto" || !S.proy) return;
  const p = S.proy;
  if (!(p.grabando || ((p.tipo === "video" || p.tipo === "live") && !p.fuente_borrada && p.estado !== "error"))) return;
  if (CV.pid !== p.id) { if (CV.on) await cvApagar(); CV.pid = p.id; CV.cfg = null; CV.estado = null; }
  const sec = document.createElement("section"); sec.className = "cv"; sec.id = "camvivo";
  pl.closest(".card").appendChild(sec);          // dentro de la tarjeta del video: la página queda igual
  if (!CV.cfg) { try { const d = await api(`/api/proyectos/${p.id}/camvivo`); CV.cfg = d.config; CV.estado = d; } catch { return sec.remove(); } }
  cvPintar();
}
function cvPintar() {
  const el = $("#camvivo"); if (!el || !CV.cfg) return;
  const c = CV.cfg, p = S.proy, enVivo = !!p?.grabando;
  const cob = CV.estado?.cobertura || [];
  const seg = (CV.estado?.sesiones || []).reduce((s, x) => s + x.segundos, 0);
  const h = cvAltoNorm();
  PADS.camvivo = {
    limites: cvLimites(),
    alMover: (x, y) => { c.x = x; c.y = y; },
    alSoltar: () => cvGuardar(),
  };
  const radio = c.forma === "circulo" ? "50%" : c.forma === "ancha" ? "4px" : "14%";
  el.innerHTML = `<div class="cv-cab"><h3 class="card-title" style="margin:0">${ico("video")} Mi cámara ${enVivo ? "en el live" : "en este video"}</h3>
      ${CV.on ? `<span class="cv-rec"><span class="cw-punto"></span> Grabando tu cámara · ${fmtDur((performance.now() - CV.t0) / 1000)}</span><button class="btn sm peligro" data-cv="apagar">${ico("x")} Apagar cámara</button>`
        : `<button class="btn primario" data-cv="encender">${ico("video")} Encender mi cámara</button>`}</div>
    <p class="muted small" style="margin:.4rem 0 .9rem">${enVivo ? "Mira el live aquí arriba con tu cámara encendida: cada clip que saques (automático o con «Últimos 30 s / 1 min / 2 min») lleva tu cámara y tu voz de ese mismo momento."
      : "Dale play al video aquí arriba y reacciona: los clips de las partes que viste con la cámara encendida la llevan (usa «Poner mi cámara en los clips» al terminar)."}</p>
    <div class="cv-grid">
      <div><div class="pad-pos cv-pad" data-pad="camvivo" style="aspect-ratio:${String(p?.opciones?.formato || "9:16").replace(":", " / ")};background-image:url('/api/proyectos/${p.id}/archivo/portada.jpg')">
          <div class="pad-item centro" style="left:${c.x * 100}%;top:${c.y * 100}%;width:${c.tam * 100}%">
            <div class="cv-box" style="aspect-ratio:${cvProporcion()};border-radius:${radio};border:${Math.max(0, c.borde) * 0.25}px solid ${c.borde > 0 ? esc(c.borde_color) : "transparent"}">
              <video id="cv-video" autoplay muted playsinline style="transform:${c.espejo ? "scaleX(-1)" : "none"}"></video>${CV.on ? "" : `<span>Tu cámara</span>`}</div></div>
          <span class="pad-guia"></span></div>
        <p class="small muted" style="text-align:center;margin:.4rem 0 0">✋ Arrástrala a donde quieras</p></div>
      <div class="cv-ctrl">
        <div class="field-label">Forma</div><div class="chips">${CV_FORMAS.map(([v, t]) => `<button class="chip ${c.forma === v ? "on" : ""}" data-cv-forma="${v}">${t}</button>`).join("")}</div>
        <div class="field-label" style="margin-top:.7rem">Lugar</div><div class="chips">${CV_LUGARES.map(([t]) => `<button class="chip" data-cv-lugar="${t}">${t}</button>`).join("")}<button class="chip" data-cv-lugar="ancho">Abajo a lo ancho</button></div>
        <div class="form-grid" style="margin-top:.7rem">
          <div><div class="field-label">Tamaño <span class="hint" id="cv-tam">${Math.round(c.tam * 100)}%</span></div><input type="range" min="0.15" max="1" step="0.01" data-cv-k="tam" value="${c.tam}" style="width:100%"></div>
          <div><div class="field-label">Borde <span class="hint">${c.borde}</span></div><div class="row" style="gap:.4rem"><input type="range" min="0" max="20" step="1" data-cv-k="borde" value="${c.borde}" style="flex:1"><input type="color" data-cv-k="borde_color" value="${esc(c.borde_color)}" style="width:2.2rem;height:1.8rem;border:0;background:none"></div></div>
          <div><div class="field-label">Volumen de tu voz <span class="hint">${Math.round(c.vol_voz * 100)}%</span></div><input type="range" min="0" max="2" step="0.05" data-cv-k="vol_voz" value="${c.vol_voz}" style="width:100%"></div></div>
        <div class="row wrap" style="gap:1.1rem;margin-top:.8rem">
          <label class="switch"><input type="checkbox" data-cv-k="incluir" ${c.incluir ? "checked" : ""}>Poner mi cámara en los clips</label>
          <label class="switch"><input type="checkbox" data-cv-k="voz" ${c.voz ? "checked" : ""}>Mi voz en los clips</label>
          <label class="switch"><input type="checkbox" data-cv-k="espejo" ${c.espejo ? "checked" : ""}>Modo espejo</label></div>
        ${seg > 0 ? `<div class="aviso" style="margin-top:.9rem">${ico("check")} Tu cámara tiene ${fmtDur(seg)} grabados en ${cob.length} parte(s) de ${enVivo ? "este live" : "este video"}.
          <button class="btn sm" data-cv="aplicar" style="margin-left:.4rem">${ico("redo")} Poner mi cámara en los clips ya hechos</button></div>` : ""}
        <p class="note">Usa audífonos para que tu micrófono no grabe el sonido del ${enVivo ? "live" : "video"} otra vez. Si mueves o cambias la cámara, los clips nuevos salen así; para los ya hechos usa «Poner mi cámara en los clips ya hechos».</p>
      </div></div>`;
  const v = $("#cv-video"); if (v && CV.stream) { v.srcObject = new MediaStream(CV.stream.getVideoTracks()); v.play().catch(() => {}); }
}
let _tCv = null;
function cvGuardar() { clearTimeout(_tCv); _tCv = setTimeout(() => api(`/api/proyectos/${CV.pid}/camvivo`, { method: "PUT", body: CV.cfg }).then((c) => { CV.cfg = c; }).catch((e) => toast(e.message, "err")), 300); }

// ---------------------------------------------------------------- grabar en pedazos + marcas de sincronía
function cvMime() { return ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm", "video/mp4"].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || ""; }
async function cvEncender() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("Tu navegador no permite usar la cámara aquí (abre Clipora con https o en este equipo)", "err");
  try {
    CV.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) { return toast(e.name === "NotAllowedError" ? "Permite la cámara y el micrófono en tu navegador" : `No se pudo abrir la cámara: ${e.message}`, "err"); }
  try { CV.sid = (await api(`/api/proyectos/${CV.pid}/camvivo/sesion`, { method: "POST" })).id; }
  catch (e) { CV.stream.getTracks().forEach((t) => t.stop()); CV.stream = null; return toast(e.message, "err"); }
  CV.on = true; CV.n = 0; CV.muestras = []; CV.t0 = performance.now();
  cvTrozo();
  CV.tMuestra = setInterval(cvMuestra, 1000);
  CV.tEnvio = setInterval(cvEnviarMuestras, 4000);
  CV.tEstado = setInterval(cvRefrescar, 5000);
  const vid = $("#vid"); if (vid && vid.paused) vid.play().catch(() => {});
  cvPintar(); toast("Cámara encendida: ya se está grabando junto con lo que ves");
}
function cvTrozo() {
  if (!CV.on || !CV.stream) return;
  const ini = (performance.now() - CV.t0) / 1000, n = CV.n++, partes = [], mime = cvMime();
  let r; try { r = new MediaRecorder(CV.stream, { mimeType: mime || undefined, videoBitsPerSecond: 2.5e6, audioBitsPerSecond: 128e3 }); } catch (e) { toast(`No se pudo grabar la cámara: ${e.message}`, "err"); return; }
  r.ondataavailable = (e) => { if (e.data?.size) partes.push(e.data); };
  r.onstop = () => cvSubir(n, ini, new Blob(partes, { type: (mime || "video/webm").split(";")[0] }));
  r.start(1000); CV.rec = r;
  CV.tTrozo = setTimeout(() => { if (r.state !== "inactive") r.stop(); cvTrozo(); }, 20000);
}
async function cvSubir(n, ini, blob, intento = 0) {
  if (!blob.size) return;
  CV.subiendo++;
  try {
    const r = await fetch(`/api/proyectos/${CV.pid}/camvivo/${CV.sid}/pedazo?n=${n}&ini=${ini.toFixed(3)}`, { method: "POST", body: blob });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    if (intento < 3) setTimeout(() => cvSubir(n, ini, blob, intento + 1), 2000 * (intento + 1));
    else toast(`Se perdió un pedazo de tu cámara (${e.message})`, "err");
  } finally { CV.subiendo--; }
}
function cvMuestra() {
  const v = $("#vid");
  if (!CV.on || !v || v.paused || v.seeking || v.readyState < 2) return;
  CV.muestras.push([+v.currentTime.toFixed(3), +((performance.now() - CV.t0) / 1000).toFixed(3)]);
  const r = $(".cv-rec"); if (r) r.lastChild.textContent = ` Grabando tu cámara · ${fmtDur((performance.now() - CV.t0) / 1000)}`;
}
async function cvEnviarMuestras() {
  if (!CV.muestras.length || !CV.sid) return;
  const lote = CV.muestras.splice(0);
  try { await api(`/api/proyectos/${CV.pid}/camvivo/${CV.sid}/sync`, { method: "POST", body: { muestras: lote } }); }
  catch { CV.muestras.unshift(...lote); }
}
async function cvRefrescar() { try { CV.estado = await api(`/api/proyectos/${CV.pid}/camvivo`); } catch { /* */ } }
async function cvApagar() {
  CV.on = false;
  clearTimeout(CV.tTrozo); clearInterval(CV.tMuestra); clearInterval(CV.tEnvio); clearInterval(CV.tEstado);
  if (CV.rec && CV.rec.state !== "inactive") CV.rec.stop();
  await cvEnviarMuestras();
  CV.stream?.getTracks().forEach((t) => t.stop()); CV.stream = null;
  await cvRefrescar(); cvPintar();
}

// ---------------------------------------------------------------- eventos
document.addEventListener("click", async (ev) => {
  const t = ev.target; if (!t.closest("#camvivo")) return;
  const b = t.closest("[data-cv]");
  if (b?.dataset.cv === "encender") { b.disabled = true; await cvEncender(); return; }
  if (b?.dataset.cv === "apagar") { await cvApagar(); toast("Cámara apagada. Los clips de lo que viste con ella la llevan."); return; }
  if (b?.dataset.cv === "aplicar") {
    b.disabled = true;
    try { const r = await api(`/api/proyectos/${CV.pid}/camvivo/aplicar`, { method: "POST" }); toast(r.n ? `Poniendo tu cámara en ${r.n} clip(s)…` : "Ningún clip coincide con las partes donde tenías la cámara"); }
    catch (e) { toast(e.message, "err"); } b.disabled = false; return;
  }
  const f = t.closest("[data-cv-forma]"); if (f) { CV.cfg.forma = f.dataset.cvForma; cvAjustarDentro(); cvGuardar(); cvPintar(); return; }
  const l = t.closest("[data-cv-lugar]");
  if (l) {
    if (l.dataset.cvLugar === "ancho") { Object.assign(CV.cfg, { forma: "ancha", tam: 1, x: 0.5 }); CV.cfg.y = 1 - Math.min(1, cvAltoNorm()) / 2; }
    else { const [, x, y] = CV_LUGARES.find((z) => z[0] === l.dataset.cvLugar); Object.assign(CV.cfg, { x, y }); cvAjustarDentro(); }
    cvGuardar(); cvPintar(); return;
  }
});
function cvAjustarDentro() {
  const [x0, x1, y0, y1] = cvLimites();
  CV.cfg.x = Math.min(Math.max(CV.cfg.x, x0), Math.max(x0, x1)); CV.cfg.y = Math.min(Math.max(CV.cfg.y, y0), Math.max(y0, y1));
}
document.addEventListener("input", (ev) => {
  const t = ev.target; if (!t.dataset.cvK || !CV.cfg) return;
  const k = t.dataset.cvK; CV.cfg[k] = t.type === "checkbox" ? t.checked : t.type === "color" ? t.value : Number(t.value);
  const h = t.closest("div")?.parentElement?.querySelector(".hint");
  if (h && k === "tam") h.textContent = `${Math.round(CV.cfg.tam * 100)}%`;
  if (h && k === "vol_voz") h.textContent = `${Math.round(CV.cfg.vol_voz * 100)}%`;
  if (h && k === "borde") h.textContent = CV.cfg.borde;
  if (["tam", "borde", "borde_color", "espejo"].includes(k)) {
    if (k === "tam") cvAjustarDentro();
    const it = $('[data-pad="camvivo"] .pad-item'), box = $(".cv-box"), vid = $("#cv-video");
    if (it) { it.style.width = `${CV.cfg.tam * 100}%`; it.style.left = `${CV.cfg.x * 100}%`; it.style.top = `${CV.cfg.y * 100}%`; }
    if (box) box.style.border = `${Math.max(0, CV.cfg.borde) * 0.25}px solid ${CV.cfg.borde > 0 ? CV.cfg.borde_color : "transparent"}`;
    if (vid) vid.style.transform = CV.cfg.espejo ? "scaleX(-1)" : "none";
    if (PADS.camvivo) PADS.camvivo.limites = cvLimites();
  }
  cvGuardar();
});
// el bloque aparece solo en la página del proyecto; si te vas, la cámara se apaga (y lo grabado queda guardado)
new MutationObserver(() => { if (S.ruta === "proyecto" && $("#player") && !$("#camvivo")) cvMontar(); }).observe(document.body, { childList: true, subtree: true });
window.addEventListener("hashchange", () => { if (CV.on && !location.hash.startsWith(`#/proyecto/${CV.pid}`)) { cvApagar(); toast("Saliste del proyecto: se apagó tu cámara (lo grabado quedó guardado)"); } });
window.addEventListener("beforeunload", (e) => { if (CV.on) { e.preventDefault(); e.returnValue = ""; } });
