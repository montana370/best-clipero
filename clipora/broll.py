"""B-roll automático (videos de archivo de Pexels sobre las palabras clave) y emojis automáticos.

Todo lo descargado queda en caché en data/clipora/broll y data/clipora/emoji (se descarga una sola vez).
"""
from __future__ import annotations

import json
import logging
import re
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

from .store import DATA, secreto

log = logging.getLogger("clipora.broll")
DIR_BROLL = DATA / "broll"
DIR_EMOJI = DATA / "emoji"

_VACIAS = set("""a al algo ante antes aqui asi aun bien cada como con contra cual cuando de del desde donde dos el ella
ellos en entre era eres es esa ese eso esta este esto estoy fue ha hay hasta la las le les lo los mas me mi mis mucho
muy nada ni no nos o otra otro para pero poco por porque que quien se ser si sin sobre son su sus tambien te tengo ti
tiene todo tu tus un una uno unos y ya yo entonces tambien digo dije bueno pues osea verdad gente cosa cosas vamos
vez veces tiempo hacer hace hizo tener estar estaba estan estamos ellos ellas nosotros usted ustedes aqui alla
the and to of a in is it you that i was for on are with as be this have""".split())


class ErrorBroll(RuntimeError):
    pass


def _norm(t: str) -> str:
    t = unicodedata.normalize("NFD", (t or "").lower())
    return "".join(c for c in t if c.isalnum() and unicodedata.category(c) != "Mn")


def clave_pexels() -> str:
    return secreto("pexels_api_key")


# ------------------------------------------------------------------ Pexels
def _get_json(url: str, cabeceras: dict, timeout: float = 20) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "CliporaStudio/2", **cabeceras})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def buscar(query: str, vertical: bool = True, n: int = 6, clave: str | None = None) -> list[dict]:
    clave = clave or clave_pexels()
    if not clave:
        raise ErrorBroll("Falta la clave de Pexels (Ajustes › B-roll). Es gratis en pexels.com/api.")
    q = urllib.parse.urlencode({"query": query, "per_page": n, "orientation": "portrait" if vertical else "landscape",
                                "size": "medium", "locale": "es-ES"})
    try:
        d = _get_json(f"https://api.pexels.com/videos/search?{q}", {"Authorization": clave})
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise ErrorBroll("Pexels rechazó la clave. Revísala en Ajustes › B-roll.") from e
        raise ErrorBroll(f"Pexels respondió con error {e.code}") from e
    except OSError as e:
        raise ErrorBroll("No hay conexión con Pexels") from e
    out = []
    for v in d.get("videos", []):
        fs = [f for f in v.get("video_files", []) if f.get("file_type") == "video/mp4" and f.get("link")]
        if not fs:
            continue
        # el archivo más liviano que tenga buena calidad (≈ 1080 de alto en vertical): menos descarga y menos RAM
        f = min(fs, key=lambda f: abs((f.get("height") or 0) - (1280 if vertical else 720)))
        out.append({"id": v["id"], "url": f["link"], "w": f.get("width"), "h": f.get("height"),
                    "duracion": v.get("duration"), "imagen": v.get("image"), "autor": (v.get("user") or {}).get("name", ""),
                    "pagina": v.get("url")})
    return out


