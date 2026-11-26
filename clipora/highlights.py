"""Highlights: un video resumen en alta calidad con los mejores momentos de tus clips o de tus videos.

Cómo se arma (pensado para usar poca RAM):
1. Se eligen los momentos: de los clips (los de mejor puntaje, y de cada uno su parte más fuerte) o, de un
   video, los picos de energía del audio ajustados a frases completas.
2. Cada momento se renderiza solo, en alta calidad (encuadre del clip, subtítulos opcionales, volumen parejo).
3. Se unen con la transición elegida (corte, fundido, negro, blanco, deslizar, zoom, círculo). Con muchos
   momentos se unen por grupos de 8, así FFmpeg nunca abre más de 8 videos a la vez.
"""
from __future__ import annotations

import copy
import json
import logging
import shutil
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from . import media, momentos, subtitulos
from .store import DATA, escribir_json, leer_json, nuevo_id, store

log = logging.getLogger("clipora.highlights")
P_HL = DATA / "highlights.json"
DIR_HL = DATA / "highlights"
DIR_HL.mkdir(exist_ok=True)
_cola = ThreadPoolExecutor(max_workers=1, thread_name_prefix="highlights")
_lock = threading.RLock()

TRANSICIONES = {"corte": None, "fundido": "fade", "negro": "fadeblack", "blanco": "fadewhite",
                "deslizar": "slideleft", "zoom": "zoomin", "circulo": "circleopen"}
CALIDAD = {"alta": (18, "medium"), "maxima": (15, "slow"), "rapida": (21, "veryfast")}
DEFECTO = {"fuente": "clips", "proyectos": [], "clips": [], "duracion": 60, "por_momento": 12, "formato": "original",
           "orden": "cronologico", "transicion": "fundido", "titulo": "", "subtitulos": False, "calidad": "alta",
           "nombre": ""}


# ------------------------------------------------------------------ registro de trabajos
def lista() -> list[dict]:
    return leer_json(P_HL, []) or []


def _guardar(h: dict) -> dict:
    with _lock:
        escribir_json(P_HL, [x for x in lista() if x["id"] != h["id"]] + [h])
    return h


def _upd(hid: str, **campos) -> None:
    with _lock:
        hs = lista()
        for h in hs:
            if h["id"] == hid:
                h.update(campos)
        escribir_json(P_HL, hs)


def borrar(hid: str) -> None:
    with _lock:
        escribir_json(P_HL, [x for x in lista() if x["id"] != hid])
    shutil.rmtree(DIR_HL / hid, ignore_errors=True)
    (DIR_HL / f"{hid}.mp4").unlink(missing_ok=True)
    (DIR_HL / f"{hid}.jpg").unlink(missing_ok=True)


def crear(op: dict) -> dict:
    o = {**DEFECTO, **{k: v for k, v in (op or {}).items() if k in DEFECTO}}
    o["duracion"] = int(min(max(float(o["duracion"]), 15), 1800))
    o["por_momento"] = float(min(max(float(o["por_momento"]), 3), 60))
    h = {"id": nuevo_id("hl-"), "creado": time.time(), "estado": "en cola", "progreso": 0, "mensaje": "En cola…",
         "opciones": o, "espacio": store.espacio_actual(),
         "nombre": o["nombre"] or f"Highlights {time.strftime('%d/%m %H:%M')}"}
    _guardar(h)
    _cola.submit(_trabajar, h["id"])
    return h


# ------------------------------------------------------------------ elegir los momentos
def _ventana_fuerte(fuente: str, a: float, b: float, largo: float) -> tuple[float, float]:
    """Dentro de [a, b], la ventana de `largo` segundos con más energía (risas, gritos, la parte que pega)."""
    if b - a <= largo + 0.3:
        return a, b
    paso = 0.25
    db = media.energia_audio(fuente, paso=paso, inicio=a, duracion=b - a)
    n = max(1, int(largo / paso))
    if len(db) <= n:
        return a, min(b, a + largo)
    suma = np.convolve(db - db.min(), np.ones(n), mode="valid")
    i = int(np.argmax(suma))
    ini = a + i * paso
    return round(ini, 2), round(min(b, ini + largo), 2)


