# Notas para Claude Code

## Videos animados con Lemo-Opuscar

Este repo tiene activado el plugin **Lemo-Opuscar** (`.claude/settings.json`,
repo `lemomo-ai/lemo-opuscar`). Úsalo cuando pidan un video animado en un estilo
de cine (escenas de mar/océano, playa, historias de la pestaña **Animados**).

- Es aparte de `index.html`: no cambia la página web. Genera un video MP4 propio
  hecho en código (Node + Chromium + ffmpeg) en una carpeta `videos-lemo/<nombre>/`.
- Guion y personajes: se pueden tomar de los nichos y diálogos de la pestaña
  Animados (`index.html`, bloques `ANIMADOS: CONTENIDO / GUIONES / PERSONAJES`).
- Formato por defecto: vertical 1080x1920 para TikTok, con voz en español.
- Estilos que van bien con el mar y con dibujos animados: `watercolor`,
  `cel-anime-80s`, `midcentury-toon`, `rubber-hose`, `lowpoly-island`,
  `crayon-world`, `ukiyoe` (olas), `paper-popup`, `ink-wash`, `isometric-picture-book`.
- No subir a git los videos renderizados ni `node_modules` (ver `.gitignore`).
