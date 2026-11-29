@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-TwinDesk.ps1"
if errorlevel 1 (
  echo.
  echo TwinDesk could not be started. Review the error above.
  pause
)
