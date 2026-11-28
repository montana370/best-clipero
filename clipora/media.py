"""Herramientas de video: ffprobe, descarga (yt-dlp), audio, miniaturas, rostros y render final (hasta 4K)."""
from __future__ import annotations

import json
import logging
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

log = logging.getLogger("clipora.media")

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"

# lado corto de la salida: 720p (borrador rápido) … 8K
RESOLUCIONES = {"720": 720, "1080": 1080, "1440": 1440, "2160": 2160, "2880": 2880, "4320": 4320}
NOMBRE_RES = {"720": "720p", "1080": "1080p", "1440": "2K", "2160": "4K", "2880": "5K", "4320": "8K"}
FORMATOS = {"9:16": (9, 16), "4:5": (4, 5), "3:4": (3, 4), "2:3": (2, 3), "1:1": (1, 1), "4:3": (4, 3),
            "16:9": (16, 9), "21:9": (21, 9)}


class ErrorMedia(RuntimeError):
    pass


def ytdlp_cmd() -> list[str] | None:
    """Siempre el yt-dlp del Python de la app (el que se actualiza con «Actualizar descargador»).

    Antes se usaba el primer yt-dlp.exe del PATH, que en Windows puede ser una copia vieja de otro programa.
    """
    try:
        import yt_dlp  # noqa: F401
        return [sys.executable, "-m", "yt_dlp"]
    except ImportError:
        exe = shutil.which("yt-dlp")
        return [exe] if exe else None


def streamlink_cmd() -> list[str] | None:
    try:
        import streamlink  # noqa: F401
        return [sys.executable, "-m", "streamlink"]
    except ImportError:
        exe = shutil.which("streamlink")
        return [exe] if exe else None


def run(cmd: list[str], timeout: float | None = None) -> subprocess.CompletedProcess:
    log.debug("run: %s", " ".join(map(str, cmd)))
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise ErrorMedia((r.stderr or r.stdout or "error")[-1500:])
    return r


# ------------------------------------------------------------------ información
def probe(path: str | Path) -> dict:
    r = run([FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)])
    info = json.loads(r.stdout)
    v = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
    a = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    dur = float(info.get("format", {}).get("duration") or (v or {}).get("duration") or 0)
    fps = 30.0
    if v and v.get("avg_frame_rate", "0/0") != "0/0":
        n, d = v["avg_frame_rate"].split("/")
        fps = float(n) / float(d) if float(d) else 30.0
    return {
        "duracion": dur,
        "ancho": int(v["width"]) if v else 0,
        "alto": int(v["height"]) if v else 0,
        "vcodec": v.get("codec_name") if v else None,
        "acodec": a.get("codec_name") if a else None,
        "fps": round(fps, 3),
        "tiene_audio": a is not None,
    }


# ------------------------------------------------------------------ descarga
def _formato_ytdlp(calidad: str) -> str:
    h = int(calidad or 1080)
    if h <= 1080:
        # H.264 + AAC => se reproduce directo en el navegador (sin proxy)
        return (f"bv*[vcodec^=avc1][height<={h}]+ba[ext=m4a]/b[ext=mp4][height<={h}]/"
                f"bv*[height<={h}]+ba/b[height<={h}]/b")
    return f"bv*[height<={h}]+ba/b[height<={h}]/b"


def deno_path() -> str | None:
    """Deno (pip install deno) es el motor JavaScript que yt-dlp necesita hoy para YouTube."""
    carpeta = Path(sys.executable).parent
    for nombre in ("deno.exe", "deno"):
        if (carpeta / nombre).exists():
            return str(carpeta / nombre)
    return shutil.which("deno")


# navegadores cuyas cookies fallaron en esta sesión (Chrome/Edge en Windows las cifran y las bloquean):
# no se vuelven a intentar y se sigue sin ellas
_cookies_rotas: set[str] = set()


# ---- cookies.txt y proxy (versión web: el servidor no tiene navegador y YouTube bloquea las IPs de datacenter)
def archivo_cookies() -> Path:
    from .store import DATA
    return DATA / "cookies.txt"


def hay_cookies_txt() -> bool:
    try:
        return archivo_cookies().stat().st_size > 0
    except OSError:
        return False


def validar_cookies_txt(texto: str) -> str:
    """Revisa que sea un cookies.txt (formato Netscape) con cookies de YouTube/Google. Devuelve el texto limpio."""
    lineas = texto.replace("\r\n", "\n").split("\n")
    datos = [l for l in lineas if l.strip() and (not l.startswith("#") or l.startswith("#HttpOnly_"))]
    if not datos or not all(len(l.split("\t")) >= 7 for l in datos):
        raise ValueError("Ese archivo no es un cookies.txt. Expórtalo con la extensión «Get cookies.txt LOCALLY» "
                         "(formato Netscape) estando en youtube.com con tu sesión abierta.")
    if not any("youtube.com" in l.split("\t")[0] for l in datos):
        raise ValueError("El cookies.txt no tiene cookies de youtube.com: expórtalo estando en youtube.com con tu sesión abierta.")
    txt = "\n".join(lineas)
    if not txt.startswith("# Netscape HTTP Cookie File"):
        txt = "# Netscape HTTP Cookie File\n" + txt
    return txt.rstrip() + "\n"


def _copia_cookies() -> str | None:
    """yt-dlp reescribe el cookies.txt al terminar: cada proceso usa su propia copia para no dañar el original."""
    import tempfile
    if not hay_cookies_txt():
        return None
    import time
    for viejo in Path(tempfile.gettempdir()).glob("clipora-cookies-*.txt"):   # copias de procesos ya terminados
        try:
            if time.time() - viejo.stat().st_mtime > 6 * 3600:
                viejo.unlink()
        except OSError:
            pass
    fd, ruta = tempfile.mkstemp(prefix="clipora-cookies-", suffix=".txt")
    with os.fdopen(fd, "wb") as f:
        f.write(archivo_cookies().read_bytes())
    return ruta


def proxy() -> str:
    """Proxy opcional (variable de entorno CLIPORA_PROXY o ajuste «proxy»), p. ej. http://usuario:clave@host:puerto."""
    p = os.environ.get("CLIPORA_PROXY", "").strip()
    if not p:
        try:
            from .store import ajustes
            p = str(ajustes().get("proxy") or "").strip()
        except Exception:  # noqa: BLE001
            p = ""
    return p


def args_ffmpeg_red() -> list[str]:
    """Las URLs de YouTube quedan atadas a la IP que las pidió: si yt-dlp usó proxy, FFmpeg también."""
    p = proxy()
    return ["-http_proxy", p] if p.startswith("http") else []


def args_streamlink() -> list[str]:
    extra = []
    p = proxy()
    if p:
        extra += ["--http-proxy", p]
    if hay_cookies_txt():
        for l in archivo_cookies().read_text(encoding="utf-8", errors="ignore").splitlines():
            c = l.split("\t")
            if len(c) >= 7 and ("youtube.com" in c[0] or "google.com" in c[0]) and c[5]:
                extra += ["--http-cookie", f"{c[5]}={c[6]}"]
    return extra


def args_ytdlp(cookies: str = "") -> list[str]:
    extra = ["--no-playlist", "--ffmpeg-location", FFMPEG]
    d = deno_path()
    if d:
        extra += ["--js-runtimes", f"deno:{d}"]
    p = proxy()
    if p:
        extra += ["--proxy", p]
    copia = _copia_cookies()
    if copia:                                   # el cookies.txt subido manda sobre el navegador
        extra += ["--cookies", copia]
    elif cookies and cookies not in _cookies_rotas:
        extra += ["--cookies-from-browser", cookies]
    return extra


def _error_cookies(texto: str) -> bool:
    t = (texto or "").lower()
    return any(k in t for k in ("could not copy", "cookie", "dpapi", "failed to decrypt", "app-bound",
                                "could not find", "database is locked"))


