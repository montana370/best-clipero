# Clipora Studio — Arquitectura

Clipora es una app local tipo OpusClip: convierte videos largos y lives en clips verticales virales. Está hecha
para funcionar en una PC normal con **poca RAM**: en lugar de Next.js + PostgreSQL + Redis + S3 + FFmpeg.wasm
(que juntos pueden pasar de 2–3 GB solo en reposo), usa un servidor Python liviano y FFmpeg nativo.

| Pieza del diseño original      | En Clipora                                                                 |
|--------------------------------|----------------------------------------------------------------------------|
| Next.js + React + Tailwind     | SPA sin dependencias (`web/app.js`, `web/pro.js`, `web/app.css`)           |
| Remotion / FFmpeg.wasm         | Vista previa en `<canvas>` + render con **FFmpeg nativo** (hasta 8K)       |
| FastAPI + BullMQ / Redis       | FastAPI + colas en hilos (`ThreadPoolExecutor`), 1 render pesado a la vez  |
| PostgreSQL + S3                | Archivos JSON (escritura atómica) + carpeta `data/clipora/`                |
| Whisper / Deepgram             | faster-whisper local, por bloques de 5 min (memoria constante)             |
| GPT-4o / Claude                | Claude (Opus 5.5 por defecto) con salida JSON estructurada y respaldo      |
| MediaPipe / OpenCV             | OpenCV: rostros + quién habla (movimiento de boca + voz) + cámara que sigue|
| Pexels API                     | Pexels API (B-roll automático, caché local)                                |

## 1. Modelos de datos (JSON en `data/clipora/`)

```
User            -> la app es local: un usuario por equipo (Ajustes › Equipo guarda los nombres del equipo)
Workspace       espacios.json   [{id, nombre, creditos (min/mes, 0 = sin límite), color}]
  uso           uso.json        [{fecha, espacio, minutos, pid, tipo: video|live}]   -> créditos usados
Project         proyectos/<pid>/proyecto.json
                {id, espacio, tipo: video|live, url, nombre, fuente, vista, info{duracion, ancho, alto, fps},
                 opciones{duracion, formato, idioma, prompt, modo, division, estilo, censura, unico, emojis,
                 broll, marca…}, estado, etapa, progreso, mensaje, aviso, clips[]}
  transcripción proyectos/<pid>/transcripcion.json  [{t, ini, fin}]  (palabras con tiempos)
Clip            dentro de proyecto.clips
                {id, titulo, inicio, fin, duracion, puntaje, desglose{hook, flow, value, trend, total},
                 motivo, gancho, palabras[], rostros[], camara, estado, archivo, miniatura, publicacion,
                 edicion{formato, estilo, sub_pos, subtitulos, fondo, planos[{inicio, fin, division,
                         partes[{crop, dest, ruta?}]}], censura, unico, extras, broll[], emojis[], logo,
                         audio, marca}}
BrandTemplate   marcas.json     [{id, nombre, logo, logo_pos, logo_tam, logo_opacidad, estilo, sub_pos,
                                  barra_color, ruido, voz}]
SubtitleStyle   estilos.json    (los de fábrica están en store.py)
ScheduledPost   publicaciones.json [{id, espacio, pid, cid, fecha, redes[], textos{red: {titulo, copy,
                                     hashtags}}, estado: programado|publicado}]
Settings        ajustes.json ; secretos (claves de Anthropic y Pexels) en secreto.json, nunca van al navegador
```

## 2. Pipeline del backend (`trabajos.py`)

```
Ingesta (URL o archivo) ── yt-dlp (Deno/Streamlink para lives) ─► fuente.mp4 + vista previa ≤1080p
  │ etapa «descarga»
Transcripción ── FFmpeg → audio 16 kHz por bloques de 5 min → faster-whisper (palabra por palabra)
  │ etapa «transcripcion»                                   (Whisper se libera de la RAM al terminar)
Viralidad ── energía del audio (RMS por 0.5 s) + transcripción
  │ etapa «viralidad»
  │   con IA: Claude lee la transcripción por tramos de 20 min (en paralelo), con el prompt de búsqueda
  │           como prioridad → clips {inicio, fin, título, gancho, hook, fluidez, valor, tendencia}
  │   sin IA: picos de energía + densidad de habla + palabras del prompt → desglose_local()
  │   cortes ajustados a frases completas, sin solapes, ordenados por puntaje
Reencuadre ── OpenCV: rostros + quién habla → «director» (1 cámara o pantalla dividida) con ruta suave
  │ etapa «reencuadre»     + cortar silencios, emojis automáticos, kit de marca, B-roll (Pexels)
Render ── FFmpeg (modo bajo en RAM: cada toma por separado y unión en segunda pasada)
  │ etapa «subtitulos»     subtítulos ASS animados, censura (pitido), Clip único, barra, emojis, logo,
  │                         B-roll superpuesto, reducción de ruido, −14 LUFS, H.264/H.265 hasta 8K
Salida ── MP4 en tu carpeta + XML (Premiere/DaVinci) + SRT + textos por red + calendario (.ics)
```

