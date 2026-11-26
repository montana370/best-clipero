"""Arranque: python -m clipora  (abre http://127.0.0.1:8790)."""
from __future__ import annotations

import argparse
import json
import logging
import os
import socket
import threading
import time
import urllib.request
import webbrowser

from . import __version__


def _ocupado(puerto: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", puerto)) == 0


def _clipora_en(puerto: int) -> dict | None:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{puerto}/salud", timeout=2) as r:
            d = json.loads(r.read().decode())
            return d if d.get("ok") else None
    except Exception:  # noqa: BLE001
        return None


def _liberar_puerto(puerto: int) -> int:
    """Si en el puerto sigue abierto otro Clipora (p. ej. la versión anterior), se cierra para que el navegador
    no muestre la versión vieja. Si no se puede cerrar, se usa el siguiente puerto libre."""
    if not _ocupado(puerto):
        return puerto
    otro = _clipora_en(puerto)
    if otro:
        print(f"  Había otro Clipora abierto (versión {otro.get('version', 'anterior')}). Cerrándolo…")
        try:
            urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{puerto}/api/sistema/apagar",
                                                          method="POST"), timeout=3)
        except Exception:  # noqa: BLE001
            pass
        for _ in range(20):
            time.sleep(0.25)
            if not _ocupado(puerto):
                return puerto
        print("  La versión anterior no se pudo cerrar sola (ciérrala: es la otra ventana negra de Clipora).")
    for p in range(puerto + 1, puerto + 20):
        if not _ocupado(p):
            print(f"  El puerto {puerto} está ocupado: uso el {p}.")
            return p
    return puerto


def main() -> None:
    ap = argparse.ArgumentParser(description="CLIPORA — estudio de clips")
    ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    ap.add_argument("--puerto", type=int, default=int(os.environ.get("PORT", 8790)))
    ap.add_argument("--sin-navegador", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    print("=" * 62)
    print(f"  CLIPORA STUDIO  v{__version__}")
    print("=" * 62)
    puerto = _liberar_puerto(a.puerto) if a.host in ("127.0.0.1", "localhost", "0.0.0.0") else a.puerto
    url = f"http://127.0.0.1:{puerto}"
    import uvicorn
    from .servidor import app
    from .store import DATA
    print(f"  Abierto en:   {url}")
    print(f"  Tus datos:    {DATA}")
    print("  NO cierres esta ventana mientras uses Clipora (cerrarla apaga la app).")
    print("  Si ves la versión vieja en el navegador, recarga con Ctrl+F5.")
    print("-" * 62)
    if not a.sin_navegador:
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=a.host, port=puerto, log_level="warning")


if __name__ == "__main__":
    main()
