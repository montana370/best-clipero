@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === CLIPORA STUDIO: instalacion ===
where ffmpeg >nul 2>nul || (echo Falta FFmpeg. Instalalo con:  winget install Gyan.FFmpeg   y vuelve a ejecutar este archivo. & pause & exit /b 1)
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
if not exist ".venv-clipora\Scripts\python.exe" %PY% -m venv .venv-clipora
if not exist ".venv-clipora\Scripts\python.exe" (echo No se pudo crear el entorno. Instala Python 3.11+ desde python.org & pause & exit /b 1)
call .venv-clipora\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r clipora\requirements.txt && copy /y clipora\requirements.txt .venv-clipora\requisitos-instalados.txt >nul
echo.
echo Listo. Abre CLIPORA_INICIAR.bat
if "%~1"=="" pause
