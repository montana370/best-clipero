"""Clipora Studio — capa de IA.

- EditPilot: instrucciones en lenguaje natural -> operaciones estructuradas sobre el timeline JSON (con Claude, o
  con un intérprete local de frases si no hay IA). Primero se muestran como vista previa; se aplican al confirmar.
- Router de modelos (Strategy Pattern): perfiles de video e imagen intercambiables en 1 clic, con historial de
  prompts y semillas. Adaptadores: OpenAI (Sora 2 / GPT Image), BytePlus ModelArk (Seedance / Seedream) y
  cualquier API compatible con OpenAI.
- Voz: TTS (voces neuronales edge-tts, ElevenLabs con clonación de voz, o las voces del sistema sin internet).
- Imagen local (OpenCV): quitar fondo, recorte de rostro, borrado con pincel (inpainting), borrar textos / personas,
  mejorar y escalar.
- Plantillas y Smart Insight (guiones, ganchos).
"""
from __future__ import annotations

import base64
import copy
import json
import logging
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from . import studio_render as R
from .store import DATA, escribir_json, guardar_secreto, leer_json, secreto, store

log = logging.getLogger("clipora.studio.ia")

DIR = DATA / "studio"
DIR.mkdir(parents=True, exist_ok=True)
P_IA_CFG = DIR / "ia_config.json"
P_IA_HIST = DIR / "ia_historial.json"
P_INSIGHT = DIR / "insight.json"
P_VOCES = DIR / "voces.json"


def uid(pref: str = "") -> str:
    return pref + uuid.uuid4().hex[:10]


def ia_lista() -> bool:
    from . import trabajos
    return trabajos.ia_disponible()


def modelo_claude() -> str:
    return store.ajustes().get("ia_modelo", "claude-opus-5-5")


def _claude_json(sistema: str, usuario: str, esquema: dict, max_tokens: int = 8000) -> dict:
    import anthropic
    r = anthropic.Anthropic().beta.messages.create(
        model=modelo_claude(), max_tokens=max_tokens, betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": esquema}},
        system=sistema, messages=[{"role": "user", "content": usuario}])
    if r.stop_reason == "refusal":
        raise RuntimeError("La IA no quiso hacer esto")
    return json.loads(next((b.text for b in r.content if b.type == "text"), "{}"))


# ====================================================================== EDITPILOT
OPS = {
    "agregar_texto": "Texto en pantalla. args: texto, inicio, duracion, y (px desde el centro, negativo = arriba), "
                     "tam, color, animacion (fundido|pop|deslizar|rebote|maquina), fondo (color o null)",
    "gancho": "Gancho visual en los primeros 3 s (texto grande + zoom de entrada). args: texto",
    "subtitulos": "Subtítulos automáticos palabra por palabra (Whisper). args: idioma (es|en|pt|…), plantilla",
    "traducir_subtitulos": "Traduce los subtítulos. args: idioma",
    "plantilla_subtitulos": "Cambia el estilo de los subtítulos. args: plantilla (id de estilo), y (0..1)",
    "quitar_silencios": "Recorta pausas muertas de los clips de video principales. args: umbral_db (-35), minimo (0.45 s)",
    "sincronizar_beats": "Ajusta los cortes de la pista de video principal al ritmo de la música. args: cada (1 = cada beat, 2, 4)",
    "color": "Corrección de color. args: exposure, contrast, saturation, temperature (-1..1), filtro, clip_ids (opcional)",
    "mejorar_iluminacion": "Mejora luz y color de todos los clips (preset automático)",
    "transiciones": "Transición de entrada en cada clip de video. args: tipo (fundido|negro|blanco|zoom|deslizar_izq), duracion",
    "velocidad": "Velocidad de clips. args: valor (0.1..10), clip_ids (opcional)",
    "borrar_clip": "Borra un clip. args: clip_id, cerrar_hueco (bool)",
    "dividir": "Divide los clips en un tiempo. args: tiempo",
    "mover_clip": "Mueve un clip. args: clip_id, inicio",
    "recortar_clip": "Cambia el inicio/fin de un clip en el timeline. args: clip_id, inicio, fin",
    "efecto": "Efecto en la pista FX. args: nombre (desenfoque|vineta|bn|sepia|grano|flash|invertir|nitidez|vhs|oscuro), inicio, fin, intensidad",
    "volumen": "Volumen. args: valor (0..2), pista ('musica'|'voz'|id) o clip_ids",
    "limpiar_audio": "Quita ruido y/o mejora la voz. args: ruido (bool), voz (bool)",
    "formato": "Cambia el lienzo. args: aspecto (9:16|16:9|1:1|4:5)",
    "auto_editar": "Smart Editor: arma el video con todos los clips subidos, cortes al ritmo y transiciones. args: duracion_objetivo",
    "agregar_musica": "Pone la música del proyecto debajo de todo el video, con fundidos. args: asset_id (opcional), volumen",
    "efecto_sonido": "Agrega un efecto de sonido. args: nombre (whoosh|pop|ding|boom|click|riser|beep|swoosh), tiempo",
    "quitar_muletillas": "Corta las muletillas (eh, este, o sea, um…) usando los subtítulos. args: extra (lista de palabras)",
    "cortar_rangos": "Corta tramos del timeline en todas las pistas y cierra el hueco. args: rangos [[inicio, fin], …]",
    "dividir_escenas": "Divide el clip en cada cambio de plano. args: clip_id",
}

MULETILLAS = {"eh", "ehh", "ehm", "em", "emm", "mmm", "mm", "este", "esteee", "o sea", "osea", "pues", "bueno", "tipo",
              "um", "uh", "uhm", "hmm", "like", "you know", "basically", "ah", "aah"}


def cortar_rango(p: dict, a: float, b: float) -> None:
    """Quita [a, b] de TODAS las pistas (y de los subtítulos) y corre lo de después hacia la izquierda."""
    d = b - a
    if d <= 0.01:
        return
    for t in p["tracks"]:
        nuevos = []
        for c in t["clips"]:
            s0, s1 = c["timeline_start"], c["timeline_end"]
            vel = float((c.get("speed") or {}).get("value", 1) or 1)
            if s1 <= a + 1e-4:
                nuevos.append(c)
            elif s0 >= b - 1e-4:
                c["timeline_start"], c["timeline_end"] = round(s0 - d, 3), round(s1 - d, 3)
                nuevos.append(c)
            elif s0 >= a and s1 <= b:
                continue
            elif s0 < a and s1 > b:
                c2 = copy.deepcopy(c)
                c2["id"] = uid("clip_")
                c["timeline_end"] = round(a, 3)
                if "source_in" in c and c.get("asset_id"):
                    c["source_out"] = round(c["source_in"] + (a - s0) * vel, 3)
                    c2["source_in"] = round(c2["source_in"] + (b - s0) * vel, 3)
                c2["timeline_start"], c2["timeline_end"] = round(a, 3), round(s1 - d, 3)
                c2["transition_in"] = {"type": "ninguna", "duration": 0.4}
                c2["keyframes"] = {}
                nuevos += [c, c2]
            elif s0 < a:
                c["timeline_end"] = round(a, 3)
                if c.get("asset_id"):
                    c["source_out"] = round(c.get("source_in", 0) + (a - s0) * vel, 3)
                nuevos.append(c)
            else:
                if c.get("asset_id"):
                    c["source_in"] = round(c.get("source_in", 0) + (b - s0) * vel, 3)
                c["timeline_start"], c["timeline_end"] = round(a, 3), round(s1 - d, 3)
                nuevos.append(c)
        t["clips"] = [c for c in nuevos if c["timeline_end"] - c["timeline_start"] > 0.03]
    cap = p.get("captions") or {}
    segs = []
    for s_ in cap.get("segments", []):
        ws = [w for w in (s_.get("words") or []) if not (w["start"] >= a - 1e-3 and w["end"] <= b + 1e-3)]
        for w in ws:
            if w["start"] >= b - 1e-3:
                w["start"], w["end"] = round(w["start"] - d, 3), round(w["end"] - d, 3)
        if s_.get("words") and not ws:
            continue
        if ws:
            s_["words"] = ws
            s_["start"], s_["end"] = ws[0]["start"], ws[-1]["end"]
            s_["text"] = " ".join(w["word"] for w in ws)
        elif s_["start"] >= b:
            s_["start"], s_["end"] = round(s_["start"] - d, 3), round(s_["end"] - d, 3)
        segs.append(s_)
    if cap:
        cap["segments"] = segs
    for m in p.get("markers") or []:
        if m["t"] >= b:
            m["t"] = round(m["t"] - d, 3)

SISTEMA_PILOT = """Eres EditPilot, el asistente de edición del editor Clipora Studio (tipo CapCut).
Recibes el estado del timeline en JSON resumido y una instrucción del usuario. Devuelves:
- "respuesta": 1-2 frases en español diciendo qué vas a hacer (o una pregunta corta si falta algo).
- "plan": si el usuario pide una idea o un guion, el plan de edición en viñetas cortas (si no, cadena vacía).
- "operaciones": la lista ordenada de operaciones a aplicar. Cada una {"op": nombre, "args_json": JSON con los argumentos}.
Operaciones disponibles:
""" + "\n".join(f"- {k}: {v}" for k, v in OPS.items()) + """
Reglas: usa ids reales del timeline. Tiempos en segundos del timeline. No inventes medios que no existen.
Si piden «mejorar», «hacerlo viral» o «toques finales»: gancho + subtítulos + mejorar_iluminacion + transiciones suaves.
Si piden algo imposible con estas operaciones, dilo en la respuesta y propone lo más parecido."""


def resumen_timeline(p: dict) -> dict:
    A = {a["id"]: a for a in p.get("assets", [])}
    return {
        "lienzo": p.get("canvas"), "duracion": R.duracion_proyecto(p),
        "medios": [{"id": a["id"], "tipo": a["type"], "nombre": a.get("name"), "kind": a.get("kind"),
                    "dur": round((a.get("metadata") or {}).get("duration", 0), 2),
                    "beats": len((a.get("metadata") or {}).get("beats") or [])} for a in p.get("assets", [])],
        "pistas": [{"id": t["id"], "tipo": t["type"], "nombre": t.get("name"), "muted": t.get("muted"),
                    "clips": [{"id": c["id"], "medio": (A.get(c.get("asset_id")) or {}).get("name") or c.get("text", {}).get("content")
                               or (c.get("effect") or {}).get("name"), "ini": round(c["timeline_start"], 2),
                               "fin": round(c["timeline_end"], 2)} for c in t.get("clips", [])]}
                   for t in p.get("tracks", [])],
        "subtitulos": len((p.get("captions") or {}).get("segments", [])),
    }


