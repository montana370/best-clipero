"""Clipora Studio — funciones pro (v3.1): clips compuestos, división automática por escenas, seguimiento de
movimiento, reencuadre automático, igualar color / color automático, kit de marca y fuentes propias, biblioteca de
fondos generados, separación de voz, guion a video, video largo a cortos, eliminación de muletillas y edición por
texto. Se monta en el mismo router `/api/studio`.
"""
from __future__ import annotations

import copy
import json
import logging
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

from fastapi import File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from . import media
from . import studio_ia as IA
from . import studio_render as R
from .store import _escribir, _leer, borrar_ruta, store
from .studio import DIR, _dir, _url, agregar_asset, guardar, leer, router, ruta_asset, _lock, _nombre_seguro

log = logging.getLogger("clipora.studio.pro")
DIR_FUENTES = DIR / "fuentes"
DIR_MARCA = DIR / "marca"
P_MARCA = DIR / "marca.json"
for d in (DIR_FUENTES, DIR_MARCA):
    d.mkdir(parents=True, exist_ok=True)


def _asset(pid: str, aid: str) -> tuple[dict, Path]:
    p = leer(pid)
    a = next((x for x in p["assets"] if x["id"] == aid), None)
    if not a:
        raise HTTPException(404, "Medio no encontrado")
    f = ruta_asset(pid, a)
    if not f or not f.exists():
        raise HTTPException(400, "Falta el archivo del medio")
    return a, f