def _cookies_a_probar(cookies: str) -> list[str]:
    """El navegador elegido; si falla, Firefox (sus cookies sí se pueden leer en Windows); si falla, sin cookies."""
    if not cookies or cookies in _cookies_rotas:
        cookies = ""
    orden = [cookies] + (["firefox"] if cookies and cookies != "firefox" and "firefox" not in _cookies_rotas else []) + [""]
    return list(dict.fromkeys(orden))


def explicar_error(texto: str) -> str:
    """Convierte el error técnico de yt-dlp/ffmpeg en algo que se pueda resolver."""
    # yt-dlp agrega siempre «please report this issue… Confirm you are on the latest version»: no es la causa
    texto = re.sub(r";?\s*please report this issue.*?(yt-dlp -U|$)", "", texto or "", flags=re.I | re.S)
    t = texto.lower()
    reglas = [
        (("you're not a bot", "you’re not a bot", "not a bot", "sign in to confirm"),
         "YouTube bloqueó al servidor («no eres un bot»). En Ajustes › Descargas sube tu archivo cookies.txt de "
         "YouTube (ahí mismo explica cómo sacarlo) y vuelve a intentar." if not hay_cookies_txt() else
         "YouTube sigue pidiendo verificar que no eres un bot aunque hay cookies: el cookies.txt venció o se cerró esa "
         "sesión. Vuelve a exportarlo y súbelo otra vez en Ajustes › Descargas (si sigue, configura un proxy)."),
        (("will begin", "is_upcoming", "premieres in", "live event will"), "Este live todavía no ha empezado."),
        (("is offline", "not currently live", "channel is not live", "no está en vivo", "is not live"),
         "El canal no está en vivo ahora mismo."),
        (("private video", "members-only", "join this channel", "requires authentication", "login required"),
         "El live es privado o solo para miembros: en Ajustes › Descargas elige tu navegador (cookies)."),
        (("javascript", "js runtime", "n challenge", "nsig", "signature", "only images are available",
          "requested format is not available", "no video formats"),
         "YouTube cambió algo y el descargador necesita actualizarse. Toca «Actualizar descargador»."),
        (("http error 403", "403 forbidden", "http error 429", "too many requests"),
         "La plataforma bloqueó la descarga. Toca «Actualizar descargador» y, si sigue, usa cookies en Ajustes › Descargas."),
        (("unsupported url", "is not a valid url", "no such file"), "Ese link no es válido o la plataforma no está soportada."),
        (("could not copy", "cookie", "dpapi"), "No se pudieron leer las cookies del navegador: ciérralo y vuelve a intentar."),
        (("timed out", "connection reset", "name or service not known", "getaddrinfo", "network is unreachable",
          "unable to connect to proxy", "connection refused", "failed to establish"),
         "Problema de conexión a internet. Revisa tu red y vuelve a intentar."),
    ]
    for claves, msg in reglas:
        if any(k in t for k in claves):
            return msg
    ult = [l.strip() for l in (texto or "").splitlines() if l.strip()]
    return ("No se pudo abrir el live: " + ult[-1][-220:]) if ult else "No se pudo abrir el live."


def json_url(url: str, cookies: str = "", formato: str | None = None, timeout: float = 120,
             extra_args: list[str] | None = None) -> dict:
    cmd = ytdlp_cmd()
    if not cmd:
        raise ErrorMedia("El descargador (yt-dlp) no está instalado")
    extra = (["-f", formato] if formato else []) + (extra_args or [])
    opciones = _cookies_a_probar(cookies)
    for i, ck in enumerate(opciones):
        r = subprocess.run(cmd + ["-J", *args_ytdlp(ck), *extra, url], capture_output=True, text=True,
                           timeout=timeout, stdin=subprocess.DEVNULL, encoding="utf-8", errors="replace")
        if r.returncode == 0 and r.stdout.strip():
            break
        if ck and i + 1 < len(opciones) and _error_cookies(r.stderr or r.stdout):
            log.warning("No se pudieron leer las cookies de %s; se reintenta sin ellas", ck)
            _cookies_rotas.add(ck)
            continue
        break
    if r.returncode != 0 or not r.stdout.strip():
        e = ErrorMedia(explicar_error(r.stderr or r.stdout))
        e.detalle = (r.stderr or r.stdout or "")[-1500:]
        raise e
    return json.loads(r.stdout)


def _elegir_formato(j: dict) -> dict | None:
    """De todos los formatos, uno con video+audio (preferir HLS ≤1080p) que FFmpeg pueda leer."""
    # códec desconocido (None) se acepta; sólo se descartan los que dicen explícitamente «sin video/audio»
    if j.get("url") and j.get("vcodec") != "none":
        return j
    fs = [f for f in j.get("formats") or [] if f.get("url") and f.get("vcodec") != "none"
          and f.get("acodec") != "none"]
    if not fs:
        return None
    def clave(f):
        h = f.get("height") or 0
        return ("m3u8" in (f.get("protocol") or ""), h <= 1080, h, f.get("tbr") or 0)
    f = max(fs, key=clave)
    return {**f, "http_headers": f.get("http_headers") or j.get("http_headers")}


def obtener_stream(url: str, cookies: str, formato: str, aviso=None) -> tuple[dict, dict]:
    """Prueba varias estrategias hasta conseguir la URL real del live.

    Devuelve (info del video, formato con url + http_headers). Lanza ErrorMedia con todo el detalle.
    """
    intentos = []
    es_yt = "youtu" in url
    estrategias = [("normal", formato, None)]
    if es_yt:
        estrategias += [("clientes alternos", formato, ["--extractor-args", "youtube:player_client=web_safari,tv,mweb"]),
                        ("componentes remotos", formato, ["--remote-components", "ejs:github"])]
    estrategias += [("cualquier formato", None, None)]
    info = None
    for nombre, fmt, extra in estrategias:
        if aviso:
            aviso(f"Buscando el live ({nombre})…")
        try:
            j = json_url(url, cookies, fmt, timeout=90, extra_args=extra)
        except ErrorMedia as e:
            intentos.append(f"[yt-dlp {nombre}] {getattr(e, 'detalle', str(e))[-500:]}")
            continue
        except subprocess.TimeoutExpired:
            intentos.append(f"[yt-dlp {nombre}] tiempo agotado")
            continue
        info = info or j
        if j.get("live_status") in ("is_upcoming", "was_live", "not_live", "post_live"):
            return j, {}
        f = _elegir_formato(j)
        if f:
            return j, f
        intentos.append(f"[yt-dlp {nombre}] sin formatos de video")
    # Respaldo: Streamlink (muy fiable para lives de YouTube, Twitch y Kick)
    sl = streamlink_cmd()
    if sl:
        if aviso:
            aviso("Buscando el live (Streamlink)…")
        try:
            r = subprocess.run(sl + [*args_streamlink(), "--json", url, "best"], capture_output=True, text=True, timeout=90,
                               stdin=subprocess.DEVNULL, encoding="utf-8", errors="replace")
            j = json.loads(r.stdout or "{}")
            if j.get("url"):
                meta = j.get("metadata") or {}
                return ({**(info or {}), "title": (info or {}).get("title") or meta.get("title"),
                         "uploader": (info or {}).get("uploader") or meta.get("author"),
                         "extractor_key": (info or {}).get("extractor_key") or "Streamlink", "live_status": "is_live"},
                        {"url": j["url"], "http_headers": j.get("headers") or {}})
            intentos.append(f"[streamlink] {j.get('error') or r.stderr[-400:]}")
        except (subprocess.TimeoutExpired, json.JSONDecodeError, OSError) as e:
            intentos.append(f"[streamlink] {e}")
    else:
        intentos.append("[streamlink] no instalado")
    detalle = "\n\n".join(intentos)
    e = ErrorMedia(explicar_error(detalle))
    e.detalle = detalle[-3000:]
    raise e


def info_url(url: str, cookies: str = "") -> dict:
    j = json_url(url, cookies)
    return {"titulo": j.get("title") or "Video", "canal": j.get("uploader") or j.get("channel") or "",
            "duracion": j.get("duration"), "en_vivo": bool(j.get("is_live")),
            "miniatura": j.get("thumbnail"), "plataforma": j.get("extractor_key") or "",
            "estado_live": j.get("live_status") or ""}


