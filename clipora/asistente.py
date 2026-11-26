"""Asistente de edición con Claude: le das instrucciones («quita los primeros 3 s», «subtítulos amarillos en el
medio», «censura las groserías») y edita el clip en vivo.

- Las herramientas trabajan sobre el estado del editor (planos, palabras, título, ajustes del clip) y devuelven
  el estado nuevo. Cada cambio se manda al editor apenas se aplica (eventos SSE) y se puede deshacer.
- Los tiempos que ve Claude son del CLIP (0 = inicio del clip). Aquí se convierten a tiempos de la fuente.
"""
from __future__ import annotations

import copy
import json
import logging
import re

from . import media, subtitulos
from .store import store

log = logging.getLogger("clipora.asistente")

DIVISIONES = ["1", "2", "3", "esquina", "gameplay", "ajustar", "camara", "director"]
ANIMACIONES = list(subtitulos.ANIMACIONES)
POSICIONES = {"arriba": {"x": 0.5, "y": 0.24}, "medio": {"x": 0.5, "y": 0.55}, "abajo": {"x": 0.5, "y": 0.84}}


# ------------------------------------------------------------------ línea de tiempo del clip
def duracion(planos: list[dict]) -> float:
    return sum(float(p["fin"]) - float(p["inicio"]) for p in planos)


def _conservar(planos: list[dict], dentro: bool, a: float, b: float) -> list[dict]:
    """Conserva (dentro=True) o quita (dentro=False) el tramo [a, b] en tiempo del clip."""
    out, base = [], 0.0
    for pl in planos:
        ini, fin = float(pl["inicio"]), float(pl["fin"])
        d = fin - ini
        # tramo del clip [a, b] proyectado sobre este plano (en tiempo de fuente)
        x0, x1 = ini + max(0.0, a - base), ini + min(d, b - base)
        trozos = []
        if dentro:
            if x1 > x0:
                trozos.append((x0, x1))
        else:
            if x1 <= x0:
                trozos.append((ini, fin))
            else:
                trozos += [(ini, x0), (x1, fin)]
        for s, e in trozos:
            if e - s >= 0.15:
                out.append({**copy.deepcopy(pl), "inicio": round(s, 3), "fin": round(e, 3)})
        base += d
    return out


def _resumen_planos(planos: list[dict]) -> str:
    out, base = [], 0.0
    for i, p in enumerate(planos):
        d = float(p["fin"]) - float(p["inicio"])
        sigue = " (cámara sigue a quien habla)" if any(pa.get("ruta") for pa in p.get("partes", [])) else ""
        out.append(f"  toma {i + 1}: {base:.1f}–{base + d:.1f} s del clip · división «{p.get('division', '1')}»{sigue}")
        base += d
    return "\n".join(out)


def _transcripcion(palabras: list[dict], planos: list[dict]) -> str:
    pal = subtitulos.mapear_a_salida(palabras or [], planos)
    if not pal:
        return "(sin subtítulos: el clip no tiene transcripción)"
    lineas, cur, t0 = [], [], None
    for w in pal:
        if t0 is None:
            t0 = w["ini"]
        cur.append(w["t"])
        if w["fin"] - t0 > 6 or w["t"][-1:] in ".?!":
            lineas.append(f"[{t0:.1f}] {' '.join(cur)}")
            cur, t0 = [], None
    if cur:
        lineas.append(f"[{t0:.1f}] {' '.join(cur)}")
    return "\n".join(lineas)[:9000]