def _leer_cuadro(f: Path, t: float, alto: int = 360):
    import cv2
    import numpy as np
    r = subprocess.run([R.FFMPEG, "-v", "error", "-nostdin", "-ss", f"{max(t, 0):.3f}", "-i", str(f), "-frames:v", "1",
                        "-vf", f"scale=-2:{alto}", "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True)
    if not r.stdout:
        return None
    return cv2.imdecode(np.frombuffer(r.stdout, np.uint8), cv2.IMREAD_COLOR)


# ====================================================================== división automática por escenas
@router.post("/proyectos/{pid}/escenas")
async def escenas(pid: str, request: Request):
    d = await request.json()
    a, f = _asset(pid, d.get("asset_id", ""))
    import asyncio
    ts = await asyncio.to_thread(R.escenas, f, float(d.get("umbral", 0.3)))
    s0, s1 = float(d.get("inicio", 0)), float(d.get("fin", 1e9))
    return {"cortes": [t for t in ts if s0 + 0.3 < t < s1 - 0.3]}


# ====================================================================== clips compuestos
@router.post("/proyectos/{pid}/compuesto")
async def compuesto(pid: str, request: Request):
    """Agrupa varios clips (video, audio, texto, efectos) en un solo bloque: se renderiza el grupo a un video
    de alta calidad y se guardan los clips originales para poder descomponerlo después."""
    d = await request.json()
    ids = set(d.get("clip_ids") or [])
    p = d.get("proyecto") or leer(pid)
    if len(ids) < 2:
        raise HTTPException(400, "Selecciona al menos 2 clips (Ctrl + clic)")
    sub = copy.deepcopy(p)
    t0 = min(c["timeline_start"] for t in p["tracks"] for c in t["clips"] if c["id"] in ids)
    t1 = max(c["timeline_end"] for t in p["tracks"] for c in t["clips"] if c["id"] in ids)
    originales = []
    for t in sub["tracks"]:
        t["clips"] = [c for c in t["clips"] if c["id"] in ids]
        for c in t["clips"]:
            originales.append({"track_id": t["id"], "track_type": t["type"], "clip": copy.deepcopy(c)})
            c["timeline_start"] = round(c["timeline_start"] - t0, 3)
            c["timeline_end"] = round(c["timeline_end"] - t0, 3)
    sub["captions"] = {"segments": []}
    sub["cover"] = None

    def tarea(j):
        tmp = _dir(pid) / "cache" / f"comp-{j['id']}"
        tmp.mkdir(parents=True, exist_ok=True)
        destino = _dir(pid) / "media" / f"compuesto-{IA.uid()[:6]}.mov"
        try:
            cmd, total = R.construir_comando(sub, destino, {"resolucion": str(min(p["canvas"]["width"], p["canvas"]["height"])),
                                                            "fps": p["canvas"].get("fps", 30), "calidad": "maxima", "alfa": True,
                                                            "formato": "mov", "normalizar": False, "duracion": t1 - t0},
                                             store.estilos(), tmp, lambda a: ruta_asset(pid, a), DIR_FUENTES)
            R.cola.ejecutar(j, cmd, total)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        a = agregar_asset(pid, destino, f"Clip compuesto ({len(ids)} capas).mov", "compuesto")
        return {"asset_id": a["id"], "inicio": t0, "fin": t1, "originales": originales}
    return R.cola.nuevo("compuesto", f"Clip compuesto ({len(ids)} capas)", tarea, pid=pid)


# ====================================================================== seguimiento de movimiento
@router.post("/proyectos/{pid}/seguimiento")
async def seguimiento(pid: str, request: Request):
    """Motion Tracking: sigue una zona del video (caja normalizada 0..1) entre dos tiempos del origen.
    Devuelve el centro y el tamaño de la zona cada ~1/10 s, para fijar textos, stickers o mosaicos."""
    d = await request.json()
    a, f = _asset(pid, d.get("asset_id", ""))
    s0, s1 = float(d.get("inicio", 0)), float(d.get("fin", 0))
    caja = d.get("caja") or {}
    import asyncio
    return {"puntos": await asyncio.to_thread(_seguir, f, s0, s1, caja)}


def _seguir(f: Path, s0: float, s1: float, caja: dict) -> list[dict]:
    import cv2
    import numpy as np
    alto = 360
    fps_m = 10
    p = subprocess.Popen([R.FFMPEG, "-v", "error", "-nostdin", "-ss", f"{s0:.3f}", "-i", str(f), "-t", f"{max(0.2, s1 - s0):.3f}",
                          "-vf", f"fps={fps_m},scale=-2:{alto}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
                         stdout=subprocess.PIPE)
    info = media.probe(f)
    W = int(round(info["ancho"] * alto / max(info["alto"], 1) / 2) * 2)
    tam = W * alto * 3
    x, y = float(caja.get("x", 0.4)) * W, float(caja.get("y", 0.4)) * alto
    w, h = max(8, float(caja.get("w", 0.2)) * W), max(8, float(caja.get("h", 0.2)) * alto)
    tracker = None
    for nombre in ("TrackerCSRT_create", "TrackerKCF_create", "TrackerMIL_create"):
        fn = getattr(cv2, nombre, None) or getattr(getattr(cv2, "legacy", None), nombre, None)
        if fn:
            try:
                tracker = fn()
                break
            except Exception:  # noqa: BLE001
                tracker = None
    puntos, i, plantilla = [], 0, None
    while True:
        b = p.stdout.read(tam)
        if len(b) < tam:
            break
        fr = np.frombuffer(b, np.uint8).reshape(alto, W, 3)
        if i == 0:
            if tracker:
                tracker.init(fr, (int(x), int(y), int(w), int(h)))
            plantilla = fr[int(y):int(y + h), int(x):int(x + w)].copy()
        else:
            ok = False
            if tracker:
                ok, bb = tracker.update(fr)
                if ok:
                    x, y, w, h = bb
            if not ok and plantilla is not None and plantilla.size:
                # respaldo: búsqueda de la plantilla alrededor de la última posición
                m = int(max(w, h))
                x0, y0 = int(max(0, x - m)), int(max(0, y - m))
                zona = fr[y0:int(min(alto, y + h + m)), x0:int(min(W, x + w + m))]
                if zona.shape[0] >= plantilla.shape[0] and zona.shape[1] >= plantilla.shape[1]:
                    r = cv2.matchTemplate(zona, plantilla, cv2.TM_CCOEFF_NORMED)
                    _, _, _, loc = cv2.minMaxLoc(r)
                    x, y = x0 + loc[0], y0 + loc[1]
        puntos.append({"t": round(s0 + i / fps_m, 3), "cx": round((x + w / 2) / W, 4), "cy": round((y + h / 2) / alto, 4),
                       "w": round(w / W, 4), "h": round(h / alto, 4)})
        i += 1
    p.wait()
    return puntos


# ====================================================================== reencuadre automático
@router.post("/proyectos/{pid}/reencuadre")
async def reencuadre(pid: str, request: Request):
    """Auto Reframe: busca la cara (o lo que más se mueve) cada cierto tiempo; el editor lo convierte en
    keyframes de posición con la velocidad de seguimiento elegida."""
    d = await request.json()
    a, f = _asset(pid, d.get("asset_id", ""))
    s0, s1 = float(d.get("inicio", 0)), float(d.get("fin", 0))
    paso = max(0.25, float(d.get("paso", 0.5)))
    import asyncio

    def correr():
        import cv2
        out, previo = [], None
        t = s0
        while t <= s1 + 1e-3:
            fr = _leer_cuadro(f, t)
            if fr is None:
                break
            H_, W_ = fr.shape[:2]
            caras = media.caras_yunet(fr)
            if caras:
                x, y, w, h = max(caras, key=lambda c: c[2] * c[3])
                out.append({"t": round(t, 3), "cx": (x + w / 2) / W_, "cy": (y + h / 2) / H_, "cara": True})
            else:
                g = cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY)
                if previo is not None and previo.shape == g.shape:
                    dif = cv2.GaussianBlur(cv2.absdiff(g, previo), (21, 21), 0)
                    _, _, _, loc = cv2.minMaxLoc(dif)
                    out.append({"t": round(t, 3), "cx": loc[0] / W_, "cy": loc[1] / H_, "cara": False})
                else:
                    out.append({"t": round(t, 3), "cx": 0.5, "cy": 0.5, "cara": False})
                previo = g
            t += paso
        return out
    return {"puntos": await asyncio.to_thread(correr)}


# ====================================================================== color: igualar y automático
def _stats(img):
    import numpy as np
    x = img.reshape(-1, 3).astype(np.float32)
    return x.mean(0)[::-1], x.std(0)[::-1]       # RGB


@router.post("/proyectos/{pid}/color-match")
async def color_match(pid: str, request: Request):
    """Color Match: ajusta ganancia y desplazamiento por canal para que el clip se parezca al de referencia."""
    d = await request.json()
    _, f = _asset(pid, d.get("asset_id", ""))
    _, fr = _asset(pid, d.get("ref_asset_id", ""))
    a_img, b_img = _leer_cuadro(f, float(d.get("t", 0))), _leer_cuadro(fr, float(d.get("ref_t", 0)))
    if a_img is None or b_img is None:
        raise HTTPException(400, "No se pudo leer un cuadro")
    ma, sa = _stats(a_img)
    mb, sb = _stats(b_img)
    out = {}
    for i, ch in enumerate("rgb"):
        g = float(min(max(sb[i] / max(sa[i], 1), 0.5), 2))
        out[ch] = [round(g, 4), round(float(mb[i] - ma[i] * g), 2)]
    return {"match": out}


@router.post("/proyectos/{pid}/color-auto")
async def color_auto(pid: str, request: Request):
    """Ajuste automático en un clic: exposición, contraste, temperatura y saturación según el cuadro."""
    import numpy as np
    d = await request.json()
    _, f = _asset(pid, d.get("asset_id", ""))
    img = _leer_cuadro(f, float(d.get("t", 0)))
    if img is None:
        raise HTTPException(400, "No se pudo leer el cuadro")
    rgb = img[:, :, ::-1].astype(np.float32) / 255
    lum = rgb.mean(2)
    media_l = float(lum.mean())
    p5, p95 = np.percentile(lum, 5), np.percentile(lum, 95)
    r, g, b = (float(rgb[:, :, i].mean()) for i in range(3))
    sat = float((rgb.max(2) - rgb.min(2)).mean())
    return {"color_grading": {
        "exposure": round(float(np.clip((0.48 - media_l) * 2.2, -0.6, 0.6)), 3),
        "contrast": round(float(np.clip((0.75 - (p95 - p5)) * 0.9, -0.3, 0.5)), 3),
        "temperature": round(float(np.clip((b - r) * 2.5, -0.5, 0.5)), 3),
        "saturation": round(float(np.clip((0.22 - sat) * 1.5, -0.2, 0.4)), 3),
        "blacks": round(float(np.clip(-p5 * 2, -0.5, 0)), 3), "whites": round(float(np.clip((0.95 - p95) * 2, 0, 0.5)), 3)}}


# ====================================================================== kit de marca y fuentes propias
def marca() -> dict:
    m = _leer(P_MARCA, None) or {"logos": [], "paletas": [["#FF3D6E", "#FF8A1F", "#FFD52E", "#FFFFFF", "#111111"]], "nombre": ""}
    m["fuentes"] = [{"archivo": f.name, "familia": f.stem.replace("_", " "), "url": f"/api/studio/fuentes/{f.name}"}
                    for f in sorted(DIR_FUENTES.iterdir()) if f.suffix.lower() in (".ttf", ".otf", ".woff", ".woff2")]
    return m


@router.get("/marca")
def get_marca():
    return marca()


@router.put("/marca")
async def put_marca(request: Request):
    d = await request.json()
    m = marca()
    for k in ("paletas", "nombre", "logos"):
        if k in d:
            m[k] = d[k]
    m.pop("fuentes", None)
    _escribir(P_MARCA, m)
    return marca()


@router.post("/marca/logo")
async def marca_logo(archivo: UploadFile = File(...)):
    f = DIR_MARCA / f"{IA.uid()[:6]}-{_nombre_seguro(archivo.filename)}"
    f.write_bytes(await archivo.read())
    m = marca()
    m["logos"] = m.get("logos", []) + [{"archivo": f.name, "url": f"/api/studio/marca/{f.name}"}]
    m.pop("fuentes", None)
    _escribir(P_MARCA, m)
    return marca()


@router.get("/marca/{nombre}")
def marca_archivo(nombre: str):
    f = DIR_MARCA / Path(nombre).name
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f)


@router.post("/proyectos/{pid}/marca-logo")
async def logo_a_proyecto(pid: str, request: Request):
    d = await request.json()
    f = DIR_MARCA / Path(d.get("archivo", "")).name
    if not f.is_file():
        raise HTTPException(404)
    destino = _dir(pid) / "media" / f"logo-{f.name}"
    if not destino.exists():
        shutil.copy2(f, destino)
    return agregar_asset(pid, destino, f"Logo {f.name}", "logo")


@router.post("/fuentes")
async def subir_fuente(archivo: UploadFile = File(...)):
    n = _nombre_seguro(archivo.filename)
    if Path(n).suffix.lower() not in (".ttf", ".otf", ".woff", ".woff2"):
        raise HTTPException(400, "Sube una fuente .ttf, .otf o .woff")
    (DIR_FUENTES / n).write_bytes(await archivo.read())
    return marca()


@router.get("/fuentes/{nombre}")
def fuente(nombre: str):
    f = DIR_FUENTES / Path(nombre).name
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f)


