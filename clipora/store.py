"""Almacenamiento simple en JSON (proyectos, clips, ediciones, estilos, ajustes, ventas, rostros)."""
from __future__ import annotations

import json
import os
import shutil
import threading
import time
import uuid
from pathlib import Path

DATA = Path(os.environ.get("CLIPORA_DATA_DIR", Path(__file__).resolve().parent.parent / "data" / "clipora"))
DATA.mkdir(parents=True, exist_ok=True)
(DATA / "proyectos").mkdir(exist_ok=True)
(DATA / "rostros").mkdir(exist_ok=True)

_lock = threading.RLock()

# ---- borrado seguro: en Windows un archivo abierto (el video que se está viendo, la grabación del live, un
# render) impide borrar la carpeta. Antes `rmtree(ignore_errors=True)` fallaba en silencio y algún hilo volvía a
# escribir proyecto.json: el proyecto «revivía». Ahora se marca como borrado al instante (deja de existir para la
# app y nadie puede volver a escribirlo) y la carpeta se borra en segundo plano, reintentando hasta que se libere.
P_BORRADOS = DATA / "borrados.json"
PAPELERA = DATA / "papelera"
_borrados: set[str] = set()


def _cargar_borrados() -> None:
    try:
        _borrados.update(json.loads(P_BORRADOS.read_text(encoding="utf-8")))
    except (FileNotFoundError, json.JSONDecodeError, OSError, TypeError):
        pass


def _guardar_borrados() -> None:
    try:
        P_BORRADOS.write_text(json.dumps(sorted(_borrados)), encoding="utf-8")
    except OSError:
        pass


def borrar_ruta(ruta: Path) -> bool:
    """Borra un archivo o carpeta quitando «solo lectura» y reintentando. True si ya no existe."""
    import stat

    def _forzar(func, path, *_):
        try:
            os.chmod(path, stat.S_IWRITE)
            func(path)
        except OSError:
            pass
    ruta = Path(ruta)
    for intento in range(4):
        if not ruta.exists():
            return True
        try:
            if ruta.is_dir():
                shutil.rmtree(ruta, onerror=_forzar)
            else:
                os.chmod(ruta, stat.S_IWRITE)
                ruta.unlink()
        except OSError:
            pass
        if not ruta.exists():
            return True
        time.sleep(0.25 * (intento + 1))
    return not ruta.exists()


def borrar_en_segundo_plano(ruta: Path, al_terminar=None, minutos: float = 30) -> None:
    """Reintenta borrar `ruta` cada pocos segundos hasta que Windows suelte los archivos."""
    def correr():
        fin = time.time() + minutos * 60
        espera = 1.0
        while time.time() < fin:
            if borrar_ruta(ruta):
                if al_terminar:
                    al_terminar()
                return
            time.sleep(espera)
            espera = min(espera * 1.5, 15)
    threading.Thread(target=correr, daemon=True, name="borrar").start()


_cargar_borrados()


def nuevo_id(prefijo: str = "") -> str:
    return prefijo + time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:5]


def _leer(path: Path, defecto):
    for intento in range(10):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return defecto
        except PermissionError:
            time.sleep(0.03 * (intento + 1))
    return defecto


