"""Cámara inteligente: sigue a la persona que habla y decide entre 1 cámara o pantalla dividida en 2.

Cómo funciona:
1. Se decodifica el tramo del clip a baja resolución (480 px, 10 cuadros/s) en escala de grises.
2. Se detectan rostros (de frente y de perfil) y se siguen en el tiempo: cada persona es una «pista».
3. Quién habla: movimiento de la boca (diferencia entre cuadros en la parte baja de la cara) menos el
   movimiento de toda la cabeza, y solo cuando hay voz en el audio.
4. Con histéresis (no salta por una palabra suelta) se arma la línea de quién habla.
5. Modo «camara»: un solo encuadre que sigue a quien habla (paneo suave o corte de cámara).
   Modo «director»: si dos o más conversan, pantalla dividida con los dos últimos que hablaron; si
   habla uno solo un buen rato, una cámara sobre esa persona.
6. Cada encuadre lleva una «ruta» (posiciones en el tiempo) para que la persona quede siempre centrada
   aunque se mueva. La ruta usa tiempos absolutos de la fuente, así sobrevive a recortes y divisiones.
"""
from __future__ import annotations

import logging
import subprocess

import numpy as np

from . import media

log = logging.getLogger("clipora.camara")

ANCHO, FPS = 640, 10
_perfil = None


def _detectores():
    global _perfil
    fr = media._detector()
    if fr is False:
        return None, None
    if _perfil is None:
        try:
            import cv2
            c = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_profileface.xml")
            _perfil = False if c.empty() else c
        except Exception:  # noqa: BLE001
            _perfil = False
    return fr, (_perfil or None)


def disponible() -> bool:
    return bool(media.detector_yunet()) or media._detector() is not False


