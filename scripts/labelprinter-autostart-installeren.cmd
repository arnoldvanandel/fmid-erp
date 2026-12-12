@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js niet gevonden. Installeer de LTS-versie van https://nodejs.org
  pause
  exit /b 1
)

if not exist "%~dp0labelprinter.mjs" (
  echo labelprinter.mjs ontbreekt in deze map.
  pause
  exit /b 1
)

if not exist "%~dp0labelprinter-achtergrond.vbs" (
  echo labelprinter-achtergrond.vbs ontbreekt in deze map.
  pause
  exit /b 1
)

schtasks /Create /F /TN "FMID Labelprinter" /SC ONLOGON /RL LIMITED /TR "wscript.exe \"%~dp0labelprinter-achtergrond.vbs\""
if errorlevel 1 (
  echo Taak aanmaken mislukt.
  pause
  exit /b 1
)

echo.
echo Klaar. De labelprinter start automatisch na opnieuw inloggen of herstarten.
echo Logbestand: %LOCALAPPDATA%\FMID\labelprinter.log
echo.
echo Start hem nu ook meteen op de achtergrond...
wscript.exe "%~dp0labelprinter-achtergrond.vbs"
echo.
echo Uitzetten later: labelprinter-autostart-uitzetten.cmd
pause
