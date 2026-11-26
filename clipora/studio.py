"""Clipora Studio — API del editor tipo CapCut (Video Studio, Design Studio, AI Studio, Smart Insight & Templates).

Se monta en el mismo servidor de Clipora (`/api/studio/...`). Datos en `data/clipora/studio/`:
  proyectos/<id>/proyecto.json   JSON Core (fuente única de verdad)
  proyectos/<id>/media/          originales subidos / generados
  proyectos/<id>/cache/          proxies ≤720p, tiras de miniaturas, formas de onda, beats
  proyectos/<id>/exports/        renders
  disenos/<id>.json + .png       Design Studio
"""
from __future__ import annotations

import copy
import json
import logging
import mimetypes
import re
import shutil
import threading
import time
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse, Response

from . import media
from . import studio_ia as IA
from . import studio_render as R
from .store import DATA, _escribir, _leer, borrar_en_segundo_plano, borrar_ruta, store

log = logging.getLogger("clipora.studio")
router = APIRouter(prefix="/api/studio")

DIR = DATA / "studio"
DIR_P = DIR / "proyectos"
DIR_D = DIR / "disenos"
DIR_LIB = DIR / "biblioteca"
for d in (DIR_P, DIR_D, DIR_LIB):
    d.mkdir(parents=True, exist_ok=True)
_lock = threading.RLock()
_borrados: set[str] = set()

EXT_VIDEO = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi", ".ts", ".gif"}
EXT_AUDIO = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"}
EXT_IMG = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}


# ====================================================================== almacenamiento
def _dir(pid: str) -> Path:
    if not re.fullmatch(r"[\w-]{3,80}", pid or ""):
        raise HTTPException(400, "Id inválido")
    return DIR_P / pid


def leer(pid: str) -> dict:
    if pid in _borrados:
        raise HTTPException(404, "Proyecto no encontrado")
    p = _leer(_dir(pid) / "proyecto.json", None)
    if not p:
        raise HTTPException(404, "Proyecto no encontrado")
    return p


def guardar(p: dict) -> dict:
    if p["project_id"] in _borrados:
        return p
    with _lock:
        p["actualizado"] = time.time()
        _escribir(_dir(p["project_id"]) / "proyecto.json", p)
    return p


def nuevo_proyecto(nombre: str = "Proyecto sin título", aspecto: str = "9:16", fps: int = 30) -> dict:
    pid = "st-" + time.strftime("%Y%m%d-%H%M%S-") + IA.uid()[:5]
    d = _dir(pid)
    for sub in ("media", "cache", "exports"):
        (d / sub).mkdir(parents=True, exist_ok=True)
    w, h = IA.ASPECTOS.get(aspecto, (1080, 1920))
    p = {"project_id": pid, "name": nombre, "workspace": "video_studio", "creado": time.time(),
         "canvas": {"width": w, "height": h, "fps": fps, "aspect_ratio": aspecto, "background_color": "#000000"},
         "assets": [],
         "tracks": [
             {"id": IA.uid("trk_"), "type": "video", "name": "V1", "order": 0, "muted": False, "hidden": False, "locked": False, "solo": False, "clips": []},
             {"id": IA.uid("trk_"), "type": "audio", "name": "A1", "order": 1, "muted": False, "hidden": False, "locked": False, "solo": False, "clips": []},
             {"id": IA.uid("trk_"), "type": "text", "name": "T1", "order": 2, "muted": False, "hidden": False, "locked": False, "solo": False, "clips": []},
         ],
         "captions": {"language": "es", "template_id": "pop-verde", "segments": [], "y": None},
         "markers": [], "ai_history": [], "export": {"resolucion": "1080", "fps": fps, "codec": "h264", "formato": "mp4", "calidad": "alta"}}
    return guardar(p)


def resumen(p: dict) -> dict:
    return {"project_id": p["project_id"], "name": p.get("name"), "canvas": p.get("canvas"), "creado": p.get("creado"),
            "actualizado": p.get("actualizado"), "duracion": R.duracion_proyecto(p),
            "n_assets": len(p.get("assets", [])), "portada": next((a.get("thumb") for a in p.get("assets", []) if a.get("thumb")), None)}


def ruta_asset(pid: str, a: dict) -> Path | None:
    if not a.get("file"):
        return None
    f = Path(a["file"])
    return f if f.is_absolute() else _dir(pid) / f


def _url(pid: str, rel: str) -> str:
    return f"/api/studio/proyectos/{pid}/archivo/{rel}"


def _act_asset(pid: str, aid: str, **campos) -> None:
    with _lock:
        try:
            p = leer(pid)
        except HTTPException:
            return
        for a in p["assets"]:
            if a["id"] == aid:
                md = campos.pop("metadata", None)
                a.update(campos)
                if md:
                    a.setdefault("metadata", {}).update(md)
        guardar(p)


