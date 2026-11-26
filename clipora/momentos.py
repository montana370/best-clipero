"""Detección de los mejores momentos: sin IA (energía del audio + habla), con IA (Claude) o con tu agente."""
from __future__ import annotations

import logging

import numpy as np

log = logging.getLogger("clipora.momentos")

RANGOS = {"15-30": (15, 30), "15-60": (15, 60), "30-60": (30, 60), "60-90": (60, 90), "60-180": (60, 180),
          "180-300": (180, 300), "300-600": (300, 600)}


def rango(duracion: str) -> tuple[int, int]:
    return RANGOS.get(duracion, (15, 60))


def _suavizar(x: np.ndarray, n: int) -> np.ndarray:
    if n <= 1 or len(x) < n:
        return x
    k = np.ones(n) / n
    return np.convolve(x, k, mode="same")


def momentos_sin_ia(db: np.ndarray, paso: float, dmin: int, dmax: int, cantidad: int,
                    palabras: list[dict] | None = None, prompt: str = "") -> list[dict]:
    """Heurística: picos de energía relativos a la base local + densidad de habla; cortes en pausas."""
    if len(db) < 4:
        return []
    total = len(db) * paso
    base = _suavizar(db, max(3, int(60 / paso)))           # base del último minuto
    exc = np.clip(db - base, 0, None)                       # cuánto sobresale (risas, gritos, aplausos)
    voz = (db > np.percentile(db, 35)).astype(np.float32)   # hay sonido / habla
    var = np.abs(np.diff(db, prepend=db[0]))                # dinamismo
    punt = 1.0 * _z(_suavizar(exc, 4)) + 0.5 * _z(_suavizar(var, 6)) + 0.4 * _z(_suavizar(voz, 10))
    if palabras:
        dens = np.zeros_like(db)
        for w in palabras:
            i = int(w["ini"] / paso)
            if 0 <= i < len(dens):
                dens[i] += 1
        punt += 0.6 * _z(_suavizar(dens, int(8 / paso)))
        claves = palabras_clave(prompt)
        if claves:
            # «prompt de búsqueda» sin IA: se favorecen los tramos donde se dicen esas palabras
            hits = np.zeros_like(db)
            for w in palabras:
                if _norm(w["t"])[:6] in claves:
                    i = int(w["ini"] / paso)
                    if 0 <= i < len(hits):
                        hits[i] += 1
            if hits.any():
                punt += 1.4 * _z(_suavizar(hits, int(20 / paso)))
    silencio = db < np.percentile(db, 20)
    objetivo = (dmin + dmax) / 2
    usados = np.zeros(len(db), dtype=bool)
    res = []
    orden = np.argsort(-_suavizar(punt, max(2, int(4 / paso))))
    for idx in orden:
        if len(res) >= cantidad:
            break
        if usados[idx]:
            continue
        pico = idx * paso
        ini = max(0.0, pico - objetivo * 0.6)
        fin = min(total, ini + objetivo)
        ini = _ajustar_a_pausa(ini, silencio, paso, atras=True)
        fin = _ajustar_a_pausa(fin, silencio, paso, atras=False)
        if fin - ini < dmin:
            fin = min(total, ini + dmin)
        if fin - ini > dmax:
            fin = ini + dmax
        a, b = int(ini / paso), int(fin / paso)
        if usados[a:b].any() or fin - ini < min(dmin, total) * 0.8:
            continue
        usados[max(0, a - int(3 / paso)):b + int(3 / paso)] = True
        seg = punt[a:b]
        res.append({"inicio": round(ini, 2), "fin": round(fin, 2),
                    "puntaje": float(np.clip(50 + 18 * float(np.mean(seg)) + 10 * float(np.max(seg)), 1, 99)),
                    "titulo": "", "motivo": "Pico de energía en el audio"})
    res.sort(key=lambda r: r["inicio"])
    return res


_VACIAS_PROMPT = set("""encuentra busca buscar los las el la de del un una unos unas que con para por sobre mejores
mejor momentos momento clips clip donde cuando como mas muy todo todos video videos sus mis tus the find best and
for with about moments""".split())


