"""Transcripción (faster-whisper, opcional) y generación de subtítulos ASS animados por palabra."""
from __future__ import annotations

import logging
import threading
from pathlib import Path

log = logging.getLogger("clipora.subs")

_modelo = None
_modelo_nombre = None
_dispositivo = "auto"
_lock = threading.Lock()
instalacion = {"estado": "inactivo", "mensaje": ""}


class ErrorTranscripcion(RuntimeError):
    pass


def whisper_disponible() -> bool:
    import importlib
    importlib.invalidate_caches()
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


def _es_descarga(e: Exception) -> bool:
    t = f"{type(e).__name__} {e}".lower()
    return any(k in t for k in ("403", "404", "connect", "huggingface", "hub", "resolve", "timeout", "offline",
                                "snapshot", "localentrynotfound", "network"))


def _hilos() -> dict:
    """Todos los núcleos de la CPU para un solo trabajo a la vez (más CPU, menos memoria)."""
    import os
    return {"cpu_threads": max(1, (os.cpu_count() or 4)), "num_workers": 1}


_ultimo_uso = 0.0


def _programar_descarga() -> None:
    """Libera el modelo de la RAM cuando no se usa (en modo bajo consumo: a los 45 s; si no, a los 10 min).
    Vuelve a cargarse solo, en unos segundos, la próxima vez que haga falta."""
    import time
    global _ultimo_uso
    _ultimo_uso = time.time()
    try:
        from .store import store
        espera = 45 if store.ajustes().get("modo_ram", "bajo") == "bajo" else 600
    except Exception:  # noqa: BLE001
        espera = 120

    def revisar(marca=_ultimo_uso):
        global _modelo, _modelo_nombre
        if marca != _ultimo_uso:
            return
        with _lock:
            if marca == _ultimo_uso and _modelo is not None:
                _modelo, _modelo_nombre = None, None
                import gc
                gc.collect()
                log.info("Whisper liberado de la memoria")
    t = threading.Timer(espera, revisar)
    t.daemon = True
    t.start()