def preparar_asset(pid: str, aid: str) -> None:
    """En segundo plano: info, proxy, miniaturas, forma de onda y beats."""
    def correr():
        try:
            p = leer(pid)
            a = next(x for x in p["assets"] if x["id"] == aid)
            f = ruta_asset(pid, a)
            cache = _dir(pid) / "cache"
            cache.mkdir(exist_ok=True)
            if a["type"] == "image":
                import cv2
                import numpy as np
                img = cv2.imdecode(np.fromfile(str(f), np.uint8), cv2.IMREAD_UNCHANGED)
                h, w = img.shape[:2]
                _act_asset(pid, aid, estado="listo", thumb=_url(pid, a["file"]), proxy_url=_url(pid, a["file"]),
                           metadata={"width": w, "height": h, "duration": 5, "has_audio": False})
                return
            info = media.probe(f)
            md = {"duration": info["duracion"], "width": info["ancho"], "height": info["alto"], "fps": info["fps"],
                  "has_audio": info["tiene_audio"], "vcodec": info["vcodec"]}
            if a["type"] == "audio" or (not info["ancho"] and info["tiene_audio"]):
                _act_asset(pid, aid, type="audio", metadata=md, proxy_url=_url(pid, a["file"]), estado="analizando")
                picos = R.picos_audio(f)
                (cache / f"{aid}-picos.json").write_text(json.dumps(picos))
                b = R.detectar_beats(f) if info["duracion"] < 1200 else {"bpm": 0, "beats": [], "golpes": []}
                _act_asset(pid, aid, estado="listo", picos=_url(pid, f"cache/{aid}-picos.json"),
                           metadata={"beats": b["beats"], "bpm": b["bpm"], "golpes": b["golpes"]})
                return
            _act_asset(pid, aid, metadata=md, estado="preparando")
            th = cache / f"{aid}-thumb.jpg"
            R.cuadro(f, min(1.0, info["duracion"] / 3), th)
            _act_asset(pid, aid, thumb=_url(pid, f"cache/{th.name}"))
            alfa = R.tiene_alfa(f)
            necesita_proxy = alfa or not (info["vcodec"] == "h264" and info["alto"] <= 1080 and f.suffix.lower() in (".mp4", ".m4v", ".mov"))
            if alfa:
                _act_asset(pid, aid, metadata={"alpha": True})
            if necesita_proxy:
                px = cache / f"{aid}-proxy.{'webm' if alfa else 'mp4'}"
                R.proxy(f, px)
                _act_asset(pid, aid, proxy_url=_url(pid, f"cache/{px.name}"))
            else:
                _act_asset(pid, aid, proxy_url=_url(pid, a["file"]))
            tira = cache / f"{aid}-tira.jpg"
            n = int(min(40, max(6, info["duracion"] / 2)))
            R.tira(f, tira, info["duracion"], n=n)
            _act_asset(pid, aid, tira=_url(pid, f"cache/{tira.name}"), tira_n=n)
            if info["tiene_audio"]:
                picos = R.picos_audio(f)
                (cache / f"{aid}-picos.json").write_text(json.dumps(picos))
                _act_asset(pid, aid, picos=_url(pid, f"cache/{aid}-picos.json"))
            _act_asset(pid, aid, estado="listo")
        except HTTPException:
            pass
        except Exception as e:  # noqa: BLE001
            log.exception("preparar asset %s", aid)
            _act_asset(pid, aid, estado="error", error=str(e)[-300:])
    threading.Thread(target=correr, daemon=True, name=f"asset-{aid}").start()


def agregar_asset(pid: str, archivo: Path, nombre: str, kind: str = "", tipo: str | None = None, extra: dict | None = None) -> dict:
    ext = archivo.suffix.lower()
    tipo = tipo or ("image" if ext in EXT_IMG else "audio" if ext in EXT_AUDIO else "video")
    rel = archivo.relative_to(_dir(pid)).as_posix() if archivo.is_relative_to(_dir(pid)) else str(archivo)
    a = {"id": IA.uid("asset_"), "type": tipo, "name": nombre, "kind": kind, "file": rel, "source_url": _url(pid, rel),
         "proxy_url": None, "estado": "preparando", "metadata": {}, "creado": time.time(), **(extra or {})}
    with _lock:
        p = leer(pid)
        p["assets"].append(a)
        guardar(p)
    preparar_asset(pid, a["id"])
    return a


def _nombre_seguro(n: str) -> str:
    n = re.sub(r"[^\w.\- ]+", "_", Path(n or "archivo").name).strip() or "archivo"
    return n[-90:]


# ====================================================================== contexto para EditPilot
class Ctx:
    def __init__(self, pid: str) -> None:
        self.pid = pid

    def _ruta(self, a: dict) -> Path:
        r = ruta_asset(self.pid, a)
        if not r or not r.exists():
            raise ValueError(f"Falta el archivo de «{a.get('name')}»")
        return r

    def silencios(self, a, umbral, minimo):
        return R.silencios(self._ruta(a), umbral, minimo)

    def beats(self, a):
        md = a.get("metadata") or {}
        if md.get("beats"):
            return {"beats": md["beats"], "bpm": md.get("bpm")}
        b = R.detectar_beats(self._ruta(a))
        a.setdefault("metadata", {}).update(beats=b["beats"], bpm=b["bpm"], golpes=b["golpes"])
        return b

    def escenas(self, a):
        return R.escenas(self._ruta(a))

    def sfx(self, p, nombre):
        f = _dir(self.pid) / "media" / f"sfx-{nombre}-{IA.uid()[:4]}.wav"
        IA.generar_sfx(nombre, f)
        info = media.probe(f)
        a = {"id": IA.uid("asset_"), "type": "audio", "name": f"SFX {nombre}", "kind": "sfx",
             "file": f.relative_to(_dir(self.pid)).as_posix(), "source_url": _url(self.pid, f"media/{f.name}"),
             "proxy_url": _url(self.pid, f"media/{f.name}"), "estado": "listo",
             "metadata": {"duration": info["duracion"], "has_audio": True}}
        p["assets"].append(a)
        return a

    def transcribir(self, p, idioma="es"):
        return transcribir_timeline(self.pid, p, idioma)