def _norm(t: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFD", (t or "").lower())
    return "".join(c for c in t if c.isalnum() and unicodedata.category(c) != "Mn")


def palabras_clave(prompt: str) -> set[str]:
    """Raíces (6 letras) de las palabras importantes del prompt: «consejos de marketing» -> {consej, market}."""
    return {_norm(w)[:6] for w in (prompt or "").split() if len(_norm(w)) > 3 and _norm(w) not in _VACIAS_PROMPT}


def desglose_local(db: np.ndarray, paso: float, palabras: list[dict], dur: float) -> dict:
    """Puntaje de viralidad sin IA, en 4 partes (0-100):
    hook  = arranque fuerte: energía de los primeros 3 s y si empieza hablando ya
    flow  = fluidez: pocas pausas largas
    value = valor: cuánto se dice y qué tan variado (densidad y riqueza de palabras)
    trend = picos de reacción (risas, gritos, aplausos) que se comparten"""
    db = np.asarray(db, dtype=np.float32)
    if len(db) < 4:
        return {"hook": 50, "flow": 50, "value": 50, "trend": 50, "total": 50}
    base, sd = float(np.median(db)), float(np.std(db)) + 1e-6
    n3 = max(1, int(3 / paso))
    hook = 55 + 16 * (float(np.mean(db[:n3])) - base) / sd
    pal = palabras or []
    if pal:
        primera = pal[0]["ini"]
        hook += 15 if primera < 0.8 else (-12 if primera > 2.5 else 0)
        hook += min(10, sum(1 for w in pal if w["ini"] < 3) * 1.2)
        huecos = [b["ini"] - a["fin"] for a, b in zip(pal, pal[1:])]
        pausa = sum(g for g in huecos if g > 0.7) + max(0.0, pal[0]["ini"] - 0.5) + max(0.0, dur - pal[-1]["fin"] - 0.8)
        flow = 96 - 160 * pausa / max(dur, 1)
        wps = len(pal) / max(dur, 1)
        unicas = len({_norm(w["t"]) for w in pal}) / max(len(pal), 1)
        value = 25 + min(40, wps * 15) + 35 * unicas
    else:
        flow = 92 - 140 * float(np.mean(db < base - 14))
        value = 45 + 8 * min(3.0, sd / 4)
    picos = db > base + 1.6 * sd
    trend = 35 + 260 * float(np.mean(picos)) + 6 * min(5.0, (float(db.max()) - base) / sd)
    d = {k: int(min(99, max(5, round(v)))) for k, v in (("hook", hook), ("flow", flow), ("value", value), ("trend", trend))}
    d["total"] = int(round(0.35 * d["hook"] + 0.25 * d["flow"] + 0.25 * d["value"] + 0.15 * d["trend"]))
    return d


def _z(x: np.ndarray) -> np.ndarray:
    s = float(np.std(x))
    return (x - float(np.mean(x))) / s if s > 1e-6 else np.zeros_like(x)


def _ajustar_a_pausa(t: float, silencio: np.ndarray, paso: float, atras: bool, ventana: float = 3.0) -> float:
    i = int(t / paso)
    rango_ = range(i, max(-1, i - int(ventana / paso)), -1) if atras else range(i, min(len(silencio), i + int(ventana / paso)))
    for j in rango_:
        if 0 <= j < len(silencio) and silencio[j]:
            return j * paso
    return t


def titulo_de_texto(palabras: list[dict], ini: float, fin: float, n: int = 9) -> str:
    ws = [w["t"] for w in palabras if ini <= w["ini"] < fin]
    if not ws:
        return ""
    t = " ".join(ws[:n]).strip(" ,.")
    return (t[0].upper() + t[1:] + ("…" if len(ws) > n else "")) if t else ""


# ------------------------------------------------------------------ cantidad automática y cortes limpios
def cantidad_auto(duracion_total: float, dmax: int) -> int:
    """«Todos los buenos»: tope generoso según la duración (≈1 cada 2-3 min de contenido)."""
    return int(max(3, min(80, duracion_total / max(120, dmax * 2.5))))


def _es_fin_frase(t: str) -> bool:
    return t[-1:] in ".?!…" or t.endswith("?!")


def ajustar_a_frases(ini: float, fin: float, palabras: list[dict], dmin: float, dmax: float,
                     total: float) -> tuple[float, float]:
    """Empieza al inicio de una frase y termina cuando la frase se cierra (sin cortar palabras)."""
    if not palabras:
        return ini, fin
    # inicio: la palabra más cercana; retrocede hasta el comienzo de su frase (máx. 5 s)
    i = min(range(len(palabras)), key=lambda k: abs(palabras[k]["ini"] - ini))
    j = i
    while j > 0 and not _es_fin_frase(palabras[j - 1]["t"]) and ini - palabras[j - 1]["ini"] < 5 \
            and palabras[j]["ini"] - palabras[j - 1]["fin"] < 1.2:
        j -= 1
    nuevo_ini = max(0.0, palabras[j]["ini"] - 0.25)
    # final: la palabra que cubre `fin`; avanza hasta cerrar la frase (máx. 6 s y sin pasar dmax)
    k = max((n for n, w in enumerate(palabras) if w["ini"] <= fin), default=len(palabras) - 1)
    while k + 1 < len(palabras) and not _es_fin_frase(palabras[k]["t"]) \
            and palabras[k + 1]["fin"] - fin < 6 and palabras[k + 1]["fin"] - nuevo_ini <= dmax * 1.1:
        k += 1
    nuevo_fin = min(total, palabras[k]["fin"] + 0.4)
    if nuevo_fin - nuevo_ini < dmin * 0.8 or nuevo_fin <= nuevo_ini:
        return ini, fin
    return round(nuevo_ini, 2), round(nuevo_fin, 2)


def quitar_solapes(cands: list[dict], max_solape: float = 0.3) -> list[dict]:
    """Del mejor al peor: descarta clips que repiten más del 30 % de uno ya elegido."""
    elegidos: list[dict] = []
    for c in sorted(cands, key=lambda x: -x["puntaje"]):
        ok = True
        for e in elegidos:
            inter = min(c["fin"], e["fin"]) - max(c["inicio"], e["inicio"])
            if inter > max_solape * min(c["fin"] - c["inicio"], e["fin"] - e["inicio"]):
                ok = False
                break
        if ok:
            elegidos.append(c)
    return elegidos


# ------------------------------------------------------------------ IA (Claude)
ESQUEMA = {
    "type": "object",
    "properties": {
        "clips": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "inicio": {"type": "number", "description": "segundo de inicio en el video"},
                    "fin": {"type": "number", "description": "segundo final en el video"},
                    "titulo": {"type": "string", "description": "título corto y llamativo para redes (máx. 70 caracteres)"},
                    "gancho": {"type": "string", "description": "la frase de los primeros segundos que engancha"},
                    "categoria": {"type": "string", "description": "humor, polémica, pelea, emoción, revelación, chisme, reacción, consejo u otra"},
                    "motivo": {"type": "string", "description": "por qué funciona como clip, en una frase"},
                    "puntaje": {"type": "integer", "description": "potencial viral 1-99 según la rúbrica"},
                    "hook": {"type": "integer", "description": "0-100: qué tan fuerte engancha en los primeros 3 s"},
                    "fluidez": {"type": "integer", "description": "0-100: ritmo, sin pausas ni relleno, se entiende solo"},
                    "valor": {"type": "integer", "description": "0-100: aporta algo (risa, info, emoción, consejo)"},
                    "tendencia": {"type": "integer", "description": "0-100: qué tanto encaja con lo que se comparte hoy"},
                },
                "required": ["inicio", "fin", "titulo", "gancho", "categoria", "motivo", "puntaje", "hook",
                             "fluidez", "valor", "tendencia"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["clips"],
    "additionalProperties": False,
}

RUBRICA = """Rúbrica de puntaje (sé honesto, no infles):
- 90-99: momento que se comparte solo: pelea o discusión fuerte, confesión, revelación, chiste que hace estallar a todos, reacción épica.
- 75-89: muy bueno: frase memorable, polémica clara, momento gracioso o emotivo con buen gancho.
- 60-74: bueno: interesante y se entiende solo, pero menos explosivo.
- <60: relleno, saludos, publicidad, lectura de comentarios sin reacción, conversación plana. No lo incluyas.
Pistas: las líneas marcadas con 🔊 tienen reacción fuerte en el audio (risas, gritos, aplausos); úsalas
para encontrar picos, pero el clip debe EMPEZAR antes, donde arranca la situación, para que se entienda."""


def _lineas(palabras: list[dict], energia: np.ndarray | None, paso: float, cada: float = 7.0) -> list[tuple]:
    """Frases con tiempos y marca de reacción del audio: [(ini, fin, texto)]."""
    base = float(np.median(energia)) if energia is not None and len(energia) else 0.0
    sd = float(np.std(energia)) if energia is not None and len(energia) else 1.0
    out, actual, t0 = [], [], None

    def cerrar(fin):
        marca = ""
        if energia is not None and len(energia):
            a, b = int(t0 / paso), max(int(fin / paso), int(t0 / paso) + 1)
            seg = energia[a:b]
            if len(seg):
                z = (float(np.percentile(seg, 90)) - base) / (sd or 1)
                marca = "🔊🔊 " if z > 2.2 else ("🔊 " if z > 1.3 else "")
        out.append((t0, fin, marca + " ".join(actual)))

    for w in palabras:
        if t0 is None:
            t0 = w["ini"]
        actual.append(w["t"])
        if w["fin"] - t0 >= cada or _es_fin_frase(w["t"]):
            cerrar(w["fin"])
            actual, t0 = [], None
    if actual:
        cerrar(palabras[-1]["fin"])
    return out


def _pedir_tramo(client, modelo: str, sistema: str, texto: str, tramo: str, dmin: int, dmax: int) -> list[dict]:
    import json
    usuario = (f"{tramo}\nEncuentra TODOS los momentos que valgan la pena como clip en este tramo (puntaje ≥ 60), "
               f"cada uno de {dmin} a {dmax} s. Si no hay ninguno bueno, devuelve una lista vacía.\n\n"
               f"Transcripción [inicio-fin en segundos]:\n{texto}")
    resp = client.beta.messages.create(
        model=modelo,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": ESQUEMA}},
        system=sistema,
        messages=[{"role": "user", "content": usuario}],
    )
    if resp.stop_reason == "refusal":
        return []
    txt = next((b.text for b in resp.content if b.type == "text"), "{}")
    try:
        return json.loads(txt).get("clips", [])
    except json.JSONDecodeError:
        return []


def momentos_con_ia(palabras: list[dict], duracion_total: float, dmin: int, dmax: int, cantidad: int,
                    modelo: str = "claude-opus-5-5", instrucciones_agente: str = "", prompt: str = "",
                    titulo_video: str = "", energia: np.ndarray | None = None, paso: float = 0.5,
                    progreso=None) -> list[dict]:
    """Encuentra los mejores momentos con Claude.

    - Divide la transcripción en tramos de ~20 min (con solape) y los analiza en paralelo, para no
      perder momentos en videos largos.
    - Marca en el texto dónde el audio tiene reacciones fuertes.
    - Une, quita repetidos, ajusta los cortes a frases completas y ordena por puntaje.
    cantidad <= 0 significa «todos los buenos».
    """
    from concurrent.futures import ThreadPoolExecutor

    import anthropic

    client = anthropic.Anthropic()
    sistema = (
        "Eres el mejor editor de clips virales para TikTok, Reels y Shorts en español (incluye español "
        "dominicano, caribeño y latino; entiendes jerga y doble sentido). Recibes un tramo de la "
        "transcripción con marcas de tiempo de un video o live y encuentras cada momento que funcionaría "
        "como clip.\n\nReglas de cada clip:\n"
        f"- Dura entre {dmin} y {dmax} segundos.\n"
        "- Empieza donde arranca la situación (no a mitad de frase) y con un gancho en los primeros 3 s.\n"
        "- Termina cuando la idea, el chiste o la reacción se cierra; nunca a mitad de frase.\n"
        "- Se entiende sin haber visto el resto del video.\n"
        "- Los clips no se repiten entre sí.\n"
        "- Usa los tiempos exactos de la transcripción.\n\n" + RUBRICA
    )
    if instrucciones_agente:
        sistema += "\n\nInstrucciones del creador (tienen prioridad):\n" + instrucciones_agente
    if prompt:
        sistema += ("\n\nBÚSQUEDA DEL CREADOR (máxima prioridad): " + prompt.strip()[:500] +
                    "\nElige sobre todo los momentos que respondan a esa búsqueda y súbeles el puntaje; "
                    "los que no tengan nada que ver, bájalos.")
    lineas = _lineas(palabras, energia, paso)
    if not lineas:
        return []
    ventana, solape = 20 * 60, 90
    tramos, t = [], 0.0
    fin_total = lineas[-1][1]
    while t < fin_total:
        sel = [l for l in lineas if l[0] >= t - (solape if t else 0) and l[0] < t + ventana]
        if sel:
            tramos.append((sel[0][0], sel[-1][1], "\n".join(f"[{a:.1f}-{b:.1f}] {x}" for a, b, x in sel)))
        t += ventana
    cabecera = f"Video: {titulo_video or 'sin título'} — duración total {duracion_total / 60:.0f} min."
    hechos = [0]

    def uno(tr):
        r = _pedir_tramo(client, modelo, sistema, tr[2],
                         f"{cabecera} Este tramo va de {tr[0] / 60:.1f} a {tr[1] / 60:.1f} min.", dmin, dmax)
        hechos[0] += 1
        if progreso:
            progreso(hechos[0] / len(tramos))
        return r

    with ThreadPoolExecutor(max_workers=4) as ex:
        resultados = list(ex.map(uno, tramos))
    cands = []
    for c in (c for r in resultados for c in r):
        try:
            ini, fin = max(0.0, float(c["inicio"])), min(duracion_total, float(c["fin"]))
        except (KeyError, TypeError, ValueError):
            continue
        if fin - ini < max(3, dmin * 0.5):
            continue
        if fin - ini > dmax * 1.15:
            fin = ini + dmax
        ini, fin = ajustar_a_frases(ini, fin, palabras, dmin, dmax, duracion_total)
        punt = int(c.get("puntaje", 50))
        if punt < 60:
            continue
        motivo = " · ".join(x for x in (str(c.get("categoria", "")).capitalize(), c.get("motivo", "")) if x)
        desg = {k2: int(min(100, max(0, int(c.get(k1, punt) or punt)))) for k1, k2 in
                (("hook", "hook"), ("fluidez", "flow"), ("valor", "value"), ("tendencia", "trend"))}
        desg["total"] = punt
        cands.append({"desglose": desg, "inicio": ini, "fin": fin, "titulo": str(c.get("titulo", ""))[:120],
                      "motivo": motivo[:300], "gancho": str(c.get("gancho", ""))[:160], "puntaje": punt})
    elegidos = quitar_solapes(cands)
    limite = cantidad if cantidad > 0 else cantidad_auto(duracion_total, dmax)
    return elegidos[:limite]


# ------------------------------------------------------------------ texto para publicar
ESQUEMA_PUBLICACION = {
    "type": "object",
    "properties": {
        "descripcion": {"type": "string"},
        "hashtags": {"type": "array", "items": {"type": "string"}},
        "titulos_alternos": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["descripcion", "hashtags", "titulos_alternos"],
    "additionalProperties": False,
}

_VACIAS = set("""a al algo ante antes aqui asi aun bien cada como con contra cual cuando de del desde donde
dos el ella ellos en entre era eres es esa ese eso esta este esto estoy fue ha hay hasta la las le les lo los
mas me mi mis mucho muy nada ni no nos o otra otro para pero poco por porque que quien se ser si sin sobre son
su sus tambien te tengo ti tiene todo tu tus un una uno unos y ya yo the and to of a in is it you that i was
for on are with as be this have""".split())


def descripcion_con_ia(texto: str, titulo: str, video: str, modelo: str = "claude-opus-5-5",
                       idioma: str = "es") -> dict:
    import json

    import anthropic
    client = anthropic.Anthropic()
    lengua = {"es": "español", "en": "inglés", "pt": "portugués"}.get(idioma or "es", "el idioma del clip")
    resp = client.beta.messages.create(
        model=modelo,
        max_tokens=4000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": ESQUEMA_PUBLICACION}},
        system=("Escribes el texto para publicar clips cortos en TikTok, Reels y Shorts. La descripción tiene "
                "1 o 2 frases con gancho (máx. 150 caracteres), sin inventar datos que no estén en el clip. "
                "Da de 6 a 10 hashtags: 3 amplios (#parati, #viral…) y el resto específicos del tema, sin espacios. "
                f"Da 3 títulos alternos cortos (máx. 60 caracteres). Escribe en {lengua}."),
        messages=[{"role": "user", "content": f"Video: {video}\nTítulo actual: {titulo}\n\nLo que se dice en el clip:\n{texto[:6000]}"}],
    )
    if resp.stop_reason == "refusal":
        raise RuntimeError("la IA no quiso describir este clip")
    txt = next((b.text for b in resp.content if b.type == "text"), "{}")
    d = json.loads(txt)
    tags = ["#" + h.lstrip("#").replace(" ", "") for h in d.get("hashtags", []) if h.strip("# ")]
    return {"descripcion": d.get("descripcion", "").strip(), "hashtags": tags[:12],
            "titulos": [t.strip() for t in d.get("titulos_alternos", []) if t.strip()][:3], "fuente": "ia"}


def descripcion_sin_ia(texto: str, titulo: str, plataforma: str = "") -> dict:
    import re
    import unicodedata
    from collections import Counter

    def limpio(w):
        w = unicodedata.normalize("NFD", w.lower())
        return re.sub(r"[^a-zñ0-9]", "", "".join(c for c in w if unicodedata.category(c) != "Mn"))
    palabras = [limpio(w) for w in (titulo + " " + texto).split()]
    frec = Counter(w for w in palabras if len(w) > 3 and w not in _VACIAS and not w.isdigit()
                   and w not in ("momento", "clip"))
    temas = [w for w, _ in frec.most_common(6)]
    tags = ["#parati", "#viral", "#clips"] + [f"#{w}" for w in temas]
    if plataforma:
        tags.append("#" + limpio(plataforma))
    frase = " ".join(texto.split()[:22]).strip()
    desc = (titulo.strip() + (" — " + frase + "…" if frase else "")).strip(" —")
    return {"descripcion": desc[:220], "hashtags": list(dict.fromkeys(tags))[:10], "titulos": [], "fuente": "local"}


# ------------------------------------------------------------------ textos por red social (programador)
REDES = {"tiktok": "TikTok", "youtube": "YouTube Shorts", "instagram": "Instagram Reels", "linkedin": "LinkedIn",
         "facebook": "Facebook", "x": "X (Twitter)", "pinterest": "Pinterest", "threads": "Threads", "bluesky": "Bluesky"}


def textos_redes_ia(texto: str, titulo: str, video: str, redes: list[str], modelo: str, idioma: str = "es") -> dict:
    import json

    import anthropic
    props = {r: {"type": "object", "properties": {"titulo": {"type": "string"}, "copy": {"type": "string"},
                                                  "hashtags": {"type": "array", "items": {"type": "string"}}},
                 "required": ["titulo", "copy", "hashtags"], "additionalProperties": False} for r in redes}
    esquema = {"type": "object", "properties": props, "required": list(redes), "additionalProperties": False}
    lengua = {"es": "español", "en": "inglés", "pt": "portugués"}.get(idioma or "es", "el idioma del clip")
    r = anthropic.Anthropic().beta.messages.create(
        model=modelo, max_tokens=6000, betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": esquema}},
        system=("Escribes el texto para publicar un clip en cada red, adaptado a cada una: TikTok (gancho corto, "
                "informal, 4-6 hashtags), YouTube Shorts (título con búsqueda, máx. 90 caracteres, 3 hashtags), "
                "Instagram Reels (copy con emoción y llamado a comentar, 6-10 hashtags), LinkedIn (tono profesional, "
                "una enseñanza, 3 hashtags), Facebook (copy cercano que invita a compartir, 2-4 hashtags), X (máx. 260 "
                "caracteres en total, directo, 1-2 hashtags), Pinterest (título descriptivo con palabras de búsqueda, "
                "4-6 hashtags), Threads (conversacional, una pregunta, 1-3 hashtags), Bluesky (máx. 280 caracteres, "
                "natural, 0-2 hashtags). No inventes datos que no estén en el clip. Escribe en " + lengua + "."),
        messages=[{"role": "user", "content": f"Video: {video}\nTítulo del clip: {titulo}\n\nLo que se dice:\n{texto[:6000]}"}])
    if r.stop_reason == "refusal":
        raise RuntimeError("la IA no quiso escribir el texto")
    d = json.loads(next((b.text for b in r.content if b.type == "text"), "{}"))
    return {k: {"titulo": v.get("titulo", ""), "copy": v.get("copy", ""),
                "hashtags": ["#" + h.lstrip("#").replace(" ", "") for h in v.get("hashtags", []) if h.strip("# ")]}
            for k, v in d.items() if k in redes}


def textos_redes_local(texto: str, titulo: str, plataforma: str, redes: list[str]) -> dict:
    base = descripcion_sin_ia(texto, titulo, plataforma)
    tags = base["hashtags"]
    out = {}
    for r in redes:
        if r == "tiktok":
            out[r] = {"titulo": titulo[:80], "copy": f"{titulo} 👀", "hashtags": (["#fyp"] + tags)[:6]}
        elif r == "youtube":
            out[r] = {"titulo": titulo[:90], "copy": base["descripcion"], "hashtags": (["#shorts"] + tags)[:3]}
        elif r == "instagram":
            out[r] = {"titulo": titulo[:80], "copy": base["descripcion"] + "\n\n¿Qué opinas? Te leo en los comentarios 👇",
                      "hashtags": (["#reels"] + tags)[:10]}
        elif r == "linkedin":
            out[r] = {"titulo": titulo[:100], "copy": base["descripcion"], "hashtags": tags[3:6] or tags[:3]}
        elif r == "facebook":
            out[r] = {"titulo": titulo[:100], "copy": base["descripcion"] + "\n\nCompártelo con quien tiene que verlo 👇",
                      "hashtags": tags[:4]}
        elif r == "x":
            out[r] = {"titulo": titulo[:100], "copy": base["descripcion"][:200], "hashtags": tags[3:5] or tags[:2]}
        elif r == "pinterest":
            out[r] = {"titulo": titulo[:100], "copy": base["descripcion"], "hashtags": tags[:6]}
        elif r == "threads":
            out[r] = {"titulo": titulo[:100], "copy": f"{titulo}. ¿Tú qué opinas?", "hashtags": tags[3:6] or tags[:3]}
        elif r == "bluesky":
            out[r] = {"titulo": titulo[:100], "copy": base["descripcion"][:240], "hashtags": tags[3:5]}
    return out


# ------------------------------------------------------------------ ClipAnything sin IA: buscar un tema en lo que se dice
def buscar_en_transcripcion(palabras: list[dict], consulta: str, dmin: int, dmax: int, cantidad: int,
                            duracion_total: float) -> list[dict]:
    """Momentos donde se habla de la consulta: busca sus palabras (y variantes: dinero/dineros, invertir/inversión)
    en la transcripción, agrupa las menciones cercanas y arma un clip alrededor de cada grupo, en frases completas."""
    relleno = {"habla", "hablar", "hablan", "habla", "hablando", "hablen", "dice", "dicen", "diga", "parte", "partes",
               "tema", "temas", "sobre", "acerca", "menciona", "mencionan", "talks", "about", "where", "part"}
    claves = {k for k in palabras_clave(consulta) if k not in {r[:6] for r in relleno}}
    if not claves or not palabras:
        return []
    hits = [i for i, w in enumerate(palabras) if _norm(w["t"])[:6] in claves or
            any(len(k) >= 6 and _norm(w["t"]).startswith(k[:5]) for k in claves)]
    grupos: list[list[int]] = []
    for i in hits:
        if grupos and palabras[i]["ini"] - palabras[grupos[-1][-1]]["ini"] < 15:
            grupos[-1].append(i)
        else:
            grupos.append([i])
    cands = []
    for g in grupos:
        a = max(0.0, palabras[g[0]]["ini"] - 4.0)
        b = min(duracion_total, max(palabras[g[-1]]["fin"] + 6.0, a + dmin))
        if b - a > dmax:
            b = a + dmax
        a, b = ajustar_a_frases(a, b, palabras, dmin, dmax, duracion_total)
        distintas = len({_norm(palabras[i]["t"])[:6] for i in g})
        cands.append({"inicio": a, "fin": b, "puntaje": float(min(97, 58 + 8 * len(g) + 6 * distintas)),
                      "titulo": titulo_de_texto(palabras, a, b), "motivo": f"Habla de «{consulta.strip()[:60]}»"})
    return quitar_solapes(cands)[:max(1, cantidad)]
