"""Automatización: webhooks salientes (Zapier, Make, Activepieces, n8n, Slack, Discord…) y aviso de publicaciones.

Cada vez que pasa algo (proyecto listo, clip listo, highlights listos, doblaje listo, hora de publicar) Clipora
envía un POST con JSON a las direcciones que configures en Ajustes › Automatización. El JSON trae un campo
«text» (Slack y Discord lo muestran como mensaje) y todos los datos para que Zapier/Make sigan el flujo
(por ejemplo, publicar en tus redes o anotar en Google Sheets).
"""
from __future__ import annotations

import json
import logging
import threading
import time
import urllib.request

from .store import P_PUBLICACIONES, escribir_json, leer_json, store

log = logging.getLogger("clipora.automatizacion")
EVENTOS = {"proyecto_listo": "Proyecto listo", "clip_listo": "Clip renderizado", "highlights_listos": "Highlights listos",
           "doblaje_listo": "Doblaje listo", "publicar": "Hora de publicar (programador)",
           "studio_exportado": "Studio: video exportado"}


def _enviar(url: str, cuerpo: dict) -> tuple[bool, str]:
    datos = json.dumps(cuerpo, ensure_ascii=False, default=str).encode("utf-8")
    if "discord.com/api/webhooks" in url:
        datos = json.dumps({"content": cuerpo.get("text", "")[:1900]}).encode("utf-8")
    req = urllib.request.Request(url, data=datos, method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "CliporaStudio/2"})
    try:
        with urllib.request.urlopen(req, timeout=12) as r:
            return True, f"HTTP {r.status}"
    except urllib.error.HTTPError as e:
        return False, f"HTTP {e.code}"
    except OSError as e:
        return False, str(e)[:120]


def emitir(evento: str, texto: str, **datos) -> None:
    """Envía el evento a los webhooks suscritos (en segundo plano: nunca frena la app)."""
    hooks = [h for h in (store.ajustes().get("webhooks") or []) if h.get("url") and evento in (h.get("eventos") or [])]
    if not hooks:
        return
    cuerpo = {"app": "clipora", "evento": evento, "fecha": time.strftime("%Y-%m-%dT%H:%M:%S"), "text": texto, **datos}

    def correr():
        for h in hooks:
            ok, msg = _enviar(h["url"], cuerpo)
            log.info("Webhook %s → %s: %s", evento, h.get("nombre") or h["url"][:40], msg)
    threading.Thread(target=correr, daemon=True).start()


def probar(url: str) -> tuple[bool, str]:
    return _enviar(url, {"app": "clipora", "evento": "prueba", "fecha": time.strftime("%Y-%m-%dT%H:%M:%S"),
                         "text": "✅ Clipora Studio está conectado a este webhook."})


# ------------------------------------------------------------------ programador: aviso a la hora de publicar
def _revisar_publicaciones() -> None:
    while True:
        try:
            pubs = leer_json(P_PUBLICACIONES, []) or []
            ahora, cambio = time.time(), False
            for p in pubs:
                if p.get("estado") == "programado" and not p.get("webhook_enviado") and float(p["fecha"]) <= ahora:
                    if ahora - float(p["fecha"]) < 6 * 3600:
                        redes = ", ".join(p.get("redes", []))
                        emitir("publicar", f"⏰ Hora de publicar «{p.get('titulo_clip', '')}» en {redes}",
                               publicacion=p, archivo=_archivo_clip(p))
                    p["webhook_enviado"] = True
                    cambio = True
            if cambio:
                escribir_json(P_PUBLICACIONES, pubs)
        except Exception:  # noqa: BLE001
            log.exception("Revisión de publicaciones")
        time.sleep(60)


def _archivo_clip(p: dict) -> str:
    c = store.clip(p.get("pid", ""), p.get("cid", "")) or {}
    return c.get("exportado") or ""


def iniciar() -> None:
    threading.Thread(target=_revisar_publicaciones, daemon=True, name="publicaciones").start()
