"""Cámara web: grabaciones hechas en el navegador (tu cámara + un live, un video, tu pantalla o un juego, en el
diseño que elijas: podcast, gameplay, reacción, pantalla dividida…).

El navegador compone la imagen y graba (WebM). Aquí se convierte a MP4 compatible con todo (30 fps fijos, H.264 +
AAC), se guarda en data/clipora/camweb y, si lo pides, se crea un proyecto para sacarle clips como a cualquier video.
"""
from __future__ import annotations

import json
import logging
import subprocess
import threading
import time
from pathlib import Path

from .media import FFMPEG, probe
from .store import DATA, nuevo_id, store

log = logging.getLogger("clipora.camweb")
DIR = DATA / "camweb"
P_LISTA = DIR / "grabaciones.json"
_lock = threading.RLock()


def lista() -> list[dict]:
    with _lock:
        try:
            return json.loads(P_LISTA.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return []


def _guardar(gs: list[dict]) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    tmp = P_LISTA.with_suffix(".tmp")
    tmp.write_text(json.dumps(gs, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(P_LISTA)


def obtener(gid: str) -> dict | None:
    return next((g for g in lista() if g["id"] == gid), None)


def actualizar(gid: str, **campos) -> dict | None:
    with _lock:
        gs = lista()
        for g in gs:
            if g["id"] == gid:
                g.update(campos)
                _guardar(gs)
                return g
    return None


def nueva(nombre: str, ext: str, diseno: str = "") -> tuple[dict, Path]:
    DIR.mkdir(parents=True, exist_ok=True)
    gid = nuevo_id()
    ext = ext if ext in (".webm", ".mp4", ".mkv", ".mov") else ".webm"
    g = {"id": gid, "nombre": (nombre or "Grabación con cámara").strip()[:80], "fecha": time.time(),
         "estado": "subiendo", "mensaje": "", "diseno": diseno[:40], "archivo": "", "miniatura": "",
         "duracion": 0, "proyecto": ""}
    with _lock:
        gs = lista()
        gs.insert(0, g)
        _guardar(gs)
    return g, DIR / f"{gid}-original{ext}"


def ruta(nombre: str) -> Path | None:
    f = (DIR / Path(nombre).name)
    return f if f.is_file() else None


def borrar(gid: str) -> None:
    with _lock:
        gs = lista()
        for f in DIR.glob(f"{gid}*"):
            f.unlink(missing_ok=True)
        _guardar([g for g in gs if g["id"] != gid])


def convertir(gid: str, original: Path, despues=None, fps: int = 30) -> None:
    """Convierte la grabación del navegador a MP4 en segundo plano. `despues(g)` se llama al terminar bien."""
    def correr():
        destino = DIR / f"{gid}.mp4"
        actualizar(gid, estado="convirtiendo", mensaje="Preparando el video…")
        hilos = ["-threads", "2"] if store.ajustes().get("modo_ram", "bajo") == "bajo" else []
        cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-fflags", "+genpts", "-i", str(original),
               "-vf", f"fps={fps if fps in (24, 25, 30, 50, 60) else 30},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", *hilos,
               "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-movflags", "+faststart", str(destino)]
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=6 * 3600)
            if r.returncode != 0 or not destino.exists() or destino.stat().st_size < 1000:
                raise RuntimeError((r.stderr or "FFmpeg no pudo convertir la grabación").strip()[-300:])
            info = probe(destino)
            mini = DIR / f"{gid}.jpg"
            subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-ss", str(min(1.0, info.get("duracion", 0) / 2)),
                            "-i", str(destino), "-frames:v", "1", "-vf", "scale=-2:480", str(mini)],
                           capture_output=True, timeout=60)
            original.unlink(missing_ok=True)
            g = actualizar(gid, estado="listo", mensaje="", archivo=destino.name,
                           miniatura=mini.name if mini.exists() else "", duracion=round(info.get("duracion", 0), 1),
                           resolucion=f"{info.get('ancho', 0)}x{info.get('alto', 0)}")
            if despues and g:
                despues(g)
        except Exception as e:  # noqa: BLE001
            log.exception("Cámara web: conversión falló")
            actualizar(gid, estado="error", mensaje=str(e)[:300])
    threading.Thread(target=correr, daemon=True, name=f"camweb-{gid}").start()
