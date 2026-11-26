"""Clipora Studio (editor tipo CapCut) — traductor del timeline JSON a FFmpeg y utilidades de video.

Toma el proyecto del Studio (fuente única de verdad, ver ARQUITECTURA.md › Studio) y arma un solo comando FFmpeg
con `filter_complex`:

  lienzo (color) ─► por cada clip visual (de la pista de abajo a la de arriba):
        recorte · espejo · color/LUT · chroma · escala · giro · opacidad · transición · keyframes
        └─► overlay (o «blend» para modos de fusión) con enable=between(t, inicio, fin)
  ─► efectos de la pista FX (desenfoque, viñeta, B/N, grano, flash…) con enable=between(t, …)
  ─► subtítulos (estilos de Clipora, ASS) ─► textos (ASS) ─► salida H.264 / H.265 / ProRes / VP9 / GIF

  audio: audio de los clips de video + pistas de audio ─► velocidad · tono · volumen · fundidos · limpieza de
         ruido · voz clara ─► adelay ─► amix ─► −14 LUFS (opcional)

Todo en coordenadas del lienzo (p. ej. 1080×1920) y escalado al exportar (720p … 8K).
"""
from __future__ import annotations

import json
import logging
import math
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

from . import media

log = logging.getLogger("clipora.studio.render")

FFMPEG = media.FFMPEG

FILTROS_COLOR = dict(media.FILTROS_COLOR)
FILTROS_COLOR.update({
    "dramatico": "eq=contrast=1.25:saturation=1.15:gamma=0.92,vignette=PI/5",
    "pastel": "eq=saturation=0.75:brightness=0.04:contrast=0.92",
    "noche": "colorbalance=rs=-.1:gs=-.02:bs=.15,eq=brightness=-0.06:saturation=0.8",
    "dorado": "colorbalance=rs=.12:gs=.05:bs=-.12:rh=.06,eq=saturation=1.1",
    "teal_orange": "colorbalance=rs=-.08:bs=.1:rh=.12:bh=-.1,eq=saturation=1.12:contrast=1.06",
})

EFECTOS = {
    # nombre: (filtro con {i} = intensidad 0..1) — todos aceptan enable=between(t,a,b)
    "desenfoque": "boxblur=luma_radius={r}:luma_power=1:chroma_radius={r}",
    "vineta": "vignette=angle={ang}",
    "bn": "hue=s=0",
    "sepia": "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131",
    "grano": "noise=alls={n}:allf=t",
    "flash": "eq=brightness={b}",
    "invertir": "negate",
    "nitidez": "unsharp=5:5:{u}",
    "vhs": "rgbashift=rh={s}:bh=-{s},noise=alls={n}:allf=t,eq=saturation=1.3",
    "oscuro": "eq=brightness=-{b}",
}

TRANSICIONES = ["ninguna", "fundido", "disolver", "negro", "blanco", "luz", "zoom", "camara", "deslizar_izq",
                "deslizar_der", "deslizar_arriba", "desenfoque", "glitch", "circulo", "sacudida"]
BLEND = {"normal", "screen", "multiply", "overlay", "lighten", "darken", "addition", "difference", "softlight",
         "hardlight", "colordodge", "colorburn", "exclusion"}

RES_CORTO = {"480": 480, "720": 720, "1080": 1080, "1440": 1440, "2160": 2160, "4320": 4320}


class ErrorRender(Exception):
    pass


# ------------------------------------------------------------------ utilidades de expresiones
def _f(x: float) -> str:
    s = f"{float(x):.4f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-", "-0") else s


def _suave(p: str, ease: str | None) -> str:
    """Curva de aceleración entre dos keyframes: lineal, entrada, salida o suave (Bézier tipo ease-in-out)."""
    if ease == "in":
        return f"({p})*({p})"
    if ease == "out":
        return f"(1-(1-({p}))*(1-({p})))"
    if ease in ("inout", "bezier"):
        return f"(({p})*({p})*(3-2*({p})))"
    return p


def valor_kf(puntos: list[dict] | None, t: float, base: float) -> float:
    pts = sorted(({"t": float(p["t"]), "v": float(p["v"]), "ease": p.get("ease")} for p in puntos or []), key=lambda p: p["t"])
    if not pts:
        return base
    if t <= pts[0]["t"]:
        return pts[0]["v"]
    for a, b in zip(pts, pts[1:]):
        if t <= b["t"]:
            x = (t - a["t"]) / max(b["t"] - a["t"], 1e-3)
            e = a.get("ease")
            x = x * x if e == "in" else 1 - (1 - x) ** 2 if e == "out" else x * x * (3 - 2 * x) if e in ("inout", "bezier") else x
            return a["v"] + (b["v"] - a["v"]) * x
    return pts[-1]["v"]


def expr_kf(puntos: list[dict], var: str, base: float) -> str:
    """Interpolación por tramos de keyframes [{t, v, ease}] (t relativo al inicio del clip)."""
    pts = sorted(({"t": float(p["t"]), "v": float(p["v"]), "ease": p.get("ease")} for p in puntos or [] if "t" in p and "v" in p),
                 key=lambda p: p["t"])
    if not pts:
        return _f(base)
    if len(pts) == 1:
        return _f(pts[0]["v"])
    e = _f(pts[-1]["v"])
    for a, b in reversed(list(zip(pts, pts[1:]))):
        dt = max(b["t"] - a["t"], 1e-3)
        prog = _suave(f"({var}-{_f(a['t'])})/{_f(dt)}", a.get("ease"))
        tramo = f"({_f(a['v'])}+({_f(b['v'])}-{_f(a['v'])})*{prog})"
        e = f"if(lt({var},{_f(b['t'])}),{tramo},{e})"
    return f"if(lt({var},{_f(pts[0]['t'])}),{_f(pts[0]['v'])},{e})"


def _esc_ruta_filtro(p: Path | str) -> str:
    return str(Path(p).resolve()).replace("\\", "/").replace(":", r"\:").replace("'", r"\'")


def _hex(c: str | None, defecto: str = "000000") -> str:
    c = (c or "").lstrip("#")
    return c if re.fullmatch(r"[0-9a-fA-F]{6}", c) else defecto


def tam_export(canvas: dict, resolucion: str | int) -> tuple[int, int]:
    """El lado corto del lienzo pasa a la resolución elegida (720 … 4320); siempre pares."""
    W, H = int(canvas.get("width", 1080)), int(canvas.get("height", 1920))
    corto = RES_CORTO.get(str(resolucion), int(resolucion) if str(resolucion).isdigit() else 1080)
    k = corto / min(W, H)
    return max(2, int(round(W * k / 2)) * 2), max(2, int(round(H * k / 2)) * 2)


def duracion_proyecto(p: dict) -> float:
    fin = 0.0
    for t in p.get("tracks", []):
        for c in t.get("clips", []):
            fin = max(fin, float(c.get("timeline_end", 0)))
    for s in (p.get("captions") or {}).get("segments", []):
        fin = max(fin, float(s.get("end", 0)))
    return round(fin, 3)


# ------------------------------------------------------------------ velocidad (constante y curva)
def tramos_velocidad(c: dict) -> list[tuple[float, float, float, float]]:
    """Devuelve [(src_ini, src_fin, tl_ini, vel)]. Una curva de velocidad se convierte en tramos de velocidad
    constante (8 por clip): FFmpeg los renderiza exacto y el visor los reproduce igual."""
    si, so = float(c.get("source_in", 0)), float(c.get("source_out", 0))
    t0, t1 = float(c["timeline_start"]), float(c["timeline_end"])
    sp = c.get("speed") or {}
    if sp.get("mode") == "curve" and len(sp.get("points") or []) >= 2:
        pts = sorted(sp["points"], key=lambda p: p["t"])
        n = 8
        vels = []
        for k in range(n):
            x = (k + 0.5) / n
            v = float(pts[-1]["v"])
            for a, b in zip(pts, pts[1:]):
                if a["t"] <= x <= b["t"]:
                    v = a["v"] + (b["v"] - a["v"]) * (x - a["t"]) / max(b["t"] - a["t"], 1e-6)
                    break
            vels.append(min(max(float(v), 0.1), 100))
        src_tot = so - si
        out, s, t = [], si, t0
        for v in vels:
            d_src = src_tot / n
            out.append((s, s + d_src, t, v))
            s += d_src
            t += d_src / v
        return out
    v = min(max(float(sp.get("value", 1) or 1), 0.1), 100)
    return [(si, so if so > si else si + (t1 - t0) * v, t0, v)]


def duracion_con_velocidad(c: dict) -> float:
    return sum((b - a) / v for a, b, _, v in tramos_velocidad(c))


def _atempo(v: float) -> str:
    partes = []
    while v > 2.0:
        partes.append("atempo=2.0")
        v /= 2.0
    while v < 0.5:
        partes.append("atempo=0.5")
        v /= 0.5
    partes.append(f"atempo={v:.4f}")
    return ",".join(partes)


# ------------------------------------------------------------------ textos (ASS)
def _ass_color(hex_: str, alfa: float = 0) -> str:
    h = _hex(hex_, "FFFFFF")
    a = int(max(0, min(1, alfa)) * 255)
    return f"&H{a:02X}{h[4:6]}{h[2:4]}{h[0:2]}"


