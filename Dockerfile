FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HOST=0.0.0.0 \
    CLIPORA_DATA_DIR=/data/clipora \
    HF_HOME=/data/modelos-ia

# Dependencias del sistema: FFmpeg, librerias de OpenCV/Whisper y fuentes para subtitulos ASS
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libgl1 \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender1 \
    libgomp1 \
    fontconfig \
    fonts-dejavu-core \
    fonts-liberation \
    ca-certificates \
    curl \
    git \
    unzip \
    && fc-cache -fv \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Instalar dependencias de Python primero para aprovechar cache de capas
COPY clipora/requirements.txt ./clipora/requirements.txt
RUN pip install --upgrade pip && \
    pip install --no-cache-dir -r clipora/requirements.txt

# Copiar todo el proyecto (interfaz y backend intactos)
COPY . .

# Carpetas de datos y salida por defecto
# /data es el volumen de Railway: proyectos, clips y grabaciones de la cámara se conservan entre versiones
RUN mkdir -p /data/clipora /root/Downloads

EXPOSE 8790

# Arranca Clipora escuchando en el puerto dinamico de Railway sin abrir navegador
CMD ["sh", "-c", "python -m clipora --host 0.0.0.0 --puerto ${PORT:-8790} --sin-navegador"]
