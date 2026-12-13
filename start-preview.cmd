@echo off
powershell.exe -NoProfile -Command "& '%~dp0start-preview.ps1'"
if errorlevel 1 (
  echo Preview could not start. Read the error above.
  pause
  exit /b 1
)
start "" "http://127.0.0.1:8765/dist/index.html"