@router.delete("/fuentes/{nombre}")
def borrar_fuente(nombre: str):
    borrar_ruta(DIR_FUENTES / Path(nombre).name)
    return marca()


# ====================================================================== biblioteca integrada (generada en tu equipo)
BIBLIOTECA = {
    "degradado-atardecer": ("Degradado animado · atardecer", "gradients=s={s}:c0=0xff3d6e:c1=0xff8a1f:c2=0xffd52e:n=3:speed=0.015:d={d}"),
    "degradado-oceano": ("Degradado animado · océano", "gradients=s={s}:c0=0x0b3d91:c1=0x00c2c7:c2=0x5aa9ff:n=3:speed=0.012:d={d}"),
    "degradado-neon": ("Degradado animado · neón", "gradients=s={s}:c0=0xff3ddb:c1=0x3d5aff:c2=0x01cdfe:n=3:speed=0.02:d={d}"),
    "degradado-bosque": ("Degradado animado · bosque", "gradients=s={s}:c0=0x0f3d2e:c1=0x3ddc84:n=2:speed=0.01:d={d}"),
    "pantalla-verde": ("Pantalla verde", "color=c=0x00ff00:s={s}:d={d}"),
    "pantalla-azul": ("Pantalla azul", "color=c=0x0047bb:s={s}:d={d}"),
    "negro": ("Fondo negro", "color=c=black:s={s}:d={d}"),
    "blanco": ("Fondo blanco", "color=c=white:s={s}:d={d}"),
    "particulas": ("Partículas", "cellauto=s={s2}:rule=18:random_fill_ratio=0.03:d={d},scale={s}:flags=neighbor,lutrgb=r='val*1':g='val*0.55':b='val*0.2'"),
    "vida": ("Patrón vivo", "life=s={s2}:mold=10:r=24:ratio=0.1:death_color=#2a0a12:life_color=#ff8a1f:d={d},scale={s}:flags=neighbor"),
    "fractal": ("Fractal hipnótico", "mandelbrot=s={s2}:r=30:end_scale=0.3,trim=duration={d},scale={s}"),
    "ruido-tv": ("Estática de TV", "color=c=gray:s={s}:d={d},noise=alls=100:allf=t+u,hue=s=0"),
    "intro-cuenta": ("Intro · cuenta regresiva", "color=c=0x0d0a0c:s={s}:d={d},drawgrid=w=iw/8:h=ih/8:t=2:c=white@0.06"),
    "barras": ("Barras de color (outro retro)", "smptehdbars=s={s}:d={d}"),
}


