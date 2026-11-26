"""Doblaje con IA y subtítulos traducidos.

- Doblaje (conserva el timbre de voz del hablante): usa la API de doblaje de ElevenLabs con tu clave
  (Ajustes › Doblaje). Se manda el clip SIN subtítulos, se recibe doblado y, si Whisper está instalado, se le
  ponen subtítulos nuevos en el idioma del doblaje con el mismo estilo del clip.
- Subtítulos traducidos (sin doblar la voz): Claude traduce el texto de cada bloque y se crea una copia del clip.
"""
from __future__ import annotations

import copy
import json
import logging
import shutil
import threading
import time
import urllib.request
import uuid
from pathlib import Path

from . import media, subtitulos
from .store import nuevo_id, secreto, store

log = logging.getLogger("clipora.doblaje")
IDIOMAS = {"en": "Inglés", "es": "Español", "pt": "Portugués", "fr": "Francés", "it": "Italiano", "de": "Alemán",
           "ja": "Japonés", "ko": "Coreano", "zh": "Chino", "hi": "Hindi", "ar": "Árabe", "ru": "Ruso", "nl": "Neerlandés",
           "pl": "Polaco", "tr": "Turco", "id": "Indonesio", "fil": "Filipino"}
API = "https://api.elevenlabs.io/v1"


class ErrorDoblaje(RuntimeError):
    pass


def clave() -> str:
    return secreto("elevenlabs_api_key")


def _req(metodo: str, ruta: str, cuerpo: bytes | None = None, cabeceras: dict | None = None, timeout: float = 60):
    k = clave()
    if not k:
        raise ErrorDoblaje("Falta tu clave de ElevenLabs (Ajustes › Doblaje)")
    req = urllib.request.Request(API + ruta, data=cuerpo, method=metodo,
                                 headers={"xi-api-key": k, "User-Agent": "CliporaStudio/2", **(cabeceras or {})})
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        detalle = e.read().decode("utf-8", "ignore")[:300]
        if e.code == 401:
            raise ErrorDoblaje("ElevenLabs rechazó la clave") from e
        if e.code in (402, 403):
            raise ErrorDoblaje(f"Tu plan de ElevenLabs no permite doblar este clip ({detalle})") from e
        raise ErrorDoblaje(f"ElevenLabs respondió con error {e.code}: {detalle}") from e
    except OSError as e:
        raise ErrorDoblaje("No hay conexión con ElevenLabs") from e