def contexto(e: dict) -> str:
    ed = e["edicion"]
    estilos = ", ".join(f"{x['id']} ({x['nombre']})" for x in store.estilos())
    est = store.estilo(ed.get("estilo", "pop-verde"))
    return f"""ESTADO ACTUAL DEL CLIP
Título: {e.get('titulo', '')}
Duración: {duracion(ed['planos']):.1f} s · formato {ed.get('formato', '9:16')} · fondo {ed.get('fondo', 'desenfocado')}
Tomas:
{_resumen_planos(ed['planos'])}
Subtítulos: {'sí' if ed.get('subtitulos', True) else 'no'} · estilo {est['id']} ({est['nombre']}: color {est['color']}, resalte {est['resalte']}, tamaño {est['tam']}, animación {est.get('animacion')}) · posición {json.dumps(ed.get('sub_pos')) if ed.get('sub_pos') else 'la del estilo'}
Censura: {json.dumps(ed.get('censura') or {'activo': False}, ensure_ascii=False)}
Clip único (anti-copia): {json.dumps(ed.get('unico') or {'nivel': 'apagado'}, ensure_ascii=False)}
Extras: {json.dumps(ed.get('extras') or {}, ensure_ascii=False)}
Velocidad: ×{ed.get('velocidad', 1.0)} · Volumen: {round(float(ed.get('volumen', 1.0) if ed.get('volumen') is not None else 1.0) * 100)} % · Filtro de color: {ed.get('filtro', 'normal')}
Estilos disponibles: {estilos}

TRANSCRIPCIÓN (segundos del clip):
{_transcripcion(e.get('palabras') or [], ed['planos'])}"""


# ------------------------------------------------------------------ herramientas
def _t(nombre, desc, props, req=()):
    return {"name": nombre, "description": desc,
            "input_schema": {"type": "object", "properties": props, "required": list(req)}}


