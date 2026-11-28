// ====================================================================== Cámara web: podcast, gameplay, reacción, pantalla dividida…
// El navegador compone en un lienzo tu cámara + el contenido (un live o video de Clipora, un video de tu equipo,
// tu pantalla o un juego, u otra cámara) en el diseño que elijas. Lo que ves es exactamente lo que se graba.
"use strict";

const CW_FORMATOS = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080], "4:5": [1080, 1350], "3:4": [1080, 1440],
  "4:3": [1440, 1080], "21:9": [2520, 1080] };
// resolución = lado corto del video; Mbps de referencia a 30 fps
const CW_CALIDADES = [[480, "480p", 2.5], [720, "720p HD", 5], [1080, "1080p Full HD", 9], [1440, "1440p 2K", 16], [2160, "2160p 4K", 30]];
const CW_FPS = [24, 30, 60];
const CW_CAM_FUENTES = [["webcam", "Cámara web", "video"], ["imagen", "Imagen o GIF", "layers"], ["video", "Video", "film"], ["avatar", "Avatar animado", "sparkle"]];
const CW_AVATARES = ["😎", "🤖", "👽", "🐱", "🦊", "🐸", "👻", "🔥", "🎮", "🎙️", "😈", "🐼"];
const CW_NOMBRES = { cont: "Contenido", cam: "Tu cámara" };
const CW = {
  fmt: "9:16", calidad: 720, diseno: "dividida-arriba", sel: "cam", espejo: true, oir: true,
  vol: { mic: 1, cont: 0.8 }, fondo: { tipo: "desenfoque", color: "#120d0f" }, fps: 30,
  camFuente: "webcam", reaccionar: true, camSonido: false, avatar: { emoji: "😎", color: "#FF8A1F" },
  camMedia: {}, nivel: 0, avatarCv: null,
  capas: [], fuente: "ninguna", proyecto: "", camId: "", micId: "", cam2Id: "",
  canvas: null, ctx: null, mini: null, camEl: null, contEl: null, streams: {}, hls: null,
  audio: null, rec: null, chunks: [], t0: 0, pausa: 0, tPausa: 0, ticker: null, timerUi: null, ultimo: null,
};

// ---------------------------------------------------------------- diseños
function cwCuadro(fmt, w) { const [W, H] = CW_FORMATOS[fmt]; return w * W / H; }      // alto para que se vea cuadrado
function cwCapa(id, x, y, w, h, extra = {}) {
  return { id, x, y, w, h, forma: "rect", borde: 0, borde_color: "#ffffff", zoom: 1, px: 0.5, py: 0.5, visible: true, ...extra };
}
const CW_DISENOS = [
  { id: "dividida-arriba", nombre: "Dividida: contenido arriba", grupo: "Pantalla dividida", fn: (f, v) => v
    ? [cwCapa("cont", 0, 0, 1, 0.5), cwCapa("cam", 0, 0.5, 1, 0.5)] : [cwCapa("cont", 0, 0, 0.5, 1), cwCapa("cam", 0.5, 0, 0.5, 1)] },
  { id: "dividida-abajo", nombre: "Dividida: cámara arriba", grupo: "Pantalla dividida", fn: (f, v) => v
    ? [cwCapa("cam", 0, 0, 1, 0.5), cwCapa("cont", 0, 0.5, 1, 0.5)] : [cwCapa("cam", 0, 0, 0.5, 1), cwCapa("cont", 0.5, 0, 0.5, 1)] },
  { id: "gameplay", nombre: "Gameplay: juego arriba", grupo: "Gameplay", fn: (f, v) => v
    ? [cwCapa("cont", 0, 0, 1, 0.64), cwCapa("cam", 0, 0.64, 1, 0.36)]
    : [cwCapa("cont", 0, 0, 1, 1), cwCapa("cam", 0.72, 0.62, 0.25, 0.33, { forma: "redondeado", borde: 6, borde_color: "#FFB020" })] },
  { id: "gameplay-esquina", nombre: "Gameplay: cámara redonda", grupo: "Gameplay", fn: (f) => {
    const w = f === "16:9" ? 0.2 : 0.38; const h = cwCuadro(f, w);
    return [cwCapa("cont", 0, 0, 1, 1), cwCapa("cam", 0.04, 1 - h - 0.04, w, h, { forma: "circulo", borde: 8, borde_color: "#FFB020" })]; } },
  { id: "reaccion", nombre: "Reacción: tu cara en la esquina", grupo: "Reacción", fn: (f, v) => {
    const w = v ? 0.42 : 0.26; const h = w * (CW_FORMATOS[f][0] / CW_FORMATOS[f][1]) * (v ? 1.25 : 0.75);
    return [cwCapa("cont", 0, 0, 1, 1), cwCapa("cam", 1 - w - 0.04, 0.04, w, h, { forma: "redondeado", borde: 6 })]; } },
  { id: "reaccion-grande", nombre: "Reacción: tú grande, video en ventana", grupo: "Reacción", fn: (f, v) => {
    const w = v ? 0.62 : 0.4; const h = w * (CW_FORMATOS[f][0] / CW_FORMATOS[f][1]) * 9 / 16;
    return [cwCapa("cam", 0, 0, 1, 1), cwCapa("cont", 0.5 - w / 2, 0.05, w, h, { forma: "redondeado", borde: 6 })]; } },
  { id: "podcast", nombre: "Podcast: dos personas", grupo: "Podcast", fn: (f, v) => v
    ? [cwCapa("cam", 0, 0, 1, 0.5), cwCapa("cont", 0, 0.5, 1, 0.5)] : [cwCapa("cam", 0, 0, 0.5, 1), cwCapa("cont", 0.5, 0, 0.5, 1)] },
  { id: "podcast-tarjetas", nombre: "Podcast: tarjetas con fondo", grupo: "Podcast", fn: (f, v) => {
    const o = { forma: "redondeado", borde: 4, borde_color: "#ffffff" };
    return v ? [cwCapa("cam", 0.05, 0.08, 0.9, 0.4, o), cwCapa("cont", 0.05, 0.52, 0.9, 0.4, o)]
      : [cwCapa("cam", 0.04, 0.14, 0.45, 0.72, o), cwCapa("cont", 0.51, 0.14, 0.45, 0.72, o)]; } },
  { id: "pip", nombre: "Contenido completo + cámara", grupo: "Más formas", fn: (f, v) => {
    const w = v ? 0.36 : 0.24; const h = w * (CW_FORMATOS[f][0] / CW_FORMATOS[f][1]) * (v ? 1.3 : 0.75);
    return [cwCapa("cont", 0, 0, 1, 1), cwCapa("cam", 1 - w - 0.04, 1 - h - 0.06, w, h, { forma: "redondeado", borde: 4 })]; } },
  { id: "centro", nombre: "Contenido al centro, cámara abajo", grupo: "Más formas", fn: (f, v) => v
    ? [cwCapa("cont", 0, 0.2, 1, 0.42), cwCapa("cam", 0.5 - 0.21, 0.66, 0.42, cwCuadro(f, 0.42), { forma: "circulo", borde: 6 })]
    : [cwCapa("cont", 0.05, 0.08, 0.62, 0.84, { forma: "redondeado" }), cwCapa("cam", 0.7, 0.25, 0.27, cwCuadro(f, 0.27), { forma: "circulo", borde: 6 })] },
  { id: "solo-camara", nombre: "Solo cámara", grupo: "Más formas", fn: () => [cwCapa("cont", 0, 0, 1, 1, { visible: false }), cwCapa("cam", 0, 0, 1, 1)] },
];
const CW_FUENTES = [["ninguna", "Nada (solo cámara)", "face"], ["pantalla", "Mi pantalla o juego", "game"], ["archivo", "Video de mi equipo", "upload"],
  ["proyecto", "Live o video de Clipora", "live"], ["camara2", "Otra cámara (invitado)", "users"]];

function cwVertical() { const [W, H] = CW_FORMATOS[CW.fmt]; return W <= H; }
function cwAplicarDiseno(id, guardado) {
  if (guardado) { CW.fmt = guardado.fmt || CW.fmt; CW.capas = JSON.parse(JSON.stringify(guardado.capas)); CW.fondo = { ...CW.fondo, ...(guardado.fondo || {}) }; CW.diseno = guardado.id; }
  else { const d = CW_DISENOS.find((x) => x.id === id) || CW_DISENOS[0]; CW.diseno = d.id; CW.capas = d.fn(CW.fmt, cwVertical()); }
  if (!CW.capas.some((c) => c.id === CW.sel && c.visible)) CW.sel = CW.capas.find((c) => c.visible)?.id || "cam";
  cwGuardarLocal();
}
function cwGuardarLocal() {
  try { localStorage.setItem("clipora-camweb", JSON.stringify({ fmt: CW.fmt, calidad: CW.calidad, fps: CW.fps, diseno: CW.diseno, capas: CW.capas, fondo: CW.fondo, espejo: CW.espejo, vol: CW.vol, oir: CW.oir,
    camFuente: CW.camFuente === "webcam" || CW.camFuente === "avatar" ? CW.camFuente : "webcam", reaccionar: CW.reaccionar, camSonido: CW.camSonido, avatar: CW.avatar })); } catch { /* sin almacenamiento */ }
}
function cwCargarLocal() {
  try { const d = JSON.parse(localStorage.getItem("clipora-camweb") || "null"); if (d && d.capas?.length) Object.assign(CW, d); } catch { /* */ }
  if (!CW_FORMATOS[CW.fmt]) CW.fmt = "9:16";
  if (!CW_CALIDADES.some(([q]) => q === CW.calidad)) CW.calidad = 720;
  if (!CW.capas.length) cwAplicarDiseno(CW.diseno);
}