def transcribir_timeline(pid: str, p: dict, idioma: str = "es", incluir_musica: bool = False) -> list[dict]:
    """Auto Captions: transcribe (Whisper, palabra por palabra) el audio de los clips de video y de voz del
    timeline y lo pasa a tiempos del timeline (respeta recortes y velocidad)."""
    from . import subtitulos
    if not subtitulos.whisper_disponible():
        raise RuntimeError("Falta el motor de subtítulos: Ajustes › IA › «Instalar todo»")
    A = {a["id"]: a for a in p["assets"]}
    modelo = store.ajustes().get("whisper_modelo", "small")
    palabras = []
    tmp = _dir(pid) / "cache"
    for t in p["tracks"]:
        if t["type"] not in ("video", "audio") or t.get("muted"):
            continue
        for c in t["clips"]:
            a = A.get(c.get("asset_id"))
            if not a or a.get("kind") in (("sfx",) if incluir_musica else ("music", "sfx")) or a["type"] == "image" \
                    or not (a.get("metadata") or {}).get("has_audio", True):
                continue
            f = ruta_asset(pid, a)
            if not f or not f.exists():
                continue
            for (s0, s1, t0, vel) in R.tramos_velocidad(c):
                wav = tmp / f"tr-{IA.uid()}.wav"
                media.extraer_wav(f, wav, s0, s1 - s0)
                try:
                    ws = subtitulos.transcribir(wav, modelo, None if idioma == "auto" else idioma)
                finally:
                    wav.unlink(missing_ok=True)
                for w in ws:
                    palabras.append({"t": w["t"], "ini": round(t0 + w["ini"] / vel, 3), "fin": round(t0 + w["fin"] / vel, 3)})
    if not palabras:
        raise RuntimeError("No se detectó voz en los clips del timeline")
    return IA.palabras_a_segmentos(palabras)


# ====================================================================== rutas: proyectos
@router.get("/proyectos")
def lista():
    out = []
    for d in DIR_P.iterdir():
        if d.name in _borrados or not d.is_dir():
            continue
        p = _leer(d / "proyecto.json", None)
        if p:
            out.append(resumen(p))
    return sorted(out, key=lambda x: x.get("actualizado") or 0, reverse=True)


@router.post("/proyectos")
async def crear(request: Request):
    d = await request.json()
    p = nuevo_proyecto(str(d.get("name") or "Proyecto sin título")[:120], d.get("aspect", "9:16"), int(d.get("fps", 30)))
    if d.get("template_id"):
        IA.aplicar_plantilla(p, d["template_id"], d.get("valores") or {})
        guardar(p)
    return p


@router.get("/proyectos/{pid}")
def obtener(pid: str):
    return leer(pid)


@router.put("/proyectos/{pid}")
async def actualizar(pid: str, request: Request):
    d = await request.json()
    with _lock:
        p = leer(pid)
        # los medios los maneja el servidor (se preparan en segundo plano): se conserva su estado más nuevo
        assets_srv = {a["id"]: a for a in p["assets"]}
        for k in ("name", "canvas", "tracks", "captions", "markers", "ai_history", "export", "workspace", "comments", "cover"):
            if k in d:
                p[k] = d[k]
        if "assets" in d:
            # unión: lo que el servidor agregó mientras tanto (subidas, IA) no se pierde; del cliente solo se toman
            # el nombre/tipo editados y los medios nuevos que creó EditPilot (efectos de sonido)
            cli = {a["id"]: a for a in d["assets"] if isinstance(a, dict) and a.get("id")}
            for a in p["assets"]:
                x = cli.get(a["id"])
                if x:
                    a["name"] = x.get("name", a["name"])
                    a["kind"] = x.get("kind", a.get("kind", ""))
            for i, x in cli.items():
                if i not in assets_srv and x.get("file") and ruta_asset(pid, x) and ruta_asset(pid, x).exists():
                    p["assets"].append(x)
        return guardar(p)


@router.delete("/proyectos/{pid}")
def borrar(pid: str):
    d = _dir(pid)
    if not d.exists():
        raise HTTPException(404, "Proyecto no encontrado")
    _borrados.add(pid)
    for j in R.cola.trabajos.values():
        if j.get("pid") == pid and j["estado"] in ("en cola", "renderizando"):
            R.cola.cancelar(j["id"])
    destino = d
    try:
        destino = DIR / "papelera" / f"{pid}-{int(time.time())}"
        destino.parent.mkdir(exist_ok=True)
        d.rename(destino)
    except OSError:
        destino = d
    borrar_en_segundo_plano(destino)
    return {"ok": True}


@router.post("/proyectos/{pid}/duplicar")
def duplicar(pid: str):
    p = leer(pid)
    n = nuevo_proyecto(p["name"] + " (copia)", p["canvas"].get("aspect_ratio", "9:16"))
    nid = n["project_id"]
    for sub in ("media", "cache"):
        shutil.copytree(_dir(pid) / sub, _dir(nid) / sub, dirs_exist_ok=True)
    q = copy.deepcopy(p)
    q["project_id"] = nid
    q["name"] = n["name"]
    q["creado"] = time.time()
    txt = json.dumps(q).replace(f"/api/studio/proyectos/{pid}/", f"/api/studio/proyectos/{nid}/")
    return guardar(json.loads(txt))


@router.get("/proyectos/{pid}/archivo/{ruta:path}")
def archivo(pid: str, ruta: str):
    base = _dir(pid).resolve()
    f = (base / ruta).resolve()
    if not f.is_relative_to(base) or not f.is_file():
        raise HTTPException(404)
    return FileResponse(f, media_type=mimetypes.guess_type(f.name)[0] or "application/octet-stream")


# ====================================================================== rutas: medios
@router.post("/proyectos/{pid}/assets")
async def subir(pid: str, archivos: list[UploadFile] = File(...), kind: str = Form("")):
    leer(pid)
    out = []
    for up in archivos:
        nombre = _nombre_seguro(up.filename)
        destino = _dir(pid) / "media" / f"{IA.uid()[:6]}-{nombre}"
        destino.parent.mkdir(exist_ok=True)
        with destino.open("wb") as f:
            while chunk := await up.read(1 << 22):
                f.write(chunk)
        ext = destino.suffix.lower()
        if ext == ".cube":
            out.append(agregar_asset(pid, destino, nombre, "lut", "lut"))
            continue
        if ext not in EXT_VIDEO | EXT_AUDIO | EXT_IMG:
            destino.unlink(missing_ok=True)
            raise HTTPException(400, f"Formato no soportado: {nombre}")
        out.append(agregar_asset(pid, destino, nombre, kind or ("music" if ext in EXT_AUDIO else "")))
    return out