NUM = {"type": "number"}
TXT = {"type": "string"}
BOOL = {"type": "boolean"}
HERRAMIENTAS = [
    _t("recortar", "Deja solo el tramo [desde, hasta] del clip (segundos del clip) y borra el resto.",
       {"desde": NUM, "hasta": NUM}, ("desde", "hasta")),
    _t("quitar_tramo", "Borra el tramo [desde, hasta] del clip (segundos del clip); lo demás se une.",
       {"desde": NUM, "hasta": NUM}, ("desde", "hasta")),
    _t("extender", "Agrega segundos del video original antes del inicio y/o después del final del clip.",
       {"antes": NUM, "despues": NUM}),
    _t("cortar_silencios", "Quita las pausas largas del clip (jump cuts).", {}),
    _t("division", "Cambia cómo se divide la pantalla. «director»: cámara que sigue a quien habla y pantalla "
                   "dividida cuando conversan; «camara»: una cámara que sigue a quien habla; «1»: una persona; "
                   "«2»/«3»: dividida; «esquina»: persona en esquina; «gameplay»: juego arriba y cámara abajo; "
                   "«ajustar»: video completo con fondo. desde/hasta (segundos del clip) son opcionales: sin ellos "
                   "se aplica a todo el clip.",
       {"division": {"type": "string", "enum": DIVISIONES}, "desde": NUM, "hasta": NUM}, ("division",)),
    _t("formato", "Cambia la relación de aspecto de salida.",
       {"formato": {"type": "string", "enum": list(media.FORMATOS)}}, ("formato",)),
    _t("fondo", "Fondo detrás del video cuando no llena la pantalla.",
       {"fondo": {"type": "string", "enum": ["desenfocado", "negro"]}}, ("fondo",)),
    _t("subtitulos", "Muestra u oculta los subtítulos, elige un estilo existente y/o su posición. posicion: "
                     "«arriba», «medio», «abajo», «estilo» o usa x/y (0..1, y = altura de la base del texto).",
       {"mostrar": BOOL, "estilo": TXT, "posicion": {"type": "string", "enum": ["arriba", "medio", "abajo", "estilo"]},
        "x": NUM, "y": NUM}),
    _t("crear_estilo", "Crea un estilo de subtítulos nuevo a partir de otro y lo aplica al clip. Colores en #RRGGBB; "
                       "fondo = color de caja detrás del texto o null.",
       {"base": TXT, "nombre": TXT, "color": TXT, "resalte": TXT, "borde": TXT, "fondo": {"type": ["string", "null"]},
        "tam": NUM, "grosor": NUM, "fuente": TXT, "mayus": BOOL, "palabras": NUM,
        "animacion": {"type": "string", "enum": ANIMACIONES}}, ("nombre",)),
    _t("corregir_texto", "Reemplaza palabras o frases en los subtítulos (corrige errores de transcripción, nombres…).",
       {"cambios": {"type": "array", "items": {"type": "object", "properties": {"buscar": TXT, "reemplazar": TXT},
                                              "required": ["buscar", "reemplazar"]}}}, ("cambios",)),
    _t("transcribir", "Genera los subtítulos del clip si no tiene (tarda unos segundos).", {}),
    _t("censura", "Censura de malas palabras. texto: asteriscos|simbolos|pitido|ocultar|nada; audio: pitido|silencio|nada; "
                  "nivel: suave|normal|estricto.",
       {"activo": BOOL, "texto": {"type": "string", "enum": ["asteriscos", "simbolos", "pitido", "ocultar", "nada"]},
        "audio": {"type": "string", "enum": ["pitido", "silencio", "nada"]},
        "nivel": {"type": "string", "enum": ["suave", "normal", "estricto"]}}, ("activo",)),
    _t("clip_unico", "Transformación anti-copia. nivel: apagado|suave|medio|fuerte|extremo. Ajustes a mano opcionales: "
                     "velocidad (0.8–1.25), tono (semitonos −4..4), espejo, zoom (1–1.3), rotacion (grados −3..3), "
                     "saturacion (0.7–1.5). nueva_variacion=true cambia la variación al azar.",
       {"nivel": {"type": "string", "enum": ["apagado", "suave", "medio", "fuerte", "extremo"]}, "velocidad": NUM,
        "tono": NUM, "espejo": BOOL, "zoom": NUM, "rotacion": NUM, "saturacion": NUM, "nueva_variacion": BOOL}),
    _t("extras", "Edición pro: gancho (título grande los primeros 3 s, con texto opcional), barra de progreso "
                 "(color #RRGGBB, posición arriba/abajo) y zoom en los picos de volumen.",
       {"gancho": BOOL, "gancho_texto": TXT, "barra": BOOL, "barra_color": TXT,
        "barra_pos": {"type": "string", "enum": ["arriba", "abajo"]}, "enfasis": BOOL}),
    _t("volumen", "Volumen del audio del clip (voces y todo el sonido): 0 = sin sonido, 0.5 = la mitad, 1 = normal, "
                  "1.5 = más fuerte, 2 = el doble.", {"valor": NUM}, ("valor",)),
    _t("velocidad", "Velocidad de todo el clip: 0.5 = la mitad (cámara lenta), 1 = normal, 1.5 = más rápido, 2 = el doble.",
       {"valor": NUM}, ("valor",)),
    _t("filtro_color", "Filtro de color del video: normal, bn (blanco y negro), bn_contraste (B/N dramático), sepia, "
                       "calido, frio, vivido, cine, retro.",
       {"filtro": {"type": "string", "enum": ["normal", "bn", "bn_contraste", "sepia", "calido", "frio", "vivido", "cine", "retro"]}},
       ("filtro",)),
    _t("titulo", "Cambia el título del clip (también es el nombre del archivo).", {"titulo": TXT}, ("titulo",)),
    _t("renderizar", "Marca el clip para renderizarlo y exportarlo al terminar (úsalo si el usuario pide "
                     "exportar, guardar o descargar).", {}),
]


