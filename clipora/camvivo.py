"""Tu cámara mientras ves un live (o un video) en Clipora, y dentro de los clips que vas sacando.

El navegador graba tu cámara en pedazos de ~20 s que se suben mientras miras, y cada segundo manda una marca de
sincronía: «en el segundo X del live, mi cámara iba en el segundo Y». Con eso, cuando se corta un clip (automático
o con «Últimos 30 s»), se arma la pista de tu cámara justo de ese momento y se pone encima del clip, en la forma,
tamaño y lugar que elegiste, con tu voz mezclada.
"""
from __future__ import annotations

import json
import logging
import subprocess
import threading
import time
from pathlib import Path

from .media import FFMPEG, probe
from .store import nuevo_id, store

log = logging.getLogger("clipora.camvivo")
_lock = threading.RLock()

CONFIG_DEF = {
    "incluir": True,          # poner tu cámara en los clips
    "x": 0.78, "y": 0.80,     # centro de la cámara en el clip (0–1)
    "tam": 0.36,              # ancho de la cámara respecto al ancho del clip
    "forma": "circulo",       # circulo | cuadrada | ancha | ancha-redondeada | vertical
    "borde": 6, "borde_color": "#FFFFFF",
    "espejo": True,
    "voz": True, "vol_voz": 1.0,
}
PROPORCION = {"circulo": 1.0, "cuadrada": 1.0, "ancha": 16 / 9, "ancha-redondeada": 16 / 9, "vertical": 3 / 4}


def _dir(pid: str) -> Path:
    d = store.dir_proyecto(pid) / "camara"
    d.mkdir(parents=True, exist_ok=True)
    return d


def config(pid: str) -> dict:
    p = store.proyecto(pid) or {}
    return {**CONFIG_DEF, **(p.get("camvivo") or {})}


def guardar_config(pid: str, cambios: dict) -> dict:
    cfg = config(pid)
    for k, v in (cambios or {}).items():
        if k in CONFIG_DEF:
            cfg[k] = type(CONFIG_DEF[k])(v) if not isinstance(CONFIG_DEF[k], bool) else bool(v)
    cfg["tam"] = min(max(cfg["tam"], 0.1), 1.0)
    cfg["x"], cfg["y"] = min(max(cfg["x"], 0.0), 1.0), min(max(cfg["y"], 0.0), 1.0)
    if cfg["forma"] not in PROPORCION:
        cfg["forma"] = "circulo"
    store.actualizar_proyecto(pid, camvivo=cfg)
    return cfg


# ------------------------------------------------------------------ sesiones (una por cada vez que prendes la cámara)
def _p_sesion(pid: str, sid: str) -> Path:
    return _dir(pid) / f"{Path(sid).name}.json"


def _leer(pid: str, sid: str) -> dict:
    try:
        return json.loads(_p_sesion(pid, sid).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {"id": sid, "segmentos": [], "muestras": [], "ultima": 0}


def _escribir(pid: str, sid: str, d: dict) -> None:
    f = _p_sesion(pid, sid)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(d), encoding="utf-8")
    tmp.replace(f)


def sesiones(pid: str) -> list[dict]:
    with _lock:
        out = []
        for f in sorted(_dir(pid).glob("*.json")):
            try:
                out.append(json.loads(f.read_text(encoding="utf-8")))
            except (json.JSONDecodeError, OSError):
                pass
        return out


def iniciar(pid: str) -> str:
    sid = nuevo_id("cam-")
    with _lock:
        _escribir(pid, sid, {"id": sid, "inicio": time.time(), "segmentos": [], "muestras": [], "ultima": time.time()})
    return sid


def agregar_muestras(pid: str, sid: str, muestras: list) -> int:
    """muestras: [[segundo_del_live, segundo_de_mi_camara], …] (en el orden en que pasaron)."""
    limpias = []
    for m in muestras or []:
        try:
            lv, cm = float(m[0]), float(m[1])
        except (TypeError, ValueError, IndexError):
            continue
        if lv >= 0 and cm >= 0:
            limpias.append([round(lv, 3), round(cm, 3)])
    with _lock:
        d = _leer(pid, sid)
        d["muestras"].extend(limpias)
        d["ultima"] = time.time()
        _escribir(pid, sid, d)
    return len(limpias)


