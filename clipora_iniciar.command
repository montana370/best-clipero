#!/bin/bash
# macOS / Linux: doble clic (o ./clipora_iniciar.command). Requiere: brew install ffmpeg python
cd "$(dirname "$0")"
if [ ! -x .venv-clipora/bin/python ]; then
  python3 -m venv .venv-clipora
fi
if ! cmp -s clipora/requirements.txt .venv-clipora/requisitos-instalados.txt; then
  echo "Instalando / actualizando componentes de Clipora…"
  .venv-clipora/bin/pip install -q -r clipora/requirements.txt && cp clipora/requirements.txt .venv-clipora/requisitos-instalados.txt
fi
.venv-clipora/bin/python -m clipora
