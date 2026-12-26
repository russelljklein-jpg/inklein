@echo off
title INKLEIN filming
echo Starting in a few seconds. Leave the mouse and keyboard alone.
echo Ctrl+Alt+S stops it.
start "" /min powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0inklein-demo.ps1" -Film
ping -n 5 127.0.0.1 >nul