@router.post("/proyectos/{pid}/assets/url")
async def desde_url(pid: str, request: Request):
    """Importa un video desde un link (YouTube, TikTok, Drive…) con el mismo descargador de Clipora."""
    d = await request.json()
    url = str(d.get("url", "")).strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "Pega un link válido")
    leer(pid)

    def tarea(j):
        destino = _dir(pid) / "media" / f"url-{IA.uid()[:6]}"
        f = media.descargar(url, destino, store.ajustes().get("descarga_calidad", "1080"),
                            store.ajustes().get("cookies_navegador", ""),
                            progreso=lambda x: j.update(progreso=round(x, 1), mensaje=f"Descargando… {x:.0f}%"))
        nombre = url
        try:
            nombre = media.info_url(url).get("titulo") or url
        except Exception:  # noqa: BLE001
            pass
        a = agregar_asset(pid, f, _nombre_seguro(nombre)[:80] + f.suffix)
        return {"asset_id": a["id"]}
    return R.cola.nuevo("descarga", f"Importar {url[:60]}", tarea, pid=pid)


@router.post("/proyectos/{pid}/assets/clipora")
async def desde_clipora(pid: str, request: Request):
    """Trae al Studio un clip o el video original de un proyecto de Clipora (sin copiar: lo usa en su lugar)."""
    d = await request.json()
    cp = store.proyecto(d.get("proyecto", ""))
    if not cp:
        raise HTTPException(404, "Proyecto de Clipora no encontrado")
    if d.get("clip"):
        c = next((x for x in cp["clips"] if x["id"] == d["clip"]), None)
        if not c or not c.get("archivo"):
            raise HTTPException(400, "Ese clip aún no está renderizado")
        f = Path(c["archivo"]) if Path(c["archivo"]).is_absolute() else store.dir_proyecto(cp["id"]) / c["archivo"]
        nombre = c.get("titulo", "Clip") + ".mp4"
    else:
        f = Path(cp.get("fuente") or "")
        nombre = cp.get("nombre", "Video") + f.suffix
    if not f.exists():
        raise HTTPException(400, "El archivo ya no existe")
    destino = _dir(pid) / "media" / f"{IA.uid()[:6]}-{_nombre_seguro(nombre)}"
    try:
        destino.hardlink_to(f)
    except OSError:
        shutil.copy2(f, destino)
    return agregar_asset(pid, destino, nombre)


@router.get("/clipora")
def clips_clipora():
    out = []
    for p in store.proyectos()[:60]:
        out.append({"id": p["id"], "nombre": p.get("nombre"), "fuente": bool(p.get("fuente")),
                    "clips": [{"id": c["id"], "titulo": c.get("titulo"), "duracion": c.get("duracion")}
                              for c in p.get("clips", []) if c.get("estado") == "listo"][:200]})
    return out


@router.post("/proyectos/{pid}/stock")
async def stock(pid: str, request: Request):
    """Biblioteca de stock (Pexels, con la clave de Ajustes › B-roll) → medio del proyecto."""
    from . import broll
    v = await request.json()
    leer(pid)
    import asyncio
    try:
        f = await asyncio.to_thread(broll.descargar, v)
    except OSError as e:
        raise HTTPException(400, f"No se pudo descargar: {e}") from e
    destino = _dir(pid) / "media" / f"stock-{f.name}"
    if not destino.exists():
        try:
            destino.hardlink_to(f)
        except OSError:
            shutil.copy2(f, destino)
    return agregar_asset(pid, destino, f"Stock {v.get('autor', '')} {v.get('id', '')}.mp4", "stock")


@router.delete("/proyectos/{pid}/assets/{aid}")
def borrar_asset(pid: str, aid: str):
    with _lock:
        p = leer(pid)
        a = next((x for x in p["assets"] if x["id"] == aid), None)
        if not a:
            raise HTTPException(404)
        p["assets"] = [x for x in p["assets"] if x["id"] != aid]
        for t in p["tracks"]:
            t["clips"] = [c for c in t["clips"] if c.get("asset_id") != aid]
        guardar(p)
    f = ruta_asset(pid, a)
    if f and f.is_relative_to(_dir(pid)):
        for x in [f, *(_dir(pid) / "cache").glob(f"{aid}-*")]:
            if not borrar_ruta(x):
                borrar_en_segundo_plano(x, minutos=10)
    return {"ok": True}


@router.get("/proyectos/{pid}/assets/{aid}/beats")
def beats(pid: str, aid: str):
    p = leer(pid)
    a = next((x for x in p["assets"] if x["id"] == aid), None)
    if not a:
        raise HTTPException(404)
    b = Ctx(pid).beats(a)
    _act_asset(pid, aid, metadata={"beats": b["beats"], "bpm": b.get("bpm")})
    return b


@router.post("/proyectos/{pid}/congelar")
async def congelar(pid: str, request: Request):
    """Freeze Frame: el cuadro exacto como imagen nueva (para insertarla en el timeline)."""
    d = await request.json()
    p = leer(pid)
    a = next((x for x in p["assets"] if x["id"] == d.get("asset_id")), None)
    if not a:
        raise HTTPException(404)
    f = _dir(pid) / "media" / f"congelado-{IA.uid()[:6]}.png"
    R.cuadro(ruta_asset(pid, a), float(d.get("t", 0)), f)
    return agregar_asset(pid, f, f"Congelado {float(d.get('t', 0)):.2f}s.png", "freeze")


