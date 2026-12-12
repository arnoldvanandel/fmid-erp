@echo off
schtasks /Delete /F /TN "FMID Labelprinter" >nul 2>&1
if errorlevel 1 (
  echo Geen autostart-taak gevonden, of verwijderen mislukt.
) else (
  echo Autostart uitgezet. De labelprinter start niet meer automatisch.
)
echo.
echo Draait hij nog? Sluit hem via Taakbeheer ^(node.exe^) of herstart de pc.
pause
