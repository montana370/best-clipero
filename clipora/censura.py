"""Censura de malas palabras: en los subtítulos (asteriscos, símbolos u ocultar) y en el audio (pitido o silencio).

Funciona con las palabras de la transcripción (con sus tiempos), así que el pitido cae justo encima de la
palabra. Incluye groserías del español latino y caribeño (dominicano incluido) y del inglés; en Ajustes ›
Censura se agregan palabras propias o se permiten algunas.
"""
from __future__ import annotations

import re
import unicodedata

# raíz -> se censura la palabra si EMPIEZA por la raíz (cubre plurales, aumentativos y conjugaciones)
FUERTES = [
    # español general
    "mierd", "put", "pute", "hijueput", "hijoeput", "hijodeput", "hdp", "coño", "verg", "chinga", "chingu",
    "chingon", "chingad", "maricon", "mamaguev", "mamahuev", "mamagüev", "malparid", "gonorre", "concha",
    "culiao", "polla", "follar", "follad", "gilipoll", "pinga", "chucha", "ctm", "ojete", "cojon",
    # caribeño / dominicano
    "singa", "singao", "singue", "mamagueb", "toto", "ñema",
    # inglés
    "fuck", "fuk", "shit", "bitch", "asshole", "cunt", "motherf", "nigg", "fag", "slut", "whore", "pussy",
    "cock", "dick", "bullshit",
]
NORMALES = [
    "cono", "carajo", "joder", "jodid", "jodien", "pendej", "cabron", "culo", "culer", "marica", "marico",
    "huevon", "guevon", "weon", "boludo", "pelotud", "pinche", "zorra", "capull", "cojud", "chimba",
    "malnacid", "pichul", "mamon", "bastard", "wtf", "stfu",
]
LEVES = ["imbecil", "estupid", "idiota", "tarad", "maldit", "perra", "teta", "nalg", "azaros", "carajit", "damn",
         "naco", "cuero"]
RAICES = FUERTES + NORMALES + LEVES
NIVELES = {"suave": FUERTES, "normal": FUERTES + NORMALES, "estricto": RAICES}
# palabras que empiezan con una raíz pero NO son groserías
EXCEPCIONES = {
    "putin", "putter", "computadora", "culto", "cultura", "cultural", "culta", "cultivo", "culturas", "culpa",
    "culpable", "culpar", "vergel", "conocer", "conos", "tetanos", "tetera", "teteras", "totoro", "cockpit",
    "cocktail", "dickens", "shitake", "bitcoin", "fagot", "conchita", "cojinete",
    "maldives", "chingudi", "puteolana", "cuerpo", "cuerpos", "cueros", "pollito",
    "pollo", "pollos", "pollera", "polleras",
}
# raíces cortas o muy comunes: solo cuentan como palabra exacta (o plural / diminutivo)
EXACTAS = {"put", "cono", "toto", "naco", "teta", "culo", "perra", "damn", "dick", "cock", "hdp", "ctm", "wtf",
           "stfu", "fuk", "concha", "pinga", "nalg", "polla", "cuero", "ñema", "marica"}


def normalizar(t: str) -> str:
    t = unicodedata.normalize("NFD", (t or "").lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn" or c == "̃")   # deja la ñ
    t = unicodedata.normalize("NFC", t)
    t = re.sub(r"[^\wñ]", "", t)
    # letras repetidas para alargar («mierdaaaa», «fuuuck»)
    return re.sub(r"(.)\1{2,}", r"\1\1", t)


def _lista(extra: str | list | None, permitir: str | list | None, nivel: str) -> tuple[list[str], set[str]]:
    def partir(x):
        if not x:
            return []
        if isinstance(x, str):
            x = re.split(r"[,\n;]+", x)
        return [normalizar(p) for p in x if normalizar(p)]
    raices = list(NIVELES.get(nivel) or NIVELES["normal"])
    raices += partir(extra)
    return raices, set(partir(permitir))


def es_grosera(palabra: str, raices: list[str], permitidas: set[str]) -> bool:
    n = normalizar(palabra)
    if len(n) < 2 or n in permitidas or n in EXCEPCIONES:
        return False
    for r in raices:
        if not r:
            continue
        if r in EXACTAS or len(r) <= 3:
            # palabra exacta, o con plural / diminutivo / repetición simple
            if n == r or n in (r + "s", r + "a", r + "o", r + "as", r + "os", r + "es", r + "ita", r + "ito"):
                return True
        elif n.startswith(r):
            return True
    return False


def tapar(texto: str, modo: str) -> str:
    """Cómo se ve la palabra en el subtítulo."""
    if modo == "simbolos":
        m = re.match(r"^(\W*)(.*?)(\W*)$", texto, flags=re.U | re.S)
        pre, w, post = m.groups() if m else ("", texto, "")
        relleno = "#$%&@!"
        return pre + "".join(relleno[i % len(relleno)] for i in range(max(3, min(len(w), 7)))) + post
    if modo == "ocultar":
        return ""
    if modo == "pitido":
        return "[BIP]"
    # asteriscos: deja la primera letra (y la última si es larga) — «m***da», «f**k»
    m = re.match(r"^(\W*)(\w+)(\W*)$", texto, flags=re.U)
    if not m:
        return "*" * max(3, len(texto))
    pre, w, post = m.groups()
    if len(w) <= 2:
        cuerpo = w[0] + "*"
    elif len(w) <= 4:
        cuerpo = w[0] + "*" * (len(w) - 1)
    else:
        cuerpo = w[0] + "*" * (len(w) - 2) + w[-1]
    return pre + cuerpo + post


def aplicar(palabras: list[dict], cfg: dict | None, ajustes: dict | None = None) -> tuple[list[dict], list[tuple[float, float]]]:
    """Devuelve (palabras para el subtítulo, tramos [ini, fin] a pitar/silenciar en el audio).

    cfg = {"activo": bool, "texto": "asteriscos|simbolos|ocultar|pitido|nada", "audio": "pitido|silencio|nada",
           "nivel": "normal|suave"}
    """
    cfg = cfg or {}
    if not cfg.get("activo") or not palabras:
        return palabras, []
    aj = ajustes or {}
    raices, permitidas = _lista(aj.get("censura_extra"), aj.get("censura_permitir"), cfg.get("nivel", "normal"))
    modo_txt = cfg.get("texto", "asteriscos")
    tramos: list[tuple[float, float]] = []
    out = []
    for w in palabras:
        if es_grosera(w["t"], raices, permitidas):
            tramos.append((max(0.0, float(w["ini"]) - 0.04), float(w["fin"]) + 0.05))
            if modo_txt == "nada":
                out.append(w)
                continue
            nuevo = tapar(w["t"], modo_txt)
            if nuevo:
                out.append({**w, "t": nuevo, "censurada": True})
        else:
            out.append(w)
    # unir tramos que se tocan (frases con varias groserías seguidas)
    tramos.sort()
    unidos: list[list[float]] = []
    for a, b in tramos:
        if unidos and a <= unidos[-1][1] + 0.08:
            unidos[-1][1] = max(unidos[-1][1], b)
        else:
            unidos.append([a, b])
    return out, [(round(a, 3), round(b, 3)) for a, b in unidos] if cfg.get("audio", "pitido") != "nada" else []


def contar(palabras: list[dict], ajustes: dict | None = None, nivel: str = "normal") -> int:
    aj = ajustes or {}
    raices, permitidas = _lista(aj.get("censura_extra"), aj.get("censura_permitir"), nivel)
    return sum(es_grosera(w["t"], raices, permitidas) for w in palabras or [])