def editpilot(p: dict, mensaje: str, historial: list[dict], ctx) -> dict:
    """Devuelve {respuesta, plan, operaciones, proyecto, cambios} SIN guardar (vista previa)."""
    usar_ia = ia_lista()
    plan_txt = ""
    if usar_ia:
        esquema = {"type": "object", "properties": {
            "respuesta": {"type": "string"}, "plan": {"type": "string"},
            "operaciones": {"type": "array", "items": {"type": "object", "properties": {
                "op": {"type": "string", "enum": list(OPS)}, "args_json": {"type": "string"}},
                "required": ["op", "args_json"], "additionalProperties": False}}},
            "required": ["respuesta", "plan", "operaciones"], "additionalProperties": False}
        hist = "\n".join(f"{h.get('rol')}: {h.get('texto')}" for h in (historial or [])[-8:])
        try:
            d = _claude_json(SISTEMA_PILOT, f"Historial:\n{hist}\n\nTIMELINE:\n{json.dumps(resumen_timeline(p), ensure_ascii=False)}"
                                            f"\n\nINSTRUCCIÓN: {mensaje}", esquema)
            ops = []
            for o in d.get("operaciones", []):
                try:
                    args = json.loads(o.get("args_json") or "{}")
                except json.JSONDecodeError:
                    args = {}
                ops.append({"op": o["op"], "args": args if isinstance(args, dict) else {}})
            respuesta, plan_txt = d.get("respuesta", ""), d.get("plan", "")
        except Exception as e:  # noqa: BLE001
            log.warning("EditPilot IA falló: %s", e)
            respuesta, ops = interpretar_local(mensaje, p)
            respuesta = f"(sin IA: {str(e)[:80]}) " + respuesta
    else:
        respuesta, ops = interpretar_local(mensaje, p)
    nuevo = copy.deepcopy(p)
    cambios = []
    for o in ops:
        try:
            txt = aplicar_op(nuevo, o["op"], o.get("args") or {}, ctx)
            cambios.append({"op": o["op"], "args": o.get("args"), "ok": True, "detalle": txt})
        except Exception as e:  # noqa: BLE001
            log.exception("op %s", o["op"])
            cambios.append({"op": o["op"], "args": o.get("args"), "ok": False, "detalle": str(e)[:200]})
    return {"respuesta": respuesta, "plan": plan_txt, "operaciones": ops, "cambios": cambios, "proyecto": nuevo,
            "ia": usar_ia}


def interpretar_local(m: str, p: dict) -> tuple[str, list[dict]]:
    """Intérprete de frases sin IA (español / inglés)."""
    t = m.lower()
    ops: list[dict] = []
    num = lambda pat, d=None: (float(x.group(1).replace(",", ".")) if (x := re.search(pat, t)) else d)  # noqa: E731
    if re.search(r"silenc|pausa|jump ?cut|dead air", t):
        ops.append({"op": "quitar_silencios", "args": {}})
    if re.search(r"ritmo|beat|m[uú]sica.*sincron|sincron.*m[uú]sica|sync", t):
        ops.append({"op": "sincronizar_beats", "args": {"cada": 2 if "cada 2" in t else 1}})
    idioma = next((c for c, pal in (("en", "ingl"), ("en", "english"), ("pt", "portug"), ("fr", "franc"), ("it", "italia"),
                                    ("de", "alem")) if pal in t), None)
    if re.search(r"subt[ií]tul|caption", t):
        ops.append({"op": "subtitulos", "args": {"idioma": "es"}})
        if idioma and re.search(r"tradu|translat|en ingl|in english", t):
            ops.append({"op": "traducir_subtitulos", "args": {"idioma": idioma}})
    elif idioma and re.search(r"tradu|translat", t):
        ops.append({"op": "traducir_subtitulos", "args": {"idioma": idioma}})
    if re.search(r"ilumin|luz|brillo|color|mejora la imagen|lighting", t):
        ops.append({"op": "mejorar_iluminacion", "args": {}})
    if re.search(r"blanco y negro|b/n|black and white", t):
        ops.append({"op": "color", "args": {"filtro": "bn"}})
    if re.search(r"transici|fundido|transition", t):
        tipo = "zoom" if "zoom" in t else "negro" if "negro" in t else "deslizar_izq" if "desliz" in t else "fundido"
        ops.append({"op": "transiciones", "args": {"tipo": tipo, "duracion": 0.4}})
    if re.search(r"gancho|hook", t):
        q = re.search(r"[\"«“](.+?)[\"»”]", m)
        ops.append({"op": "gancho", "args": {"texto": q.group(1) if q else "¡Mira esto! 👀"}})
    if re.search(r"ruido|noise|eco|viento", t):
        ops.append({"op": "limpiar_audio", "args": {"ruido": True, "voz": "voz" in t}})
    elif re.search(r"mejora.*voz|voz.*clara|voice", t):
        ops.append({"op": "limpiar_audio", "args": {"ruido": False, "voz": True}})
    v = num(r"(\d+(?:[.,]\d+)?)\s*x\b")
    if v and re.search(r"velocidad|speed|r[aá]pido|lento|\d\s*x\b", t):
        ops.append({"op": "velocidad", "args": {"valor": v}})
    if re.search(r"9[:/]16|vertical", t):
        ops.append({"op": "formato", "args": {"aspecto": "9:16"}})
    elif re.search(r"16[:/]9|horizontal|youtube normal", t):
        ops.append({"op": "formato", "args": {"aspecto": "16:9"}})
    elif re.search(r"cuadrad|1[:/]1", t):
        ops.append({"op": "formato", "args": {"aspecto": "1:1"}})
    if re.search(r"m[uú]sica|music", t) and not any(o["op"] == "sincronizar_beats" for o in ops):
        ops.append({"op": "agregar_musica", "args": {}})
    if re.search(r"auto ?edit|arma el video|smart editor|edita todo|edici[oó]n autom", t):
        ops.insert(0, {"op": "auto_editar", "args": {}})
    q = re.search(r"(?:texto|t[ií]tulo|escribe|pon)\s*[\"«“](.+?)[\"»”]", m)
    if q and not any(o["op"] == "gancho" for o in ops):
        ops.append({"op": "agregar_texto", "args": {"texto": q.group(1), "inicio": num(r"en(?: el)? (?:segundo )?(\d+(?:[.,]\d+)?)", 0) or 0}})
    if re.search(r"viral|toques finales|final touches|mejor[aá]lo|hazlo mejor", t) and not ops:
        ops = [{"op": "gancho", "args": {"texto": "¡Espera a ver esto! 👀"}}, {"op": "subtitulos", "args": {}},
               {"op": "mejorar_iluminacion", "args": {}}, {"op": "transiciones", "args": {"tipo": "fundido", "duracion": 0.3}}]
    if not ops:
        return ("No entendí la instrucción sin IA. Prueba: «corta los silencios», «agrega subtítulos», «sincroniza al "
                "ritmo», «mejora la iluminación», «pon el texto \"Hola\" en el segundo 2», «transiciones de zoom» o "
                "«hazlo viral». Con la IA activada (Ajustes › IA) entiendo cualquier frase."), []
    return "Esto es lo que voy a hacer: " + ", ".join(o["op"].replace("_", " ") for o in ops) + ".", ops


# ---------------------------------------------------------------------- operaciones sobre el timeline
def pista(p: dict, tipo: str, crear: bool = True, nombre: str | None = None) -> dict | None:
    ps = [t for t in p["tracks"] if t["type"] == tipo]
    if ps:
        return sorted(ps, key=lambda t: t.get("order", 0))[0] if tipo != "text" else ps[-1]
    if not crear:
        return None
    pref = {"video": "V", "audio": "A", "text": "T", "effect": "FX"}[tipo]
    t = {"id": uid("trk_"), "type": tipo, "name": nombre or f"{pref}{len(ps) + 1}",
         "order": max([x.get("order", 0) for x in p["tracks"]] + [-1]) + 1,
         "muted": False, "hidden": False, "locked": False, "solo": False, "clips": []}
    p["tracks"].append(t)
    return t


def nuevo_clip(asset: dict | None, inicio: float, dur: float, **extra) -> dict:
    md = (asset or {}).get("metadata") or {}
    c = {"id": uid("clip_"), "asset_id": asset["id"] if asset else None, "timeline_start": round(inicio, 3),
         "timeline_end": round(inicio + dur, 3), "source_in": 0.0, "source_out": round(dur, 3),
         "transform": {"x": 0, "y": 0, "scale": 1.0, "rotation": 0, "opacity": 1.0, "flip_h": False, "flip_v": False},
         "speed": {"mode": "constant", "value": 1.0, "points": []}, "volume": 1.0, "fade_in": 0, "fade_out": 0,
         "ai_filters": {"remove_background": False, "video_enhancer": {"enabled": False, "target_resolution": "4k"},
                        "noise_remover": False, "voice_enhancer": False},
         "color_grading": {"exposure": 0, "contrast": 0, "saturation": 0, "temperature": 0, "filter": "", "lut": None},
         "transition_in": {"type": "ninguna", "duration": 0.4}, "transition_out": {"type": "ninguna", "duration": 0.4},
         "keyframes": {}, "blend": "normal"}
    if asset and asset.get("type") == "video":
        c["source_out"] = round(min(dur, md.get("duration", dur)), 3)
    c.update(extra)
    return c


def clip_texto(texto: str, inicio: float, dur: float, **tx) -> dict:
    c = nuevo_clip(None, inicio, dur)
    c["text"] = {"content": texto, "font": tx.get("font", "Arial Black"), "size": tx.get("tam", 84),
                 "color": tx.get("color", "#FFFFFF"), "stroke": tx.get("stroke", 6), "stroke_color": "#000000",
                 "shadow": 3, "background": tx.get("fondo"), "bold": True, "uppercase": tx.get("mayus", False),
                 "animation": tx.get("animacion", "pop"), "align": "center"}
    c["transform"]["y"] = tx.get("y", 0)
    return c


def _clips_video(p: dict) -> list[dict]:
    t = pista(p, "video", crear=False)
    return sorted(t["clips"], key=lambda c: c["timeline_start"]) if t else []


def _ripple(clips: list[dict], desde: float = 0.0) -> None:
    t = desde
    for c in sorted(clips, key=lambda c: c["timeline_start"]):
        d = c["timeline_end"] - c["timeline_start"]
        c["timeline_start"], c["timeline_end"] = round(t, 3), round(t + d, 3)
        t += d


def _buscar_clip(p: dict, cid: str) -> tuple[dict | None, dict | None]:
    for t in p["tracks"]:
        for c in t["clips"]:
            if c["id"] == cid:
                return t, c
    return None, None


def _todos(p: dict, ids, tipos=("video",)) -> list[dict]:
    out = []
    for t in p["tracks"]:
        if t["type"] in tipos:
            out += [c for c in t["clips"] if not ids or c["id"] in ids]
    return out