def probar_clave(k: str) -> tuple[bool, str]:
    req = urllib.request.Request(API + "/user", headers={"xi-api-key": k, "User-Agent": "CliporaStudio/2"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            d = json.loads(r.read().decode())
            sus = d.get("subscription") or {}
            return True, f"Clave válida · plan {sus.get('tier', '?')} · {sus.get('character_count', 0)}/{sus.get('character_limit', 0)} créditos usados"
    except urllib.error.HTTPError as e:
        return False, "ElevenLabs rechazó la clave" if e.code == 401 else f"Error {e.code}"
    except OSError:
        return False, "No hay conexión con ElevenLabs"


def _multipart(campos: dict, archivo: Path) -> tuple[bytes, str]:
    limite = uuid.uuid4().hex
    partes = []
    for k, v in campos.items():
        partes.append(f'--{limite}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    partes.append(f'--{limite}\r\nContent-Disposition: form-data; name="file"; filename="{archivo.name}"\r\n'
                  f"Content-Type: video/mp4\r\n\r\n".encode())
    partes.append(archivo.read_bytes())
    partes.append(f"\r\n--{limite}--\r\n".encode())
    return b"".join(partes), f"multipart/form-data; boundary={limite}"


# ------------------------------------------------------------------ render del clip sin subtítulos
def _render_sin_subs(p: dict, c: dict, destino: Path) -> Path:
    from . import trabajos
    aj = store.ajustes()
    ed = copy.deepcopy(c["edicion"])
    W, H = media.tam_salida(ed.get("formato", "9:16"), aj["render_resolucion"])
    un = media.params_unico(ed.get("unico"))
    ext = dict(ed.get("extras") or {})
    extras = {"unico": un, "normalizar": True, "codec": "h264", "bajo_ram": aj.get("modo_ram", "bajo") == "bajo",
              "velocidad": float(ed.get("velocidad", 1.0) or 1.0), "filtro": ed.get("filtro", "normal"),
              "volumen": float(ed.get("volumen", 1.0) if ed.get("volumen") is not None else 1.0),
              "barra": {"color": ext.get("barra_color") or aj.get("barra_color", "#FFD52E"),
                        "pos": ext.get("barra_pos", "abajo")} if ext.get("barra") else None,
              "marca_img": trabajos.marca_agua_img(aj),
              **trabajos.extras_marca_broll(ed, W, H, store.estilo(ed.get("estilo", "pop-verde")))}
    extras["emojis"] = []
    media.render(p["fuente"], p["info"], ed["planos"], W, H, destino, None, fps=int(aj["render_fps"]),
                 crf=int(aj["render_calidad"]), preset=aj["render_preset"], fondo=ed.get("fondo", "desenfocado"),
                 extras=extras)
    return destino


# ------------------------------------------------------------------ doblaje
_trabajos: dict[str, dict] = {}


def doblar(pid: str, cid: str, idioma: str) -> dict:
    if idioma not in IDIOMAS:
        raise ErrorDoblaje("Idioma no disponible")
    if not clave():
        raise ErrorDoblaje("Falta tu clave de ElevenLabs (Ajustes › Doblaje)")
    c = store.clip(pid, cid)
    if not c:
        raise ErrorDoblaje("Clip no encontrado")
    d = {"id": nuevo_id("dob-"), "idioma": idioma, "estado": "preparando", "mensaje": "Preparando el clip…", "creado": time.time()}
    _guardar(pid, cid, d)
    threading.Thread(target=_trabajar, args=(pid, cid, d["id"], idioma), daemon=True).start()
    return d


def _guardar(pid: str, cid: str, d: dict) -> None:
    c = store.clip(pid, cid) or {}
    lista = [x for x in (c.get("doblajes") or []) if x["id"] != d["id"]] + [d]
    store.actualizar_clip(pid, cid, doblajes=lista)


def _trabajar(pid: str, cid: str, did: str, idioma: str) -> None:
    from . import automatizacion, trabajos
    p, c = store.proyecto(pid), store.clip(pid, cid)
    d = next(x for x in c["doblajes"] if x["id"] == did)
    carpeta = store.dir_proyecto(pid) / "clips"
    tmp = carpeta / f"{cid}-{idioma}.tmp"
    tmp.mkdir(exist_ok=True)

    def estado(**k):
        d.update(k)
        _guardar(pid, cid, d)
    try:
        estado(estado="renderizando", mensaje="Preparando el clip sin subtítulos…")
        base = _render_sin_subs(p, c, tmp / "base.mp4")
        estado(estado="subiendo", mensaje="Enviando a ElevenLabs…")
        fuente_idioma = (p.get("opciones") or {}).get("idioma") or store.ajustes().get("idioma") or "auto"
        cuerpo, tipo = _multipart({"target_lang": idioma, "source_lang": fuente_idioma if fuente_idioma != "" else "auto",
                                   "num_speakers": "0", "watermark": "false", "name": f"Clipora {cid}"}, base)
        with _req("POST", "/dubbing", cuerpo, {"Content-Type": tipo}, timeout=300) as r:
            resp = json.loads(r.read().decode())
        dub_id = resp["dubbing_id"]
        estado(estado="doblando", mensaje="Doblando la voz (conserva el timbre)…", dubbing_id=dub_id)
        limite = time.time() + 40 * 60
        while True:
            time.sleep(6)
            with _req("GET", f"/dubbing/{dub_id}") as r:
                st = json.loads(r.read().decode())
            if st.get("status") == "dubbed":
                break
            if st.get("status") == "failed" or time.time() > limite:
                raise ErrorDoblaje(st.get("error") or "ElevenLabs no pudo doblar el clip")
        estado(estado="descargando", mensaje="Descargando el doblaje…")
        doblado = tmp / "doblado.bin"
        with _req("GET", f"/dubbing/{dub_id}/audio/{idioma}", timeout=300) as r, doblado.open("wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        # puede volver como video (mp4) o solo audio: se arma siempre sobre el video sin subtítulos
        con_audio = tmp / "con_audio.mp4"
        media.run([media.FFMPEG, "-y", "-v", "error", "-i", str(base), "-i", str(doblado), "-map", "0:v:0", "-map", "1:a:0",
                   "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(con_audio)])
        final = carpeta / f"{cid}-doblado-{idioma}.mp4"
        if subtitulos.whisper_disponible() and c["edicion"].get("subtitulos", True):
            estado(estado="subtitulando", mensaje="Subtítulos en el idioma nuevo…")
            aj = store.ajustes()
            pal = subtitulos.transcribir(con_audio, aj["whisper_modelo"], idioma)
            W, H = media.tam_salida(c["edicion"].get("formato", "9:16"), aj["render_resolucion"])
            ass = subtitulos.generar_ass(pal, store.estilo(c["edicion"].get("estilo", "pop-verde")), W, H, tmp / "subs.ass",
                                         aj.get("marca_agua", ""), aj, pos=c["edicion"].get("sub_pos"))
            if ass:
                ruta = str(Path(ass).resolve()).replace("\\", "/").replace(":", r"\:").replace("'", r"\'")
                media.run([media.FFMPEG, "-y", "-v", "error", "-i", str(con_audio), "-vf", f"ass='{ruta}'", "-c:v", "libx264",
                           "-crf", str(aj["render_calidad"]), "-preset", aj["render_preset"], "-pix_fmt", "yuv420p",
                           "-c:a", "copy", "-movflags", "+faststart", str(final)])
            else:
                shutil.move(str(con_audio), final)
        else:
            shutil.move(str(con_audio), final)
        exportado = ""
        try:
            dest = Path(store.ajustes()["carpeta_salida"]).expanduser() / trabajos._seguro(p.get("nombre", pid))
            dest.mkdir(parents=True, exist_ok=True)
            exportado = str(shutil.copy2(final, dest / f"{trabajos._seguro(c['titulo'])[:50]} - {IDIOMAS[idioma]} - {cid[-5:]}.mp4"))
        except OSError:
            pass
        estado(estado="listo", mensaje="Listo", archivo=f"clips/{final.name}", exportado=exportado, terminado=time.time())
        automatizacion.emitir("doblaje_listo", f"🌍 Doblaje a {IDIOMAS[idioma]} listo: «{c['titulo']}»", proyecto=pid, clip=cid,
                              idioma=idioma, archivo=exportado)
    except Exception as e:  # noqa: BLE001
        log.exception("Doblaje falló")
        estado(estado="error", mensaje=str(e)[-300:])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ------------------------------------------------------------------ subtítulos traducidos (con Claude)
def traducir_palabras(palabras: list[dict], idioma: str, modelo: str) -> list[dict]:
    """Traduce bloque por bloque y reparte las palabras traducidas en el tiempo de cada bloque."""
    import anthropic
    bloques = subtitulos.agrupar(sorted(palabras, key=lambda w: w["ini"]), 8)
    textos = [" ".join(w["t"] for w in b) for b in bloques]
    esquema = {"type": "object", "properties": {"traducciones": {"type": "array", "items": {"type": "string"}}},
               "required": ["traducciones"], "additionalProperties": False}
    out: list[dict] = []
    for i in range(0, len(textos), 120):                 # por tandas, para clips largos
        lote = textos[i:i + 120]
        r = anthropic.Anthropic().beta.messages.create(
            model=modelo, max_tokens=16000, betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": esquema}},
            system=(f"Traduce cada frase de subtítulo al {IDIOMAS.get(idioma, idioma)}, natural y corta, como se diría "
                    "en un video. Devuelve exactamente una traducción por frase, en el mismo orden."),
            messages=[{"role": "user", "content": json.dumps(lote, ensure_ascii=False)}])
        if r.stop_reason == "refusal":
            raise RuntimeError("la IA no quiso traducir este clip")
        tr = json.loads(next((b.text for b in r.content if b.type == "text"), "{}")).get("traducciones", [])
        for b, t in zip(bloques[i:i + 120], tr + lote[len(tr):]):
            ws = t.split() or [""]
            a, z = b[0]["ini"], b[-1]["fin"]
            paso = (z - a) / max(len(ws), 1)
            out += [{"t": w, "ini": round(a + k * paso, 3), "fin": round(a + (k + 1) * paso - 0.02, 3)} for k, w in enumerate(ws) if w]
    return out


def clip_traducido(pid: str, cid: str, idioma: str) -> dict:
    from . import trabajos
    c = store.clip(pid, cid)
    if not c or not c.get("palabras"):
        raise ErrorDoblaje("El clip necesita subtítulos para traducirlos")
    if not trabajos.ia_disponible():
        raise ErrorDoblaje("Para traducir los subtítulos activa la IA en Ajustes › IA")
    pal = traducir_palabras(c["palabras"], idioma, store.ajustes()["ia_modelo"])
    nuevo = copy.deepcopy(c)
    nuevo.update(id=nuevo_id("c-"), titulo=f"{c['titulo']} ({IDIOMAS[idioma]})", palabras=pal, estado="en cola",
                 creado=time.time(), editado=time.time(), traducido_de=cid, idioma_subs=idioma, doblajes=[])
    for k in ("archivo", "miniatura", "exportado", "renderizado", "publicacion"):
        nuevo.pop(k, None)
    nuevo["edicion"]["subtitulos"] = True
    store.agregar_clip(pid, nuevo)
    trabajos.encolar_render(pid, nuevo["id"])
    return nuevo
