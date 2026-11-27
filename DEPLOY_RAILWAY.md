# Despliegue de Clipora Studio en Railway

Este paquete ya contiene todo el proyecto original intacto mas la configuracion lista para Railway (`Dockerfile`, `railway.toml`, `.dockerignore` y `.gitignore`).

## Pasos para obtener tu link de Railway

1. **Crea un repositorio en GitHub** (puede ser privado) y sube todo el contenido de esta carpeta (asegurate de que `Dockerfile`, `railway.toml` y la carpeta `clipora/` queden en la raiz del repositorio).
2. **Despliega en Railway**:
   - Entra a https://railway.app -> **New Project** -> **Deploy from GitHub repo**.
   - Selecciona tu repositorio. Railway detectara `railway.toml` y construira el contenedor automaticamente.
3. **Agrega almacenamiento persistente (recomendado)**:
   - Dentro de tu servicio en Railway ve a **Volumes** -> **Add Volume**.
   - En **Mount Path** escribe: `/app/data/clipora`
4. **Genera tu link publico**:
   - Ve a **Settings** -> **Networking** -> **Generate Domain**.
   - Railway te dara tu URL (ejemplo: `https://clipora-studio-production.up.railway.app`).
   - Verifica abriendo `/salud` al final de la URL: debe devolver `{"ok": true, ...}`.

## Notas importantes
- **Claves de IA (Anthropic, Pexels, ElevenLabs):** Configuralas dentro de la web en **Ajustes**, no las subas a GitHub.
- **No pongas `api_token` en Ajustes > Automatizacion** mientras uses la interfaz desde el navegador en Railway, porque el navegador entra desde una IP externa y el middleware bloquearia las peticiones `/api/` si no llevan cabecera `Authorization: Bearer`.