@router.get("/biblioteca-catalogo")
def catalogo():
    return [{"id": k, "nombre": v[0]} for k, v in BIBLIOTECA.items()]


@router.post("/proyectos/{pid}/biblioteca")
async def generar_biblioteca(pid: str, request: Request):
    d = await request.json()
    p = leer(pid)
    tipo = d.get("tipo")
    if tipo not in BIBLIOTECA:
        raise HTTPException(404)
    W, H = p["canvas"]["width"], p["canvas"]["height"]
    k = 720 / max(W, H)
    s = f"{int(W * k) // 2 * 2}x{int(H * k) // 2 * 2}"
    s2 = f"{int(W * k / 4) // 2 * 2}x{int(H * k / 4) // 2 * 2}"
    dur = float(d.get("duracion", 10))
    destino = _dir(pid) / "media" / f"lib-{tipo}-{IA.uid()[:4]}.mp4"
    filtro = BIBLIOTECA[tipo][1].format(s=s, s2=s2, d=dur)

    def tarea(j):
        R.cola.ejecutar(j, [R.FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error",
                            "-f", "lavfi", "-i", filtro, "-t", f"{dur:.2f}", "-r", "30", "-c:v", "libx264", "-crf", "18",
                            "-pix_fmt", "yuv420p", str(destino)], dur)
        a = agregar_asset(pid, destino, f"{BIBLIOTECA[tipo][0]}.mp4", "stock")
        return {"asset_id": a["id"]}
    return R.cola.nuevo("biblioteca", BIBLIOTECA[tipo][0], tarea, pid=pid)


