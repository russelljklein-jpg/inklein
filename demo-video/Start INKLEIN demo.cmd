@echo off
title INKLEIN demo
set "HERE=%~dp0"
set "OKFILE=%TEMP%\inklein-demo-open.txt"
if not exist "%HERE%inklein-demo.ps1" goto unzip
if not exist "%HERE%steps.json" goto unzip
if exist "%OKFILE%" del "%OKFILE%"
echo Opening the INKLEIN demo window. This can take up to 20 seconds...
start "" /min powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "%HERE%inklein-demo.ps1"
set /a N=0
:wait
if exist "%OKFILE%" exit /b 0
set /a N+=1
if %N% geq 30 goto failed
ping -n 2 127.0.0.1 >nul
goto wait
:failed
echo.
echo It did not open. Trying again here, so any error shows below.
echo.
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%HERE%inklein-demo.ps1"
echo.
echo If there is an error above, take a picture of this window and send it to Claude.
pause
exit /b 1
:unzip
echo.
echo The other files are missing, because this was opened from inside the zip.
echo.
echo 1. Close this window.
echo 2. Right-click "INKLEIN demo.zip" and choose Extract All, then Extract.
echo 3. In the new folder, double-click "Start INKLEIN demo" again.
echo.
pause
exit /b 1