def _cortar_planos(planos: list[dict], a: float, b: float) -> list[dict]:
    out = []
    for pl in planos:
        x, y = max(a, float(pl["inicio"])), min(b, float(pl["fin"]))
        if y - x >= 0.2:
            out.append({**copy.deepcopy(pl), "inicio": round(x, 3), "fin": round(y, 3)})
    return out


def _momentos(o: dict) -> list[dict]:
    """[{pid, ini, fin, puntaje, planos?, palabras, estilo, sub_pos, titulo}] en orden final."""
    from . import trabajos
    objetivo, largo = o["duracion"], o["por_momento"]
    proyectos = {p["id"]: p for p in store.proyectos()}
    cands: list[dict] = []
    if o["fuente"] == "video":
        for pid in o["proyectos"]:
            p = proyectos.get(pid)
            if not p or not p.get("fuente") or not Path(p["fuente"]).exists():
                continue
            dur = float((p.get("info") or {}).get("duracion") or 0)
            if dur < 3:
                continue
            db = media.energia_audio(p["fuente"], paso=0.5)
            pal = trabajos.palabras_proyecto(pid)
            n = max(1, int(objetivo / max(largo * 0.8, 3) / max(len(o["proyectos"]), 1)) + 2)
            for m in momentos.momentos_sin_ia(db, 0.5, max(3, int(largo * 0.5)), int(largo), n, pal or None):
                if pal:
                    m["inicio"], m["fin"] = momentos.ajustar_a_frases(m["inicio"], m["fin"], pal, max(3, largo * 0.5),
                                                                      largo, dur)
                cands.append({"pid": pid, "ini": m["inicio"], "fin": m["fin"], "puntaje": m["puntaje"], "palabras": pal,
                              "orden": (p.get("creado", 0), m["inicio"]), "titulo": p.get("nombre", "")})
    else:
        quiero = {(x["pid"], x["cid"]) for x in o["clips"]} if o["clips"] else None
        for pid in (o["proyectos"] or list(proyectos)):
            p = proyectos.get(pid)
            if not p or not p.get("fuente") or not Path(p["fuente"]).exists():
                continue
            for c in p.get("clips", []):
                if quiero is not None and (pid, c["id"]) not in quiero:
                    continue
                if quiero is None and c.get("estado") != "listo":
                    continue
                pls = c["edicion"]["planos"]
                a, b = min(x["inicio"] for x in pls), max(x["fin"] for x in pls)
                a, b = _ventana_fuerte(p["fuente"], a, b, largo)
                sub = _cortar_planos(pls, a, b)
                if not sub:
                    continue
                cands.append({"pid": pid, "cid": c["id"], "ini": a, "fin": b, "puntaje": c.get("puntaje", 50),
                              "planos": sub, "palabras": c.get("palabras") or [], "formato": c["edicion"].get("formato"),
                              "estilo": c["edicion"].get("estilo", "pop-verde"), "sub_pos": c["edicion"].get("sub_pos"),
                              "orden": (p.get("creado", 0), a), "titulo": c.get("titulo", "")})
    # los mejores hasta llenar la duración pedida
    cands.sort(key=lambda m: -float(m["puntaje"]))
    elegidos, total = [], 0.0
    for m in cands:
        d = m["fin"] - m["ini"]
        if total >= objetivo:
            break
        if total + d > objetivo * 1.15 and elegidos:
            m = {**m, "fin": m["ini"] + max(3.0, objetivo - total)}
            if m.get("planos"):
                m["planos"] = _cortar_planos(m["planos"], m["ini"], m["fin"])
            d = m["fin"] - m["ini"]
        elegidos.append(m)
        total += d
    if o["orden"] == "cronologico":
        elegidos.sort(key=lambda m: m["orden"])
    return elegidos


# ------------------------------------------------------------------ armar el video
def _tam(o: dict, info: dict) -> tuple[int, int]:
    if o["formato"] == "original":
        lado = int(store.ajustes()["render_resolucion"])
        sw, sh = info.get("ancho") or 1920, info.get("alto") or 1080
        k = min(1.0, lado / min(sw, sh)) if min(sw, sh) > lado else 1.0
        W, H = int(sw * k), int(sh * k)
        return W - W % 2, H - H % 2
    return media.tam_salida(o["formato"], store.ajustes()["render_resolucion"])


def _duracion(f: Path) -> float:
    try:
        return float(media.probe(f)["duracion"])
    except Exception:  # noqa: BLE001
        return 0.0