# ====================================================================== separar voz y música (Demucs, opcional)
def demucs_disponible() -> bool:
    try:
        import demucs  # noqa: F401
        return True
    except ImportError:
        return False


@router.post("/audio/instalar-demucs")
def instalar_demucs():
    r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "demucs"], capture_output=True, text=True)
    if r.returncode != 0:
        raise HTTPException(400, "No se pudo instalar: " + (r.stderr or r.stdout)[-300:])
    return {"mensaje": "Separador de voz instalado (Demucs)"}


@router.post("/proyectos/{pid}/separar-voz")
async def separar_voz(pid: str, request: Request):
    """Aislamiento vocal: separa la voz de la música en dos medios nuevos (voz y pista instrumental)."""
    d = await request.json()
    a, f = _asset(pid, d.get("asset_id", ""))
    base = Path(a["name"]).stem[:40]

    def tarea(j):
        tmp = _dir(pid) / "cache" / f"sep-{j['id']}"
        tmp.mkdir(parents=True, exist_ok=True)
        wav = tmp / "entrada.wav"
        media.run([R.FFMPEG, "-y", "-v", "error", "-i", str(f), "-vn", "-ac", "2", "-ar", "44100", str(wav)])
        if demucs_disponible():
            j["mensaje"] = "Separando con IA (Demucs)… puede tardar"
            r = subprocess.run([sys.executable, "-m", "demucs", "--two-stems", "vocals", "-o", str(tmp), str(wav)],
                               capture_output=True, text=True)
            if r.returncode != 0:
                raise RuntimeError("Demucs falló: " + r.stderr[-400:])
            voz = next(tmp.rglob("vocals.wav"))
            resto = next(tmp.rglob("no_vocals.wav"))
        else:
            j["mensaje"] = "Separando (método rápido por canales)…"
            voz, resto = tmp / "voz.wav", tmp / "musica.wav"
            media.run([R.FFMPEG, "-y", "-v", "error", "-i", str(wav), "-af",
                       "pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,dialoguenhance,highpass=f=90,lowpass=f=9000", str(voz)])
            media.run([R.FFMPEG, "-y", "-v", "error", "-i", str(wav), "-af", "pan=stereo|c0=c0-c1|c1=c1-c0", str(resto)])
        out = {}
        for nombre, src, kind in (("voz", voz, "voz"), ("música", resto, "music")):
            dst = _dir(pid) / "media" / f"{IA.uid()[:6]}-{base}-{'voz' if kind == 'voz' else 'musica'}.wav"
            shutil.copy2(src, dst)
            out[kind] = agregar_asset(pid, dst, f"{base} ({nombre}).wav", kind)["id"]
        shutil.rmtree(tmp, ignore_errors=True)
        return {"assets": out, "metodo": "demucs" if demucs_disponible() else "canales"}
    return R.cola.nuevo("separar", f"Separar voz · {a['name'][:40]}", tarea, pid=pid)


