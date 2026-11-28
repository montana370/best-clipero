"""Trabajos en segundo plano: procesar videos, grabar lives, generar y re-renderizar clips."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import signal
import subprocess
import threading
import time

import numpy as np
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import camara, censura, media, momentos, subtitulos
from .store import clave_guardada, nuevo_id, store

log = logging.getLogger("clipora.trabajos")

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="proyecto")
_render = ThreadPoolExecutor(max_workers=2, thread_name_prefix="render")
_lives: dict[str, "GrabadorLive"] = {}
_un_render = threading.Semaphore(1)      # modo bajo en RAM: un solo render pesado a la vez


def poca_ram() -> bool:
    return store.ajustes().get("modo_ram", "bajo") == "bajo"


def cargar_clave_guardada() -> None:
    """La clave que pegaste en Ajustes › IA se usa si no hay una en las variables de entorno."""
    k = clave_guardada()
    if k and not os.environ.get("ANTHROPIC_API_KEY"):
        os.environ["ANTHROPIC_API_KEY"] = k


cargar_clave_guardada()


def anthropic_instalado() -> bool:
    import importlib
    importlib.invalidate_caches()
    try:
        import anthropic  # noqa: F401
        return True
    except ImportError:
        return False


def origen_clave() -> str:
    if os.environ.get("ANTHROPIC_API_KEY") and os.environ.get("ANTHROPIC_API_KEY") == clave_guardada():
        return "app"
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return "entorno"
    if (Path.home() / ".config" / "anthropic").exists():
        return "perfil"
    return ""


def ia_disponible() -> bool:
    return bool(origen_clave()) and anthropic_instalado()


def ia_estado() -> dict:
    k = os.environ.get("ANTHROPIC_API_KEY", "")
    return {"whisper": subtitulos.whisper_disponible(), "anthropic": anthropic_instalado(),
            "clave": bool(origen_clave()), "origen": origen_clave(),
            "mascara": (k[:10] + "…" + k[-4:]) if len(k) > 18 else ("•••" if k else ""),
            "listo": ia_disponible() and subtitulos.whisper_disponible(), "instalacion": dict(subtitulos.instalacion)}


def faltan_para_ia() -> list[str]:
    f = []
    if not subtitulos.whisper_disponible():
        f.append("Whisper (transcripción)")
    if not anthropic_instalado():
        f.append("el conector de Claude")
    if not origen_clave():
        f.append("tu clave de Anthropic")
    return f


def _colocar(tmp: Path, destino: Path) -> Path:
    """Mueve el render terminado a su sitio. En Windows falla si el clip anterior está abierto (p. ej. en el
    reproductor): se reintenta y, si sigue bloqueado, se guarda con otro nombre en vez de dar error."""
    for intento in range(10):
        try:
            tmp.replace(destino)
            return destino
        except PermissionError:
            time.sleep(0.3 * (intento + 1))
    alterno = destino.with_name(f"{destino.stem}-{int(time.time())}{destino.suffix}")
    tmp.replace(alterno)
    return alterno


def _hms(t: float) -> str:
    t = int(t)
    return f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}" if t >= 3600 else f"{t // 60:02d}:{t % 60:02d}"


def _seguro(nombre: str) -> str:
    n = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", nombre or "").strip().rstrip(".")
    return (n or "clip")[:80]


# ------------------------------------------------------------------ transcripción del proyecto
def _ruta_transcripcion(pid: str) -> Path:
    return store.dir_proyecto(pid) / "transcripcion.json"


def palabras_proyecto(pid: str) -> list[dict]:
    try:
        return json.loads(_ruta_transcripcion(pid).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def transcribir_rango(pid: str, fuente: str, ini: float, fin: float) -> tuple[list[dict], str]:
    """(palabras con tiempos absolutos, motivo si no hay subtítulos)."""
    if not subtitulos.whisper_disponible():
        return [], "Falta el motor de subtítulos"
    aj = store.ajustes()
    wav = store.dir_proyecto(pid) / f"tmp-{nuevo_id()}.wav"
    try:
        media.extraer_wav(fuente, wav, ini, fin - ini)
        idioma = ((store.proyecto(pid) or {}).get("opciones") or {}).get("idioma") or aj["idioma"]
        ws = subtitulos.transcribir(wav, aj["whisper_modelo"], None if idioma == "auto" else idioma)
        pal = [{**w, "ini": round(w["ini"] + ini, 3), "fin": round(w["fin"] + ini, 3)} for w in ws]
        return pal, ("" if pal else "No se detectó voz")
    except media.ErrorMedia as e:
        log.warning("Audio no disponible: %s", e)
        return [], "El video no tiene audio"
    except Exception as e:  # noqa: BLE001
        log.warning("Transcripción falló: %s", e)
        return [], str(e)[:200]
    finally:
        wav.unlink(missing_ok=True)


def _transcribir_rango(pid: str, fuente: str, ini: float, fin: float) -> list[dict]:
    return transcribir_rango(pid, fuente, ini, fin)[0]


def subtitular_clip(pid: str, cid: str, renderizar: bool = True) -> dict | None:
    """Transcribe un clip (sus planos) y, si hay voz, lo vuelve a renderizar con subtítulos."""
    p, c = store.proyecto(pid), store.clip(pid, cid)
    if not p or not c or not p.get("fuente"):
        return None
    pls = c["edicion"]["planos"]
    pal, motivo = transcribir_rango(pid, p["fuente"], min(x["inicio"] for x in pls), max(x["fin"] for x in pls))
    ed = c["edicion"]
    if pal:
        ed["subtitulos"] = True
    c = store.actualizar_clip(pid, cid, palabras=pal, subs=motivo or "ok", edicion=ed)
    if pal and renderizar:
        encolar_render(pid, cid)
    return c


def subtitular_proyecto(pid: str, solo_faltantes: bool = True) -> int:
    p = store.proyecto(pid)
    if not p:
        return 0
    ids = [c["id"] for c in p["clips"] if not (solo_faltantes and c.get("palabras"))]
    for cid in ids:
        _pool.submit(subtitular_clip, pid, cid)
    return len(ids)


# ------------------------------------------------------------------ clips
def nuevo_clip(pid: str, mom: dict, opciones: dict, fuente: str, info: dict, palabras: list[dict] | None,
               renderizar: bool = True) -> dict:
    """Crea el clip (división automática por rostros), lo agrega al proyecto y lo manda a render."""
    p = store.proyecto(pid)
    if not Path(fuente).exists() and p.get("fuente"):
        fuente = p["fuente"]          # el live ya se cerró: usar la grabación final
    aj = store.ajustes()
    W, H = media.tam_salida(opciones.get("formato", "9:16"), aj["render_resolucion"])
    rostros = []
    cid = nuevo_id("c-")
    dir_ = store.dir_proyecto(pid)
    if opciones.get("detectar_rostros", True):
        try:
            rostros = media.detectar_rostros(fuente, mom["inicio"], mom["fin"] - mom["inicio"],
                                             guardar_en=dir_ / "rostros" / cid)
        except Exception as e:  # noqa: BLE001
            log.warning("Rostros: %s", e)
    division = opciones.get("division", "auto")
    partes = media.construir_partes(division, info["ancho"], info["alto"], W, H, rostros)
    div_real = division if division != "auto" else _division_de(partes)
    quiere_subs = bool(opciones.get("subtitulos", True))
    motivo = ""
    ws = [w for w in (palabras or []) if mom["inicio"] - 0.05 <= w["ini"] < mom["fin"]]
    if quiere_subs and not ws:
        # sin transcripción global, o la global no cubrió este tramo: transcribir solo el clip
        ws, motivo = transcribir_rango(pid, fuente, mom["inicio"], mom["fin"])
    desglose = mom.get("desglose")
    if not desglose:
        try:
            dbc = media.energia_audio(fuente, paso=0.25, inicio=mom["inicio"], duracion=mom["fin"] - mom["inicio"])
            rel = [{**w, "ini": w["ini"] - mom["inicio"], "fin": w["fin"] - mom["inicio"]} for w in ws]
            desglose = momentos.desglose_local(dbc, 0.25, rel, mom["fin"] - mom["inicio"])
            mom = {**mom, "puntaje": round(0.5 * float(mom.get("puntaje", 50)) + 0.5 * desglose["total"])}
            desglose["total"] = int(mom["puntaje"])
        except Exception as e:  # noqa: BLE001
            log.warning("Desglose de viralidad: %s", e)
            desglose = None
    titulo = mom.get("titulo") or momentos.titulo_de_texto(ws, mom["inicio"], mom["fin"]) \
        or f"Momento del {_hms(mom['inicio'])}"
    clip = {
        "id": cid, "titulo": titulo, "inicio": mom["inicio"], "fin": mom["fin"],
        "duracion": round(mom["fin"] - mom["inicio"], 2), "puntaje": round(mom.get("puntaje", 50)),
        "motivo": mom.get("motivo", ""), "estado": "en cola", "progreso": 0, "creado": time.time(),
        "editado": None, "rostros": rostros, "palabras": ws,
        "subs": ("ok" if ws else (motivo or "No se detectó voz")) if quiere_subs else "apagado",
        "gancho": mom.get("gancho", ""), "desglose": desglose,
        "edicion": {"formato": opciones.get("formato", "9:16"), "estilo": opciones.get("estilo", "pop-verde"),
                    "subtitulos": bool(opciones.get("subtitulos", True)), "fondo": "desenfocado",
                    "planos": [{"inicio": mom["inicio"], "fin": mom["fin"], "division": div_real, "partes": partes}],
                    **edicion_por_defecto(opciones, cid)},
    }
    if opciones.get("detectar_rostros", True) and division in ("auto", "camara", "director", "1") and camara.disponible():
        # cámara inteligente: sigue a quien habla y divide la pantalla cuando conversan dos o más
        try:
            pls = camara.planificar(fuente, info, clip["edicion"]["planos"], W, H,
                                    "camara" if division in ("camara", "1") else "director")
            if pls:
                clip["edicion"]["planos"] = pls
                clip["camara"] = camara.resumen(pls)
        except Exception as e:  # noqa: BLE001
            log.warning("Cámara inteligente: %s", e)
    if opciones.get("quitar_silencios"):
        clip["edicion"]["planos"] = quitar_silencios(fuente, clip["edicion"]["planos"], ws)
    if opciones.get("emojis") and ws:
        from . import broll as _broll
        clip["edicion"]["emojis"] = _broll.emojis_auto(ws, clip["edicion"]["planos"])
    if opciones.get("marca"):
        aplicar_marca(clip["edicion"], opciones["marca"])
    if opciones.get("broll"):
        clip["broll_pendiente"] = True
    if clip.pop("broll_pendiente", False):
        try:
            clip["edicion"]["broll"] = broll_auto(pid, cid, clip["edicion"], ws, titulo)
        except Exception as e:  # noqa: BLE001
            clip["aviso_broll"] = str(e)[:200]
            log.warning("B-roll automático: %s", e)
    store.agregar_clip(pid, clip)
    if renderizar:
        encolar_render(pid, cid)
    return clip


def edicion_por_defecto(op: dict, semilla: str) -> dict:
    """Censura, «Clip único» y extras que salen de Personalizar."""
    c = op.get("censura", "no")
    return {
        "censura": {"activo": c != "no", "texto": "asteriscos", "nivel": op.get("censura_nivel", "normal"),
                    "audio": {"pitido": "pitido", "silencio": "silencio"}.get(c, "nada")},
        "unico": {"nivel": op.get("unico", "apagado"), "semilla": semilla, "manual": {}},
        "extras": {"gancho": bool(op.get("gancho")), "barra": bool(op.get("barra")), "enfasis": bool(op.get("enfasis"))},
        "sub_pos": ({"x": float(op.get("subs_x", 0.5)), "y": float(op.get("subs_y", 0.75))}
                    if op.get("subs_pos") == "manual" else POS_SUBS.get(op.get("subs_pos", "estilo"))),
        "velocidad": float(op.get("velocidad", 1.0) or 1.0),
        "filtro": op.get("filtro", "normal"),
    }


# posición de los subtítulos (alto de la línea base, 0 = arriba, 1 = abajo); None = la del estilo
POS_SUBS = {"estilo": None, "arriba": {"x": 0.5, "y": 0.24}, "medio": {"x": 0.5, "y": 0.55},
            "abajo": {"x": 0.5, "y": 0.84}}


# ------------------------------------------------------------------ edición inteligente
def quitar_silencios(fuente: str, planos: list[dict], palabras: list[dict] | None,
                     pausa_min: float = 0.55, margen: float = 0.12) -> list[dict]:
    """Corta las pausas largas dentro de cada plano (jump cuts). Usa los tiempos de las palabras si los hay;
    si no, la energía del audio. Cada tramo nuevo conserva el encuadre del plano de donde sale."""
    habla: list[list[float]] = []
    ws = sorted(palabras or [], key=lambda w: w["ini"])
    if len(ws) >= 3:
        for w in ws:
            a, b = w["ini"] - margen, w["fin"] + margen
            if habla and a - habla[-1][1] < pausa_min:
                habla[-1][1] = max(habla[-1][1], b)
            else:
                habla.append([a, b])
    else:
        paso = 0.1
        for pl in planos:
            ini, fin = float(pl["inicio"]), float(pl["fin"])
            db = media.energia_audio(fuente, paso=paso, inicio=ini, duracion=fin - ini)
            if len(db) < 5:
                habla.append([ini, fin])
                continue
            # silencio = 22 dB por debajo del nivel normal de la voz (una música de fondo constante no se corta)
            umbral = max(float(np.percentile(db, 90)) - 22.0, -55.0)
            activo = db > umbral
            k = 0
            while k < len(activo):
                if activo[k]:
                    j = k
                    while j < len(activo) and activo[j]:
                        j += 1
                    a, b = ini + k * paso - margen, ini + j * paso + margen
                    if habla and a - habla[-1][1] < pausa_min:
                        habla[-1][1] = b
                    else:
                        habla.append([a, b])
                    k = j
                else:
                    k += 1
    nuevos = []
    for pl in planos:
        ini, fin = float(pl["inicio"]), float(pl["fin"])
        for a, b in habla:
            x, y = max(a, ini), min(b, fin)
            if y - x >= 0.3:
                nuevos.append({**json.loads(json.dumps(pl)), "inicio": round(x, 3), "fin": round(y, 3)})
    total_antes = sum(float(p["fin"]) - float(p["inicio"]) for p in planos)
    total_despues = sum(p["fin"] - p["inicio"] for p in nuevos)
    if not nuevos or total_antes - total_despues < 0.4 or total_despues < total_antes * 0.35 or len(nuevos) > 80:
        return planos      # no vale la pena (o el corte sería demasiado agresivo)
    return nuevos


def momentos_enfasis(fuente: str, planos: list[dict], max_golpes: int = 6) -> list[tuple[float, float]]:
    """Golpes de zoom (1.2 s) en los picos de volumen del clip, en la línea de tiempo del clip."""
    paso, base, puntos = 0.25, 0.0, []
    for pl in planos:
        ini, fin = float(pl["inicio"]), float(pl["fin"])
        db = media.energia_audio(fuente, paso=paso, inicio=ini, duracion=fin - ini)
        puntos += [(base + k * paso, float(v)) for k, v in enumerate(db)]
        base += fin - ini
    if len(puntos) < 8:
        return []
    vals = np.array([v for _, v in puntos])
    umbral = float(np.percentile(vals, 88))
    if umbral - float(np.median(vals)) < 4:      # audio muy plano: sin picos claros
        return []
    golpes: list[tuple[float, float]] = []
    for t, v in sorted(puntos, key=lambda x: -x[1]):
        if v < umbral or len(golpes) >= max_golpes:
            break
        if t < 1.0 or t > base - 1.0 or any(abs(t - g[0]) < 4.0 for g in golpes):
            continue
        golpes.append((round(t - 0.1, 2), round(t + 1.1, 2)))
    return sorted(golpes)


def marca_agua_img(aj: dict) -> dict | None:
    from .store import DATA
    if not aj.get("marca_agua_img"):
        return None
    f = DATA / "marca" / Path(aj["marca_agua_img"]).name
    if not f.exists():
        return None
    # «siempre transparente»: la opacidad nunca pasa de 80 %
    return {"path": str(f), "pos": aj.get("marca_agua_pos", "inf-der"), "tam": float(aj.get("marca_agua_tam", 0.2)),
            "x": float(aj.get("marca_agua_x", 0.8)), "y": float(aj.get("marca_agua_y", 0.86)),
            "opacidad": min(0.8, max(0.08, float(aj.get("marca_agua_opacidad", 0.35))))}


def reencuadrar(p: dict, c: dict, planos: list[dict], formato: str) -> list[dict]:
    """Encuadres para un formato nuevo. Si el clip usa la cámara inteligente, se recalcula para ese formato
    (sigue a quien habla); si no, cada parte conserva el mismo centro que tenía (no salta a un lado)."""
    import copy
    W, H = media.tam_salida(formato, store.ajustes()["render_resolucion"])
    info = p["info"]
    modos = [pl.get("camara") for pl in planos if pl.get("camara")]
    if modos and p.get("fuente") and camara.disponible():
        try:
            pls = camara.planificar(p["fuente"], info, planos, W, H, modos[0])
            if pls:
                return pls
        except Exception as e:  # noqa: BLE001
            log.warning("Reencuadre con cámara: %s", e)
    lim = lambda v, a, b: min(max(v, a), b)  # noqa: E731
    out = []
    for pl in planos:
        div = pl.get("division") if pl.get("division") in media.DIVISIONES else "1"
        nuevas = media.construir_partes(div, info["ancho"], info["alto"], W, H, c.get("rostros", []))
        viejas = pl.get("partes") or []
        for k, pa in enumerate(nuevas):
            if k >= len(viejas):
                continue
            v, n = viejas[k]["crop"], pa["crop"]
            cx, cy = v["x"] + v["w"] / 2, v["y"] + v["h"] / 2
            pa["crop"] = {**n, "x": round(lim(cx - n["w"] / 2, 0, 1 - n["w"]), 4), "y": round(lim(cy - n["h"] / 2, 0, 1 - n["h"]), 4)}
            if viejas[k].get("ruta"):
                dx, dy = (v["w"] - n["w"]) / 2, (v["h"] - n["h"]) / 2
                pa["ruta"] = [[r[0], round(lim(r[1] + dx, 0, 1 - n["w"]), 4), round(lim(r[2] + dy, 0, 1 - n["h"]), 4)]
                              for r in viejas[k]["ruta"]]
                if "sigue" in viejas[k]:
                    pa["sigue"] = viejas[k]["sigue"]
        out.append({**copy.deepcopy(pl), "partes": nuevas})
    return out


def tiempo_en_clip(planos: list[dict], t: float) -> float | None:
    """Segundo de la fuente -> segundo del clip (None si ese momento se cortó)."""
    base = 0.0
    for pl in planos:
        a, b = float(pl["inicio"]), float(pl["fin"])
        if a <= t < b:
            return base + t - a
        base += b - a
    return None


def extras_marca_broll(ed: dict, W: int, H: int, estilo: dict) -> dict:
    """B-roll, emojis, logo y mejora de audio del clip -> parámetros del render."""
    from .store import DATA
    out: dict = {}
    total = sum(float(p["fin"]) - float(p["inicio"]) for p in ed["planos"])
    br = []
    for b in ed.get("broll") or []:
        a = max(0.0, float(b.get("t", 0)))
        z = min(total, a + float(b.get("dur", 2.5)))
        if z - a > 0.3 and b.get("archivo"):
            br.append({"path": str(DATA / "broll" / Path(b["archivo"]).name), "a": a, "b": z, "modo": b.get("modo", "completo")})
    out["broll"] = br
    ems = []
    if ed.get("emojis_on", True):
        sp = ed.get("sub_pos") or {"x": 0.5, "y": float(estilo.get("posicion", 0.72))}
        tam = float(estilo.get("tam", 70)) * W / 1080
        lado = W * 0.14
        y = H * float(sp["y"]) - tam * 1.6 - lado / 2
        if y < H * 0.12:
            y = H * float(sp["y"]) + lado * 0.7
        from . import broll as _broll
        for e in ed.get("emojis") or []:
            tc = tiempo_en_clip(ed["planos"], float(e["t"]))
            if tc is None:
                continue
            f = _broll.archivo_emoji(e["codigo"])
            if f:
                ems.append({"path": str(f), "a": tc, "b": min(total, tc + 1.3), "x": W * float(sp["x"]), "y": y, "s": lado})
    out["emojis"] = ems
    lg = ed.get("logo")
    if lg and lg.get("archivo"):
        out["logo"] = {**lg, "path": str(DATA / "marca" / Path(lg["archivo"]).name)}
    if ed.get("audio"):
        out["audio_mejora"] = ed["audio"]
    return out


def _division_de(partes: list[dict]) -> str:
    return {1: "1", 2: "2", 3: "3"}.get(len(partes), "1")


def encolar_render(pid: str, cid: str, exportar: bool = True) -> None:
    store.actualizar_clip(pid, cid, estado="en cola", progreso=0)
    _render.submit(_renderizar_clip, pid, cid, exportar)


def _fuente_proyecto(p: dict) -> str:
    return p.get("fuente") or ""


def _renderizar_clip(pid: str, cid: str, exportar: bool = True) -> None:
    if poca_ram():
        with _un_render:
            return _renderizar_clip_(pid, cid, exportar)
    return _renderizar_clip_(pid, cid, exportar)


def _renderizar_clip_(pid: str, cid: str, exportar: bool = True) -> None:
    try:
        p = store.proyecto(pid)
        c = store.clip(pid, cid)
        if not p or not c:
            return
        aj = store.ajustes()
        ed = c["edicion"]
        W, H = media.tam_salida(ed.get("formato", "9:16"), aj["render_resolucion"])
        fuente = _fuente_proyecto(p)
        info = p["info"]
        dir_ = store.dir_proyecto(pid) / "clips"
        store.actualizar_clip(pid, cid, estado="renderizando", progreso=0)
        un = media.params_unico(ed.get("unico"))
        vel = float(un.get("velocidad", 1.0)) if un.get("activo") else 1.0
        vel = min(max(vel * float(ed.get("velocidad", 1.0) or 1.0), 0.25), 4.0)
        ext = ed.get("extras") or {}
        pal_clip = subtitulos.mapear_a_salida(c.get("palabras", []), ed["planos"])
        pal_sub, tramos_cens = censura.aplicar(pal_clip, ed.get("censura"), aj)
        cfg_cens = ed.get("censura") or {}
        gancho = ""
        if ext.get("gancho"):
            gancho = (ext.get("gancho_texto") or c.get("gancho") or c.get("titulo") or "").strip()[:90]
        ass = None
        if ed.get("subtitulos", True) or aj.get("marca_agua") or gancho:
            # los subtítulos se queman DESPUÉS del cambio de velocidad: sus tiempos se escalan
            pal = [{**w, "ini": w["ini"] / vel, "fin": w["fin"] / vel} for w in pal_sub] if ed.get("subtitulos", True) else []
            ass = subtitulos.generar_ass(pal, store.estilo(ed.get("estilo", "pop-verde")), W, H,
                                         dir_ / f"{cid}.ass", aj.get("marca_agua", ""), aj, gancho=gancho,
                                         pos=ed.get("sub_pos"))
        extras = {
            "unico": un,
            "censura": tramos_cens if cfg_cens.get("audio", "pitido") != "nada" else [],
            "censura_audio": cfg_cens.get("audio", "pitido"),
            "enfasis": momentos_enfasis(fuente, ed["planos"]) if ext.get("enfasis") else [],
            "barra": {"color": ext.get("barra_color") or aj.get("barra_color", "#FFD52E"),
                      "pos": ext.get("barra_pos", "abajo")} if ext.get("barra") else None,
            "normalizar": bool(aj.get("audio_normalizar", True)),
            "bajo_ram": aj.get("modo_ram", "bajo") == "bajo",
            "velocidad": float(ed.get("velocidad", 1.0) or 1.0),
            "volumen": float(ed.get("volumen", 1.0) if ed.get("volumen") is not None else 1.0),
            "filtro": ed.get("filtro", "normal"),
            "marca_img": marca_agua_img(aj),
            **extras_marca_broll(ed, W, H, store.estilo(ed.get("estilo", "pop-verde"))),
            "codec": aj.get("render_codec", "h264"),
            "metadatos": f"clipora-{cid}-{(ed.get('unico') or {}).get('semilla', '')}" if aj.get("metadatos_unicos", True) else "",
        }
        if ed.get("camara", True):
            try:
                from . import camvivo
                if camvivo.hay_camara(pid):
                    store.actualizar_clip(pid, cid, mensaje="Poniendo tu cámara…")
                    extras["camara"] = camvivo.pista_para_clip(pid, cid, ed["planos"], W, H)
                    store.actualizar_clip(pid, cid, mensaje="")
            except Exception:  # noqa: BLE001
                log.exception("Cámara en vivo")
        tmp = dir_ / f"{cid}.tmp.mp4"
        ultimo = [0.0]

        def prog(x):
            if x - ultimo[0] > 0.04:
                ultimo[0] = x
                store.actualizar_clip(pid, cid, progreso=round(x * 100))

        media.render(fuente, info, ed["planos"], W, H, tmp, ass, fps=int(aj["render_fps"]),
                     crf=int(aj["render_calidad"]), preset=aj["render_preset"], fondo=ed.get("fondo", "desenfocado"),
                     progreso=prog, extras=extras)
        final = _colocar(tmp, dir_ / f"{cid}.mp4")
        media.miniatura(final, min(1.5, c["duracion"] / 3), dir_ / f"{cid}.jpg", alto=640)
        dur = sum(pl["fin"] - pl["inicio"] for pl in ed["planos"]) / vel
        cambios = {"estado": "listo", "progreso": 100, "archivo": f"clips/{final.name}", "miniatura": f"clips/{cid}.jpg",
                   "duracion": round(dur, 2), "resolucion": f"{W}x{H}", "renderizado": time.time(),
                   "censuradas": len(tramos_cens) if cfg_cens.get("activo") else 0,
                   "unico_aplicado": {k: un[k] for k in ("nivel", "velocidad", "tono", "espejo", "zoom", "rotacion")
                                      if k in un} if un.get("activo") else None, "error": ""}
        if exportar:
            try:
                cambios["exportado"] = exportar_clip(p, c, final)
            except OSError as e:
                log.warning("No se pudo copiar a la carpeta de salida: %s", e)
        store.actualizar_clip(pid, cid, **cambios)
        from . import automatizacion
        automatizacion.emitir("clip_listo", f"✂️ Clip listo: «{c['titulo']}» ({round(dur)} s, puntaje {round(c.get('puntaje', 0))})",
                              proyecto=pid, clip=cid, titulo=c["titulo"], puntaje=c.get("puntaje"),
                              archivo=cambios.get("exportado", ""), duracion=round(dur, 2))
    except Exception as e:  # noqa: BLE001
        log.exception("Render falló")
        store.actualizar_clip(pid, cid, estado="error", error=str(e)[-500:])


def exportar_clip(p: dict, c: dict, archivo: Path) -> str:
    carpeta = Path(store.ajustes()["carpeta_salida"]).expanduser() / _seguro(p.get("nombre", p["id"]))
    carpeta.mkdir(parents=True, exist_ok=True)
    destino = carpeta / f"{_seguro(c['titulo'])[:60]} - {c['id'][-5:]}.mp4"
    shutil.copy2(archivo, destino)
    return str(destino)


# ------------------------------------------------------------------ proyecto de video grabado
def procesar_video(pid: str) -> None:
    _pool.submit(_procesar_video, pid)


def _procesar_video(pid: str) -> None:
    upd = lambda **k: store.actualizar_proyecto(pid, **k)  # noqa: E731
    try:
        p = store.proyecto(pid)
        op = p["opciones"]
        aj = store.ajustes()
        dir_ = store.dir_proyecto(pid)
        if p.get("fuente") and Path(p["fuente"]).exists():
            fuente = Path(p["fuente"])          # reprocesar: la fuente ya está descargada
        elif p.get("url"):
            upd(estado="descargando", mensaje="Descargando el video…", progreso=1, etapa="descarga")
            try:
                inf = media.info_url(p["url"], aj.get("cookies_navegador", ""))
                if inf.get("titulo") and p.get("nombre_auto"):
                    upd(nombre=inf["titulo"], canal=inf.get("canal", ""), plataforma=inf.get("plataforma", ""))
            except media.ErrorMedia as e:
                log.info("info_url: %s", e)
            fuente = media.descargar(p["url"], dir_, aj["descarga_calidad"], aj.get("cookies_navegador", ""),
                                     progreso=lambda x: upd(progreso=round(x * 0.35, 1),
                                                            mensaje=f"Descargando… {x:.0f}%"))
        else:
            raise media.ErrorMedia("No se encontró el video de este proyecto")
        upd(estado="analizando", mensaje="Analizando el video…", progreso=36, aviso="", aviso_ia=False, etapa="transcripcion")
        info = media.probe(fuente)
        if info["duracion"] <= 0 or not info["ancho"]:
            raise media.ErrorMedia("El archivo no tiene video válido")
        if not p.get("uso_registrado"):
            store.registrar_uso(p.get("espacio", "personal"), info["duracion"] / 60, pid, "video")
            upd(uso_registrado=True)
        vista = media.preparar_vista_previa(fuente, info)
        media.miniatura(fuente, min(info["duracion"] * 0.1, 30), dir_ / "portada.jpg")
        upd(fuente=str(fuente), vista=str(vista), info=info, portada="portada.jpg", progreso=45)

        dmin, dmax = momentos.rango(op.get("duracion", "15-60"))
        cantidad = int(op.get("cantidad", 0))
        modo = op.get("modo", "sin-ia")
        palabras: list[dict] = []
        usar_ia = modo in ("con-ia", "con-agente")
        if usar_ia or (op.get("subtitulos", True) and info["duracion"] <= 3 * 3600):
            palabras = palabras_proyecto(pid)
            if palabras:
                upd(mensaje="Usando la transcripción guardada…", progreso=55)
            elif subtitulos.whisper_disponible():
                upd(mensaje="Transcribiendo el audio (puede tardar)…", progreso=48)
                palabras, motivo_subs = transcribir_rango(pid, str(fuente), 0, info["duracion"])
                if motivo_subs and motivo_subs != "No se detectó voz":
                    upd(aviso=f"Subtítulos: {motivo_subs}")
                _ruta_transcripcion(pid).write_text(json.dumps(palabras, ensure_ascii=False), encoding="utf-8")
        upd(mensaje="Analizando el audio…", progreso=60)
        paso = 0.5
        db = media.energia_audio(fuente, paso=paso)
        upd(mensaje="Analizando la viralidad de cada momento…", progreso=62, etapa="viralidad")
        prompt = (op.get("prompt") or "").strip()
        moms = []
        aviso = ""
        if usar_ia and palabras and ia_disponible():
            try:
                moms = momentos.momentos_con_ia(
                    palabras, info["duracion"], dmin, dmax, cantidad, aj["ia_modelo"],
                    aj["agente_instrucciones"] if modo == "con-agente" else "", prompt, p.get("nombre", ""),
                    energia=db, paso=paso,
                    progreso=lambda x: upd(mensaje=f"La IA está viendo el video… {x * 100:.0f}%",
                                           progreso=62 + round(x * 8)))
            except Exception as e:  # noqa: BLE001
                aviso = f"La IA no respondió ({_error_ia(e)}). Se usó el modo sin IA."
                upd(aviso_ia=True)
                log.warning(aviso)
        elif usar_ia:
            faltan = faltan_para_ia()
            if faltan:
                aviso = ("Para el modo con IA falta " + ", ".join(faltan[:-1]) + (" y " if len(faltan) > 1 else "")
                         + faltan[-1] + ". Actívalo en un clic en Ajustes › IA y luego toca «Volver a generar con IA». "
                         "Por ahora se usó el modo sin IA.")
            else:
                aviso = "No se detectó voz en el video, así que la IA no tuvo qué leer. Se usó el modo sin IA."
            upd(aviso_ia=True)
        if not moms:
            n = cantidad if cantidad > 0 else momentos.cantidad_auto(info["duracion"], dmax)
            moms = momentos.momentos_sin_ia(db, paso, dmin, dmax, n, palabras or None, prompt)
            if palabras:
                for m in moms:
                    m["inicio"], m["fin"] = momentos.ajustar_a_frases(m["inicio"], m["fin"], palabras, dmin, dmax,
                                                                      info["duracion"])
        if not moms:
            moms = [{"inicio": 0.0, "fin": min(info["duracion"], dmax), "puntaje": 50}]
        upd(mensaje=f"Reencuadrando {len(moms)} clips (rostros y cámara)…", progreso=70, aviso=aviso, etapa="reencuadre")
        for i, m in enumerate(moms):
            nuevo_clip(pid, m, op, str(fuente), info, palabras if palabras else None)
            upd(progreso=70 + round(25 * (i + 1) / len(moms)))
        upd(estado="listo", mensaje=f"{len(moms)} clips generados", progreso=100, terminado=time.time(), etapa="subtitulos")
        from . import automatizacion
        automatizacion.emitir("proyecto_listo", f"🎬 «{store.proyecto(pid).get('nombre', '')}»: {len(moms)} clips generados",
                              proyecto=pid, clips=len(moms))
    except Exception as e:  # noqa: BLE001
        log.exception("Proyecto %s falló", pid)
        upd(estado="error", mensaje=str(e)[-600:])


def _error_ia(e: Exception) -> str:
    t = f"{type(e).__name__}: {e}"
    if "authentication" in t.lower() or "401" in t or "invalid x-api-key" in t.lower():
        return "la clave de Anthropic no es válida"
    if "credit" in t.lower() or "billing" in t.lower():
        return "la cuenta de Anthropic no tiene saldo"
    if "rate" in t.lower() and "limit" in t.lower():
        return "límite de uso de la API, intenta en unos minutos"
    if "connection" in t.lower():
        return "sin conexión a internet"
    return t[:120]


def buscar_y_recortar(pid: str, consulta: str, cantidad: int = 3, duracion: str = "15-60") -> None:
    """ClipAnything: clips SOLO de las partes del video que tratan de lo que pides («cuando habla de dinero»)."""
    _pool.submit(_buscar_y_recortar, pid, consulta.strip()[:300], max(1, min(int(cantidad), 20)), duracion)


def _buscar_y_recortar(pid: str, consulta: str, cantidad: int, duracion: str) -> None:
    upd = lambda **k: store.actualizar_proyecto(pid, busqueda={"consulta": consulta, **k})  # noqa: E731
    try:
        p = store.proyecto(pid)
        if not p or not p.get("fuente") or not Path(p["fuente"]).exists():
            raise RuntimeError("El video original ya no está disponible")
        upd(estado="buscando", mensaje=f"Buscando «{consulta}» en el video…")
        info = p["info"]
        palabras = palabras_proyecto(pid)
        if not palabras:
            if not subtitulos.whisper_disponible():
                raise RuntimeError("Para buscar dentro del video hace falta la transcripción: instala Whisper en "
                                   "Ajustes › IA (Instalar todo)")
            upd(estado="buscando", mensaje="Transcribiendo el video para poder buscar…")
            palabras, _ = transcribir_rango(pid, p["fuente"], 0, info["duracion"])
            _ruta_transcripcion(pid).write_text(json.dumps(palabras, ensure_ascii=False), encoding="utf-8")
        if not palabras:
            raise RuntimeError("No se detectó voz en el video")
        dmin, dmax = momentos.rango(duracion)
        moms = []
        if ia_disponible():
            try:
                db = media.energia_audio(p["fuente"], paso=0.5)
                moms = momentos.momentos_con_ia(
                    palabras, info["duracion"], dmin, dmax, cantidad, store.ajustes()["ia_modelo"],
                    "Devuelve SOLO momentos donde se hable de verdad de lo que busca el creador. Si nada coincide, "
                    "devuelve una lista vacía: no rellenes con otros temas.", consulta, p.get("nombre", ""),
                    energia=db, paso=0.5)
            except Exception as e:  # noqa: BLE001
                log.warning("ClipAnything con IA falló, busco en la transcripción: %s", e)
        if not moms:
            moms = momentos.buscar_en_transcripcion(palabras, consulta, dmin, dmax, cantidad, info["duracion"])
        # no repetir clips que ya existen
        hechos = [(c["inicio"], c["fin"]) for c in p.get("clips", [])]
        encontrados = len(moms)
        moms = [m for m in moms if not any(min(m["fin"], b) - max(m["inicio"], a) > 0.6 * (m["fin"] - m["inicio"])
                                           for a, b in hechos)]
        if not moms:
            upd(estado="vacio", mensaje=(f"Las partes que hablan de «{consulta}» ya están en tus clips" if encontrados
                                         else f"No encontré partes del video que hablen de «{consulta}»"))
            return
        for m in moms:
            m["motivo"] = (m.get("motivo") or "") + f" · ClipAnything: «{consulta}»"
            nuevo_clip(pid, m, p["opciones"], p["fuente"], info, palabras)
        upd(estado="listo", mensaje=f"{len(moms)} clip(s) sobre «{consulta}»", n=len(moms))
    except Exception as e:  # noqa: BLE001
        log.exception("ClipAnything falló")
        upd(estado="error", mensaje=str(e)[:300])


def reprocesar(pid: str, modo: str | None = None, conservar_editados: bool = True) -> dict:
    """Vuelve a buscar los momentos (p. ej. con IA tras activarla) sin volver a descargar el video."""
    p = store.proyecto(pid)
    if not p:
        raise ValueError("Proyecto no encontrado")
    if not p.get("fuente") or not Path(p["fuente"]).exists():
        if not p.get("url"):
            raise ValueError("El video original ya no está (se liberó el espacio)")
    op = dict(p.get("opciones") or {})
    if modo:
        op["modo"] = modo
    quedan = [c for c in p.get("clips", []) if conservar_editados and c.get("editado")]
    for c in p.get("clips", []):
        if c not in quedan:
            store.borrar_clip(pid, c["id"])
    store.actualizar_proyecto(pid, opciones=op, tipo="video", estado="pendiente", progreso=0,
                              mensaje="Volviendo a buscar los mejores momentos…", aviso="", aviso_ia=False)
    procesar_video(pid)
    return store.proyecto(pid)


def crear_variantes(pid: str, cid: str, n: int = 3, nivel: str = "") -> list[dict]:
    """N versiones del mismo clip, cada una con su propia transformación única (para varias cuentas)."""
    import copy
    import uuid
    base = store.clip(pid, cid)
    if not base:
        raise ValueError("Clip no encontrado")
    nivel_base = (base["edicion"].get("unico") or {}).get("nivel", "apagado")
    nivel = nivel or (nivel_base if nivel_base != "apagado" else "medio")
    out = []
    for k in range(max(1, min(int(n), 10))):
        c = copy.deepcopy(base)
        c["id"] = nuevo_id("c-")
        c["titulo"] = f"{base['titulo']} · variante {k + 1}"
        c["estado"], c["creado"], c["editado"] = "en cola", time.time(), time.time()
        c["edicion"]["unico"] = {"nivel": nivel, "semilla": uuid.uuid4().hex[:10], "manual": {}}
        c["variante_de"] = cid
        for campo in ("archivo", "miniatura", "exportado", "renderizado", "unico_aplicado", "publicacion"):
            c.pop(campo, None)
        store.agregar_clip(pid, c)
        encolar_render(pid, c["id"])
        out.append(c)
    return out


def aplicar_marca(ed: dict, mid: str) -> dict:
    """Copia al clip lo que define un kit de marca: estilo, posición de subtítulos, logo, barra y audio."""
    from .store import P_MARCAS, leer_json
    m = next((x for x in leer_json(P_MARCAS, []) or [] if x.get("id") == mid), None)
    if not m:
        return ed
    ed["marca"] = mid
    if m.get("estilo"):
        ed["estilo"] = m["estilo"]
    if m.get("sub_pos"):
        ed["sub_pos"] = m["sub_pos"]
    if m.get("logo"):
        ed["logo"] = {"archivo": m["logo"], "pos": m.get("logo_pos", "sup-der"), "tam": float(m.get("logo_tam", 0.18)),
                      "opacidad": float(m.get("logo_opacidad", 0.9))}
    else:
        ed.pop("logo", None)
    if m.get("barra_color"):
        ed.setdefault("extras", {})["barra_color"] = m["barra_color"]
    ed["audio"] = {"ruido": bool(m.get("ruido")), "voz": bool(m.get("voz"))}
    return ed


def broll_auto(pid: str, cid: str, edicion: dict, palabras: list[dict], titulo: str, n: int = 3) -> list[dict]:
    """Elige dónde poner B-roll (IA o palabras clave), busca en Pexels y descarga. Devuelve los elementos."""
    from . import broll as _broll
    pal_clip = subtitulos.mapear_a_salida(palabras or [], edicion["planos"])
    if not pal_clip:
        raise _broll.ErrorBroll("El clip necesita subtítulos para saber de qué habla (toca «Transcribir»).")
    momentos_b = []
    if ia_disponible():
        try:
            momentos_b = _broll.momentos_ia(pal_clip, titulo, store.ajustes()["ia_modelo"], n)
        except Exception as e:  # noqa: BLE001
            log.warning("B-roll con IA falló, uso palabras clave: %s", e)
    if not momentos_b:
        momentos_b = _broll.momentos_locales(pal_clip, n)
    W, H = media.tam_salida(edicion.get("formato", "9:16"), "1080")
    out = []
    for m in momentos_b:
        try:
            vids = _broll.buscar(m["query"], vertical=W < H, n=4)
        except _broll.ErrorBroll:
            raise
        if not vids:
            continue
        f = _broll.descargar(vids[0])
        out.append({"id": nuevo_id("b-"), "t": round(float(m["t"]), 2), "dur": 2.5, "archivo": f.name, "query": m["query"],
                    "modo": "completo", "credito": vids[0].get("autor", ""), "imagen": vids[0].get("imagen")})
    return out


def descripcion_clip(pid: str, cid: str) -> dict:
    """Descripción + hashtags para publicar. Con IA si está disponible; si no, a partir de las palabras del clip."""
    c = store.clip(pid, cid)
    p = store.proyecto(pid)
    if not c:
        raise ValueError("Clip no encontrado")
    texto = " ".join(w["t"] for w in c.get("palabras") or [])
    res = None
    if ia_disponible() and texto.strip():
        try:
            res = momentos.descripcion_con_ia(texto, c.get("titulo", ""), (p or {}).get("nombre", ""),
                                              store.ajustes()["ia_modelo"], store.ajustes().get("idioma", "es"))
        except Exception as e:  # noqa: BLE001
            log.warning("Descripción con IA falló: %s", e)
    if not res:
        res = momentos.descripcion_sin_ia(texto, c.get("titulo", ""), (p or {}).get("plataforma", ""))
    store.actualizar_clip(pid, cid, publicacion=res)
    return res


# ------------------------------------------------------------------ lives
# Un solo archivo con video+audio (HLS en YouTube/Twitch/Kick), máx. 1080p
FORMATO_LIVE = "best[height<=1080][vcodec!=none][acodec!=none]/best[height<=1080]/best"


class GrabadorLive:
    """yt-dlp -> ffmpeg -> HLS (para verlo en el navegador y cortar clips mientras sigue en vivo)."""

    def __init__(self, pid: str) -> None:
        self.pid = pid
        self.modo = ""
        self.registro = subprocess.DEVNULL
        self.dir = store.dir_proyecto(pid) / "live"
        self.dir.mkdir(exist_ok=True)
        self.lista = self.dir / "index.m3u8"
        self.p_dl: subprocess.Popen | None = None
        self.p_ff: subprocess.Popen | None = None
        self.parar = threading.Event()
        # copias con #EXT-X-ENDLIST (FFmpeg las lee sin colgarse). Son dos y se alternan: en Windows no se
        # puede reemplazar un archivo que otro FFmpeg tiene abierto
        self.cerradas = [self.dir / "cerrada_a.m3u8", self.dir / "cerrada_b.m3u8"]
        self.cerrada = self.cerradas[0]
        self.conexion = 0                           # nº de reconexiones (nombre de segmentos distinto)
        self.bloque_ini = 0.0                       # inicio del tramo aún no analizado
        self.usados: list[tuple[float, float]] = []
        self.analizando = False
        self.n_auto = 0

    def duracion(self) -> float:
        try:
            return sum(float(x) for x in re.findall(r"#EXTINF:([\d.]+)", self.lista.read_text()))
        except FileNotFoundError:
            return 0.0

    def iniciar(self) -> None:
        threading.Thread(target=self._correr, daemon=True, name=f"live-{self.pid}").start()

    def _log_tail(self, n: int = 4000) -> str:
        try:
            return (store.dir_proyecto(self.pid) / "grabacion.log").read_bytes()[-n:].decode(errors="ignore")
        except OSError:
            return ""

    def _salida_hls(self) -> list[str]:
        # tras una reconexión el stream nuevo empieza en 0: se desplaza para que el tiempo siga continuo
        # (si no, los clips que cruzan el corte salen vacíos)
        offset = self.duracion() if self.conexion else 0.0
        return ["-output_ts_offset", f"{offset:.3f}", "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
                "-f", "hls", "-hls_time", "4", "-hls_list_size", "0", "-hls_playlist_type", "event",
                "-hls_flags", "append_list+discont_start" if self.conexion else "append_list",
                "-hls_segment_filename", str(self.dir / f"s{self.conexion:02d}_%06d.ts"), str(self.lista)]

    def actualizar_cerrada(self) -> Path:
        """La lista del live no termina nunca y FFmpeg se queda esperando segmentos nuevos al leerla.
        Para analizar, transcribir y renderizar se usa una copia «cerrada» con lo grabado hasta ahora.
        Nunca lanza error: si no se puede escribir, se sigue usando la copia anterior."""
        try:
            txt = self.lista.read_text()
        except OSError:
            return self.cerrada
        if "#EXT-X-ENDLIST" not in txt:
            txt = txt.rstrip() + "\n#EXT-X-ENDLIST\n"
        otra = self.cerradas[1] if self.cerrada == self.cerradas[0] else self.cerradas[0]
        for _ in range(3):
            try:
                otra.write_text(txt)
                self.cerrada = otra
                break
            except OSError:
                time.sleep(0.2)
        return self.cerrada

    def _lanzar_directo(self, fmt: dict) -> None:
        """FFmpeg lee el stream (HLS/DASH/FLV) directamente, con reconexión automática."""
        cab = "".join(f"{k}: {v}\r\n" for k, v in (fmt.get("http_headers") or {}).items())
        entrada = ["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1",
                   "-reconnect_delay_max", "10", "-rw_timeout", "20000000"]
        if cab:
            entrada += ["-headers", cab]
        entrada += media.args_ffmpeg_red()
        self.p_ff = subprocess.Popen([media.FFMPEG, "-hide_banner", "-loglevel", "warning", *entrada,
                                      "-i", fmt["url"], *self._salida_hls()],
                                     stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=self.registro)
        self.modo = "directo"

    def _lanzar_tuberia(self, url: str, cookies: str) -> None:
        """Respaldo: yt-dlp escribe el stream a una tubería y FFmpeg lo segmenta."""
        self.p_dl = subprocess.Popen(media.ytdlp_cmd() + ["-f", FORMATO_LIVE, "--no-part", *media.args_ytdlp(cookies),
                                                          "-o", "-", url],
                                     stdout=subprocess.PIPE, stderr=self.registro, stdin=subprocess.DEVNULL)
        self.p_ff = subprocess.Popen([media.FFMPEG, "-hide_banner", "-loglevel", "warning", "-i", "pipe:0",
                                      *self._salida_hls()], stdin=self.p_dl.stdout, stderr=self.registro)
        self.p_dl.stdout.close()
        self.modo = "tuberia"

    def _parar_procesos(self) -> None:
        if self.p_ff and self.p_ff.poll() is None:
            try:
                if self.modo == "directo" and self.p_ff.stdin:
                    self.p_ff.stdin.write(b"q\n")      # cierre limpio (también en Windows)
                    self.p_ff.stdin.flush()
                else:
                    self.p_ff.terminate()
            except (OSError, ValueError):
                pass
        if self.p_dl and self.p_dl.poll() is None:
            try:
                self.p_dl.terminate()
            except OSError:
                pass

    def _error(self, mensaje: str, detalle: str = "") -> None:
        self.parar.set()
        self._parar_procesos()
        _lives.pop(self.pid, None)
        store.actualizar_proyecto(self.pid, estado="error", mensaje=mensaje,
                                  detalle=(detalle + "\n\n" + self._log_tail(1500)).strip()[-4000:])

    def _correr(self) -> None:
        upd = lambda **k: store.actualizar_proyecto(self.pid, **k)  # noqa: E731
        try:
            self._correr_seguro(upd)
        except Exception as e:  # noqa: BLE001
            log.exception("Live falló")
            self._error(media.explicar_error(str(e)))

    def _correr_seguro(self, upd) -> None:
        p = store.proyecto(self.pid)
        aj = store.ajustes()
        cookies = aj.get("cookies_navegador", "")
        if not media.ytdlp_cmd():
            return self._error("El descargador (yt-dlp) no está instalado. Toca «Actualizar descargador».")
        self.registro = open(store.dir_proyecto(self.pid) / "grabacion.log", "ab")
        upd(estado="conectando", mensaje="Buscando el live…", detalle="")
        avisar = lambda m: upd(mensaje=m)  # noqa: E731
        try:
            j, fmt = media.obtener_stream(p["url"], cookies, FORMATO_LIVE, avisar)
        except media.ErrorMedia as e:
            # puede ser un yt-dlp viejo: actualizar una vez y reintentar
            upd(mensaje="Actualizando el descargador y reintentando…")
            media.actualizar_descargador(esperar=True)
            try:
                j, fmt = media.obtener_stream(p["url"], cookies, FORMATO_LIVE, avisar)
            except media.ErrorMedia as e2:
                return self._error(str(e2), getattr(e2, "detalle", "") or getattr(e, "detalle", ""))
        estado_live = j.get("live_status") or ("is_live" if j.get("is_live") else "")
        upd(nombre=(j.get("title") or "Live") if p.get("nombre_auto") else p["nombre"],
            canal=j.get("uploader") or j.get("channel") or "", plataforma=j.get("extractor_key") or "")
        if estado_live == "is_upcoming":
            return self._error("Este live todavía no ha empezado. Vuelve a intentarlo cuando esté en vivo.")
        if estado_live in ("was_live", "not_live", "post_live"):
            # No está en vivo: se procesa como video grabado para no dejarte sin clips
            _lives.pop(self.pid, None)
            upd(tipo="video", estado="pendiente", mensaje="No está en vivo: lo proceso como video grabado…",
                aviso="Ese link ya no está en vivo, así que se sacaron los clips del video grabado.")
            procesar_video(self.pid)
            return
        upd(mensaje="Conectando con el live (10–20 s)…")
        self._lanzar_directo(fmt)
        inicio = time.time()
        en_vivo = False
        caida = 0.0
        while not self.parar.is_set():
            time.sleep(2)
            try:
                d = self.duracion()
                if d > 0:
                    self.actualizar_cerrada()
                if d > 0 and not en_vivo:
                    en_vivo = True
                    try:
                        info = media.probe(self.cerrada)
                    except media.ErrorMedia:
                        info = {"ancho": 1920, "alto": 1080, "duracion": d, "tiene_audio": True, "fps": 30}
                    upd(estado="grabando", mensaje="En vivo — grabando", fuente=str(self.cerrada), vista=str(self.lista),
                        info=info)
                if en_vivo:
                    p = store.proyecto(self.pid)
                    info = dict(p.get("info") or {})
                    info["duracion"] = d
                    upd(info=info, grabado=d, clips_auto=self.n_auto, fuente=str(self.cerrada),
                        proximo_auto=round(self.proximo_auto(p)), analizando=self.analizando)
                    if p["opciones"].get("tipo", "automatico") == "automatico":
                        self._auto(d, p)
                if not en_vivo:
                    espera = time.time() - inicio
                    upd(mensaje=f"Conectando con el live… {int(espera)} s")
                    if self.modo == "directo" and (self.p_ff.poll() is not None or espera > 35):
                        log.info("Live: modo directo sin datos, probando con tubería")
                        self._parar_procesos()
                        time.sleep(1)
                        self._lanzar_tuberia(p["url"], cookies)
                        inicio = time.time()
                        continue
                    if self.modo == "tuberia" and (self.p_ff.poll() is not None or espera > 60):
                        return self._error(media.explicar_error(self._log_tail()))
                elif self.p_ff.poll() is not None or (self.p_dl and self.p_dl.poll() is not None):
                    # Se cortó la señal (o el streamer pausó): se reconecta solo, hasta que TÚ lo detengas
                    if not caida:
                        caida = time.time()
                    self._parar_procesos()
                    upd(estado="grabando", mensaje="Se cortó la señal — reconectando… (toca «Terminar live» para cerrar)")
                    time.sleep(min(30, 5 + (time.time() - caida) / 10))
                    if self.parar.is_set():
                        break
                    try:
                        j, fmt = media.obtener_stream(p["url"], cookies, FORMATO_LIVE)
                        if j.get("live_status") in ("was_live", "not_live", "post_live"):
                            upd(mensaje="El live terminó en la plataforma — esperando por si vuelve… (toca «Terminar live» para cerrar)")
                            continue
                        self.conexion += 1
                        self._lanzar_directo(fmt)
                        caida = 0.0
                        upd(mensaje="En vivo — grabando (reconectado)")
                    except media.ErrorMedia as e:
                        upd(mensaje=f"Reconectando… ({str(e)[:90]})")
            except Exception:  # noqa: BLE001
                # un fallo puntual (p. ej. Windows bloqueando un archivo abierto) NO detiene el live
                log.exception("Live %s: error en el ciclo, sigo grabando", self.pid)
                continue
        self._cerrar()

    def _auto(self, d: float, p: dict) -> None:
        """Clipeo automático continuo: el live se analiza por tramos y de CADA tramo salen clips
        (los mejores momentos del tramo + los picos fuertes). No para hasta que el usuario termina el live."""
        if self.analizando:
            return
        dmin, dmax = momentos.rango(p["opciones"].get("duracion", "15-60"))
        tramo, margen = self.tramo_auto(dmax)
        if d < self.bloque_ini + tramo + margen:      # esperar a que el tramo (y un poco más) esté grabado
            return
        ini, fin = self.bloque_ini, self.bloque_ini + tramo
        self.bloque_ini = fin
        self.analizando = True
        threading.Thread(target=self._analizar_tramo, args=(ini, fin, d, p, dmin, dmax), daemon=True).start()

    @staticmethod
    def tramo_auto(dmax: int) -> tuple[float, float]:
        """Cada cuánto sale un clip automático: un tramo un poco más largo que el clip más largo.
        15-30 s → cada 1.5 min · 15-60 s → cada 1.5 min · 1-3 min → cada ~3.5 min."""
        return max(dmax * 1.2, 90.0), min(dmax * 0.25, 20.0)

    def proximo_auto(self, p: dict) -> float:
        _, dmax = momentos.rango(p["opciones"].get("duracion", "15-60"))
        tramo, margen = self.tramo_auto(dmax)
        return self.bloque_ini + tramo + margen

    def _analizar_tramo(self, ini: float, fin: float, d: float, p: dict, dmin: int, dmax: int) -> None:
        try:
            fuente = str(self.cerrada)
            desde = max(0.0, ini - dmax * 0.5)
            hasta = min(d - 0.5, fin + dmax * 0.4)
            por_tramo = max(1, int((fin - ini) // (dmax * 2)))
            op = p["opciones"]
            moms: list[dict] = []
            if op.get("modo") in ("con-ia", "con-agente") and ia_disponible() and subtitulos.whisper_disponible():
                pal, _ = transcribir_rango(self.pid, fuente, desde, hasta)
                if pal:
                    aj = store.ajustes()
                    try:
                        energia = media.energia_audio(fuente, paso=0.5, inicio=desde, duracion=hasta - desde)
                        rel = [{**w, "ini": w["ini"] - desde, "fin": w["fin"] - desde} for w in pal]
                        moms = momentos.momentos_con_ia(
                            rel, hasta - desde, dmin, dmax, por_tramo + 2, aj["ia_modelo"],
                            aj["agente_instrucciones"] if op.get("modo") == "con-agente" else "",
                            op.get("prompt", ""), p.get("nombre", ""), energia=energia, paso=0.5)
                        moms = [{**m, "inicio": m["inicio"] + desde, "fin": m["fin"] + desde} for m in moms]
                    except Exception as e:  # noqa: BLE001
                        log.warning("IA en live falló, uso audio: %s", e)
            if not moms:
                db = media.energia_audio(fuente, paso=0.5, inicio=desde, duracion=hasta - desde)
                moms = [{**m, "inicio": m["inicio"] + desde, "fin": m["fin"] + desde}
                        for m in momentos.momentos_sin_ia(db, 0.5, dmin, dmax, por_tramo + 2)]
                for m in moms:
                    m["motivo"] = "Momento destacado del live (automático)"
            # siempre los mejores `por_tramo`; más si son muy buenos; nunca repetidos
            moms.sort(key=lambda m: -m["puntaje"])
            elegidos = []
            for m in moms:
                if any(min(m["fin"], b) - max(m["inicio"], a) > 0.3 * (m["fin"] - m["inicio"]) for a, b in self.usados):
                    continue
                if len(elegidos) < por_tramo or m["puntaje"] >= 80:
                    elegidos.append(m)
                    self.usados.append((m["inicio"], m["fin"]))
            if not elegidos:
                # nunca dejar un tramo sin clip: el momento con más energía del tramo
                db = media.energia_audio(fuente, paso=0.5, inicio=ini, duracion=min(fin, d - 0.5) - ini)
                if len(db):
                    dur = (dmin + dmax) / 2
                    pico = ini + float(np.argmax(db)) * 0.5
                    a = max(ini, pico - dur * 0.6)
                    b = min(d - 0.5, a + dur)
                    if b - a >= dmin * 0.8 and not any(min(b, y) - max(a, x) > 0.3 * (b - a) for x, y in self.usados):
                        elegidos.append({"inicio": round(a, 2), "fin": round(b, 2), "puntaje": 55,
                                         "motivo": "Momento del live (automático)"})
                        self.usados.append((a, b))
            for m in elegidos:
                self.n_auto += 1
                _pool.submit(_clip_live, self.pid, m)
            log.info("Live %s: tramo %.0f-%.0f s → %d clips", self.pid, ini, fin, len(elegidos))
        except Exception:  # noqa: BLE001
            log.exception("Análisis del tramo falló")
        finally:
            self.analizando = False

    def clipear(self, segundos: float) -> dict:
        d = self.duracion()
        if d < 3:
            raise ValueError("Todavía no hay video grabado")
        ini = max(0.0, d - segundos)
        return {"inicio": round(ini, 2), "fin": round(d - 0.2, 2), "puntaje": 70, "motivo": "Clip manual del live"}

    def detener(self) -> None:
        self.parar.set()
        self._parar_procesos()

    def _cerrar(self) -> None:
        for pr in (self.p_dl, self.p_ff):
            if pr:
                try:
                    pr.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    pr.kill()
        _lives.pop(self.pid, None)
        p = store.proyecto(self.pid)
        if not p or p.get("estado") == "error":
            return
        if self.duracion() <= 0:
            store.actualizar_proyecto(self.pid, estado="error", mensaje="No se grabó nada del live.",
                                      detalle=self._log_tail(1500))
            return
        store.actualizar_proyecto(self.pid, estado="procesando", mensaje="Cerrando la grabación…")
        completo = store.dir_proyecto(self.pid) / "grabacion.mp4"
        try:
            self.actualizar_cerrada()
            media.run([media.FFMPEG, "-y", "-v", "error", "-i", str(self.cerrada), "-c", "copy",
                       "-movflags", "+faststart", str(completo)])
            info = media.probe(completo)
            store.actualizar_proyecto(self.pid, fuente=str(completo), vista=str(completo), info=info)
            media.miniatura(completo, min(30, info["duracion"] / 2), store.dir_proyecto(self.pid) / "portada.jpg")
            store.actualizar_proyecto(self.pid, portada="portada.jpg")
            if store.ajustes().get("guardar_grabacion_completa"):
                carpeta = Path(store.ajustes()["carpeta_salida"]).expanduser() / _seguro(p.get("nombre", self.pid))
                carpeta.mkdir(parents=True, exist_ok=True)
                shutil.copy2(completo, carpeta / "grabacion-completa.mp4")
            # los segmentos se conservan: un clip pedido justo antes de terminar puede estar usándolos
            # («Liberar espacio» en Descargas los borra)
        except Exception as e:  # noqa: BLE001
            log.warning("No se pudo cerrar la grabación: %s", e)
        try:
            store.registrar_uso(p.get("espacio", "personal"), self.duracion() / 60, self.pid, "live")
        except Exception:  # noqa: BLE001
            pass
        store.actualizar_proyecto(self.pid, estado="listo", mensaje="Live terminado", terminado=time.time())


def _clip_live(pid: str, mom: dict) -> dict:
    p = store.proyecto(pid)
    _, dmax = momentos.rango(p["opciones"].get("duracion", "15-60"))
    if mom["fin"] - mom["inicio"] > max(dmax * 1.15, 125):
        mom = {**mom, "inicio": round(mom["fin"] - dmax, 2)}
    return nuevo_clip(pid, mom, p["opciones"], p["fuente"], p["info"], None)


def iniciar_live(pid: str) -> None:
    g = GrabadorLive(pid)
    _lives[pid] = g
    g.iniciar()


def live(pid: str) -> GrabadorLive | None:
    return _lives.get(pid)


def clipear_live(pid: str, segundos: float) -> dict:
    g = _lives.get(pid)
    if not g:
        raise ValueError("Este live no se está grabando")
    mom = g.clipear(segundos)
    _pool.submit(_clip_live, pid, mom)
    return mom


def reintentar_live(pid: str) -> None:
    detener_live(pid)
    store.actualizar_proyecto(pid, estado="pendiente", mensaje="Reintentando…", detalle="", aviso="", tipo="live")
    iniciar_live(pid)


def detener_live(pid: str) -> None:
    g = _lives.get(pid)
    if g:
        g.detener()


def cancelar_proyecto(pid: str) -> None:
    """Antes de borrar un proyecto: corta el live y mata FFmpeg / yt-dlp que estén usando sus archivos
    (en Windows un archivo abierto no se puede borrar)."""
    g = _lives.pop(pid, None)
    if g:
        try:
            g.detener()
            g._parar_procesos()
        except Exception:  # noqa: BLE001
            pass
    try:
        import psutil
    except ImportError:
        return
    marca = str(store.dir_proyecto(pid))
    for h in psutil.Process().children(recursive=True):
        try:
            cmd = " ".join(h.cmdline())
            if pid in cmd or marca in cmd:
                h.kill()
        except psutil.Error:
            pass


def detener_todo() -> None:
    for g in list(_lives.values()):
        g.detener()
