@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js niet gevonden. Installeer de LTS-versie van https://nodejs.org
  pause
  exit /b 1
)

echo Labelprinter starten...
node "%~dp0labelprinter.mjs"
if errorlevel 1 pause
