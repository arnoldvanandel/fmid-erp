@echo off
setlocal
cd /d "%~dp0\.."
set UIT=%CD%\diagnose.txt
echo FMID labelprinter diagnose %DATE% %TIME% > "%UIT%"
echo Gebruiker: %USERNAME% >> "%UIT%"
echo Map: %CD% >> "%UIT%"
echo. >> "%UIT%"
echo === Node === >> "%UIT%"
where node >> "%UIT%" 2>&1
node -v >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === Taak === >> "%UIT%"
schtasks /Query /TN "FMID Labelprinter" /V /FO LIST >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === Poort 8791 === >> "%UIT%"
netstat -ano | findstr ":8791" >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === Status === >> "%UIT%"
curl -s -m 5 http://127.0.0.1:8791/printers >> "%UIT%" 2>&1
echo. >> "%UIT%"
curl -s -m 15 http://127.0.0.1:8791/printers >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === COM-poorten === >> "%UIT%"
powershell -NoProfile -Command "[System.IO.Ports.SerialPort]::GetPortNames()" >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === Windows-printers === >> "%UIT%"
powershell -NoProfile -Command "Get-Printer | Select Name,PortName,PrinterStatus | Format-Table -AutoSize | Out-String -Width 200" >> "%UIT%" 2>&1
echo === Config === >> "%UIT%"
type "%LOCALAPPDATA%\FMID\labelprinter.json" >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === Oud log (laatste regels) === >> "%UIT%"
powershell -NoProfile -Command "Get-Content '%LOCALAPPDATA%\FMID\labelprinter.log' -Tail 40" >> "%UIT%" 2>&1
echo. >> "%UIT%"
echo === Proef: labelprinter direct starten (10 s) === >> "%UIT%"
netstat -ano | findstr /r /c:"127.0.0.1:8791 .*LISTENING" >nul
if errorlevel 1 (
  start "" /b cmd /c "node scripts\labelprinter.mjs >> "%UIT%" 2>&1"
  timeout /t 10 /nobreak >nul
  curl -s -m 5 http://127.0.0.1:8791/printers >> "%UIT%" 2>&1
) else (
  echo Draait al. >> "%UIT%"
)
echo.
echo Klaar. Resultaat staat in %UIT%
echo Laat dit venster open: als de proef de labelprinter heeft gestart, stopt hij bij sluiten.
pause
