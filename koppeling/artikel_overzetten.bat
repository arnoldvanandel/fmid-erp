@echo off
rem Snelkoppeling: artikel uit Axapta overzetten naar FMID ERP.
title Artikel naar FMID ERP
cd /d "%~dp0"
:opnieuw
echo.
set "NUMMERS="
set /p NUMMERS=Artikelnummer(s) in Axapta (Enter = stoppen): 
if "%NUMMERS%"=="" goto :eof
python artikel_overzetten.py %NUMMERS% --proef
if errorlevel 1 goto opnieuw
echo.
set "OK="
set /p OK=Overzetten naar FMID ERP? (j/n): 
if /i "%OK%"=="j" python artikel_overzetten.py %NUMMERS%
goto opnieuw
