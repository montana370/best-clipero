@echo off
chcp 65001 >nul
cd /d "%~dp0"
title CLIPORA STUDIO
if not exist ".venv-clipora\Scripts\python.exe" (
  echo Primera vez en esta carpeta: instalando Clipora...
  call CLIPORA_INSTALAR.bat auto
)
call .venv-clipora\Scripts\activate.bat
rem Si la version nueva trae requisitos distintos, se instalan solos antes de abrir
fc /b clipora\requirements.txt .venv-clipora\requisitos-instalados.txt >nul 2>nul
if errorlevel 1 (
  echo Actualizando componentes de Clipora...
  python -m pip install -q -r clipora\requirements.txt && copy /y clipora\requirements.txt .venv-clipora\requisitos-instalados.txt >nul
)
python -m clipora
pause