def aplicar_op(p: dict, op: str, a: dict, ctx) -> str:
    A = {x["id"]: x for x in p.get("assets", [])}
    dur = R.duracion_proyecto(p)
    if op == "agregar_texto":
        t = pista(p, "text")
        ini = float(a.get("inicio", 0) or 0)
        c = clip_texto(str(a.get("texto", "Texto")), ini, float(a.get("duracion", 3) or 3), y=float(a.get("y", 0) or 0),
                       tam=float(a.get("tam", 84) or 84), color=a.get("color", "#FFFFFF"),
                       animacion=a.get("animacion", "pop"), fondo=a.get("fondo"))
        t["clips"].append(c)
        return f"Texto «{a.get('texto')}» en {ini:.1f} s"
    if op == "gancho":
        t = pista(p, "text")
        H = p["canvas"]["height"]
        t["clips"].append(clip_texto(str(a.get("texto") or "¡Mira esto!"), 0, min(3.0, max(dur, 3)), y=-H * 0.28, tam=96,
                                     animacion="pop", fondo="#FF2D55", mayus=True))
        cs = _clips_video(p)
        if cs:
            cs[0].setdefault("keyframes", {})["scale"] = [{"t": 0, "v": 1.18}, {"t": 0.6, "v": 1.0}]
        return "Gancho en los primeros 3 s con zoom de entrada"
    if op == "subtitulos":
        segs = ctx.transcribir(p, a.get("idioma") or "es")
        p["captions"] = {**(p.get("captions") or {}), "language": a.get("idioma") or "es",
                         "template_id": a.get("plantilla") or (p.get("captions") or {}).get("template_id") or "pop-verde",
                         "segments": segs}
        return f"{len(segs)} subtítulos generados"
    if op == "traducir_subtitulos":
        if not (p.get("captions") or {}).get("segments"):
            p["captions"] = {**(p.get("captions") or {}), "segments": ctx.transcribir(p, "es")}
        p["captions"]["segments"] = traducir_segmentos(p["captions"]["segments"], a.get("idioma", "en"))
        p["captions"]["language"] = a.get("idioma", "en")
        return f"Subtítulos traducidos a {a.get('idioma', 'en')}"
    if op == "plantilla_subtitulos":
        p.setdefault("captions", {"segments": []})
        if a.get("plantilla"):
            p["captions"]["template_id"] = a["plantilla"]
        if a.get("y") is not None:
            p["captions"]["y"] = float(a["y"])
        return "Estilo de subtítulos cambiado"
    if op == "quitar_silencios":
        n = 0
        tv = pista(p, "video", crear=False)
        if not tv:
            return "No hay clips de video"
        nuevos = []
        for c in sorted(tv["clips"], key=lambda c: c["timeline_start"]):
            asset = A.get(c.get("asset_id"))
            if not asset or asset["type"] != "video" or not (asset.get("metadata") or {}).get("has_audio", True):
                nuevos.append(c)
                continue
            sil = ctx.silencios(asset, float(a.get("umbral_db", -35)), float(a.get("minimo", 0.45)))
            vel = float((c.get("speed") or {}).get("value", 1) or 1)
            si, so = c["source_in"], c["source_out"]
            tramos, cur = [], si
            for s0, s1 in sil:
                s0, s1 = s0 + 0.12, s1 - 0.12            # deja un respiro natural
                if s1 <= si or s0 >= so or s1 - s0 < 0.2:
                    continue
                if s0 > cur:
                    tramos.append((cur, min(s0, so)))
                cur = max(cur, s1)
                n += 1
            if cur < so:
                tramos.append((cur, so))
            for k, (x0, x1) in enumerate(tramos):
                if x1 - x0 < 0.15:
                    continue
                nc = copy.deepcopy(c)
                nc["id"] = c["id"] if k == 0 else uid("clip_")
                nc["source_in"], nc["source_out"] = round(x0, 3), round(x1, 3)
                nc["timeline_start"], nc["timeline_end"] = 0, round((x1 - x0) / vel, 3)
                nuevos.append(nc)
        tv["clips"] = nuevos
        _ripple(tv["clips"])
        return f"{n} silencios recortados"
    if op == "sincronizar_beats":
        beats = []
        for x in p["assets"]:
            if x["type"] == "audio" and (x.get("metadata") or {}).get("beats"):
                beats = x["metadata"]["beats"]
                break
        if not beats:
            mus = next((x for x in p["assets"] if x["type"] == "audio"), None)
            if not mus:
                raise ValueError("Sube primero una canción (pestaña Audio)")
            beats = ctx.beats(mus).get("beats", [])
        if len(beats) < 4:
            raise ValueError("No se detectaron beats en la música")
        cada = max(1, int(a.get("cada", 1) or 1))
        marcas = beats[::cada]
        cs = _clips_video(p)
        t = 0.0
        for c in cs:
            d = c["timeline_end"] - c["timeline_start"]
            obj = t + d
            fin = min(marcas, key=lambda b: abs(b - obj)) if marcas else obj
            if fin - t < 0.3:
                fin = next((b for b in marcas if b > t + 0.3), obj)
            nd = max(0.3, fin - t)
            vel = float((c.get("speed") or {}).get("value", 1) or 1)
            md = (A.get(c.get("asset_id")) or {}).get("metadata") or {}
            disp = md.get("duration", 9e9) - c["source_in"]
            if A.get(c.get("asset_id"), {}).get("type") == "video" and nd * vel > disp:
                nd = disp / vel
            c["timeline_start"], c["timeline_end"] = round(t, 3), round(t + nd, 3)
            c["source_out"] = round(c["source_in"] + nd * vel, 3)
            t += nd
        return f"{len(cs)} cortes alineados al ritmo"
    if op in ("color", "mejorar_iluminacion"):
        val = {"exposure": 0.12, "contrast": 0.12, "saturation": 0.15, "temperature": 0.05} if op == "mejorar_iluminacion" else a
        cs = _todos(p, a.get("clip_ids"))
        for c in cs:
            cg = c.setdefault("color_grading", {})
            for kk in ("exposure", "contrast", "saturation", "temperature"):
                if kk in val and val[kk] is not None:
                    cg[kk] = max(-1, min(1, float(val[kk])))
            if a.get("filtro") is not None and op == "color":
                cg["filter"] = a["filtro"]
            if op == "mejorar_iluminacion":
                c.setdefault("ai_filters", {})["video_enhancer"] = {"enabled": True, "target_resolution": "4k"}
        return f"Color ajustado en {len(cs)} clips"
    if op == "transiciones":
        tipo = a.get("tipo", "fundido")
        d = float(a.get("duracion", 0.4) or 0.4)
        cs = _clips_video(p)
        for i, c in enumerate(cs):
            if i > 0 or tipo != "fundido":
                c["transition_in"] = {"type": tipo, "duration": d}
        return f"Transición {tipo} en {len(cs)} clips"
    if op == "velocidad":
        v = max(0.1, min(10.0, float(a.get("valor", 1))))
        cs = _todos(p, a.get("clip_ids"), ("video", "audio"))
        for c in cs:
            src = c["source_out"] - c["source_in"]
            c["speed"] = {"mode": "constant", "value": v, "points": []}
            c["timeline_end"] = round(c["timeline_start"] + src / v, 3)
        for t in p["tracks"]:
            if t["type"] == "video":
                _ripple(t["clips"], min([c["timeline_start"] for c in t["clips"]] or [0]))
        return f"Velocidad {v}× en {len(cs)} clips"
    if op == "borrar_clip":
        t, c = _buscar_clip(p, a.get("clip_id", ""))
        if not c:
            raise ValueError("Ese clip no existe")
        t["clips"].remove(c)
        if a.get("cerrar_hueco", True) and t["type"] in ("video", "audio"):
            d = c["timeline_end"] - c["timeline_start"]
            for x in t["clips"]:
                if x["timeline_start"] >= c["timeline_end"] - 1e-3:
                    x["timeline_start"] -= d
                    x["timeline_end"] -= d
        return "Clip borrado"
    if op == "dividir":
        tt = float(a.get("tiempo", 0))
        n = 0
        for t in p["tracks"]:
            for c in list(t["clips"]):
                if c["timeline_start"] + 0.05 < tt < c["timeline_end"] - 0.05:
                    dividir_clip(t, c, tt)
                    n += 1
        return f"{n} clips divididos en {tt:.2f} s"
    if op == "mover_clip":
        t, c = _buscar_clip(p, a.get("clip_id", ""))
        if not c:
            raise ValueError("Ese clip no existe")
        d = c["timeline_end"] - c["timeline_start"]
        c["timeline_start"] = round(max(0, float(a.get("inicio", 0))), 3)
        c["timeline_end"] = round(c["timeline_start"] + d, 3)
        return "Clip movido"
    if op == "recortar_clip":
        t, c = _buscar_clip(p, a.get("clip_id", ""))
        if not c:
            raise ValueError("Ese clip no existe")
        ini, fin = float(a.get("inicio", c["timeline_start"])), float(a.get("fin", c["timeline_end"]))
        vel = float((c.get("speed") or {}).get("value", 1) or 1)
        c["source_in"] = round(c["source_in"] + (ini - c["timeline_start"]) * vel, 3)
        c["timeline_start"] = round(ini, 3)
        c["timeline_end"] = round(max(fin, ini + 0.1), 3)
        c["source_out"] = round(c["source_in"] + (c["timeline_end"] - c["timeline_start"]) * vel, 3)
        return "Clip recortado"
    if op == "efecto":
        t = pista(p, "effect")
        c = nuevo_clip(None, float(a.get("inicio", 0) or 0), max(0.2, float(a.get("fin", 1) or 1) - float(a.get("inicio", 0) or 0)))
        c["effect"] = {"name": a.get("nombre", "desenfoque"), "intensity": float(a.get("intensidad", 0.6) or 0.6)}
        t["clips"].append(c)
        return f"Efecto {c['effect']['name']}"
    if op == "volumen":
        v = max(0.0, min(2.0, float(a.get("valor", 1))))
        destino = a.get("pista")
        n = 0
        for t in p["tracks"]:
            for c in t["clips"]:
                kind = (A.get(c.get("asset_id")) or {}).get("kind")
                if (a.get("clip_ids") and c["id"] in a["clip_ids"]) or (destino == "musica" and kind == "music") or \
                        (destino == "voz" and t["type"] == "video") or destino == t["id"]:
                    c["volume"] = v
                    n += 1
        return f"Volumen {int(v * 100)} % en {n} clips"
    if op == "limpiar_audio":
        n = 0
        for c in _todos(p, None, ("video", "audio")):
            if (A.get(c.get("asset_id")) or {}).get("kind") == "music":
                continue
            c.setdefault("ai_filters", {})["noise_remover"] = bool(a.get("ruido", True))
            c["ai_filters"]["voice_enhancer"] = bool(a.get("voz", True))
            n += 1
        return f"Audio limpio en {n} clips"
    if op == "formato":
        cambiar_aspecto(p, a.get("aspecto", "9:16"))
        return f"Lienzo {p['canvas']['aspect_ratio']}"
    if op == "agregar_musica":
        mus = A.get(a.get("asset_id")) or next((x for x in p["assets"] if x["type"] == "audio" and x.get("kind") == "music"),
                                                None) or next((x for x in p["assets"] if x["type"] == "audio"), None)
        if not mus:
            raise ValueError("No hay música en el proyecto: súbela en la pestaña Audio")
        t = pista(p, "audio", nombre="Música")
        total = max(dur, 5)
        md = mus.get("metadata") or {}
        d = min(total, md.get("duration", total))
        c = nuevo_clip(mus, 0, d, volume=float(a.get("volumen", 0.35) or 0.35), fade_in=0.5, fade_out=1.5)
        c["source_out"] = round(d, 3)
        t["clips"] = [x for x in t["clips"] if x.get("asset_id") != mus["id"]] + [c]
        return f"Música «{mus.get('name')}» debajo del video"
    if op == "efecto_sonido":
        a2 = ctx.sfx(p, a.get("nombre", "whoosh"))
        t = next((x for x in p["tracks"] if x["type"] == "audio" and x.get("name") == "SFX"), None)
        if not t:
            t = {"id": uid("trk_"), "type": "audio", "name": "SFX", "order": max([x.get("order", 0) for x in p["tracks"]] + [0]) + 1,
                 "muted": False, "hidden": False, "locked": False, "solo": False, "clips": []}
            p["tracks"].append(t)
        d = (a2.get("metadata") or {}).get("duration", 1)
        t["clips"].append(nuevo_clip(a2, float(a.get("tiempo", 0) or 0), d, source_out=d))
        return f"Efecto de sonido {a.get('nombre')}"
    if op == "auto_editar":
        return smart_editor(p, ctx, float(a.get("duracion_objetivo", 0) or 0))
    if op == "cortar_rangos":
        rangos = sorted(((float(x[0]), float(x[1])) for x in a.get("rangos") or [] if float(x[1]) > float(x[0])), reverse=True)
        for x0, x1 in rangos:
            cortar_rango(p, x0, x1)
        return f"{len(rangos)} tramos cortados"
    if op == "quitar_muletillas":
        if not (p.get("captions") or {}).get("segments"):
            p["captions"] = {**(p.get("captions") or {}), "segments": ctx.transcribir(p, "es")}
        extra = {str(x).lower() for x in a.get("extra") or []}
        rangos = []
        for s_ in p["captions"]["segments"]:
            ws = s_.get("words") or []
            for i, w in enumerate(ws):
                lim = re.sub(r"[^\wáéíóúñü ]", "", w["word"].lower()).strip()
                par = (lim + " " + re.sub(r"[^\wáéíóúñü]", "", ws[i + 1]["word"].lower())) if i + 1 < len(ws) else ""
                if par in MULETILLAS | extra:
                    rangos.append((w["start"] - 0.03, ws[i + 1]["end"] + 0.03))
                elif lim in MULETILLAS | extra:
                    rangos.append((w["start"] - 0.03, w["end"] + 0.03))
        for x0, x1 in sorted(rangos, reverse=True):
            cortar_rango(p, max(0, x0), x1)
        return f"{len(rangos)} muletillas cortadas"
    if op == "dividir_escenas":
        t, c = _buscar_clip(p, a.get("clip_id", ""))
        asset = A.get((c or {}).get("asset_id"))
        if not c or not asset:
            raise ValueError("Selecciona un clip de video")
        vel = float((c.get("speed") or {}).get("value", 1) or 1)
        cortes = [x for x in ctx.escenas(asset) if c["source_in"] + 0.3 < x < c["source_out"] - 0.3]
        actual = c
        for x in cortes:
            tt = c["timeline_start"] + (x - c["source_in"]) / vel
            if actual["timeline_start"] + 0.1 < tt < actual["timeline_end"] - 0.1:
                actual = dividir_clip(t, actual, tt)
        return f"{len(cortes)} escenas detectadas"
    raise ValueError(f"Operación desconocida: {op}")