# ====================================================================== guion a video
@router.post("/proyectos/{pid}/guion-a-video")
async def guion_a_video(pid: str, request: Request):
    """Script to Video: por cada escena del guion crea la voz en off (TTS), busca un video de stock (Pexels,
    si tienes la clave) y pone el texto en pantalla y los subtítulos."""
    d = await request.json()
    g = d.get("guion") or {}
    escenas = g.get("escenas") or []
    if not escenas:
        raise HTTPException(400, "El guion no tiene escenas")
    voz = d.get("voz") or "sapi:"

    def tarea(j):
        from . import broll
        p = leer(pid)
        vertical = p["canvas"]["height"] > p["canvas"]["width"]
        tv = IA.pista(p, "video")
        ta = next((t for t in p["tracks"] if t["type"] == "audio" and t.get("name") == "Voz"), None)
        if not ta:
            ta = IA.pista(p, "audio", nombre="Voz")
            ta["name"] = "Voz"
        tt = IA.pista(p, "text")
        t = max([c["timeline_end"] for c in tv["clips"]] + [0])
        palabras = []
        for i, e in enumerate(escenas):
            j["mensaje"] = f"Escena {i + 1}/{len(escenas)}: voz…"
            j["progreso"] = round(i * 100 / len(escenas), 1)
            texto = str(e.get("voz") or "").strip()
            dur = 3.0
            if texto:
                try:
                    fa = IA.tts(texto, voz, _dir(pid) / "media" / f"voz-{IA.uid()[:6]}")
                    info = media.probe(fa)
                    dur = max(1.5, info["duracion"])
                    a = {"id": IA.uid("asset_"), "type": "audio", "name": f"Voz escena {i + 1}{fa.suffix}", "kind": "voz",
                         "file": fa.relative_to(_dir(pid)).as_posix(), "source_url": _url(pid, fa.relative_to(_dir(pid)).as_posix()),
                         "proxy_url": _url(pid, fa.relative_to(_dir(pid)).as_posix()), "estado": "listo",
                         "metadata": {"duration": info["duracion"], "has_audio": True}}
                    p["assets"].append(a)
                    ta["clips"].append(IA.nuevo_clip(a, t, dur, source_out=dur))
                    pals = texto.split()
                    for k_, w in enumerate(pals):
                        palabras.append({"t": w, "ini": t + dur * k_ / len(pals), "fin": t + dur * (k_ + 1) / len(pals)})
                except Exception as ex:  # noqa: BLE001
                    log.warning("TTS escena %s: %s", i, ex)
            clip = None
            if broll.clave_pexels():
                j["mensaje"] = f"Escena {i + 1}/{len(escenas)}: buscando video…"
                try:
                    res = broll.buscar(str(e.get("visual") or g.get("titulo") or "video")[:80], vertical, n=3)
                    if res:
                        fv = broll.descargar(res[0])
                        dst = _dir(pid) / "media" / f"stock-{fv.name}"
                        if not dst.exists():
                            shutil.copy2(fv, dst)
                        info = media.probe(dst)
                        a = {"id": IA.uid("asset_"), "type": "video", "name": f"Stock escena {i + 1}.mp4", "kind": "stock",
                             "file": dst.relative_to(_dir(pid)).as_posix(), "source_url": _url(pid, dst.relative_to(_dir(pid)).as_posix()),
                             "proxy_url": None, "estado": "preparando",
                             "metadata": {"duration": info["duracion"], "width": info["ancho"], "height": info["alto"],
                                          "fps": info["fps"], "has_audio": False}}
                        p["assets"].append(a)
                        clip = IA.nuevo_clip(a, t, min(dur, info["duracion"]), fit="cover", volume=0)
                except Exception as ex:  # noqa: BLE001
                    log.warning("Stock escena %s: %s", i, ex)
            if not clip:
                clip = IA.nuevo_clip(None, t, dur, placeholder=True, fit="cover")
            clip["transition_in"] = {"type": "fundido" if i else "ninguna", "duration": 0.3}
            tv["clips"].append(clip)
            if e.get("texto_pantalla"):
                tt["clips"].append(IA.clip_texto(str(e["texto_pantalla"]), t, dur, y=-p["canvas"]["height"] * 0.25, animacion="pop"))
            t += dur
        if palabras:
            p["captions"] = {**(p.get("captions") or {}), "segments": IA.palabras_a_segmentos(palabras)}
        with _lock:
            q = leer(pid)
            q.update(tracks=p["tracks"], captions=p["captions"])
            ids = {a["id"] for a in q["assets"]}
            q["assets"] += [a for a in p["assets"] if a["id"] not in ids]
            guardar(q)
        from .studio import preparar_asset
        for a in p["assets"]:
            if a.get("estado") == "preparando":
                preparar_asset(pid, a["id"])
        return {"escenas": len(escenas), "duracion": round(t, 1)}
    return R.cola.nuevo("guion", f"Guion a video: {str(g.get('titulo', ''))[:40]}", tarea, pid=pid)