@router.post("/proyectos/{pid}/sfx")
async def sfx(pid: str, request: Request):
    d = await request.json()
    p = leer(pid)
    with _lock:
        p = leer(pid)
        a = Ctx(pid).sfx(p, d.get("nombre", "whoosh"))
        guardar(p)
    return a


# ====================================================================== rutas: exportar y cola
@router.post("/proyectos/{pid}/exportar")
async def exportar(pid: str, request: Request):
    o = await request.json()
    p = leer(pid)
    p["export"] = {**p.get("export", {}), **o}
    guardar(p)
    nombre = re.sub(r"[^\w\- ]+", "", p["name"])[:60] or "video"
    ext = {"gif": "gif", "webm": "webm", "mov": "mov"}.get(o.get("formato", "mp4"), "mp4")
    if o.get("codec") == "prores":
        ext = "mov"

    def tarea(j):
        q = leer(pid)
        tmp = _dir(pid) / "cache" / f"render-{j['id']}"
        tmp.mkdir(parents=True, exist_ok=True)
        destino = _dir(pid) / "exports" / f"{nombre} - {time.strftime('%Y%m%d-%H%M%S')}.{ext}"
        try:
            cmd, total = R.construir_comando(q, destino, o, store.estilos(), tmp, lambda a: ruta_asset(pid, a), DIR / "fuentes")
            try:
                R.cola.ejecutar(j, cmd, total)
            except R.ErrorRender:
                if o.get("hw") != "gpu" or j.get("estado") == "cancelado":
                    raise
                # FFmpeg trae NVENC/QSV/AMF aunque el equipo no tenga esa GPU: se repite con la CPU
                j["mensaje"] = "La GPU no respondió: renderizando con la CPU…"
                cmd, total = R.construir_comando(q, destino, {**o, "hw": "auto"}, store.estilos(), tmp,
                                                 lambda a: ruta_asset(pid, a), DIR / "fuentes")
                R.cola.ejecutar(j, cmd, total)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        salida = Path(store.ajustes().get("carpeta_salida") or Path.home() / "Downloads") / "Clipora Studio"
        copia = ""
        try:
            salida.mkdir(parents=True, exist_ok=True)
            shutil.copy2(destino, salida / destino.name)
            copia = str(salida / destino.name)
        except OSError as e:
            log.warning("No se pudo copiar a la carpeta de salida: %s", e)
        try:
            from . import automatizacion
            automatizacion.emitir("studio_exportado", f"🎬 Studio: «{q['name']}» exportado", proyecto=pid, archivo=copia)
        except Exception:  # noqa: BLE001
            pass
        return {"archivo": _url(pid, f"exports/{destino.name}"), "copia": copia, "peso": destino.stat().st_size}
    return R.cola.nuevo("export", f"Exportar «{p['name']}»", tarea, pid=pid)


@router.get("/proyectos/{pid}/comando")
def ver_comando(pid: str, resolucion: str = "1080"):
    """Depuración / plugins: el comando FFmpeg que generaría el timeline (sin ejecutarlo)."""
    p = leer(pid)
    tmp = _dir(pid) / "cache" / "vista-cmd"
    tmp.mkdir(parents=True, exist_ok=True)
    cmd, total = R.construir_comando(p, Path("salida.mp4"), {"resolucion": resolucion}, store.estilos(), tmp,
                                     lambda a: ruta_asset(pid, a), DIR / "fuentes")
    return {"comando": cmd, "duracion": total, "filter_complex": (tmp / "grafo.txt").read_text(encoding="utf-8")}


@router.get("/render")
def trabajos():
    return R.cola.lista()


@router.get("/render/{jid}")
def trabajo(jid: str):
    j = R.cola.trabajos.get(jid)
    if not j:
        raise HTTPException(404)
    return j


@router.post("/render/{jid}/cancelar")
def cancelar(jid: str):
    R.cola.cancelar(jid)
    return {"ok": True}


@router.get("/sistema")
def sistema():
    from . import subtitulos
    return {"encoders": R.encoders_hw(), "filtros": list(R.FILTROS_COLOR), "efectos": list(R.EFECTOS),
            "transiciones": R.TRANSICIONES, "blend": sorted(R.BLEND), "whisper": subtitulos.whisper_disponible(),
            "ia": IA.ia_lista(), "rembg": IA.rembg_disponible(), "edge_tts": IA.edge_disponible(),
            "sfx": list(IA.SFX), "aspectos": list(IA.ASPECTOS), "operaciones": IA.OPS,
            "efectos_extra": list(R.EFECTOS_EXTRA), "voces_fx": list(R.VOCES)}


# ====================================================================== rutas: herramientas (utilidades)
def _asset_de(pid: str, aid: str) -> tuple[dict, Path]:
    p = leer(pid)
    a = next((x for x in p["assets"] if x["id"] == aid), None)
    if not a:
        raise HTTPException(404, "Medio no encontrado")
    f = ruta_asset(pid, a)
    if not f or not f.exists():
        raise HTTPException(400, "Falta el archivo del medio")
    return a, f


