# Clipora Studio — versión web (Railway)

# Servidor de tokens PO para YouTube (bgutil). Ayuda contra el «no eres un bot» en IPs de servidor.
FROM node:22-bookworm-slim AS pot
ARG BGUTIL_VERSION=2.0.2
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 -b ${BGUTIL_VERSION} https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /src \
    && cd /src/server && npm ci --no-audit --no-fund && npx tsc && npm prune --omit=dev \
    && mkdir -p /opt/bgutil && cp -r build node_modules package.json /opt/bgutil/

FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
        ffmpeg ca-certificates curl unzip libglib2.0-0 \
        fontconfig fonts-dejavu-core fonts-liberation2 fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# Fuentes de los estilos de subtítulos (Google Fonts, licencia OFL). Si alguna no baja, se usa otra parecida.
RUN mkdir -p /usr/share/fonts/truetype/clipora && cd /usr/share/fonts/truetype/clipora && \
    for f in anton/Anton-Regular.ttf bebasneue/BebasNeue-Regular.ttf montserrat/Montserrat%5Bwght%5D.ttf \
             poppins/Poppins-Bold.ttf poppins/Poppins-Black.ttf oswald/Oswald%5Bwght%5D.ttf \
             archivoblack/ArchivoBlack-Regular.ttf; do \
        curl -fsSL -o "$(basename "$f" | sed 's/%5B/[/;s/%5D/]/')" "https://raw.githubusercontent.com/google/fonts/main/ofl/$f" || true; \
    done && fc-cache -f

# Node + servidor de tokens PO (escucha solo en 127.0.0.1:4416, yt-dlp lo usa solo con el plugin)
COPY --from=pot /usr/local/bin/node /usr/local/bin/node
COPY --from=pot /opt/bgutil /opt/bgutil

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 \
    CLIPORA_DATA_DIR=/data HOST=0.0.0.0 HF_HOME=/data/modelos-ia
WORKDIR /app
COPY clipora/requirements.txt .
RUN pip install -r requirements.txt bgutil-ytdlp-pot-provider==2.0.2
COPY clipora ./clipora
RUN mkdir -p /data

# Railway da el puerto en PORT. La contraseña de acceso va en la variable CLIPORA_PASSWORD.
# Primero arranca el servidor de tokens PO en segundo plano y luego Clipora.
CMD ["sh", "-c", "node /opt/bgutil/build/main.js & exec python -m clipora --sin-navegador"]
