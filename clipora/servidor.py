"""API + interfaz web de CLIPORA (FastAPI)."""
from __future__ import annotations

import logging
import os
import platform
import shutil
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, censura, media, momentos, subtitulos, trabajos
from .store import DATA, PERSONALIZAR_DEFECTO, guardar_clave, store

log = logging.getLogger("clipora.servidor")
WEB = Path(__file__).parent / "web"

app = FastAPI(title="CLIPORA", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=WEB), name="static")

from . import studio as _studio  # noqa: E402  editor tipo CapCut (Video / Design / AI Studio, Insight y plantillas)

from . import studio_pro as _studio_pro  # noqa: E402,F401  funciones pro (se registran en el mismo router)

app.include_router(_studio.router)


# ------------------------------------------------------------------ modo web (Railway u otro servidor)
# Solo se activa si existe la variable CLIPORA_PASSWORD: entonces toda la app pide contraseña.
CLAVE_WEB = os.environ.get("CLIPORA_PASSWORD", "")


def _firma_web() -> str:
    import hashlib
    import hmac
    return hmac.new(CLAVE_WEB.encode(), b"clipora-sesion-v1", hashlib.sha256).hexdigest()


def _sesion_web_ok(request: Request) -> bool:
    import hmac
    return bool(CLAVE_WEB) and hmac.compare_digest(request.cookies.get("clipora_sesion", ""), _firma_web())


_LOGIN_HTML = """<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Clipora Studio</title><style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0809;
font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#f4eef0;padding:16px}
form{width:100%;max-width:360px;background:#171113;border:1px solid #2c2226;border-radius:18px;padding:28px}
h1{margin:0 0 4px;font-size:1.5rem}p{margin:0 0 20px;color:#a99ba0;font-size:.9rem}
input{width:100%;padding:12px 14px;border-radius:12px;border:1px solid #3a2d32;background:#0f0b0c;color:#fff;font-size:1rem}
button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:12px;background:linear-gradient(90deg,#ff9f1a,#ffc531);
color:#1a1206;font-weight:700;font-size:1rem;cursor:pointer}.err{color:#ff8fa3;font-size:.85rem;margin-top:10px}
</style></head><body><form method="post" action="/login"><h1>Clipora Studio</h1><p>Escribe la contraseña para entrar.</p>
<input type="password" name="clave" autofocus autocomplete="current-password" placeholder="Contraseña">
<button>Entrar</button>__ERR__</form></body></html>"""


@app.get("/login")
def login_pagina():
    return HTMLResponse(_LOGIN_HTML.replace("__ERR__", ""))


@app.post("/login")
async def login(request: Request):
    import asyncio
    import hmac
    clave = str((await request.form()).get("clave") or "")
    if not CLAVE_WEB or not hmac.compare_digest(clave.encode(), CLAVE_WEB.encode()):
        await asyncio.sleep(1.5)                       # frena a quien intente adivinar
        return HTMLResponse(_LOGIN_HTML.replace("__ERR__", '<div class="err">Contraseña incorrecta</div>'), status_code=401)
    r = RedirectResponse("/", status_code=303)
    r.set_cookie("clipora_sesion", _firma_web(), max_age=30 * 86400, httponly=True, samesite="lax",
                 secure=request.headers.get("x-forwarded-proto", request.url.scheme) == "https")
    return r


@app.get("/logout")
def logout():
    r = RedirectResponse("/login", status_code=303)
    r.delete_cookie("clipora_sesion")
    return r


@app.middleware("http")
async def _acceso_web(request: Request, call_next):
    """En modo web todo pide la contraseña (o la clave de API para usarla desde Zapier/Make)."""
    if not CLAVE_WEB:
        return await call_next(request)
    ruta = request.url.path
    if ruta in ("/salud", "/login", "/logout") or _sesion_web_ok(request):
        return await call_next(request)
    token = store.ajustes().get("api_token") or ""
    if ruta.startswith("/api/"):
        if token and request.headers.get("authorization", "") == f"Bearer {token}":
            return await call_next(request)
        return JSONResponse({"detail": "Inicia sesión en Clipora"}, status_code=401)
    return RedirectResponse("/login", status_code=303)


@app.middleware("http")
async def _api_externa(request: Request, call_next):
    if CLAVE_WEB:                     # en modo web el acceso ya lo controla _acceso_web
        return await call_next(request)
    """Desde este equipo todo funciona como siempre. Desde otro equipo de la red, si creaste una clave de API en
    Ajustes › Automatización, hay que enviarla: «Authorization: Bearer <clave>»."""
    cliente = request.client.host if request.client else "127.0.0.1"
    if cliente not in ("127.0.0.1", "::1", "localhost", "testclient") and request.url.path.startswith("/api/"):
        token = store.ajustes().get("api_token") or ""
        if token and request.headers.get("authorization", "") != f"Bearer {token}":
            return JSONResponse({"detail": "Falta la clave de la API (Authorization: Bearer …)"}, status_code=401)
    return await call_next(request)


@app.middleware("http")
async def _sin_cache(request: Request, call_next):
    """La interfaz nunca se queda pegada en una versión vieja: el navegador revalida siempre los archivos."""
    r = await call_next(request)
    if request.url.path.startswith("/static/"):
        r.headers["Cache-Control"] = "no-cache, must-revalidate"
    return r


def _huella_web() -> str:
    """Cambia cada vez que cambian app.js / app.css: las URLs nuevas obligan a descargar la versión nueva."""
    try:
        return f"{__version__}-" + "-".join(str(int((WEB / f).stat().st_mtime)) for f in ("app.js", "app.css", "pro.js", "studio.js", "studio2.js", "studio3.js", "studio.css", "camweb.js", "camvivo.js"))
    except OSError:
        return __version__


def _opciones(d: dict | None) -> dict:
    o = dict(PERSONALIZAR_DEFECTO)
    o.update({k: v for k, v in (d or {}).items() if k in PERSONALIZAR_DEFECTO})
    return o


def _resumen(p: dict) -> dict:
    clips = p.get("clips", [])
    g = trabajos.live(p["id"])
    return {**{k: v for k, v in p.items() if k not in ("clips",)},
            "n_clips": len(clips), "n_listos": sum(c.get("estado") == "listo" for c in clips),
            "segundos_clips": round(sum(c.get("duracion", 0) for c in clips if c.get("estado") == "listo")),
            "grabando": bool(g), "duracion_live": g.duracion() if g else None}


def _p(pid: str) -> dict:
    p = store.proyecto(pid)
    if not p:
        raise HTTPException(404, "Proyecto no encontrado")
    return p


# ------------------------------------------------------------------ páginas
@app.get("/", response_class=HTMLResponse)
def inicio():
    v = _huella_web()
    html = (WEB / "index.html").read_text(encoding="utf-8")
    for f in ("app.js", "app.css", "pro.js", "studio.js", "studio2.js", "studio3.js", "studio.css", "camweb.js", "camvivo.js"):
        html = html.replace(f"/static/{f}\"", f"/static/{f}?v={v}\"")
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


@app.get("/salud")
def salud():
    return {"ok": True, "app": "clipora", "version": __version__, "carpeta": str(Path(__file__).resolve().parent.parent)}


@app.post("/api/sistema/apagar")
def apagar(request: Request):
    if CLAVE_WEB:
        raise HTTPException(403, "En la versión web no se puede apagar el servidor desde la app")
    """Lo usa una versión nueva al arrancar para cerrar la vieja que sigue abierta (solo desde este equipo)."""
    if request.client and request.client.host not in ("127.0.0.1", "::1", "localhost"):
        raise HTTPException(403)
    import threading

    def salir():
        time.sleep(0.4)
        trabajos.detener_todo()
        time.sleep(0.6)
        os._exit(0)
    threading.Thread(target=salir, daemon=True).start()
    return {"ok": True}