def descargar(url: str, destino: Path, calidad: str = "1080", cookies: str = "", progreso=None) -> Path:
    cmd = ytdlp_cmd()
    if not cmd:
        raise ErrorMedia("yt-dlp no está instalado (pip install yt-dlp)")
    destino.mkdir(parents=True, exist_ok=True)
    plantilla = str(destino / "fuente.%(ext)s")
    opciones = _cookies_a_probar(cookies)
    for i, ck in enumerate(opciones):
        args = cmd + ["-f", _formato_ytdlp(calidad), "--merge-output-format", "mp4", "--newline",
                      *args_ytdlp(ck), "-o", plantilla, url]
        p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             encoding="utf-8", errors="replace")
        cola = []
        for linea in p.stdout:
            cola = (cola + [linea])[-20:]
            m = re.search(r"\[download\]\s+([\d.]+)%", linea)
            if m and progreso:
                progreso(float(m.group(1)))
        p.wait()
        if p.returncode != 0 and ck and i + 1 < len(opciones) and _error_cookies("".join(cola)):
            log.warning("No se pudieron leer las cookies de %s; se reintenta sin ellas", ck)
            _cookies_rotas.add(ck)
            continue
        break
    if p.returncode != 0:
        raise ErrorMedia(explicar_error("".join(cola)).replace("abrir el live", "descargar el video"))
    archivos = sorted(destino.glob("fuente.*"), key=lambda f: f.stat().st_size, reverse=True)
    archivos = [f for f in archivos if f.suffix not in (".part", ".ytdl", ".json")]
    if not archivos:
        raise ErrorMedia("La descarga terminó sin archivo")
    return archivos[0]


def preparar_vista_previa(fuente: Path, info: dict) -> Path:
    """El editor usa un MP4 H.264 ≤1080p. Si la fuente es 4K / HEVC / VP9, se genera un proxy."""
    if info.get("vcodec") == "h264" and info.get("alto", 0) <= 1080 and fuente.suffix.lower() == ".mp4" \
            and info.get("acodec") in ("aac", "mp3", None):
        return fuente
    proxy = fuente.with_name("vista.mp4")
    if proxy.exists():
        return proxy
    run([FFMPEG, "-y", "-v", "error", "-i", str(fuente), "-vf", "scale=-2:'min(720,ih)'",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-c:a", "aac", "-b:a", "128k",
         "-movflags", "+faststart", str(proxy)])
    return proxy