@router.post("/proyectos/{pid}/herramientas/{tipo}")
async def herramienta(pid: str, tipo: str, request: Request):
    """trim · convertir · comprimir · mejorar · limpiar-audio · quitar-fondo-video · transcribir"""
    o = await request.json()
    a, f = _asset_de(pid, o.get("asset_id", ""))
    md = a.get("metadata") or {}
    base = Path(a["name"]).stem[:50]
    media_dir = _dir(pid) / "media"

    def nuevo(destino: Path, sufijo: str, kind: str = "") -> dict:
        na = agregar_asset(pid, destino, f"{base} ({sufijo}){destino.suffix}", kind or a.get("kind", ""))
        return {"asset_id": na["id"], "archivo": _url(pid, destino.relative_to(_dir(pid)).as_posix()), "peso": destino.stat().st_size}

    if tipo == "trim":
        ini, fin = float(o.get("inicio", 0)), float(o.get("fin", md.get("duration", 0)))
        destino = media_dir / f"{IA.uid()[:6]}-{base}-recorte{f.suffix if not o.get('exacto') else '.mp4'}"

        def tarea(j):
            R.cola.ejecutar(j, R.recortar_rapido(f, ini, fin, destino, bool(o.get("exacto"))), fin - ini)
            return nuevo(destino, "recorte")
    elif tipo in ("convertir", "comprimir"):
        fmt = o.get("formato", "mp4")
        if tipo == "comprimir":
            o.setdefault("calidad", "media")
        destino = media_dir / f"{IA.uid()[:6]}-{base}-{tipo}.{fmt}"

        def tarea(j):
            R.cola.ejecutar(j, R.convertir(f, destino, fmt, o, md.get("duration", 0)), md.get("duration", 0))
            return nuevo(destino, tipo)
    elif tipo == "mejorar":
        destino = media_dir / f"{IA.uid()[:6]}-{base}-mejorado.mp4"

        def tarea(j):
            info = media.probe(f)
            R.cola.ejecutar(j, R.mejorar_video(f, destino, o, info), info["duracion"])
            return nuevo(destino, "mejorado")
    elif tipo == "limpiar-audio":
        es_video = a["type"] == "video"
        destino = media_dir / f"{IA.uid()[:6]}-{base}-limpio.{'mp4' if es_video else 'wav'}"

        def tarea(j):
            R.cola.ejecutar(j, R.limpiar_audio(f, destino, bool(o.get("ruido", True)), bool(o.get("voz", True)), es_video),
                            md.get("duration", 0))
            return nuevo(destino, "audio limpio")
    elif tipo == "quitar-fondo-video":
        destino = media_dir / f"{IA.uid()[:6]}-{base}-sin-fondo.mov"

        def tarea(j):
            IA.quitar_fondo_video(f, destino, j, md.get("fps", 30), md.get("duration", 0))
            return nuevo(destino, "sin fondo")
    elif tipo == "transcribir":
        def tarea(j):
            from . import subtitulos
            if not subtitulos.whisper_disponible():
                raise RuntimeError("Falta el motor de subtítulos: Ajustes › IA › «Instalar todo»")
            j["mensaje"] = "Transcribiendo…"
            ws = subtitulos.transcribir(f, store.ajustes().get("whisper_modelo", "small"),
                                        None if o.get("idioma") in (None, "auto") else o["idioma"])
            segs = IA.palabras_a_segmentos(ws)
            q = {"captions": {"segments": segs}}
            sal = {}
            for fmt in ("srt", "vtt", "txt"):
                x = _dir(pid) / "exports" / f"{base}.{fmt}"
                x.write_text(IA.exportar_subtitulos(q, fmt), encoding="utf-8")
                sal[fmt] = _url(pid, f"exports/{x.name}")
            return {"textos": sal, "texto": " ".join(s["text"] for s in segs)[:20000]}
    else:
        raise HTTPException(400, "Herramienta desconocida")
    return R.cola.nuevo(tipo, f"{tipo.replace('-', ' ').capitalize()} · {a['name'][:40]}", tarea, pid=pid)


# ====================================================================== rutas: subtítulos
@router.post("/proyectos/{pid}/subtitulos")
async def subtitular(pid: str, request: Request):
    d = await request.json()

    def tarea(j):
        j["mensaje"] = "Transcribiendo el timeline (Whisper)…"
        p = leer(pid)
        segs = transcribir_timeline(pid, p, d.get("idioma", "es"), bool(d.get("letras")))
        if d.get("traducir") and d.get("bilingue"):
            j["mensaje"] = "Traduciendo (bilingüe)…"
            tr = IA.traducir_segmentos(segs, d["traducir"])
            for s_ in segs:
                s_["text2"] = " ".join(x["text"] for x in tr if x["start"] < s_["end"] - 0.05 and x["end"] > s_["start"] + 0.05)
        elif d.get("traducir"):
            j["mensaje"] = "Traduciendo…"
            segs = IA.traducir_segmentos(segs, d["traducir"])
        with _lock:
            p = leer(pid)
            p["captions"] = {**(p.get("captions") or {}), "segments": segs, "bilingue": bool(d.get("bilingue")),
                             "language": d.get("idioma", "es") if d.get("bilingue") else (d.get("traducir") or d.get("idioma", "es"))}
            guardar(p)
        return {"segmentos": len(segs)}
    return R.cola.nuevo("subtitulos", "Subtítulos automáticos", tarea, pid=pid)


@router.post("/proyectos/{pid}/subtitulos/traducir")
async def traducir(pid: str, request: Request):
    d = await request.json()
    p = leer(pid)
    segs = (p.get("captions") or {}).get("segments", [])
    if not segs:
        raise HTTPException(400, "Primero genera los subtítulos")
    try:
        nuevos = IA.traducir_segmentos(segs, d.get("idioma", "en"))
    except RuntimeError as e:
        raise HTTPException(400, str(e)) from e
    return {"segments": nuevos, "language": d.get("idioma", "en")}


@router.get("/proyectos/{pid}/subtitulos.{fmt}")
def subtitulos_archivo(pid: str, fmt: str):
    if fmt not in ("srt", "vtt", "txt"):
        raise HTTPException(404)
    p = leer(pid)
    return PlainTextResponse(IA.exportar_subtitulos(p, fmt), headers={
        "Content-Disposition": f'attachment; filename="{re.sub(r"[^A-Za-z0-9_-]+", "_", p["name"])[:40]}.{fmt}"'})


# ====================================================================== rutas: voz
@router.get("/voces")
def voces():
    return IA.voces()