def dividir_clip(t: dict, c: dict, tt: float) -> dict:
    vel = float((c.get("speed") or {}).get("value", 1) or 1)
    corte_src = c["source_in"] + (tt - c["timeline_start"]) * vel
    b = copy.deepcopy(c)
    b["id"] = uid("clip_")
    c["timeline_end"] = round(tt, 3)
    c["source_out"] = round(corte_src, 3)
    c["transition_out"] = {"type": "ninguna", "duration": 0.4}
    b["timeline_start"] = round(tt, 3)
    b["source_in"] = round(corte_src, 3)
    b["transition_in"] = {"type": "ninguna", "duration": 0.4}
    b["keyframes"] = {}
    t["clips"].insert(t["clips"].index(c) + 1, b)
    return b


ASPECTOS = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080), "4:5": (1080, 1350), "3:4": (1080, 1440),
            "21:9": (2520, 1080), "4:3": (1440, 1080), "2:3": (1080, 1620)}


def cambiar_aspecto(p: dict, asp: str) -> None:
    w, h = ASPECTOS.get(asp, (1080, 1920))
    p["canvas"].update({"width": w, "height": h, "aspect_ratio": asp})


def smart_editor(p: dict, ctx, objetivo: float = 0) -> str:
    """Smart Editor: analiza escenas + audio de todos los videos y arma el timeline con los mejores tramos,
    cortes al ritmo de la música (si hay) y transiciones."""
    videos = [x for x in p["assets"] if x["type"] in ("video", "image")]
    if not videos:
        raise ValueError("Sube primero tus clips sin editar (pestaña Medios)")
    mus = next((x for x in p["assets"] if x["type"] == "audio" and x.get("kind") == "music"), None) or \
        next((x for x in p["assets"] if x["type"] == "audio"), None)
    beats = ctx.beats(mus).get("beats", []) if mus else []
    largo_corte = 2.5
    if len(beats) > 4:
        intervalo = (beats[-1] - beats[0]) / max(len(beats) - 1, 1)
        largo_corte = max(1.0, intervalo * (4 if intervalo < 0.6 else 2))
    tv = pista(p, "video")
    tv["clips"] = []
    t = 0.0
    for v in videos:
        md = v.get("metadata") or {}
        if v["type"] == "image":
            tramos = [(0.0, largo_corte)]
        else:
            d = md.get("duration", 0)
            cortes = [0.0] + [x for x in ctx.escenas(v) if 0.5 < x < d - 0.5] + [d]
            tramos = []
            for a0, a1 in zip(cortes, cortes[1:]):
                if a1 - a0 < 0.6:
                    continue
                medio = (a0 + a1) / 2
                ini = max(a0, medio - largo_corte / 2)
                tramos.append((ini, min(a1, ini + largo_corte)))
            tramos = tramos[:6] or [(0.0, min(d, largo_corte * 2))]
        for a0, a1 in tramos:
            c = nuevo_clip(v, t, a1 - a0, source_in=round(a0, 3), source_out=round(a1, 3))
            c["transition_in"] = {"type": "fundido" if tv["clips"] else "ninguna", "duration": 0.25}
            if v["type"] == "image":
                c["keyframes"] = {"scale": [{"t": 0, "v": 1.0}, {"t": a1 - a0, "v": 1.12}]}
                c["fit"] = "cover"
            tv["clips"].append(c)
            t += a1 - a0
            if objetivo and t >= objetivo:
                break
        if objetivo and t >= objetivo:
            break
    if mus:
        aplicar_op(p, "agregar_musica", {"asset_id": mus["id"], "volumen": 0.5}, ctx)
        if beats:
            try:
                aplicar_op(p, "sincronizar_beats", {"cada": 2}, ctx)
            except ValueError:
                pass
    return f"Smart Editor: {len(tv['clips'])} tomas en {t:.0f} s" + (" al ritmo de la música" if beats else "")


def traducir_segmentos(segs: list[dict], idioma: str) -> list[dict]:
    if not ia_lista():
        raise RuntimeError("Traducir necesita la IA (Ajustes › IA)")
    from . import doblaje
    pal = [{"t": w["word"], "ini": w["start"], "fin": w["end"]} for s in segs for w in (s.get("words") or [])]
    if not pal:
        pal = [{"t": s["text"], "ini": s["start"], "fin": s["end"]} for s in segs]
    tr = doblaje.traducir_palabras(pal, idioma, modelo_claude())
    return palabras_a_segmentos(tr)


def palabras_a_segmentos(palabras: list[dict], max_pal: int = 7, max_dur: float = 3.2) -> list[dict]:
    segs, cur = [], []
    for w in sorted(palabras, key=lambda w: w["ini"]):
        if cur and (len(cur) >= max_pal or w["fin"] - cur[0]["ini"] > max_dur or w["ini"] - cur[-1]["fin"] > 0.7
                    or re.search(r"[.!?]$", cur[-1]["t"])):
            segs.append(cur)
            cur = []
        cur.append(w)
    if cur:
        segs.append(cur)
    return [{"id": uid("seg_"), "start": round(s[0]["ini"], 3), "end": round(s[-1]["fin"], 3),
             "text": " ".join(w["t"] for w in s),
             "words": [{"word": w["t"], "start": round(w["ini"], 3), "end": round(w["fin"], 3)} for w in s]} for s in segs]