def bloques_audio(ruta: Path, sr: int = 16000, seg: int = 300, solape: int = 4):
    """Lee el audio por bloques de 5 min (≈20 MB cada uno) en vez de cargar todo el video en la RAM
    (un video de 3 h ocuparía ~2 GB). Cada bloque trae 4 s extra para no cortar palabras en el borde."""
    import shutil
    import subprocess

    import numpy as np
    ff = shutil.which("ffmpeg") or "ffmpeg"
    p = subprocess.Popen([ff, "-v", "error", "-nostdin", "-i", str(ruta), "-vn", "-ac", "1", "-ar", str(sr),
                          "-f", "f32le", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def leer(segundos):
        b = p.stdout.read(segundos * sr * 4)
        return np.frombuffer(b[: len(b) // 4 * 4], dtype=np.float32).copy()
    buf, inicio = leer(seg + solape), 0.0
    try:
        while len(buf):
            nuevo = leer(seg)
            yield inicio, buf, not len(nuevo)
            buf = np.concatenate([buf[seg * sr:], nuevo]) if len(nuevo) else np.zeros(0, np.float32)
            inicio += seg
    finally:
        p.stdout.close()
        p.wait()


def _cargar(modelo: str):
    """Carga Whisper; si la GPU falla (CUDA/cuDNN incompletos, muy común en Windows) usa la CPU."""
    global _modelo, _modelo_nombre, _dispositivo
    from faster_whisper import WhisperModel
    if _modelo is not None and _modelo_nombre == modelo:
        return _modelo
    log.info("Cargando Whisper %s (%s)…", modelo, _dispositivo)
    try:
        _modelo = WhisperModel(modelo, device=_dispositivo, compute_type="int8", **_hilos())
    except Exception as e:  # noqa: BLE001
        if _es_descarga(e):
            raise ErrorTranscripcion(
                f"No se pudo descargar el modelo de subtítulos «{modelo}». La primera vez necesita internet "
                "(huggingface.co); después funciona sin conexión.") from e
        if _dispositivo == "cpu":
            raise ErrorTranscripcion(f"No se pudo cargar el modelo «{modelo}»: {e}") from e
        log.warning("Whisper en GPU falló (%s); usando CPU", e)
        _dispositivo = "cpu"
        _modelo = WhisperModel(modelo, device="cpu", compute_type="int8", **_hilos())
    _modelo_nombre = modelo
    return _modelo


def cargar_audio(ruta: Path, sr: int = 16000):
    """Decodifica con FFmpeg a float32 mono 16 kHz.

    Se pasa a Whisper como arreglo de numpy para NO usar PyAV: las versiones nuevas de `av` (14+)
    quitaron `metadata_errors` y faster-whisper falla con «open() got an unexpected keyword argument».
    """
    import shutil
    import subprocess

    import numpy as np
    ff = shutil.which("ffmpeg") or "ffmpeg"
    r = subprocess.run([ff, "-v", "error", "-nostdin", "-i", str(ruta), "-vn", "-ac", "1", "-ar", str(sr),
                        "-f", "f32le", "-"], capture_output=True)
    if r.returncode != 0:
        raise ErrorTranscripcion("No se pudo leer el audio: " + r.stderr.decode(errors="ignore")[-300:])
    return np.frombuffer(r.stdout, dtype=np.float32).copy()


def _correr(audio, idioma: str | None, vad: bool) -> list[dict]:
    segs, _ = _modelo.transcribe(audio, language=idioma or None, word_timestamps=True,
                                 vad_filter=vad, beam_size=1, condition_on_previous_text=False)
    palabras = []
    for s in segs:
        for w in (s.words or []):
            txt = w.word.strip()
            if txt:
                palabras.append({"t": txt, "ini": round(float(w.start), 3), "fin": round(float(w.end), 3)})
    return palabras


def transcribir(wav: Path, modelo: str = "small", idioma: str | None = "es") -> list[dict]:
    """Devuelve palabras [{t, ini, fin}] relativas al wav.

    Lanza ErrorTranscripcion si no hay motor o falla. Si con el filtro de voz no sale nada
    (música de fondo, voz baja, gritos), reintenta sin filtro.
    """
    global _modelo, _dispositivo
    if not whisper_disponible():
        raise ErrorTranscripcion("Falta el motor de subtítulos (faster-whisper)")
    if isinstance(wav, (str, Path)):
        # por bloques: la memoria no crece con la duración del video
        palabras = []
        for inicio, bloque, ultimo in bloques_audio(Path(wav)):
            ws = _transcribir_arreglo(bloque, modelo, idioma)
            for w in ws:
                if ultimo or w["ini"] < 300:      # lo del solape lo transcribe el bloque siguiente
                    palabras.append({**w, "ini": round(w["ini"] + inicio, 3), "fin": round(w["fin"] + inicio, 3)})
            del bloque
        return palabras
    return _transcribir_arreglo(wav, modelo, idioma)


def _transcribir_arreglo(audio, modelo: str, idioma: str | None) -> list[dict]:
    global _modelo, _dispositivo
    if len(audio) < 1600:
        return []
    wav = audio
    with _lock:
        _cargar(modelo)
        try:
            palabras = _correr(wav, idioma, vad=True)
        except Exception as e:  # noqa: BLE001  — p. ej. cuDNN ausente al transcribir en GPU
            if _dispositivo == "cpu":
                raise ErrorTranscripcion(f"Whisper falló: {e}") from e
            log.warning("Transcripción en GPU falló (%s); reintentando en CPU", e)
            _dispositivo, _modelo = "cpu", None
            _cargar(modelo)
            palabras = _correr(wav, idioma, vad=True)
        if not palabras:
            palabras = _correr(wav, idioma, vad=False)
    _programar_descarga()
    return palabras


def instalar_whisper(con_ia: bool = False) -> None:
    """Instala faster-whisper (y, para el modo con IA, el conector de Claude) con el mismo Python de la app."""
    import subprocess
    import sys
    if instalacion["estado"] == "instalando":
        return
    paquetes = ["faster-whisper>=1.0"] + (["anthropic>=0.70"] if con_ia else [])

    def correr():
        nombre = "el modo con IA (Whisper + Claude)" if con_ia else "faster-whisper"
        instalacion.update(estado="instalando", mensaje=f"Instalando {nombre} (puede tardar unos minutos)…")
        r = subprocess.run([sys.executable, "-m", "pip", "install", *paquetes], capture_output=True, text=True)
        if r.returncode == 0 and whisper_disponible():
            instalacion.update(estado="listo", mensaje="Modo con IA instalado" if con_ia else "Subtítulos instalados")
        else:
            instalacion.update(estado="error", mensaje=(r.stderr or r.stdout or "pip falló")[-600:])

    threading.Thread(target=correr, daemon=True).start()


# ------------------------------------------------------------------ ASS
def _color(hex_: str | None, alfa: int = 0) -> str:
    h = (hex_ or "#FFFFFF").lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H{alfa:02X}{b}{g}{r}".upper()


def posicion_gancho(n_letras: int, tam: float, W: int, H: int, margen_sup: float, sub_y: float) -> float:
    """Alto (px, borde de arriba) del título gancho. Si en su lugar de siempre taparía los subtítulos
    (p. ej. subtítulos arriba), se pone debajo de ellos o, si no cabe, encima: nunca montados."""
    tam_g = tam * 0.92
    por_linea = max(8, int(W * 0.84 / (tam_g * 0.62)))
    alto_g = -(-n_letras // por_linea) * tam_g * 1.22 + 2 * max(10, tam * 0.22)
    y_g = H * (margen_sup + 0.09)
    base_s = H * sub_y                                # base de los subtítulos (hasta 2 líneas encima)
    alto_s = 2 * tam * 1.25
    if y_g < base_s + H * 0.02 and y_g + alto_g > base_s - alto_s - H * 0.02:
        abajo = base_s + H * 0.03
        arriba = base_s - alto_s - H * 0.03 - alto_g
        y_g = abajo if abajo + alto_g <= H * 0.9 else max(H * 0.03, arriba)
    return y_g


_NO_CLAVE = set("""porque entonces tambien cuando donde estaba estamos estoy tienes tengo tiene hacer hacia sobre
aunque despues antes mientras siempre nunca todos todas nosotros ellos ellas usted ustedes ustedes quiero quieres puedo
puede pueden decir dijo digo bueno vamos verdad gente cosas solamente realmente simplemente because really there their
about would could should which these those""".split())


def _norm_clave(t: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFD", (t or "").lower())
    return "".join(c for c in t if c.isalnum() and unicodedata.category(c) != "Mn")


def clave_del_bloque(bloque: list[dict]) -> int | None:
    """La palabra clave de un bloque (para resaltarla siempre, estilo podcast): números, cifras o la palabra
    larga con más contenido. Como mucho una por bloque, para que destaque."""
    mejor, puntos = None, 0.0
    for j, w in enumerate(bloque):
        n = _norm_clave(w["t"])
        if not n or n in _NO_CLAVE:
            continue
        p = 0.0
        if any(ch.isdigit() for ch in n) or "$" in w["t"] or "%" in w["t"]:
            p = 10
        elif len(n) >= 6:
            p = len(n)
        if p > puntos:
            mejor, puntos = j, p
    return mejor


def _luminancia(hex_: str) -> float:
    h = (hex_ or "#000000").lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _tiempo(s: float) -> str:
    s = max(s, 0)
    h = int(s // 3600)
    m = int(s % 3600 // 60)
    return f"{h}:{m:02d}:{s % 60:05.2f}"


def _esc(t: str) -> str:
    return t.replace("\\", "").replace("{", "(").replace("}", ")")


def agrupar(palabras: list[dict], por_bloque: int) -> list[list[dict]]:
    bloques, actual = [], []
    for i, w in enumerate(palabras):
        if actual and (len(actual) >= por_bloque or w["ini"] - actual[-1]["fin"] > 0.7):
            bloques.append(actual)
            actual = []
        actual.append(w)
        if w["t"][-1:] in ".?!," and len(actual) >= max(1, por_bloque - 1):
            bloques.append(actual)
            actual = []
    if actual:
        bloques.append(actual)
    return bloques


def mapear_a_salida(palabras: list[dict], planos: list[dict]) -> list[dict]:
    """Convierte tiempos absolutos de la fuente a la línea de tiempo del clip (concatenación de planos)."""
    out, base = [], 0.0
    for pl in planos:
        ini, fin = float(pl["inicio"]), float(pl["fin"])
        for w in palabras:
            if w["ini"] >= ini - 0.05 and w["fin"] <= fin + 0.3 and w["ini"] < fin:
                out.append({**w, "ini": base + max(w["ini"] - ini, 0), "fin": base + min(w["fin"], fin) - ini})
        base += fin - ini
    return out


ANIMACIONES = {"rebote": "Rebote", "aparecer": "Aparecer", "maquina": "Máquina de escribir", "karaoke": "Karaoke",
               "zoom": "Zoom pop", "deslizar": "Deslizar", "sacudir": "Sacudir", "brillo": "Brillo neón"}


def generar_ass(palabras: list[dict], estilo: dict, W: int, H: int, destino: Path,
                marca_agua: str = "", margenes: dict | None = None, gancho: str = "",
                gancho_dur: float = 2.8, pos: dict | None = None) -> Path | None:
    if not palabras and not marca_agua and not gancho:
        return None
    m = margenes or {}
    pos_x = 0.5
    if pos:
        # posición elegida por ti: alto (y) y lado (x) en cualquier parte de la pantalla
        estilo = {**estilo, "posicion": min(max(float(pos.get("y", estilo.get("posicion", 0.72))), 0.08), 0.97)}
        pos_x = min(max(float(pos.get("x", 0.5)), 0.1), 0.9)
    elif abs(float(estilo.get("posicion_x", 0.5)) - 0.5) > 0.01:
        pos_x = min(max(float(estilo.get("posicion_x", 0.5)), 0.1), 0.9)     # lado elegido en el estilo
    esc = W / 1080
    tam = int(estilo.get("tam", 70) * esc * (1.0 if W <= H else 0.75))
    caja = bool(estilo.get("fondo"))
    borde_estilo = 3 if caja else 1
    grosor = (max(8, tam * 0.18) if caja else estilo.get("grosor", 4) * esc)
    margen_v = int(H * (1 - float(estilo.get("posicion", 0.72))))
    margen_l = int(W * float(m.get("margen_lat", 0.06)))
    fuente = estilo.get("fuente", "Arial Black")
    outline_col = _color(estilo.get("fondo"), 0x20) if caja else _color(estilo.get("borde", "#000000"))
    # caja del título gancho: el color de resalte si es oscuro (texto blanco); si es claro, caja negra y texto de color
    res = estilo.get("resalte") or "#FF3D6E"
    if res.upper() in ("#FFFFFF", "#FFF"):
        res = "#FF3D6E"
    if _luminancia(res) < 0.6:
        g_caja, g_txt = _color(res, 0x10), _color("#FFFFFF")
    else:
        g_caja, g_txt = _color("#111111", 0x10), _color(res)
    cab = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,{fuente},{tam},{_color(estilo.get('color'))},{_color(estilo.get('resalte'))},{outline_col},&H80000000,-1,0,0,0,100,100,0,0,{borde_estilo},{grosor:.1f},{estilo.get('sombra', 0) * esc:.1f},2,{margen_l},{margen_l},{margen_v},1
Style: Marca,Arial,{int(34 * esc)},&H40FFFFFF,&H40FFFFFF,&H80000000,&H00000000,-1,0,0,0,100,100,0,0,1,{2 * esc:.1f},0,9,{int(W * 0.05)},{int(W * 0.05)},{int(H * float(m.get('margen_sup', 0.06)))},1
Style: Gancho,{fuente},{int(tam * 0.92)},{g_txt},{g_txt},{g_caja},&H80000000,-1,0,0,0,100,100,0,0,3,{max(10, tam * 0.22):.1f},0,8,{int(W * 0.08)},{int(W * 0.08)},{int(H * (float(m.get('margen_sup', 0.06)) + 0.09))},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lineas = []
    eventos: list[list] = []
    mayus = estilo.get("mayus", False)
    anim = estilo.get("animacion", "aparecer")
    col_res = _color(estilo.get("resalte"))
    col_base = _color(estilo.get("color"))
    col_borde = _color(estilo.get("borde", "#000000"))
    gros = float(estilo.get("grosor", 4)) * esc
    x_c, y_base = int(W * pos_x), H - margen_v
    fijo = abs(pos_x - 0.5) > 0.01      # posición horizontal propia: cada evento lleva \pos
    col_clave = _color(estilo.get("clave_color") or "#FFE81A")
    for bloque in agrupar(palabras, int(estilo.get("palabras", 3))):
        textos = [_esc(w["t"].upper() if mayus else w["t"]) for w in bloque]
        if estilo.get("resaltar_claves"):
            k_ = clave_del_bloque(bloque)
            if k_ is not None:
                textos[k_] = "{\\1c" + col_clave + "}" + textos[k_] + "{\\1c" + col_base + "}"
        for i, w in enumerate(bloque):
            ini = w["ini"]
            fin = bloque[i + 1]["ini"] if i + 1 < len(bloque) else w["fin"] + 0.25
            if fin - ini < 0.05:
                continue
            dur_ms = int(max(60, min((w["fin"] - w["ini"]) * 1000, (fin - ini) * 1000)))
            partes = []
            for j, t in enumerate(textos):
                if anim == "maquina" and j > i:
                    break
                if anim == "karaoke":
                    if j < i:
                        partes.append("{\\1c" + col_res + "}" + t)
                    elif j == i:
                        partes.append("{\\1c" + col_base + f"\\t(0,{dur_ms},\\1c" + col_res + ")}" + t)
                    else:
                        partes.append("{\\1c" + col_base + "}" + t)
                    continue
                if j == i and (col_res != col_base or anim in ("zoom", "sacudir", "brillo")):
                    if anim == "rebote":
                        efecto = r"\fscx112\fscy112\t(0,90,\fscx100\fscy100)"
                    elif anim == "zoom":
                        efecto = r"\fscx135\fscy135\t(0,120,\fscx118\fscy118)"
                    elif anim == "sacudir":
                        efecto = r"\frz-5\t(0,70,\frz5)\t(70,140,\frz-2)\t(140,190,\frz0)"
                    elif anim == "brillo":
                        efecto = "\\3c" + col_res + f"\\bord{max(gros * 1.6, 4 * esc):.1f}\\blur{6 * esc:.1f}"
                    else:
                        efecto = ""
                    cierre = "\\1c" + col_base + "\\fscx100\\fscy100\\frz0"
                    if anim == "brillo":
                        cierre += "\\3c" + col_borde + f"\\bord{gros:.1f}\\blur0"
                    partes.append("{\\1c" + col_res + efecto + "}" + t + "{" + cierre + "}")
                else:
                    partes.append(t)
            pre = ""
            if i == 0:
                if anim in ("rebote", "zoom"):
                    pre = r"{\fscx70\fscy70\t(0,110,\fscx100\fscy100)}"
                elif anim in ("aparecer", "karaoke", "brillo"):
                    pre = r"{\fad(90,0)}"
                elif anim == "deslizar":
                    pre = "{\\an2\\move(" + f"{x_c},{y_base + int(60 * esc)},{x_c},{y_base},0,160" + ")\\fad(120,0)}"
            elif anim == "deslizar":
                pre = "{\\an2\\pos(" + f"{x_c},{y_base}" + ")}"
            if fijo and "\\move(" not in pre and "\\pos(" not in pre:
                pre = "{\\an2\\pos(" + f"{x_c},{y_base}" + ")}" + pre
            eventos.append([ini, fin, f"{pre}{' '.join(partes)}"])
    # Nunca dos subtítulos a la vez: si un bloque sigue en pantalla cuando empieza el siguiente, libass los
    # dibuja uno encima del otro (o montados) y no se entiende. Cada evento termina donde empieza el siguiente.
    eventos.sort(key=lambda e: e[0])
    for k, e in enumerate(eventos):
        if k + 1 < len(eventos):
            e[1] = min(e[1], eventos[k + 1][0])
        if e[1] - e[0] >= 0.04:
            lineas.append(f"Dialogue: 0,{_tiempo(e[0])},{_tiempo(e[1])},Sub,,0,0,0,,{e[2]}")
    if gancho:
        g = _esc(gancho.upper() if mayus or len(gancho) < 60 else gancho)
        y_g = posicion_gancho(len(g), tam, W, H, float(m.get("margen_sup", 0.06)), float(estilo.get("posicion", 0.72)))
        lineas.append(f"Dialogue: 2,{_tiempo(0)},{_tiempo(gancho_dur)},Gancho,,0,0,0,,"
                      "{\\an8\\pos(" + f"{W // 2},{int(y_g)}" + ")}"
                      r"{\fad(0,250)\fscx80\fscy80\t(0,160,\fscx100\fscy100)}" + g)
    if marca_agua:
        fin_total = max((w["fin"] for w in palabras), default=gancho_dur) + 3600
        pre_m = ""
        if m.get("marca_agua_texto_pos") == "manual":       # texto de marca de agua donde lo pusiste a mano
            mx = min(max(float(m.get("marca_agua_texto_x", 0.8)), 0.02), 0.98)
            my = min(max(float(m.get("marca_agua_texto_y", 0.06)), 0.02), 0.98)
            pre_m = "{\\an5\\pos(" + f"{int(W * mx)},{int(H * my)}" + ")}"
        lineas.append(f"Dialogue: 1,{_tiempo(0)},{_tiempo(fin_total)},Marca,,0,0,0,,{pre_m}{_esc(marca_agua)}")
    destino.write_text(cab + "\n".join(lineas) + "\n", encoding="utf-8")
    return destino