def descargar(video: dict) -> Path:
    destino = DIR_BROLL / f"pexels-{video['id']}-{video.get('h') or 0}.mp4"
    if destino.exists() and destino.stat().st_size > 10000:
        return destino
    tmp = destino.with_suffix(".part")
    req = urllib.request.Request(video["url"], headers={"User-Agent": "CliporaStudio/2"})
    with urllib.request.urlopen(req, timeout=60) as r, tmp.open("wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.replace(destino)
    return destino


# ------------------------------------------------------------------ dónde poner B-roll
def momentos_locales(pal_clip: list[dict], n: int = 3, separacion: float = 5.0) -> list[dict]:
    """Sin IA: sustantivos/palabras largas que más se repiten, en su primera aparición."""
    from collections import Counter
    cuenta = Counter(_norm(w["t"]) for w in pal_clip)
    cands = []
    vistos = set()
    for w in pal_clip:
        k = _norm(w["t"])
        if len(k) < 5 or k in _VACIAS or k in vistos or k.isdigit():
            continue
        vistos.add(k)
        cands.append((cuenta[k] + len(k) / 10, w["ini"], re.sub(r"[^\wñáéíóúü]", "", w["t"].lower())))
    cands.sort(reverse=True)
    elegidos = []
    for _, t, palabra in cands:
        if t < 1.0 or any(abs(t - e["t"]) < separacion for e in elegidos):
            continue
        elegidos.append({"t": round(t, 2), "query": palabra})
        if len(elegidos) >= n:
            break
    return sorted(elegidos, key=lambda e: e["t"])


def momentos_ia(pal_clip: list[dict], titulo: str, modelo: str, n: int = 3) -> list[dict]:
    import anthropic
    texto = " ".join(f"[{w['ini']:.1f}] {w['t']}" for w in pal_clip)[:8000]
    esquema = {"type": "object", "properties": {"broll": {"type": "array", "items": {
        "type": "object", "properties": {"t": {"type": "number"}, "query": {"type": "string"}},
        "required": ["t", "query"], "additionalProperties": False}}}, "required": ["broll"], "additionalProperties": False}
    r = anthropic.Anthropic().beta.messages.create(
        model=modelo, max_tokens=3000, betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": esquema}},
        system=("Eliges dónde insertar B-roll (videos de archivo de 2-3 s) en un clip corto. Devuelve hasta "
                f"{n} momentos, separados al menos 5 s, nunca en los primeros 1.5 s. 'query' es una búsqueda "
                "corta en INGLÉS para Pexels, concreta y visual (ej. 'money counting', 'city night')."),
        messages=[{"role": "user", "content": f"Título: {titulo}\nTranscripción (segundos del clip):\n{texto}"}])
    if r.stop_reason == "refusal":
        return []
    txt = next((b.text for b in r.content if b.type == "text"), "{}")
    return [{"t": float(x["t"]), "query": str(x["query"])[:60]} for x in json.loads(txt).get("broll", [])][:n]


# ------------------------------------------------------------------ emojis
EMOJIS = {
    "1F602": ["jaja", "jajaja", "risa", "gracioso", "chiste", "lol", "jeje", "funny", "haha"],
    "1F525": ["fuego", "brutal", "candela", "duro", "fire", "increible", "tremendo", "bestial"],
    "1F4B0": ["dinero", "plata", "cuarto", "cuartos", "pesos", "dolares", "money", "millones", "negocio", "pagar"],
    "2764": ["amor", "quiero", "corazon", "love", "novia", "novio", "enamorado"],
    "1F631": ["miedo", "susto", "horror", "terror", "asustado", "scary"],
    "1F92F": ["loco", "locura", "wow", "impresionante", "volao", "mente", "crazy"],
    "1F44F": ["aplauso", "bravo", "felicidades", "excelente", "perfecto"],
    "1F62D": ["llorar", "lloro", "triste", "pena", "llorando", "sad"],
    "1F621": ["rabia", "enojado", "molesto", "furioso", "angry", "pelea"],
    "26BD": ["gol", "futbol", "partido", "balon", "soccer"],
    "1F3C0": ["basket", "baloncesto", "nba", "canasta"],
    "26BE": ["beisbol", "pelota", "jonron", "pitcher"],
    "1F3AE": ["juego", "jugar", "gamer", "gaming", "partida", "game"],
    "1F3B5": ["musica", "cancion", "canta", "cantar", "music", "beat"],
    "1F4AA": ["fuerza", "gym", "entrenar", "fuerte", "musculo", "power"],
    "1F914": ["pregunta", "pienso", "pensar", "duda", "porque", "think"],
    "1F440": ["mira", "mirar", "ojo", "ojos", "fijate", "look", "chisme"],
    "1F4AF": ["cien", "exacto", "verdad", "real", "seguro", "claro"],
    "1F680": ["rapido", "cohete", "crecer", "subir", "exito", "viral"],
    "1F355": ["pizza", "comida", "comer", "hambre", "food"],
    "1F697": ["carro", "auto", "coche", "manejar", "yipeta", "car"],
    "1F4F1": ["telefono", "celular", "iphone", "phone", "app"],
    "1F451": ["rey", "reina", "jefe", "king", "queen", "campeon"],
    "1F480": ["muerto", "morir", "mori", "dead", "rip"],
    "1F389": ["fiesta", "celebrar", "cumpleanos", "party", "felicidad"],
    "2705": ["si", "correcto", "listo", "logrado", "aprobado"],
    "274C": ["no", "error", "mal", "nunca", "prohibido"],
    "1F6A8": ["alerta", "atencion", "cuidado", "urgente", "policia"],
    "1F4A1": ["idea", "consejo", "tip", "truco", "aprende", "secreto"],
    "1F60D": ["bella", "hermosa", "linda", "guapa", "bonita", "precioso"],
}
_INDICE = {_norm(w): k for k, ws in EMOJIS.items() for w in ws}


def emojis_auto(palabras: list[dict], planos: list[dict], maximo: int = 6, separacion: float = 2.5) -> list[dict]:
    """Emojis sobre las palabras clave (tiempos de la fuente, como las palabras: resisten cortes)."""
    out = []
    for w in palabras:
        if not any(float(p["inicio"]) <= w["ini"] < float(p["fin"]) - 0.3 for p in planos):
            continue                       # la palabra quedó fuera del clip (cortada)
        k = _norm(w["t"])
        codigo = _INDICE.get(k) or _INDICE.get(k[:-1]) or _INDICE.get(k[:-2] if len(k) > 5 else "")
        if not codigo or k in ("si", "no"):
            continue
        if any(abs(w["ini"] - e["t"]) < separacion for e in out):
            continue
        out.append({"t": round(w["ini"], 3), "codigo": codigo, "palabra": w["t"]})
        if len(out) >= maximo:
            break
    return out


_EMOJI_FUENTES = (
    # OpenMoji (CC BY-SA 4.0) desde GitHub: la carpeta 618x618 solo existe en el repositorio, no en el paquete npm
    "https://raw.githubusercontent.com/hfg-gmuend/openmoji/15.0.0/color/618x618/{C}.png",
    "https://cdn.jsdelivr.net/gh/hfg-gmuend/openmoji@15.0.0/color/618x618/{C}.png",
    "https://cdn.jsdelivr.net/npm/openmoji@15.0.0/color/72x72/{C}.png",
    # respaldo: Twemoji (CC BY 4.0)
    "https://raw.githubusercontent.com/jdecked/twemoji/v15.1.0/assets/72x72/{c}.png",
    "https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/72x72/{c}.png",
)
_emoji_fallidos: dict[str, float] = {}


def archivo_emoji(codigo: str) -> Path | None:
    """PNG a color del emoji (OpenMoji o, si no está, Twemoji), descargado una vez y guardado en caché.
    Si no se puede descargar, el clip se hace igual sin ese emoji (y se avisa una sola vez)."""
    import time
    codigo = re.sub(r"[^0-9A-F-]", "", codigo.upper())[:40]
    destino = DIR_EMOJI / f"{codigo}.png"
    if destino.exists() and destino.stat().st_size > 500:
        return destino
    if time.time() - _emoji_fallidos.get(codigo, 0) < 1800:
        return None                                  # ya falló hace poco: no reintentar ni llenar la consola
    DIR_EMOJI.mkdir(parents=True, exist_ok=True)
    ultimo = ""
    for plantilla in _EMOJI_FUENTES:
        url = plantilla.format(C=codigo, c=codigo.lower())
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "CliporaStudio/2"})
            with urllib.request.urlopen(req, timeout=8) as r:
                datos = r.read()
            if datos[:8] != b"\x89PNG\r\n\x1a\n" or len(datos) < 200:
                ultimo = "respuesta no es una imagen"
                continue
            tmp = destino.with_suffix(".tmp")
            tmp.write_bytes(datos)
            tmp.replace(destino)
            _emoji_fallidos.pop(codigo, None)
            return destino
        except OSError as e:
            ultimo = str(e)
    _emoji_fallidos[codigo] = time.time()
    log.debug("Emoji %s no disponible (%s): el clip se hace sin ese emoji", codigo, ultimo[:80])
    return None


def caracter(codigo: str) -> str:
    try:
        return "".join(chr(int(x, 16)) for x in codigo.split("-"))
    except ValueError:
        return ""