@app.get("/api/sistema")
def sistema():
    return {
        "version": __version__, "so": platform.system(),
        "ffmpeg": bool(shutil.which("ffmpeg")), "ytdlp": bool(media.ytdlp_cmd()), "deno": bool(media.deno_path()),
        "whisper": subtitulos.whisper_disponible(), "rostros": media._detector() is not False,
        "ia": trabajos.ia_disponible(), "datos": str(DATA), "h265": media.tiene_encoder("libx265"),
        "resoluciones": media.NOMBRE_RES, "formatos": list(media.FORMATOS),
        "animaciones": subtitulos.ANIMACIONES, "niveles_unico": media.NIVELES_UNICO,
    }


# ------------------------------------------------------------------ IA: activar desde la app
@app.get("/api/sistema/memoria")
def memoria():
    """RAM que usa Clipora ahora mismo (la app + FFmpeg) y la RAM libre del equipo."""
    try:
        import psutil
    except ImportError:
        return {"disponible": False}
    yo = psutil.Process()
    app_mb = yo.memory_info().rss
    ff = 0
    for h in yo.children(recursive=True):
        try:
            ff += h.memory_info().rss
        except psutil.Error:
            pass
    vm = psutil.virtual_memory()
    return {"disponible": True, "app": app_mb, "ffmpeg": ff, "total": vm.total, "libre": vm.available,
            "cpu": psutil.cpu_percent(interval=None), "nucleos": psutil.cpu_count(), "modo": store.ajustes().get("modo_ram", "bajo")}


@app.get("/api/ia/estado")
def ia_estado():
    return trabajos.ia_estado()


def _probar_clave(clave: str | None = None) -> tuple[bool, str]:
    if not trabajos.anthropic_instalado():
        return False, "Falta el conector de Claude: toca «Instalar todo»."
    import anthropic
    try:
        cliente = anthropic.Anthropic(api_key=clave) if clave else anthropic.Anthropic()
        next(iter(cliente.models.list(limit=1)), None)
        return True, "Clave válida: Claude responde."
    except anthropic.AuthenticationError:
        return False, "Anthropic rechazó la clave. Revisa que la copiaste completa."
    except anthropic.PermissionDeniedError:
        return False, "La clave no tiene permiso para usar la API."
    except anthropic.APIConnectionError:
        return False, "No hay conexión con Anthropic. Revisa tu internet."
    except anthropic.APIStatusError as e:
        return False, f"Anthropic respondió con error {e.status_code}."
    except Exception as e:  # noqa: BLE001  — p. ej. sin credenciales configuradas
        return False, f"No se pudo probar la clave: {str(e)[:160]}"


@app.put("/api/ia/clave")
async def ia_guardar_clave(request: Request):
    d = await request.json()
    clave = (d.get("clave") or "").strip().strip('"').strip("'")
    if not clave.startswith("sk-ant-") or len(clave) < 30:
        raise HTTPException(400, "Eso no parece una clave de Anthropic (empieza con «sk-ant-»). "
                                 "Créala en console.anthropic.com › API Keys.")
    ok, msg = (True, "Clave guardada. Instala el conector para probarla.") if not trabajos.anthropic_instalado() \
        else _probar_clave(clave)
    if not ok:
        raise HTTPException(400, msg)
    guardar_clave(clave)
    os.environ["ANTHROPIC_API_KEY"] = clave
    return {**trabajos.ia_estado(), "mensaje": msg}


@app.delete("/api/ia/clave")
def ia_borrar_clave():
    if trabajos.origen_clave() == "app":
        os.environ.pop("ANTHROPIC_API_KEY", None)
    guardar_clave("")
    return trabajos.ia_estado()


@app.post("/api/ia/probar")
def ia_probar():
    ok, msg = _probar_clave()
    return {"ok": ok, "mensaje": msg}


@app.post("/api/ia/instalar")
def ia_instalar():
    subtitulos.instalar_whisper(con_ia=True)
    return trabajos.ia_estado()


# ------------------------------------------------------------------ proyectos
def _mis_proyectos() -> list[dict]:
    """Proyectos del espacio de trabajo actual (los antiguos, sin espacio, son de «Personal»)."""
    e = store.espacio_actual()
    return [p for p in store.proyectos() if p.get("espacio", "personal") == e]


def _con_creditos() -> str:
    c = store.creditos()
    if c["limite"] and (c["restante"] or 0) <= 0:
        raise HTTPException(402, f"Se acabaron los minutos de procesamiento de «{c['nombre']}» este mes "
                                 f"({c['usado']:.0f} de {c['limite']} min). Súbelos en Ajustes › Espacios.")
    return c["espacio"]


@app.get("/api/proyectos")
def proyectos():
    ps = _mis_proyectos()
    clips = [c for p in ps for c in p.get("clips", []) if c.get("estado") == "listo"]
    return {
        "proyectos": [_resumen(p) for p in ps],
        "stats": {"clips": len(clips), "segundos": round(sum(c.get("duracion", 0) for c in clips)),
                  "lives": sum(p.get("tipo") == "live" for p in ps), "videos": sum(p.get("tipo") == "video" for p in ps)},
    }


@app.get("/api/proyectos/{pid}")
def proyecto(pid: str):
    p = _p(pid)
    return {**_resumen(p), "clips": p.get("clips", [])}


@app.post("/api/proyectos/video")
async def crear_video(request: Request):
    d = await request.json()
    url = (d.get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "Pega un link válido (https://…)")
    p = store.crear_proyecto(tipo="video", url=url, nombre=d.get("nombre") or "Video", nombre_auto=not d.get("nombre"),
                             opciones=_opciones(d.get("opciones")), espacio=_con_creditos())
    trabajos.procesar_video(p["id"])
    return p


@app.post("/api/proyectos/archivo")
async def crear_desde_archivo(archivo: UploadFile = File(...), opciones: str = Form("{}")):
    import json
    p = store.crear_proyecto(tipo="video", nombre=Path(archivo.filename or "video").stem, nombre_auto=False,
                             opciones=_opciones(json.loads(opciones or "{}")), espacio=_con_creditos())
    ext = Path(archivo.filename or "v.mp4").suffix.lower() or ".mp4"
    destino = store.dir_proyecto(p["id"]) / f"fuente{ext}"
    with destino.open("wb") as f:
        while chunk := await archivo.read(8 << 20):
            f.write(chunk)
    store.actualizar_proyecto(p["id"], fuente=str(destino))
    trabajos.procesar_video(p["id"])
    return store.proyecto(p["id"])


# ------------------------------------------------------------------ cámara web (grabaciones del navegador)
def _proyecto_desde_grabacion(g: dict, opciones: dict | None, espacio: str) -> dict:
    from . import camweb
    src = camweb.ruta(g["archivo"])
    if not src:
        raise HTTPException(404, "La grabación todavía no está lista")
    p = store.crear_proyecto(tipo="video", nombre=g["nombre"], nombre_auto=False, opciones=_opciones(opciones),
                             espacio=espacio)
    destino = store.dir_proyecto(p["id"]) / "fuente.mp4"
    try:
        os.link(src, destino)                 # sin copiar: mismo archivo, cero espacio extra
    except OSError:
        shutil.copyfile(src, destino)
    store.actualizar_proyecto(p["id"], fuente=str(destino))
    camweb.actualizar(g["id"], proyecto=p["id"])
    trabajos.procesar_video(p["id"])
    return store.proyecto(p["id"])


# ------------------------------------------------------------------ tu cámara mientras ves el live (y en los clips)
@app.get("/api/proyectos/{pid}/camvivo")
def camvivo_estado(pid: str):
    from . import camvivo
    _p(pid)
    ses = camvivo.sesiones(pid)
    return {"config": camvivo.config(pid), "cobertura": camvivo.cobertura(pid),
            "sesiones": [{"id": s["id"], "pedazos": len(s["segmentos"]), "listos": sum(1 for g in s["segmentos"] if g.get("listo")),
                          "segundos": round(sum(g.get("dur", 0) for g in s["segmentos"]), 1)} for s in ses]}


