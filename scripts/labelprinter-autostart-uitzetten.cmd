@echo off
setlocal
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
del /F /Q "%STARTUP%\FMID-Labelprinter.vbs" >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "FMID Labelprinter" /f >nul 2>&1
schtasks /Delete /F /TN "FMID Labelprinter" >nul 2>&1
echo Autostart uitgezet (Startup-map, register, geplande taak).
echo Draait hij nog? Sluit node.exe via Taakbeheer of herstart de pc.
pause
