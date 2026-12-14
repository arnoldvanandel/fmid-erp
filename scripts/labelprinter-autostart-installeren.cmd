@echo off
setlocal
cd /d "%~dp0\.."

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js niet gevonden. Installeer de LTS-versie van https://nodejs.org
  echo Vink "Add to PATH" aan. Herstart daarna deze installatie.
  pause
  exit /b 1
)

if not exist "%~dp0labelprinter.mjs" (
  echo labelprinter.mjs ontbreekt in scripts\
  pause
  exit /b 1
)

if not exist "%~dp0labelprinter-achtergrond.vbs" (
  echo labelprinter-achtergrond.vbs ontbreekt.
  pause
  exit /b 1
)

echo Pakketten controleren (serialport, sharp)...
call npm install --omit=dev
if errorlevel 1 (
  echo npm install mislukt.
  pause
  exit /b 1
)

schtasks /Create /F /TN "FMID Labelprinter" /SC ONLOGON /RL LIMITED /TR "wscript.exe \"%~dp0labelprinter-achtergrond.vbs\""
if errorlevel 1 (
  echo Taak aanmaken mislukt.
  pause
  exit /b 1
)

echo Oude labelprinter stoppen (poort 8791)...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"127.0.0.1:8791 .*LISTENING"') do taskkill /F /PID %%p >nul 2>&1
timeout /t 2 /nobreak >nul

echo.
echo Klaar. De labelprinter start automatisch na opnieuw inloggen of herstarten.
echo Logbestand: %LOCALAPPDATA%\FMID\labelprinter.log
echo.
echo Start hem nu ook meteen op de achtergrond...
wscript.exe "%~dp0labelprinter-achtergrond.vbs"
timeout /t 3 /nobreak >nul
echo.
echo Test in Chrome: Labels openen, printers zoeken.
echo ANBO-printer kiezen: Toshiba B-472 (COM3) of de COM die in Apparaatbeheer staat.
echo.
echo Uitzetten later: labelprinter-autostart-uitzetten.cmd
pause