class Sesion:
    """Estado que las herramientas modifican."""

    def __init__(self, pid: str, cid: str, estado: dict) -> None:
        self.pid, self.cid = pid, cid
        self.p = store.proyecto(pid) or {}
        self.c = store.clip(pid, cid) or {}
        self.e = {"edicion": copy.deepcopy(estado["edicion"]), "palabras": copy.deepcopy(estado.get("palabras") or []),
                  "titulo": estado.get("titulo", "")}
        self.renderizar = False
        self.estilos_cambiaron = False

    # -------- utilidades
    def _W_H(self):
        return media.tam_salida(self.e["edicion"].get("formato", "9:16"), store.ajustes()["render_resolucion"])

    def _partes(self, division: str):
        W, H = self._W_H()
        i = self.p["info"]
        return media.construir_partes(division, i["ancho"], i["alto"], W, H, self.c.get("rostros", []))

    # -------- herramientas
    def ejecutar(self, nombre: str, a: dict) -> str:
        f = getattr(self, f"h_{nombre}", None)
        if not f:
            return f"Herramienta desconocida: {nombre}"
        return f(**a)

    def h_recortar(self, desde: float, hasta: float) -> str:
        pls = self.e["edicion"]["planos"]
        total = duracion(pls)
        desde, hasta = max(0.0, float(desde)), min(total, float(hasta))
        if hasta - desde < 1:
            return "ERROR: el tramo debe durar al menos 1 s"
        self.e["edicion"]["planos"] = _conservar(pls, True, desde, hasta)
        return f"Recortado a {desde:.1f}–{hasta:.1f} s. Ahora dura {duracion(self.e['edicion']['planos']):.1f} s."

    def h_quitar_tramo(self, desde: float, hasta: float) -> str:
        pls = self.e["edicion"]["planos"]
        nuevos = _conservar(pls, False, max(0.0, float(desde)), float(hasta))
        if duracion(nuevos) < 1:
            return "ERROR: no puede quedar un clip de menos de 1 s"
        self.e["edicion"]["planos"] = nuevos
        return f"Tramo {float(desde):.1f}–{float(hasta):.1f} s quitado. Ahora dura {duracion(nuevos):.1f} s."

    def h_extender(self, antes: float = 0, despues: float = 0) -> str:
        pls = self.e["edicion"]["planos"]
        total_fuente = float((self.p.get("info") or {}).get("duracion") or 1e9)
        a0 = float(pls[0]["inicio"])
        b0 = float(pls[-1]["fin"])
        pls[0]["inicio"] = round(max(0.0, a0 - max(0.0, float(antes or 0))), 3)
        pls[-1]["fin"] = round(min(total_fuente, b0 + max(0.0, float(despues or 0))), 3)
        return f"Ahora dura {duracion(pls):.1f} s (+{a0 - pls[0]['inicio']:.1f} s al inicio, +{pls[-1]['fin'] - b0:.1f} s al final)."

    def h_cortar_silencios(self) -> str:
        from . import trabajos
        pls = self.e["edicion"]["planos"]
        antes = duracion(pls)
        nuevos = trabajos.quitar_silencios(self.p.get("fuente", ""), pls, self.e["palabras"])
        self.e["edicion"]["planos"] = nuevos
        ahorro = antes - duracion(nuevos)
        return "No había pausas largas que quitar." if ahorro < 0.3 else f"Quité {ahorro:.1f} s de pausas ({len(nuevos)} tomas)."

    def h_division(self, division: str, desde: float | None = None, hasta: float | None = None) -> str:
        if division not in DIVISIONES:
            return "ERROR: división no válida"
        ed = self.e["edicion"]
        if division in ("camara", "director"):
            from . import camara
            if not camara.disponible():
                return "ERROR: falta la detección de rostros (OpenCV) en este equipo"
            W, H = self._W_H()
            pls = camara.planificar(self.p["fuente"], self.p["info"], ed["planos"], W, H, division)
            if not pls:
                return "No encontré rostros claros en el clip; dejé la división como estaba."
            ed["planos"] = pls
            return f"Cámara inteligente aplicada: {camara.resumen(pls)}."
        if desde is not None or hasta is not None:
            total = duracion(ed["planos"])
            a, b = float(desde or 0), float(hasta if hasta is not None else total)
            dentro = _conservar(ed["planos"], True, a, b)
            # se parte la línea en antes / tramo / después y solo el tramo cambia de división
            antes, despues = _conservar(ed["planos"], True, 0, a), _conservar(ed["planos"], True, b, total)
            partes = self._partes(division)
            for p in dentro:
                p.update(division=division, partes=copy.deepcopy(partes))
                p.pop("camara", None)
            ed["planos"] = antes + dentro + despues
            return f"División «{division}» aplicada de {a:.1f} a {b:.1f} s."
        partes = self._partes(division)
        for p in ed["planos"]:
            p.update(division=division, partes=copy.deepcopy(partes))
            p.pop("camara", None)
        return f"División «{division}» aplicada a todo el clip."

    def h_formato(self, formato: str) -> str:
        if formato not in media.FORMATOS:
            return "ERROR: formato no válido"
        from . import trabajos
        ed = self.e["edicion"]
        ed["planos"] = trabajos.reencuadrar(self.p, self.c, ed["planos"], formato)
        ed["formato"] = formato
        return f"Formato {formato}."

    def h_fondo(self, fondo: str) -> str:
        self.e["edicion"]["fondo"] = fondo
        for p in self.e["edicion"]["planos"]:
            p.pop("fondo", None)
        return f"Fondo {fondo}."

    def h_subtitulos(self, mostrar: bool | None = None, estilo: str | None = None, posicion: str | None = None,
                     x: float | None = None, y: float | None = None) -> str:
        ed, hecho = self.e["edicion"], []
        if mostrar is not None:
            ed["subtitulos"] = bool(mostrar)
            hecho.append("visibles" if mostrar else "ocultos")
        if estilo:
            ids = {e["id"]: e for e in store.estilos()}
            if estilo not in ids:
                por_nombre = {e["nombre"].lower(): e["id"] for e in store.estilos()}
                estilo = por_nombre.get(estilo.lower(), "")
            if not estilo:
                return "ERROR: ese estilo no existe (usa crear_estilo)"
            ed["estilo"] = estilo
            hecho.append(f"estilo {estilo}")
        if posicion:
            ed["sub_pos"] = None if posicion == "estilo" else dict(POSICIONES[posicion])
            hecho.append(f"posición {posicion}")
        if x is not None or y is not None:
            base = ed.get("sub_pos") or {"x": 0.5, "y": store.estilo(ed.get("estilo", "pop-verde")).get("posicion", 0.72)}
            ed["sub_pos"] = {"x": min(max(float(x if x is not None else base["x"]), 0.1), 0.9),
                             "y": min(max(float(y if y is not None else base["y"]), 0.1), 0.97)}
            hecho.append(f"posición x={ed['sub_pos']['x']:.2f} y={ed['sub_pos']['y']:.2f}")
        return "Subtítulos: " + (", ".join(hecho) or "sin cambios") + "."

    def h_crear_estilo(self, nombre: str, base: str | None = None, **cambios) -> str:
        b = store.estilo(base or self.e["edicion"].get("estilo", "pop-verde"))
        nuevo = {**b, "nombre": nombre[:40]}
        nuevo.pop("id", None)
        for k, v in cambios.items():
            if v is None and k != "fondo":
                continue
            if k in ("color", "resalte", "borde", "fondo") and v and not re.fullmatch(r"#[0-9A-Fa-f]{6}", str(v)):
                continue
            if k in ("tam",):
                v = int(min(max(float(v), 30), 140))
            if k in ("grosor",):
                v = int(min(max(float(v), 0), 12))
            if k in ("palabras",):
                v = int(min(max(float(v), 1), 8))
            nuevo[k] = v
        est = store.guardar_estilo(nuevo)
        self.e["edicion"]["estilo"] = est["id"]
        self.estilos_cambiaron = True
        return f"Estilo «{est['nombre']}» creado ({est['id']}) y aplicado."

    def h_corregir_texto(self, cambios: list[dict]) -> str:
        pal = self.e["palabras"]
        if not pal:
            return "ERROR: el clip no tiene subtítulos (usa transcribir)"
        norm = lambda s: re.sub(r"[^\wñáéíóúü]", "", s.lower())  # noqa: E731
        hechos = 0
        for c in cambios:
            buscar = [norm(x) for x in str(c.get("buscar", "")).split() if norm(x)]
            nuevo = str(c.get("reemplazar", "")).split()
            if not buscar:
                continue
            i = 0
            while i <= len(pal) - len(buscar):
                if [norm(w["t"]) for w in pal[i:i + len(buscar)]] == buscar:
                    ini, fin = pal[i]["ini"], pal[i + len(buscar) - 1]["fin"]
                    d = (fin - ini) / max(len(nuevo), 1)
                    reemplazo = [{"t": w, "ini": round(ini + k * d, 3), "fin": round(ini + (k + 1) * d - 0.02, 3)}
                                 for k, w in enumerate(nuevo)]
                    pal[i:i + len(buscar)] = reemplazo
                    i += max(len(reemplazo), 1)
                    hechos += 1
                else:
                    i += 1
        return f"{hechos} corrección(es) en los subtítulos." if hechos else "No encontré ese texto en los subtítulos."

    def h_transcribir(self) -> str:
        from . import trabajos
        pls = self.e["edicion"]["planos"]
        pal, motivo = trabajos.transcribir_rango(self.pid, self.p["fuente"], min(p["inicio"] for p in pls),
                                                 max(p["fin"] for p in pls))
        if not pal:
            return f"No se pudo transcribir: {motivo}"
        self.e["palabras"] = pal
        self.e["edicion"]["subtitulos"] = True
        return f"{len(pal)} palabras transcritas."

    def h_censura(self, activo: bool, texto: str | None = None, audio: str | None = None, nivel: str | None = None) -> str:
        cz = {"activo": False, "texto": "asteriscos", "audio": "pitido", "nivel": "normal",
              **(self.e["edicion"].get("censura") or {})}
        cz["activo"] = bool(activo)
        for k, v in (("texto", texto), ("audio", audio), ("nivel", nivel)):
            if v:
                cz[k] = v
        self.e["edicion"]["censura"] = cz
        if not activo:
            return "Censura apagada."
        from . import censura
        n = censura.contar(self.e["palabras"], store.ajustes(), cz["nivel"])
        return f"Censura encendida (texto {cz['texto']}, audio {cz['audio']}): {n} palabra(s) en el clip."

    def h_clip_unico(self, nivel: str | None = None, nueva_variacion: bool = False, **manual) -> str:
        import uuid
        u = {"nivel": "apagado", "semilla": self.cid, "manual": {}, **(self.e["edicion"].get("unico") or {})}
        if nivel:
            u["nivel"] = nivel
        if nueva_variacion:
            u["semilla"] = uuid.uuid4().hex[:10]
        limites = {"velocidad": (0.8, 1.25), "tono": (-4, 4), "zoom": (1, 1.3), "rotacion": (-3, 3), "saturacion": (0.7, 1.5)}
        for k, v in manual.items():
            if v is None:
                continue
            if k in limites:
                v = min(max(float(v), limites[k][0]), limites[k][1])
            u["manual"] = {**u.get("manual", {}), k: v}
        self.e["edicion"]["unico"] = u
        p = media.params_unico(u)
        if not p.get("activo"):
            return "Clip único apagado."
        return (f"Clip único {u['nivel']}: velocidad ×{p.get('velocidad', 1)}, tono {p.get('tono', 0)} st, "
                f"espejo {'sí' if p.get('espejo') else 'no'}, zoom {p.get('zoom', 1)}.")

    def h_extras(self, **cambios) -> str:
        ex = {**(self.e["edicion"].get("extras") or {})}
        for k, v in cambios.items():
            if v is None:
                continue
            if k == "barra_color" and not re.fullmatch(r"#[0-9A-Fa-f]{6}", str(v)):
                continue
            ex[k] = v
        self.e["edicion"]["extras"] = ex
        return "Extras: " + ", ".join(f"{k}={v}" for k, v in ex.items()) + "."

    def h_volumen(self, valor: float) -> str:
        v = round(min(max(float(valor), 0.0), 2.0), 2)
        self.e["edicion"]["volumen"] = v
        return "Clip sin sonido." if v == 0 else f"Volumen al {round(v * 100)} %."

    def h_velocidad(self, valor: float) -> str:
        v = round(min(max(float(valor), 0.25), 3.0), 3)
        self.e["edicion"]["velocidad"] = v
        return f"Velocidad ×{v}."

    def h_filtro_color(self, filtro: str) -> str:
        if filtro not in media.FILTROS_COLOR:
            return "ERROR: filtro no válido"
        self.e["edicion"]["filtro"] = filtro
        return f"Filtro de color: {filtro}."

    def h_titulo(self, titulo: str) -> str:
        self.e["titulo"] = titulo.strip()[:120]
        return f"Título: {self.e['titulo']}"

    def h_renderizar(self) -> str:
        self.renderizar = True
        return "Se renderizará al terminar."