@router.post("/voces/instalar")
def voces_instalar():
    try:
        return {"mensaje": IA.instalar_voces()}
    except RuntimeError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/voces/clonar")
async def voces_clonar(nombre: str = Form(...), muestra: UploadFile = File(...)):
    d = DIR / "voces"
    d.mkdir(exist_ok=True)
    f = d / f"{IA.uid()[:6]}-{_nombre_seguro(muestra.filename)}"
    f.write_bytes(await muestra.read())
    try:
        info = media.probe(f)
        if info["duracion"] < 10:
            raise HTTPException(400, "La muestra debe durar al menos 15 segundos (ideal 30-60 s)")
        return IA.clonar_voz(nombre[:60], f)
    except HTTPException:
        f.unlink(missing_ok=True)
        raise
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, str(e)[:300]) from e


@router.post("/proyectos/{pid}/tts")
async def tts(pid: str, request: Request):
    d = await request.json()
    leer(pid)
    destino = _dir(pid) / "media" / f"voz-{IA.uid()[:6]}"
    try:
        f = IA.tts(str(d.get("texto", "")), d.get("voz", "edge:es-MX-DaliaNeural"), destino,
                   float(d.get("velocidad", 1)), float(d.get("tono", 0)), d.get("emocion", ""))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, str(e)[:400]) from e
    return agregar_asset(pid, f, f"Voz: {str(d.get('texto', ''))[:40]}{f.suffix}", "voz")


# ====================================================================== rutas: EditPilot
@router.post("/proyectos/{pid}/editpilot")
async def editpilot(pid: str, request: Request):
    d = await request.json()
    p = d.get("proyecto") or leer(pid)
    import asyncio
    try:
        r = await asyncio.to_thread(IA.editpilot, p, str(d.get("mensaje", ""))[:4000], d.get("historial") or [], Ctx(pid))
    except Exception as e:  # noqa: BLE001
        log.exception("EditPilot")
        raise HTTPException(400, f"EditPilot: {str(e)[:300]}") from e
    return r


@router.post("/proyectos/{pid}/operacion")
async def operacion(pid: str, request: Request):
    """Una operación suelta (la usan los botones del editor y los plugins externos)."""
    d = await request.json()
    p = d.get("proyecto") or leer(pid)
    import asyncio
    try:
        txt = await asyncio.to_thread(IA.aplicar_op, p, d["op"], d.get("args") or {}, Ctx(pid))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, str(e)[:300]) from e
    return {"detalle": txt, "proyecto": p}


# ====================================================================== rutas: AI Studio (router de modelos)
@router.get("/ia/config")
def ia_config():
    return IA.config_ia()


@router.put("/ia/config")
async def ia_guardar(request: Request):
    return IA.guardar_config_ia(await request.json())


@router.get("/ia/historial")
def ia_historial():
    return IA.historial_ia()


@router.post("/ia/generar")
async def ia_generar(tipo: str = Form(...), perfil: str = Form(""), prompt: str = Form(...), pid: str = Form(""),
                     aspecto: str = Form("9:16"), duracion: int = Form(8), seed: str = Form(""), guion: str = Form(""),
                     imagen: UploadFile | None = File(None), mascara: UploadFile | None = File(None)):
    if tipo not in ("video", "imagen"):
        raise HTTPException(400)
    destino_dir = (_dir(pid) / "media") if pid else DIR_LIB
    destino_dir.mkdir(parents=True, exist_ok=True)
    ref = msk = None
    if imagen is not None and imagen.filename:
        ref = destino_dir / f"ref-{IA.uid()[:6]}.png"
        ref.write_bytes(await imagen.read())
    if mascara is not None and mascara.filename:
        msk = destino_dir / f"mask-{IA.uid()[:6]}.png"
        msk.write_bytes(await mascara.read())
    o = {"aspecto": aspecto, "duracion": duracion, "seed": int(seed) if seed.isdigit() else None, "guion": guion,
         "imagen_ref": str(ref) if ref else None, "mascara": str(msk) if msk else None}

    def tarea(j):
        r = IA.generar(tipo, perfil, prompt, destino_dir, o, j)
        f = Path(r["archivo"])
        IA.historial_ia({"fecha": time.time(), "tipo": tipo, "perfil": perfil, "prompt": prompt, "seed": r["seed"],
                         "modelo": r["modelo"], "archivo": f.name, "pid": pid})
        if pid:
            a = agregar_asset(pid, f, f"IA {tipo}: {prompt[:40]}{f.suffix}", "ai_generated", extra={"ai": {
                "prompt": prompt, "seed": r["seed"], "modelo": r["modelo"], "perfil": perfil}})
            return {"asset_id": a["id"], "archivo": a["source_url"], "seed": r["seed"]}
        return {"archivo": f"/api/studio/biblioteca/{f.name}", "seed": r["seed"]}
    return R.cola.nuevo("ia", f"IA {tipo}: {prompt[:50]}", tarea, pid=pid)


@router.get("/biblioteca/{nombre}")
def biblioteca(nombre: str):
    f = DIR_LIB / Path(nombre).name
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f)