def agregar_segmento(pid: str, sid: str, n: int, ini: float, origen: Path) -> None:
    """Guarda un pedazo de la cámara (WebM del navegador) y lo pasa a MP4 en segundo plano."""
    destino = _dir(pid) / f"{Path(sid).name}-{int(n):05d}.mp4"
    with _lock:
        d = _leer(pid, sid)
        d["segmentos"] = [s for s in d["segmentos"] if s["n"] != int(n)] + [
            {"n": int(n), "ini": round(float(ini), 3), "dur": 0.0, "archivo": destino.name, "listo": False}]
        d["segmentos"].sort(key=lambda s: s["ini"])
        d["ultima"] = time.time()
        _escribir(pid, sid, d)

    def correr():
        cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-fflags", "+genpts", "-i", str(origen),
               "-vf", "fps=30,scale='min(1280,iw)':-2,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast",
               "-crf", "21", "-g", "30", "-threads", "2", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
               "-movflags", "+faststart", str(destino)]
        ok, dur = False, 0.0
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
            ok = r.returncode == 0 and destino.exists() and destino.stat().st_size > 500
            if ok:
                dur = float(probe(destino).get("duracion") or 0)
            else:
                log.warning("Cámara en vivo: pedazo %s no se pudo convertir: %s", n, (r.stderr or "")[-200:])
        except Exception:  # noqa: BLE001
            log.exception("Cámara en vivo: conversión")
        finally:
            origen.unlink(missing_ok=True)
        with _lock:
            d = _leer(pid, sid)
            for s in d["segmentos"]:
                if s["n"] == int(n):
                    s["listo"], s["dur"], s["error"] = ok, round(dur, 3), not ok
            _escribir(pid, sid, d)
    threading.Thread(target=correr, daemon=True, name=f"camvivo-{n}").start()


# ------------------------------------------------------------------ sincronía: segundo del live → segundo de la cámara
def _tramos(d: dict) -> list[dict]:
    """Tramos continuos en que miraste el live sin pausar ni saltar: {la, lb, ca, k} (k ≈ 1)."""
    out, cur = [], None
    for lv, cm in d.get("muestras", []):
        if cur and 0 < cm - cur["c1"] < 3.5 and abs((lv - cur["l1"]) - (cm - cur["c1"])) < 0.45:
            cur["l1"], cur["c1"] = lv, cm
            continue
        if cur:
            out.append(cur)
        cur = {"l0": lv, "c0": cm, "l1": lv, "c1": cm}
    if cur:
        out.append(cur)
    tramos = []
    for t in out:
        span = t["l1"] - t["l0"]
        k = (t["c1"] - t["c0"]) / span if span > 1 else 1.0
        k = min(max(k, 0.9), 1.1)
        tramos.append({"la": t["l0"], "lb": t["l1"] + 1.0, "ca": t["c0"], "k": k, "sid": d["id"]})
    return tramos


def _cubrir(tramos: list[dict], a: float, b: float) -> list[tuple[float, float, dict | None]]:
    """Reparte [a, b] del live entre los tramos (el más reciente gana). Huecos = None."""
    puntos = sorted({a, b, *[min(max(t["la"], a), b) for t in tramos], *[min(max(t["lb"], a), b) for t in tramos]})
    out = []
    for x0, x1 in zip(puntos, puntos[1:]):
        if x1 - x0 < 0.02:
            continue
        m = (x0 + x1) / 2
        t = next((t for t in reversed(tramos) if t["la"] <= m < t["lb"]), None)
        if out and out[-1][2] is t:
            out[-1] = (out[-1][0], x1, t)
        else:
            out.append((x0, x1, t))
    return out


def hay_camara(pid: str) -> bool:
    return any(s.get("segmentos") for s in sesiones(pid))


