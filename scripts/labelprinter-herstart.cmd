@echo off
setlocal
cd /d "%~dp0\.."
set "VBS=%~dp0labelprinter-achtergrond.vbs"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if not exist "%STARTUP%" mkdir "%STARTUP%"

echo Autostart herstellen (Startup + register)...
> "%STARTUP%\FMID-Labelprinter.vbs" (
  echo ' Automatisch gezet door labelprinter-herstart.cmd
  echo Set s = CreateObject("WScript.Shell"^)
  echo s.Run "wscript.exe ""%VBS%""", 0, False
)
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "FMID Labelprinter" /t REG_SZ /d "wscript.exe \"%VBS%\"" /f >nul
schtasks /Create /F /TN "FMID Labelprinter" /SC ONLOGON /RL LIMITED /TR "wscript.exe \"%VBS%\"" >nul 2>&1

echo Oude labelprinter stoppen...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"127.0.0.1:8791 .*LISTENING"') do taskkill /F /PID %%p >nul 2>&1
timeout /t 2 /nobreak >nul
echo Starten...
wscript.exe "%VBS%"
timeout /t 8 /nobreak >nul
curl -s -m 5 http://127.0.0.1:8791/printers
echo.
echo Klaar. Printers zouden nu zichtbaar moeten zijn.
pause