## 3. Estructura de carpetas

```
Clipora-Studio/
├─ CLIPORA_INSTALAR.bat / CLIPORA_INICIAR.bat / clipora_iniciar.command
└─ clipora/
   ├─ __main__.py      arranque, cierra la versión vieja abierta, abre el navegador
   ├─ servidor.py      API REST (FastAPI) + eventos en vivo (SSE) para el asistente
   ├─ store.py         datos JSON: proyectos, estilos, ajustes, espacios, créditos, secretos
   ├─ trabajos.py      colas: procesar videos, grabar lives, crear y renderizar clips
   ├─ media.py         FFmpeg: descarga, análisis, render (bajo en RAM), Clip único
   ├─ momentos.py      selección de momentos y viralidad (IA / sin IA), textos para redes
   ├─ subtitulos.py    Whisper por bloques + subtítulos ASS animados
   ├─ camara.py        cámara inteligente: quién habla, seguimiento y pantalla dividida
   ├─ censura.py       malas palabras (texto y pitido)
   ├─ asistente.py     editar hablándole a Claude (herramientas en tiempo real)
   ├─ broll.py         B-roll de Pexels y emojis automáticos
   ├─ exportar.py      XML para Premiere / DaVinci y SRT
   ├─ highlights.py    video resumen con los mejores momentos (uniones por grupos de 8: poca RAM)
   ├─ doblaje.py       doblaje con ElevenLabs (voz clonada) y subtítulos traducidos con Claude
   ├─ automatizacion.py webhooks salientes (Zapier, Make, Slack…) y aviso del programador
   ├─ camvivo.py       tu cámara mientras ves el live: pedazos + sincronía → pista de cámara en cada clip
   ├─ camweb.py        grabaciones de la cámara web (el navegador compone y graba; aquí se pasan a MP4)
   ├─ modelos/         detector de caras YuNet (incluido)
   ├─ requirements.txt
   └─ web/
      ├─ index.html    estructura e íconos
      ├─ app.js        dashboard, proyectos, editor, ajustes
      ├─ camweb.js     cámara web: lienzo con capas (contenido + cámara), diseños, grabación (MediaRecorder)
      ├─ pro.js        resultados por viralidad, edición por texto, B-roll, emojis, marca,
      │                línea de tiempo multipista, programador social, espacios y créditos
      ├─ app.css
      └─ vendor/hls.min.js
data/clipora/          (se crea al usar la app: proyectos, clips, cachés, JSON)
```

## 4. API y automatización (v2.6)

- `POST /api/proyectos/{pid}/buscar {consulta, cantidad, duracion}` — ClipAnything.
- `POST /api/proyectos/{pid}/clips/{cid}/doblar {idioma}` · `…/traducir {idioma}` · `GET /api/doblaje/idiomas`.
- `GET /api/automatizacion` · `PUT /api/automatizacion/webhooks` · `POST /api/automatizacion/probar` ·
  `POST /api/automatizacion/token`. Desde este equipo la API no pide clave; desde otro equipo exige
  `Authorization: Bearer <clave>` si creaste una.
- Webhooks: POST JSON `{app, evento, fecha, text, …datos}`; `text` se ve como mensaje en Slack/Discord.

## 5. Clipora Studio (v3.0) — editor tipo CapCut

```
Frontend (web/studio.js + studio2.js + studio.css, SPA sin dependencias, cada archivo aislado en su propio ámbito)
  Timeline UI ──(JSON Core, deshacer/rehacer, autoguardado)──► PUT /api/studio/proyectos/{id}
  Visor <canvas> ◄── <video>/<audio> por clip (proxys ≤720p) + texto, subtítulos, efectos y transiciones
  EditPilot ──► POST /editpilot {mensaje, proyecto} ──► studio_ia.editpilot
                    Claude (JSON estructurado: operaciones) o intérprete local de frases
                    └─► aplicar_op() sobre una COPIA → vista previa → «Aplicar» la vuelve el estado real
Backend
  studio.py          API, medios (proxy, tira de miniaturas, forma de onda, beats), herramientas, cola
  studio_ia.py       EditPilot (operaciones), router de modelos (Strategy: openai | byteplus | compatible),
                     TTS (edge-tts / ElevenLabs / SAPI-say-espeak), clonación de voz, SFX, imagen local
                     (OpenCV: GrabCut/rembg, rostro YuNet, inpainting Telea, CLAHE + Lanczos), plantillas, Insight
  studio_render.py   JSON Core → un solo FFmpeg con filter_complex:
                       color (lienzo) → por clip: recorte, espejo, color/LUT, chroma, escala, giro, opacidad,
                       transición, keyframes (expresiones por tramos) → overlay / blend con enable=between(t)
                       → pista FX → subtítulos (ASS de Clipora) → textos (ASS) → H.264/H.265/ProRes/VP9/GIF
                       audio: atrim/atempo/tono/limpieza/volumen/fundidos → adelay → amix → loudnorm
                     curvas de velocidad = 8 tramos de velocidad constante (igual en visor y render)
                     cola: 1 render pesado a la vez, progreso por -progress, cancelar, respaldo GPU→CPU
Datos: data/clipora/studio/{proyectos/<id>/(proyecto.json, media/, cache/, exports/), disenos/, insight.json,
       ia_config.json, ia_historial.json, voces.json} · claves de IA en secreto.json
```