# ------------------------------------------------------------------ análisis
def analizar(fuente: str, info: dict, inicio: float, fin: float) -> dict | None:
    """Pistas de rostros + quién habla en cada momento. Tiempos absolutos de la fuente."""
    fr, pf = _detectores()
    yn = bool(media.detector_yunet())
    if fr is None and not yn:
        return None
    import cv2
    sw, sh = info.get("ancho") or 1920, info.get("alto") or 1080
    w = 960 if yn else ANCHO          # con YuNet se analiza más grande: se ven las caras pequeñas de un plano abierto
    h = int(round(w * sh / sw / 2) * 2)
    dur = max(fin - inicio, 0.5)
    cmd = [media.FFMPEG, "-v", "error", "-ss", f"{max(inicio, 0):.3f}", "-t", f"{dur:.3f}", "-i", str(fuente),
           "-vf", f"fps={FPS},scale={w}:{h},format={'bgr24' if yn else 'gray'}", "-f", "rawvideo", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    tam = w * h * (3 if yn else 1)
    pistas: list[dict] = []
    actividad: list[dict] = []          # por cuadro: {id: valor}
    cajas: list[dict] = []              # por cuadro: {id: (cx, cy, fw, fh)} normalizado
    previo = None
    k = 0
    min_cara = int(w * 0.04)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    while True:
        buf = p.stdout.read(tam)
        if len(buf) < tam:
            break
        if yn:
            color = np.frombuffer(buf, np.uint8).reshape(h, w, 3)
            img = cv2.cvtColor(color, cv2.COLOR_BGR2GRAY)
        else:
            img = np.frombuffer(buf, np.uint8).reshape(h, w)
        if k % 3 == 0:
            eq = clahe.apply(img)        # ecualización local: no se arruina con fondos lisos o luces de stream
            dets = media.caras_yunet(color) if yn else []
            if not dets and fr is not None:
                dets = list(fr.detectMultiScale(eq, scaleFactor=1.1, minNeighbors=5, minSize=(min_cara, min_cara)))
            if not yn and pf is not None and len(dets) < 3:
                dets += list(pf.detectMultiScale(eq, 1.1, 6, minSize=(min_cara, min_cara)))
                espejo = pf.detectMultiScale(cv2.flip(eq, 1), 1.1, 6, minSize=(min_cara, min_cara))
                dets += [(w - x - cw, y, cw, ch) for (x, y, cw, ch) in espejo]
            usados = set()
            for (x, y, cw, ch) in dets:
                cx, cy, fw, fh = (x + cw / 2) / w, (y + ch / 2) / h, cw / w, ch / h
                mejor, dmin = None, 1e9
                for t in pistas:
                    d = abs(cx - t["cx"]) + 0.5 * abs(cy - t["cy"])
                    if d < max(0.10, t["w"] * 0.9) and d < dmin and t["id"] not in usados:
                        mejor, dmin = t, d
                if mejor is None:
                    # descartar duplicados (frente + perfil de la misma cara)
                    if any(abs(cx - t["cx"]) < 0.06 and t["ultimo"] == k for t in pistas):
                        continue
                    mejor = {"id": len(pistas), "cx": cx, "cy": cy, "w": fw, "h": fh, "hits": 0, "ultimo": k}
                    pistas.append(mejor)
                a = 0.45
                mejor.update(cx=mejor["cx"] * (1 - a) + cx * a, cy=mejor["cy"] * (1 - a) + cy * a,
                             w=mejor["w"] * (1 - a) + fw * a, h=mejor["h"] * (1 - a) + fh * a,
                             hits=mejor["hits"] + 1, ultimo=k)
                usados.add(mejor["id"])
        vivos = [t for t in pistas if t["hits"] >= 2 and k - t["ultimo"] <= 3 * FPS]
        act, cj = {}, {}
        if previo is not None:
            for t in vivos:
                v = _actividad_boca(previo, img, t["cx"] * w, t["cy"] * h, t["w"] * w, t["h"] * h)
                if v is not None:
                    act[t["id"]] = v
        for t in vivos:
            cj[t["id"]] = (round(t["cx"], 4), round(t["cy"], 4), round(t["w"], 4), round(t["h"], 4))
        actividad.append(act)
        cajas.append(cj)
        previo = img
        k += 1
    p.wait()
    n = len(cajas)
    if n < 3 or not pistas:
        return None
    # personas reales: aparecen en buena parte del clip
    det_frames = max(1, n // 3)
    validas = [t for t in pistas if t["hits"] >= max(2, int(det_frames * 0.18))]
    if not validas:
        return None
    ids = {t["id"] for t in validas}
    # voz en el audio
    try:
        db = media.energia_audio(fuente, paso=1 / FPS, inicio=inicio, duracion=dur)
    except Exception:  # noqa: BLE001
        db = np.zeros(0)
    voz = np.ones(n, dtype=bool)
    if len(db) >= n // 2:
        db = np.pad(db, (0, max(0, n - len(db))), mode="edge")[:n]
        voz = db > max(float(np.percentile(db, 90)) - 20.0, -50.0)
    # matriz de actividad suavizada (1 s)
    orden = sorted(ids, key=lambda i: next(t["cx"] for t in validas if t["id"] == i))
    M = np.zeros((len(orden), n), dtype=np.float32)
    for j, i in enumerate(orden):
        M[j] = [a.get(i, 0.0) for a in actividad]
    ker = np.ones(FPS) / FPS          # ventana centrada de 1 s: suaviza sin retrasar
    M = np.array([np.convolve(r, ker, mode="same") for r in M])
    habla = _quien_habla(M, voz, orden)
    tiempos = inicio + np.arange(n) / FPS
    return {"tiempos": tiempos.tolist(), "orden": orden, "cajas": cajas, "habla": habla,
            "pistas": {t["id"]: {"cx": t["cx"], "cy": t["cy"], "w": t["w"], "h": t["h"]} for t in validas},
            "inicio": inicio, "fin": fin}


def _actividad_boca(prev: np.ndarray, cur: np.ndarray, px: float, py: float, pw: float, ph: float) -> float | None:
    """Movimiento de la boca SIN contar el movimiento de la cabeza: se alinea la cara del cuadro anterior con
    el actual (template matching) y se mide lo que cambió en la boca, menos lo que cambió en la frente."""
    import cv2
    H, W = cur.shape
    x0, x1 = int(px - 0.42 * pw), int(px + 0.42 * pw)
    y0, y1 = int(py - 0.5 * ph), int(py + 0.62 * ph)
    if x0 < 0 or y0 < 0 or x1 > W or y1 > H or x1 - x0 < 12 or y1 - y0 < 12:
        return None
    m = max(4, int(0.25 * pw))
    sx0, sy0 = max(0, x0 - m), max(0, y0 - m)
    zona = cur[sy0:min(H, y1 + m), sx0:min(W, x1 + m)]
    cara = prev[y0:y1, x0:x1]
    if zona.shape[0] < cara.shape[0] or zona.shape[1] < cara.shape[1]:
        return None
    r = cv2.matchTemplate(zona, cara, cv2.TM_SQDIFF_NORMED)
    _, _, (bx, by), _ = cv2.minMaxLoc(r)
    alineada = zona[by:by + cara.shape[0], bx:bx + cara.shape[1]]
    dif = cv2.absdiff(alineada, cara).astype(np.float32)
    hh = cara.shape[0]
    boca = dif[int(hh * 0.58):int(hh * 0.95), int(cara.shape[1] * 0.2):int(cara.shape[1] * 0.8)]
    frente = dif[int(hh * 0.05):int(hh * 0.4), :]
    if not boca.size or not frente.size:
        return None
    return max(0.0, float(boca.mean()) - 0.8 * float(frente.mean()))


def _quien_habla(M: np.ndarray, voz: np.ndarray, orden: list[int]) -> list:
    """Id de quien habla en cada cuadro (o None), con histéresis para no saltar por una palabra suelta."""
    n = M.shape[1]
    if len(orden) == 1:
        return [orden[0]] * n
    maxi = M.max(axis=0)
    umbral = max(0.35, float(np.percentile(maxi, 40)) * 1.1)
    cand = [orden[int(np.argmax(M[:, f]))] if (voz[f] and maxi[f] >= umbral) else None for f in range(n)]
    # histéresis: el nuevo hablante debe sostenerse 0.6 s… y como el video ya está grabado, el cambio se
    # adelanta al momento en que de verdad empezó a hablar (la cámara no llega tarde)
    sostener = int(0.6 * FPS)
    actual, out, racha, quien, desde = None, [], 0, None, 0
    for f, c in enumerate(cand):
        if c is None:
            pass                                  # silencio: no cambia nada
        elif c == actual:
            quien, racha = None, 0
        else:
            if c != quien:
                quien, racha, desde = c, 0, f
            racha += 1
            if racha >= sostener or actual is None:
                actual = c
                for g in range(desde, f):
                    out[g] = c
                quien, racha = None, 0
        out.append(actual)
    # al inicio, antes del primer hablante: el primero que habla
    primero = next((x for x in out if x is not None), orden[0])
    return [x if x is not None else primero for x in out]


# ------------------------------------------------------------------ planificación de encuadres
def _segmentos(habla: list, tiempos: list[float]) -> list[tuple[float, float, int]]:
    segs = []
    for i, h in enumerate(habla):
        t = tiempos[i]
        if segs and segs[-1][2] == h:
            segs[-1][1] = t + 1 / FPS
        else:
            segs.append([t, t + 1 / FPS, h])
    return [(a, b, h) for a, b, h in segs]


def _layouts(an: dict, modo: str, vertical: bool) -> list[dict]:
    """[{ini, fin, ids:[...]}] — 1 id = una cámara; 2 ids = pantalla dividida."""
    segs = _segmentos(an["habla"], an["tiempos"])
    ini_t, fin_t = an["inicio"], an["fin"]
    # 1) zonas de conversación: turnos cortos (ida y vuelta rápida entre dos personas)
    zonas: list[list[float]] = []
    if modo == "director" and vertical and len(an["orden"]) >= 2:
        for i in range(1, len(segs)):
            turno = segs[i][1] - segs[i][0]
            previo = segs[i - 1][1] - segs[i - 1][0]
            if (turno < 4.5 or previo < 4.5) and segs[i][2] != segs[i - 1][2]:
                z = [max(ini_t, segs[i][0] - 1.5 - (previo if previo < 4.5 else 0)), min(fin_t, segs[i][1] + 1.5)]
                if zonas and z[0] <= zonas[-1][1] + 1.0:
                    zonas[-1][1] = max(zonas[-1][1], z[1])
                else:
                    zonas.append(z)

    def quienes(a: float, b: float) -> list[int]:
        dur: dict[int, float] = {}
        for s_, e_, h_ in segs:
            x = min(e_, b) - max(s_, a)
            if x > 0:
                dur[h_] = dur.get(h_, 0) + x
        top = sorted(dur, key=lambda k: -dur[k])[:2]
        if len(top) < 2:      # solo habló uno: la otra persona más cercana en el orden
            otros = [o for o in an["orden"] if o not in top]
            top += otros[:1]
        return sorted(top, key=lambda x: an["orden"].index(x))

    # 2) línea de tiempo: dentro de una zona, pantalla dividida; fuera, cámara sobre quien habla
    out: list[dict] = []

    def poner(a, b, ids):
        if b - a < 0.05:
            return
        if out and out[-1]["ids"] == ids:
            out[-1]["fin"] = b
        else:
            out.append({"ini": a, "fin": b, "ids": ids})
    cortes = sorted({ini_t, fin_t, *[z[0] for z in zonas], *[z[1] for z in zonas], *[s_[0] for s_ in segs]})
    for a, b in zip(cortes, cortes[1:]):
        m = (a + b) / 2
        z = next((z for z in zonas if z[0] <= m < z[1]), None)
        if z:
            poner(a, b, quienes(*z))
        else:
            h = next((h_ for s_, e_, h_ in segs if s_ <= m < e_), segs[-1][2] if segs else an["orden"][0])
            poner(a, b, [h])
    # 3) sin parpadeos: tomas de menos de 1.8 s se unen a la vecina más larga
    cambiado = True
    while cambiado and len(out) > 1:
        cambiado = False
        for i, L in enumerate(out):
            if L["fin"] - L["ini"] < 1.8:
                j = i - 1 if i == len(out) - 1 or (i > 0 and out[i - 1]["fin"] - out[i - 1]["ini"] >= out[i + 1]["fin"] - out[i + 1]["ini"]) else i + 1
                out[j]["ini"], out[j]["fin"] = min(out[j]["ini"], L["ini"]), max(out[j]["fin"], L["fin"])
                out.pop(i)
                fusion = []
                for x in out:
                    if fusion and fusion[-1]["ids"] == x["ids"]:
                        fusion[-1]["fin"] = x["fin"]
                    else:
                        fusion.append(x)
                out[:] = fusion
                cambiado = True
                break
    if out:
        out[0]["ini"], out[-1]["fin"] = ini_t, fin_t
    return out


def _serie(an: dict, pid: int) -> tuple[np.ndarray, np.ndarray]:
    """Posición (cx, cy) de una persona en cada cuadro, rellenando huecos con la posición conocida más cercana."""
    n = len(an["cajas"])
    cx = np.full(n, np.nan)
    cy = np.full(n, np.nan)
    for i, cj in enumerate(an["cajas"]):
        if pid in cj:
            cx[i], cy[i] = cj[pid][0], cj[pid][1]
    ok = ~np.isnan(cx)
    if not ok.any():
        p = an["pistas"].get(pid) or {"cx": 0.5, "cy": 0.45}
        return np.full(n, p["cx"]), np.full(n, p["cy"])
    idx = np.arange(n)
    x, y = np.interp(idx, idx[ok], cx[ok]), np.interp(idx, idx[ok], cy[ok])
    return _mediana_movil(x, int(FPS * 1.5)), _mediana_movil(y, int(FPS * 1.5))


def _mediana_movil(x: np.ndarray, ventana: int) -> np.ndarray:
    """Mediana en una ventana de ~1.5 s: un salto falso del detector (una mano, el fondo, otra cara por un
    instante) no mueve la cámara; un movimiento real de la persona sí."""
    if len(x) < 3 or ventana < 3:
        return x
    m = ventana // 2
    p = np.pad(x, (m, m), mode="edge")
    return np.array([float(np.median(p[i:i + 2 * m + 1])) for i in range(len(x))])


def _suave(x: np.ndarray, ventana: int) -> np.ndarray:
    if len(x) < 3 or ventana < 2:
        return x
    k = np.ones(ventana) / ventana
    pad = ventana // 2
    return np.convolve(np.pad(x, (pad, ventana - 1 - pad), mode="edge"), k, mode="valid")


def _ruta(an: dict, pid: int, ini: float, fin: float, cw: float, ch: float, fw: float = 0.08) -> list[list[float]]:
    """Ruta del recorte (esquina sup. izq. normalizada) que mantiene a la persona centrada.
    Como el video ya está grabado, el suavizado mira hacia adelante y hacia atrás: la cámara acompaña el
    movimiento sin llegar tarde y sin temblar."""
    ts = np.array(an["tiempos"])
    cx, cy = _serie(an, pid)
    cx, cy = _suave(cx, int(FPS * 1.2)), _suave(cy, int(FPS * 1.6))
    sel = (ts >= ini - 0.05) & (ts <= fin + 0.05)
    if not sel.any():
        return []
    puntos = []
    for t, x_, y_ in zip(ts[sel], cx[sel], cy[sel]):
        x = min(max(x_ - cw / 2, 0.0), 1 - cw)
        # la cara completa (con un poco de aire) siempre adentro del encuadre
        izq, der = x_ - fw * 0.75, x_ + fw * 0.75
        if der - izq < cw:
            x = min(max(x, der - cw), izq)
            x = min(max(x, 0.0), 1 - cw)
        y = min(max(y_ + 0.08 * ch - ch / 2, 0.0), 1 - ch)     # cara un poco arriba del centro
        puntos.append([round(float(t), 2), round(x, 4), round(y, 4)])
    # comprimir: solo se guarda un punto cuando la cámara se movió de verdad (zona muerta ≈ 1.2 % del cuadro)
    out = [puntos[0]]
    for q in puntos[1:-1]:
        if abs(q[1] - out[-1][1]) > 0.012 or abs(q[2] - out[-1][2]) > 0.012:
            out.append(q)
    out.append(puntos[-1])
    while len(out) > 60:
        out = out[::2] + ([out[-1]] if len(out) % 2 == 0 else [])
    quieta = max(abs(q[1] - out[0][1]) for q in out) < 0.004 and max(abs(q[2] - out[0][2]) for q in out) < 0.004
    return [] if quieta or len(out) < 2 else out


def _parte(an: dict, pid: int, dest: dict, ini: float, fin: float, sw: int, sh: int, W: int, H: int,
           zoom: float = 1.0) -> dict:
    pista = an["pistas"].get(pid) or {"cx": 0.5, "cy": 0.45, "h": 0.2}
    sa = sw / sh if sh else 16 / 9
    dw, dh = dest["w"] * W, dest["h"] * H
    # zoom según el tamaño de la cara: la cara ocupa ~24 % del alto con una cámara y ~42 % en pantalla
    # dividida (así no se cuela la otra persona y se le ve bien la expresión)
    objetivo = 0.42 if dest["h"] < 0.75 else 0.24
    alto_crop_base = min(1.0, (sa / (dw / dh))) if dw / dh > sa else 1.0
    zoom = max(zoom, min(2.6, objetivo / max(pista.get("h", 0.2) / alto_crop_base, 0.04)))
    # nunca tan cerca que el recorte sea del tamaño de la cara: mínimo ~3 caras de ancho (cabeza y hombros)
    # con una cámara y ~2.4 en pantalla dividida, así un pequeño error del detector no corta media cara
    ancho_base = media._recorte(sa, dw / dh, 0.5, 0.5, 1.0)["w"]
    # plano medio (cara, hombros y torso), como lo encuadra una cámara de verdad: ~4.5 caras de ancho con una
    # cámara y ~3.2 en pantalla dividida; nunca más de 2× de acercamiento
    caras = 3.2 if dest["h"] < 0.75 else 4.5
    zoom = max(1.0, min(zoom, 2.0, ancho_base / max(pista.get("w", 0.08) * caras, 1e-3)))
    ts = np.array(an["tiempos"])
    sx, sy = _serie(an, pid)
    sel = (ts >= ini) & (ts <= fin)
    cx0 = float(np.median(sx[sel])) if sel.any() else pista["cx"]
    cy0 = float(np.median(sy[sel])) if sel.any() else pista["cy"]
    c = media._recorte(sa, dw / dh, cx0, cy0 + 0.04 * zoom, zoom)
    parte = {"crop": c, "dest": dest, "sigue": pid}
    # sin movimiento de cámara: la toma queda fija, centrada en la posición de quien habla (mediana de la toma),
    # con la cara completa adentro; solo cambia de toma cuando habla otra persona
    fw = pista.get("w", 0.08)
    if sel.any():
        # si la persona se mueve durante la toma, el encuadre fijo se abre lo justo para cubrir su recorrido
        lo, hi = float(np.percentile(sx[sel], 5)), float(np.percentile(sx[sel], 95))
        necesario = (hi - lo) + fw * 2.2
        if necesario > c["w"]:
            zoom2 = max(1.0, zoom * c["w"] / necesario)
            cx0 = (lo + hi) / 2
            c = media._recorte(sa, dw / dh, cx0, cy0 + 0.04 * zoom2, zoom2)
            parte["crop"] = c
    x = min(max(cx0 - c["w"] / 2, 0.0), 1 - c["w"])
    if fw * 1.5 < c["w"]:
        x = min(max(x, cx0 + fw * 0.75 - c["w"]), cx0 - fw * 0.75)
        x = min(max(x, 0.0), 1 - c["w"])
    parte["crop"] = {**c, "x": round(x, 4)}
    return parte


def planificar(fuente: str, info: dict, planos: list[dict], W: int, H: int, modo: str = "director") -> list[dict] | None:
    """Rehace los planos del clip con la cámara inteligente. Conserva los cortes que ya tenga el clip
    (p. ej. silencios quitados) y dentro de cada uno cambia entre 1 cámara y pantalla dividida."""
    ini = min(float(p["inicio"]) for p in planos)
    fin = max(float(p["fin"]) for p in planos)
    try:
        an = analizar(fuente, info, ini, fin)
    except Exception:  # noqa: BLE001
        log.exception("Análisis de cámara falló")
        return None
    if not an:
        return None
    sw, sh = info["ancho"], info["alto"]
    vertical = W / H < 1 and sw / max(sh, 1) > 1
    lays = _layouts(an, modo, vertical)
    nuevos = []
    for pl in planos:
        a0, b0 = float(pl["inicio"]), float(pl["fin"])
        for L in lays:
            a, b = max(a0, L["ini"]), min(b0, L["fin"])
            if b - a < 0.25:
                continue
            if len(L["ids"]) == 2:
                partes = [_parte(an, L["ids"][0], {"x": 0, "y": 0, "w": 1, "h": 0.5}, a, b, sw, sh, W, H),
                          _parte(an, L["ids"][1], {"x": 0, "y": 0.5, "w": 1, "h": 0.5}, a, b, sw, sh, W, H)]
                div = "2"
            else:
                partes = [_parte(an, L["ids"][0], {"x": 0, "y": 0, "w": 1, "h": 1}, a, b, sw, sh, W, H)]
                div = "1"
            nuevos.append({**{k: v for k, v in pl.items() if k not in ("partes", "division")},
                           "inicio": round(a, 3), "fin": round(b, 3), "division": div, "partes": partes,
                           "camara": modo})
    return nuevos or None


def resumen(planos: list[dict]) -> str:
    cams = sum(1 for p in planos if p.get("division") == "1")
    divs = sum(1 for p in planos if p.get("division") == "2")
    return f"{len(planos)} tomas · {cams} con 1 cámara · {divs} divididas"