SISTEMA = """Eres el editor de video integrado en Clipora Studio. El usuario te da instrucciones (a veces habladas,
informales o con errores) para editar UN clip vertical de TikTok/Reels/Shorts, y tú las ejecutas con las
herramientas. Reglas:
- Actúa: usa las herramientas directamente; no pidas confirmación salvo que la instrucción sea ambigua de verdad.
- Los tiempos son segundos del clip (0 = inicio del clip). Usa la transcripción para ubicar frases («quita donde
  dice X», «empieza cuando dice Y»).
- Puedes encadenar varias herramientas en una misma respuesta.
- Para colores de subtítulos o tamaños que no tiene ningún estilo, usa crear_estilo con un nombre corto.
- Si algo no se puede hacer con las herramientas, dilo en una frase y ofrece lo más parecido.
- Responde en español, en 1 o 2 frases cortas, diciendo qué cambiaste. Sin listas ni markdown."""


def conversar(pid: str, cid: str, estado: dict, mensaje: str, historial: list[dict], modelo: str):
    """Generador de eventos: {"tipo": "texto"|"accion"|"fin"|"error", …}."""
    import anthropic
    ses = Sesion(pid, cid, estado)
    client = anthropic.Anthropic()
    mensajes: list[dict] = []
    for h in (historial or [])[-10:]:
        if h.get("rol") in ("user", "assistant") and h.get("texto"):
            if mensajes and mensajes[-1]["role"] == h["rol"]:
                mensajes[-1]["content"] += "\n" + h["texto"]
            else:
                mensajes.append({"role": h["rol"], "content": h["texto"]})
    if mensajes and mensajes[0]["role"] != "user":
        mensajes.pop(0)
    mensajes.append({"role": "user", "content": f"{contexto(ses.e)}\n\nINSTRUCCIÓN: {mensaje}"})
    if mensajes and mensajes[0]["role"] != "user":
        mensajes.insert(0, {"role": "user", "content": "(inicio)"})
    for _ in range(8):
        with client.beta.messages.stream(
            model=modelo,
            max_tokens=8000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": "low"},       # tiempo real: respuestas rápidas
            system=SISTEMA,
            tools=HERRAMIENTAS,
            messages=mensajes,
        ) as stream:
            for ev in stream:
                if getattr(ev, "type", "") == "text" and getattr(ev, "text", ""):
                    yield {"tipo": "texto", "texto": ev.text}
            resp = stream.get_final_message()
        if resp.stop_reason == "refusal":
            yield {"tipo": "texto", "texto": "No puedo ayudar con esa instrucción."}
            break
        mensajes.append({"role": "assistant", "content": resp.content})
        usos = [b for b in resp.content if b.type == "tool_use"]
        if resp.stop_reason == "pause_turn":
            continue
        if not usos:
            break
        resultados = []
        for b in usos:
            try:
                r = ses.ejecutar(b.name, dict(b.input or {}))
            except Exception as e:  # noqa: BLE001
                log.exception("Herramienta %s falló", b.name)
                r = f"ERROR: {str(e)[:200]}"
            resultados.append({"type": "tool_result", "tool_use_id": b.id, "content": r,
                               **({"is_error": True} if r.startswith("ERROR") else {})})
            yield {"tipo": "accion", "herramienta": b.name, "resultado": r, "estado": ses.e,
                   "estilos": store.estilos() if ses.estilos_cambiaron else None}
            ses.estilos_cambiaron = False
        mensajes.append({"role": "user", "content": resultados})
    yield {"tipo": "fin", "estado": ses.e, "renderizar": ses.renderizar}