def _escribir(path: Path, data) -> None:
    """Escritura atómica. En Windows `replace` falla si alguien está leyendo el archivo en ese instante
    (WinError 5/32): se reintenta en vez de romper el live."""
    tmp = path.with_name(f"{path.stem}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    for intento in range(25):
        try:
            tmp.replace(path)
            return
        except PermissionError:
            time.sleep(0.04 * (intento + 1))
    tmp.unlink(missing_ok=True)
    raise PermissionError(f"No se pudo guardar {path.name} (archivo en uso)")


# ---------------------------------------------------------------- estilos de subtítulos
ESTILOS_FABRICA = [
    {"id": "pop-verde", "nombre": "Pop verde", "fuente": "Arial Black", "tam": 74, "color": "#FFFFFF",
     "resalte": "#7CFF3A", "borde": "#000000", "grosor": 5, "sombra": 2, "fondo": None, "mayus": True,
     "palabras": 3, "animacion": "rebote", "posicion": 0.70, "fabrica": True},
    {"id": "caja-negra", "nombre": "Caja negra", "fuente": "Arial", "tam": 60, "color": "#FFFFFF",
     "resalte": "#FFD400", "borde": "#000000", "grosor": 0, "sombra": 0, "fondo": "#000000", "mayus": False,
     "palabras": 4, "animacion": "aparecer", "posicion": 0.72, "fabrica": True},
    {"id": "minimal", "nombre": "Minimal", "fuente": "Segoe UI Semibold", "tam": 56, "color": "#FFFFFF",
     "resalte": "#FFFFFF", "borde": "#000000", "grosor": 2, "sombra": 1, "fondo": None, "mayus": False,
     "palabras": 5, "animacion": "aparecer", "posicion": 0.78, "fabrica": True},
    {"id": "maquina", "nombre": "Máquina de escribir", "fuente": "Consolas", "tam": 58, "color": "#FFFFFF",
     "resalte": "#FFFFFF", "borde": "#000000", "grosor": 3, "sombra": 0, "fondo": "#1A1A1A", "mayus": False,
     "palabras": 4, "animacion": "maquina", "posicion": 0.74, "fabrica": True},
    {"id": "amarillo", "nombre": "Amarillo viral", "fuente": "Arial Black", "tam": 78, "color": "#FFE81A",
     "resalte": "#FFFFFF", "borde": "#000000", "grosor": 6, "sombra": 3, "fondo": None, "mayus": True,
     "palabras": 2, "animacion": "rebote", "posicion": 0.66, "fabrica": True},
    {"id": "neon", "nombre": "Neón rosa", "fuente": "Arial Black", "tam": 70, "color": "#FFFFFF",
     "resalte": "#FF3DDB", "borde": "#2A0033", "grosor": 4, "sombra": 4, "fondo": None, "mayus": True,
     "palabras": 3, "animacion": "rebote", "posicion": 0.70, "fabrica": True},
    # ---- temas nuevos
    {"id": "karaoke-oro", "nombre": "Karaoke dorado", "fuente": "Arial Black", "tam": 72, "color": "#FFFFFF",
     "resalte": "#FFC21A", "borde": "#000000", "grosor": 5, "sombra": 2, "fondo": None, "mayus": True,
     "palabras": 4, "animacion": "karaoke", "posicion": 0.70, "fabrica": True},
    {"id": "impacto", "nombre": "Impacto (1 palabra)", "fuente": "Impact", "tam": 104, "color": "#FFFFFF",
     "resalte": "#FFFFFF", "borde": "#000000", "grosor": 7, "sombra": 3, "fondo": None, "mayus": True,
     "palabras": 1, "animacion": "zoom", "posicion": 0.62, "fabrica": True},
    {"id": "fuego", "nombre": "Fuego", "fuente": "Arial Black", "tam": 76, "color": "#FFF3D6",
     "resalte": "#FF5A1F", "borde": "#3A0A00", "grosor": 5, "sombra": 3, "fondo": None, "mayus": True,
     "palabras": 2, "animacion": "sacudir", "posicion": 0.68, "fabrica": True},
    {"id": "hielo", "nombre": "Hielo", "fuente": "Arial Black", "tam": 70, "color": "#FFFFFF",
     "resalte": "#5FF0FF", "borde": "#002A3A", "grosor": 4, "sombra": 2, "fondo": None, "mayus": True,
     "palabras": 3, "animacion": "brillo", "posicion": 0.70, "fabrica": True},
    {"id": "neon-azul", "nombre": "Neón azul", "fuente": "Arial Black", "tam": 70, "color": "#E8F4FF",
     "resalte": "#2E9BFF", "borde": "#000A1F", "grosor": 3, "sombra": 0, "fondo": None, "mayus": True,
     "palabras": 3, "animacion": "brillo", "posicion": 0.70, "fabrica": True},
    {"id": "gamer", "nombre": "Gamer verde", "fuente": "Consolas", "tam": 66, "color": "#C8FFC8",
     "resalte": "#39FF14", "borde": "#001A00", "grosor": 4, "sombra": 0, "fondo": None, "mayus": True,
     "palabras": 3, "animacion": "zoom", "posicion": 0.72, "fabrica": True},
    {"id": "oro-premium", "nombre": "Oro premium", "fuente": "Georgia", "tam": 64, "color": "#F5E6C4",
     "resalte": "#E8B44A", "borde": "#1A1205", "grosor": 3, "sombra": 2, "fondo": None, "mayus": False,
     "palabras": 4, "animacion": "deslizar", "posicion": 0.76, "fabrica": True},
    {"id": "pelicula", "nombre": "Película", "fuente": "Georgia", "tam": 54, "color": "#FFFFFF",
     "resalte": "#FFFFFF", "borde": "#000000", "grosor": 2, "sombra": 1, "fondo": None, "mayus": False,
     "palabras": 7, "animacion": "aparecer", "posicion": 0.86, "fabrica": True},
    {"id": "comic", "nombre": "Cómic", "fuente": "Comic Sans MS", "tam": 70, "color": "#FFFFFF",
     "resalte": "#FFE81A", "borde": "#1A1A1A", "grosor": 6, "sombra": 4, "fondo": None, "mayus": True,
     "palabras": 3, "animacion": "rebote", "posicion": 0.68, "fabrica": True},
    {"id": "caja-roja", "nombre": "Caja roja", "fuente": "Arial Black", "tam": 62, "color": "#FFFFFF",
     "resalte": "#FFE0E6", "borde": "#000000", "grosor": 0, "sombra": 0, "fondo": "#E3163F", "mayus": True,
     "palabras": 3, "animacion": "deslizar", "posicion": 0.72, "fabrica": True},
    {"id": "caja-blanca", "nombre": "Caja blanca", "fuente": "Arial Black", "tam": 60, "color": "#111111",
     "resalte": "#FF3D6E", "borde": "#000000", "grosor": 0, "sombra": 0, "fondo": "#FFFFFF", "mayus": False,
     "palabras": 4, "animacion": "karaoke", "posicion": 0.72, "fabrica": True},
    {"id": "retro", "nombre": "Retro 80s", "fuente": "Impact", "tam": 80, "color": "#FF71CE",
     "resalte": "#01CDFE", "borde": "#2B0B3F", "grosor": 5, "sombra": 4, "fondo": None, "mayus": True,
     "palabras": 2, "animacion": "zoom", "posicion": 0.66, "fabrica": True},
    {"id": "elegante", "nombre": "Elegante", "fuente": "Georgia", "tam": 58, "color": "#FFFFFF",
     "resalte": "#C9B6FF", "borde": "#000000", "grosor": 2, "sombra": 2, "fondo": None, "mayus": False,
     "palabras": 5, "animacion": "karaoke", "posicion": 0.78, "fabrica": True},
    {"id": "terremoto", "nombre": "Terremoto", "fuente": "Impact", "tam": 92, "color": "#FFFFFF",
     "resalte": "#FF2D2D", "borde": "#000000", "grosor": 7, "sombra": 3, "fondo": None, "mayus": True,
     "palabras": 2, "animacion": "sacudir", "posicion": 0.64, "fabrica": True},
    # estilo «podcast en negrita»: blanco grueso, palabra que se dice en verde y la palabra clave siempre amarilla
    {"id": "podcast-bold", "nombre": "Podcast bold (palabras clave)", "fuente": "Arial Black", "tam": 80,
     "color": "#FFFFFF", "resalte": "#2BFF7A", "borde": "#000000", "grosor": 7, "sombra": 3, "fondo": None,
     "mayus": True, "palabras": 3, "animacion": "zoom", "posicion": 0.68, "resaltar_claves": True,
     "clave_color": "#FFE81A", "fabrica": True},
]

AJUSTES_DEFECTO = {
    "carpeta_salida": str(Path.home() / "Downloads"),
    "guardar_grabacion_completa": False,
    "margen_sup": 0.06, "margen_inf": 0.10, "margen_lat": 0.06,
    "agente_instrucciones": "Busca momentos graciosos, polémicos o con frases que se vuelvan virales. "
                            "Cada clip debe tener inicio y final claros.",
    "ia_modelo": "claude-opus-5-5",
    "whisper_modelo": "small",
    "idioma": "es",
    "marca_agua": "", "firma_texto": "",
    "marca_agua_img": "",            # imagen de marca de agua (en data/clipora/marca), siempre con transparencia
    "marca_agua_pos": "inf-der", "marca_agua_tam": 0.2, "marca_agua_opacidad": 0.35,
    "marca_agua_x": 0.8, "marca_agua_y": 0.86,          # centro de la imagen cuando la pones a mano (pos = manual)
    "marca_agua_texto_pos": "sup-der",                   # sup-der | manual
    "marca_agua_texto_x": 0.8, "marca_agua_texto_y": 0.06,
    "camweb_disenos": [],                                # diseños de cámara web guardados por ti
    "render_resolucion": "1080",   # 720 | 1080 | 1440 (2K) | 2160 (4K) | 2880 (5K) | 4320 (8K)
    "render_fps": 30, "render_calidad": 20, "render_preset": "medium",
    "render_codec": "h264",        # h264 (compatible con todo) | h265 (archivos ~40% más livianos)
    "audio_normalizar": True,      # volumen parejo a -14 LUFS (TikTok / Reels / Shorts)
    "metadatos_unicos": True,      # borra los metadatos de la fuente y graba una huella única por clip
    "descarga_calidad": "1080",    # 720 | 1080 | 1440 | 2160 | 4320
    "censura_extra": "",           # palabras propias a censurar (separadas por coma)
    "censura_permitir": "",        # palabras que NO se censuran aunque estén en la lista
    "barra_color": "#FFD52E",
    "modo_ram": "bajo",
    "webhooks": [],                # automatización: [{url, eventos:[...], nombre}] (Zapier, Make, Slack, n8n…)
    "api_token": "",               # clave para usar la API de Clipora desde otro equipo de tu red
    "elevenlabs_guardada": False,
    "espacio": "personal",         # espacio de trabajo actual
    "pexels_key_guardada": False,            # bajo: menos RAM, más CPU (por tomas, 1 render a la vez) | normal: más rápido
    "cookies_navegador": "",
    "proxy": "",
    "auto_actualizar_descargador": True,
    "equipo": [],
}

PERSONALIZAR_DEFECTO = {
    "duracion": "15-60", "formato": "9:16", "modo": "sin-ia", "tipo": "automatico",
    "division": "auto", "estilo": "pop-verde", "subtitulos": True, "detectar_rostros": True,
    "cantidad": 0,   # 0 = todos los buenos
    "censura": "no",            # no | texto | pitido | silencio
    "censura_nivel": "normal",  # suave | normal | estricto
    "unico": "apagado",         # apagado | suave | medio | fuerte | extremo  (anti-copia)
    "quitar_silencios": False,  # cortes automáticos en las pausas (jump cuts)
    "gancho": False,            # título gancho los primeros 2.8 s
    "barra": False,             # barra de progreso de retención
    "enfasis": False,           # golpes de zoom en los momentos fuertes
    "subs_pos": "estilo",       # estilo | arriba | medio | abajo | manual  (en el editor: donde quieras)
    "subs_x": 0.5, "subs_y": 0.75,   # posición elegida a mano (subs_pos = manual)
    "prompt": "",               # «Encuentra los mejores consejos de marketing»
    "velocidad": 1.0,           # 0.5 = más lento … 2 = el doble de rápido
    "filtro": "normal",         # normal | bn | bn_contraste | sepia | calido | frio | vivido | cine | retro
    "idioma": "",               # idioma del video ("" = el de Ajustes, "auto" = detectar)
    "emojis": False,            # emojis automáticos sobre los subtítulos
    "broll": False,             # B-roll automático (Pexels)
    "marca": "",                # kit de marca a aplicar
}


P_SECRETO = DATA / "secreto.json"
P_ESPACIOS = DATA / "espacios.json"
P_USO = DATA / "uso.json"
P_MARCAS = DATA / "marcas.json"
P_PUBLICACIONES = DATA / "publicaciones.json"
(DATA / "marca").mkdir(exist_ok=True)
(DATA / "broll").mkdir(exist_ok=True)
(DATA / "emoji").mkdir(exist_ok=True)
ESPACIO_DEFECTO = {"id": "personal", "nombre": "Personal", "creditos": 0, "color": "#FF8A1F"}


def secreto(clave: str) -> str:
    return (_leer(P_SECRETO, {}) or {}).get(clave, "")


def guardar_secreto(clave: str, valor: str) -> None:
    with _lock:
        d = _leer(P_SECRETO, {}) or {}
        if valor:
            d[clave] = valor
        else:
            d.pop(clave, None)
        _escribir(P_SECRETO, d)
        try:
            os.chmod(P_SECRETO, 0o600)
        except OSError:
            pass


def leer_json(path: Path, defecto):
    return _leer(path, defecto)


def escribir_json(path: Path, data) -> None:
    with _lock:
        _escribir(path, data)


def clave_guardada() -> str:
    return (_leer(P_SECRETO, {}) or {}).get("anthropic_api_key", "")


def guardar_clave(clave: str) -> None:
    with _lock:
        d = _leer(P_SECRETO, {}) or {}
        if clave:
            d["anthropic_api_key"] = clave
        else:
            d.pop("anthropic_api_key", None)
        _escribir(P_SECRETO, d)
        try:
            os.chmod(P_SECRETO, 0o600)
        except OSError:
            pass


class Store:
    def __init__(self) -> None:
        self.p_ajustes = DATA / "ajustes.json"
        self.p_estilos = DATA / "estilos.json"
        self.p_ventas = DATA / "ventas.json"
        self.p_rostros = DATA / "rostros.json"

    # ---- ajustes
    def ajustes(self) -> dict:
        with _lock:
            a = dict(AJUSTES_DEFECTO)
            a.update(_leer(self.p_ajustes, {}))
            return a

    def guardar_ajustes(self, cambios: dict) -> dict:
        with _lock:
            a = self.ajustes()
            for k, v in cambios.items():
                if k in AJUSTES_DEFECTO:
                    a[k] = v
            _escribir(self.p_ajustes, a)
            return a

    # ---- estilos
    def estilos(self) -> list[dict]:
        with _lock:
            propios = _leer(self.p_estilos, [])
            return ESTILOS_FABRICA + propios

    def estilo(self, eid: str) -> dict:
        for e in self.estilos():
            if e["id"] == eid:
                return e
        return ESTILOS_FABRICA[0]

    def guardar_estilo(self, est: dict) -> dict:
        with _lock:
            propios = _leer(self.p_estilos, [])
            if not est.get("id") or any(e["id"] == est["id"] for e in ESTILOS_FABRICA):
                est["id"] = nuevo_id("est-")
            est["fabrica"] = False
            propios = [e for e in propios if e["id"] != est["id"]] + [est]
            _escribir(self.p_estilos, propios)
            return est

    def borrar_estilo(self, eid: str) -> None:
        with _lock:
            _escribir(self.p_estilos, [e for e in _leer(self.p_estilos, []) if e["id"] != eid])

    # ---- proyectos
    def dir_proyecto(self, pid: str) -> Path:
        d = DATA / "proyectos" / pid
        return d

    def esta_borrado(self, pid: str) -> bool:
        return pid in _borrados

    def proyectos(self) -> list[dict]:
        out = []
        for d in (DATA / "proyectos").iterdir():
            if d.name in _borrados or not d.is_dir():
                continue
            p = _leer(d / "proyecto.json", None)
            if p:
                out.append(p)
        out.sort(key=lambda p: p.get("creado", 0), reverse=True)
        return out

    def proyecto(self, pid: str) -> dict | None:
        if pid in _borrados:
            return None
        return _leer(self.dir_proyecto(pid) / "proyecto.json", None)

    def crear_proyecto(self, **campos) -> dict:
        pid = nuevo_id()
        d = self.dir_proyecto(pid)
        (d / "clips").mkdir(parents=True)
        p = {"id": pid, "creado": time.time(), "clips": [], "estado": "pendiente", "progreso": 0,
             "mensaje": "En cola…", **campos}
        _escribir(d / "proyecto.json", p)
        return p

    def guardar_proyecto(self, p: dict) -> dict:
        if p.get("id") in _borrados:          # un hilo que seguía trabajando no lo resucita
            return p
        with _lock:
            _escribir(self.dir_proyecto(p["id"]) / "proyecto.json", p)
        return p

    def actualizar_proyecto(self, pid: str, **campos) -> dict | None:
        with _lock:
            p = self.proyecto(pid)
            if not p:
                return None
            p.update(campos)
            return self.guardar_proyecto(p)

    def borrar_proyecto(self, pid: str) -> None:
        """Desaparece de la app al instante; los archivos se borran aunque estén en uso (en segundo plano)."""
        d = self.dir_proyecto(pid)
        with _lock:
            _borrados.add(pid)
            _guardar_borrados()
        destino = d
        try:                       # moverla a la papelera es instantáneo aunque tenga miles de archivos
            PAPELERA.mkdir(exist_ok=True)
            destino = PAPELERA / f"{pid}-{int(time.time())}"
            d.rename(destino)
        except OSError:
            destino = d

        # sigue marcado como borrado durante esta sesión (ningún hilo atrasado puede recrearlo);
        # al próximo arranque se limpia la marca si la carpeta ya no existe
        borrar_en_segundo_plano(destino)

    def limpiar_papelera(self) -> None:
        """Al arrancar: termina de borrar lo que quedó a medias la vez anterior."""
        for pid in list(_borrados):
            d = self.dir_proyecto(pid)
            if d.exists():
                borrar_en_segundo_plano(d, lambda pid=pid, d=d: (not d.exists()) and _borrados.discard(pid))
            else:
                _borrados.discard(pid)
        _guardar_borrados()
        if PAPELERA.exists():
            for x in PAPELERA.iterdir():
                borrar_en_segundo_plano(x)

    def agregar_clip(self, pid: str, clip: dict) -> dict:
        with _lock:
            p = self.proyecto(pid)
            p["clips"].append(clip)
            self.guardar_proyecto(p)
            return clip

    def clip(self, pid: str, cid: str) -> dict | None:
        p = self.proyecto(pid)
        if not p:
            return None
        return next((c for c in p["clips"] if c["id"] == cid), None)

    def actualizar_clip(self, pid: str, cid: str, **campos) -> dict | None:
        with _lock:
            p = self.proyecto(pid)
            if not p:
                return None
            for c in p["clips"]:
                if c["id"] == cid:
                    c.update(campos)
                    self.guardar_proyecto(p)
                    return c
        return None

    def borrar_clip(self, pid: str, cid: str) -> None:
        with _lock:
            p = self.proyecto(pid)
            if not p:
                return
            p["clips"] = [c for c in p["clips"] if c["id"] != cid]
            self.guardar_proyecto(p)
        for f in self.dir_proyecto(pid).glob(f"clips/{cid}*"):
            if not borrar_ruta(f):          # el navegador lo está reproduciendo: se borra cuando lo suelte
                borrar_en_segundo_plano(f, minutos=10)

    # ---- espacios de trabajo y créditos (minutos de procesamiento por mes)
    def espacios(self) -> list[dict]:
        es = _leer(P_ESPACIOS, []) or []
        if not any(e["id"] == "personal" for e in es):
            es = [dict(ESPACIO_DEFECTO)] + es
        return es

    def espacio_actual(self) -> str:
        ids = {e["id"] for e in self.espacios()}
        e = self.ajustes().get("espacio", "personal")
        return e if e in ids else "personal"

    def guardar_espacio(self, e: dict) -> dict:
        with _lock:
            es = [x for x in self.espacios() if x["id"] != e.get("id")]
            e.setdefault("id", nuevo_id("esp-"))
            e["creditos"] = max(0, int(e.get("creditos") or 0))
            es.append({**ESPACIO_DEFECTO, **e})
            _escribir(P_ESPACIOS, es)
            return e

    def borrar_espacio(self, eid: str) -> None:
        if eid == "personal":
            return
        with _lock:
            _escribir(P_ESPACIOS, [x for x in self.espacios() if x["id"] != eid])

    def registrar_uso(self, espacio: str, minutos: float, pid: str, tipo: str) -> None:
        with _lock:
            uso = _leer(P_USO, []) or []
            uso.append({"fecha": time.time(), "espacio": espacio, "minutos": round(minutos, 2), "pid": pid, "tipo": tipo})
            _escribir(P_USO, uso[-5000:])

    def uso_mes(self, espacio: str) -> float:
        lt = time.localtime()
        ini = time.mktime((lt.tm_year, lt.tm_mon, 1, 0, 0, 0, 0, 0, -1))
        return round(sum(u["minutos"] for u in _leer(P_USO, []) or [] if u.get("espacio") == espacio and u["fecha"] >= ini), 1)

    def creditos(self, espacio: str | None = None) -> dict:
        espacio = espacio or self.espacio_actual()
        e = next((x for x in self.espacios() if x["id"] == espacio), ESPACIO_DEFECTO)
        usado = self.uso_mes(espacio)
        lim = int(e.get("creditos") or 0)
        return {"espacio": espacio, "nombre": e["nombre"], "limite": lim, "usado": usado,
                "restante": None if not lim else max(0.0, round(lim - usado, 1))}

    # ---- ventas
    def ventas(self) -> list[dict]:
        return _leer(self.p_ventas, [])

    def guardar_venta(self, v: dict) -> dict:
        with _lock:
            ventas = self.ventas()
            v.setdefault("id", nuevo_id("v-"))
            v.setdefault("fecha", time.time())
            ventas = [x for x in ventas if x["id"] != v["id"]] + [v]
            _escribir(self.p_ventas, ventas)
            return v

    def borrar_venta(self, vid: str) -> None:
        with _lock:
            _escribir(self.p_ventas, [x for x in self.ventas() if x["id"] != vid])

    # ---- rostros
    def rostros(self) -> list[dict]:
        return _leer(self.p_rostros, [])

    def guardar_rostros(self, lista: list[dict]) -> None:
        with _lock:
            _escribir(self.p_rostros, lista)


store = Store()