@app.put("/api/proyectos/{pid}/camvivo")
async def camvivo_config(pid: str, request: Request):
    from . import camvivo
    _p(pid)
    return camvivo.guardar_config(pid, await request.json())


@app.post("/api/proyectos/{pid}/camvivo/sesion")
def camvivo_sesion(pid: str):
    from . import camvivo
    _p(pid)
    return {"id": camvivo.iniciar(pid)}


@app.post("/api/proyectos/{pid}/camvivo/{sid}/pedazo")
async def camvivo_pedazo(pid: str, sid: str, request: Request, n: int = 0, ini: float = 0.0):
    import tempfile
    from . import camvivo
    _p(pid)
    fd, ruta = tempfile.mkstemp(prefix="clipora-cam-", suffix=".webm")
    with os.fdopen(fd, "wb") as f:
        async for trozo in request.stream():
            f.write(trozo)
    camvivo.agregar_segmento(pid, sid, n, ini, Path(ruta))
    return {"ok": True}


@app.post("/api/proyectos/{pid}/camvivo/{sid}/sync")
async def camvivo_sync(pid: str, sid: str, request: Request):
    from . import camvivo
    _p(pid)
    d = await request.json()
    return {"ok": True, "n": camvivo.agregar_muestras(pid, sid, d.get("muestras") or [])}


@app.post("/api/proyectos/{pid}/camvivo/aplicar")
def camvivo_aplicar(pid: str):
    """Vuelve a renderizar los clips que tienen tu cámara en su momento (por ejemplo, tras moverla de lugar)."""
    from . import camvivo
    p = _p(pid)
    cob = camvivo.cobertura(pid)
    n = 0
    for c in p.get("clips", []):
        if any(a < float(c["fin"]) and float(c["inicio"]) < b for a, b in cob) and c.get("estado") in ("listo", "error"):
            trabajos.encolar_render(pid, c["id"])
            n += 1
    return {"ok": True, "n": n}


@app.get("/api/camweb")
def camweb_lista():
    from . import camweb
    return {"grabaciones": camweb.lista(), "disenos": store.ajustes().get("camweb_disenos") or []}


@app.post("/api/camweb")
async def camweb_subir(archivo: UploadFile = File(...), nombre: str = Form(""), accion: str = Form("guardar"),
                       diseno: str = Form(""), opciones: str = Form("{}"), fps: int = Form(30)):
    import json
    from . import camweb
    espacio = _con_creditos() if accion == "clips" else ""
    ext = Path(archivo.filename or "g.webm").suffix.lower() or ".webm"
    g, original = camweb.nueva(nombre, ext, diseno)
    with original.open("wb") as f:
        while chunk := await archivo.read(8 << 20):
            f.write(chunk)
    ops = json.loads(opciones or "{}")
    despues = (lambda gg: _proyecto_desde_grabacion(gg, ops, espacio)) if accion == "clips" else None
    camweb.convertir(g["id"], original, despues, fps)
    return camweb.obtener(g["id"])


@app.post("/api/camweb/{gid}/clips")
async def camweb_clips(gid: str, request: Request):
    from . import camweb
    g = camweb.obtener(gid)
    if not g or g.get("estado") != "listo":
        raise HTTPException(404, "La grabación no existe o no está lista")
    d = await request.json() if (await request.body()) else {}
    return _proyecto_desde_grabacion(g, d.get("opciones"), _con_creditos())


@app.get("/api/camweb/archivo/{nombre}")
def camweb_archivo(nombre: str, descargar: bool = False):
    from . import camweb
    f = camweb.ruta(nombre)
    if not f:
        raise HTTPException(404)
    g = next((x for x in camweb.lista() if x.get("archivo") == f.name), None)
    if descargar and g:
        return FileResponse(f, filename=f"{g['nombre']}.mp4")
    return FileResponse(f)


@app.delete("/api/camweb/{gid}")
def camweb_borrar(gid: str):
    from . import camweb
    camweb.borrar(gid)
    return {"ok": True}


@app.put("/api/camweb/disenos")
async def camweb_disenos(request: Request):
    d = await request.json()
    ds = [x for x in (d.get("disenos") or []) if isinstance(x, dict)][:40]
    store.guardar_ajustes({"camweb_disenos": ds})
    return {"ok": True, "disenos": ds}


@app.post("/api/proyectos/live")
async def crear_live(request: Request):
    d = await request.json()
    url = (d.get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "Pega el link del live (Twitch, Kick, YouTube, TikTok…)")
    p = store.crear_proyecto(tipo="live", url=url, nombre=d.get("nombre") or "Live", nombre_auto=not d.get("nombre"),
                             opciones=_opciones(d.get("opciones")), espacio=_con_creditos())
    trabajos.iniciar_live(p["id"])
    return p


@app.post("/api/proyectos/{pid}/live/clip")
async def clip_live(pid: str, request: Request):
    d = await request.json()
    try:
        return trabajos.clipear_live(pid, float(d.get("segundos", 30)))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.get("/api/proyectos/{pid}/live/foto.jpg")