# ------------------------------------------------------------------ pista de la cámara para un clip
def _forma_png(destino: Path, w: int, h: int, forma: str, borde: int, color: str, mascara: bool) -> Path:
    import cv2
    import numpy as np
    r = int(min(w, h) * (0.5 if forma == "circulo" else 0.12 if forma in ("cuadrada", "ancha-redondeada", "vertical") else 0))
    if mascara:
        img = np.zeros((h, w), np.uint8)
        col, grosor = 255, -1
    else:
        img = np.zeros((h, w, 4), np.uint8)
        c = color.lstrip("#").ljust(6, "0")
        col, grosor = (int(c[4:6], 16), int(c[2:4], 16), int(c[0:2], 16), 255), max(1, int(borde))
    off = grosor // 2 if grosor > 0 else 0
    if forma == "circulo":
        cv2.ellipse(img, (w // 2, h // 2), (w // 2 - off - 1, h // 2 - off - 1), 0, 0, 360, col, grosor, cv2.LINE_AA)
    elif r <= 0:
        cv2.rectangle(img, (off, off), (w - 1 - off, h - 1 - off), col, grosor, cv2.LINE_AA)
    else:
        x0, y0, x1, y1 = off, off, w - 1 - off, h - 1 - off
        if grosor < 0:
            cv2.rectangle(img, (x0 + r, y0), (x1 - r, y1), col, -1)
            cv2.rectangle(img, (x0, y0 + r), (x1, y1 - r), col, -1)
            for cx, cy in ((x0 + r, y0 + r), (x1 - r, y0 + r), (x0 + r, y1 - r), (x1 - r, y1 - r)):
                cv2.circle(img, (cx, cy), r, col, -1, cv2.LINE_AA)
        else:
            for (p, q) in (((x0 + r, y0), (x1 - r, y0)), ((x0 + r, y1), (x1 - r, y1)), ((x0, y0 + r), (x0, y1 - r)), ((x1, y0 + r), (x1, y1 - r))):
                cv2.line(img, p, q, col, grosor, cv2.LINE_AA)
            for (cx, cy), ang in (((x0 + r, y0 + r), 180), ((x1 - r, y0 + r), 270), ((x0 + r, y1 - r), 90), ((x1 - r, y1 - r), 0)):
                cv2.ellipse(img, (cx, cy), (r, r), ang, 0, 90, col, grosor, cv2.LINE_AA)
    cv2.imwrite(str(destino), img)
    return destino


def _pedazo(src: Path | None, ss: float, dur: float, w: int, h: int, destino: Path) -> None:
    """Un pedazo de la pista: de un MP4 de la cámara o negro y silencio (hueco), todos con el mismo formato."""
    if src is None:
        cmd = [FFMPEG, "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:r=30:d={dur:.3f}",
               "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f"{dur:.3f}"]
    else:
        cmd = [FFMPEG, "-y", "-loglevel", "error", "-ss", f"{max(0.0, ss):.3f}", "-t", f"{dur:.3f}", "-i", str(src),
               "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
               "-vf", f"fps=30,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1",
               "-filter_complex", "[0:a][1:a]amix=inputs=2:duration=first:normalize=0[a]" if probe(src).get("tiene_audio") else "[1:a]anull[a]",
               "-map", "0:v", "-map", "[a]", "-t", f"{dur:.3f}"]
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", str(destino)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or "")[-300:])


def pista_para_clip(pid: str, cid: str, planos: list[dict], W: int, H: int, esperar: float = 90) -> dict | None:
    """Arma la pista de tu cámara para el clip (alineada con sus tomas) y dice dónde y cómo ponerla.
    Si el clip es de lo último del live, espera un poco a que llegue tu cámara de ese momento."""
    cfg = config(pid)
    if not cfg["incluir"] or not planos or not hay_camara(pid):
        return None
    limite = time.time() + esperar
    while True:
        ses = sesiones(pid)
        tramos = [t for s in ses for t in _tramos(s)]
        if not tramos:
            return None
        partes = [(float(pl["inicio"]), float(pl["fin"])) for pl in planos]
        piezas = []                   # (dur, sesion, cam_ini) | (dur, None, 0) para huecos
        faltan = False
        for a, b in partes:
            for x0, x1, t in _cubrir(tramos, a, b):
                if t is None:
                    piezas.append((x1 - x0, None, 0.0, x1))
                else:
                    piezas.append((x1 - x0, t["sid"], t["ca"] + (x0 - t["la"]) * t["k"], x1))
        activa = any(time.time() - float(s.get("ultima", 0)) < 15 for s in ses)
        # ¿llegó ya la cámara de todo el clip?
        segs = {s["id"]: s["segmentos"] for s in ses}
        visto_hasta = max(t["lb"] for t in tramos)
        for dur, sid, c0, x1 in piezas:
            if sid is None:
                # hueco al final: todavía no viste esa parte del live (la vista va unos segundos atrás)
                faltan = faltan or (activa and x1 > visto_hasta - 1.5)
                continue
            lista = segs.get(sid, [])
            fin_listo = max((s["ini"] + s["dur"] for s in lista if s.get("listo")), default=0)
            pendientes = any(not s.get("listo") and not s.get("error") for s in lista)
            if c0 + dur > fin_listo + 0.3 and (pendientes or activa):
                faltan = True
        if not faltan or time.time() > limite:
            break
        time.sleep(3)
    if all(pz[1] is None for pz in piezas):
        return None

    # tamaño de la cámara en el clip
    forma = cfg["forma"]
    cw = int(W * cfg["tam"]) // 2 * 2
    ch = int(cw / PROPORCION[forma]) // 2 * 2
    if ch > H:
        ch = H // 2 * 2
        cw = int(ch * PROPORCION[forma]) // 2 * 2
    x = int(min(max(cfg["x"] * W - cw / 2, 0), W - cw))
    y = int(min(max(cfg["y"] * H - ch / 2, 0), H - ch))

    d = _dir(pid)
    tmp = d / f"pista-{cid}"
    tmp.mkdir(exist_ok=True)
    try:
        lista, visibles, t_clip = [], [], 0.0
        for i, (dur, sid, c0, _x1) in enumerate(piezas):
            if dur < 0.05:
                continue
            restante, c = dur, c0
            segs_ = [s for s in segs.get(sid, []) if s.get("listo")] if sid else []
            while restante > 0.04 and sid:
                s = next((s for s in segs_ if s["ini"] - 0.05 <= c < s["ini"] + s["dur"] - 0.04), None)
                if not s:
                    break
                tramo = min(restante, s["ini"] + s["dur"] - c)
                f = tmp / f"p{i:04d}-{len(lista):04d}.mp4"
                _pedazo(d / s["archivo"], c - s["ini"], tramo, cw, ch, f)
                lista.append(f)
                visibles.append((t_clip + dur - restante, t_clip + dur - restante + tramo))
                c += tramo
                restante -= tramo
            if restante > 0.04:                       # parte sin cámara: negro y silencio (no se muestra)
                f = tmp / f"p{i:04d}-{len(lista):04d}.mp4"
                _pedazo(None, 0, restante, cw, ch, f)
                lista.append(f)
            t_clip += dur
        if not visibles:
            return None
        txt = tmp / "lista.txt"
        txt.write_text("".join(f"file '{p.resolve().as_posix()}'\n" for p in lista), encoding="utf-8")
        pista = d / f"pista-{cid}.mp4"
        r = subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(txt),
                            "-c", "copy", "-movflags", "+faststart", str(pista)], capture_output=True, text=True, timeout=600)
        if r.returncode != 0:
            raise RuntimeError(r.stderr[-300:])
        mask = _forma_png(d / f"mascara-{cid}.png", cw, ch, forma, 0, "#000", True) if forma != "ancha" else None
        marco = _forma_png(d / f"marco-{cid}.png", cw, ch, forma, int(cfg["borde"] * W / 1080), cfg["borde_color"], False) \
            if cfg["borde"] > 0 else None
        # uniones de tramos visibles muy cercanos
        juntos = []
        for a, b in visibles:
            if juntos and a - juntos[-1][1] < 0.1:
                juntos[-1] = (juntos[-1][0], b)
            else:
                juntos.append((a, b))
        return {"path": str(pista), "x": x, "y": y, "w": cw, "h": ch, "mask": str(mask) if mask else "",
                "marco": str(marco) if marco else "", "espejo": cfg["espejo"], "voz": cfg["voz"],
                "vol_voz": cfg["vol_voz"], "visible": juntos}
    except Exception:  # noqa: BLE001
        log.exception("Cámara en vivo: no se pudo armar la pista del clip %s", cid)
        return None
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


def cobertura(pid: str) -> list[list[float]]:
    """Partes del live en las que hay cámara (para mostrar en la página)."""
    tramos = sorted((t for s in sesiones(pid) for t in _tramos(s)), key=lambda t: t["la"])
    out: list[list[float]] = []
    for t in tramos:
        if out and t["la"] <= out[-1][1] + 0.5:
            out[-1][1] = max(out[-1][1], t["lb"])
        else:
            out.append([round(t["la"], 1), round(t["lb"], 1)])
    return out