// ---------------------------------------------------------------- dibujo
function cwTamano() { const [W, H] = CW_FORMATOS[CW.fmt]; const k = CW.calidad / Math.min(W, H); return [Math.round(W * k / 2) * 2, Math.round(H * k / 2) * 2]; }
function cwFuenteDe(id) {
  if (id === "cam" && CW.camFuente !== "webcam") return cwFuenteCamAlt();
  const el = id === "cam" ? CW.camEl : CW.contEl;
  if (!el) return null;
  const w = el.videoWidth, h = el.videoHeight;
  return w && h && el.readyState >= 2 ? { el, w, h } : null;
}
function cwRuta(ctx, x, y, w, h, forma) {
  ctx.beginPath();
  if (forma === "circulo") ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (forma === "redondeado") { const r = Math.min(w, h) * 0.09; ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
  else ctx.rect(x, y, w, h);
}
function cwCubrir(ctx, f, x, y, w, h, zoom = 1, px = 0.5, py = 0.5, espejo = false) {
  const s = Math.max(w / f.w, h / f.h) * zoom, dw = f.w * s, dh = f.h * s;
  const dx = x + (w - dw) * px, dy = y + (h - dh) * py;
  if (espejo) { ctx.save(); ctx.translate(x * 2 + w, 0); ctx.scale(-1, 1); ctx.drawImage(f.el, x * 2 + w - dx - dw, dy, dw, dh); ctx.restore(); }
  else ctx.drawImage(f.el, dx, dy, dw, dh);
}
function cwDibujar() {
  const cv = CW.canvas; if (!cv) return;
  cwMedirVoz();
  const [W, H] = cwTamano();
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const ctx = CW.ctx; const esc_ = W / 1080;
  // fondo
  const base = cwFuenteDe("cont") || cwFuenteDe("cam");
  if (CW.fondo.tipo === "desenfoque" && base) {
    const mc = CW.mini; mc.width = 32; mc.height = Math.max(18, Math.round(32 * H / W));
    const m = mc.getContext("2d"); cwCubrir(m, base, 0, 0, mc.width, mc.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(mc, 0, 0, W, H); ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(0, 0, W, H);
  } else if (CW.fondo.tipo === "degradado") {
    const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, CW.fondo.color || "#120d0f"); g.addColorStop(1, "#000"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else { ctx.fillStyle = CW.fondo.color || "#120d0f"; ctx.fillRect(0, 0, W, H); }
  // capas (la última va encima)
  for (const c of CW.capas) {
    if (!c.visible) continue;
    const x = c.x * W, y = c.y * H, w = c.w * W, h = c.h * H;
    const f = cwFuenteDe(c.id);
    ctx.save(); cwRuta(ctx, x, y, w, h, c.forma); ctx.clip();
    if (f) cwAplicarColor(ctx, c);
    const rebota = c.id === "cam" && CW.reaccionar && (CW.camFuente === "imagen" || CW.camFuente === "avatar");
    if (f && rebota) { ctx.translate(0, -CW.nivel * h * 0.06); cwCubrir(ctx, f, x, y, w, h, c.zoom * (1 + CW.nivel * 0.07), c.px, c.py); }
    else if (f) cwCubrir(ctx, f, x, y, w, h, c.zoom, c.px, c.py, c.id === "cam" && CW.camFuente === "webcam" && CW.espejo);
    else if (!CW.rec) {
      ctx.fillStyle = c.id === "cam" ? "#2a1d12" : "#141a26"; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.font = `600 ${Math.max(18, 34 * esc_)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(c.id === "cam" ? cwTextoCamara() : cwTextoContenido(), x + w / 2, y + h / 2);
    } else { ctx.fillStyle = "#000"; ctx.fillRect(x, y, w, h); }
    ctx.restore();
    if (c.borde > 0) { ctx.save(); cwRuta(ctx, x, y, w, h, c.forma); ctx.lineWidth = c.borde * esc_; ctx.strokeStyle = c.borde_color; ctx.stroke(); ctx.restore(); }
  }
}
function cwTextoContenido() {
  return { ninguna: "Elige el contenido", pantalla: "Comparte tu pantalla", archivo: "Elige un video", proyecto: "Elige un live o video", camara2: "Elige la otra cámara" }[CW.fuente] || "Contenido";
}
// Reloj en un Worker: sigue dibujando aunque cambies de pestaña o estés en el juego (requestAnimationFrame se detiene).
function cwArrancarReloj() {
  if (CW.ticker) return;
  // el reloj espera a que se termine de dibujar cada cuadro: si la computadora va lenta se saltan cuadros, nunca se traba
  const url = URL.createObjectURL(new Blob(["let t=null,ocupado=false;onmessage=e=>{if(e.data==='ok'){ocupado=false;return}clearInterval(t);ocupado=false;if(e.data>0)t=setInterval(()=>{if(!ocupado){ocupado=true;postMessage(0)}},e.data)}"], { type: "text/javascript" }));
  CW.ticker = new Worker(url);
  CW.ticker.onmessage = () => { try { cwDibujar(); } catch (e) { console.warn(e); } CW.ticker?.postMessage("ok"); };
  CW.ticker.postMessage(1000 / (CW.fps || 30));
}
function cwPararReloj() { if (CW.ticker) { CW.ticker.postMessage(0); CW.ticker.terminate(); CW.ticker = null; } }

// ---------------------------------------------------------------- fuentes
function cwVideo(muted) { const v = document.createElement("video"); v.playsInline = true; v.muted = muted; v.autoplay = true; $("#cw-ocultos")?.appendChild(v) || document.body.appendChild(v); return v; }
function cwAudio() {
  if (!CW.audio) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const dest = ctx.createMediaStreamDestination();
    const mic = ctx.createGain(), cont = ctx.createGain(), oir = ctx.createGain();
    mic.connect(dest); cont.connect(dest); cont.connect(oir); oir.connect(ctx.destination);
    CW.audio = { ctx, dest, mic, cont, oir, micSrc: null, contSrc: null };
  }
  CW.audio.ctx.resume?.();
  CW.audio.mic.gain.value = CW.vol.mic; CW.audio.cont.gain.value = CW.vol.cont; CW.audio.oir.gain.value = CW.oir ? 1 : 0;
  return CW.audio;
}
function cwParar(clave) { const s = CW.streams[clave]; if (s) s.getTracks().forEach((t) => t.stop()); delete CW.streams[clave]; }
async function cwEncenderCamara() {
  if (!navigator.mediaDevices?.getUserMedia) return toast("Tu navegador no permite usar la cámara aquí (abre Clipora con https o en este equipo)", "err");
  try {
    cwParar("cam");
    const s = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: CW.camId ? { exact: CW.camId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, pan: true, tilt: true, zoom: true },
      audio: { deviceId: CW.micId ? { exact: CW.micId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    CW.streams.cam = s;
    if (!CW.camEl) CW.camEl = cwVideo(true);
    CW.camEl.srcObject = new MediaStream(s.getVideoTracks()); CW.camEl.play().catch(() => {});
    await cwRestaurarHardware();
    const A = cwAudio();
    if (A.micSrc) A.micSrc.disconnect();
    A.micSrc = s.getAudioTracks().length ? A.ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())) : null;
    if (A.micSrc) A.micSrc.connect(A.mic);
    await cwListarDispositivos();
    cwPintarPanel();
  } catch (e) { toast(e.name === "NotAllowedError" ? "Permite el uso de la cámara y el micrófono en tu navegador" : `No se pudo abrir la cámara: ${e.message}`, "err"); }
}
async function cwListarDispositivos() {
  try { const ds = await navigator.mediaDevices.enumerateDevices(); CW.dispositivos = ds; } catch { CW.dispositivos = []; }
}
function cwSoltarContenido() {
  cwParar("cont");
  if (CW.hls) { try { CW.hls.destroy(); } catch { /* */ } CW.hls = null; }
  if (CW.contEl) { try { CW.contEl.pause(); } catch { /* */ } if (CW.contEl.dataset.url) URL.revokeObjectURL(CW.contEl.dataset.url); CW.contEl.remove(); CW.contEl = null; }
  if (CW.audio?.contSrc) { CW.audio.contSrc.disconnect(); CW.audio.contSrc = null; }
}
function cwConectarAudioContenido(desdeStream) {
  const A = cwAudio();
  try {
    A.contSrc = desdeStream ? (desdeStream.getAudioTracks().length ? A.ctx.createMediaStreamSource(new MediaStream(desdeStream.getAudioTracks())) : null)
      : A.ctx.createMediaElementSource(CW.contEl);
    if (A.contSrc) A.contSrc.connect(A.cont);
  } catch (e) { console.warn("audio del contenido", e); }
}
async function cwElegirFuente(tipo) {
  CW.fuente = tipo; cwSoltarContenido();
  if (tipo === "pantalla") {
    if (!navigator.mediaDevices?.getDisplayMedia) { toast("Tu navegador no permite compartir la pantalla", "err"); CW.fuente = "ninguna"; return cwPintarPanel(); }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: true });
      CW.streams.cont = s; CW.contEl = cwVideo(true); CW.contEl.srcObject = new MediaStream(s.getVideoTracks()); CW.contEl.play().catch(() => {});
      cwConectarAudioContenido(s);
      s.getVideoTracks()[0].addEventListener("ended", () => { if (CW.fuente === "pantalla") { CW.fuente = "ninguna"; cwSoltarContenido(); cwPintarPanel(); } });
      if (!s.getAudioTracks().length) toast("Se comparte sin sonido. Para grabar el sonido del juego o de la pestaña, marca «Compartir audio».");
    } catch { CW.fuente = "ninguna"; }
  } else if (tipo === "camara2") {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: CW.cam2Id ? { exact: CW.cam2Id } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      CW.streams.cont = s; CW.contEl = cwVideo(true); CW.contEl.srcObject = s; CW.contEl.play().catch(() => {});
      await cwListarDispositivos();
    } catch (e) { toast(`No se pudo abrir la otra cámara: ${e.message}`, "err"); CW.fuente = "ninguna"; }
  }
  cwPintarPanel();
}
function cwCargarArchivo(file) {
  cwSoltarContenido(); CW.fuente = "archivo";
  CW.contEl = cwVideo(false); const url = URL.createObjectURL(file); CW.contEl.dataset.url = url; CW.contEl.autoplay = false; CW.contEl.preload = "auto"; CW.contEl.src = url;
  CW.contEl.dataset.nombre = file.name; cwConectarAudioContenido(); cwPintarPanel();
}
async function cwCargarProyecto(pid) {
  cwSoltarContenido(); CW.fuente = "proyecto"; CW.proyecto = pid; if (!pid) return cwPintarPanel();
  const p = S.proyectos.find((x) => x.id === pid);
  let v; try { v = await api(`/api/proyectos/${pid}/vista`); } catch (e) { toast(e.message, "err"); return cwPintarPanel(); }
  CW.contEl = cwVideo(false); CW.contEl.autoplay = !!p?.grabando; CW.contEl.crossOrigin = "anonymous";
  if (v.hls) CW.hls = crearHls(CW.contEl, v.url, !!p?.grabando, (m) => toast(`No se pudo reproducir el live aquí (${m})`, "err"));
  else CW.contEl.src = v.url;
  if (p?.grabando) { CW.contEl.muted = false; CW.contEl.play().catch(() => {}); }
  cwConectarAudioContenido(); cwPintarPanel();
}

// ---------------------------------------------------------------- grabación
function cwMime() {
  const ops = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"];
  return ops.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || "";
}
async function cwGrabar() {
  if (CW.rec) return;
  if (!window.MediaRecorder || !CW.canvas.captureStream) return toast("Tu navegador no puede grabar aquí. Usa Chrome, Edge o Firefox actualizados.", "err");
  if (CW.camFuente === "webcam" && !CW.streams.cam && CW.capas.find((c) => c.id === "cam")?.visible) { await cwEncenderCamara(); if (!CW.streams.cam) return; }
  if (CW.camFuente !== "webcam" && !CW.streams.mic && !CW.streams.cam) await cwEncenderMic(true);
  if (CW.camFuente === "video" && CW.camMedia.video?.paused) CW.camMedia.video.play().catch(() => {});
  const A = cwAudio();
  const cuenta = $("#cw-cuenta");
  for (const n of [3, 2, 1]) { if (cuenta) { cuenta.textContent = n; cuenta.hidden = false; } await new Promise((r) => setTimeout(r, 700)); }
  if (cuenta) cuenta.hidden = true;
  const stream = new MediaStream([...CW.canvas.captureStream(CW.fps || 30).getVideoTracks(), ...A.dest.stream.getAudioTracks()]);
  const mbps = (CW_CALIDADES.find(([q]) => q === CW.calidad) || CW_CALIDADES[1])[2] * ((CW.fps || 30) > 30 ? 1.5 : (CW.fps || 30) < 30 ? 0.85 : 1);
  const mime = cwMime();
  CW.chunks = [];
  try { CW.rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: Math.round(mbps * 1e6), audioBitsPerSecond: 160e3 }); }
  catch (e) { return toast(`No se pudo empezar a grabar: ${e.message}`, "err"); }
  CW.rec.ondataavailable = (e) => { if (e.data?.size) CW.chunks.push(e.data); };
  CW.rec.onstop = () => cwTerminado(mime);
  if (CW.contEl && CW.contEl.paused && (CW.fuente === "archivo" || CW.fuente === "proyecto")) CW.contEl.play().catch(() => {});
  CW.rec.start(1000); CW.t0 = Date.now(); CW.pausa = 0;
  clearInterval(CW.timerUi); CW.timerUi = setInterval(cwPintarRec, 500);
  cwPintarRec(); cwPintarCapas();
}
function cwPausar() {
  if (!CW.rec) return;
  if (CW.rec.state === "recording") { CW.rec.pause(); CW.tPausa = Date.now(); CW.contEl?.pause(); }
  else if (CW.rec.state === "paused") { CW.rec.resume(); CW.pausa += Date.now() - CW.tPausa; if (CW.fuente === "archivo" || CW.fuente === "proyecto") CW.contEl?.play().catch(() => {}); }
  cwPintarRec();
}
function cwDetener() { if (CW.rec && CW.rec.state !== "inactive") CW.rec.stop(); }
function cwSegundos() { if (!CW.rec) return 0; const fin = CW.rec.state === "paused" ? CW.tPausa : Date.now(); return Math.max(0, (fin - CW.t0 - CW.pausa) / 1000); }
function cwTerminado(mime) {
  const dur = cwSegundos();
  clearInterval(CW.timerUi); CW.rec = null; cwPintarRec(); cwPintarCapas();
  const tipo = (mime || "video/webm").split(";")[0];
  const blob = new Blob(CW.chunks, { type: tipo }); CW.chunks = [];
  if (!blob.size) return toast("La grabación quedó vacía", "err");
  const ext = tipo.includes("mp4") ? ".mp4" : ".webm";
  const url = URL.createObjectURL(blob);
  const nombre = `${(CW_DISENOS.find((d) => d.id === CW.diseno)?.nombre || "Cámara web").split(":")[0]} ${new Date().toLocaleString()}`;
  const m = modal(`<h3>${ico("video")} Tu grabación <span class="small muted" style="font-weight:500">${fmtDur(dur)}</span><button class="icon-btn" data-cerrar>${ico("x")}</button></h3>
    <video src="${url}" controls playsinline style="width:100%;max-height:55vh;border-radius:.8rem;background:#000"></video>
    <div class="field-label" style="margin-top:.9rem">Nombre</div><input class="input" id="cw-nombre" value="${esc(nombre)}">
    <div class="cw-subida" id="cw-subida" hidden><div class="barra"><i style="width:0%"></i></div><span class="small muted">Subiendo…</span></div>
    <div class="modal-pie" style="flex-wrap:wrap"><a class="btn" href="${url}" download="${esc(nombre)}${ext}">${ico("download")} Descargar</a>
      <button class="btn" data-cw-subir="guardar">${ico("disk")} Guardar en Clipora</button>
      <button class="btn primario" data-cw-subir="clips">${ico("scissors")} Guardar y sacar clips</button></div>`, { ancho: true });
  m.el.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-cw-subir]"); if (!b) return;
    $$("[data-cw-subir]", m.el).forEach((x) => { x.disabled = true; });
    cwSubir(blob, ext, $("#cw-nombre", m.el).value, b.dataset.cwSubir, m);
  });
}
function cwSubir(blob, ext, nombre, accion, m) {
  const fd = new FormData();
  fd.append("archivo", blob, `grabacion${ext}`); fd.append("nombre", nombre); fd.append("accion", accion); fd.append("diseno", CW.diseno); fd.append("fps", String(CW.fps || 30));
  const caja = $("#cw-subida", m.el); caja.hidden = false;
  const x = new XMLHttpRequest(); x.open("POST", "/api/camweb");
  x.upload.onprogress = (e) => { if (e.lengthComputable) { $("i", caja).style.width = `${Math.round(e.loaded / e.total * 100)}%`; $("span", caja).textContent = `Subiendo… ${Math.round(e.loaded / e.total * 100)}%`; } };
  x.onload = () => {
    if (x.status >= 400) { let d = ""; try { d = JSON.parse(x.responseText).detail; } catch { /* */ } toast(d || `Error ${x.status}`, "err"); $$("[data-cw-subir]", m.el).forEach((b) => { b.disabled = false; }); return; }
    m.cerrar(); toast(accion === "clips" ? "Guardada. Se convierte y después se sacan los clips (lo verás en Inicio)" : "Guardada en Clipora: se está convirtiendo a MP4"); cwPintarLista();
  };
  x.onerror = () => { toast("Se cortó la subida. Descarga la grabación para no perderla.", "err"); $$("[data-cw-subir]", m.el).forEach((b) => { b.disabled = false; }); };
  x.send(fd);
}

// ---------------------------------------------------------------- página
async function pgCamweb() {
  cwCargarLocal();
  try { await cargarProyectos(); } catch { /* */ }
  try { const d = await api("/api/camweb"); S.cwDisenos = d.disenos; S.cwGrab = d.grabaciones; } catch { S.cwDisenos = []; S.cwGrab = []; }
  if (!CW.canvas) { CW.canvas = document.createElement("canvas"); CW.canvas.className = "cw-lienzo"; CW.ctx = CW.canvas.getContext("2d"); CW.mini = document.createElement("canvas"); }
  $("#view").innerHTML = `<div class="page-head"><div><h1 class="h-hero" style="font-size:2rem">${ico("video")} Cámara web</h1>
    <p class="sub">Graba tu cámara junto a un live, un video, tu pantalla o un juego. Elige un diseño (podcast, gameplay, reacción, pantalla dividida…) y mueve o cambia el tamaño de cada parte con el mouse o el dedo.</p></div></div>
    <div class="cw-layout">
      <section class="card cw-escena">
        <div class="row wrap cw-sup"><div class="seg" id="cw-fmt">${Object.keys(CW_FORMATOS).map((f) => `<button data-cw-fmt="${f}" class="${CW.fmt === f ? "on" : ""}">${f}</button>`).join("")}</div>
          <select class="select input" id="cw-calidad" title="Resolución" style="width:auto;height:2.3rem;padding:0 2rem 0 .8rem">${CW_CALIDADES.map(([q, t]) => `<option value="${q}" ${CW.calidad === q ? "selected" : ""}>${t}</option>`).join("")}</select>
          <select class="select input" id="cw-fps" title="Cuadros por segundo" style="width:auto;height:2.3rem;padding:0 2rem 0 .8rem">${CW_FPS.map((f) => `<option value="${f}" ${CW.fps === f ? "selected" : ""}>${f} fps</option>`).join("")}</select>
          <span class="small muted" id="cw-res">${cwTamano().join(" × ")}</span>
          <button class="btn sm" data-cw="intercambiar" title="Cambia de lugar el contenido y tu cámara">⇅ Intercambiar</button></div>
        <div class="cw-marco"><div class="cw-stage" id="cw-stage"><div class="cw-capas" id="cw-capas"></div><div class="cw-cuenta" id="cw-cuenta" hidden>3</div></div></div>
        <div id="cw-media"></div>
        <div class="cw-rec" id="cw-rec"></div>
        <div id="cw-ocultos" class="cw-ocultos"></div>
      </section>
      <aside class="cw-panel" id="cw-panel"></aside>
    </div>
    <section class="card" style="margin-top:1.2rem"><h2 class="h2">${ico("film")} Tus grabaciones</h2><div id="cw-lista" class="cw-lista"></div></section>`;
  $("#cw-stage").prepend(CW.canvas);
  for (const el of [CW.camEl, CW.contEl]) if (el) $("#cw-ocultos").appendChild(el);
  cwAjustarEscena(); cwArrancarReloj(); cwPintarPanel(); cwPintarRec(); cwPintarLista();
}
function cwAjustarEscena() {
  const [W, H] = CW_FORMATOS[CW.fmt]; const st = $("#cw-stage"); if (!st) return;
  st.style.aspectRatio = `${W} / ${H}`; st.style.width = `min(100%, calc(66vh * ${W / H}))`;
  cwPintarCapas();
}
function cwPintarCapas() {
  const cont = $("#cw-capas"); if (!cont) return;
  cont.classList.toggle("grabando", !!CW.rec);
  cont.innerHTML = CW.capas.map((c, i) => !c.visible ? "" : `<div class="cw-capa ${CW.sel === c.id ? "sel" : ""} ${c.forma === "circulo" ? "redonda" : ""}" data-capa="${c.id}"
    style="left:${c.x * 100}%;top:${c.y * 100}%;width:${c.w * 100}%;height:${c.h * 100}%;z-index:${i + 1}">
    <span class="cw-etq">${CW_NOMBRES[c.id]}</span><span class="cw-asa" data-asa="${c.id}"></span></div>`).join("");
}
function cwPintarRec() {
  const el = $("#cw-rec"); const pill = $("#cw-pill");
  const r = CW.rec, t = fmtDur(cwSegundos());
  if (el) el.innerHTML = r ? `<span class="cw-punto ${r.state === "paused" ? "pausa" : ""}"></span><b class="mono">${t}</b>
      <button class="btn" data-cw="pausar">${r.state === "paused" ? `${ico("play")} Seguir` : `${ico("pause")} Pausa`}</button>
      <button class="btn peligro" data-cw="detener">■ Terminar</button>`
    : `<button class="btn primario cw-grabar" data-cw="grabar"><span class="cw-punto"></span> Grabar</button>
      <span class="small muted">${CW.streams.cam || CW.camFuente !== "webcam" ? "Cuenta 3, 2, 1 y empieza. Puedes cambiar de ventana o ir al juego: sigue grabando." : "Primero activa tu cámara (panel de la derecha)."}</span>`;
  if (r && !pill) { const a = document.createElement("a"); a.id = "cw-pill"; a.href = "#/camweb"; a.className = "cw-pill"; document.body.appendChild(a); }
  if (!r && pill) pill.remove();
  if (r) $("#cw-pill").innerHTML = `<span class="cw-punto"></span> Grabando ${t}`;
}
function cwOpcionesDisp(tipo, sel) {
  const ds = (CW.dispositivos || []).filter((d) => d.kind === tipo);
  return `<option value="">Predeterminada</option>${ds.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === sel ? "selected" : ""}>${esc(d.label || `${tipo === "audioinput" ? "Micrófono" : "Cámara"} ${i + 1}`)}</option>`).join("")}`;
}
function cwMiniatura(capas, fmt) {
  const [W, H] = CW_FORMATOS[fmt]; const k = 58 / Math.max(W, H); const w = W * k, h = H * k;
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="3" fill="#0c0a0b"/>${capas.filter((c) => c.visible).map((c) => {
    const x = c.x * w, y = c.y * h, cw = c.w * w, ch = c.h * h;
    const col = c.id === "cam" ? "#FFB020" : "#5b7cfa";
    return c.forma === "circulo" ? `<ellipse cx="${x + cw / 2}" cy="${y + ch / 2}" rx="${cw / 2}" ry="${ch / 2}" fill="${col}" stroke="#0c0a0b" stroke-width=".8"/>`
      : `<rect x="${x + 0.4}" y="${y + 0.4}" width="${Math.max(1, cw - 0.8)}" height="${Math.max(1, ch - 0.8)}" rx="${c.forma === "redondeado" ? 2 : 0.5}" fill="${col}" stroke="#0c0a0b" stroke-width=".8"/>`;
  }).join("")}</svg>`;
}
function cwPintarPanel() {
  const el = $("#cw-panel"); if (!el) return;
  const c = CW.capas.find((x) => x.id === CW.sel) || CW.capas[0];
  const grupos = [...new Set(CW_DISENOS.map((d) => d.grupo))];
  const proys = (S.proyectos || []).filter((p) => p.grabando || (p.tipo === "video" && !p.fuente_borrada && p.estado === "listo"));
  el.innerHTML = `
    <div class="card"><h3 class="card-title">${ico("face")} Tu cámara</h3>
      <div class="cw-fuentes" style="margin-bottom:.8rem">${CW_CAM_FUENTES.map(([v, t, i]) => `<button class="chip ${CW.camFuente === v ? "on" : ""}" data-cw-camf="${v}">${ico(i)} ${t}</button>`).join("")}</div>
      ${CW.camFuente !== "webcam" ? cwPanelCamAlt() : CW.streams.cam ? `<div class="form-grid"><div class="full"><div class="field-label">Cámara</div><select class="select input" data-cw-disp="camId">${cwOpcionesDisp("videoinput", CW.camId)}</select></div>
        <div class="full"><div class="field-label">Micrófono</div><select class="select input" data-cw-disp="micId">${cwOpcionesDisp("audioinput", CW.micId)}</select></div></div>
        <label class="switch" style="margin-top:.7rem"><input type="checkbox" data-cw-k="espejo" ${CW.espejo ? "checked" : ""}>Modo espejo</label>
        <button class="btn sm" data-cw="apagar-cam" style="margin-top:.6rem">${ico("x")} Apagar cámara</button>${cwPanelHardware()}`
      : `<button class="btn primario" data-cw="cam" style="width:100%">${ico("video")} Activar cámara y micrófono</button>
        <p class="note">El navegador te pedirá permiso. Nada sale de tu equipo hasta que guardes la grabación.</p>`}</div>
    <div class="card"><h3 class="card-title">${ico("layers")} Contenido</h3>
      <div class="cw-fuentes">${CW_FUENTES.map(([v, t, i]) => `<button class="chip ${CW.fuente === v ? "on" : ""}" data-cw-fuente="${v}">${ico(i)} ${t}</button>`).join("")}</div>
      ${CW.fuente === "archivo" ? `<label class="btn sm" style="margin-top:.6rem">${ico("upload")} ${CW.contEl?.dataset.nombre ? esc(CW.contEl.dataset.nombre) : "Elegir video"}<input type="file" accept="video/*" id="cw-file" hidden></label>` : ""}
      ${CW.fuente === "proyecto" ? `<select class="select input" id="cw-proy" style="margin-top:.6rem"><option value="">Elige…</option>${proys.map((p) => `<option value="${p.id}" ${CW.proyecto === p.id ? "selected" : ""}>${p.grabando ? "🔴 EN VIVO · " : ""}${esc(p.nombre)}</option>`).join("")}</select>
        ${proys.length ? "" : `<p class="note">Todavía no tienes lives ni videos listos en Clipora.</p>`}` : ""}
      ${CW.fuente === "camara2" && CW.streams.cont ? `<select class="select input" data-cw-disp="cam2Id" style="margin-top:.6rem">${cwOpcionesDisp("videoinput", CW.cam2Id)}</select>` : ""}
      ${CW.fuente === "pantalla" ? `<p class="note">Elige la ventana del juego, una pestaña con un live (Twitch, YouTube, Kick…) o toda la pantalla. Marca «Compartir audio» para grabar su sonido.</p>` : ""}</div>
    <div class="card"><h3 class="card-title">${ico("rows2")} Diseños</h3>
      ${grupos.map((g) => `<div class="field-label" style="margin-top:.5rem">${g}</div><div class="cw-disenos">${CW_DISENOS.filter((d) => d.grupo === g).map((d) => `<button class="cw-dis ${CW.diseno === d.id ? "on" : ""}" data-cw-dis="${d.id}" title="${esc(d.nombre)}">${cwMiniatura(d.fn(CW.fmt, cwVertical()), CW.fmt)}<small>${esc(d.nombre.split(": ")[1] || d.nombre)}</small></button>`).join("")}</div>`).join("")}
      ${(S.cwDisenos || []).length ? `<div class="field-label" style="margin-top:.7rem">Tus diseños</div><div class="cw-disenos">${S.cwDisenos.map((d) => `<button class="cw-dis ${CW.diseno === d.id ? "on" : ""}" data-cw-mio="${d.id}">${cwMiniatura(d.capas, d.fmt)}<small>${esc(d.nombre)}</small><span class="cw-x" data-cw-borrar-dis="${d.id}" title="Borrar">×</span></button>`).join("")}</div>` : ""}
      <button class="btn sm" data-cw="guardar-dis" style="margin-top:.8rem">${ico("disk")} Guardar este diseño</button></div>
    ${c ? `<div class="card"><h3 class="card-title">${ico("sliders")} ${CW_NOMBRES[c.id]}</h3>
      <div class="seg" style="margin-bottom:.7rem">${CW.capas.map((x) => `<button class="${CW.sel === x.id ? "on" : ""}" data-cw-sel="${x.id}">${CW_NOMBRES[x.id]}</button>`).join("")}</div>
      <label class="switch"><input type="checkbox" data-cw-c="visible" ${c.visible ? "checked" : ""}>Mostrar</label>
      <div class="field-label" style="margin-top:.7rem">Forma</div>
      <div class="chips">${[["rect", "Recta"], ["redondeado", "Redondeada"], ["circulo", "Círculo"]].map(([v, t]) => `<button class="chip ${c.forma === v ? "on" : ""}" data-cw-forma="${v}">${t}</button>`).join("")}</div>
      <div class="form-grid" style="margin-top:.7rem">
        <div><div class="field-label">Zoom <span class="hint">${c.zoom.toFixed(1)}x</span></div><input type="range" min="1" max="3" step="0.05" data-cw-c="zoom" value="${c.zoom}" style="width:100%"></div>
        <div><div class="field-label">Borde <span class="hint">${c.borde}</span></div><div class="row" style="gap:.4rem"><input type="range" min="0" max="20" step="1" data-cw-c="borde" value="${c.borde}" style="flex:1"><input type="color" data-cw-c="borde_color" value="${c.borde_color}" style="width:2.2rem;height:1.8rem;border:0;background:none"></div></div>
        <div><div class="field-label">Encuadre ↔</div><input type="range" min="0" max="1" step="0.01" data-cw-c="px" value="${c.px}" style="width:100%"></div>
        <div><div class="field-label">Encuadre ↕</div><input type="range" min="0" max="1" step="0.01" data-cw-c="py" value="${c.py}" style="width:100%"></div></div>
      <div class="row wrap" style="gap:.4rem;margin-top:.7rem"><button class="btn sm" data-cw="frente">Al frente</button><button class="btn sm" data-cw="atras">Atrás</button><button class="btn sm" data-cw="centrar">Centrar</button><button class="btn sm" data-cw="completa">Pantalla completa</button></div>${cwPanelColor(c)}</div>` : ""}
    <div class="card"><h3 class="card-title">${ico("volume")} Sonido y fondo</h3>
      <div class="form-grid"><div><div class="field-label">Tu micrófono <span class="hint">${Math.round(CW.vol.mic * 100)}%</span></div><input type="range" min="0" max="2" step="0.05" data-cw-vol="mic" value="${CW.vol.mic}" style="width:100%"></div>
        <div><div class="field-label">Contenido <span class="hint">${Math.round(CW.vol.cont * 100)}%</span></div><input type="range" min="0" max="2" step="0.05" data-cw-vol="cont" value="${CW.vol.cont}" style="width:100%"></div></div>
      <label class="switch" style="margin-top:.6rem"><input type="checkbox" data-cw-k="oir" ${CW.oir ? "checked" : ""}>Escuchar el contenido mientras grabo</label>
      <p class="note">Usa audífonos para que tu micrófono no grabe el sonido dos veces.</p>
      <div class="field-label" style="margin-top:.6rem">Fondo</div>
      <div class="row wrap" style="gap:.4rem">${[["desenfoque", "Desenfocado"], ["color", "Color"], ["degradado", "Degradado"]].map(([v, t]) => `<button class="chip ${CW.fondo.tipo === v ? "on" : ""}" data-cw-fondo="${v}">${t}</button>`).join("")}
        <input type="color" data-cw-fondo-color value="${CW.fondo.color}" style="width:2.2rem;height:1.8rem;border:0;background:none"></div></div>`;
  cwPintarMedia();
}
function cwPintarMedia() {
  const el = $("#cw-media"); if (!el) return;
  const v = CW.contEl;
  if (!v || !(CW.fuente === "archivo" || CW.fuente === "proyecto")) { el.innerHTML = ""; return; }
  const enVivo = !!S.proyectos.find((p) => p.id === CW.proyecto)?.grabando && CW.fuente === "proyecto";
  el.innerHTML = `<div class="cw-media">${enVivo ? `<span class="tag run">🔴 En vivo</span><span class="small muted">El live sigue mientras grabas.</span>`
    : `<button class="icon-btn" data-cw="play">${ico(v.paused ? "play" : "pause")}</button><input type="range" id="cw-seek" min="0" max="${v.duration || 0}" step="0.1" value="${v.currentTime}" style="flex:1"><span class="small mono" id="cw-t">${fmtDur(v.currentTime)} / ${fmtDur(v.duration || 0)}</span>`}</div>`;
  if (!v.dataset.oyendo) {
    v.dataset.oyendo = "1";
    v.addEventListener("timeupdate", () => { const s = $("#cw-seek"); if (s && !s.matches(":active")) { s.max = v.duration || 0; s.value = v.currentTime; } const t = $("#cw-t"); if (t) t.textContent = `${fmtDur(v.currentTime)} / ${fmtDur(v.duration || 0)}`; });
    v.addEventListener("loadedmetadata", cwPintarMedia); v.addEventListener("play", cwPintarMedia); v.addEventListener("pause", cwPintarMedia);
  }
}
async function cwPintarLista() {
  const el = $("#cw-lista"); if (!el) return;
  try { const d = await api("/api/camweb"); S.cwGrab = d.grabaciones; } catch { /* */ }
  const gs = S.cwGrab || [];
  el.innerHTML = gs.length ? gs.map((g) => `<article class="cw-item">
      <div class="cw-mini">${g.miniatura ? `<img src="/api/camweb/archivo/${esc(g.miniatura)}" alt="">` : `<span class="spinner"></span>`}</div>
      <div style="min-width:0;flex:1"><b>${esc(g.nombre)}</b><div class="small muted">${g.estado === "listo" ? `${fmtDur(g.duracion)} · ${esc(g.resolucion || "")}` : g.estado === "error" ? `<span style="color:#ff9fb5">${esc(g.mensaje)}</span>` : "Convirtiendo a MP4…"}</div></div>
      <div class="row wrap" style="gap:.4rem">${g.estado === "listo" ? `<button class="btn sm" data-cw-ver="${esc(g.archivo)}">${ico("play")}</button>
        <a class="btn sm" href="/api/camweb/archivo/${esc(g.archivo)}?descargar=true">${ico("download")}</a>
        ${g.proyecto ? `<a class="btn sm" href="#/proyecto/${g.proyecto}">${ico("film")} Ver clips</a>` : `<button class="btn sm primario" data-cw-clips="${g.id}">${ico("scissors")} Sacar clips</button>`}` : ""}
        <button class="btn sm peligro" data-cw-borrar="${g.id}">${ico("trash")}</button></div></article>`).join("")
    : `<div class="vacio">Aquí aparecen tus grabaciones. Las puedes descargar o sacarles clips con subtítulos.</div>`;
  clearTimeout(CW.tLista);
  if (gs.some((g) => ["subiendo", "convirtiendo"].includes(g.estado))) CW.tLista = setTimeout(cwPintarLista, 3000);
}

// ---------------------------------------------------------------- arrastrar y cambiar tamaño
let cwArr = null;
document.addEventListener("pointerdown", (ev) => {
  const capa = ev.target.closest("[data-capa]"); if (!capa || !$("#cw-stage")?.contains(capa)) return;
  ev.preventDefault();
  const id = capa.dataset.capa; const c = CW.capas.find((x) => x.id === id);
  if (CW.sel !== id) { CW.sel = id; cwPintarPanel(); }
  const r = $("#cw-stage").getBoundingClientRect();
  cwArr = { c, asa: !!ev.target.closest("[data-asa]"), x0: ev.clientX, y0: ev.clientY, r, o: { ...c } };
  capa.setPointerCapture?.(ev.pointerId);
  $$(".cw-capa").forEach((d) => d.classList.toggle("sel", d.dataset.capa === id));
});
document.addEventListener("pointermove", (ev) => {
  if (!cwArr) return;
  const { c, o, r } = cwArr; const dx = (ev.clientX - cwArr.x0) / r.width, dy = (ev.clientY - cwArr.y0) / r.height;
  const pegar = (v, ...ps) => { for (const p of ps) if (Math.abs(v - p) < 0.015) return p; return v; };
  if (cwArr.asa) {
    let w = Math.min(Math.max(0.08, o.w + dx), 1.2), h = Math.min(Math.max(0.06, o.h + dy), 1.2);
    if (c.forma === "circulo" || ev.shiftKey) h = w * (o.h / o.w);
    c.w = pegar(c.x + w, 1, 0.5) - c.x; c.h = pegar(c.y + h, 1, 0.5) - c.y;
  } else {
    c.x = pegar(Math.min(Math.max(o.x + dx, -c.w * 0.5), 1 - c.w * 0.5), 0, 1 - c.w, 0.5 - c.w / 2, 0.5);
    c.y = pegar(Math.min(Math.max(o.y + dy, -c.h * 0.5), 1 - c.h * 0.5), 0, 1 - c.h, 0.5 - c.h / 2, 0.5);
  }
  const d = $(`.cw-capa[data-capa="${c.id}"]`);
  if (d) Object.assign(d.style, { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });
});
document.addEventListener("pointerup", () => { if (cwArr) { cwArr = null; CW.diseno = "propio"; cwGuardarLocal(); $$("[data-cw-dis]").forEach((b) => b.classList.remove("on")); } });

// ---------------------------------------------------------------- controles
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  const f = t.closest("[data-cw-fmt]");
  if (f) {
    CW.fmt = f.dataset.cwFmt;
    // diseño propio: cada parte se queda donde estaba; los círculos se vuelven a hacer redondos
    if (CW.diseno === "propio" || CW.diseno.startsWith("mio-")) CW.capas.forEach((c) => { if (c.forma === "circulo") c.h = Math.min(1, cwCuadro(CW.fmt, c.w)); });
    else cwAplicarDiseno(CW.diseno);
    cwGuardarLocal(); $$("[data-cw-fmt]").forEach((b) => b.classList.toggle("on", b === f)); cwAjustarEscena(); cwPintarPanel();
    const rr = $("#cw-res"); if (rr) rr.textContent = cwTamano().join(" × "); return;
  }
  const dis = t.closest("[data-cw-dis]"); if (dis) { cwAplicarDiseno(dis.dataset.cwDis); cwPintarCapas(); cwPintarPanel(); return; }
  const bdis = t.closest("[data-cw-borrar-dis]");
  if (bdis) { ev.stopPropagation(); S.cwDisenos = S.cwDisenos.filter((d) => d.id !== bdis.dataset.cwBorrarDis); await api("/api/camweb/disenos", { method: "PUT", body: { disenos: S.cwDisenos } }); cwPintarPanel(); return; }
  const mio = t.closest("[data-cw-mio]"); if (mio) { const d = S.cwDisenos.find((x) => x.id === mio.dataset.cwMio); if (d) { cwAplicarDiseno(null, d); $$("[data-cw-fmt]").forEach((b) => b.classList.toggle("on", b.dataset.cwFmt === CW.fmt)); cwAjustarEscena(); cwPintarPanel(); } return; }
  const fu = t.closest("[data-cw-fuente]"); if (fu) { cwAudio(); await cwElegirFuente(fu.dataset.cwFuente); return; }
  const s = t.closest("[data-cw-sel]"); if (s) { CW.sel = s.dataset.cwSel; cwPintarCapas(); cwPintarPanel(); return; }
  const fo = t.closest("[data-cw-forma]");
  if (fo) { const c = CW.capas.find((x) => x.id === CW.sel); c.forma = fo.dataset.cwForma; if (c.forma === "circulo") { c.h = cwCuadro(CW.fmt, c.w); } CW.diseno = "propio"; cwGuardarLocal(); cwPintarCapas(); cwPintarPanel(); return; }
  const fd = t.closest("[data-cw-fondo]"); if (fd) { CW.fondo.tipo = fd.dataset.cwFondo; cwGuardarLocal(); cwPintarPanel(); return; }
  const v = t.closest("[data-cw-ver]"); if (v) { modal(`<h3>Grabación<button class="icon-btn" data-cerrar>${ico("x")}</button></h3><video src="/api/camweb/archivo/${esc(v.dataset.cwVer)}" controls autoplay playsinline style="width:100%;max-height:70vh;border-radius:.8rem;background:#000"></video>`, { ancho: true }); return; }
  const cl = t.closest("[data-cw-clips]");
  if (cl) { cl.disabled = true; try { const p = await api(`/api/camweb/${cl.dataset.cwClips}/clips`, { method: "POST", body: {} }); toast("Sacando clips de tu grabación…"); location.hash = `#/proyecto/${p.id}`; } catch (e) { toast(e.message, "err"); cl.disabled = false; } return; }
  const br = t.closest("[data-cw-borrar]");
  if (br) { if (await confirmar("Borrar grabación", "Se borra el video de la grabación (los clips que ya sacaste se quedan).")) { await api(`/api/camweb/${br.dataset.cwBorrar}`, { method: "DELETE" }); cwPintarLista(); } return; }
  const b = t.closest("[data-cw]"); if (!b) return;
  const c = CW.capas.find((x) => x.id === CW.sel);
  switch (b.dataset.cw) {
    case "cam": await cwEncenderCamara(); cwPintarRec(); break;
    case "apagar-cam": cwParar("cam"); if (CW.camEl) CW.camEl.srcObject = null; cwPintarPanel(); cwPintarRec(); break;
    case "grabar": await cwGrabar(); break;
    case "pausar": cwPausar(); break;
    case "detener": cwDetener(); break;
    case "play": if (CW.contEl) { cwAudio(); CW.contEl.paused ? CW.contEl.play().catch(() => {}) : CW.contEl.pause(); } break;
    case "intercambiar": {
      const a = CW.capas.find((x) => x.id === "cont"), k = CW.capas.find((x) => x.id === "cam");
      if (a && k) { for (const p of ["x", "y", "w", "h", "forma", "borde", "borde_color"]) [a[p], k[p]] = [k[p], a[p]]; const ia = CW.capas.indexOf(a), ik = CW.capas.indexOf(k); [CW.capas[ia], CW.capas[ik]] = [CW.capas[ik], CW.capas[ia]]; a.visible = k.visible = true; }
      CW.diseno = "propio"; cwGuardarLocal(); cwPintarCapas(); cwPintarPanel(); break;
    }
    case "frente": case "atras": if (c) { CW.capas = CW.capas.filter((x) => x !== c); b.dataset.cw === "frente" ? CW.capas.push(c) : CW.capas.unshift(c); cwGuardarLocal(); cwPintarCapas(); } break;
    case "centrar": if (c) { c.x = 0.5 - c.w / 2; c.y = 0.5 - c.h / 2; cwGuardarLocal(); cwPintarCapas(); } break;
    case "completa": if (c) { Object.assign(c, { x: 0, y: 0, w: 1, h: 1, forma: "rect" }); CW.capas = CW.capas.filter((x) => x !== c); CW.capas.unshift(c); cwGuardarLocal(); cwPintarCapas(); cwPintarPanel(); } break;
    case "guardar-dis": {
      const m = modal(`<h3>Guardar diseño</h3><input class="input" id="cw-dn" placeholder="Ej.: Mi gameplay" value="Mi diseño ${(S.cwDisenos || []).length + 1}">
        <div class="modal-pie"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="cw-dok">${ico("check")} Guardar</button></div>`);
      $("#cw-dn", m.el).select();
      $("#cw-dok", m.el).onclick = async () => {
        const d = { id: `mio-${Date.now().toString(36)}`, nombre: $("#cw-dn", m.el).value.trim().slice(0, 40) || "Mi diseño", fmt: CW.fmt, capas: JSON.parse(JSON.stringify(CW.capas)), fondo: { ...CW.fondo } };
        S.cwDisenos = [...(S.cwDisenos || []), d];
        try { await api("/api/camweb/disenos", { method: "PUT", body: { disenos: S.cwDisenos } }); CW.diseno = d.id; m.cerrar(); toast("Diseño guardado"); cwPintarPanel(); } catch (e) { toast(e.message, "err"); }
      };
      break;
    }
  }
});
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.dataset.cwC) {
    const c = CW.capas.find((x) => x.id === CW.sel); if (!c) return;
    const k = t.dataset.cwC; c[k] = t.type === "checkbox" ? t.checked : t.type === "color" ? t.value : Number(t.value);
    const h = t.closest("div")?.parentElement?.querySelector(".hint"); if (h && k === "zoom") h.textContent = `${c.zoom.toFixed(1)}x`; else if (h && k === "borde") h.textContent = c.borde;
    if (k === "visible") { cwPintarCapas(); }
    cwGuardarLocal(); return;
  }
  if (t.dataset.cwVol) { CW.vol[t.dataset.cwVol] = Number(t.value); cwAudio(); const h = t.closest("div").querySelector(".hint"); if (h) h.textContent = `${Math.round(t.value * 100)}%`; cwGuardarLocal(); return; }
  if (t.dataset.cwK) { CW[t.dataset.cwK] = t.checked; if (CW.audio) cwAudio(); cwGuardarLocal(); return; }
  if (t.matches("[data-cw-fondo-color]")) { CW.fondo.color = t.value; if (CW.fondo.tipo === "desenfoque") CW.fondo.tipo = "color"; cwGuardarLocal(); return; }
  if (t.id === "cw-seek" && CW.contEl) { CW.contEl.currentTime = Number(t.value); }
});
document.addEventListener("change", async (ev) => {
  const t = ev.target;
  if (t.id === "cw-calidad" || t.id === "cw-fps") {
    if (CW.rec) { toast("Cambia la resolución o los fps antes de grabar", "err"); t.value = t.id === "cw-fps" ? CW.fps : CW.calidad; return; }
    CW[t.id === "cw-fps" ? "fps" : "calidad"] = Number(t.value); cwGuardarLocal();
    if (t.id === "cw-fps" && CW.ticker) { CW.ticker.postMessage(1000 / CW.fps); }
    const r = $("#cw-res"); if (r) r.textContent = cwTamano().join(" × ");
    if (CW.calidad >= 1440) toast(`${CW.calidad === 2160 ? "4K" : "2K"}: necesita una computadora potente; si el video se traba, baja a 1080p.`);
    return;
  }
  if (t.id === "cw-cam-img" && t.files[0]) { await cwCamImagen(t.files[0], "img"); return; }
  if (t.id === "cw-cam-img2" && t.files[0]) { await cwCamImagen(t.files[0], "img2"); return; }
  if (t.id === "cw-cam-vid" && t.files[0]) { cwCamVideo(t.files[0]); return; }
  if (t.id === "cw-file" && t.files[0]) { cwAudio(); cwCargarArchivo(t.files[0]); return; }
  if (t.id === "cw-proy") { cwAudio(); await cwCargarProyecto(t.value); return; }
  if (t.dataset.cwDisp) {
    CW[t.dataset.cwDisp] = t.value;
    if (t.dataset.cwDisp === "cam2Id") await cwElegirFuente("camara2"); else await cwEncenderCamara();
  }
});
// al salir de la página sin grabar se apaga la cámara (la luz de la cámara no se queda prendida)
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#/camweb") || CW.rec) return;
  cwPararReloj(); cwParar("cam"); cwSoltarContenido(); CW.fuente = "ninguna";
  if (CW.camEl) CW.camEl.srcObject = null;
});
window.addEventListener("beforeunload", (e) => { if (CW.rec) { e.preventDefault(); e.returnValue = ""; } });