# ====================================================================== video largo a cortos (motor de Clipora)
@router.post("/proyectos/{pid}/a-shorts")
async def a_shorts(pid: str, request: Request):
    """Long Video to Shorts: crea un proyecto de Clipora con este medio para sacar clips virales verticales
    con subtítulos (sin volver a subirlo)."""
    d = await request.json()
    a, f = _asset(pid, d.get("asset_id", ""))
    from . import trabajos
    from .servidor import _opciones
    op = _opciones({"modo": d.get("modo", "con-ia" if IA.ia_lista() else "sin-ia"), "duracion": d.get("duracion", "15-60"),
                    "formato": "9:16", "subtitulos": True})
    cp = store.crear_proyecto(tipo="video", nombre=Path(a["name"]).stem, nombre_auto=False, opciones=op, espacio="personal")
    destino = store.dir_proyecto(cp["id"]) / f"fuente{f.suffix.lower() or '.mp4'}"
    try:
        destino.hardlink_to(f)
    except OSError:
        shutil.copy2(f, destino)
    store.actualizar_proyecto(cp["id"], fuente=str(destino))
    trabajos.procesar_video(cp["id"])
    return {"clipora_id": cp["id"]}


# ====================================================================== texto convertido a imagen (curvo, burbuja, 3D…)
@router.put("/proyectos/{pid}/texto-png/{cid}")
async def texto_png(pid: str, cid: str, archivo: UploadFile = File(...)):
    cid = re.sub(r"[^\w-]", "", cid)[:60]
    f = _dir(pid) / "media" / f"texto-{cid}.png"
    f.write_bytes(await archivo.read())
    aid = f"asset_txt_{cid}"
    with _lock:
        p = leer(pid)
        a = next((x for x in p["assets"] if x["id"] == aid), None)
        import cv2
        import numpy as np
        img = cv2.imdecode(np.fromfile(str(f), np.uint8), cv2.IMREAD_UNCHANGED)
        md = {"width": int(img.shape[1]), "height": int(img.shape[0]), "duration": 5, "has_audio": False}
        if not a:
            a = {"id": aid, "type": "image", "name": f"Texto {cid}.png", "kind": "texto", "file": f"media/{f.name}",
                 "source_url": _url(pid, f"media/{f.name}"), "proxy_url": _url(pid, f"media/{f.name}"), "estado": "listo",
                 "metadata": md, "oculto": True}
            p["assets"].append(a)
        else:
            a["metadata"] = md
        guardar(p)
    return a


# ====================================================================== estado de los extras
@router.get("/pro/estado")
def estado():
    import cv2
    return {"demucs": demucs_disponible(), "tracker": any(hasattr(cv2, n) or hasattr(getattr(cv2, "legacy", None), n)
                                                          for n in ("TrackerCSRT_create", "TrackerKCF_create", "TrackerMIL_create")),
            "av1": R.media.tiene_encoder("libsvtav1") or R.media.tiene_encoder("libaom-av1"),
            "efectos": list(R.EFECTOS) + list(R.EFECTOS_EXTRA), "voces": list(R.VOCES), "transiciones": R.TRANSICIONES,
            "blend": sorted(R.BLEND), "biblioteca": catalogo(), "time": time.time(), "json": bool(json)}