def foto_live(pid: str):
    """Fotograma más reciente del live (respaldo si el navegador no reproduce HLS)."""
    d = store.dir_proyecto(pid) / "live"
    segs = sorted(d.glob("s*.ts"))
    if len(segs) < 1:
        raise HTTPException(404, "Aún no hay video")
    seg = segs[-2] if len(segs) > 1 else segs[-1]       # el último puede estar a medio escribir
    destino = d / "foto.jpg"
    try:
        # cada segmento empieza con un fotograma clave: el primero siempre se puede decodificar
        media.run([media.FFMPEG, "-y", "-v", "error", "-i", str(seg), "-frames:v", "1",
                   "-vf", "scale=-2:720", "-q:v", "4", str(destino)], timeout=15)
    except Exception:  # noqa: BLE001
        pass
    if not destino.exists():
        raise HTTPException(404, "Aún no hay imagen")
    return FileResponse(destino, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.post("/api/proyectos/{pid}/live/reintentar")
def reintentar_live(pid: str):
    _p(pid)
    trabajos.reintentar_live(pid)
    return {"ok": True}


@app.post("/api/sistema/actualizar-descargador")
def actualizar_descargador():
    return media.actualizar_descargador()


@app.get("/api/sistema/actualizar-descargador")
def estado_descargador():
    return {**media.actualizacion, "version": media.version_ytdlp()}


@app.post("/api/proyectos/{pid}/live/detener")
def detener_live(pid: str):
    trabajos.detener_live(pid)
    return {"ok": True}


@app.patch("/api/proyectos/{pid}")
async def renombrar(pid: str, request: Request):
    d = await request.json()
    _p(pid)
    campos = {}
    if "nombre" in d:
        campos["nombre"] = str(d["nombre"])[:120]
    if "opciones" in d:
        campos["opciones"] = _opciones(d["opciones"])
    return store.actualizar_proyecto(pid, **campos)


@app.delete("/api/proyectos/{pid}")
def borrar_proyecto(pid: str):
    if not store.dir_proyecto(pid).exists() and not store.esta_borrado(pid):
        raise HTTPException(404, "Proyecto no encontrado")
    trabajos.cancelar_proyecto(pid)
    time.sleep(0.3)
    store.borrar_proyecto(pid)
    return {"ok": True}


@app.get("/api/proyectos/{pid}/archivo/{ruta:path}")
def archivo(pid: str, ruta: str):
    base = store.dir_proyecto(pid).resolve()
    f = (base / ruta).resolve()
    if base not in f.parents or not f.is_file():
        raise HTTPException(404)
    tipo = {".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t"}.get(f.suffix)
    return FileResponse(f, media_type=tipo, headers={"Cache-Control": "no-cache"} if tipo else None)


@app.get("/api/proyectos/{pid}/vista")
def vista(pid: str):
    p = _p(pid)
    v = p.get("vista")
    if not v or not Path(v).exists():
        raise HTTPException(404, "Todavía no hay video")
    rel = Path(v).resolve().relative_to(store.dir_proyecto(pid).resolve())
    return {"url": f"/api/proyectos/{pid}/archivo/{rel.as_posix()}", "hls": v.endswith(".m3u8"), "info": p.get("info")}


# ------------------------------------------------------------------ clips
def _c(pid: str, cid: str) -> dict:
    c = store.clip(pid, cid)
    if not c:
        raise HTTPException(404, "Clip no encontrado")
    return c


@app.get("/api/clips")
def todos_los_clips():
    out = []
    for p in _mis_proyectos():
        for c in p.get("clips", []):
            out.append({**{k: v for k, v in c.items() if k not in ("palabras", "rostros")},
                        "n_palabras": len(c.get("palabras") or []),
                        "proyecto": p["id"], "proyecto_nombre": p.get("nombre"), "plataforma": p.get("plataforma", ""),
                        "tipo": p.get("tipo")})
    out.sort(key=lambda c: c.get("creado", 0), reverse=True)
    return out


@app.get("/api/proyectos/{pid}/clips/{cid}")
def clip(pid: str, cid: str):
    return _c(pid, cid)


@app.post("/api/proyectos/{pid}/clips")
async def crear_clip_manual(pid: str, request: Request):
    """Crea un clip a mano desde el editor (inicio/fin en la fuente)."""
    d = await request.json()
    p = _p(pid)
    ini, fin = float(d["inicio"]), float(d["fin"])
    if fin - ini < 1:
        raise HTTPException(400, "El clip debe durar al menos 1 segundo")
    pal = trabajos.palabras_proyecto(pid)
    c = trabajos.nuevo_clip(pid, {"inicio": ini, "fin": fin, "titulo": d.get("titulo", ""), "puntaje": 50,
                                  "motivo": "Creado a mano"}, p["opciones"], p["fuente"], p["info"], pal or None)
    return c


@app.put("/api/proyectos/{pid}/clips/{cid}")
async def guardar_edicion(pid: str, cid: str, request: Request):
    d = await request.json()
    _c(pid, cid)
    campos = {"editado": time.time()}
    for k in ("titulo", "edicion", "palabras"):
        if k in d:
            campos[k] = d[k]
    if "edicion" in d:
        pls = d["edicion"]["planos"]
        campos["inicio"], campos["fin"] = min(x["inicio"] for x in pls), max(x["fin"] for x in pls)
    c = store.actualizar_clip(pid, cid, **campos)
    if d.get("renderizar"):
        trabajos.encolar_render(pid, cid)
    return c


@app.post("/api/proyectos/{pid}/clips/{cid}/render")
def rerender(pid: str, cid: str):
    _c(pid, cid)
    trabajos.encolar_render(pid, cid)
    return {"ok": True}


@app.post("/api/proyectos/{pid}/clips/{cid}/transcribir")
def transcribir_clip(pid: str, cid: str, renderizar: bool = False):
    _p(pid), _c(pid, cid)
    if not subtitulos.whisper_disponible():
        raise HTTPException(400, "Falta el motor de subtítulos. Instálalo desde Soporte › Instalar subtítulos.")
    c = trabajos.subtitular_clip(pid, cid, renderizar=renderizar)
    if not c.get("palabras"):
        raise HTTPException(400, f"No se generaron subtítulos: {c.get('subs')}")
    return c


@app.post("/api/proyectos/{pid}/subtitulos")
def subtitulos_proyecto(pid: str, todos: bool = False):
    _p(pid)
    if not subtitulos.whisper_disponible():
        raise HTTPException(400, "Falta el motor de subtítulos. Instálalo desde Soporte › Instalar subtítulos.")
    return {"clips": trabajos.subtitular_proyecto(pid, solo_faltantes=not todos)}


@app.post("/api/sistema/instalar-subtitulos")
def instalar_subtitulos():
    subtitulos.instalar_whisper()
    return subtitulos.instalacion


@app.get("/api/sistema/instalar-subtitulos")
def estado_instalacion():
    return {**subtitulos.instalacion, "instalado": subtitulos.whisper_disponible()}


@app.post("/api/proyectos/{pid}/reprocesar")
async def reprocesar(pid: str, request: Request):
    _p(pid)
    try:
        d = await request.json()
    except Exception:  # noqa: BLE001
        d = {}
    if trabajos.live(pid):
        raise HTTPException(400, "Termina el live antes de volver a generar los clips")
    try:
        return trabajos.reprocesar(pid, d.get("modo"), bool(d.get("conservar_editados", True)))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/proyectos/{pid}/clips/{cid}/variantes")
async def variantes(pid: str, cid: str, request: Request):
    _c(pid, cid)
    d = await request.json()
    return trabajos.crear_variantes(pid, cid, int(d.get("n", 3)), d.get("nivel", ""))


@app.post("/api/proyectos/{pid}/clips/{cid}/descripcion")
def descripcion(pid: str, cid: str):
    _c(pid, cid)
    return trabajos.descripcion_clip(pid, cid)


@app.post("/api/proyectos/{pid}/clips/{cid}/quitar-silencios")
async def quitar_silencios(pid: str, cid: str):
    """Devuelve los planos sin pausas (el editor los aplica y se pueden deshacer)."""
    p, c = _p(pid), _c(pid, cid)
    if not p.get("fuente"):
        raise HTTPException(400, "El video original ya no está disponible")
    pls = c["edicion"]["planos"]
    nuevos = trabajos.quitar_silencios(p["fuente"], pls, c.get("palabras"))
    antes = sum(x["fin"] - x["inicio"] for x in pls)
    despues = sum(x["fin"] - x["inicio"] for x in nuevos)
    return {"planos": nuevos, "ahorro": round(antes - despues, 2), "cortes": max(0, len(nuevos) - len(pls))}


@app.post("/api/proyectos/{pid}/clips/{cid}/camara")
async def camara_inteligente(pid: str, cid: str, request: Request):
    """Recalcula los encuadres del clip: «camara» sigue a quien habla, «director» además divide la pantalla
    cuando conversan dos o más. Devuelve los planos nuevos (el editor los aplica y se pueden deshacer)."""
    from . import camara
    p, c = _p(pid), _c(pid, cid)
    d = await request.json()
    if not camara.disponible():
        raise HTTPException(400, "Falta la detección de rostros: pip install \"opencv-python-headless<5\"")
    if not p.get("fuente"):
        raise HTTPException(400, "El video original ya no está disponible")
    W, H = media.tam_salida(c["edicion"].get("formato", "9:16"), store.ajustes()["render_resolucion"])
    pls = camara.planificar(p["fuente"], p["info"], c["edicion"]["planos"], W, H,
                            "camara" if d.get("modo") == "camara" else "director")
    if not pls:
        raise HTTPException(400, "No se encontraron rostros claros en este clip")
    return {"planos": pls, "resumen": camara.resumen(pls)}


@app.post("/api/proyectos/{pid}/clips/{cid}/asistente")
async def asistente_ia(pid: str, cid: str, request: Request):
    """Editar con Claude en tiempo real: devuelve un flujo de eventos (texto que va escribiendo y cada cambio
    aplicado con el estado nuevo del clip, para que el editor lo muestre al instante)."""
    import json as _json

    from fastapi.responses import StreamingResponse

    from . import asistente
    p, _ = _p(pid), _c(pid, cid)
    d = await request.json()
    msg = (d.get("mensaje") or "").strip()
    if not msg:
        raise HTTPException(400, "Escribe una instrucción")
    if not trabajos.ia_disponible():
        raise HTTPException(400, "Para editar con Claude activa la IA en Ajustes › IA (instalar + tu clave).")
    if not p.get("fuente"):
        raise HTTPException(400, "El video original ya no está disponible")
    estado = d.get("estado") or {}
    if not estado.get("edicion", {}).get("planos"):
        raise HTTPException(400, "Estado del editor inválido")
    modelo = store.ajustes().get("ia_modelo", "claude-opus-5-5")

    def eventos():
        try:
            for ev in asistente.conversar(pid, cid, estado, msg, d.get("historial") or [], modelo):
                yield f"data: {_json.dumps(ev, ensure_ascii=False, default=float)}\n\n"
        except Exception as e:  # noqa: BLE001
            log.exception("Asistente falló")
            yield f"data: {_json.dumps({'tipo': 'error', 'mensaje': trabajos._error_ia(e)}, ensure_ascii=False)}\n\n"
    return StreamingResponse(eventos(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ================================================================== exportar
@app.get("/api/proyectos/{pid}/clips/{cid}/xml")
def exportar_xml(pid: str, cid: str):
    from fastapi.responses import Response

    from . import exportar
    p, c = _p(pid), _c(pid, cid)
    if not p.get("fuente") or not Path(p["fuente"]).exists():
        raise HTTPException(400, "El video original ya no está (se liberó el espacio)")
    W, H = media.tam_salida(c["edicion"].get("formato", "9:16"), store.ajustes()["render_resolucion"])
    nombre = trabajos._seguro(c["titulo"])[:60]
    return Response(exportar.xml_premiere(p, c, W, H), media_type="application/xml",
                    headers={"Content-Disposition": f'attachment; filename="{_ascii(nombre)}.xml"'})


@app.get("/api/proyectos/{pid}/clips/{cid}/srt")
def exportar_srt(pid: str, cid: str):
    from fastapi.responses import Response

    from . import exportar
    c = _c(pid, cid)
    un = media.params_unico(c["edicion"].get("unico"))
    vel = (float(un.get("velocidad", 1)) if un.get("activo") else 1.0) * float(c["edicion"].get("velocidad", 1.0) or 1.0)
    nombre = trabajos._seguro(c["titulo"])[:60]
    return Response(exportar.srt(c, vel), media_type="application/x-subrip",
                    headers={"Content-Disposition": f'attachment; filename="{_ascii(nombre)}.srt"'})


def _ascii(t: str) -> str:
    import unicodedata
    return "".join(ch for ch in unicodedata.normalize("NFKD", t) if ord(ch) < 128 and ch not in '"\\') or "clip"


# ================================================================== B-roll y emojis
@app.put("/api/broll/clave")
async def broll_clave(request: Request):
    from . import broll
    from .store import guardar_secreto
    d = await request.json()
    clave = (d.get("clave") or "").strip()
    if clave:
        try:
            broll.buscar("city", n=1, clave=clave)
        except broll.ErrorBroll as e:
            raise HTTPException(400, str(e)) from e
    guardar_secreto("pexels_api_key", clave)
    store.guardar_ajustes({"pexels_key_guardada": bool(clave)})
    return {"ok": True, "guardada": bool(clave)}


@app.get("/api/broll/buscar")
def broll_buscar(q: str, vertical: bool = True):
    from . import broll
    try:
        return broll.buscar(q, vertical, n=8)
    except broll.ErrorBroll as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/broll/descargar")
async def broll_descargar(request: Request):
    from . import broll
    v = await request.json()
    try:
        f = broll.descargar(v)
    except OSError as e:
        raise HTTPException(400, f"No se pudo descargar: {e}") from e
    return {"archivo": f.name}


@app.post("/api/proyectos/{pid}/clips/{cid}/broll/auto")
async def broll_automatico(pid: str, cid: str, request: Request):
    from . import broll
    _p(pid), _c(pid, cid)
    d = await request.json()
    try:
        items = trabajos.broll_auto(pid, cid, d["edicion"], d.get("palabras") or [], d.get("titulo", ""), int(d.get("n", 3)))
    except broll.ErrorBroll as e:
        raise HTTPException(400, str(e)) from e
    if not items:
        raise HTTPException(400, "No encontré videos de archivo para este clip")
    return items


@app.get("/api/broll/archivo/{nombre}")
def broll_archivo(nombre: str):
    from .store import DATA
    f = (DATA / "broll" / Path(nombre).name)
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f, media_type="video/mp4")


@app.post("/api/proyectos/{pid}/clips/{cid}/emojis/auto")
async def emojis_automaticos(pid: str, cid: str, request: Request):
    from . import broll
    d = await request.json()
    ems = broll.emojis_auto(d.get("palabras") or [], d["edicion"]["planos"])
    return [{**e, "caracter": broll.caracter(e["codigo"])} for e in ems]


@app.get("/api/emoji/{codigo}.png")
def emoji_png(codigo: str):
    from . import broll
    f = broll.archivo_emoji(codigo)
    if not f:
        raise HTTPException(404, "Sin conexión para descargar el emoji")
    return FileResponse(f, media_type="image/png", headers={"Cache-Control": "max-age=86400"})


@app.get("/api/emoji-lista")
def emoji_lista():
    from . import broll
    return [{"codigo": k, "caracter": broll.caracter(k), "palabras": v[:4]} for k, v in broll.EMOJIS.items()]


# ================================================================== kits de marca
@app.get("/api/marcas")
def marcas():
    from .store import P_MARCAS, leer_json
    return leer_json(P_MARCAS, []) or []


@app.post("/api/marcas")
async def guardar_marca(request: Request):
    from .store import P_MARCAS, escribir_json, leer_json, nuevo_id
    m = await request.json()
    lista = leer_json(P_MARCAS, []) or []
    m.setdefault("id", nuevo_id("marca-"))
    m["nombre"] = (m.get("nombre") or "Mi marca")[:40]
    escribir_json(P_MARCAS, [x for x in lista if x["id"] != m["id"]] + [m])
    return m


@app.delete("/api/marcas/{mid}")
def borrar_marca(mid: str):
    from .store import P_MARCAS, escribir_json, leer_json
    escribir_json(P_MARCAS, [x for x in leer_json(P_MARCAS, []) or [] if x["id"] != mid])
    return {"ok": True}


@app.post("/api/marcas/logo")
async def subir_logo(archivo: UploadFile = File(...)):
    from .store import DATA, nuevo_id
    ext = Path(archivo.filename or "logo.png").suffix.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".webp"):
        raise HTTPException(400, "Sube un PNG (mejor con fondo transparente)")
    datos = await archivo.read()
    if len(datos) > 8 << 20:
        raise HTTPException(400, "El logo pesa más de 8 MB")
    nombre = f"{nuevo_id('logo-')}{ext}"
    (DATA / "marca" / nombre).write_bytes(datos)
    return {"archivo": nombre}


@app.post("/api/marca-agua")
async def subir_marca_agua(archivo: UploadFile = File(...), quitar_fondo: bool = Form(True)):
    """Imagen de marca de agua. Si no trae transparencia y tiene un fondo liso (blanco, negro…), el fondo se
    vuelve transparente automáticamente. Siempre se guarda como PNG con canal alfa."""
    from .store import DATA, nuevo_id
    datos = await archivo.read()
    if len(datos) > 10 << 20:
        raise HTTPException(400, "La imagen pesa más de 10 MB")
    nombre = f"{nuevo_id('agua-')}.png"
    destino = DATA / "marca" / nombre
    try:
        info = _png_transparente(datos, destino, quitar_fondo)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    store.guardar_ajustes({"marca_agua_img": nombre})
    return {"archivo": nombre, **info}


def _png_transparente(datos: bytes, destino: Path, quitar_fondo: bool) -> dict:
    import numpy as np
    try:
        import cv2
    except ImportError:
        destino.write_bytes(datos)
        return {"fondo_quitado": False}
    img = cv2.imdecode(np.frombuffer(datos, np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError("No se pudo leer la imagen (usa PNG, JPG o WEBP)")
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGRA)
    elif img.shape[2] == 3:
        img = cv2.cvtColor(img, cv2.COLOR_BGR2BGRA)
    quitado = False
    alfa = img[:, :, 3]
    if quitar_fondo and alfa.min() > 250:
        # fondo = color de las esquinas, si las cuatro coinciden
        h, w = alfa.shape
        k = max(2, min(h, w) // 40)
        esquinas = np.concatenate([img[:k, :k, :3].reshape(-1, 3), img[:k, -k:, :3].reshape(-1, 3),
                                   img[-k:, :k, :3].reshape(-1, 3), img[-k:, -k:, :3].reshape(-1, 3)]).astype(np.float32)
        fondo = np.median(esquinas, axis=0)
        if float(np.abs(esquinas - fondo).mean()) < 18:
            dist = np.linalg.norm(img[:, :, :3].astype(np.float32) - fondo, axis=2)
            # borde suave: 0 cerca del color de fondo, 255 lejos
            nuevo = np.clip((dist - 22) * (255 / 40), 0, 255).astype(np.uint8)
            img[:, :, 3] = np.minimum(alfa, nuevo)
            quitado = True
    cv2.imwrite(str(destino), img)
    return {"fondo_quitado": quitado}


@app.delete("/api/marca-agua")
def borrar_marca_agua():
    store.guardar_ajustes({"marca_agua_img": ""})
    return {"ok": True}


@app.get("/api/marcas/logo/{nombre}")
def ver_logo(nombre: str):
    from .store import DATA
    f = DATA / "marca" / Path(nombre).name
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f)


@app.post("/api/marcas/{mid}/aplicar")
async def aplicar_marca(mid: str, request: Request):
    d = await request.json()
    return trabajos.aplicar_marca(d["edicion"], mid)


# ================================================================== programador social
def _pubs() -> list[dict]:
    from .store import P_PUBLICACIONES, leer_json
    return leer_json(P_PUBLICACIONES, []) or []


@app.get("/api/publicaciones")
def publicaciones():
    e = store.espacio_actual()
    return [x for x in _pubs() if x.get("espacio", "personal") == e]


@app.post("/api/publicaciones")
async def guardar_publicacion(request: Request):
    from .store import P_PUBLICACIONES, escribir_json, nuevo_id
    d = await request.json()
    if not d.get("pid") or not d.get("cid") or not d.get("fecha"):
        raise HTTPException(400, "Falta el clip o la fecha")
    c = _c(d["pid"], d["cid"])
    d.setdefault("id", nuevo_id("pub-"))
    d.setdefault("estado", "programado")
    d.setdefault("espacio", store.espacio_actual())
    d["titulo_clip"] = c.get("titulo", "")
    d["miniatura"] = c.get("miniatura", "")
    escribir_json(P_PUBLICACIONES, [x for x in _pubs() if x["id"] != d["id"]] + [d])
    return d


@app.delete("/api/publicaciones/{pub}")
def borrar_publicacion(pub: str):
    from .store import P_PUBLICACIONES, escribir_json
    escribir_json(P_PUBLICACIONES, [x for x in _pubs() if x["id"] != pub])
    return {"ok": True}


@app.post("/api/publicaciones/textos")
async def textos_publicacion(request: Request):
    d = await request.json()
    p, c = _p(d["pid"]), _c(d["pid"], d["cid"])
    redes = [r for r in (d.get("redes") or list(momentos.REDES)) if r in momentos.REDES]
    texto = " ".join(w["t"] for w in c.get("palabras") or [])
    if trabajos.ia_disponible() and texto.strip():
        try:
            return {"fuente": "ia", "textos": momentos.textos_redes_ia(texto, c.get("titulo", ""), p.get("nombre", ""), redes,
                                                                     store.ajustes()["ia_modelo"], store.ajustes().get("idioma", "es"))}
        except Exception as e:  # noqa: BLE001
            log.warning("Textos con IA: %s", e)
    return {"fuente": "local", "textos": momentos.textos_redes_local(texto, c.get("titulo", ""), p.get("plataforma", ""), redes)}


@app.get("/api/publicaciones.ics")
def calendario_ics():
    """Para verlas en Google Calendar / Outlook / iPhone (con aviso 15 min antes)."""
    from datetime import datetime, timezone

    from fastapi.responses import Response
    ahora = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    ev = []
    for x in publicaciones():
        t = datetime.fromtimestamp(float(x["fecha"]), timezone.utc)
        fin = datetime.fromtimestamp(float(x["fecha"]) + 900, timezone.utc)
        redes = ", ".join(momentos.REDES.get(r, r) for r in x.get("redes", []))
        titulo = (x.get("titulo_clip") or "Clip").replace(",", "\\,").replace(";", "\\;")
        ev.append("BEGIN:VEVENT\r\nUID:" + x["id"] + "@clipora\r\nDTSTAMP:" + ahora + "\r\nDTSTART:" + t.strftime("%Y%m%dT%H%M%SZ")
                  + "\r\nDTEND:" + fin.strftime("%Y%m%dT%H%M%SZ") + f"\r\nSUMMARY:Publicar: {titulo}\r\nDESCRIPTION:{redes}"
                  + "\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nDESCRIPTION:Publicar clip\r\nEND:VALARM\r\nEND:VEVENT")
    cal = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Clipora Studio//ES\r\n" + "\r\n".join(ev) + "\r\nEND:VCALENDAR\r\n"
    return Response(cal, media_type="text/calendar", headers={"Content-Disposition": 'attachment; filename="clipora.ics"'})


# ================================================================== espacios de trabajo y créditos
@app.get("/api/espacios")
def espacios():
    return {"espacios": store.espacios(), "actual": store.espacio_actual(), "creditos": store.creditos()}


@app.post("/api/espacios")
async def guardar_espacio(request: Request):
    d = await request.json()
    if not (d.get("nombre") or "").strip():
        raise HTTPException(400, "Ponle un nombre al espacio")
    e = store.guardar_espacio({k: d[k] for k in ("id", "nombre", "creditos", "color") if k in d})
    return e


@app.delete("/api/espacios/{eid}")
def borrar_espacio(eid: str):
    if any(p.get("espacio") == eid for p in store.proyectos()):
        raise HTTPException(400, "Ese espacio tiene proyectos: muévelos o bórralos primero")
    store.borrar_espacio(eid)
    if store.ajustes().get("espacio") == eid:
        store.guardar_ajustes({"espacio": "personal"})
    return {"ok": True}


@app.put("/api/espacios/actual")
async def cambiar_espacio(request: Request):
    d = await request.json()
    if d.get("id") not in {e["id"] for e in store.espacios()}:
        raise HTTPException(404, "Ese espacio no existe")
    store.guardar_ajustes({"espacio": d["id"]})
    return espacios()


@app.patch("/api/proyectos/{pid}/espacio")
async def mover_proyecto(pid: str, request: Request):
    d = await request.json()
    _p(pid)
    return store.actualizar_proyecto(pid, espacio=d.get("id", "personal"))


@app.post("/api/proyectos/{pid}/clips/{cid}/reencuadrar")
async def reencuadrar(pid: str, cid: str, request: Request):
    """Encuadres del clip para otro formato (9:16, 1:1…) sin perder a quien está hablando."""
    p, c = _p(pid), _c(pid, cid)
    d = await request.json()
    if d.get("formato") not in media.FORMATOS:
        raise HTTPException(400, "Formato no válido")
    return {"planos": trabajos.reencuadrar(p, c, d.get("planos") or c["edicion"]["planos"], d["formato"])}


# ================================================================== highlights
@app.get("/api/highlights")
def highlights_lista():
    from . import highlights
    e = store.espacio_actual()
    return sorted([h for h in highlights.lista() if h.get("espacio", "personal") == e], key=lambda h: -h["creado"])


@app.get("/api/highlights/fuentes")
def highlights_fuentes():
    from . import highlights
    return highlights.fuentes()


@app.post("/api/highlights")
async def highlights_crear(request: Request):
    from . import highlights
    d = await request.json()
    if d.get("fuente") == "video" and not d.get("proyectos"):
        raise HTTPException(400, "Elige al menos un video")
    if d.get("fuente") != "video" and not d.get("proyectos") and not d.get("clips"):
        raise HTTPException(400, "Elige al menos un proyecto o unos clips")
    return highlights.crear(d)


@app.get("/api/highlights/{hid}/archivo")
def highlights_archivo(hid: str, descargar: bool = False):
    from . import highlights
    h = next((x for x in highlights.lista() if x["id"] == hid), None)
    if not h or not h.get("archivo"):
        raise HTTPException(404, "Todavía no está listo")
    f = highlights.DIR_HL / h["archivo"]
    if not f.is_file():
        raise HTTPException(404, "El archivo ya no está")
    return FileResponse(f, media_type="video/mp4",
                        filename=f"{trabajos._seguro(h['nombre'])[:60]}.mp4" if descargar else None)


@app.get("/api/highlights/{hid}/miniatura")
def highlights_miniatura(hid: str):
    from . import highlights
    f = highlights.DIR_HL / f"{Path(hid).name}.jpg"
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f, media_type="image/jpeg")


@app.delete("/api/highlights/{hid}")
def highlights_borrar(hid: str):
    from . import highlights
    highlights.borrar(hid)
    return {"ok": True}


# ================================================================== ClipAnything
@app.post("/api/proyectos/{pid}/buscar")
async def clipanything(pid: str, request: Request):
    p = _p(pid)
    d = await request.json()
    consulta = (d.get("consulta") or "").strip()
    if len(consulta) < 3:
        raise HTTPException(400, "Escribe qué quieres buscar (por ejemplo: «cuando habla de dinero»)")
    if trabajos.live(pid):
        raise HTTPException(400, "Termina el live antes de buscar dentro del video")
    if not p.get("fuente"):
        raise HTTPException(400, "El video original ya no está disponible")
    trabajos.buscar_y_recortar(pid, consulta, int(d.get("cantidad", 3)), d.get("duracion") or p["opciones"].get("duracion", "15-60"))
    return {"ok": True}


# ================================================================== doblaje y traducción
@app.get("/api/doblaje/idiomas")
def doblaje_idiomas():
    from . import doblaje
    return {"idiomas": doblaje.IDIOMAS, "clave": bool(doblaje.clave()), "ia": trabajos.ia_disponible(),
            "whisper": subtitulos.whisper_disponible()}


@app.put("/api/doblaje/clave")
async def doblaje_clave(request: Request):
    from . import doblaje
    from .store import guardar_secreto
    d = await request.json()
    k = (d.get("clave") or "").strip()
    if k:
        ok, msg = doblaje.probar_clave(k)
        if not ok:
            raise HTTPException(400, msg)
    else:
        msg = "Clave quitada"
    guardar_secreto("elevenlabs_api_key", k)
    store.guardar_ajustes({"elevenlabs_guardada": bool(k)})
    return {"ok": True, "mensaje": msg}


@app.post("/api/proyectos/{pid}/clips/{cid}/doblar")
async def doblar_clip(pid: str, cid: str, request: Request):
    from . import doblaje
    p, _ = _p(pid), _c(pid, cid)
    if not p.get("fuente"):
        raise HTTPException(400, "El video original ya no está disponible")
    d = await request.json()
    try:
        return doblaje.doblar(pid, cid, d.get("idioma", "en"))
    except doblaje.ErrorDoblaje as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/proyectos/{pid}/clips/{cid}/traducir")
async def traducir_clip(pid: str, cid: str, request: Request):
    from . import doblaje
    _p(pid), _c(pid, cid)
    d = await request.json()
    try:
        return doblaje.clip_traducido(pid, cid, d.get("idioma", "en"))
    except doblaje.ErrorDoblaje as e:
        raise HTTPException(400, str(e)) from e


# ================================================================== automatización (webhooks + API)
@app.get("/api/automatizacion")
def automatizacion_estado():
    from . import automatizacion
    aj = store.ajustes()
    return {"eventos": automatizacion.EVENTOS, "webhooks": aj.get("webhooks") or [], "token": bool(aj.get("api_token")),
            "token_mascara": (aj.get("api_token") or "")[:6] + "…" if aj.get("api_token") else ""}


@app.put("/api/automatizacion/webhooks")
async def automatizacion_guardar(request: Request):
    d = await request.json()
    hooks = []
    for h in d.get("webhooks") or []:
        url = (h.get("url") or "").strip()
        if not url:
            continue
        if not url.startswith(("https://", "http://")):
            raise HTTPException(400, f"La dirección debe empezar con https:// ({url[:40]})")
        hooks.append({"url": url, "nombre": (h.get("nombre") or "")[:40], "eventos": [e for e in h.get("eventos") or []]})
    store.guardar_ajustes({"webhooks": hooks})
    return {"ok": True, "webhooks": hooks}


@app.post("/api/automatizacion/probar")
async def automatizacion_probar(request: Request):
    from . import automatizacion
    d = await request.json()
    ok, msg = automatizacion.probar((d.get("url") or "").strip())
    return {"ok": ok, "mensaje": msg}


@app.post("/api/automatizacion/token")
def automatizacion_token(quitar: bool = False):
    import secrets
    t = "" if quitar else "clp_" + secrets.token_urlsafe(24)
    store.guardar_ajustes({"api_token": t})
    return {"token": t}


@app.post("/api/unico/vista")
async def unico_vista(request: Request):
    """Parámetros concretos que saldrán con un nivel y semilla (para mostrarlos y previsualizarlos)."""
    d = await request.json()
    return media.params_unico(d)


@app.post("/api/censura/contar")
async def censura_contar(request: Request):
    d = await request.json()
    pal = d.get("palabras") or []
    cfg = {"activo": True, "texto": d.get("texto", "asteriscos"), "nivel": d.get("nivel", "normal"), "audio": "pitido"}
    out, tramos = censura.aplicar(pal, cfg, store.ajustes())
    return {"n": len(tramos), "palabras": out}


@app.post("/api/proyectos/{pid}/clips/{cid}/duplicar")
def duplicar(pid: str, cid: str):
    import copy
    c = copy.deepcopy(_c(pid, cid))
    c["id"] = c["id"] + "d" + str(int(time.time()) % 1000)
    c["titulo"] += " (copia)"
    if (c["edicion"].get("unico") or {}).get("nivel", "apagado") != "apagado":
        c["edicion"]["unico"]["semilla"] = c["id"]
    c["estado"], c["creado"], c["editado"] = "en cola", time.time(), time.time()
    store.agregar_clip(pid, c)
    trabajos.encolar_render(pid, c["id"])
    return c


@app.delete("/api/proyectos/{pid}/clips/{cid}")
def borrar_clip(pid: str, cid: str):
    try:
        store.borrar_clip(pid, cid)
    except PermissionError:
        time.sleep(0.5)
        store.borrar_clip(pid, cid)
    return {"ok": True}


@app.get("/api/proyectos/{pid}/clips/{cid}/linea")
def linea_de_tiempo(pid: str, cid: str, inicio: float, fin: float):
    """Fotogramas + forma de onda para la línea de tiempo del editor (con margen alrededor del clip)."""
    p = _p(pid)
    fuente = p.get("vista") or p["fuente"]
    dur = max(fin - inicio, 0.5)
    nombre = f"tira-{int(inicio * 10)}-{int(fin * 10)}.jpg"
    destino = store.dir_proyecto(pid) / "cache"
    destino.mkdir(exist_ok=True)
    n = int(min(40, max(10, dur / 1.5)))
    if not (destino / nombre).exists():
        try:
            media.tira_fotogramas(fuente, inicio, dur, destino / nombre, n=n)
        except media.ErrorMedia:
            nombre = None
    onda = media.forma_de_onda(fuente, inicio, dur, puntos=int(min(1600, dur * 20)))
    return {"tira": f"/api/proyectos/{pid}/archivo/cache/{nombre}" if nombre else None, "n": n, "onda": onda}


@app.get("/api/proyectos/{pid}/clips/{cid}/descargar")
def descargar_clip(pid: str, cid: str):
    p, c = _p(pid), _c(pid, cid)
    f = store.dir_proyecto(pid) / (c.get("archivo") or "")
    if not f.is_file():
        raise HTTPException(404, "El clip aún no está listo")
    return FileResponse(f, filename=f"{trabajos._seguro(c['titulo'])[:60]}.mp4", media_type="video/mp4")


@app.post("/api/division")
async def division(request: Request):
    """Calcula las partes (recortes) de una división para el editor."""
    d = await request.json()
    p = _p(d["proyecto"])
    c = store.clip(d["proyecto"], d["clip"]) or {}
    aj = store.ajustes()
    W, H = media.tam_salida(d.get("formato", "9:16"), aj["render_resolucion"])
    info = p["info"]
    return {"partes": media.construir_partes(d["division"], info["ancho"], info["alto"], W, H, c.get("rostros", [])),
            "W": W, "H": H}


# ------------------------------------------------------------------ estilos, ajustes, ventas, rostros
@app.get("/api/estilos")
def estilos():
    return store.estilos()


@app.post("/api/estilos")
async def guardar_estilo(request: Request):
    return store.guardar_estilo(await request.json())


@app.delete("/api/estilos/{eid}")
def borrar_estilo(eid: str):
    store.borrar_estilo(eid)
    return {"ok": True}


_AJ_PROPIOS = ("webhooks", "api_token", "elevenlabs_guardada", "camweb_disenos")  # se cambian solo desde sus propias secciones


@app.get("/api/ajustes")
def ajustes():
    return {**{k: v for k, v in store.ajustes().items() if k != "api_token"}, "cookies_txt": media.hay_cookies_txt()}


@app.post("/api/ajustes/cookies")
async def subir_cookies(archivo: UploadFile = File(...)):
    """cookies.txt de YouTube: en la versión web el servidor no tiene navegador y YouTube bloquea su IP sin cookies."""
    datos = await archivo.read()
    if len(datos) > 2 << 20:
        raise HTTPException(400, "El archivo pesa demasiado para ser un cookies.txt")
    try:
        txt = media.validar_cookies_txt(datos.decode("utf-8", errors="ignore"))
    except ValueError as e:
        raise HTTPException(400, str(e))
    destino = media.archivo_cookies()
    destino.write_text(txt, encoding="utf-8")
    try:
        os.chmod(destino, 0o600)
    except OSError:
        pass
    media._cookies_rotas.clear()
    return {"ok": True, "cookies_txt": True}


@app.delete("/api/ajustes/cookies")
def borrar_cookies():
    media.archivo_cookies().unlink(missing_ok=True)
    return {"ok": True, "cookies_txt": False}


@app.put("/api/ajustes")
async def guardar_ajustes(request: Request):
    d = {k: v for k, v in (await request.json()).items() if k not in _AJ_PROPIOS}
    return {k: v for k, v in store.guardar_ajustes(d).items() if k != "api_token"}


@app.get("/api/almacenamiento")
def almacenamiento():
    ps = []
    total_clips = total_otros = 0
    for p in store.proyectos():
        d = store.dir_proyecto(p["id"])
        clips = media.tam_carpeta(d / "clips")
        todo = media.tam_carpeta(d)
        total_clips += clips
        total_otros += todo - clips
        ps.append({"id": p["id"], "nombre": p.get("nombre"), "tipo": p.get("tipo"), "bytes": todo, "clips": clips,
                   "creado": p.get("creado"), "n_clips": len(p.get("clips", []))})
    return {"libre": media.disco_libre(DATA), "clips": total_clips, "otros": total_otros,
            "proyectos": sorted(ps, key=lambda x: -x["bytes"])}


@app.post("/api/almacenamiento/{pid}/limpiar")
def limpiar(pid: str):
    """Borra la fuente pesada y cachés, deja los clips terminados."""
    p = _p(pid)
    d = store.dir_proyecto(pid)
    for f in list(d.glob("fuente.*")) + list(d.glob("vista.mp4")) + list(d.glob("grabacion.mp4")):
        f.unlink(missing_ok=True)
    shutil.rmtree(d / "cache", ignore_errors=True)
    if not trabajos.live(pid):
        shutil.rmtree(d / "live", ignore_errors=True)
    store.actualizar_proyecto(pid, fuente_borrada=True)
    return {"ok": True, "nombre": p.get("nombre")}


@app.get("/api/ventas")
def ventas():
    return store.ventas()


@app.post("/api/ventas")
async def guardar_venta(request: Request):
    return store.guardar_venta(await request.json())


@app.delete("/api/ventas/{vid}")
def borrar_venta(vid: str):
    store.borrar_venta(vid)
    return {"ok": True}


@app.get("/api/rostros")
def rostros():
    """Rostros detectados en los clips + nombres guardados."""
    nombres = {r["id"]: r for r in store.rostros()}
    out = []
    for p in store.proyectos():
        base = store.dir_proyecto(p["id"]) / "rostros"
        if not base.exists():
            continue
        for d in sorted(base.iterdir()):
            for img in sorted(d.glob("rostro*.jpg")):
                rid = f"{p['id']}/{d.name}/{img.stem}"
                out.append({"id": rid, "img": f"/api/proyectos/{p['id']}/archivo/rostros/{d.name}/{img.name}",
                            "proyecto": p.get("nombre"), "nombre": nombres.get(rid, {}).get("nombre", ""),
                            "favorito": nombres.get(rid, {}).get("favorito", False)})
    return out


@app.put("/api/rostros")
async def guardar_rostro(request: Request):
    d = await request.json()
    lista = [r for r in store.rostros() if r["id"] != d["id"]] + [d]
    store.guardar_rostros(lista)
    return d


@app.exception_handler(media.ErrorMedia)
def _error_media(_req, exc):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.on_event("startup")
def _arranque():
    """YouTube cambia seguido: si el descargador tiene más de 20 días, se actualiza solo en segundo plano."""
    import threading

    def revisar():
        if store.ajustes().get("auto_actualizar_descargador", True) and \
                (media.ytdlp_viejo() or not media.deno_path() or not media.streamlink_cmd()):
            media.actualizar_descargador(esperar=True)
    threading.Thread(target=revisar, daemon=True).start()
    threading.Thread(target=_recuperar, daemon=True).start()
    store.limpiar_papelera()
    from . import automatizacion
    automatizacion.iniciar()


def _recuperar():
    """Si la app se cerró a mitad de trabajo: los clips en cola se vuelven a renderizar y los proyectos
    interrumpidos quedan marcados para «Volver a generar clips» (en vez de quedarse cargando para siempre)."""
    for p in store.proyectos():
        try:
            if p.get("estado") in ("pendiente", "descargando", "analizando", "conectando", "grabando", "procesando"):
                if p.get("tipo") == "live":
                    store.actualizar_proyecto(p["id"], estado="listo" if p.get("fuente") else "error",
                                              mensaje="La app se cerró durante el live: se conservó lo grabado.")
                else:
                    store.actualizar_proyecto(p["id"], estado="error",
                                              mensaje="La app se cerró mientras procesaba este video. "
                                                      "Toca «Volver a generar clips» para terminarlo.")
            for c in p.get("clips", []):
                if c.get("estado") in ("en cola", "renderizando") and p.get("fuente"):
                    trabajos.encolar_render(p["id"], c["id"], exportar=True)
        except Exception:  # noqa: BLE001
            log.exception("No se pudo recuperar %s", p.get("id"))


@app.on_event("shutdown")
def _apagar():
    trabajos.detener_todo()


__all__ = ["app", "momentos", "os"]
