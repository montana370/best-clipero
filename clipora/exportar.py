"""Exportar un clip para editarlo en otro programa: XML (Premiere Pro / DaVinci Resolve / Final Cut 7) y SRT."""
from __future__ import annotations

from pathlib import Path
from urllib.parse import quote
from xml.sax.saxutils import escape

from . import subtitulos


def _rate(fps: float) -> tuple[int, bool]:
    base = int(round(fps or 30))
    ntsc = abs((fps or 30) - base * 1000 / 1001) < 0.02
    return base, ntsc


def _url(ruta: str) -> str:
    p = Path(ruta).resolve().as_posix()
    if not p.startswith("/"):
        p = "/" + p                      # C:/Users/… -> /C:/Users/…
    return "file://localhost" + quote(p, safe="/:")


def xml_premiere(p: dict, c: dict, W: int, H: int) -> str:
    """Secuencia con los cortes del clip (cada toma es un clipitem sobre el video original).
    Premiere: Archivo › Importar. DaVinci Resolve: Archivo › Importar línea de tiempo › XML."""
    info = p.get("info") or {}
    fps = float(info.get("fps") or 30)
    tb, ntsc = _rate(fps)
    rate = f"<rate><timebase>{tb}</timebase><ntsc>{'TRUE' if ntsc else 'FALSE'}</ntsc></rate>"
    fr = lambda s: int(round(float(s) * fps))  # noqa: E731
    dur_fuente = fr(info.get("duracion") or 0)
    nombre = escape(c.get("titulo") or "Clip")
    archivo = escape(Path(p["fuente"]).name)
    planos = c["edicion"]["planos"]
    v_items, a_items, pos = [], [], 0
    for i, pl in enumerate(planos, 1):
        a, b = fr(pl["inicio"]), fr(pl["fin"])
        if b <= a:
            continue
        fichero = (f'<file id="file-1"><name>{archivo}</name><pathurl>{escape(_url(p["fuente"]))}</pathurl>{rate}'
                   f'<duration>{dur_fuente}</duration><media><video><samplecharacteristics><width>{info.get("ancho", 1920)}'
                   f'</width><height>{info.get("alto", 1080)}</height></samplecharacteristics></video>'
                   f'<audio><channelcount>2</channelcount></audio></media></file>') if i == 1 else '<file id="file-1"/>'
        comun = (f"<name>{nombre} · toma {i}</name><duration>{dur_fuente}</duration>{rate}"
                 f"<start>{pos}</start><end>{pos + b - a}</end><in>{a}</in><out>{b}</out>")
        v_items.append(f'<clipitem id="clipitem-v{i}">{comun}{fichero}</clipitem>')
        a_items.append(f'<clipitem id="clipitem-a{i}">{comun}<file id="file-1"/><sourcetrack><mediatype>audio</mediatype>'
                       f'<trackindex>1</trackindex></sourcetrack></clipitem>')
        pos += b - a
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence id="secuencia-1">
    <name>{nombre}</name>
    <duration>{pos}</duration>
    {rate}
    <media>
      <video>
        <format><samplecharacteristics>{rate}<width>{W}</width><height>{H}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></format>
        <track>{"".join(v_items)}</track>
      </video>
      <audio>
        <track>{"".join(a_items)}</track>
      </audio>
    </media>
  </sequence>
</xmeml>
'''


def _t_srt(s: float) -> str:
    s = max(0.0, s)
    h, m = int(s // 3600), int(s % 3600 // 60)
    return f"{h:02d}:{m:02d}:{s % 60:06.3f}".replace(".", ",")


def srt(c: dict, velocidad: float = 1.0) -> str:
    pal = subtitulos.mapear_a_salida(c.get("palabras") or [], c["edicion"]["planos"])
    out = []
    for i, b in enumerate(subtitulos.agrupar(pal, 7), 1):
        a, z = b[0]["ini"] / velocidad, (b[-1]["fin"] + 0.15) / velocidad
        out.append(f"{i}\n{_t_srt(a)} --> {_t_srt(z)}\n{' '.join(w['t'] for w in b)}\n")
    return "\n".join(out)