# ------------------------------------------------------------------ audio
def energia_audio(fuente: str | Path, paso: float = 0.5, sr: int = 8000,
                  inicio: float | None = None, duracion: float | None = None) -> np.ndarray:
    """RMS (dB) por ventanas de `paso` segundos, leyendo el audio en streaming."""
    cmd = [FFMPEG, "-v", "error"]
    if inicio is not None:
        cmd += ["-ss", f"{inicio:.3f}"]
    cmd += ["-i", str(fuente)]
    if duracion is not None:
        cmd += ["-t", f"{duracion:.3f}"]
    cmd += ["-vn", "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    n = int(sr * paso) * 2
    out = []
    while True:
        b = p.stdout.read(n)
        if not b:
            break
        x = np.frombuffer(b[: len(b) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(x * x))) if len(x) else 0.0
        out.append(20 * math.log10(rms + 1e-6))
    p.wait()
    return np.array(out, dtype=np.float32)


def forma_de_onda(fuente: str | Path, inicio: float, duracion: float, puntos: int = 600) -> list[float]:
    paso = max(duracion / puntos, 0.02)
    db = energia_audio(fuente, paso=paso, inicio=inicio, duracion=duracion)
    if not len(db):
        return []
    v = np.clip((db + 60) / 60, 0, 1)
    return [round(float(x), 3) for x in v]


def extraer_wav(fuente: str | Path, destino: Path, inicio: float | None = None, duracion: float | None = None) -> Path:
    cmd = [FFMPEG, "-y", "-v", "error"]
    if inicio is not None:
        cmd += ["-ss", f"{inicio:.3f}"]
    cmd += ["-i", str(fuente)]
    if duracion is not None:
        cmd += ["-t", f"{duracion:.3f}"]
    run(cmd + ["-vn", "-ac", "1", "-ar", "16000", str(destino)])
    return destino


# ------------------------------------------------------------------ imágenes
def miniatura(fuente: str | Path, t: float, destino: Path, alto: int = 480) -> Path:
    run([FFMPEG, "-y", "-v", "error", "-ss", f"{max(t, 0):.3f}", "-i", str(fuente), "-frames:v", "1",
         "-vf", f"scale=-2:{alto}", "-q:v", "3", str(destino)])
    return destino


def tira_fotogramas(fuente: str | Path, inicio: float, duracion: float, destino: Path, n: int = 24,
                    alto: int = 90) -> dict:
    """Sprite horizontal de n fotogramas para la línea de tiempo del editor."""
    fps = n / max(duracion, 0.1)
    run([FFMPEG, "-y", "-v", "error", "-ss", f"{inicio:.3f}", "-t", f"{duracion:.3f}", "-i", str(fuente),
         "-vf", f"fps={fps:.5f},scale=-2:{alto},tile={n}x1", "-frames:v", "1", "-q:v", "4", str(destino)])
    return {"n": n, "alto": alto}


# ------------------------------------------------------------------ rostros
_cascada = None


def _detector():
    global _cascada
    if _cascada is None:
        try:
            import cv2
            c = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
            _cascada = False if c.empty() else c
        except Exception:  # OpenCV no instalado (o 5.x, que ya no trae Haar): pip install "opencv-python-headless<5"
            _cascada = False
    return _cascada


_yunet = None                       # None = sin revisar · False = no disponible · True = disponible
_yunet_hilo = __import__("threading").local()
MODELO_YUNET = Path(__file__).resolve().parent / "modelos" / "face_detection_yunet_2023mar.onnx"


def detector_yunet():
    """Detector de caras YuNet (incluido en clipora/modelos): encuentra caras pequeñas y de perfil que el
    detector clásico no ve (podcasts y planos abiertos). False si no se puede usar.
    Cada hilo tiene su propia copia: el detector de OpenCV no se puede usar desde dos hilos a la vez (se cerraba
    el programa al procesar dos videos en paralelo)."""
    global _yunet
    if _yunet is False:
        return False
    det = getattr(_yunet_hilo, "det", None)
    if det is None:
        try:
            import cv2
            if not (MODELO_YUNET.exists() and hasattr(cv2, "FaceDetectorYN")):
                _yunet = False
                return False
            det = cv2.FaceDetectorYN.create(str(MODELO_YUNET), "", (320, 320), 0.6, 0.3, 100)
            _yunet_hilo.det = det
            _yunet = True
        except Exception as e:  # noqa: BLE001
            log.warning("YuNet no disponible: %s", e)
            _yunet = False
            return False
    return det


def caras_yunet(img_bgr, umbral: float = 0.6) -> list[tuple[int, int, int, int]]:
    yn = detector_yunet()
    if not yn:
        return []
    h, w = img_bgr.shape[:2]
    yn.setInputSize((w, h))
    _, f = yn.detect(img_bgr)
    if f is None:
        return []
    return [(int(r[0]), int(r[1]), int(r[2]), int(r[3])) for r in f if float(r[-1]) >= umbral and r[2] > 4 and r[3] > 4]


def detectar_rostros(fuente: str | Path, inicio: float, duracion: float, muestras: int = 8,
                     guardar_en: Path | None = None) -> list[dict]:
    """Devuelve rostros agrupados por posición: [{cx, cy, w, h}] normalizados (0..1), ordenados de izq. a der."""
    det = _detector()
    if det is False:
        return []
    import cv2
    puntos = []
    caras_img = []
    for i in range(muestras):
        t = inicio + duracion * (i + 0.5) / muestras
        r = subprocess.run([FFMPEG, "-v", "error", "-ss", f"{t:.3f}", "-i", str(fuente), "-frames:v", "1",
                            "-vf", f"scale={960 if detector_yunet() else 640}:-2", "-f", "image2pipe", "-vcodec", "png", "-"],
                           capture_output=True)
        if not r.stdout:
            continue
        img = cv2.imdecode(np.frombuffer(r.stdout, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            continue
        h, w = img.shape[:2]
        gris = cv2.equalizeHist(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
        caras = caras_yunet(img) or det.detectMultiScale(gris, scaleFactor=1.12, minNeighbors=7,
                                                         minSize=(int(w * 0.05), int(w * 0.05)))
        for (x, y, cw, ch) in caras:
            puntos.append(((x + cw / 2) / w, (y + ch / 2) / h, cw / w, ch / h))
            if guardar_en is not None and len(caras_img) < 12:
                pad = int(cw * 0.35)
                recorte = img[max(0, y - pad):y + ch + pad, max(0, x - pad):x + cw + pad]
                caras_img.append(((x + cw / 2) / w, recorte))
    if not puntos:
        return []
    # agrupar por posición horizontal (personas sentadas en su sitio)
    puntos.sort()
    grupos: list[list] = []
    for p in puntos:
        if grupos and abs(p[0] - np.mean([q[0] for q in grupos[-1]])) < 0.12:
            grupos[-1].append(p)
        else:
            grupos.append([p])
    minimo = max(2, muestras // 3)   # una persona real aparece en varios fotogramas
    grupos = [g for g in grupos if len(g) >= minimo]
    grupos.sort(key=len, reverse=True)
    grupos = sorted(grupos[:3], key=lambda g: np.median([q[0] for q in g]))
    res = [{"cx": float(np.median([q[0] for q in g])), "cy": float(np.median([q[1] for q in g])),
            "w": float(np.median([q[2] for q in g])), "h": float(np.median([q[3] for q in g])),
            "votos": len(g)} for g in grupos]
    if guardar_en is not None:
        guardar_en.mkdir(parents=True, exist_ok=True)
        for i, r_ in enumerate(res):
            cand = min(caras_img, key=lambda c: abs(c[0] - r_["cx"]), default=None)
            if cand is not None and cand[1].size:
                cv2.imwrite(str(guardar_en / f"rostro{i}.jpg"), cand[1])
    return res


# ------------------------------------------------------------------ distribución (división de pantalla)
def tam_salida(formato: str, resolucion: str) -> tuple[int, int]:
    a, b = FORMATOS.get(formato, (9, 16))
    lado = RESOLUCIONES.get(str(resolucion), 1080)
    if a <= b:   # vertical / cuadrado: el lado corto es la resolución
        W, H = lado, int(round(lado * b / a))
    else:
        H, W = lado, int(round(lado * a / b))
    return W - W % 2, H - H % 2


def _recorte(sa: float, ta: float, cx: float, cy: float = 0.5, zoom: float = 1.0) -> dict:
    """Recorte normalizado con relación de aspecto `ta` (ancho/alto en px) dentro de una fuente de aspecto `sa`."""
    if ta <= sa:
        h = 1.0 / zoom
        w = h * ta / sa
    else:
        w = 1.0 / zoom
        h = w * sa / ta
    x = min(max(cx - w / 2, 0), 1 - w)
    y = min(max(cy - h / 2, 0), 1 - h)
    return {"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4)}


DIVISIONES = ["1", "2", "3", "esquina", "gameplay", "ajustar"]


def construir_partes(division: str, sw: int, sh: int, W: int, H: int, rostros: list[dict]) -> list[dict]:
    """Devuelve [{crop:{x,y,w,h}, dest:{x,y,w,h}}] en coordenadas normalizadas."""
    sa = sw / sh if sh else 16 / 9
    cxs = [r["cx"] for r in rostros] or [0.5]
    cys = [r["cy"] for r in rostros] or [0.45]
    if division == "auto":
        division = "1" if len(rostros) <= 1 else ("2" if len(rostros) == 2 else "3")
        if W / H >= 1 or sa < 1:   # salida horizontal o fuente ya vertical: un solo encuadre
            division = "1"
        elif not rostros:
            # no se encontró ninguna cara: mejor el cuadro completo (como el original) que un recorte del
            # centro que puede quedar vacío, sin nadie
            division = "ajustar"

    def parte(dest, cx, cy=0.45, zoom=1.0):
        dw, dh = dest["w"] * W, dest["h"] * H
        c = _recorte(sa, dw / dh, cx, cy, zoom)
        return {"crop": c, "dest": dest}

    if division == "ajustar":
        return [{"crop": {"x": 0, "y": 0, "w": 1, "h": 1}, "dest": _ajustar_dest(sa, W, H)}]
    if division == "2":
        a, b = (cxs + cxs)[:2] if len(cxs) < 2 else (cxs[0], cxs[-1])
        return [parte({"x": 0, "y": 0, "w": 1, "h": 0.5}, a, zoom=1.0),
                parte({"x": 0, "y": 0.5, "w": 1, "h": 0.5}, b, zoom=1.0)]
    if division == "3":
        xs = (cxs * 3)[:3] if len(cxs) < 3 else cxs[:3]
        return [parte({"x": 0, "y": i / 3, "w": 1, "h": 1 / 3}, xs[i]) for i in range(3)]
    if division == "esquina":
        principal = parte({"x": 0, "y": 0, "w": 1, "h": 1}, cxs[0])
        lado = 0.40
        mini = {"x": 1 - lado - 0.04, "y": 0.05, "w": lado, "h": lado * W / H}
        return [principal, parte(mini, cxs[-1], cys[-1], zoom=2.2)]
    if division == "gameplay":
        hj = min((W / sa) / H, 0.62)
        juego = {"crop": {"x": 0, "y": 0, "w": 1, "h": 1}, "dest": {"x": 0, "y": 0, "w": 1, "h": round(hj, 4)}}
        cam = parte({"x": 0, "y": round(hj, 4), "w": 1, "h": round(1 - hj, 4)}, cxs[0], cys[0], zoom=1.6)
        return [juego, cam]
    # "1" persona
    return [parte({"x": 0, "y": 0, "w": 1, "h": 1}, float(np.mean(cxs)) if len(cxs) > 1 and W / H >= 1 else cxs[0])]


def _ajustar_dest(sa: float, W: int, H: int) -> dict:
    ta = W / H
    if sa >= ta:
        h = (W / sa) / H
        return {"x": 0, "y": round((1 - h) / 2, 4), "w": 1, "h": round(h, 4)}
    w = (H * sa) / W
    return {"x": round((1 - w) / 2, 4), "y": 0, "w": round(w, 4), "h": 1}


# ------------------------------------------------------------------ render
def _par(n: float) -> int:
    n = int(round(n))
    return max(2, n - n % 2)


# ------------------------------------------------------------------ «Clip único» (anti-copia)
NIVELES_UNICO = ["apagado", "suave", "medio", "fuerte", "extremo"]


def params_unico(cfg: dict | None) -> dict:
    """Convierte {nivel, semilla, manual} en los parámetros concretos de la transformación.

    Cada clip lleva su propia semilla: dos clips (o dos variantes del mismo clip) nunca salen iguales, pero el
    mismo clip re-renderizado sí sale idéntico. `manual` pisa cualquier valor elegido al azar.
    """
    import random
    cfg = cfg or {}
    nivel = cfg.get("nivel", "apagado")
    manual = cfg.get("manual") or {}
    if nivel not in NIVELES_UNICO or nivel == "apagado":
        base = {"activo": False}
        if manual:
            base.update(activo=True, **manual)
        return base
    r = random.Random(f"{cfg.get('semilla', 'clipora')}-{nivel}")
    u = lambda a, b: round(r.uniform(a, b), 3)  # noqa: E731
    signo = r.choice([-1, 1])
    tabla = {
        #           velocidad     tono(semitonos) zoom          rot(°)      mov    color  grano espejo  viñeta marco
        "suave":   ((1.02, 1.05), (0.3, 0.7),     (1.03, 1.05), (0.0, 0.0), 0.25, 0.4,   0,    0.0,    False, False),
        "medio":   ((1.04, 1.08), (0.6, 1.2),     (1.05, 1.09), (0.4, 0.9), 0.45, 0.7,   3,    0.5,    True,  False),
        "fuerte":  ((1.07, 1.12), (1.0, 1.8),     (1.08, 1.13), (0.8, 1.4), 0.6,  1.0,   5,    1.0,    True,  True),
        "extremo": ((1.10, 1.16), (1.6, 2.6),     (1.12, 1.18), (1.2, 2.0), 0.8,  1.4,   7,    1.0,    True,  True),
    }[nivel]
    vel, tono, zoom, rot, mov, col, grano, p_espejo, vineta, marco = tabla
    p = {
        "activo": True, "nivel": nivel,
        "velocidad": u(*vel),
        "tono": round(u(*tono) * (1 if r.random() < 0.7 else -1), 2),     # casi siempre un poco más agudo
        "espejo": r.random() < p_espejo,
        "zoom": u(*zoom),
        "rotacion": round(u(*rot) * signo, 2),
        "movimiento": 0.0,          # sin movimiento de cámara (antes: encuadre que «respiraba»)
        "brillo": round(r.uniform(-0.03, 0.04) * col, 3),
        "contraste": round(1 + r.uniform(0.02, 0.07) * col, 3),
        "saturacion": round(1 + r.uniform(0.04, 0.16) * col, 3),
        "gamma": round(1 + r.uniform(-0.04, 0.04) * col, 3),
        "matiz": round(r.uniform(-5, 5) * col, 1),
        "grano": grano,
        "vineta": vineta,
        "nitidez": nivel != "suave",
        "marco": marco,
        "marco_color": r.choice(["#FFFFFF", "#000000", "#FFD52E", "#FF3D6E", "#5AA9FF"]),
        "huella_audio": True,
        "eq_audio": round(r.uniform(1.0, 2.5) * r.choice([-1, 1]), 1),
    }
    p.update({k: v for k, v in manual.items() if v is not None})
    p["movimiento"] = 0.0
    return p


# filtros de color del clip (se aplican al video, no a los subtítulos ni al logo)
FILTROS_COLOR = {
    "normal": "",
    "bn": "hue=s=0,eq=contrast=1.08",                                                   # blanco y negro
    "bn_contraste": "hue=s=0,eq=contrast=1.35:brightness=-0.02,unsharp=5:5:0.6",        # B/N dramático
    "sepia": "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131",
    "calido": "colorbalance=rs=.08:gs=.02:bs=-.08:rm=.05:bm=-.05,eq=saturation=1.08",
    "frio": "colorbalance=rs=-.06:bs=.09:rm=-.04:bm=.06",
    "vivido": "eq=saturation=1.4:contrast=1.08",
    "cine": "eq=contrast=1.12:saturation=0.82:gamma=0.95,colorbalance=rs=.04:bs=.06:rh=.04:bh=-.04",
    "retro": "curves=preset=vintage,eq=saturation=0.9",
}


def _zoom_minimo_rotacion(grados: float, W: int, H: int) -> float:
    """Zoom necesario para que, al girar la imagen, no se vean esquinas negras."""
    a = math.radians(abs(grados))
    return math.cos(a) + math.sin(a) * max(W / H, H / W)


def _expr_ruta(ruta: list, ini: float, eje: int, escala: int, maximo: int) -> str:
    """Interpolación (con suavizado) de una ruta [[t_abs, x, y], …] como expresión de FFmpeg en píxeles."""
    pts = sorted(((float(r[0]) - ini, min(max(float(r[eje]) * escala, 0), maximo)) for r in ruta), key=lambda q: q[0])
    pts = [q for q in pts if q[0] > -5]
    if not pts:
        return "0"
    expr = f"{pts[-1][1]:.1f}"
    for (t0, v0), (t1, v1) in reversed(list(zip(pts, pts[1:]))):
        if t1 - t0 < 1e-3 or abs(v1 - v0) < 0.5:
            tramo = f"{v0:.1f}"
        else:
            # smoothstep: arranca y frena suave, como un operador de cámara
            u = f"(T-{t0:.3f})/{t1 - t0:.3f}"
            tramo = f"{v0:.1f}+{v1 - v0:.1f}*({u})*({u})*(3-2*({u}))"
        expr = f"if(lt(T\\,{t1:.3f})\\,{tramo}\\,{expr})"
    expr = f"if(lt(T\\,{pts[0][0]:.3f})\\,{pts[0][1]:.1f}\\,{expr})"
    return expr.replace("T", "t")


def _expr_tramos(tramos: list[tuple[float, float]]) -> str:
    return "+".join(f"between(t\\,{a:.3f}\\,{b:.3f})" for a, b in tramos) or "0"


def _hex_ff(color: str) -> str:
    return "0x" + (color or "#FFFFFF").lstrip("#")[:6].upper()


_encoders: str | None = None


def tiene_encoder(nombre: str) -> bool:
    global _encoders
    if _encoders is None:
        try:
            _encoders = subprocess.run([FFMPEG, "-hide_banner", "-encoders"], capture_output=True, text=True,
                                       timeout=20).stdout
        except (OSError, subprocess.TimeoutExpired):
            _encoders = ""
    return f" {nombre} " in _encoders


def nivel_h264(W: int, H: int, fps: float) -> str:
    """Nivel H.264 mínimo válido para el tamaño y los cuadros por segundo (de 1080p a 8K)."""
    mbs = math.ceil(W / 16) * math.ceil(H / 16)
    tabla = [("4.0", 8192, 245760), ("4.2", 8704, 522240), ("5.1", 36864, 983040), ("5.2", 36864, 2073600),
             ("6.0", 139264, 4177920), ("6.1", 139264, 8355840), ("6.2", 139264, 16711680)]
    for nivel, max_frame, max_mbps in tabla:
        if mbs <= max_frame and mbs * fps <= max_mbps:
            return nivel
    return "6.2"


def render(fuente: str | Path, info: dict, planos: list[dict], W: int, H: int, destino: Path,
           ass: Path | None = None, fps: int = 30, crf: int = 20, preset: str = "medium",
           fondo: str = "desenfocado", progreso=None, extras: dict | None = None) -> Path:
    """Renderiza uno o varios planos (cada uno con su división) y quema los subtítulos ASS.

    planos: [{inicio, fin, partes:[{crop, dest}], fondo?}] con tiempos absolutos de la fuente.
    extras (todo opcional):
      unico      parámetros de params_unico() — velocidad, tono, espejo, zoom con movimiento, giro, color…
      censura    [(ini, fin)] en la línea de tiempo del clip (antes de cambiar la velocidad) + censura_audio
      enfasis    [(ini, fin)] golpes de zoom en los momentos fuertes
      barra      {"color": "#FFD52E", "pos": "abajo"|"arriba"} barra de progreso de retención
      normalizar loudnorm a -14 LUFS (el volumen que usan TikTok / Reels / Shorts)
      codec      "h264" | "h265"
      metadatos  texto único que se graba en el archivo (y se borran los metadatos de la fuente)
    """
    ex = extras or {}
    modo = ex.get("_modo", "normal")          # normal | segmento | concat (uso interno del modo bajo en RAM)
    if modo == "normal" and ex.get("bajo_ram") and planos:
        return _render_bajo_ram(fuente, info, planos, W, H, destino, ass, fps, crf, preset, fondo, progreso, ex)
    un = ex.get("unico") or {}
    if modo == "segmento":
        un = {}
    un_on = bool(un.get("activo"))
    vel = float(un.get("velocidad", 1.0)) if un_on else 1.0
    vel *= float(ex.get("velocidad", 1.0) or 1.0) if modo != "segmento" else 1.0     # velocidad elegida para el clip
    vel = min(max(vel, 0.25), 4.0)
    sw, sh = info["ancho"], info["alto"]
    filtros = []
    etiquetas = []
    tiene_audio = info.get("tiene_audio", True)
    for i, pl in enumerate(planos if modo != "concat" else []):
        ini, fin = float(pl["inicio"]), float(pl["fin"])
        filtros.append(f"[0:v]trim=start={ini:.3f}:end={fin:.3f},setpts=PTS-STARTPTS,fps={fps},split={len(pl['partes']) + 1}"
                       + "".join(f"[s{i}_{k}]" for k in range(len(pl["partes"]) + 1)))
        fnd = pl.get("fondo", fondo)
        if fnd == "negro":
            filtros.append(f"[s{i}_0]scale={W}:{H},setsar=1,drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill[b{i}_0]")
        else:
            sig = max(20, int(W / 30))
            filtros.append(f"[s{i}_0]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
                           f"scale=iw/4:ih/4,gblur=sigma={sig / 4:.1f},scale={W}:{H},eq=brightness=-0.12:saturation=1.15[b{i}_0]")
        ult = f"b{i}_0"
        for k, pa in enumerate(pl["partes"]):
            c, d = pa["crop"], pa["dest"]
            if pa.get("ruta"):
                # sin movimiento de cámara: posición fija (la mediana de la ruta guardada en clips anteriores)
                r_ = pa["ruta"]
                c = {**c, "x": float(np.median([q[1] for q in r_])), "y": float(np.median([q[2] for q in r_]))}
                pa = {k_: v_ for k_, v_ in pa.items() if k_ != "ruta"}
            cw, ch = _par(c["w"] * sw), _par(c["h"] * sh)
            cx, cy = int(c["x"] * sw), int(c["y"] * sh)
            cx, cy = min(cx, sw - cw), min(cy, sh - ch)
            dw, dh = _par(d["w"] * W), _par(d["h"] * H)
            dx, dy = int(round(d["x"] * W)), int(round(d["y"] * H))
            if pa.get("ruta") and len(pa["ruta"]) > 1:
                # cámara que sigue a la persona: la posición del recorte cambia en el tiempo
                ex_x = _expr_ruta(pa["ruta"], ini, 1, sw, sw - cw)
                ex_y = _expr_ruta(pa["ruta"], ini, 2, sh, sh - ch)
                filtros.append(f"[s{i}_{k + 1}]crop={cw}:{ch}:x='{ex_x}':y='{ex_y}',scale={dw}:{dh}:flags=lanczos,setsar=1[p{i}_{k}]")
            else:
                filtros.append(f"[s{i}_{k + 1}]crop={cw}:{ch}:{max(cx, 0)}:{max(cy, 0)},scale={dw}:{dh}:flags=lanczos,setsar=1[p{i}_{k}]")
            nuevo = f"b{i}_{k + 1}"
            filtros.append(f"[{ult}][p{i}_{k}]overlay={dx}:{dy}:shortest=1[{nuevo}]")
            ult = nuevo
        filtros.append(f"[{ult}]setsar=1,format=yuv420p[v{i}]")
        if tiene_audio:
            filtros.append(f"[0:a]atrim=start={ini:.3f}:end={fin:.3f},asetpts=PTS-STARTPTS,aresample=48000,"
                           f"aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}]")
            etiquetas.append(f"[v{i}][a{i}]")
        else:
            etiquetas.append(f"[v{i}]")
    n = len(planos)
    if modo == "concat":
        # las tomas ya vienen renderizadas en orden: solo se leen seguidas
        filtros.append(f"[0:v]setpts=PTS-STARTPTS,fps={fps},setsar=1[vc]")
        if tiene_audio:
            filtros.append("[0:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[ac]")
    elif tiene_audio:
        filtros.append("".join(etiquetas) + f"concat=n={n}:v=1:a=1[vc][ac]")
    else:
        filtros.append("".join(etiquetas) + f"concat=n={n}:v=1:a=0[vc]")
    total = sum(float(p["fin"]) - float(p["inicio"]) for p in planos)
    total_out = total / vel
    if modo == "segmento":
        ex = {}

    # ---------------- video: B-roll → énfasis → clip único → velocidad → subtítulos → emojis → barra → logo
    v = "vc"
    entradas: list[list[str]] = []          # archivos extra (B-roll, emojis, logo): entrada 1, 2, 3…

    def nueva_entrada(args: list[str]) -> int:
        entradas.append(args)
        return len(entradas)
    for k, b in enumerate(x for x in (ex.get("broll") or []) if Path(x["path"]).exists() and x["b"] > x["a"]):
        a0, b0 = float(b["a"]), float(b["b"])
        idx = nueva_entrada(["-t", f"{b0 - a0 + 0.5:.3f}", "-i", str(b["path"])])
        if b.get("modo") == "arriba":
            bw, bh, by = W, _par(H * 0.5), 0
        else:
            bw, bh, by = W, H, 0
        filtros.append(f"[{idx}:v]scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh},fps={fps},"
                       f"setsar=1,format=yuv420p,setpts=PTS-STARTPTS+{a0:.3f}/TB[br{k}]")
        filtros.append(f"[{v}][br{k}]overlay=0:{by}:enable='between(t,{a0:.3f},{b0:.3f})':eof_action=pass[vbr{k}]")
        v = f"vbr{k}"
    filtro = FILTROS_COLOR.get(ex.get("filtro") or "normal")
    if filtro:
        filtros.append(f"[{v}]{filtro}[vfc]")
        v = "vfc"
    enf = [t for t in (ex.get("enfasis") or []) if t[1] > t[0]]
    if enf:
        z = 1.12
        filtros.append(f"[{v}]split[ez0][ez1]")
        filtros.append(f"[ez1]scale={_par(W * z)}:{_par(H * z)},crop={W}:{H}[ez2]")
        filtros.append(f"[ez0][ez2]overlay=0:0:enable='{_expr_tramos(enf)}'[ve]")
        v = "ve"
    if un_on:
        cad = []
        if un.get("espejo"):
            cad.append("hflip")
        rot = float(un.get("rotacion", 0) or 0)
        zoom = max(1.0, float(un.get("zoom", 1.0) or 1.0))
        if rot:
            cad.append(f"rotate={rot:.3f}*PI/180:c=black")
            zoom = max(zoom, _zoom_minimo_rotacion(rot, W, H) + 0.01)
        if zoom > 1.001:
            zw, zh = _par(W * zoom), _par(H * zoom)
            m = float(un.get("movimiento", 0) or 0)
            if rot:
                holgura = (zoom - _zoom_minimo_rotacion(rot, W, H)) / max(zoom - 1, 1e-6)
                m *= max(0.0, min(1.0, holgura))
            # encuadre que «respira» despacio (efecto Ken Burns): ningún fotograma queda igual al original
            px, py = 7.3, 9.1
            cad.append(f"scale={zw}:{zh}:flags=bicubic,"
                       f"crop={W}:{H}:x='(iw-ow)/2*(1+{m:.3f}*sin(2*PI*t/{px}))':y='(ih-oh)/2*(1+{m:.3f}*cos(2*PI*t/{py}))'")
        if any(abs(float(un.get(k, d) or d) - d) > 1e-4 for k, d in
               (("brillo", 0), ("contraste", 1), ("saturacion", 1), ("gamma", 1))):
            cad.append(f"eq=brightness={float(un.get('brillo', 0)):.3f}:contrast={float(un.get('contraste', 1)):.3f}:"
                       f"saturation={float(un.get('saturacion', 1)):.3f}:gamma={float(un.get('gamma', 1)):.3f}")
        if un.get("matiz"):
            cad.append(f"hue=h={float(un['matiz']):.1f}")
        if un.get("nitidez"):
            cad.append("unsharp=5:5:0.45:5:5:0")
        if un.get("vineta"):
            cad.append("vignette=PI/5.5")
        if un.get("grano"):
            cad.append(f"noise=alls={int(un['grano'])}:allf=t")
        if un.get("marco"):
            g = max(4, int(W * 0.008))
            cad.append(f"drawbox=x=0:y=0:w=iw:h=ih:color={_hex_ff(un.get('marco_color'))}@0.85:t={g}")
        if cad:
            filtros.append(f"[{v}]" + ",".join(cad) + "[vu]")
            v = "vu"
    # tu cámara (grabada mientras veías el live): pista alineada con el clip, en su forma, tamaño y lugar
    cam = ex.get("camara") if modo != "segmento" else None
    cam_idx = None
    if cam and Path(cam["path"]).exists():
        cw, ch, cx, cy = int(cam["w"]), int(cam["h"]), int(cam["x"]), int(cam["y"])
        cam_idx = nueva_entrada(["-i", str(cam["path"])])
        cad = f"[{cam_idx}:v]setpts=PTS-STARTPTS,fps={fps},scale={cw}:{ch}:force_original_aspect_ratio=increase,crop={cw}:{ch}" \
              + (",hflip" if cam.get("espejo") else "") + ",format=yuva420p"
        if cam.get("mask") and Path(cam["mask"]).exists():
            im = nueva_entrada(["-loop", "1", "-t", f"{total + 1:.3f}", "-i", str(cam["mask"])])
            filtros.append(cad + "[cam0]")
            filtros.append(f"[{im}:v]format=gray,scale={cw}:{ch}[cmk]")
            filtros.append("[cam0][cmk]alphamerge[cam1]")
        else:
            filtros.append(cad + "[cam1]")
        vis = cam.get("visible") or []
        en = "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in vis) if vis else "1"
        filtros.append(f"[{v}][cam1]overlay={cx}:{cy}:eof_action=pass:format=auto:enable='{en}'[vcam]")
        v = "vcam"
        if cam.get("marco") and Path(cam["marco"]).exists():
            im2 = nueva_entrada(["-loop", "1", "-t", f"{total + 1:.3f}", "-i", str(cam["marco"])])
            filtros.append(f"[{im2}:v]format=rgba[cmar]")
            filtros.append(f"[{v}][cmar]overlay={cx}:{cy}:eof_action=pass:format=auto:enable='{en}'[vcm]")
            v = "vcm"
    if abs(vel - 1) > 1e-3:
        filtros.append(f"[{v}]setpts=PTS/{vel:.4f},fps={fps}[vv]")
        v = "vv"
    if ass and Path(ass).exists():
        ruta = str(Path(ass).resolve()).replace("\\", "/").replace(":", r"\:").replace("'", r"\'")
        filtros.append(f"[{v}]ass='{ruta}'[vs]")
        v = "vs"
    for k, e in enumerate(x for x in (ex.get("emojis") or []) if Path(x["path"]).exists()):
        # emoji a color sobre los subtítulos, con un pequeño «pop» al aparecer
        a0, b0 = float(e["a"]) / vel, float(e["b"]) / vel
        lado = _par(e.get("s") or W * 0.14)
        idx = nueva_entrada(["-i", str(e["path"])])
        filtros.append(f"[{idx}:v]scale={lado}:{lado},format=rgba[em{k}]")
        x_, y_ = int(e["x"] - lado / 2), int(e["y"] - lado / 2)
        filtros.append(f"[{v}][em{k}]overlay=x={x_}:y='{y_}+{int(lado * 0.25)}*max(0\\,1-(t-{a0:.3f})*6)':"
                       f"enable='between(t,{a0:.3f},{b0:.3f})'[vem{k}]")
        v = f"vem{k}"
    barra = ex.get("barra")
    if barra:
        alto = max(6, int(H * 0.007))
        y = int(H * 0.012) if barra.get("pos") == "arriba" else H - alto - int(H * 0.012)
        filtros.append(f"color=c={_hex_ff(barra.get('color', '#FFD52E'))}:s={W}x{alto}:r={fps}:d={total_out + 1:.3f}[bar]")
        filtros.append(f"[{v}]drawbox=x=0:y={y}:w=iw:h={alto}:color=black@0.35:t=fill[vbg]")
        filtros.append(f"[vbg][bar]overlay=x='-w+w*t/{max(total_out, 0.1):.3f}':y={y}:shortest=1[vb]")
        v = "vb"
    # logo del kit de marca y marca de agua con imagen (siempre con transparencia)
    for k, logo in enumerate(x for x in (ex.get("logo"), ex.get("marca_img")) if x and Path(x["path"]).exists()):
        lw = _par(W * float(logo.get("tam", 0.18)))
        idx = nueva_entrada(["-i", str(logo["path"])])
        m = int(W * 0.04)
        pos = logo.get("pos", "sup-der")
        if pos == "manual":                       # donde la pusiste a mano (centro de la imagen), sin salirse
            cx, cy = float(logo.get("x", 0.8)), float(logo.get("y", 0.86))
            x_, y_ = f"'max(0,min(W-w,{cx:.4f}*W-w/2))'", f"'max(0,min(H-h,{cy:.4f}*H-h/2))'"
        elif pos == "centro":
            x_, y_ = "(W-w)/2", "(H-h)/2"
        else:
            x_ = f"{m}" if pos.endswith("izq") else f"W-w-{m}"
            y_ = f"{int(H * 0.04)}" if pos.startswith("sup") else f"H-h-{int(H * 0.06)}"
        filtros.append(f"[{idx}:v]scale={lw}:-1,format=rgba,colorchannelmixer=aa={float(logo.get('opacidad', 0.9)):.2f}[logo{k}]")
        filtros.append(f"[{v}][logo{k}]overlay=x={x_}:y={y_}:format=auto[vlg{k}]")
        v = f"vlg{k}"
    filtros.append(f"[{v}]format=yuv420p[vout]")

    # ---------------- audio: censura → huella → tono/velocidad → volumen
    a = "ac"
    if tiene_audio:
        mej = ex.get("audio_mejora") or {}
        cad_m = []
        if mej.get("ruido"):
            cad_m.append("afftdn=nf=-25:tn=1")                       # reducción de ruido de fondo
        if mej.get("voz"):
            cad_m += ["highpass=f=80", "lowpass=f=13000", "equalizer=f=3000:t=q:w=1.2:g=2.5",
                      "acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2"]   # voz más clara y pareja
        if cad_m:
            filtros.append(f"[{a}]" + ",".join(cad_m) + "[amj]")
            a = "amj"
        cen = [t for t in (ex.get("censura") or []) if t[1] > t[0]]
        if cen:
            e = _expr_tramos(cen)
            filtros.append(f"[{a}]volume='if({e},0,1)':eval=frame[acm]")
            if ex.get("censura_audio", "pitido") == "pitido":
                filtros.append(f"sine=frequency=1000:sample_rate=48000:duration={total + 1:.3f},"
                               f"volume='if({e},0.32,0)':eval=frame,aformat=sample_fmts=fltp:channel_layouts=stereo[bip]")
                filtros.append("[acm][bip]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[acc]")
                a = "acc"
            else:
                a = "acm"
        if cam_idx is not None and cam.get("voz"):
            filtros.append(f"[{cam_idx}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                           f"volume={max(0.0, float(cam.get('vol_voz', 1.0))):.3f}[camv]")
            filtros.append(f"[{a}][camv]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[acv]")
            a = "acv"
        if un_on and un.get("huella_audio"):
            g = float(un.get("eq_audio", 1.5) or 1.5)
            filtros.append(f"[{a}]highpass=f=35,equalizer=f=3150:t=q:w=1.1:g={g:.1f},equalizer=f=180:t=q:w=0.9:g={-g / 2:.1f}[ah0]")
            # ruido rosa casi inaudible (-50 dB): cambia la huella acústica sin que se note
            filtros.append(f"anoisesrc=color=pink:sample_rate=48000:amplitude=0.003:duration={total + 1:.3f},"
                           "aformat=sample_fmts=fltp:channel_layouts=stereo[ruido]")
            filtros.append("[ah0][ruido]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[ah]")
            a = "ah"
        tono = float(un.get("tono", 0) or 0) if un_on else 0.0
        cad = []
        if abs(tono) > 0.01:
            f = 2 ** (tono / 12)
            cad.append(f"asetrate={48000 * f:.2f},aresample=48000")
            t_ = vel / f
        else:
            t_ = vel
        if abs(t_ - 1) > 1e-3:
            while t_ > 2.0:
                cad.append("atempo=2.0")
                t_ /= 2.0
            while t_ < 0.5:
                cad.append("atempo=0.5")
                t_ /= 0.5
            cad.append(f"atempo={t_:.5f}")
        if ex.get("normalizar"):
            cad.append("loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000")
        vol = float(ex.get("volumen", 1.0) if ex.get("volumen") is not None else 1.0)
        if abs(vol - 1.0) > 0.01:
            cad.append(f"volume={max(vol, 0.0):.3f}")
            if vol > 1.0:
                cad.append("alimiter=limit=0.97:level=disabled")       # más fuerte sin que se sature
        if cad:
            filtros.append(f"[{a}]" + ",".join(cad) + "[aout]")
        else:
            filtros.append(f"[{a}]anull[aout]")

    grafo = ";".join(filtros)
    cmd = [FFMPEG, "-y", "-v", "error", "-progress", "pipe:1", "-nostats"]
    if modo == "segmento":
        # la toma se busca directo en el archivo: FFmpeg solo decodifica ese pedazo (poca memoria)
        cmd += ["-ss", f"{float(extras['_ss']):.3f}", "-t", f"{total + 0.2:.3f}", "-i", str(fuente)]
    elif modo == "concat":
        cmd += ["-f", "concat", "-safe", "0", "-i", str(fuente)]
    else:
        # Para planos que empiezan lejos, -ss de entrada acelera mucho el render
        t0 = max(0.0, min(float(p["inicio"]) for p in planos) - 1.0)
        if t0 > 0:
            grafo = _desplazar_tiempos(grafo, t0)
            cmd += ["-ss", f"{t0:.3f}"]
        cmd += ["-i", str(fuente)]
    for args in entradas:
        cmd += args
    cmd += ["-filter_complex", grafo, "-map", "[vout]"]
    if tiene_audio:
        cmd += ["-map", "[aout]"] + (["-c:a", "pcm_s16le"] if modo == "segmento" else
                                     ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"])
    codec = ex.get("codec", "h264")
    if modo == "segmento":
        # intermedio casi sin pérdida; la calidad final la decide la segunda pasada
        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-x264-params", "sliced-threads=1:rc-lookahead=8"]
    elif codec == "h265" and tiene_encoder("libx265"):
        cmd += ["-c:v", "libx265", "-preset", preset, "-crf", str(int(crf) + 3), "-tag:v", "hvc1",
                "-x265-params", "log-level=error"]
    else:
        cmd += ["-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-profile:v", "high",
                "-level", nivel_h264(W, H, fps)]
        if (extras or {}).get("_poca_ram"):
            # todos los núcleos trabajan sobre el MISMO cuadro (sliced threads) en vez de tener muchos cuadros
            # en memoria a la vez: mucha menos RAM a cambio de un poco más de CPU
            cmd += ["-x264-params", "sliced-threads=1:rc-lookahead=12"]
    if ex.get("metadatos"):
        cmd += ["-map_metadata", "-1", "-metadata", f"comment={ex['metadatos']}",
                "-metadata", "encoder=Clipora Studio"]
    cmd += ["-pix_fmt", "yuv420p"] + ([] if modo == "segmento" else ["-movflags", "+faststart"]) + \
        ["-t", f"{total_out:.3f}", str(destino)]
    log.debug("render: %s", " ".join(cmd))
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    for linea in p.stdout:
        if linea.startswith("out_time_us=") and progreso and total_out > 0:
            try:
                progreso(min(int(linea.split("=")[1]) / 1e6 / total_out, 1.0))
            except ValueError:
                pass
    err = p.stderr.read()
    p.wait()
    if p.returncode != 0:
        raise ErrorMedia("Error al renderizar: " + err[-1200:])
    return destino


def _render_bajo_ram(fuente, info, planos, W, H, destino, ass, fps, crf, preset, fondo, progreso, ex) -> Path:
    """Modo bajo en RAM: cada toma se renderiza sola (FFmpeg busca y decodifica solo ese pedazo) y después se
    unen en una segunda pasada con los subtítulos y efectos. Usa más CPU y algo de disco temporal, pero la
    memoria queda baja y estable aunque el clip tenga muchas tomas o sea 4K/8K."""
    import copy
    import shutil as _sh
    destino = Path(destino)
    tmp = destino.parent / f"{destino.stem}.tomas"
    _sh.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    total = sum(float(p["fin"]) - float(p["inicio"]) for p in planos) or 1.0
    hecho = 0.0
    try:
        lista = []
        for i, pl in enumerate(planos):
            ini, fin = float(pl["inicio"]), float(pl["fin"])
            pl2 = copy.deepcopy(pl)
            pl2["inicio"], pl2["fin"] = 0.0, fin - ini
            for pa in pl2.get("partes", []):
                if pa.get("ruta"):
                    pa["ruta"] = [[float(r[0]) - ini, r[1], r[2]] for r in pa["ruta"]]
            seg = tmp / f"toma{i:03d}.mkv"
            peso = (fin - ini) / total

            def prog_seg(x, base=hecho, peso=peso):
                if progreso:
                    progreso(min(0.55 * (base + peso * x), 0.55))
            render(fuente, info, [pl2], W, H, seg, None, fps, crf, preset, fondo, prog_seg,
                   extras={"_modo": "segmento", "_ss": ini})
            hecho += peso
            lista.append(seg)
        txt = tmp / "lista.txt"
        txt.write_text("".join(f"file '{p.resolve().as_posix()}'\n" for p in lista), encoding="utf-8")
        return render(txt, info, planos, W, H, destino, ass, fps, crf, preset, fondo,
                      (lambda x: progreso(0.55 + 0.45 * x)) if progreso else None,
                      extras={**ex, "bajo_ram": False, "_modo": "concat", "_poca_ram": True})
    finally:
        _sh.rmtree(tmp, ignore_errors=True)


def _desplazar_tiempos(grafo: str, t0: float) -> str:
    return re.sub(r"(?<=trim=)(start)=([\d.]+)|(?<=:)(end)=([\d.]+)", lambda m: f"{m.group(1) or m.group(3)}="
                  f"{float(m.group(2) or m.group(4)) - t0:.3f}", grafo)


def disco_libre(path: str | Path) -> int:
    try:
        return shutil.disk_usage(path).free
    except OSError:
        return 0


def tam_carpeta(path: Path) -> int:
    total = 0
    for root, _, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


# ------------------------------------------------------------------ actualizar el descargador
actualizacion = {"estado": "inactivo", "mensaje": ""}


def version_ytdlp() -> str:
    cmd = ytdlp_cmd()
    if not cmd:
        return ""
    try:
        return subprocess.run(cmd + ["--version"], capture_output=True, text=True, timeout=30).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def ytdlp_viejo(dias: int = 20) -> bool:
    import datetime as dt
    v = version_ytdlp()
    try:
        fecha = dt.date(*map(int, v.split(".")[:3]))
    except (ValueError, TypeError):
        return True
    return (dt.date.today() - fecha).days > dias


def actualizar_descargador(esperar: bool = False) -> dict:
    """pip install -U yt-dlp[default] deno streamlink con el Python de la app (YouTube cambia seguido)."""
    import threading
    if actualizacion["estado"] == "actualizando":
        return actualizacion

    def correr():
        actualizacion.update(estado="actualizando", mensaje="Actualizando el descargador…")
        r = subprocess.run([sys.executable, "-m", "pip", "install", "-U", "yt-dlp[default]", "deno", "streamlink"],
                           capture_output=True, text=True)
        if r.returncode == 0:
            actualizacion.update(estado="listo", mensaje=f"Descargador actualizado ({version_ytdlp()})")
        else:
            actualizacion.update(estado="error", mensaje=(r.stderr or r.stdout)[-500:])
        log.info("Actualización del descargador: %s", actualizacion["mensaje"])

    if esperar:
        correr()
    else:
        threading.Thread(target=correr, daemon=True).start()
    return actualizacion