def _t_srt(s: float, sep: str = ",") -> str:
    ms = int(round(s * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}{sep}{ms % 1000:03d}"


def exportar_subtitulos(p: dict, fmt: str) -> str:
    segs = (p.get("captions") or {}).get("segments", [])
    if fmt == "srt":
        return "\n".join(f"{i}\n{_t_srt(s['start'])} --> {_t_srt(s['end'])}\n{s['text']}\n" for i, s in enumerate(segs, 1))
    if fmt == "vtt":
        return "WEBVTT\n\n" + "\n".join(f"{_t_srt(s['start'], '.')} --> {_t_srt(s['end'], '.')}\n{s['text']}\n" for s in segs)
    return "\n".join(s["text"] for s in segs) + "\n"


# ====================================================================== VOZ: TTS y clonación
VOCES_EDGE = [
    ("es-MX-DaliaNeural", "Dalia · Español (México)"), ("es-MX-JorgeNeural", "Jorge · Español (México)"),
    ("es-ES-ElviraNeural", "Elvira · Español (España)"), ("es-ES-AlvaroNeural", "Álvaro · Español (España)"),
    ("es-US-PalomaNeural", "Paloma · Español (EE. UU.)"), ("es-US-AlonsoNeural", "Alonso · Español (EE. UU.)"),
    ("es-AR-ElenaNeural", "Elena · Español (Argentina)"), ("es-CO-SalomeNeural", "Salomé · Español (Colombia)"),
    ("es-DO-RamonaNeural", "Ramona · Español (Rep. Dominicana)"), ("es-DO-EmilioNeural", "Emilio · Español (Rep. Dominicana)"),
    ("en-US-JennyNeural", "Jenny · English (US)"), ("en-US-GuyNeural", "Guy · English (US)"),
    ("en-US-AriaNeural", "Aria · English (US)"), ("en-GB-SoniaNeural", "Sonia · English (UK)"),
    ("pt-BR-FranciscaNeural", "Francisca · Português (Brasil)"), ("pt-BR-AntonioNeural", "Antônio · Português (Brasil)"),
    ("fr-FR-DeniseNeural", "Denise · Français"), ("de-DE-KatjaNeural", "Katja · Deutsch"),
    ("it-IT-ElsaNeural", "Elsa · Italiano"), ("ja-JP-NanamiNeural", "Nanami · 日本語"), ("ko-KR-SunHiNeural", "SunHi · 한국어"),
    ("zh-CN-XiaoxiaoNeural", "Xiaoxiao · 中文"), ("ar-SA-ZariyahNeural", "Zariyah · العربية"), ("hi-IN-SwaraNeural", "Swara · हिन्दी"),
    ("ru-RU-SvetlanaNeural", "Svetlana · Русский"), ("tr-TR-EmelNeural", "Emel · Türkçe"), ("nl-NL-ColetteNeural", "Colette · Nederlands"),
    ("pl-PL-ZofiaNeural", "Zofia · Polski"), ("sv-SE-SofieNeural", "Sofie · Svenska"), ("id-ID-GadisNeural", "Gadis · Indonesia"),
]


def edge_disponible() -> bool:
    try:
        import edge_tts  # noqa: F401
        return True
    except ImportError:
        return False


def voces() -> dict:
    from . import doblaje
    propias = leer_json(P_VOCES, [])
    sistema = []
    if platform.system() == "Windows":
        try:
            r = subprocess.run(["powershell", "-NoProfile", "-Command",
                                "Add-Type -AssemblyName System.Speech;(New-Object System.Speech.Synthesis.SpeechSynthesizer)"
                                ".GetInstalledVoices()|%{$_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture}"],
                               capture_output=True, text=True, timeout=20)
            sistema = [{"id": f"sapi:{l.split('|')[0]}", "nombre": f"{l.split('|')[0]} ({l.split('|')[1]})", "motor": "sistema"}
                       for l in r.stdout.splitlines() if "|" in l]
        except (OSError, subprocess.TimeoutExpired):
            pass
    elif shutil.which("say"):
        sistema = [{"id": "say:", "nombre": "Voz del sistema (macOS)", "motor": "sistema"}]
    elif shutil.which("espeak-ng") or shutil.which("espeak"):
        sistema = [{"id": "espeak:es", "nombre": "eSpeak (español)", "motor": "sistema"}]
    edge = [{"id": f"edge:{v}", "nombre": n, "motor": "neuronal"} for v, n in VOCES_EDGE] if edge_disponible() else []
    return {"neuronales": edge, "sistema": sistema, "propias": propias, "edge_instalado": edge_disponible(),
            "elevenlabs": bool(doblaje.clave())}


def tts(texto: str, voz: str, destino: Path, velocidad: float = 1.0, tono: float = 0.0, emocion: str = "") -> Path:
    """Genera la voz en `destino` (.mp3 o .wav). Motores: edge (neuronal), eleven (voz clonada), sapi/say/espeak."""
    texto = texto.strip()[:5000]
    if not texto:
        raise ValueError("Escribe el texto a leer")
    motor, _, vid = voz.partition(":")
    if motor == "edge":
        import asyncio

        import edge_tts
        rate = f"{int(round((velocidad - 1) * 100)):+d}%"
        pitch = f"{int(round(tono * 10)):+d}Hz"
        com = edge_tts.Communicate(texto, vid or "es-MX-DaliaNeural", rate=rate, pitch=pitch)
        out = destino.with_suffix(".mp3")
        asyncio.run(com.save(str(out)))
        return out
    if motor == "eleven":
        from . import doblaje
        estab = {"alegre": 0.3, "serio": 0.75, "dramatico": 0.2, "calmado": 0.85}.get(emocion, 0.5)
        cuerpo = json.dumps({"text": texto, "model_id": "eleven_multilingual_v2",
                             "voice_settings": {"stability": estab, "similarity_boost": 0.8, "style": 0.4 if emocion else 0,
                                                "speed": max(0.7, min(1.2, velocidad))}}).encode()
        with doblaje._req("POST", f"/text-to-speech/{vid}", cuerpo, {"Content-Type": "application/json", "Accept": "audio/mpeg"}, 120) as r:
            out = destino.with_suffix(".mp3")
            out.write_bytes(r.read())
        return out
    out = destino.with_suffix(".wav")
    if motor == "sapi" and platform.system() == "Windows":
        fd, nombre_tf = tempfile.mkstemp(suffix=".txt")
        os.close(fd)
        tf = Path(nombre_tf)
        tf.write_text(texto, encoding="utf-8")
        rate = int(max(-10, min(10, round((velocidad - 1) * 10))))
        ps = (f"Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
              f"try{{$s.SelectVoice('{vid.replace(chr(39), '')}')}}catch{{}};$s.Rate={rate};"
              f"$s.SetOutputToWaveFile('{str(out).replace(chr(39), '')}');"
              f"$s.Speak([IO.File]::ReadAllText('{str(tf).replace(chr(39), '')}',[Text.Encoding]::UTF8));$s.Dispose()")
        subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, timeout=300)
        tf.unlink(missing_ok=True)
    elif shutil.which("say"):
        aiff = out.with_suffix(".aiff")
        subprocess.run(["say", "-r", str(int(180 * velocidad)), "-o", str(aiff), texto], timeout=300)
        subprocess.run([R.FFMPEG, "-y", "-v", "error", "-i", str(aiff), str(out)])
        aiff.unlink(missing_ok=True)
    elif shutil.which("espeak-ng") or shutil.which("espeak"):
        subprocess.run([shutil.which("espeak-ng") or shutil.which("espeak"), "-v", vid or "es", "-s",
                        str(int(165 * velocidad)), "-w", str(out), texto], timeout=300)
    if not out.exists() or out.stat().st_size < 1000:
        raise RuntimeError("No se pudo generar la voz. Instala las voces neuronales (botón «Instalar voces») o "
                           "agrega tu clave de ElevenLabs.")
    if abs(tono) > 0.05:
        f = 2 ** (tono / 12)
        tmp = out.with_name(out.stem + "-t.wav")
        subprocess.run([R.FFMPEG, "-y", "-v", "error", "-i", str(out), "-af",
                        f"asetrate=44100*{f:.4f},aresample=44100,{R._atempo(1 / f)}", str(tmp)])
        tmp.replace(out)
    return out


def instalar_voces() -> str:
    r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "edge-tts>=6.1"], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("No se pudieron instalar las voces: " + (r.stderr or r.stdout)[-300:])
    return "Voces neuronales instaladas (más de 300 voces en 70+ idiomas; necesitan internet)"


def clonar_voz(nombre: str, muestra: Path) -> dict:
    """Custom Voices: con ElevenLabs crea un clon real reutilizable; sin clave guarda la muestra como perfil."""
    from . import doblaje
    perfil = {"id": uid("voz_"), "nombre": nombre, "muestra": muestra.name, "creado": time.time(), "motor": "pendiente"}
    if doblaje.clave():
        lim = uuid.uuid4().hex
        cuerpo = (f'--{lim}\r\nContent-Disposition: form-data; name="name"\r\n\r\n{nombre}\r\n'
                  f'--{lim}\r\nContent-Disposition: form-data; name="files"; filename="{muestra.name}"\r\n'
                  f'Content-Type: audio/mpeg\r\n\r\n').encode() + muestra.read_bytes() + f"\r\n--{lim}--\r\n".encode()
        with doblaje._req("POST", "/voices/add", cuerpo, {"Content-Type": f"multipart/form-data; boundary={lim}"}, 120) as r:
            d = json.loads(r.read().decode())
        perfil.update(id=f"eleven:{d['voice_id']}", motor="elevenlabs")
    vs = leer_json(P_VOCES, [])
    vs.append(perfil)
    escribir_json(P_VOCES, vs)
    return perfil


# ====================================================================== EFECTOS DE SONIDO (generados con FFmpeg)
SFX = {
    "whoosh": "anoisesrc=d=0.8:c=pink:a=0.6,bandpass=f=1200:w=900,afade=t=in:d=0.35,afade=t=out:st=0.35:d=0.45,"
              "vibrato=f=3:d=0.4",
    "swoosh": "anoisesrc=d=0.5:c=white:a=0.5,highpass=f=1800,lowpass=f=7000,afade=t=in:d=0.15,afade=t=out:st=0.15:d=0.35",
    "pop": "sine=f=520:d=0.12,afade=t=out:st=0.02:d=0.1,volume=1.8",
    "ding": "sine=f=1318:d=1.2,afade=t=out:st=0.05:d=1.15,volume=0.9",
    "boom": "sine=f=55:d=1.2,afade=t=out:st=0.05:d=1.1,volume=3,lowpass=f=180",
    "click": "anoisesrc=d=0.03:c=white:a=0.9,highpass=f=2500",
    "riser": "sine=f=200:d=2,vibrato=f=6:d=0.3,afade=t=in:d=1.8,aeval='val(0)*(0.3+t/2)':c=same",
    "beep": "sine=f=1000:d=0.35,volume=0.6",
}