def _ass_t(s: float) -> str:
    s = max(0, s)
    h = int(s // 3600)
    m = int(s % 3600 // 60)
    x = s - h * 3600 - m * 60
    return f"{h}:{m:02d}:{x:05.2f}"


def _ass_esc(t: str) -> str:
    return str(t).replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", "\\N")


def ass_textos(p: dict, W: int, H: int, destino: Path) -> Path | None:
    """Pistas de texto (títulos, rótulos, memes, llamadas a la acción) → un archivo ASS con posición, borde,
    sombra, caja de fondo y animaciones de entrada (fundido, pop, máquina de escribir, deslizar, rebote)."""
    cw = float(p["canvas"]["width"])
    k = W / cw
    estilos, eventos = [], []
    n = 0
    for t in p.get("tracks", []):
        if t.get("type") != "text" or t.get("hidden"):
            continue
        for c in t.get("clips", []):
            tx = c.get("text") or {}
            if not str(tx.get("content", "")).strip() or tx.get("png_asset"):
                continue
            n += 1
            nom = f"T{n}"
            tam = float(tx.get("size", 72)) * k * float((c.get("transform") or {}).get("scale", 1))
            caja = bool(tx.get("background"))
            glow = tx.get("glow")
            borde_col = glow if glow else tx.get('stroke_color', '#000000')
            sombra_col = tx.get("shadow_color") or ("#000000" if not tx.get("estilo3d") else tx.get("color3d", "#7A1E00"))
            estilos.append(
                f"Style: {nom},{tx.get('font', 'Arial Black')},{tam:.0f},{_ass_color(tx.get('color', '#FFFFFF'))},"
                f"{_ass_color(tx.get('color', '#FFFFFF'))},{_ass_color(borde_col)},"
                f"{_ass_color(tx.get('background') or sombra_col, 0 if (caja or tx.get('estilo3d')) else 0.35)},"
                f"{-1 if tx.get('bold', True) else 0},{-1 if tx.get('italic') else 0},0,0,100,100,"
                f"{float(tx.get('spacing', 0)) * k:.1f},0,{3 if caja else 1},"
                f"{(max(float(tx.get('stroke', 4)), 6 if glow else 0) * k if not caja else 12 * k):.1f},"
                f"{0 if caja else (float(tx.get('shadow', 2)) if not tx.get('estilo3d') else 6) * k:.1f},5,{int(W * 0.05)},{int(W * 0.05)},10,1")
            tr = c.get("transform") or {}
            x = W / 2 + float(tr.get("x", 0)) * k
            y = H / 2 + float(tr.get("y", 0)) * k
            ini, fin = float(c["timeline_start"]), float(c["timeline_end"])
            dur_ms = int((fin - ini) * 1000)
            op = float(tr.get("opacity", 1))
            alfa = f"\\alpha&H{int((1 - op) * 255):02X}&" if op < 0.999 else ""
            rot = float(tr.get("rotation", 0))
            frz = f"\\frz{-rot:.1f}" if abs(rot) > 0.05 else ""
            anim = tx.get("animation", "fundido")
            ain = min(400, dur_ms // 3)
            al = {"left": "\\an4", "right": "\\an6"}.get(tx.get("align"), "\\an5")
            brillo = f"\\blur{float(tx.get('glow_size', 8)) * k:.1f}" if glow else ""
            pre = f"{al}\\pos({x:.0f},{y:.0f}){alfa}{frz}{brillo}"
            contenido = _ass_esc(tx["content"].upper() if tx.get("uppercase") else tx["content"])
            kf = c.get("keyframes") or {}
            cnt = tx.get("counter")
            if cnt or kf.get("x") or kf.get("y"):
                # contadores y textos que se mueven (seguimiento de movimiento): un evento cada 0.1 s
                paso = 0.1
                tt = ini
                while tt < fin - 1e-3:
                    t2 = min(fin, tt + paso)
                    lt, lt2 = tt - ini, t2 - ini
                    x1 = W / 2 + valor_kf(kf.get("x"), lt, float(tr.get("x", 0))) * k
                    y1 = H / 2 + valor_kf(kf.get("y"), lt, float(tr.get("y", 0))) * k
                    x2 = W / 2 + valor_kf(kf.get("x"), lt2, float(tr.get("x", 0))) * k
                    y2 = H / 2 + valor_kf(kf.get("y"), lt2, float(tr.get("y", 0))) * k
                    texto = contenido
                    if cnt:
                        a_, b_ = float(cnt.get("from", 0)), float(cnt.get("to", 100))
                        dd = max(0.1, float(cnt.get("duration") or (fin - ini)))
                        val = a_ + (b_ - a_) * min(1, lt / dd)
                        dec = int(cnt.get("decimals", 0))
                        texto = _ass_esc(f"{cnt.get('prefix', '')}{val:,.{dec}f}{cnt.get('suffix', '')}".replace(",", "."))
                    eventos.append(f"Dialogue: {n},{_ass_t(tt)},{_ass_t(t2)},{nom},,0,0,0,,"
                                   f"{{{al}\\move({x1:.0f},{y1:.0f},{x2:.0f},{y2:.0f}){alfa}{frz}{brillo}}}{texto}")
                    tt = t2
                continue
            if anim == "pop":
                pre += f"\\fscx40\\fscy40\\t(0,{ain},\\fscx108\\fscy108)\\t({ain},{ain + 120},\\fscx100\\fscy100)\\fad(80,150)"
            elif anim == "deslizar":
                pre = f"\\an5\\move({x:.0f},{y + 80 * k:.0f},{x:.0f},{y:.0f},0,{ain}){alfa}{frz}\\fad({ain},150)"
            elif anim == "rebote":
                pre += f"\\fscy130\\fscx80\\t(0,150,\\fscy85\\fscx115)\\t(150,300,\\fscx100\\fscy100)"
            elif anim == "ninguna":
                pass
            elif anim == "maquina":
                letras = list(contenido)
                paso = max(1, min(60, (dur_ms // 2) // max(1, len(letras))) // 10)
                contenido = "".join(f"{{\\ko{paso}}}{ch}" for ch in letras)
                pre += "\\2a&HFF&"
            else:  # fundido
                pre += f"\\fad({ain},{min(300, dur_ms // 3)})"
            eventos.append(f"Dialogue: {n},{_ass_t(ini)},{_ass_t(fin)},{nom},,0,0,0,,{{{pre}}}{contenido}")
    if not eventos:
        return None
    destino.write_text(
        "[Script Info]\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\n"
        f"PlayResX: {W}\nPlayResY: {H}\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, "
        "MarginR, MarginV, Encoding\n" + "\n".join(estilos) +
        "\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" +
        "\n".join(eventos) + "\n", encoding="utf-8")
    return destino


def ass_bilingue(p: dict, W: int, H: int, destino: Path, estilos: list[dict]) -> Path | None:
    """Subtítulos bilingües: la traducción (text2) en una segunda línea, debajo de los subtítulos principales."""
    cap = p.get("captions") or {}
    segs = [s for s in cap.get("segments", []) if s.get("text2")]
    if cap.get("hidden") or not cap.get("bilingue") or not segs:
        return None
    est = next((e for e in estilos if e["id"] == cap.get("template_id")), estilos[0])
    tam = int(float(cap.get("size") or est.get("tam", 70)) * 0.62 * W / 1080 * (1 if W <= H else 0.75))
    yy = cap.get("y") if cap.get("y") is not None else est.get("posicion", 0.72)
    y = int(H * min(0.97, float(yy) + 0.075))
    ev = [f"Dialogue: 0,{_ass_t(float(s['start']))},{_ass_t(float(s['end']))},B,,0,0,0,,{{\\an5\\pos({W // 2},{y})}}{_ass_esc(s['text2'])}"
          for s in segs]
    destino.write_text(
        "[Script Info]\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\n"
        f"PlayResX: {W}\nPlayResY: {H}\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, "
        "MarginR, MarginV, Encoding\n"
        f"Style: B,{est.get('fuente', 'Arial')},{tam},{_ass_color(cap.get('color2', '#FFE81A'))},&H00FFFFFF,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,0,0,1,{max(2, tam * 0.08):.1f},1,5,{int(W * 0.06)},{int(W * 0.06)},10,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" + "\n".join(ev) + "\n",
        encoding="utf-8")
    return destino


def ass_subtitulos(p: dict, W: int, H: int, destino: Path, estilos: list[dict]) -> Path | None:
    """Subtítulos automáticos con los 22 estilos animados de Clipora (palabra por palabra)."""
    from . import subtitulos
    cap = p.get("captions") or {}
    if cap.get("hidden"):
        return None
    palabras = []
    for s in cap.get("segments", []):
        ws = s.get("words") or []
        if ws:
            palabras += [{"t": w["word"], "ini": float(w["start"]), "fin": float(w["end"])} for w in ws if w.get("word")]
        elif s.get("text"):
            # sin tiempos por palabra: se reparten dentro del segmento
            pals = str(s["text"]).split()
            d = (float(s["end"]) - float(s["start"])) / max(1, len(pals))
            palabras += [{"t": w, "ini": float(s["start"]) + i * d, "fin": float(s["start"]) + (i + 1) * d}
                         for i, w in enumerate(pals)]
    if not palabras:
        return None
    est = next((e for e in estilos if e["id"] == cap.get("template_id")), estilos[0])
    est = dict(est)
    if cap.get("size"):
        est["tam"] = float(cap["size"])
    pos = {"x": 0.5, "y": float(cap["y"])} if cap.get("y") is not None else None
    return subtitulos.generar_ass(palabras, est, W, H, destino, pos=pos)


# ------------------------------------------------------------------ el traductor JSON -> FFmpeg
class Plan:
    def __init__(self, tmp: Path | None = None) -> None:
        self.entradas: list[list[str]] = []
        self.filtros: list[str] = []
        self.audios: list[str] = []
        self.n = 0
        self.tmp = tmp

    def entrada(self, args: list[str]) -> int:
        self.entradas.append(args)
        return len(self.entradas) - 1

    def etiqueta(self, base: str = "x") -> str:
        self.n += 1
        return f"{base}{self.n}"


def _assets(p: dict) -> dict:
    return {a["id"]: a for a in p.get("assets", [])}


def _pistas_activas(p: dict) -> list[dict]:
    pistas = sorted(p.get("tracks", []), key=lambda t: t.get("order", 0))
    hay_solo = any(t.get("solo") for t in pistas)
    return [t for t in pistas if not (hay_solo and t.get("type") == "audio" and not t.get("solo"))]


def _kf_dict(c: dict) -> dict:
    kf = c.get("keyframes") or {}
    if isinstance(kf, list):          # formato lista [{prop, t, v}] -> dict
        d: dict = {}
        for x in kf:
            d.setdefault(x.get("prop"), []).append(x)
        kf = d
    return kf


def _clips_con_disolver(clips: list[dict]) -> list[dict]:
    """Transición «disolver» (superposición real): el clip anterior se alarga bajo el siguiente durante la
    transición y el siguiente aparece con un fundido de opacidad."""
    out = [dict(c) for c in sorted(clips, key=lambda c: c["timeline_start"])]
    for i in range(1, len(out)):
        c, prev = out[i], out[i - 1]
        ti = c.get("transition_in") or {}
        if ti.get("type") != "disolver" or abs(prev["timeline_end"] - c["timeline_start"]) > 0.05:
            continue
        d = float(ti.get("duration", 0.5))
        vel = float((prev.get("speed") or {}).get("value", 1) or 1)
        prev = dict(prev)
        prev["timeline_end"] = round(prev["timeline_end"] + d, 3)
        prev["source_out"] = round(float(prev.get("source_out", 0)) + d * vel, 3)
        prev["transition_out"] = {"type": "ninguna"}
        out[i - 1] = prev
        out[i] = {**c, "transition_in": {"type": "fundido", "duration": d}}
    return out


def construir_comando(p: dict, destino: Path, opciones: dict, estilos: list[dict], tmp: Path,
                      ruta_asset, fuentes_dir: Path | None = None) -> tuple[list[str], float]:
    """Devuelve (comando ffmpeg, duración). `ruta_asset(asset) -> Path` resuelve el archivo original."""
    canvas = p.get("canvas") or {}
    W, H = tam_export(canvas, opciones.get("resolucion", "1080"))
    k = W / float(canvas.get("width", 1080))
    fps = int(opciones.get("fps") or canvas.get("fps") or 30)
    total = float(opciones.get("duracion") or duracion_proyecto(p))
    if total <= 0:
        raise ErrorRender("El timeline está vacío: agrega al menos un clip")
    A = _assets(p)
    plan = Plan(tmp)
    solo_audio = opciones.get("formato") in ("mp3", "wav", "aac", "flac", "m4a")
    fondo = _hex(canvas.get("background_color"), "000000")
    base = "base0"
    if not solo_audio:
        if opciones.get("alfa"):          # clip compuesto: fondo transparente
            plan.filtros.append(f"color=c=black@0.0:s={W}x{H}:r={fps}:d={total:.3f},format=yuva420p[{base}]")
        else:
            plan.filtros.append(f"color=c=0x{fondo}:s={W}x{H}:r={fps}:d={total:.3f},format=yuv420p[{base}]")
    px = "yuva420p" if opciones.get("alfa") else "yuv420p"
    ctx = {"A": A, "ruta": ruta_asset, "W": W, "H": H, "k": k, "fps": fps, "total": total, "tmp": tmp, "px": px}

    pistas = _pistas_activas(p)
    principal = next((t for t in pistas if t.get("type") == "video"), None)
    # ---------------------------------------------------------- fondo del lienzo (imagen)
    modo_fondo = canvas.get("background_mode", "color")
    if modo_fondo == "image" and not solo_audio:
        a = A.get(canvas.get("background_asset"))
        r = ruta_asset(a) if a else None
        if r and Path(r).exists():
            i = plan.entrada(["-loop", "1", "-framerate", str(fps), "-t", f"{total + 0.1:.3f}", "-i", str(r)])
            o = plan.etiqueta("bg")
            plan.filtros.append(f"[{i}:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,"
                                f"gblur=sigma={float(canvas.get('background_blur', 0)) * 40:.1f}[{o}i]")
            plan.filtros.append(f"[{base}][{o}i]overlay=0:0:eof_action=pass,format={px}[{o}]")
            base = o
    # ---------------------------------------------------------- video
    if not solo_audio:
        for t in pistas:
            if t.get("type") != "video" or t.get("hidden"):
                continue
            for c in _clips_con_disolver(t.get("clips", [])):
                a = A.get(c.get("asset_id"))
                if not a or a.get("type") == "audio":
                    continue
                ruta = ruta_asset(a)
                if not ruta or not Path(ruta).exists():
                    continue
                if t is principal and modo_fondo == "blur":
                    base = _fondo_desenfocado(plan, c, a, ruta, base, ctx, float(canvas.get("background_blur", 0.6)))
                base = _clip_visual(plan, c, a, ruta, base, ctx)

    # ---------------------------------------------------------- efectos, capas de ajuste y mosaicos (pista FX)
    v = base
    if not solo_audio:
        cad = []
        for t in pistas:
            if t.get("type") != "effect" or t.get("hidden"):
                continue
            for c in t.get("clips", []):
                ef = (c.get("effect") or {})
                nom = ef.get("name")
                a0, a1 = float(c["timeline_start"]), float(c["timeline_end"])
                en = f"enable='between(t,{a0:.3f},{a1:.3f})'"
                if nom == "ajuste":                         # capa de ajuste: color a todo lo de abajo
                    cad += [_con_enable(f, en) for f in filtros_color(c.get("color_grading") or {}, ctx)]
                    continue
                if nom == "mosaico":
                    if cad:
                        o = plan.etiqueta("fx")
                        plan.filtros.append(f"[{v}]{','.join(cad)}[{o}]")
                        v, cad = o, []
                    v = _mosaico(plan, v, c, ctx)
                    continue
                f = efecto_filtro(nom, ef.get("intensity", 0.6))
                if f:
                    cad += [_con_enable(x, en) for x in f]
        if cad:
            o = plan.etiqueta("fx")
            plan.filtros.append(f"[{v}]{','.join(cad)}[{o}]")
            v = o

        # textos convertidos en imagen (curvos, burbujas, 3D) van como capas de imagen
        for t in pistas:
            if t.get("type") != "text" or t.get("hidden"):
                continue
            for c in t.get("clips", []):
                tx = c.get("text") or {}
                a = A.get(tx.get("png_asset"))
                r = ruta_asset(a) if a else None
                if r and Path(r).exists():
                    c2 = {**c, "_tam": (float(tx.get("png_w", 400)), float(tx.get("png_h", 200))),
                          "transition_in": {"type": "fundido" if tx.get("animation") != "ninguna" else "ninguna", "duration": 0.3}}
                    v = _clip_visual(plan, c2, a, r, v, ctx)
        # ------------------------------------------------------ subtítulos y textos
        fd = f":fontsdir='{_esc_ruta_filtro(fuentes_dir)}'" if fuentes_dir and Path(fuentes_dir).exists() else ""
        sub = ass_subtitulos(p, W, H, tmp / "subtitulos.ass", estilos)
        if sub:
            o = plan.etiqueta("sb")
            plan.filtros.append(f"[{v}]ass='{_esc_ruta_filtro(sub)}'{fd}[{o}]")
            v = o
        bil = ass_bilingue(p, W, H, tmp / "bilingue.ass", estilos)
        if bil:
            o = plan.etiqueta("bl")
            plan.filtros.append(f"[{v}]ass='{_esc_ruta_filtro(bil)}'{fd}[{o}]")
            v = o
        txt = ass_textos(p, W, H, tmp / "textos.ass")
        if txt:
            o = plan.etiqueta("tx")
            plan.filtros.append(f"[{v}]ass='{_esc_ruta_filtro(txt)}'{fd}[{o}]")
            v = o
        o = plan.etiqueta("vout")
        hdr = opciones.get("hdr")
        if opciones.get("formato") == "gif":
            plan.filtros.append(f"[{v}]fps={min(fps, 15)},scale={min(W, 540)}:-2:flags=lanczos,split[g1][g2];"
                                f"[g1]palettegen=stats_mode=diff[gp];[g2][gp]paletteuse=dither=bayer:bayer_scale=4[{o}]")
        elif hdr in ("hlg", "pq"):
            plan.filtros.append(f"[{v}]format=yuv420p10le,setparams=color_primaries=bt2020:color_trc="
                                f"{'arib-std-b67' if hdr == 'hlg' else 'smpte2084'}:colorspace=bt2020nc[{o}]")
        elif opciones.get("alfa"):
            plan.filtros.append(f"[{v}]format=yuva444p10le[{o}]")
        else:
            plan.filtros.append(f"[{v}]format=yuv420p[{o}]")
        vsal = o
    else:
        vsal = None

    # ---------------------------------------------------------- audio
    for t in pistas:
        if t.get("type") not in ("video", "audio") or t.get("muted") or opciones.get("formato") == "gif":
            continue
        for c in t.get("clips", []):
            a = A.get(c.get("asset_id"))
            if not a or a.get("type") == "image" or not (a.get("metadata") or {}).get("has_audio", True):
                continue
            if (float(c.get("volume", 1)) <= 0.001 and not _kf_dict(c).get("volume")) or c.get("muted"):
                continue
            ruta = ruta_asset(a)
            if not ruta or not Path(ruta).exists():
                continue
            _clip_audio(plan, c, ruta, total)
    if plan.audios and opciones.get("formato") != "gif":
        o = "amix0"
        if len(plan.audios) == 1:
            plan.filtros.append(f"[{plan.audios[0]}]anull[{o}]")
        else:
            plan.filtros.append("".join(f"[{x}]" for x in plan.audios) +
                                f"amix=inputs={len(plan.audios)}:normalize=0:dropout_transition=0[{o}]")
        cadena = [f"apad=whole_dur={total:.3f}", f"atrim=0:{total:.3f}"]
        if opciones.get("normalizar", True):
            cadena.append("loudnorm=I=-14:TP=-1.5:LRA=11")
        cadena.append("aresample=48000")
        plan.filtros.append(f"[{o}]{','.join(cadena)}[aout]")
        asal = "aout"
    else:
        asal = None
    if solo_audio and not asal:
        raise ErrorRender("El timeline no tiene audio para exportar")

    cmd = [FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error"]
    for e in plan.entradas:
        cmd += e
    portada = None
    if not solo_audio and opciones.get("formato", "mp4") in ("mp4", "mov") and p.get("cover"):
        a = A.get(p["cover"])
        r = ruta_asset(a) if a else None
        if r and Path(r).exists():
            portada = len(plan.entradas)
            cmd += ["-i", str(r)]
    grafo = ";".join(plan.filtros)
    gpath = tmp / "grafo.txt"
    gpath.write_text(grafo, encoding="utf-8")
    cmd += [*opcion_grafo(grafo, gpath)]
    if vsal:
        cmd += ["-map", f"[{vsal}]"]
    if asal:
        cmd += ["-map", f"[{asal}]"]
    if solo_audio:
        cmd += {"mp3": ["-c:a", "libmp3lame", "-b:a", "320k"], "wav": ["-c:a", "pcm_s16le"],
                "aac": ["-c:a", "aac", "-b:a", "256k"], "m4a": ["-c:a", "aac", "-b:a", "256k"],
                "flac": ["-c:a", "flac"]}[opciones["formato"]]
    else:
        cod = _codec(opciones, W, H, fps, total, bool(asal))
        if portada is not None:       # las opciones de video van solo al stream principal (no a la portada)
            cod = [f"{x}:0" if x in ("-c:v", "-tag:v", "-b:v", "-crf", "-preset", "-profile:v", "-level", "-pix_fmt", "-x265-params",
                                     "-maxrate", "-bufsize", "-cq", "-global_quality", "-r") else x for x in cod]
            cod = [("-c:v:0" if x == "-c:v:0" else x) for x in cod]
        cmd += cod
        if portada is not None:
            cmd += ["-map", f"{portada}:v", "-c:v:1", "mjpeg", "-disposition:v:1", "attached_pic"]
    cmd += ["-t", f"{total:.3f}", str(destino)]
    return cmd, total


def _con_enable(f: str, en: str) -> str:
    return f"{f}:{en}" if "=" in f else f"{f}={en}"


# ------------------------------------------------------------------ color (básico, HSL, curvas, ruedas, LUT)
HSL_CANALES = {"rojo": "r", "naranja": "r+y", "amarillo": "y", "verde": "g", "cian": "c", "azul": "b",
               "morado": "b+m", "magenta": "m"}


def _curva_txt(pts) -> str:
    pts = sorted((min(max(float(x), 0), 1), min(max(float(y), 0), 1)) for x, y in pts or [])
    return " ".join(f"{x:.3f}/{y:.3f}" for x, y in pts)


def filtros_color(cg: dict, ctx: dict, kf: dict | None = None) -> list[str]:
    """Ajuste de color completo → filtros de FFmpeg (todos admiten «enable» para capas de ajuste)."""
    f = []
    kf = kf or {}
    g = lambda k: float(cg.get(k, 0) or 0)  # noqa: E731
    ex, co, sa, br = g("exposure"), g("contrast"), g("saturation"), g("brightness")
    if kf.get("exposure") or kf.get("contrast") or kf.get("saturation"):
        e1 = expr_kf(kf.get("exposure"), "t", ex) if kf.get("exposure") else _f(ex)
        e2 = expr_kf(kf.get("contrast"), "t", co) if kf.get("contrast") else _f(co)
        e3 = expr_kf(kf.get("saturation"), "t", sa) if kf.get("saturation") else _f(sa)
        f.append(f"eq=brightness='({e1})*0.25+{br * 0.2:.3f}':contrast='1+({e2})*0.6':saturation='max(0,1+({e3}))':eval=frame")
    elif any(abs(x) > 1e-3 for x in (ex, co, sa, br)):
        f.append(f"eq=brightness={ex * 0.25 + br * 0.2:.3f}:contrast={1 + co * 0.6:.3f}:saturation={max(0, 1 + sa):.3f}")
    if abs(g("temperature")) > 1e-3:
        f.append(f"colortemperature=temperature={6500 - g('temperature') * 3500:.0f}")
    if abs(g("tint")) > 1e-3:
        t = -g("tint") * 0.12
        f.append(f"colorbalance=gs={t:.3f}:gm={t:.3f}:gh={t:.3f}")
    # tono: altas luces, sombras, blancos, negros y desvanecer en una curva
    hi, sh, wh, bl, fa = g("highlights"), g("shadows"), g("whites"), g("blacks"), g("fade")
    if any(abs(x) > 1e-3 for x in (hi, sh, wh, bl, fa)):
        p0 = min(max(bl * 0.08 + fa * 0.22, 0), 0.4)
        pts = [(0, p0), (0.25, 0.25 + sh * 0.12), (0.5, 0.5 + (sh + hi) * 0.03), (0.75, 0.75 + hi * 0.12),
               (1, min(max(1 + wh * 0.08 - fa * 0.08, 0.6), 1))]
        if wh > 0:
            pts[-1] = (max(0.86, 1 - wh * 0.12), 1)
        if bl < 0:
            pts[0] = (min(0.12, -bl * 0.12), 0)
        f.append(f"curves=master='{_curva_txt(pts)}'")
    cv = cg.get("curves") or {}
    partes = []
    for canal, nom in (("master", "master"), ("r", "red"), ("g", "green"), ("b", "blue")):
        pts = cv.get(canal)
        if pts and len(pts) >= 2 and any(abs(float(x) - float(y)) > 1e-3 for x, y in pts):
            partes.append(f"{nom}='{_curva_txt(pts)}'")
    if partes:
        f.append("curves=" + ":".join(partes))
    wl = cg.get("wheels") or {}
    cb = []
    for zona, suf in (("shadows", "s"), ("midtones", "m"), ("highlights", "h")):
        z = wl.get(zona) or {}
        for ch in "rgb":
            val = float(z.get(ch, 0) or 0)
            if abs(val) > 1e-3:
                cb.append(f"{ch}{suf}={val * 0.3:.3f}")
    off = wl.get("offset") or {}
    for ch in "rgb":
        val = float(off.get(ch, 0) or 0)
        if abs(val) > 1e-3:
            for suf in "smh":
                cb.append(f"{ch}{suf}={val * 0.15:.3f}")
    if cb:
        f.append("colorbalance=" + ":".join(cb))
    for nom, z in (cg.get("hsl") or {}).items():
        col = HSL_CANALES.get(nom)
        if not col or not isinstance(z, dict):
            continue
        h, s, l = float(z.get("h", 0) or 0), float(z.get("s", 0) or 0), float(z.get("l", 0) or 0)
        if any(abs(x) > 1e-3 for x in (h, s, l)):
            f.append(f"huesaturation=hue={h * 60:.1f}:saturation={s:.3f}:intensity={l * 0.5:.3f}:colors={col}")
    m = cg.get("match") or {}
    if m:
        def ex_(ch):
            gn, of = m.get(ch, [1, 0])
            return f"clip(val*{float(gn):.4f}+{float(of):.2f}\\,0\\,255)"
        f.append(f"lutrgb=r='{ex_('r')}':g='{ex_('g')}':b='{ex_('b')}'")
    if g("sharpness") > 1e-3:
        f.append(f"unsharp=5:5:{g('sharpness') * 1.5:.2f}")
    if abs(g("clarity")) > 1e-3:
        f.append(f"unsharp=13:13:{g('clarity') * 0.8:.2f}:5:5:0")
    if g("grain") > 1e-3:
        f.append(f"noise=alls={int(g('grain') * 35)}:allf=t")
    if g("vignette") > 1e-3:
        f.append(f"vignette=angle={0.15 + g('vignette') * 0.7:.3f}")
    return f


def _looks(plan: Plan, entrada: str, c: dict, ctx: dict) -> str:
    """Filtro de catálogo, LUT y suavizado de piel, cada uno con su intensidad (mezcla con el original)."""
    cg = c.get("color_grading") or {}
    capas = []
    if cg.get("filter") and FILTROS_COLOR.get(cg["filter"]):
        capas.append((FILTROS_COLOR[cg["filter"]], float(cg.get("filter_intensity", 1) if cg.get("filter_intensity") is not None else 1)))
    lut = cg.get("lut_path")
    if not lut and cg.get("lut"):
        a = ctx["A"].get(cg["lut"])
        r = ctx["ruta"](a) if a else None
        lut = str(r) if r else None
    if lut and Path(lut).exists():
        capas.append((f"lut3d=file='{_esc_ruta_filtro(lut)}'", float(cg.get("lut_intensity", 1) if cg.get("lut_intensity") is not None else 1)))
    rt = c.get("retouch") or {}
    if float(rt.get("suavizar", 0) or 0) > 0.01:
        capas.append(("bilateral=sigmaS=12:sigmaR=0.12,unsharp=3:3:0.2", min(1, float(rt["suavizar"]))))
    v = entrada
    for filtro, inten in capas:
        inten = min(max(inten, 0), 1)
        if inten <= 0.01:
            continue
        o = plan.etiqueta("lk")
        if inten >= 0.99:
            plan.filtros.append(f"[{v}]{filtro}[{o}]")
        else:
            a, b, fl = plan.etiqueta("la"), plan.etiqueta("lb"), plan.etiqueta("lf")
            plan.filtros.append(f"[{v}]split[{a}][{b}]")
            plan.filtros.append(f"[{b}]{filtro}[{fl}]")
            plan.filtros.append(f"[{a}][{fl}]blend=all_mode=normal:all_opacity={inten:.3f}[{o}]")
        v = o
    return v


EFECTOS_EXTRA = {
    "glitch": "rgbashift=rh={s}:bv=-{s}:gh=-{s2},noise=alls={n}:allf=t+u",
    "lente": "lenscorrection=k1=-{lk}:k2=0.05",
    "distorsion": "lenscorrection=k1={lk}:k2=0.1",
    "tv": "drawgrid=w=0:h=4:t=1:c=black@{tv},noise=alls={n2}:allf=t,eq=saturation=0.85",
    "comic": "edgedetect=mode=colormix:high=0.25:low=0.08,eq=saturation=1.6:contrast=1.2",
    "pixelar": "pixelize=w={px}:h={px}",
    "sueño": "gblur=sigma={sg},eq=brightness=0.06:saturation=1.2",
    "frio": "colortemperature=temperature=9500",
    "calido": "colortemperature=temperature=3800",
    "posterizar": "lutrgb=r='trunc(val/64)*64':g='trunc(val/64)*64':b='trunc(val/64)*64'",
}


def efecto_filtro(nom: str, intensidad) -> list[str]:
    i = min(max(float(intensidad if intensidad is not None else 0.6), 0.05), 1)
    plantilla = EFECTOS.get(nom) or EFECTOS_EXTRA.get(nom)
    if not plantilla:
        return []
    f = plantilla.format(r=max(1, int(2 + 18 * i)), ang=f"{0.2 + 0.6 * i:.3f}", n=int(8 + 40 * i),
                         b=f"{0.15 + 0.5 * i:.3f}", u=f"{0.4 + 1.6 * i:.2f}", s=int(2 + 10 * i), s2=int(1 + 5 * i),
                         lk=f"{0.1 + 0.5 * i:.3f}", tv=f"{0.2 + 0.5 * i:.2f}", n2=int(5 + 20 * i), px=int(4 + 40 * i),
                         sg=f"{1 + 6 * i:.1f}")
    # separar por comas de primer nivel (no las de dentro de comillas)
    partes, cur, q = [], "", False
    for ch in f:
        if ch == "'":
            q = not q
        if ch == "," and not q:
            partes.append(cur)
            cur = ""
        else:
            cur += ch
    partes.append(cur)
    return [x for x in partes if x]


# ------------------------------------------------------------------ máscaras
def mascara_png(m: dict, w: int, h: int, destino: Path) -> Path:
    """Máscara en escala de grises (blanco = se ve) con forma, posición, giro, esquinas, difuminado e invertir."""
    import cv2
    import numpy as np
    img = np.zeros((h, w), np.uint8)
    cx, cy = w * (0.5 + float(m.get("x", 0))), h * (0.5 + float(m.get("y", 0)))
    sw, sh = w * float(m.get("w", 0.6)), h * float(m.get("h", 0.6))
    ang = float(m.get("rotation", 0))
    forma = m.get("shape", "circulo")
    if forma in ("lineal", "espejo"):
        big = int(np.hypot(w, h)) * 2
        lienzo = np.zeros((big, big), np.uint8)
        c0 = big // 2
        if forma == "lineal":
            lienzo[:c0, :] = 255
        else:
            alto = max(2, int(sh / 2))
            lienzo[c0 - alto:c0 + alto, :] = 255
        M = cv2.getRotationMatrix2D((c0, c0), -ang, 1.0)
        M[0, 2] += cx - c0
        M[1, 2] += cy - c0
        img = cv2.warpAffine(lienzo, M, (w, h))
    else:
        capa = np.zeros((h, w), np.uint8)
        if forma == "circulo":
            cv2.ellipse(capa, (int(cx), int(cy)), (max(1, int(sw / 2)), max(1, int(sh / 2))), 0, 0, 360, 255, -1)
        elif forma == "rectangulo":
            r = int(min(sw, sh) / 2 * float(m.get("round", 0)))
            x0, y0, x1, y1 = int(cx - sw / 2), int(cy - sh / 2), int(cx + sw / 2), int(cy + sh / 2)
            cv2.rectangle(capa, (x0 + r, y0), (x1 - r, y1), 255, -1)
            cv2.rectangle(capa, (x0, y0 + r), (x1, y1 - r), 255, -1)
            for (px, py) in ((x0 + r, y0 + r), (x1 - r, y0 + r), (x0 + r, y1 - r), (x1 - r, y1 - r)):
                if r > 0:
                    cv2.circle(capa, (px, py), r, 255, -1)
        elif forma == "corazon":
            t = np.linspace(0, 2 * np.pi, 200)
            x = 16 * np.sin(t) ** 3
            y = -(13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t))
            pts = np.stack([cx + x / 34 * sw, cy + y / 34 * sh], 1).astype(np.int32)
            cv2.fillPoly(capa, [pts], 255)
        elif forma == "estrella":
            pts = []
            for i in range(10):
                rr = 0.5 if i % 2 == 0 else 0.2
                a_ = -np.pi / 2 + i * np.pi / 5
                pts.append((cx + np.cos(a_) * sw * rr, cy + np.sin(a_) * sh * rr))
            cv2.fillPoly(capa, [np.array(pts, np.int32)], 255)
        if abs(ang) > 0.05:
            M = cv2.getRotationMatrix2D((cx, cy), -ang, 1.0)
            capa = cv2.warpAffine(capa, M, (w, h))
        img = capa
    pluma = float(m.get("feather", 0))
    if pluma > 0.001:
        s = max(1.0, pluma * min(w, h) * 0.15)
        img = cv2.GaussianBlur(img, (0, 0), s)
    if m.get("invert"):
        img = 255 - img
    ok, buf = cv2.imencode(".png", img)
    destino.write_bytes(buf.tobytes())
    return destino


def _fondo_desenfocado(plan: Plan, c: dict, a: dict, ruta: Path, base: str, ctx: dict, cantidad: float) -> str:
    """Lienzo «desenfoque»: el mismo clip cubriendo todo el cuadro, muy desenfocado, detrás del clip."""
    W, H, fps = ctx["W"], ctx["H"], ctx["fps"]
    ini, fin = float(c["timeline_start"]), float(c["timeline_end"])
    if a.get("type") == "image":
        idx = plan.entrada(["-loop", "1", "-framerate", str(fps), "-t", f"{fin - ini + 0.1:.3f}", "-i", str(ruta)])
        pre = ""
    else:
        s0, s1, _, vel = tramos_velocidad(c)[0]
        so = float(c.get("source_out", s1))
        idx = plan.entrada(["-ss", f"{max(s0, 0):.3f}", "-t", f"{so - s0 + 0.05:.3f}", "-i", str(ruta)])
        pre = f"setpts=PTS/{vel:.4f}," if abs(vel - 1) > 1e-3 else ""
    o = plan.etiqueta("bf")
    plan.filtros.append(f"[{idx}:v]setpts=PTS-STARTPTS,{pre}fps={fps},scale={W // 4 * 2}:{H // 4 * 2}:force_original_aspect_ratio=increase,"
                        f"crop={W // 4 * 2}:{H // 4 * 2},gblur=sigma={8 + cantidad * 30:.1f},scale={W}:{H},setsar=1,"
                        f"setpts=PTS+{ini:.4f}/TB[{o}i]")
    plan.filtros.append(f"[{base}][{o}i]overlay=0:0:eof_action=pass:enable='between(t,{ini:.4f},{fin - 1e-3:.4f})',format={ctx['px']}[{o}]")
    return o


def _mosaico(plan: Plan, v: str, c: dict, ctx: dict) -> str:
    """Censura / mosaico en una zona (que puede seguir un objeto con keyframes)."""
    W, H, k = ctx["W"], ctx["H"], ctx["k"]
    ef = c.get("effect") or {}
    tr = c.get("transform") or {}
    kf = _kf_dict(c)
    ini, fin = float(c["timeline_start"]), float(c["timeline_end"])
    w = max(8, int(float(ef.get("w", 300)) * k * float(tr.get("scale", 1)) / 2) * 2)
    h = max(8, int(float(ef.get("h", 300)) * k * float(tr.get("scale", 1)) / 2) * 2)
    T = f"(t-{ini:.4f})"
    x = expr_kf(kf.get("x"), T, float(tr.get("x", 0))) if kf.get("x") else _f(float(tr.get("x", 0)))
    y = expr_kf(kf.get("y"), T, float(tr.get("y", 0))) if kf.get("y") else _f(float(tr.get("y", 0)))
    px = f"clip({W}/2+({x})*{k:.5f}-{w}/2\\,0\\,{W - w})"
    py = f"clip({H}/2+({y})*{k:.5f}-{h}/2\\,0\\,{H - h})"
    i = float(ef.get("intensity", 0.6))
    estilo = ef.get("style", "pixel")
    efe = (f"pixelize=w={int(6 + 40 * i)}:h={int(6 + 40 * i)}" if estilo == "pixel" else
           f"gblur=sigma={4 + 30 * i:.1f}" if estilo == "blur" else "drawbox=c=black:t=fill")
    a_, b_, m_, o = plan.etiqueta("ma"), plan.etiqueta("mb"), plan.etiqueta("mm"), plan.etiqueta("mo")
    plan.filtros.append(f"[{v}]split[{a_}][{b_}]")
    plan.filtros.append(f"[{b_}]crop=w={w}:h={h}:x='{px}':y='{py}',{efe}[{m_}]")
    plan.filtros.append(f"[{a_}][{m_}]overlay=x='{px}':y='{py}':eval=frame:enable='between(t,{ini:.4f},{fin:.4f})'[{o}]")
    return o


def _clip_visual(plan: Plan, c: dict, a: dict, ruta: Path, base: str, ctx: dict) -> str:
    W, H, k, fps, total = ctx["W"], ctx["H"], ctx["k"], ctx["fps"], ctx["total"]
    md = a.get("metadata") or {}
    es_img = a.get("type") == "image"
    sw, sh = int(md.get("width") or W), int(md.get("height") or H)
    tr = c.get("transform") or {}
    crop = c.get("crop") or None
    if crop and all(x in crop for x in ("x", "y", "w", "h")) and (crop["w"] < 0.999 or crop["h"] < 0.999):
        sw2, sh2 = sw * float(crop["w"]), sh * float(crop["h"])
    else:
        crop = None
        sw2, sh2 = sw, sh
    # tamaño «ajustado» al lienzo (contain) × escala del usuario
    fit = min(W / max(sw2, 1), H / max(sh2, 1))
    if c.get("fit") == "cover":
        fit = max(W / max(sw2, 1), H / max(sh2, 1))
    if c.get("_tam"):                       # tamaño exacto (textos convertidos a imagen)
        fit = c["_tam"][0] * k / max(sw2, 1)
    esc = float(tr.get("scale", 1))
    kf = _kf_dict(c)
    ini, fin = float(c["timeline_start"]), float(c["timeline_end"])
    dur = max(fin - ini, 1 / fps)
    segs = tramos_velocidad(c) if not es_img else [(0, dur, ini, 1.0)]
    capas = []
    ai = c.get("ai_filters") or {}
    rt = c.get("retouch") or {}
    for (s0, s1, t0, vel) in segs:
        d_out = (s1 - s0) / vel
        if es_img:
            idx = plan.entrada(["-loop", "1", "-framerate", str(fps), "-t", f"{dur + 0.1:.3f}", "-i", str(ruta)])
        else:
            idx = plan.entrada(["-ss", f"{max(s0, 0):.3f}", "-t", f"{(s1 - s0) + 0.05:.3f}", "-i", str(ruta)])
        cad = ["setpts=PTS-STARTPTS"]
        if abs(vel - 1) > 1e-3:
            cad.append(f"setpts=PTS/{vel:.4f}")
        if c.get("reverse") and not es_img:
            cad.append("reverse")
        if (c.get("speed") or {}).get("optical_flow") and vel < 0.99 and not es_img:
            cad.append(f"minterpolate=fps={fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1")
        cad.append(f"fps={fps}")
        if crop:
            cad.append(f"crop=iw*{float(crop['w']):.4f}:ih*{float(crop['h']):.4f}:iw*{float(crop['x']):.4f}:ih*{float(crop['y']):.4f}")
        if tr.get("flip_h"):
            cad.append("hflip")
        if tr.get("flip_v"):
            cad.append("vflip")
        # ---- mejora de imagen
        ve = ai.get("video_enhancer") or {}
        if isinstance(ve, dict) and ve.get("enabled"):
            cad.append("hqdn3d=2:1.5:3:3,unsharp=5:5:0.8:3:3:0.3")
        dn = float(ai.get("denoise", 0) or 0)
        if dn > 0.01:
            cad.append(f"hqdn3d={1 + dn * 6:.1f}:{1 + dn * 4:.1f}:{2 + dn * 8:.1f}:{2 + dn * 8:.1f}")
        if ai.get("deflicker"):
            cad.append("deflicker=size=7:mode=pm")
        estab = ai.get("stabilize")
        if estab:
            r_ = {"minimo": 16, True: 32, "recomendado": 32, "mas": 64}.get(estab, 32)
            cad.append(f"deshake=rx={r_}:ry={r_}:edge=mirror")
            if estab == "mas":
                cad.append("crop=iw*0.92:ih*0.92,scale=iw/0.92:ih/0.92")
        mb = float(ai.get("motion_blur", 0) or 0)
        if mb > 0.01 and not es_img:
            n_ = max(2, int(2 + mb * 6))
            cad.append(f"tmix=frames={n_}:weights='{' '.join(['1'] * n_)}'")
        rl = ai.get("relight")
        if rl == "facial":
            cad.append("eq=gamma=1.12:brightness=0.02,colorbalance=rm=0.04:bm=-0.03")
        elif rl == "ambiental":
            cad.append("curves=master='0/0.04 0.3/0.38 0.7/0.75 1/1'")
        elif rl == "creativa":
            cad.append("colorbalance=rs=-0.08:bs=0.12:rh=0.1:bh=-0.08,vignette=angle=0.5")
        if float(rt.get("iluminar", 0) or 0) > 0.01:
            cad.append(f"eq=gamma={1 + float(rt['iluminar']) * 0.25:.3f}")
        lab0 = plan.etiqueta("p")
        plan.filtros.append(f"[{idx}:v]{','.join(cad)}[{lab0}]")
        # ---- filtro de catálogo / LUT / suavizar piel con intensidad
        cur = _looks(plan, lab0, c, ctx)
        cad = list(filtros_color(c.get("color_grading") or {}, ctx, kf))
        for e in (c.get("effects") or []):            # efectos aplicados al clip
            cad += efecto_filtro(e.get("name"), e.get("intensity", 0.6))
        cad.append("format=rgba")
        ck = c.get("chroma_key") or {}
        if ck.get("enabled"):
            cad.append(f"colorkey=0x{_hex(ck.get('color'), '00FF00')}:{float(ck.get('similarity', 0.3)):.3f}:{float(ck.get('blend', 0.1)):.3f}")
            if float(ck.get("shadow", 0) or 0) > 0.01:
                cad.append(f"despill=type=green:mix={float(ck['shadow']):.2f}")
        lab1 = plan.etiqueta("c")
        plan.filtros.append(f"[{cur}]{','.join(cad)}[{lab1}]")
        cur = lab1
        # ---- máscara (se multiplica con la transparencia del chroma)
        msk = c.get("mask") or {}
        if msk.get("shape") and msk.get("shape") != "ninguna" and plan.tmp:
            mw = 640
            mh = max(2, int(mw * sh2 / max(sw2, 1)))
            mp = mascara_png(msk, mw, mh, plan.tmp / f"mask-{c.get('id', 'x')}-{t0:.2f}.png")
            mi = plan.entrada(["-loop", "1", "-framerate", str(fps), "-t", f"{d_out + 0.2:.3f}", "-i", str(mp)])
            m0, m1, v1, al, al2, o = (plan.etiqueta(x) for x in ("mk", "mr", "mv", "al", "ab", "mo"))
            plan.filtros.append(f"[{mi}:v]format=gray[{m0}]")
            plan.filtros.append(f"[{m0}][{cur}]scale2ref=w=rw:h=rh[{m1}][{v1}]")
            plan.filtros.append(f"[{v1}]split[{v1}a][{v1}b]")
            plan.filtros.append(f"[{v1}a]alphaextract[{al}]")
            plan.filtros.append(f"[{al}][{m1}]blend=all_mode=multiply[{al2}]")
            plan.filtros.append(f"[{v1}b][{al2}]alphamerge[{o}]")
            cur = o
        cad = []
        w0, h0 = max(2, sw2 * fit * esc), max(2, sh2 * fit * esc)
        if kf.get("scale"):
            e = expr_kf(kf["scale"], "t", esc)
            cad.append(f"scale=w='trunc({sw2 * fit:.2f}*({e})/2)*2':h='trunc({sh2 * fit:.2f}*({e})/2)*2':eval=frame")
        else:
            cad.append(f"scale={int(w0 / 2) * 2}:{int(h0 / 2) * 2}:flags=lanczos")
        rot = float(tr.get("rotation", 0))
        if kf.get("rotation"):
            e = expr_kf(kf["rotation"], "t", rot)
            cad.append(f"rotate=a='({e})*PI/180':ow='hypot(iw,ih)':oh='hypot(iw,ih)':c=none")
        elif abs(rot) > 0.05:
            cad.append(f"rotate=a={rot * math.pi / 180:.5f}:ow='rotw({rot * math.pi / 180:.5f})':oh='roth({rot * math.pi / 180:.5f})':c=none")
        op = float(tr.get("opacity", 1))
        if kf.get("opacity"):
            e = expr_kf(kf["opacity"], "T", op)
            cad.append(f"geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip({e},0,1)'")
        elif op < 0.999:
            cad.append(f"colorchannelmixer=aa={max(op, 0):.3f}")
        # transiciones (entrada en el primer tramo, salida en el último)
        local_ini = t0 - ini
        ti = c.get("transition_in") or {}
        to = c.get("transition_out") or {}
        primero = (t0 - ini) < 1e-3
        di = float(ti.get("duration", 0.4))
        tipo_in = ti.get("type")
        if primero and tipo_in in ("fundido", "fade", "disolver"):
            cad.append(f"fade=t=in:st=0:d={di:.3f}:alpha=1")
        if primero and tipo_in in ("negro", "blanco", "luz"):
            cad.append(f"fade=t=in:st=0:d={di:.3f}:color={'black' if tipo_in == 'negro' else 'white'}")
        if primero and tipo_in == "desenfoque":
            cad.append(f"boxblur=luma_radius=20:chroma_radius=10:enable='lt(t,{di * 0.6:.3f})',fade=t=in:st=0:d={di:.3f}:alpha=1")
        if primero and tipo_in == "glitch":
            cad.append(f"rgbashift=rh=14:bh=-14:enable='lt(t,{di:.3f})',noise=alls=40:allf=t:enable='lt(t,{di:.3f})'")
        if primero and tipo_in == "circulo":
            cad.append(f"geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*if(lt(T,{di:.3f}),lte(hypot(X-W/2,Y-H/2),hypot(W,H)/2*T/{di:.3f}),1)'")
        last = abs((t0 + d_out) - fin) < 0.05
        do = float(to.get("duration", 0.4))
        if last and to.get("type") in ("fundido", "fade"):
            cad.append(f"fade=t=out:st={max(d_out - do, 0):.3f}:d={do:.3f}:alpha=1")
        if last and to.get("type") in ("negro", "blanco", "luz"):
            cad.append(f"fade=t=out:st={max(d_out - do, 0):.3f}:d={do:.3f}:color={'black' if to['type'] == 'negro' else 'white'}")
        if primero and tipo_in in ("zoom", "camara") and not kf.get("scale"):
            z0 = 1.25 if tipo_in == "zoom" else 1.6
            cad.append(f"scale=w='iw*if(lt(t,{di:.3f}),{z0}-{z0 - 1:.2f}*t/{di:.3f},1)':h='ih*if(lt(t,{di:.3f}),{z0}-{z0 - 1:.2f}*t/{di:.3f},1)':eval=frame")
        cad.append(f"setpts=PTS+{t0:.4f}/TB")
        lab = plan.etiqueta("v")
        plan.filtros.append(f"[{cur}]{','.join(cad)}[{lab}]")
        capas.append((lab, t0, t0 + d_out, local_ini))
    # overlay de cada tramo
    blend = c.get("blend", "normal")
    for (lab, a0, a1, local_ini) in capas:
        T = f"(t-{ini:.4f})"
        x = expr_kf(kf.get("x"), T, float(tr.get("x", 0))) if kf.get("x") else _f(float(tr.get("x", 0)))
        y = expr_kf(kf.get("y"), T, float(tr.get("y", 0))) if kf.get("y") else _f(float(tr.get("y", 0)))
        ox = f"(W-w)/2+({x})*{k:.5f}"
        oy = f"(H-h)/2+({y})*{k:.5f}"
        ti = c.get("transition_in") or {}
        if ti.get("type", "").startswith("deslizar") and local_ini < 1e-3:
            d = float(ti.get("duration", 0.4))
            prog = f"max(0,1-(t-{ini:.4f})/{d:.3f})"
            if ti["type"] == "deslizar_izq":
                ox += f"+W*{prog}"
            elif ti["type"] == "deslizar_der":
                ox += f"-W*{prog}"
            else:
                oy += f"+H*{prog}"
        if ti.get("type") == "sacudida" and local_ini < 1e-3:
            d = float(ti.get("duration", 0.4))
            ox += f"+if(lt(t-{ini:.4f},{d:.3f}),sin((t-{ini:.4f})*60)*W*0.03*(1-(t-{ini:.4f})/{d:.3f}),0)"
        en = f"between(t,{a0:.4f},{a1 - 1e-3:.4f})"
        o = plan.etiqueta("b")
        if blend in BLEND and blend != "normal":
            capa = plan.etiqueta("ly")
            bg = "white" if blend in ("multiply", "darken") else "black"
            plan.filtros.append(f"color=c={bg}:s={W}x{H}:r={fps}:d={total:.3f},format=rgba[{capa}c]")
            plan.filtros.append(f"[{capa}c][{lab}]overlay=x='{ox}':y='{oy}':eval=frame:eof_action=pass:enable='{en}'[{capa}]")
            ga, gb = plan.etiqueta("ga"), plan.etiqueta("gb")
            plan.filtros.append(f"[{base}]format=gbrp[{ga}]")
            plan.filtros.append(f"[{capa}]format=gbrp[{gb}]")
            plan.filtros.append(f"[{ga}][{gb}]blend=all_mode={blend}:all_opacity={float(tr.get('opacity', 1)):.3f}:enable='{en}',format={ctx['px']}[{o}]")
        else:
            plan.filtros.append(f"[{base}][{lab}]overlay=x='{ox}':y='{oy}':eval=frame:eof_action=pass:enable='{en}',format={ctx['px']}[{o}]")
        base = o
    return base


# ------------------------------------------------------------------ audio
VOCES = {
    "grave": "asetrate=48000*0.8,aresample=48000,atempo=1.25",
    "ardilla": "asetrate=48000*1.45,aresample=48000,atempo=0.6897",
    "monstruo": "asetrate=48000*0.65,aresample=48000,atempo=1.5385,aecho=0.8:0.7:40:0.4",
    "eco": "aecho=0.8:0.88:60|120:0.4|0.25",
    "megafono": "highpass=f=500,lowpass=f=3200,volume=2.2,alimiter=limit=0.8,aecho=0.8:0.5:20:0.2",
    "radio": "highpass=f=300,lowpass=f=3400,acompressor=threshold=-25dB:ratio=6",
    "telefono": "highpass=f=400,lowpass=f=2800,volume=1.6",
    "robot": "afftfilt=real='hypot(re\\,im)*sin(0)':imag='hypot(re\\,im)*cos(0)':win_size=512:overlap=0.75",
    "susurro": "afftfilt=real='hypot(re\\,im)*cos((random(0)*2-1)*2*3.14)':imag='hypot(re\\,im)*sin((random(1)*2-1)*2*3.14)':win_size=128:overlap=0.8",
    "coro": "chorus=0.5:0.9:50|60|40:0.4|0.32|0.3:0.25|0.4|0.3:2|2.3|1.3",
    "vibrato": "vibrato=f=6:d=0.5",
    "estadio": "aecho=0.8:0.9:500|1000:0.3|0.2,chorus=0.6:0.9:55:0.4:0.25:2",
}


def _clip_audio(plan: Plan, c: dict, ruta: Path, total: float) -> None:
    ai = c.get("ai_filters") or {}
    kf = _kf_dict(c)
    mantener_tono = (c.get("speed") or {}).get("keep_pitch", True)
    for (s0, s1, t0, vel) in tramos_velocidad(c):
        idx = plan.entrada(["-ss", f"{max(s0, 0):.3f}", "-t", f"{(s1 - s0) + 0.05:.3f}", "-i", str(ruta)])
        cad = ["asetpts=PTS-STARTPTS", "aresample=48000", "aformat=channel_layouts=stereo"]
        if c.get("reverse"):
            cad.append("areverse")
        voz = ai.get("vocal")                    # aislar voz (centro) o quitarla (karaoke)
        if voz == "aislar":
            cad += ["pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1", "dialoguenhance", "highpass=f=90", "lowpass=f=9000"]
        elif voz == "quitar":
            cad += ["pan=stereo|c0=c0-c1|c1=c1-c0"]
        tono = float(c.get("pitch", 0))           # semitonos
        if abs(tono) > 0.01:
            f = 2 ** (tono / 12)
            cad += [f"asetrate={48000 * f:.0f}", "aresample=48000", _atempo(1 / f)]
        if abs(vel - 1) > 1e-3:
            if mantener_tono:
                cad.append(_atempo(vel))
            else:
                cad += [f"asetrate={48000 * vel:.0f}", "aresample=48000"]
        if ai.get("noise_remover"):
            cad += ["highpass=f=70", "afftdn=nf=-25:tn=1", "lowpass=f=14000"]
        if ai.get("voice_enhancer"):
            cad += ["highpass=f=80", "equalizer=f=200:t=q:w=1:g=-2", "equalizer=f=3000:t=q:w=1.2:g=3",
                    "acompressor=threshold=-20dB:ratio=3:attack=10:release=200", "alimiter=limit=0.95"]
        if c.get("voice_changer") and VOCES.get(c["voice_changer"]):
            cad.append(VOCES[c["voice_changer"]])
        if c.get("normalize"):
            cad.append("loudnorm=I=-16:TP=-1.5:LRA=11")
        bal = float(c.get("balance", 0) or 0)       # -1 izquierda … 1 derecha
        if abs(bal) > 0.01:
            gl, gr = min(1, 1 - bal), min(1, 1 + bal)
            cad.append(f"pan=stereo|c0={gl:.3f}*c0|c1={gr:.3f}*c1")
        canal = c.get("channel")                   # relleno de canales
        if canal == "izq":
            cad.append("pan=stereo|c0=c0|c1=c0")
        elif canal == "der":
            cad.append("pan=stereo|c0=c1|c1=c1")
        elif canal == "mono":
            cad.append("pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1")
        vol = float(c.get("volume", 1))
        if kf.get("volume"):
            cad.append(f"volume='{expr_kf(kf['volume'], 't', vol)}':eval=frame")
        elif abs(vol - 1) > 1e-3:
            cad.append(f"volume={vol:.3f}")
        d_out = (s1 - s0) / vel
        fi, fo = float(c.get("fade_in", 0)), float(c.get("fade_out", 0))
        if fi > 0 and abs(t0 - float(c["timeline_start"])) < 1e-3:
            cad.append(f"afade=t=in:st=0:d={fi:.3f}")
        if fo > 0 and abs(t0 + d_out - float(c["timeline_end"])) < 0.05:
            cad.append(f"afade=t=out:st={max(d_out - fo, 0):.3f}:d={fo:.3f}")
        cad.append(f"atrim=0:{d_out:.3f}")
        ms = int(round(t0 * 1000))
        if ms > 0:
            cad.append(f"adelay={ms}|{ms}")
        lab = plan.etiqueta("a")
        plan.filtros.append(f"[{idx}:a]{','.join(cad)}[{lab}]")
        plan.audios.append(lab)


def encoders_hw() -> dict:
    return {n: media.tiene_encoder(n) for n in ("h264_nvenc", "hevc_nvenc", "h264_qsv", "hevc_qsv", "h264_amf",
                                                  "hevc_amf", "h264_videotoolbox", "hevc_videotoolbox", "libx265",
                                                  "prores_ks", "libvpx-vp9", "libsvtav1", "libaom-av1", "av1_nvenc",
                                                  "av1_qsv", "av1_amf")}


BITRATE_NIVEL = {"bajo": 0.06, "recomendado": 0.1, "alto": 0.16}


def _codec(o: dict, W: int, H: int, fps: int, total: float, audio: bool) -> list[str]:
    codec = o.get("codec", "h264")
    fmt = o.get("formato", "mp4")
    calidad = o.get("calidad", "alta")          # baja | media | alta | maxima
    crf = {"baja": 28, "media": 23, "alta": 19, "maxima": 16}.get(calidad, 19)
    br = None
    if o.get("peso_mb"):                         # compresión inteligente: bitrate para llegar al peso objetivo
        kbps = max(200, int(float(o["peso_mb"]) * 8192 / max(total, 1) - (128 if audio else 0)))
        br = f"{kbps}k"
    elif o.get("bitrate") in BITRATE_NIVEL:      # bajo / recomendado / alto (según resolución y FPS)
        br = f"{int(W * H * fps * BITRATE_NIVEL[o['bitrate']] / 1000)}k"
    elif o.get("bitrate"):
        br = str(o["bitrate"])
    hw = o.get("hw", "auto")                     # auto (solo CPU) | gpu (la primera disponible) | nombre exacto
    hdr = o.get("hdr") in ("hlg", "pq")
    out: list[str] = []
    if o.get("alfa"):                            # ProRes 4444 con canal alfa (clips compuestos)
        out = ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-r", str(fps)]
        return out + (["-c:a", "pcm_s16le"] if audio else [])
    if fmt == "gif":
        return ["-loop", "0"]
    if fmt == "webm" or codec == "vp9":
        out = ["-c:v", "libvpx-vp9", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4"]
        out += ["-b:v", br] if br else ["-crf", str(crf + 12), "-b:v", "0"]
        if audio:
            out += ["-c:a", "libopus", "-b:a", "160k"]
        return out + ["-r", str(fps)]
    if codec == "prores":
        out = ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"]
        if audio:
            out += ["-c:a", "pcm_s16le"]
        return out + ["-r", str(fps)]
    if codec == "av1":
        enc = next((e for e in (["av1_nvenc", "av1_qsv", "av1_amf"] if hw == "gpu" else []) + ["libsvtav1", "libaom-av1"]
                    if media.tiene_encoder(e)), None)
        if not enc:
            raise ErrorRender("Tu FFmpeg no tiene codificador AV1")
        out = ["-c:v", enc]
        if enc == "libsvtav1":
            out += ["-preset", "8"] + (["-b:v", br] if br else ["-crf", str(crf + 10)])
        elif enc == "libaom-av1":
            out += ["-cpu-used", "6", "-row-mt", "1"] + (["-b:v", br] if br else ["-crf", str(crf + 10), "-b:v", "0"])
        else:
            out += ["-b:v", br or f"{int(W * H * fps * 0.06 / 1000)}k"]
        out += ["-pix_fmt", "yuv420p10le" if hdr else "yuv420p", "-r", str(fps)]
        if audio:
            out += ["-c:a", "aac", "-b:a", "192k"]
        return out + (["-movflags", "+faststart"] if fmt in ("mp4", "mov") else [])
    if hdr:                                      # HDR: HEVC 10 bits con metadatos BT.2020 (HLG o PQ)
        trc = "arib-std-b67" if o["hdr"] == "hlg" else "smpte2084"
        out = ["-c:v", "libx265", "-preset", o.get("preset", "medium"), "-tag:v", "hvc1",
               "-x265-params", f"log-level=error:colorprim=bt2020:transfer={trc}:colormatrix=bt2020nc" + (":hdr10-opt=1" if o["hdr"] == "pq" else ""),
               "-color_primaries", "bt2020", "-color_trc", trc, "-colorspace", "bt2020nc"]
        out += ["-b:v", br] if br else ["-crf", str(crf + 2)]
        out += ["-pix_fmt", "yuv420p10le", "-r", str(fps)]
        if audio:
            out += ["-c:a", "aac", "-b:a", "192k"]
        return out + ["-movflags", "+faststart"]
    cand = ["hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox"] if codec == "h265" else \
           ["h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox"]
    if hw == "gpu" or o.get("usar_gpu"):
        enc = next((e for e in cand if media.tiene_encoder(e)), None)
    elif hw in cand:
        enc = hw if media.tiene_encoder(hw) else None
    else:
        enc = None
    if enc:
        out = ["-c:v", enc]
        out += ["-b:v", br] if br else (["-cq", str(crf + 2)] if "nvenc" in enc else ["-global_quality", str(crf + 2)] if "qsv" in enc else ["-b:v", f"{int(W * H * fps * 0.00012)}k"])
    elif codec == "h265" and media.tiene_encoder("libx265"):
        out = ["-c:v", "libx265", "-preset", o.get("preset", "medium"), "-tag:v", "hvc1", "-x265-params", "log-level=error"]
        out += ["-b:v", br] if br else ["-crf", str(crf + 3)]
    else:
        out = ["-c:v", "libx264", "-preset", o.get("preset", "medium"), "-profile:v", "high",
               "-level", media.nivel_h264(W, H, fps)]
        out += ["-b:v", br, "-maxrate", br, "-bufsize", br] if br else ["-crf", str(crf)]
    out += ["-pix_fmt", "yuv420p", "-r", str(fps)]
    if audio:
        out += ["-c:a", "aac", "-b:a", "192k"]
    if fmt in ("mp4", "mov"):
        out += ["-movflags", "+faststart"]
    return out


_version_ff: int | None = None


def version_ffmpeg() -> int:
    global _version_ff
    if _version_ff is None:
        try:
            out = subprocess.run([FFMPEG, "-version"], capture_output=True, text=True, timeout=20).stdout
            m = re.search(r"version (?:n)?(\d+)\.", out)
            _version_ff = int(m.group(1)) if m else 7
        except (OSError, subprocess.TimeoutExpired):
            _version_ff = 7
    return _version_ff


def opcion_grafo(grafo: str, archivo: Path) -> list[str]:
    """Grafos cortos van en la línea de comandos; los largos en un archivo (FFmpeg 7+ usa «-/filter_complex»,
    las versiones viejas «-filter_complex_script»)."""
    if len(grafo) < 6000:
        return ["-filter_complex", grafo]
    return ["-/filter_complex", str(archivo)] if version_ffmpeg() >= 7 else ["-filter_complex_script", str(archivo)]


# ------------------------------------------------------------------ cola de render con progreso
class Cola:
    """Un render pesado a la vez (poca RAM); los trabajos se ven con su progreso en /api/studio/render."""

    def __init__(self) -> None:
        self.trabajos: dict[str, dict] = {}
        self._sem = threading.Semaphore(1)
        self._procs: dict[str, subprocess.Popen] = {}

    def lista(self) -> list[dict]:
        return sorted(self.trabajos.values(), key=lambda j: j["creado"], reverse=True)

    def nuevo(self, tipo: str, nombre: str, fn, **extra) -> dict:
        jid = f"r{int(time.time() * 1000)}"
        j = {"id": jid, "tipo": tipo, "nombre": nombre, "estado": "en cola", "progreso": 0, "mensaje": "En cola…",
             "creado": time.time(), "archivo": None, **extra}
        self.trabajos[jid] = j

        def correr():
            with self._sem:
                if j["estado"] == "cancelado":
                    return
                j.update(estado="renderizando", mensaje="Renderizando…")
                try:
                    r = fn(j)
                    j.update(estado="listo", progreso=100, mensaje="Listo", **(r or {}))
                except Exception as e:  # noqa: BLE001
                    if j["estado"] != "cancelado":
                        log.exception("Render %s falló", jid)
                        j.update(estado="error", mensaje=str(e)[-800:])
                finally:
                    self._procs.pop(jid, None)
        threading.Thread(target=correr, daemon=True, name=f"studio-{jid}").start()
        return j

    def cancelar(self, jid: str) -> None:
        j = self.trabajos.get(jid)
        if not j:
            return
        j["estado"] = "cancelado"
        j["mensaje"] = "Cancelado"
        p = self._procs.get(jid)
        if p and p.poll() is None:
            p.kill()

    def ejecutar(self, j: dict, cmd: list[str], total: float) -> None:
        log.info("studio ffmpeg: %s", " ".join(map(str, cmd))[:4000])
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
                             errors="replace")
        self._procs[j["id"]] = p
        err: list[str] = []
        threading.Thread(target=lambda: err.extend(p.stderr.readlines()), daemon=True).start()
        t0 = time.time()
        for linea in p.stdout:
            if linea.startswith("out_time_us=") and total > 0:
                try:
                    x = min(int(linea.split("=")[1]) / 1e6 / total, 1.0)
                    j["progreso"] = round(x * 99, 1)
                    pasado = time.time() - t0
                    if x > 0.02:
                        j["mensaje"] = f"Renderizando… {x * 100:.0f}% · faltan ~{max(0, pasado / x - pasado):.0f} s"
                except ValueError:
                    pass
        p.wait()
        if j["estado"] == "cancelado":
            raise ErrorRender("Cancelado")
        if p.returncode != 0:
            raise ErrorRender("FFmpeg: " + "".join(err)[-1500:])


cola = Cola()


# ------------------------------------------------------------------ utilidades rápidas
def recortar_rapido(fuente: Path, ini: float, fin: float, destino: Path, exacto: bool = False) -> list[str]:
    """Video Trimmer: copia directa del stream (sin recodificar, instantáneo). Con `exacto`, recodifica para
    cortar en el cuadro justo."""
    if exacto:
        return [FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error",
                "-ss", f"{ini:.3f}", "-i", str(fuente), "-t", f"{fin - ini:.3f}", "-c:v", "libx264", "-crf", "18",
                "-preset", "fast", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(destino)]
    return [FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error",
            "-ss", f"{ini:.3f}", "-i", str(fuente), "-t", f"{fin - ini:.3f}", "-map", "0", "-c", "copy",
            "-avoid_negative_ts", "make_zero", str(destino)]


def convertir(fuente: Path, destino: Path, formato: str, opciones: dict, total: float) -> list[str]:
    base = [FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error",
            "-i", str(fuente)]
    if formato == "gif":
        fps = int(opciones.get("fps", 12))
        ancho = int(opciones.get("ancho", 480))
        return base + ["-vf", f"fps={fps},scale={ancho}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
                       "-loop", "0", str(destino)]
    if formato in ("mp3", "wav", "m4a"):
        c = {"mp3": ["-c:a", "libmp3lame", "-b:a", "256k"], "wav": ["-c:a", "pcm_s16le"], "m4a": ["-c:a", "aac", "-b:a", "256k"]}[formato]
        return base + ["-vn", *c, str(destino)]
    o = {"formato": "webm" if formato == "webm" else formato, "codec": opciones.get("codec", "h264"),
         "calidad": opciones.get("calidad", "alta"), "peso_mb": opciones.get("peso_mb")}
    info = media.probe(fuente)
    W, H = info["ancho"] or 1280, info["alto"] or 720
    vf = []
    if opciones.get("alto"):
        vf = ["-vf", f"scale=-2:{int(opciones['alto'])}:flags=lanczos"]
        H = int(opciones["alto"])
        W = int(W * H / max(info["alto"], 1))
    return base + vf + _codec(o, W, H, int(round(info["fps"] or 30)), total, info["tiene_audio"]) + [str(destino)]


def mejorar_video(fuente: Path, destino: Path, o: dict, info: dict) -> list[str]:
    """Video Enhancer local: reducción de ruido, nitidez, estabilización, luz/color automáticos y súper
    resolución por escalado Lanczos de alta calidad (hasta 4K / 8K)."""
    vf = []
    if o.get("denoise", True):
        vf.append("hqdn3d=3:2:4:4")
    if o.get("estabilizar"):
        vf.append("deshake=rx=32:ry=32")
    if o.get("luz", True):
        vf.append("eq=contrast=1.05:saturation=1.08:gamma=1.03")
        vf.append("normalize=blackpt=black:whitept=white:smoothing=24:independence=0.3")
    destino_alto = int(o.get("alto") or 0)
    if destino_alto and destino_alto > info.get("alto", 0):
        vf.append(f"scale=-2:{destino_alto}:flags=lanczos+accurate_rnd+full_chroma_int")
    if o.get("nitidez", True):
        vf.append("unsharp=5:5:0.9:5:5:0.0" if not o.get("rostros") else "unsharp=7:7:1.2:5:5:0.2")
    if o.get("fps60"):
        vf.append("minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:vsbmc=1")
    alto = destino_alto or info.get("alto", 1080)
    ancho = int(info.get("ancho", 1920) * alto / max(info.get("alto", 1080), 1))
    return [FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error",
            "-i", str(fuente), "-vf", ",".join(vf) or "null",
            *_codec({"codec": o.get("codec", "h264"), "calidad": "maxima"}, ancho, alto,
                    60 if o.get("fps60") else int(round(info.get("fps") or 30)), info.get("duracion", 0),
                    info.get("tiene_audio", True)), str(destino)]


def limpiar_audio(fuente: Path, destino: Path, ruido: bool, voz: bool, video: bool) -> list[str]:
    af = []
    if ruido:
        af += ["highpass=f=70", "afftdn=nf=-28:tn=1", "lowpass=f=14000"]
    if voz:
        af += ["highpass=f=80", "equalizer=f=200:t=q:w=1:g=-2", "equalizer=f=3000:t=q:w=1.2:g=3.5",
               "acompressor=threshold=-20dB:ratio=3:attack=8:release=180", "loudnorm=I=-16:TP=-1.5"]
    cmd = [FFMPEG, "-y", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-loglevel", "error",
           "-i", str(fuente), "-af", ",".join(af) or "anull"]
    if video:
        cmd += ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k"]
    else:
        cmd += ["-vn", "-c:a", "pcm_s16le" if str(destino).endswith(".wav") else "aac"]
    return cmd + [str(destino)]


# ------------------------------------------------------------------ análisis de medios
def picos_audio(fuente: Path, puntos_por_seg: int = 20) -> list[float]:
    """Forma de onda para el timeline (picos 0..1)."""
    sr = 8000
    paso = sr // puntos_por_seg
    p = subprocess.Popen([FFMPEG, "-v", "error", "-nostdin", "-i", str(fuente), "-vn", "-ac", "1", "-ar", str(sr),
                          "-f", "s16le", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    import numpy as np
    out = []
    while True:
        b = p.stdout.read(paso * 2 * 200)
        if not b:
            break
        x = np.abs(np.frombuffer(b[: len(b) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768.0)
        n = len(x) // paso
        if n:
            out += [round(float(v), 3) for v in x[: n * paso].reshape(n, paso).max(axis=1)]
    p.wait()
    m = max(out) if out else 1
    return [round(v / m, 3) for v in out] if m > 0 else out


def detectar_beats(fuente: Path) -> dict:
    """Detector de beats (sin librerías extra): flujo de energía por bandas + elección del tempo por
    autocorrelación + rejilla de beats alineada a los golpes."""
    import numpy as np
    sr, hop = 11025, 256
    p = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-i", str(fuente), "-vn", "-ac", "1", "-ar", str(sr),
                        "-f", "f32le", "-"], capture_output=True)
    x = np.frombuffer(p.stdout, dtype=np.float32)
    if len(x) < sr * 2:
        return {"bpm": 0, "beats": [], "golpes": []}
    n = (len(x) - 1024) // hop
    frames = np.lib.stride_tricks.as_strided(x, shape=(n, 1024), strides=(x.strides[0] * hop, x.strides[0]))
    spec = np.abs(np.fft.rfft(frames * np.hanning(1024), axis=1))
    spec = np.log1p(spec * 10)
    flux = np.maximum(spec[1:] - spec[:-1], 0).sum(axis=1)
    flux = (flux - flux.mean()) / (flux.std() + 1e-6)
    fps_o = sr / hop
    # tempo por autocorrelación entre 70 y 180 BPM
    ac = np.correlate(flux, flux, mode="full")[len(flux) - 1:]
    lags = np.arange(len(ac))
    bpms = 60 * fps_o / np.maximum(lags, 1)
    ok = (bpms >= 70) & (bpms <= 180)
    if not ok.any():
        return {"bpm": 0, "beats": [], "golpes": []}
    lag = int(lags[ok][np.argmax(ac[ok])])
    bpm = 60 * fps_o / lag
    # fase: el desfase que más energía acumula
    fase = int(np.argmax([flux[f::lag].sum() for f in range(lag)]))
    beats = [round((f + 1) / fps_o, 3) for f in range(fase, len(flux), lag)]
    # golpes fuertes (onsets) para cortes
    umbral = np.percentile(flux, 92)
    golpes, ult = [], -1.0
    for i in range(1, len(flux) - 1):
        if flux[i] > umbral and flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]:
            t = (i + 1) / fps_o
            if t - ult > 0.25:
                golpes.append(round(t, 3))
                ult = t
    return {"bpm": round(float(bpm), 1), "beats": beats, "golpes": golpes}


def silencios(fuente: Path, umbral_db: float = -35, minimo: float = 0.45) -> list[tuple[float, float]]:
    r = subprocess.run([FFMPEG, "-hide_banner", "-nostdin", "-i", str(fuente), "-vn",
                        "-af", f"silencedetect=noise={umbral_db}dB:d={minimo}", "-f", "null", "-"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    out, ini = [], None
    for linea in r.stderr.splitlines():
        m = re.search(r"silence_start: ([\d.]+)", linea)
        if m:
            ini = float(m.group(1))
        m = re.search(r"silence_end: ([\d.]+)", linea)
        if m and ini is not None:
            out.append((ini, float(m.group(1))))
            ini = None
    return out


def escenas(fuente: Path, umbral: float = 0.32) -> list[float]:
    """Cambios de plano (Smart Editor)."""
    r = subprocess.run([FFMPEG, "-hide_banner", "-nostdin", "-i", str(fuente), "-an",
                        "-vf", f"scale=320:-2,select='gt(scene,{umbral})',showinfo", "-f", "null", "-"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    return [round(float(m.group(1)), 3) for m in re.finditer(r"pts_time:([\d.]+)", r.stderr)]


def tira(fuente: Path, destino: Path, dur: float, n: int = 16, alto: int = 72) -> Path:
    """Miniaturas del clip en el timeline (una tira horizontal de N cuadros)."""
    fps = n / max(dur, 0.5)
    media.run([FFMPEG, "-y", "-v", "error", "-nostdin", "-i", str(fuente), "-vf",
               f"fps={fps:.5f},scale=-2:{alto},tile={n}x1", "-frames:v", "1", "-q:v", "5", str(destino)], timeout=300)
    return destino


def cuadro(fuente: Path, t: float, destino: Path) -> Path:
    media.run([FFMPEG, "-y", "-v", "error", "-nostdin", "-ss", f"{max(t, 0):.3f}", "-i", str(fuente),
               "-frames:v", "1", "-q:v", "2", str(destino)], timeout=60)
    return destino


def tiene_alfa(fuente: Path) -> bool:
    try:
        r = subprocess.run([media.FFPROBE, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=pix_fmt",
                            "-of", "default=nw=1:nk=1", str(fuente)], capture_output=True, text=True, timeout=30)
        return any(x in r.stdout for x in ("yuva", "rgba", "argb", "bgra", "gbrap", "ya8"))
    except (OSError, subprocess.TimeoutExpired):
        return False


def proxy(fuente: Path, destino: Path) -> Path:
    """Proxy liviano ≤720p H.264 para editar fluido; el render final usa el original. Los videos con
    transparencia (clips compuestos, fondo quitado) usan VP9 con alfa para que el visor también la muestre."""
    if destino.suffix == ".webm":
        media.run([FFMPEG, "-y", "-v", "error", "-nostdin", "-i", str(fuente), "-vf", "scale=-2:'min(720,ih)',format=yuva420p",
                   "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "2M", "-deadline", "realtime", "-cpu-used", "8",
                   "-auto-alt-ref", "0", "-c:a", "libopus", "-b:a", "96k", str(destino)])
        return destino
    media.run([FFMPEG, "-y", "-v", "error", "-nostdin", "-i", str(fuente), "-vf", "scale=-2:'min(720,ih)'",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-g", "15", "-c:a", "aac", "-b:a", "128k",
               "-movflags", "+faststart", str(destino)])
    return destino


__all__ = ["construir_comando", "cola", "tam_export", "duracion_proyecto", "picos_audio", "detectar_beats",
           "silencios", "escenas", "tira", "cuadro", "proxy", "recortar_rapido", "convertir", "mejorar_video",
           "limpiar_audio", "FILTROS_COLOR", "EFECTOS", "TRANSICIONES", "BLEND", "encoders_hw", "json", "shutil"]
