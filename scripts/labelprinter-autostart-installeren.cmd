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

set "VBS=%~dp0labelprinter-achtergrond.vbs"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if not exist "%STARTUP%" mkdir "%STARTUP%"

echo Autostart in Startup-map zetten...
> "%STARTUP%\FMID-Labelprinter.vbs" (
  echo ' Automatisch gezet door labelprinter-autostart-installeren.cmd
  echo Set s = CreateObject("WScript.Shell"^)
  echo s.Run "wscript.exe ""%VBS%""", 0, False
)

echo Autostart in register (HKCU Run)...
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "FMID Labelprinter" /t REG_SZ /d "wscript.exe \"%VBS%\"" /f >nul

echo Autostart-taak (lukt niet altijd zonder rechten)...
schtasks /Create /F /TN "FMID Labelprinter" /SC ONLOGON /RL LIMITED /TR "wscript.exe \"%VBS%\"" >nul 2>&1
if errorlevel 1 (
  echo Geplande taak overgeslagen ^(geen rechten^). Startup-map + register zijn gezet.
) else (
  echo Geplande taak gezet.
)

echo Oude labelprinter stoppen (poort 8791)...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"127.0.0.1:8791 .*LISTENING"') do taskkill /F /PID %%p >nul 2>&1
timeout /t 2 /nobreak >nul

echo.
echo Klaar. De labelprinter start automatisch na opnieuw inloggen.
echo Log: %%LOCALAPPDATA%%\FMID\labelprinter.log  en  %CD%\labelprinter.log
echo.
echo Start hem nu ook meteen...
wscript.exe "%VBS%"
timeout /t 5 /nobreak >nul
curl -s -m 3 http://127.0.0.1:8791/printers
echo.
echo.
echo Test in Chrome: Labels, Ctrl+F5, printers zoeken.
echo Uitzetten: labelprinter-autostart-uitzetten.cmd
pause