def generar_sfx(nombre: str, destino: Path) -> Path:
    f = SFX.get(nombre, SFX["whoosh"])
    R.media.run([R.FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i", f, "-ac", "2", "-ar", "48000", str(destino)], timeout=60)
    return destino


# ====================================================================== ROUTER DE MODELOS GENERATIVOS
PERFILES = {
    "video": [
        {"id": "cine", "nombre": "Cinematográfico / Narrativo", "estilo": "estilo Sora 2: atmósfera, movimiento fluido y continuidad",
         "proveedor": "openai", "modelo": "sora-2"},
        {"id": "rapido", "nombre": "Rápido / Dinámico", "estilo": "estilo Seedance 2.5 / 2.0 Mini: iteración ágil",
         "proveedor": "byteplus", "modelo": "seedance-1-0-lite-t2v-250428"},
        {"id": "fidelidad", "nombre": "Alta fidelidad", "estilo": "estilo Seedance 2.0: prompts detallados a video realista",
         "proveedor": "byteplus", "modelo": "seedance-1-0-pro-250528"},
        {"id": "dialogo", "nombre": "AI Dialogue Scene", "estilo": "personajes hablando con voz y lip-sync desde un guion",
         "proveedor": "openai", "modelo": "sora-2"},
    ],
    "imagen": [
        {"id": "detalle", "nombre": "Detalle y precisión", "estilo": "estilo GPT Image: composiciones nítidas y tipografía precisa",
         "proveedor": "openai", "modelo": "gpt-image-1"},
        {"id": "artistico", "nombre": "Estilizado / Artístico", "estilo": "estilo Seedream 5.0 / Pro: arte y estilos",
         "proveedor": "byteplus", "modelo": "seedream-4-0-250828"},
        {"id": "consistente", "nombre": "Edición consistente", "estilo": "estilo Seedream 5.5: edición localizada preservando identidad",
         "proveedor": "byteplus", "modelo": "seedream-4-0-250828"},
    ],
}
PROVEEDORES = {
    "openai": {"nombre": "OpenAI (Sora / GPT Image)", "base": "https://api.openai.com/v1", "secreto": "openai_api_key"},
    "byteplus": {"nombre": "BytePlus ModelArk (Seedance / Seedream)", "base": "https://ark.ap-southeast.bytepluses.com/api/v3",
                 "secreto": "byteplus_api_key"},
    "compatible": {"nombre": "Otra API compatible con OpenAI", "base": "", "secreto": "compat_api_key"},
}


def config_ia() -> dict:
    cfg = leer_json(P_IA_CFG, {}) or {}
    perfiles = copy.deepcopy(PERFILES)
    for tipo in perfiles:
        for pf in perfiles[tipo]:
            pf.update((cfg.get("perfiles") or {}).get(pf["id"], {}))
    provs = {}
    for k, v in PROVEEDORES.items():
        c = (cfg.get("proveedores") or {}).get(k, {})
        provs[k] = {"nombre": v["nombre"], "base": c.get("base") or v["base"], "clave": bool(secreto(v["secreto"]))}
    return {"perfiles": perfiles, "proveedores": provs, "activo": cfg.get("activo", {"video": "cine", "imagen": "detalle"})}


def guardar_config_ia(d: dict) -> dict:
    cfg = leer_json(P_IA_CFG, {}) or {}
    for k, v in (d.get("proveedores") or {}).items():
        if k not in PROVEEDORES:
            continue
        if "clave" in v and isinstance(v["clave"], str):
            guardar_secreto(PROVEEDORES[k]["secreto"], v["clave"].strip())
        if v.get("base") is not None:
            cfg.setdefault("proveedores", {}).setdefault(k, {})["base"] = str(v["base"]).strip()
    for pid_, v in (d.get("perfiles") or {}).items():
        cfg.setdefault("perfiles", {})[pid_] = {k: v[k] for k in ("proveedor", "modelo") if k in v}
    if d.get("activo"):
        cfg["activo"] = {**cfg.get("activo", {}), **d["activo"]}
    escribir_json(P_IA_CFG, cfg)
    return config_ia()


def _http(metodo: str, url: str, clave: str, cuerpo=None, tipo="application/json", timeout=180) -> bytes:
    datos = json.dumps(cuerpo).encode() if isinstance(cuerpo, (dict, list)) else cuerpo
    req = urllib.request.Request(url, data=datos, method=metodo, headers={
        "Authorization": f"Bearer {clave}", "User-Agent": "CliporaStudio/3", **({"Content-Type": tipo} if datos else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        det = e.read().decode("utf-8", "ignore")[:400]
        if e.code == 401:
            raise RuntimeError("El proveedor rechazó la clave (401). Revísala en AI Studio › Proveedores.") from e
        raise RuntimeError(f"El proveedor respondió {e.code}: {det}") from e
    except OSError as e:
        raise RuntimeError(f"Sin conexión con el proveedor: {e}") from e


def _descargar(url: str, destino: Path) -> Path:
    req = urllib.request.Request(url, headers={"User-Agent": "CliporaStudio/3"})
    with urllib.request.urlopen(req, timeout=300) as r, destino.open("wb") as f:
        while b := r.read(1 << 20):
            f.write(b)
    return destino


TAM_IMG = {"9:16": "1024x1536", "16:9": "1536x1024", "1:1": "1024x1024", "4:5": "1024x1536"}
TAM_VID = {"9:16": "720x1280", "16:9": "1280x720", "1:1": "720x1280"}


def generar(tipo: str, perfil_id: str, prompt: str, destino_dir: Path, opciones: dict, j: dict) -> dict:
    """Strategy Pattern: elige el adaptador según el perfil. Devuelve {archivo, tipo, seed}."""
    cfg = config_ia()
    pf = next((x for x in cfg["perfiles"][tipo] if x["id"] == perfil_id), cfg["perfiles"][tipo][0])
    prov = pf["proveedor"]
    clave = secreto(PROVEEDORES[prov]["secreto"])
    if not clave:
        raise RuntimeError(f"Falta la clave de {PROVEEDORES[prov]['nombre']}. Agrégala en AI Studio › Proveedores "
                           "(se guarda solo en tu equipo).")
    base = cfg["proveedores"][prov]["base"].rstrip("/")
    seed = int(opciones.get("seed") or int(time.time()) % 2_000_000_000)
    asp = opciones.get("aspecto", "9:16")
    estilo = pf.get("estilo", "")
    if tipo == "imagen":
        destino = destino_dir / f"ia-{uid()}.png"
        if prov in ("openai", "compatible"):
            ref = opciones.get("imagen_ref")
            if ref and Path(ref).exists():
                lim = uuid.uuid4().hex
                partes = [f'--{lim}\r\nContent-Disposition: form-data; name="model"\r\n\r\n{pf["modelo"]}\r\n',
                          f'--{lim}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\n{prompt}\r\n',
                          f'--{lim}\r\nContent-Disposition: form-data; name="size"\r\n\r\n{TAM_IMG.get(asp, "1024x1024")}\r\n']
                cuerpo = "".join(partes).encode() + (
                    f'--{lim}\r\nContent-Disposition: form-data; name="image"; filename="ref.png"\r\nContent-Type: image/png\r\n\r\n'
                ).encode() + Path(ref).read_bytes() + b"\r\n"
                if opciones.get("mascara") and Path(opciones["mascara"]).exists():
                    cuerpo += (f'--{lim}\r\nContent-Disposition: form-data; name="mask"; filename="mask.png"\r\n'
                               "Content-Type: image/png\r\n\r\n").encode() + Path(opciones["mascara"]).read_bytes() + b"\r\n"
                cuerpo += f"--{lim}--\r\n".encode()
                r = json.loads(_http("POST", f"{base}/images/edits", clave, cuerpo, f"multipart/form-data; boundary={lim}"))
            else:
                r = json.loads(_http("POST", f"{base}/images/generations", clave,
                                     {"model": pf["modelo"], "prompt": prompt, "size": TAM_IMG.get(asp, "1024x1024"), "n": 1}))
            d = r["data"][0]
            if d.get("b64_json"):
                destino.write_bytes(base64.b64decode(d["b64_json"]))
            else:
                _descargar(d["url"], destino)
        else:  # byteplus seedream
            cuerpo = {"model": pf["modelo"], "prompt": prompt, "size": TAM_IMG.get(asp, "1024x1024").replace("x", "x"),
                      "seed": seed, "response_format": "url", "watermark": False}
            ref = opciones.get("imagen_ref")
            if ref and Path(ref).exists():
                cuerpo["image"] = "data:image/png;base64," + base64.b64encode(Path(ref).read_bytes()).decode()
            r = json.loads(_http("POST", f"{base}/images/generations", clave, cuerpo))
            _descargar(r["data"][0]["url"], destino)
        return {"archivo": destino, "tipo": "image", "seed": seed, "modelo": pf["modelo"], "estilo": estilo}
    # ---------------- video
    destino = destino_dir / f"ia-{uid()}.mp4"
    dur = int(opciones.get("duracion", 8))
    if perfil_id == "dialogo" and opciones.get("guion"):
        prompt = (prompt + "\n\nDiálogo (con voces y labios sincronizados):\n" + opciones["guion"]).strip()
    if prov in ("openai", "compatible"):
        ref = opciones.get("imagen_ref")
        if ref and Path(ref).exists():
            lim = uuid.uuid4().hex
            cuerpo = "".join(f'--{lim}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in
                             {"model": pf["modelo"], "prompt": prompt, "seconds": str(dur), "size": TAM_VID.get(asp, "720x1280")}.items()).encode()
            cuerpo += (f'--{lim}\r\nContent-Disposition: form-data; name="input_reference"; filename="ref.png"\r\n'
                       "Content-Type: image/png\r\n\r\n").encode() + Path(ref).read_bytes() + f"\r\n--{lim}--\r\n".encode()
            r = json.loads(_http("POST", f"{base}/videos", clave, cuerpo, f"multipart/form-data; boundary={lim}"))
        else:
            r = json.loads(_http("POST", f"{base}/videos", clave, {"model": pf["modelo"], "prompt": prompt,
                                                                   "seconds": str(dur), "size": TAM_VID.get(asp, "720x1280")}))
        vid = r["id"]
        t0 = time.time()
        while True:
            if j.get("estado") == "cancelado":
                raise RuntimeError("Cancelado")
            s = json.loads(_http("GET", f"{base}/videos/{vid}", clave))
            j["progreso"] = float(s.get("progress") or min(95, (time.time() - t0) / 3))
            j["mensaje"] = f"Generando video… {j['progreso']:.0f}%"
            if s.get("status") == "completed":
                break
            if s.get("status") in ("failed", "cancelled"):
                raise RuntimeError("El modelo no pudo generar el video: " + str(s.get("error") or "")[:200])
            if time.time() - t0 > 1800:
                raise RuntimeError("El video tardó demasiado")
            time.sleep(6)
        destino.write_bytes(_http("GET", f"{base}/videos/{vid}/content", clave, timeout=600))
    else:  # byteplus seedance
        contenido = [{"type": "text", "text": f"{prompt} --ratio {asp} --duration {dur} --seed {seed}"}]
        ref = opciones.get("imagen_ref")
        if ref and Path(ref).exists():
            contenido.append({"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(Path(ref).read_bytes()).decode()}})
        r = json.loads(_http("POST", f"{base}/contents/generations/tasks", clave, {"model": pf["modelo"], "content": contenido}))
        tid = r["id"]
        t0 = time.time()
        while True:
            if j.get("estado") == "cancelado":
                raise RuntimeError("Cancelado")
            s = json.loads(_http("GET", f"{base}/contents/generations/tasks/{tid}", clave))
            st = s.get("status")
            j["progreso"] = min(95, (time.time() - t0) / 2)
            j["mensaje"] = f"Generando video… ({st})"
            if st == "succeeded":
                _descargar((s.get("content") or {}).get("video_url"), destino)
                break
            if st in ("failed", "cancelled"):
                raise RuntimeError("El modelo no pudo generar el video: " + str(s.get("error") or "")[:200])
            if time.time() - t0 > 1800:
                raise RuntimeError("El video tardó demasiado")
            time.sleep(6)
    return {"archivo": destino, "tipo": "video", "seed": seed, "modelo": pf["modelo"], "estilo": estilo}


def historial_ia(nuevo: dict | None = None) -> list[dict]:
    h = leer_json(P_IA_HIST, []) or []
    if nuevo:
        h = ([nuevo] + h)[:300]
        escribir_json(P_IA_HIST, h)
    return h


# ====================================================================== IMAGEN LOCAL (OpenCV)
def _cv():
    import cv2
    import numpy as np
    return cv2, np


def leer_img(ruta: Path):
    cv2, np = _cv()
    img = cv2.imdecode(np.fromfile(str(ruta), np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError("No se pudo leer la imagen")
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGRA)
    elif img.shape[2] == 3:
        img = cv2.cvtColor(img, cv2.COLOR_BGR2BGRA)
    return img


def guardar_img(img, destino: Path) -> Path:
    cv2, _ = _cv()
    ok, buf = cv2.imencode(destino.suffix or ".png", img)
    if not ok:
        raise RuntimeError("No se pudo guardar la imagen")
    destino.write_bytes(buf.tobytes())
    return destino


def rembg_disponible() -> bool:
    try:
        import rembg  # noqa: F401
        return True
    except ImportError:
        return False


def quitar_fondo(ruta: Path, destino: Path) -> dict:
    """Background Remover / PNG transparente. Con rembg (U²-Net/BiRefNet) si está instalado; si no, GrabCut
    de OpenCV con el sujeto centrado (+ fondo liso por color de las esquinas)."""
    cv2, np = _cv()
    if rembg_disponible():
        from rembg import remove
        destino.write_bytes(remove(ruta.read_bytes()))
        return {"metodo": "rembg"}
    img = leer_img(ruta)
    bgr = img[:, :, :3].copy()
    h, w = bgr.shape[:2]
    k = max(2, min(h, w) // 40)
    esquinas = np.concatenate([bgr[:k, :k].reshape(-1, 3), bgr[:k, -k:].reshape(-1, 3), bgr[-k:, :k].reshape(-1, 3),
                               bgr[-k:, -k:].reshape(-1, 3)]).astype(np.float32)
    fondo = np.median(esquinas, axis=0)
    if float(np.abs(esquinas - fondo).mean()) < 16:
        dist = np.linalg.norm(bgr.astype(np.float32) - fondo, axis=2)
        img[:, :, 3] = np.clip((dist - 20) * (255 / 40), 0, 255).astype(np.uint8)
        guardar_img(img, destino)
        return {"metodo": "fondo liso"}
    esc = min(1.0, 800 / max(h, w))
    peq = cv2.resize(bgr, (int(w * esc), int(h * esc)))
    mask = np.zeros(peq.shape[:2], np.uint8)
    ph, pw = mask.shape
    rect = (int(pw * 0.06), int(ph * 0.04), int(pw * 0.88), int(ph * 0.94))
    caras = R.media.caras_yunet(peq)
    bg, fg = np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64)
    cv2.grabCut(peq, mask, rect, bg, fg, 5, cv2.GC_INIT_WITH_RECT)
    for (x, y, cw, ch) in caras:             # las caras siempre son sujeto
        mask[max(0, y):y + ch, max(0, x):x + cw] = cv2.GC_FGD
    if caras:
        cv2.grabCut(peq, mask, None, bg, fg, 3, cv2.GC_INIT_WITH_MASK)
    m = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    m = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR)
    m = cv2.GaussianBlur(m, (7, 7), 0)
    img[:, :, 3] = np.minimum(img[:, :, 3], m)
    guardar_img(img, destino)
    return {"metodo": "grabcut"}


def recorte_rostro(ruta: Path, destino: Path) -> dict:
    """Face Cutout: rostro principal recortado en óvalo con borde suave y fondo transparente."""
    cv2, np = _cv()
    img = leer_img(ruta)
    caras = R.media.caras_yunet(img[:, :, :3].copy())
    if not caras:
        raise ValueError("No se encontró ningún rostro en la imagen")
    x, y, w, h = max(caras, key=lambda c: c[2] * c[3])
    cx, cy = x + w // 2, y + h // 2
    ax, ay = int(w * 0.75), int(h * 0.95)
    H, W = img.shape[:2]
    m = np.zeros((H, W), np.uint8)
    cv2.ellipse(m, (cx, cy - int(h * 0.05)), (ax, ay), 0, 0, 360, 255, -1)
    m = cv2.GaussianBlur(m, (0, 0), max(2, w // 30))
    img[:, :, 3] = np.minimum(img[:, :, 3], m)
    x0, y0, x1, y1 = max(0, cx - ax), max(0, cy - ay - int(h * 0.05)), min(W, cx + ax), min(H, cy + ay)
    guardar_img(img[y0:y1, x0:x1], destino)
    return {"caras": len(caras)}


def inpaint(ruta: Path, mascara: Path | None, destino: Path, modo: str = "pincel") -> dict:
    """AI Inpainting local: reconstruye las zonas marcadas (pincel), o detecta solo los textos / las personas."""
    cv2, np = _cv()
    img = leer_img(ruta)
    bgr = img[:, :, :3].copy()
    H, W = bgr.shape[:2]
    if modo == "textos":
        g = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        grad = cv2.morphologyEx(g, cv2.MORPH_GRADIENT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
        _, bw = cv2.threshold(grad, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
        con = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (max(9, W // 60), 1)))
        cnts, _ = cv2.findContours(con, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        m = np.zeros((H, W), np.uint8)
        n = 0
        for c in cnts:
            x, y, w, h = cv2.boundingRect(c)
            r = cv2.countNonZero(bw[y:y + h, x:x + w]) / max(w * h, 1)
            if w > h * 1.8 and 8 < h < H * 0.12 and r > 0.3 and w < W * 0.95:
                cv2.rectangle(m, (x - 3, y - 3), (x + w + 3, y + h + 3), 255, -1)
                n += 1
        if not n:
            raise ValueError("No se detectaron textos; márcalos con el pincel")
    elif modo == "personas":
        hog = cv2.HOGDescriptor()
        hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
        esc = min(1.0, 900 / max(H, W))
        rects, _ = hog.detectMultiScale(cv2.resize(bgr, (int(W * esc), int(H * esc))), winStride=(8, 8), scale=1.05)
        m = np.zeros((H, W), np.uint8)
        for (x, y, w, h) in rects:
            cv2.rectangle(m, (int(x / esc), int(y / esc)), (int((x + w) / esc), int((y + h) / esc)), 255, -1)
        for (x, y, w, h) in R.media.caras_yunet(bgr):
            cv2.rectangle(m, (x - w // 2, y - h // 3), (x + w + w // 2, min(H, y + h * 7)), 255, -1)
        if not m.any():
            raise ValueError("No se detectaron personas; márcalas con el pincel")
    else:
        if not mascara:
            raise ValueError("Pinta sobre lo que quieres borrar")
        mk = leer_img(mascara)
        mk = cv2.resize(mk, (W, H))
        m = np.where((mk[:, :, 3] > 20) & (mk[:, :, :3].max(axis=2) > 20), 255, 0).astype(np.uint8)
    m = cv2.dilate(m, np.ones((7, 7), np.uint8))
    res = cv2.inpaint(bgr, m, max(3, min(W, H) // 150), cv2.INPAINT_TELEA)
    out = cv2.cvtColor(res, cv2.COLOR_BGR2BGRA)
    out[:, :, 3] = img[:, :, 3]
    guardar_img(out, destino)
    return {"pixeles": int(cv2.countNonZero(m))}


def mejorar_imagen(ruta: Path, destino: Path, factor: int = 1) -> dict:
    """Image Enhancer / Upscaler local: reduce ruido, recupera contraste (CLAHE), nitidez y escala ×2 / ×4."""
    cv2, np = _cv()
    img = leer_img(ruta)
    bgr, a = img[:, :, :3], img[:, :, 3]
    bgr = cv2.fastNlMeansDenoisingColored(bgr, None, 3, 3, 7, 15)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    lab[:, :, 0] = cv2.createCLAHE(clipLimit=1.6, tileGridSize=(8, 8)).apply(lab[:, :, 0])
    bgr = cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)
    if factor > 1:
        H, W = bgr.shape[:2]
        f = factor
        if max(H, W) * f > 8192:
            f = 8192 / max(H, W)
        bgr = cv2.resize(bgr, (int(W * f), int(H * f)), interpolation=cv2.INTER_LANCZOS4)
        a = cv2.resize(a, (int(W * f), int(H * f)), interpolation=cv2.INTER_LINEAR)
    blur = cv2.GaussianBlur(bgr, (0, 0), 1.2)
    bgr = cv2.addWeighted(bgr, 1.45, blur, -0.45, 0)
    out = cv2.cvtColor(bgr, cv2.COLOR_BGR2BGRA)
    out[:, :, 3] = a
    guardar_img(out, destino)
    return {"ancho": out.shape[1], "alto": out.shape[0]}


def quitar_fondo_video(fuente: Path, destino: Path, j: dict, fps: float, total: float) -> Path:
    """Background Remover de video con IA (rembg cuadro por cuadro) → MOV con canal alfa (ProRes 4444)."""
    if not rembg_disponible():
        raise RuntimeError("Para quitar el fondo de un video con IA instala el motor (AI Tools › «Instalar quitar fondo»). "
                           "También puedes usar Chroma Key en el inspector si el fondo es verde/azul.")
    import numpy as np
    from rembg import new_session, remove
    ses = new_session("u2net_human_seg")
    info = R.media.probe(fuente)
    W, H = info["ancho"], info["alto"]
    if max(W, H) > 1280:
        k = 1280 / max(W, H)
        W, H = int(W * k) // 2 * 2, int(H * k) // 2 * 2
    lee = subprocess.Popen([R.FFMPEG, "-v", "error", "-i", str(fuente), "-vf", f"scale={W}:{H}", "-f", "rawvideo",
                            "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    esc = subprocess.Popen([R.FFMPEG, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}",
                            "-r", f"{fps:.3f}", "-i", "-", "-i", str(fuente), "-map", "0:v", "-map", "1:a?",
                            "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-c:a", "pcm_s16le",
                            str(destino)], stdin=subprocess.PIPE)
    n, tot = 0, max(1, int(total * fps))
    tam = W * H * 3
    while True:
        b = lee.stdout.read(tam)
        if len(b) < tam or j.get("estado") == "cancelado":
            break
        fr = np.frombuffer(b, np.uint8).reshape(H, W, 3)
        m = remove(fr, session=ses, only_mask=True)
        rgba = np.dstack([fr, np.asarray(m).reshape(H, W)])
        esc.stdin.write(rgba.tobytes())
        n += 1
        j["progreso"] = round(min(99, n * 100 / tot), 1)
        j["mensaje"] = f"Quitando el fondo… cuadro {n}/{tot}"
    esc.stdin.close()
    esc.wait()
    lee.kill()
    return destino


def instalar_rembg() -> str:
    r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "rembg[cpu]>=2.0.50"], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("No se pudo instalar: " + (r.stderr or r.stdout)[-300:])
    return "Motor de IA para quitar fondos instalado"


# ====================================================================== SMART INSIGHT
def insight() -> dict:
    return leer_json(P_INSIGHT, {"ideas": []}) or {"ideas": []}


def guardar_insight(d: dict) -> dict:
    escribir_json(P_INSIGHT, {"ideas": d.get("ideas", [])[:2000]})
    return insight()


def generar_guion(idea: str, plataforma: str, duracion: int, tono: str) -> dict:
    if ia_lista():
        esquema = {"type": "object", "properties": {
            "titulo": {"type": "string"}, "ganchos": {"type": "array", "items": {"type": "string"}},
            "escenas": {"type": "array", "items": {"type": "object", "properties": {
                "tiempo": {"type": "string"}, "visual": {"type": "string"}, "voz": {"type": "string"},
                "texto_pantalla": {"type": "string"}}, "required": ["tiempo", "visual", "voz", "texto_pantalla"],
                "additionalProperties": False}},
            "musica": {"type": "string"}, "cta": {"type": "string"},
            "hashtags": {"type": "array", "items": {"type": "string"}},
            "analisis_gancho": {"type": "string"}},
            "required": ["titulo", "ganchos", "escenas", "musica", "cta", "hashtags", "analisis_gancho"],
            "additionalProperties": False}
        return {**_claude_json(
            "Eres guionista de videos cortos virales. Escribe guiones concretos, con un gancho fuerte en los primeros "
            "3 segundos, ritmo rápido y un llamado a la acción. Responde en español.",
            f"Idea: {idea}\nPlataforma: {plataforma}\nDuración: {duracion} s\nTono: {tono}", esquema), "ia": True}
    n = max(3, min(8, duracion // 8))
    return {"ia": False, "titulo": idea[:60], "ganchos": [f"Nadie te cuenta esto sobre {idea}…", f"3 segundos para cambiar cómo ves {idea}",
                                                         f"¿Sabías esto de {idea}?"],
            "escenas": [{"tiempo": f"{i * duracion // n}-{(i + 1) * duracion // n} s",
                         "visual": "Primer plano a cámara" if i == 0 else "B-roll / demostración" if i < n - 1 else "Cierre a cámara",
                         "voz": "Gancho: plantea el problema" if i == 0 else f"Punto {i}" if i < n - 1 else "Llamado a la acción",
                         "texto_pantalla": "" if i else "👀"} for i in range(n)],
            "musica": "Tendencia con ritmo marcado (100-128 BPM)", "cta": "Sígueme para la parte 2",
            "hashtags": ["#" + re.sub(r"\W", "", idea.split()[0] if idea.split() else "video"), "#parati", "#viral"],
            "analisis_gancho": "Sin IA: activa la IA en Ajustes › IA para análisis de ganchos."}


# ====================================================================== PLANTILLAS
def _tpl(id_, nombre, cats, aspecto, fondo, textos, slots=1, dur_slot=3.0, transicion="fundido", efecto=None, sub=None):
    return {"id": id_, "nombre": nombre, "categorias": cats, "aspecto": aspecto, "fondo": fondo, "textos": textos,
            "slots": slots, "dur_slot": dur_slot, "transicion": transicion, "efecto": efecto, "subtitulos": sub}


PLANTILLAS = [
    _tpl("producto-hero", "Producto en primer plano", ["uso:Product Visuals", "rol:Ad creative"], "9:16", "#0B0B10",
         [("NUEVO", 0, 2, -620, "#FFD52E", "pop"), ("{{producto}}", 0.4, 4, 520, "#FFFFFF", "deslizar"), ("Cómpralo hoy 👉", 9, 3, 700, "#FF3D6E", "rebote")], 4, 3),
    _tpl("anuncio-oferta", "Oferta relámpago", ["uso:Ad Campaigns", "rol:Marketing content", "ocasion:Black Friday"], "9:16", "#000000",
         [("-50%", 0, 3, -500, "#FF2D2D", "pop"), ("SOLO HOY", 0.5, 3, -300, "#FFFFFF", "rebote"), ("{{marca}}", 9, 3, 650, "#FFD52E", "fundido")], 4, 3, "zoom", "flash"),
    _tpl("black-friday", "Black Friday", ["ocasion:Black Friday", "uso:Ad Campaigns"], "9:16", "#000000",
         [("BLACK FRIDAY", 0, 3, -560, "#FFFFFF", "pop"), ("Hasta 70% OFF", 1, 4, -360, "#FFD52E", "rebote"), ("Link en bio", 10, 3, 700, "#FFFFFF", "fundido")], 5, 2.4, "negro", "vhs"),
    _tpl("tutorial-pasos", "Tutorial en 3 pasos", ["uso:Tutorials", "rol:Social media videos"], "9:16", "#101418",
         [("Cómo {{tema}}", 0, 3, -620, "#FFFFFF", "pop"), ("Paso 1", 3, 3, -620, "#7CFF3A", "deslizar"), ("Paso 2", 6, 3, -620, "#7CFF3A", "deslizar"), ("Paso 3", 9, 3, -620, "#7CFF3A", "deslizar")], 4, 3, "deslizar_izq", None, "pop-verde"),
    _tpl("tendencia-pov", "POV tendencia", ["uso:Social Trends", "rol:Social media videos"], "9:16", "#000000",
         [("POV: {{situacion}}", 0, 4, -640, "#FFFFFF", "maquina")], 3, 3.5, "zoom"),
    _tpl("marca-intro", "Intro de marca", ["uso:Brand Assets", "rol:Brand content", "rol:Logo design"], "16:9", "#111111",
         [("{{marca}}", 0.3, 3, 0, "#FFFFFF", "pop"), ("{{eslogan}}", 1.2, 2.5, 140, "#FF8A1F", "fundido")], 1, 4, "fundido", "vineta"),
    _tpl("motion-titulo", "Título en movimiento", ["uso:Motion Graphics"], "16:9", "#0D0A0C",
         [("{{titulo}}", 0, 3, -60, "#FFFFFF", "deslizar"), ("{{subtitulo}}", 0.6, 2.5, 80, "#FFD52E", "fundido")], 0, 3),
    _tpl("estudio-proyecto", "Showcase de proyecto", ["uso:Studio Projects", "rol:Brand content"], "16:9", "#0B0B10",
         [("{{proyecto}}", 0, 3, -380, "#FFFFFF", "pop"), ("Antes / Después", 6, 3, 380, "#FFFFFF", "fundido")], 4, 3, "deslizar_izq"),
    _tpl("lifestyle-vlog", "Vlog lifestyle", ["rol:Lifestyle videos", "uso:Social Trends"], "9:16", "#F4EDE4",
         [("un día conmigo ☀️", 0, 3, -600, "#FFFFFF", "maquina")], 6, 2.2, "fundido", None, "minimal"),
    _tpl("poster-evento", "Póster de evento", ["rol:Poster design", "rol:Marketing content"], "4:5", "#1B0B2E",
         [("{{evento}}", 0, 6, -300, "#FFFFFF", "pop"), ("{{fecha}}", 0.5, 5.5, 120, "#FF71CE", "fundido"), ("Entradas ya", 1, 5, 420, "#01CDFE", "rebote")], 1, 6),
    _tpl("cumple", "Feliz cumpleaños", ["ocasion:Birthdays"], "9:16", "#FF71CE",
         [("¡FELIZ CUMPLE!", 0, 4, -560, "#FFFFFF", "rebote"), ("{{nombre}} 🎂", 0.8, 4, -380, "#FFE81A", "pop"), ("Te queremos 💖", 10, 3, 600, "#FFFFFF", "fundido")], 5, 2.6, "zoom", None),
    _tpl("boda", "Boda elegante", ["ocasion:Weddings"], "16:9", "#F5EFE6",
         [("{{novia}} & {{novio}}", 0, 5, 0, "#FFFFFF", "fundido"), ("{{fecha}}", 1, 4, 120, "#E8B44A", "fundido")], 6, 3.5, "blanco"),
    _tpl("aniversario", "Aniversario", ["ocasion:Anniversaries"], "9:16", "#2A0A12",
         [("{{años}} años juntos", 0, 4, -560, "#FFFFFF", "maquina"), ("❤️", 1, 3, -380, "#FF3D6E", "pop")], 6, 3, "fundido", "vineta"),
    _tpl("navidad", "Navidad", ["ocasion:Holidays"], "9:16", "#0B3D2E",
         [("¡Feliz Navidad!", 0, 4, -560, "#FFFFFF", "rebote"), ("🎄✨", 0.6, 3.5, -380, "#FFD52E", "pop")], 5, 2.8, "zoom", "grano"),
    _tpl("anio-nuevo", "Año nuevo", ["ocasion:Holidays"], "9:16", "#000000",
         [("3", 0, 1, 0, "#FFFFFF", "pop"), ("2", 1, 1, 0, "#FFFFFF", "pop"), ("1", 2, 1, 0, "#FFFFFF", "pop"), ("¡FELIZ AÑO NUEVO!", 3, 4, 0, "#FFD52E", "rebote")], 4, 2.5, "blanco", "flash"),
    _tpl("logo-reveal", "Revelado de logo", ["rol:Logo design", "uso:Brand Assets", "uso:Motion Graphics"], "1:1", "#000000",
         [("{{marca}}", 0.5, 3, 0, "#FFFFFF", "pop")], 1, 4, "zoom", "flash"),
    _tpl("podcast-clip", "Clip de podcast", ["rol:Social media videos", "uso:Social Trends"], "9:16", "#0D0A0C",
         [("{{invitado}}", 0, 3, -720, "#FFFFFF", "deslizar")], 1, 30, "ninguna", None, "podcast-bold"),
    _tpl("meme", "Meme clásico", ["rol:Social media videos", "uso:Social Trends"], "1:1", "#000000",
         [("{{arriba}}", 0, 6, -420, "#FFFFFF", "ninguna"), ("{{abajo}}", 0, 6, 420, "#FFFFFF", "ninguna")], 1, 6, "ninguna"),
    _tpl("antes-despues", "Antes y después", ["uso:Product Visuals", "rol:Ad creative"], "9:16", "#000000",
         [("ANTES", 0, 3, -700, "#FFFFFF", "pop"), ("DESPUÉS", 3, 3, -700, "#7CFF3A", "pop")], 2, 3, "deslizar_izq"),
    _tpl("testimonio", "Testimonio de cliente", ["rol:Marketing content", "uso:Ad Campaigns"], "4:5", "#111111",
         [("“{{frase}}”", 0, 6, 380, "#FFFFFF", "maquina"), ("— {{cliente}}", 2, 4, 500, "#FF8A1F", "fundido")], 1, 8, "fundido", None, "caja-negra"),
    _tpl("receta", "Receta rápida", ["uso:Tutorials", "rol:Lifestyle videos"], "9:16", "#1A1205",
         [("{{plato}} en 60 s", 0, 3, -620, "#FFFFFF", "pop"), ("Ingredientes", 3, 3, -620, "#FFC21A", "deslizar")], 6, 2.5, "zoom", None, "karaoke-oro"),
    _tpl("inmobiliaria", "Tour de propiedad", ["rol:Marketing content", "uso:Product Visuals"], "16:9", "#0B0B10",
         [("{{direccion}}", 0, 4, 380, "#FFFFFF", "deslizar"), ("{{precio}}", 0.6, 3.5, 460, "#E8B44A", "fundido")], 6, 3, "fundido"),
]


def plantillas() -> list[dict]:
    out = []
    for t in PLANTILLAS:
        placeholders = sorted(set(re.findall(r"\{\{(\w+)\}\}", " ".join(x[0] for x in t["textos"]))))
        out.append({**t, "placeholders": placeholders,
                    "duracion": max([x[1] + x[2] for x in t["textos"]] + [t["slots"] * t["dur_slot"]])})
    return out


def aplicar_plantilla(p: dict, tid: str, valores: dict) -> dict:
    t = next((x for x in PLANTILLAS if x["id"] == tid), None)
    if not t:
        raise ValueError("Plantilla no encontrada")
    cambiar_aspecto(p, t["aspecto"])
    p["canvas"]["background_color"] = t["fondo"]
    tv = pista(p, "video")
    for i in range(t["slots"]):
        c = nuevo_clip(None, i * t["dur_slot"], t["dur_slot"], placeholder=True, fit="cover")
        c["transition_in"] = {"type": t["transicion"] if i else "ninguna", "duration": 0.35}
        tv["clips"].append(c)
    tt = pista(p, "text")
    k = p["canvas"]["height"] / 1920
    for (texto, ini, dur, y, color, anim) in t["textos"]:
        txt = re.sub(r"\{\{(\w+)\}\}", lambda m: str(valores.get(m.group(1)) or m.group(1).upper()), texto)
        tt["clips"].append(clip_texto(txt, ini, dur, y=y * k, color=color, animacion=anim, tam=96 if len(txt) < 14 else 72))
    if t.get("efecto"):
        tf = pista(p, "effect")
        c = nuevo_clip(None, 0, 0.6 if t["efecto"] == "flash" else max(3, t["slots"] * t["dur_slot"]))
        c["effect"] = {"name": t["efecto"], "intensity": 0.5}
        tf["clips"].append(c)
    if t.get("subtitulos"):
        p["captions"] = {**(p.get("captions") or {}), "template_id": t["subtitulos"], "segments": (p.get("captions") or {}).get("segments", [])}
    p["template_id"] = tid
    return p


__all__ = ["editpilot", "aplicar_op", "interpretar_local", "OPS", "voces", "tts", "instalar_voces", "clonar_voz",
           "generar_sfx", "SFX", "config_ia", "guardar_config_ia", "generar", "historial_ia", "quitar_fondo",
           "recorte_rostro", "inpaint", "mejorar_imagen", "quitar_fondo_video", "instalar_rembg", "insight",
           "guardar_insight", "generar_guion", "plantillas", "aplicar_plantilla", "palabras_a_segmentos",
           "exportar_subtitulos", "dividir_clip", "cambiar_aspecto", "nuevo_clip", "clip_texto", "pista", "os"]