def _unir(segs: list[Path], destino: Path, trans: str | None, T: float, crf: int, preset: str, progreso) -> Path:
    if len(segs) == 1:
        shutil.copy(segs[0], destino)
        return destino
    if not trans:
        # mismo códec y tamaño en todos los momentos: se unen sin volver a comprimir (sin perder calidad)
        lst = destino.with_suffix(".txt")
        lst.write_text("".join(f"file '{s.resolve().as_posix()}'\n" for s in segs), encoding="utf-8")
        media.run([media.FFMPEG, "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy",
                   "-movflags", "+faststart", str(destino)])
        lst.unlink(missing_ok=True)
        return destino
    if len(segs) > 8:
        # por grupos: nunca más de 8 videos abiertos a la vez (poca RAM)
        grupos, parciales = [segs[i:i + 8] for i in range(0, len(segs), 8)], []
        for k, g in enumerate(grupos):
            parciales.append(_unir(g, destino.with_name(f"{destino.stem}-g{k}.mp4"), trans, T, crf, "veryfast", None))
            if progreso:
                progreso((k + 1) / (len(grupos) + 1))
        r = _unir(parciales, destino, trans, T, crf, preset, None)
        for f in parciales:
            f.unlink(missing_ok=True)
        return r
    durs = [_duracion(s) for s in segs]
    T = min(T, min(durs) / 3)
    fps = int(store.ajustes().get("render_fps", 30))
    filtros = [f"[{i}:v]settb=AVTB,fps={fps},format=yuv420p,setsar=1[n{i}];[{i}:a]aresample=48000,"
               f"aformat=sample_fmts=fltp:channel_layouts=stereo[m{i}]" for i in range(len(segs))]
    v, a, acum = "n0", "m0", durs[0]
    for i in range(1, len(segs)):
        off = acum - T
        filtros.append(f"[{v}][n{i}]xfade=transition={trans}:duration={T:.3f}:offset={off:.3f}[v{i}]")
        filtros.append(f"[{a}][m{i}]acrossfade=d={T:.3f}[a{i}]")
        v, a = f"v{i}", f"a{i}"
        acum = acum + durs[i] - T
    cmd = [media.FFMPEG, "-y", "-v", "error"]
    for s in segs:
        cmd += ["-i", str(s)]
    cmd += ["-filter_complex", ";".join(filtros), "-map", f"[{v}]", "-map", f"[{a}]", "-c:v", "libx264", "-preset", preset,
            "-crf", str(crf), "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(destino)]
    media.run(cmd)
    return destino


def _trabajar(hid: str) -> None:
    from . import trabajos
    h = next((x for x in lista() if x["id"] == hid), None)
    if not h:
        return
    o = h["opciones"]
    tmp = DIR_HL / hid
    tmp.mkdir(parents=True, exist_ok=True)
    try:
        _upd(hid, estado="eligiendo", mensaje="Eligiendo los mejores momentos…", progreso=2)
        moms = _momentos(o)
        if not moms:
            raise RuntimeError("No hay momentos para armar los highlights: elige proyectos con clips listos o con su "
                               "video original (si liberaste el espacio, el video ya no está).")
        proyectos = {p["id"]: p for p in store.proyectos()}
        info0 = proyectos[moms[0]["pid"]]["info"]
        W, H = _tam(o, info0)
        crf, preset = CALIDAD.get(o["calidad"], CALIDAD["alta"])
        _upd(hid, estado="renderizando", mensaje=f"Renderizando {len(moms)} momentos en alta calidad…", progreso=5,
             momentos=[{"pid": m["pid"], "cid": m.get("cid"), "ini": m["ini"], "fin": m["fin"], "titulo": m["titulo"],
                        "puntaje": round(float(m["puntaje"]))} for m in moms], resolucion=f"{W}x{H}")
        segs = []
        for i, m in enumerate(moms):
            p = proyectos[m["pid"]]
            info = p["info"]
            if o["formato"] == "original":
                planos = [{"inicio": m["ini"], "fin": m["fin"],
                           "partes": media.construir_partes("ajustar", info["ancho"], info["alto"], W, H, [])}]
            elif m.get("planos") and m.get("formato") == o["formato"]:
                planos = m["planos"]
            elif m.get("planos"):
                c = next((x for x in p.get("clips", []) if x["id"] == m.get("cid")), {})
                planos = trabajos.reencuadrar(p, c, m["planos"], o["formato"])
            else:
                planos = [{"inicio": m["ini"], "fin": m["fin"],
                           "partes": media.construir_partes("auto", info["ancho"], info["alto"], W, H, [])}]
                try:
                    from . import camara      # vertical/cuadrado desde el video: la cámara enfoca a quien habla
                    if camara.disponible():
                        planos = camara.planificar(p["fuente"], info, planos, W, H, "camara") or planos
                except Exception as e:  # noqa: BLE001
                    log.warning("Cámara en highlights: %s", e)
            ass = None
            titulo = o["titulo"] if i == 0 and o["titulo"] else ""
            if o["subtitulos"] or titulo:
                pal = subtitulos.mapear_a_salida(m.get("palabras") or [], planos) if o["subtitulos"] else []
                est = store.estilo(m.get("estilo") or "pop-verde")
                ass = subtitulos.generar_ass(pal, est, W, H, tmp / f"m{i:03d}.ass", "", store.ajustes(), gancho=titulo,
                                             gancho_dur=3.0, pos=m.get("sub_pos") if o["formato"] != "original" else None)
            seg = tmp / f"m{i:03d}.mp4"

            def prog(x, i=i):
                _upd(hid, progreso=round(5 + 80 * (i + x) / len(moms)), mensaje=f"Momento {i + 1} de {len(moms)}…")
            media.render(p["fuente"], info, planos, W, H, seg, ass, fps=int(store.ajustes().get("render_fps", 30)),
                         crf=crf, preset=preset, progreso=prog,
                         extras={"normalizar": True, "bajo_ram": store.ajustes().get("modo_ram", "bajo") == "bajo"})
            segs.append(seg)
        _upd(hid, estado="uniendo", mensaje="Uniendo los momentos…", progreso=86)
        final = DIR_HL / f"{hid}.mp4"
        _unir(segs, final, TRANSICIONES.get(o["transicion"]), 0.6, crf, preset,
              lambda x: _upd(hid, progreso=86 + round(12 * x)))
        dur = _duracion(final)
        media.miniatura(final, min(2.0, dur / 3), DIR_HL / f"{hid}.jpg", alto=480)
        exportado = ""
        try:
            carpeta = Path(store.ajustes()["carpeta_salida"]).expanduser() / "Highlights"
            carpeta.mkdir(parents=True, exist_ok=True)
            exportado = str(shutil.copy2(final, carpeta / f"{trabajos._seguro(h['nombre'])[:60]} - {hid[-5:]}.mp4"))
        except OSError as e:
            log.warning("No se pudo copiar a la carpeta de salida: %s", e)
        _upd(hid, estado="listo", progreso=100, mensaje="Listo", archivo=final.name, miniatura=f"{hid}.jpg",
             duracion=round(dur, 2), exportado=exportado, terminado=time.time())
        from . import automatizacion
        automatizacion.emitir("highlights_listos", f"⭐ Highlights listos: «{h['nombre']}» ({round(dur)} s)",
                              highlights=hid, archivo=exportado, duracion=round(dur, 2))
    except Exception as e:  # noqa: BLE001
        log.exception("Highlights %s falló", hid)
        _upd(hid, estado="error", mensaje=str(e)[-400:])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def fuentes() -> list[dict]:
    """Proyectos del espacio actual que sirven para highlights (con video original disponible)."""
    e = store.espacio_actual()
    out = []
    for p in store.proyectos():
        if p.get("espacio", "personal") != e or not p.get("fuente") or not Path(p["fuente"]).exists():
            continue
        clips = [{"id": c["id"], "titulo": c.get("titulo", ""), "puntaje": round(float(c.get("puntaje", 0))),
                  "duracion": c.get("duracion", 0), "estado": c.get("estado"), "miniatura": c.get("miniatura")}
                 for c in p.get("clips", [])]
        out.append({"id": p["id"], "nombre": p.get("nombre"), "tipo": p.get("tipo"), "portada": p.get("portada"),
                    "duracion": (p.get("info") or {}).get("duracion", 0), "clips": clips, "creado": p.get("creado", 0)})
    return out


__all__ = ["crear", "lista", "borrar", "fuentes", "TRANSICIONES", "json"]