# ====================================================================== rutas: Design Studio (imagen)
@router.post("/imagen/{accion}")
async def imagen(accion: str, archivo: UploadFile = File(...), mascara: UploadFile | None = File(None),
                 modo: str = Form("pincel"), factor: int = Form(2)):
    """quitar-fondo · rostro · borrar (inpainting) · mejorar · escalar — devuelve el PNG resultante."""
    tmp = DIR / "tmp"
    tmp.mkdir(exist_ok=True)
    ent = tmp / f"in-{IA.uid()}.png"
    ent.write_bytes(await archivo.read())
    sal = tmp / f"out-{IA.uid()}.png"
    mk = None
    if mascara is not None and mascara.filename:
        mk = tmp / f"mk-{IA.uid()}.png"
        mk.write_bytes(await mascara.read())
    import asyncio
    try:
        if accion == "quitar-fondo":
            info = await asyncio.to_thread(IA.quitar_fondo, ent, sal)
        elif accion == "rostro":
            info = await asyncio.to_thread(IA.recorte_rostro, ent, sal)
        elif accion == "borrar":
            info = await asyncio.to_thread(IA.inpaint, ent, mk, sal, modo)
        elif accion in ("mejorar", "escalar"):
            info = await asyncio.to_thread(IA.mejorar_imagen, ent, sal, factor if accion == "escalar" else 1)
        else:
            raise HTTPException(404)
        datos = sal.read_bytes()
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    finally:
        for x in (ent, sal, mk):
            if x:
                x.unlink(missing_ok=True)
    return Response(datos, media_type="image/png", headers={"X-Info": json.dumps(info)})


@router.post("/imagen/instalar-rembg")
def instalar_rembg():
    try:
        return {"mensaje": IA.instalar_rembg()}
    except RuntimeError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/disenos")
def disenos():
    out = []
    for f in sorted(DIR_D.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        d = _leer(f, None)
        if d:
            out.append({"id": d["id"], "nombre": d.get("nombre"), "ancho": d.get("ancho"), "alto": d.get("alto"),
                        "actualizado": d.get("actualizado"), "miniatura": f"/api/studio/disenos/{d['id']}.png"})
    return out


@router.get("/disenos/{did}")
def diseno(did: str):
    d = _leer(DIR_D / f"{Path(did).name}.json", None)
    if not d:
        raise HTTPException(404)
    return d


@router.get("/disenos/{did}.png")
def diseno_png(did: str):
    f = DIR_D / f"{Path(did).name}.png"
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f)


@router.put("/disenos/{did}")
async def guardar_diseno(did: str, request: Request):
    d = await request.json()
    did = re.sub(r"[^\w-]", "", did)[:60]
    png = d.pop("png", None)
    d["id"] = did
    d["actualizado"] = time.time()
    _escribir(DIR_D / f"{did}.json", d)
    if png and png.startswith("data:image/png;base64,"):
        import base64
        (DIR_D / f"{did}.png").write_bytes(base64.b64decode(png.split(",", 1)[1]))
    return {"ok": True, "id": did}


@router.delete("/disenos/{did}")
def borrar_diseno(did: str):
    for ext in ("json", "png"):
        borrar_ruta(DIR_D / f"{Path(did).name}.{ext}")
    return {"ok": True}


@router.post("/disenos/{did}/al-proyecto")
async def diseno_a_proyecto(did: str, request: Request):
    """Lleva el diseño (portada, logo, póster) como imagen a un proyecto de video."""
    d = await request.json()
    f = DIR_D / f"{Path(did).name}.png"
    if not f.is_file():
        raise HTTPException(404, "Guarda el diseño primero")
    pid = d.get("pid")
    leer(pid)
    destino = _dir(pid) / "media" / f"diseno-{IA.uid()[:6]}.png"
    shutil.copy2(f, destino)
    return agregar_asset(pid, destino, f"Diseño {did}.png", "design")


# ====================================================================== rutas: Smart Insight & Templates
@router.get("/insight")
def insight():
    return IA.insight()


@router.put("/insight")
async def insight_guardar(request: Request):
    return IA.guardar_insight(await request.json())


@router.post("/insight/guion")
async def insight_guion(request: Request):
    d = await request.json()
    import asyncio
    try:
        return await asyncio.to_thread(IA.generar_guion, str(d.get("idea", ""))[:2000], d.get("plataforma", "TikTok"),
                                       int(d.get("duracion", 30)), d.get("tono", "enérgico"))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, str(e)[:300]) from e


@router.get("/plantillas")
def plantillas():
    return IA.plantillas()


# ====================================================================== plugins externos (REST + webhooks)
@router.get("/plugin.json")
def plugin(request: Request):
    """Manifiesto para conectar asistentes externos (tipo plugin de ChatGPT / herramientas MCP por HTTP)."""
    base = str(request.base_url).rstrip("/")
    return {
        "schema_version": "v1", "name_for_human": "Clipora Studio", "name_for_model": "clipora_studio",
        "description_for_model": "Editor de video local. Crea proyectos, sube medios, aplica operaciones de edición "
                                 "(las mismas de EditPilot) y exporta. Autenticación: Bearer con la clave de Ajustes › Automatización "
                                 "cuando se llama desde otro equipo.",
        "api": {"base": f"{base}/api/studio"},
        "endpoints": {
            "listar_proyectos": "GET /proyectos", "crear_proyecto": "POST /proyectos {name, aspect, fps, template_id?}",
            "leer_proyecto": "GET /proyectos/{id}", "guardar_proyecto": "PUT /proyectos/{id} (JSON Core)",
            "subir_medios": "POST /proyectos/{id}/assets (multipart archivos[])",
            "importar_link": "POST /proyectos/{id}/assets/url {url}",
            "operacion": "POST /proyectos/{id}/operacion {op, args} -> {proyecto} (luego PUT para guardar)",
            "editpilot": "POST /proyectos/{id}/editpilot {mensaje} -> vista previa {proyecto, cambios}",
            "exportar": "POST /proyectos/{id}/exportar {resolucion, fps, codec, formato, calidad, peso_mb}",
            "estado_render": "GET /render/{job_id}", "subtitulos": "GET /proyectos/{id}/subtitulos.srt|vtt|txt",
            "generar_ia": "POST /ia/generar (multipart tipo, perfil, prompt, pid)",
        },
        "operaciones": IA.OPS,
        "webhooks": "Ajustes › Automatización: eventos studio_exportado, proyecto_listo, clip_listo…",
    }


__all__ = ["router", "leer", "guardar", "nuevo_proyecto"]