JSON Core: `{project_id, name, canvas{width,height,fps,aspect_ratio,background_color}, assets[{id,type,kind,file,
proxy_url,metadata{duration,width,height,fps,has_audio,beats,bpm}}], tracks[{id,type:video|audio|text|effect,order,
muted,hidden,locked,solo,clips[{id,asset_id,timeline_start,timeline_end,source_in,source_out,transform{x,y,scale,
rotation,opacity,flip_h,flip_v},crop,fit,blend,speed{mode,value,points},volume,fade_in,fade_out,pitch,reverse,
ai_filters{video_enhancer,noise_remover,voice_enhancer,stabilize},chroma_key,color_grading{exposure,contrast,
saturation,temperature,filter,lut},transition_in,transition_out,keyframes{prop:[{t,v}]},text{…},effect{…}}]}],
captions{language,template_id,y,size,segments[{start,end,text,words[{word,start,end}]}]}, markers[], ai_history[]}`

Borrado seguro (store.py): el proyecto se marca como borrado (no se lista, nadie puede volver a escribirlo), se
matan los FFmpeg/yt-dlp que usan su carpeta, se mueve a `papelera/` y se borra en segundo plano reintentando
hasta que Windows suelte los archivos; al arrancar se termina lo pendiente.

### Studio v3.1 (`studio_pro.py`, `web/studio3.js`)
- `studio_pro.py`: escenas, clips compuestos (render ProRes 4444 con alfa + proxy VP9 con alfa para el visor),
  seguimiento (OpenCV CSRT/KCF/MIL con respaldo por plantilla), reencuadre (YuNet o movimiento), color match /
  auto, kit de marca y fuentes (`studio/marca.json`, `studio/fuentes/` → `ass:fontsdir`), biblioteca `lavfi`,
  separación de voz (Demucs opcional o por canales), guion a video, video largo a cortos, textos a PNG.
- `studio_render.py`: color completo en `filtros_color()` (curves, colorbalance, huesaturation, lutrgb…),
  `_looks()` mezcla filtro/LUT/suavizado con intensidad (split + blend), máscaras PNG (OpenCV) + alphamerge,
  lienzo desenfocado, mosaicos con keyframes, capas de ajuste con `enable`, disolver con superposición, keyframes
  con curvas (smoothstep), textos ASS con contador / brillo / 3D / movimiento, subtítulos bilingües, AV1, HDR,
  solo audio y portada `attached_pic`.
- `web/studio3.js`: pestañas nuevas del inspector y paneles (se conecta a `studio.js` por `window.STX`); el visor
  aplica curvas/tono/ruedas con filtros SVG y máscaras con un lienzo intermedio.

## 6. Lo que no hace (y por qué)

- **Modelos generativos sin clave**: Sora, GPT Image, Seedance y Seedream son servicios de pago en la nube; el AI
  Studio los usa con TU clave (no hay modelos de video generativo que corran en una PC normal).
- **Lip-sync perfecto en diálogos**: lo hace el modelo de video (Sora 2 genera voz y labios); las voces TTS que se
  crean aparte no mueven los labios.
- **App de escritorio empaquetada**: sigue siendo una app local en el navegador (responsiva en tablet y celular).

- **Publicar solo en las redes** (TikTok, YouTube, Instagram, LinkedIn, Facebook, X, Pinterest, Threads,
  Bluesky): las plataformas exigen una app aprobada con OAuth
  por cada cuenta. El programador prepara todo (clip, título, texto, hashtags por red), te avisa a la hora y
  exporta el calendario (.ics); la publicación final es con un clic tuyo, o automática con un webhook a
  Zapier/Make conectados a tus cuentas.
- **App móvil / agente autónomo**: Clipora es una app de escritorio local (se puede abrir desde el celular en
  la misma red Wi-Fi con `--host 0.0.0.0`).
- **Créditos con cobro**: los créditos limitan los minutos procesados por espacio y mes; no hay pasarela de pago.
- **Reencuadre en el XML**: el XML lleva los cortes sobre el video original; el encuadre vertical, subtítulos y
  efectos van en el MP4 renderizado (y en el SRT).