// ====================================================================== la parte «cámara» con imagen, GIF, video o avatar
function cwTextoCamara() {
  return { webcam: CW.streams.cam ? "Cargando cámara…" : "Tu cámara", imagen: "Elige una imagen o GIF", video: "Elige un video", avatar: "Avatar" }[CW.camFuente] || "Tu cámara";
}
// Nivel de tu voz (0–1) para que la imagen o el avatar se muevan cuando hablas
function cwMedirVoz() {
  const an = CW.audio?.analizador; if (!an) { CW.nivel *= 0.85; return; }
  const d = CW._buf || (CW._buf = new Float32Array(an.fftSize)); an.getFloatTimeDomainData(d);
  let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
  const rms = Math.sqrt(s / d.length); const obj = Math.min(1, Math.max(0, (rms - 0.012) * 9));
  CW.nivel = obj > CW.nivel ? CW.nivel * 0.4 + obj * 0.6 : CW.nivel * 0.82 + obj * 0.18;
}
function cwConectarAnalizador() {
  const A = CW.audio; if (!A || !A.micSrc) return;
  if (!A.analizador) { A.analizador = A.ctx.createAnalyser(); A.analizador.fftSize = 1024; }
  try { A.micSrc.connect(A.analizador); } catch { /* */ }
}
// solo micrófono (cuando la cámara es una imagen, un video o un avatar)
async function cwEncenderMic(silencioso) {
  if (CW.streams.cam?.getAudioTracks().length) { cwConectarAnalizador(); return; }
  try {
    cwParar("mic");
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: CW.micId ? { exact: CW.micId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    CW.streams.mic = s; const A = cwAudio();
    if (A.micSrc) A.micSrc.disconnect();
    A.micSrc = A.ctx.createMediaStreamSource(s); A.micSrc.connect(A.mic); cwConectarAnalizador();
    await cwListarDispositivos(); cwPintarPanel();
  } catch (e) { if (!silencioso) toast(e.name === "NotAllowedError" ? "Permite el micrófono en tu navegador" : `No se pudo abrir el micrófono: ${e.message}`, "err"); }
}
// GIF / WebP / PNG animados: se leen todos los cuadros (Chrome y Edge); si no se puede, se usa la imagen tal cual
async function cwDecodificarAnimada(file) {
  if (!("ImageDecoder" in window)) return null;
  try {
    if (!(await ImageDecoder.isTypeSupported(file.type))) return null;
    const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type });
    await dec.tracks.ready; const n = dec.tracks.selectedTrack?.frameCount || 1;
    if (n <= 1) { dec.close(); return null; }
    const cuadros = []; let t = 0;
    for (let i = 0; i < Math.min(n, 400); i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const d = Math.max(20, (image.duration || 100000) / 1000);
      cuadros.push({ bmp: await createImageBitmap(image), t0: t, d }); t += d; image.close();
    }
    dec.close(); return { cuadros, total: t };
  } catch (e) { console.warn("GIF", e); return null; }
}
async function cwCamImagen(file, cual) {
  const m = CW.camMedia;
  if (m[cual]?.url) URL.revokeObjectURL(m[cual].url);
  const url = URL.createObjectURL(file);
  const img = new Image(); img.src = url; img.decoding = "async";
  try { await img.decode(); } catch { return toast("No se pudo abrir esa imagen", "err"); }
  const anim = await cwDecodificarAnimada(file);
  m[cual] = { url, img, anim, nombre: file.name };
  if (!anim && /gif|webp/i.test(file.type)) { $("#cw-ocultos")?.appendChild(img); }            // respaldo: el navegador la anima
  CW.camFuente = "imagen"; cwPintarPanel();
  if (!CW.streams.mic && !CW.streams.cam) cwEncenderMic(true);
}
function cwCamVideo(file) {
  const m = CW.camMedia;
  if (m.video) { m.video.pause(); if (m.video.dataset.url) URL.revokeObjectURL(m.video.dataset.url); m.video.remove(); }
  if (CW.audio?.camVidSrc) { CW.audio.camVidSrc.disconnect(); CW.audio.camVidSrc = null; }
  const v = cwVideo(false); const url = URL.createObjectURL(file);
  v.dataset.url = url; v.dataset.nombre = file.name; v.loop = true; v.preload = "auto"; v.src = url;
  const A = cwAudio();
  try { A.camVidSrc = A.ctx.createMediaElementSource(v); A.camVidGain = A.camVidGain || A.ctx.createGain(); A.camVidSrc.connect(A.camVidGain); A.camVidGain.connect(A.cont); A.camVidGain.gain.value = CW.camSonido ? 1 : 0; } catch (e) { console.warn(e); }
  v.play().catch(() => {});
  m.video = v; CW.camFuente = "video"; cwPintarPanel();
}
function cwFuenteCamAlt() {
  const m = CW.camMedia;
  if (CW.camFuente === "video") { const v = m.video; return v && v.readyState >= 2 && v.videoWidth ? { el: v, w: v.videoWidth, h: v.videoHeight } : null; }
  if (CW.camFuente === "avatar") return cwAvatar();
  if (CW.camFuente === "imagen") {
    const habla = CW.nivel > 0.18 && m.img2 ? m.img2 : m.img; if (!habla) return null;
    if (habla.anim) {
      const { cuadros, total } = habla.anim; const t = performance.now() % total;
      let c = cuadros[0]; for (const q of cuadros) { if (q.t0 <= t) c = q; else break; }
      return { el: c.bmp, w: c.bmp.width, h: c.bmp.height };
    }
    return habla.img.naturalWidth ? { el: habla.img, w: habla.img.naturalWidth, h: habla.img.naturalHeight } : null;
  }
  return null;
}
// avatar animado: fondo de color con anillo que gira, el emoji respira y salta cuando hablas, y barras de sonido
function cwAvatar() {
  const L = 640;
  if (!CW.avatarCv) { CW.avatarCv = document.createElement("canvas"); CW.avatarCv.width = CW.avatarCv.height = L; }
  const g = CW.avatarCv.getContext("2d"); const t = performance.now() / 1000; const n = CW.nivel; const col = CW.avatar.color || "#FF8A1F";
  const fondo = g.createRadialGradient(L / 2, L * 0.42, L * 0.05, L / 2, L / 2, L * 0.75);
  fondo.addColorStop(0, col); fondo.addColorStop(1, "#0b0809"); g.fillStyle = fondo; g.fillRect(0, 0, L, L);
  g.save(); g.translate(L / 2, L * 0.45); g.rotate(t * 0.6);
  g.lineWidth = 10; g.strokeStyle = "rgba(255,255,255,.55)"; g.setLineDash([26, 22]);
  g.beginPath(); g.arc(0, 0, L * (0.3 + n * 0.05), 0, Math.PI * 2); g.stroke(); g.restore();
  g.save(); g.beginPath(); g.arc(L / 2, L * 0.45, L * (0.25 + n * 0.04), 0, Math.PI * 2); g.fillStyle = "rgba(0,0,0,.25)"; g.fill(); g.restore();
  const esc_ = 1 + Math.sin(t * 2.2) * 0.03 + n * 0.18; const salto = -n * L * 0.06 + Math.sin(t * 2.2) * L * 0.006;
  g.save(); g.translate(L / 2, L * 0.45 + salto); g.rotate(Math.sin(t * 1.3) * 0.06 + (n > 0.2 ? Math.sin(t * 18) * 0.05 : 0)); g.scale(esc_, esc_);
  g.font = `${Math.round(L * 0.34)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(CW.avatar.emoji || "😎", 0, L * 0.02); g.restore();
  const barras = 9, ancho = L * 0.05;
  for (let i = 0; i < barras; i++) {
    const a = (0.15 + n * (0.55 + 0.45 * Math.sin(t * 11 + i * 1.7))) * L * 0.14;
    g.fillStyle = "rgba(255,255,255,.85)"; const x = L / 2 + (i - (barras - 1) / 2) * ancho * 1.5 - ancho / 2;
    g.beginPath(); g.roundRect ? g.roundRect(x, L * 0.86 - a, ancho, a, ancho / 2) : g.rect(x, L * 0.86 - a, ancho, a); g.fill();
  }
  return { el: CW.avatarCv, w: L, h: L };
}
function cwPanelCamAlt() {
  const m = CW.camMedia; const micOk = !!(CW.streams.mic || CW.streams.cam?.getAudioTracks().length);
  const mic = micOk ? `<div class="field-label" style="margin-top:.7rem">Micrófono</div><select class="select input" data-cw-disp="micId">${cwOpcionesDisp("audioinput", CW.micId)}</select>`
    : `<button class="btn sm" data-cw="mic" style="margin-top:.7rem">${ico("mic")} Activar micrófono</button>`;
  const voz = `<label class="switch" style="margin-top:.7rem"><input type="checkbox" data-cw-k="reaccionar" ${CW.reaccionar ? "checked" : ""}>Se mueve cuando hablas</label>`;
  if (CW.camFuente === "imagen") return `<label class="btn sm">${ico("upload")} ${m.img ? esc(m.img.nombre) : "Elegir imagen o GIF"}<input type="file" id="cw-cam-img" accept="image/*" hidden></label>
      ${m.img?.anim ? `<span class="tag ok" style="margin-left:.4rem">Animada · ${m.img.anim.cuadros.length} cuadros</span>` : ""}
      <div class="field-label" style="margin-top:.8rem">Imagen cuando hablas <span class="hint">opcional (estilo PNGtuber)</span></div>
      <label class="btn sm">${ico("upload")} ${m.img2 ? esc(m.img2.nombre) : "Elegir"}<input type="file" id="cw-cam-img2" accept="image/*" hidden></label>
      ${m.img2 ? `<button class="btn sm" data-cw="quitar-img2">${ico("x")}</button>` : ""}${voz}${mic}
      <p class="note">PNG, JPG, WEBP o GIF animado. Con una segunda imagen (por ejemplo, boca abierta) cambia sola cuando hablas.</p>`;
  if (CW.camFuente === "video") return `<label class="btn sm">${ico("upload")} ${m.video ? esc(m.video.dataset.nombre) : "Elegir video"}<input type="file" id="cw-cam-vid" accept="video/*" hidden></label>
      <label class="switch" style="margin-top:.7rem"><input type="checkbox" data-cw-k="camSonido" ${CW.camSonido ? "checked" : ""}>Usar el sonido de este video</label>${mic}
      <p class="note">El video se repite en bucle mientras grabas (un loop, una animación, un personaje…).</p>`;
  return `<div class="cw-avatares">${CW_AVATARES.map((e) => `<button class="${CW.avatar.emoji === e ? "on" : ""}" data-cw-avatar="${e}">${e}</button>`).join("")}</div>
      <div class="row" style="gap:.5rem;margin-top:.6rem;align-items:center"><span class="field-label" style="margin:0">Color</span><input type="color" data-cw-avatar-color value="${CW.avatar.color}" style="width:2.2rem;height:1.8rem;border:0;background:none"></div>
      ${voz}${mic}<p class="note">El avatar salta y las barras se mueven con tu voz. Ideal si no quieres mostrar tu cara.</p>`;
}
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  const cf = t.closest("[data-cw-camf]");
  if (cf) {
    CW.camFuente = cf.dataset.cwCamf; cwAudio();
    if (CW.camFuente !== "webcam" && CW.streams.cam) { cwParar("cam"); if (CW.camEl) CW.camEl.srcObject = null; }
    if (CW.camFuente === "webcam") { cwParar("mic"); }
    else if (!CW.streams.mic) cwEncenderMic(true);
    if (CW.camMedia.video) { CW.camFuente === "video" ? CW.camMedia.video.play().catch(() => {}) : CW.camMedia.video.pause(); }
    cwGuardarLocal(); cwPintarPanel(); cwPintarRec(); return;
  }
  const av = t.closest("[data-cw-avatar]"); if (av) { CW.avatar.emoji = av.dataset.cwAvatar; cwGuardarLocal(); $$("[data-cw-avatar]").forEach((b) => b.classList.toggle("on", b === av)); return; }
  const b = t.closest("[data-cw=mic], [data-cw=quitar-img2]"); if (!b) return;
  if (b.dataset.cw === "mic") await cwEncenderMic(false);
  else { if (CW.camMedia.img2?.url) URL.revokeObjectURL(CW.camMedia.img2.url); delete CW.camMedia.img2; cwPintarPanel(); }
});
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.matches("[data-cw-avatar-color]")) { CW.avatar.color = t.value; cwGuardarLocal(); }
  if (t.dataset.cwK === "camSonido" && CW.audio?.camVidGain) CW.audio.camVidGain.gain.value = t.checked ? 1 : 0;
});


// ====================================================================== corrección de color (como el filtro de OBS), por cada parte
// Gamma, contraste, luminosidad, saturación, tonalidad, opacidad, nitidez, temperatura, multiplicar y añadir color.
const CW_COLOR_DEF = { gamma: 0, contraste: 0, luminosidad: 0, saturacion: 0, tonalidad: 0, opacidad: 1, nitidez: 0, temperatura: 0, multiplicar: "#ffffff", anadir: "#000000" };
const CW_COLOR_CAMPOS = [
  ["gamma", "Gamma", -3, 3, 0.01], ["contraste", "Contraste", -1, 1, 0.01], ["luminosidad", "Luminosidad", -1, 1, 0.01],
  ["saturacion", "Saturación", -1, 3, 0.01], ["tonalidad", "Cambio de tonalidad", -180, 180, 1], ["temperatura", "Temperatura (frío ↔ cálido)", -1, 1, 0.01],
  ["nitidez", "Nitidez", 0, 1, 0.01], ["opacidad", "Opacidad", 0, 1, 0.01],
];
const _hex = (h) => { const n = parseInt(String(h || "#000").replace("#", "").padEnd(6, "0").slice(0, 6), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
function cwFx(c) { return { ...CW_COLOR_DEF, ...(c.fx || {}) }; }
function cwFxActivo(fx) { return Object.keys(CW_COLOR_DEF).some((k) => String(fx[k]) !== String(CW_COLOR_DEF[k])); }
// Filtro SVG (gamma, multiplicar, añadir, temperatura y nitidez): una sola pasada, los demás los hace el navegador con la GPU
function cwFiltroSvg(id, fx) {
  let svg = document.getElementById("cw-svg-fx");
  if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.id = "cw-svg-fx"; svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.style.position = "absolute"; document.body.appendChild(svg); }
  const fid = `cw-fx-${id}`; let f = document.getElementById(fid);
  const clave = JSON.stringify([fx.gamma, fx.multiplicar, fx.anadir, fx.temperatura, fx.nitidez]);
  if (f && f.dataset.clave === clave) return fid;
  if (!f) { f = document.createElementNS("http://www.w3.org/2000/svg", "filter"); f.id = fid; svg.appendChild(f); }
  f.dataset.clave = clave; f.setAttribute("color-interpolation-filters", "sRGB");
  const exp = fx.gamma < 0 ? 1 - fx.gamma : 1 / (1 + fx.gamma);                 // gamma negativa = más oscuro (como OBS)
  const [mr, mg, mb] = _hex(fx.multiplicar), [ar, ag, ab] = _hex(fx.anadir);
  const t = fx.temperatura;                                                       // cálido: + rojo − azul; frío: al revés
  const amp = [mr * (1 + Math.max(0, t) * 0.18), mg * (1 + t * 0.03), mb * (1 - Math.max(0, t) * 0.22 + Math.max(0, -t) * 0.18)];
  amp[0] *= 1 - Math.max(0, -t) * 0.2;
  const func = (n, a, o) => `<feFunc${n} type="gamma" amplitude="${a.toFixed(4)}" exponent="${exp.toFixed(4)}" offset="${o.toFixed(4)}"/>`;
  const k = fx.nitidez * 1.2;
  f.innerHTML = `<feComponentTransfer>${func("R", amp[0], ar)}${func("G", amp[1], ag)}${func("B", amp[2], ab)}</feComponentTransfer>`
    + (k > 0.01 ? `<feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix="0 ${-k} 0 ${-k} ${1 + 4 * k} ${-k} 0 ${-k} 0"/>` : "");
  return fid;
}
function cwAplicarColor(ctx, c) {
  const fx = cwFx(c); if (!cwFxActivo(fx)) return;
  const partes = [];
  if (fx.gamma || fx.multiplicar.toLowerCase() !== "#ffffff" || fx.anadir !== "#000000" || fx.temperatura || fx.nitidez > 0.01) partes.push(`url(#${cwFiltroSvg(c.id, fx)})`);
  if (fx.luminosidad) partes.push(`brightness(${Math.max(0, 1 + fx.luminosidad)})`);
  if (fx.contraste) partes.push(`contrast(${Math.max(0, 1 + fx.contraste)})`);
  if (fx.saturacion) partes.push(`saturate(${Math.max(0, 1 + fx.saturacion)})`);
  if (fx.tonalidad) partes.push(`hue-rotate(${fx.tonalidad}deg)`);
  if ("filter" in ctx && partes.length) ctx.filter = partes.join(" ");
  if (fx.opacidad < 1) ctx.globalAlpha = Math.max(0, fx.opacidad);
}
const CW_PRESETS_COLOR = [
  ["Natural", {}], ["Más vivo", { contraste: 0.12, saturacion: 0.35, luminosidad: 0.03 }], ["Cálido", { temperatura: 0.55, saturacion: 0.1 }],
  ["Frío", { temperatura: -0.55 }], ["Cine", { contraste: 0.2, saturacion: -0.2, gamma: -0.15, anadir: "#0a0610" }],
  ["Blanco y negro", { saturacion: -1, contraste: 0.15 }], ["Más luz", { luminosidad: 0.18, gamma: 0.3 }], ["Nítido", { nitidez: 0.45, contraste: 0.08 }],
];
function cwPanelColor(c) {
  const fx = cwFx(c);
  return `<details class="cw-det" ${CW.colorAbierto ? "open" : ""} data-cw-det="color"><summary>${ico("sliders")} Corrección de color ${cwFxActivo(fx) ? `<span class="tag ok">activa</span>` : ""}${ico("chev")}</summary>
    <div class="chips" style="margin:.5rem 0 .3rem">${CW_PRESETS_COLOR.map(([n]) => `<button class="chip" data-cw-preset="${n}">${n}</button>`).join("")}</div>
    ${CW_COLOR_CAMPOS.map(([k, t, mn, mx, st]) => `<div class="cw-fila"><span>${t}</span><input type="range" min="${mn}" max="${mx}" step="${st}" value="${fx[k]}" data-cw-fx="${k}"><input type="number" class="input cw-num" min="${mn}" max="${mx}" step="${st}" value="${fx[k]}" data-cw-fx="${k}"></div>`).join("")}
    <div class="cw-fila"><span>Multiplicar color</span><input type="color" value="${fx.multiplicar}" data-cw-fx="multiplicar"><span class="mono small">${fx.multiplicar}</span></div>
    <div class="cw-fila"><span>Añadir color</span><input type="color" value="${fx.anadir}" data-cw-fx="anadir"><span class="mono small">${fx.anadir}</span></div>
    <button class="btn sm" data-cw="color-defecto" style="margin-top:.5rem">Por defecto</button></details>`;
}

// ====================================================================== ajustes de la cámara (los mismos que «Propiedades» de Windows)
// Se aplican en la cámara misma (no consumen nada). Solo aparecen los que tu cámara y tu navegador permiten cambiar.
const CW_HW_IMAGEN = [["brightness", "Brillo"], ["contrast", "Contraste"], ["saturation", "Saturación"], ["sharpness", "Nitidez"],
  ["colorTemperature", "Balance de blancos", "whiteBalanceMode"], ["exposureCompensation", "Compensación de luz"]];
const CW_HW_CONTROL = [["zoom", "Zoom"], ["focusDistance", "Enfoque", "focusMode"], ["exposureTime", "Exposición", "exposureMode"], ["iso", "Ganancia (ISO)"], ["pan", "Mover ↔ (pan)"], ["tilt", "Mover ↕ (tilt)"]];
function cwPista() { return CW.streams.cam?.getVideoTracks()[0] || null; }
function cwCapacidades() { const t = cwPista(); try { return t?.getCapabilities ? t.getCapabilities() : {}; } catch { return {}; } }
function cwAjustesActuales() { const t = cwPista(); try { return t?.getSettings ? t.getSettings() : {}; } catch { return {}; } }
function cwClaveHw() { return `clipora-camhw-${cwAjustesActuales().deviceId || CW.camId || "def"}`; }
function cwPanelHardware() {
  const cap = cwCapacidades(), st = cwAjustesActuales();
  const fila = ([k, t, modo]) => {
    const c = cap[k]; if (!c || typeof c.min !== "number" || c.max <= c.min) return "";
    const auto = modo && Array.isArray(cap[modo]) && cap[modo].includes("continuous") && cap[modo].includes("manual");
    const enAuto = auto && st[modo] === "continuous";
    return `<div class="cw-fila"><span>${t}</span><input type="range" min="${c.min}" max="${c.max}" step="${c.step || (c.max - c.min) / 100}" value="${st[k] ?? c.min}" data-cw-hw="${k}" ${enAuto ? "disabled" : ""}>
      <span class="mono small cw-hwv">${Math.round((st[k] ?? c.min) * 100) / 100}</span>${auto ? `<label class="check small" title="Automático"><input type="checkbox" data-cw-hw-auto="${modo}" data-cw-hw-para="${k}" ${enAuto ? "checked" : ""}>Auto</label>` : ""}</div>`;
  };
  const img = CW_HW_IMAGEN.map(fila).join(""), ctl = CW_HW_CONTROL.map(fila).join("");
  const luz = Array.isArray(cap.torch) || cap.torch === true ? `<label class="switch" style="margin-top:.5rem"><input type="checkbox" data-cw-hw-luz ${st.torch ? "checked" : ""}>Luz de la cámara</label>` : "";
  const nada = !img && !ctl;
  return `<details class="cw-det" ${CW.hwAbierto ? "open" : ""} data-cw-det="hw" style="margin-top:.8rem"><summary>${ico("gear")} Ajustes de la cámara${ico("chev")}</summary>
    ${nada ? `<p class="note">Tu cámara o tu navegador no dejan cambiar sus ajustes desde aquí (pasa con algunas cámaras y en Firefox/Safari). Usa <b>Corrección de color</b> en la parte «Tu cámara»: funciona con cualquier cámara.</p>`
      : `<div class="seg" style="margin:.5rem 0"><button class="${CW.hwTab !== "control" ? "on" : ""}" data-cw-hwtab="imagen">Imagen</button><button class="${CW.hwTab === "control" ? "on" : ""}" data-cw-hwtab="control">Control de la cámara</button></div>
      <div ${CW.hwTab === "control" ? "hidden" : ""}>${img || `<p class="note">Tu cámara no permite cambiar esto.</p>`}</div>
      <div ${CW.hwTab === "control" ? "" : "hidden"}>${ctl || `<p class="note">Tu cámara no tiene zoom, enfoque ni exposición ajustables.</p>`}</div>${luz}
      <button class="btn sm" data-cw="hw-defecto" style="margin-top:.5rem">Predeterminado</button>`}
    <p class="note">Frecuencia anti-parpadeo (50/60 Hz), matiz y gamma de la cámara no se pueden cambiar desde el navegador: cámbialos en la app de tu cámara o usa Corrección de color.</p></details>`;
}
async function cwHw(cambio) {
  const t = cwPista(); if (!t?.applyConstraints) return false;
  try { await t.applyConstraints({ advanced: [cambio] }); } catch (e) { toast(`La cámara no aceptó ese ajuste (${e.message || e.name})`, "err"); return false; }
  try { const g = JSON.parse(localStorage.getItem(cwClaveHw()) || "{}"); Object.assign(g, cambio); localStorage.setItem(cwClaveHw(), JSON.stringify(g)); } catch { /* */ }
  return true;
}
async function cwRestaurarHardware() {
  let g = {}; try { g = JSON.parse(localStorage.getItem(cwClaveHw()) || "{}"); } catch { /* */ }
  const t = cwPista(); if (!t || !Object.keys(g).length) return;
  CW.hwInicial = CW.hwInicial || cwAjustesActuales();
  try { await t.applyConstraints({ advanced: [g] }); } catch { /* algún ajuste ya no aplica */ }
}
let _tHw = null;
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.dataset.cwFx) {
    const c = CW.capas.find((x) => x.id === CW.sel); if (!c) return;
    const k = t.dataset.cwFx; c.fx = { ...CW_COLOR_DEF, ...(c.fx || {}), [k]: t.type === "color" ? t.value : Number(t.value) };
    $$(`[data-cw-fx="${k}"]`).forEach((o) => { if (o !== t) o.value = t.value; });
    if (t.type === "color") { const m = t.nextElementSibling; if (m) m.textContent = t.value; }
    cwGuardarLocal(); return;
  }
  if (t.dataset.cwHw) {
    const v = Number(t.value); const lbl = t.parentElement.querySelector(".cw-hwv"); if (lbl) lbl.textContent = Math.round(v * 100) / 100;
    clearTimeout(_tHw); _tHw = setTimeout(() => cwHw({ [t.dataset.cwHw]: v }), 60);
  }
});
document.addEventListener("change", async (ev) => {
  const t = ev.target;
  if (t.dataset.cwHwAuto) {
    const modo = t.dataset.cwHwAuto;
    if (await cwHw({ [modo]: t.checked ? "continuous" : "manual" })) { const r = t.closest(".cw-fila").querySelector("input[type=range]"); if (r) r.disabled = t.checked; }
  }
  if (t.matches("[data-cw-hw-luz]")) await cwHw({ torch: t.checked });
});
document.addEventListener("toggle", (ev) => {
  const d = ev.target; if (!d.matches?.("[data-cw-det]")) return;
  if (d.dataset.cwDet === "color") CW.colorAbierto = d.open; else CW.hwAbierto = d.open;
}, true);
document.addEventListener("click", async (ev) => {
  const t = ev.target;
  const pr = t.closest("[data-cw-preset]");
  if (pr) { const c = CW.capas.find((x) => x.id === CW.sel); if (!c) return; c.fx = { ...CW_COLOR_DEF, ...(CW_PRESETS_COLOR.find(([n]) => n === pr.dataset.cwPreset)?.[1] || {}) }; CW.colorAbierto = true; cwGuardarLocal(); cwPintarPanel(); return; }
  const tab = t.closest("[data-cw-hwtab]"); if (tab) { CW.hwTab = tab.dataset.cwHwtab; CW.hwAbierto = true; cwPintarPanel(); return; }
  const b = t.closest("[data-cw=color-defecto], [data-cw=hw-defecto]"); if (!b) return;
  if (b.dataset.cw === "color-defecto") { const c = CW.capas.find((x) => x.id === CW.sel); if (c) delete c.fx; CW.colorAbierto = true; cwGuardarLocal(); cwPintarPanel(); return; }
  // predeterminado: modos automáticos y el valor del centro de cada ajuste
  const cap = cwCapacidades(); const reset = {};
  for (const m of ["whiteBalanceMode", "exposureMode", "focusMode"]) if (Array.isArray(cap[m]) && cap[m].includes("continuous")) reset[m] = "continuous";
  for (const [k] of [...CW_HW_IMAGEN, ["zoom"], ["pan"], ["tilt"]]) { const c = cap[k]; if (c && typeof c.min === "number" && !["colorTemperature"].includes(k)) reset[k] = k === "zoom" ? c.min : k === "pan" || k === "tilt" ? Math.max(c.min, Math.min(c.max, 0)) : c.min + (c.max - c.min) / 2; }
  try { localStorage.removeItem(cwClaveHw()); } catch { /* */ }
  await cwHw(reset); try { localStorage.removeItem(cwClaveHw()); } catch { /* */ }
  CW.hwAbierto = true; cwPintarPanel(); toast("Cámara en sus valores predeterminados");
});
