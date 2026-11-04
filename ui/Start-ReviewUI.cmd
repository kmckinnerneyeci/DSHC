@echo off
rem Double-click to start the Purview Review web interface (runs on this computer only).
where pwsh >nul 2>nul
if errorlevel 1 (
  echo PowerShell 7 is needed. Install it with:  winget install Microsoft.PowerShell
  pause
  exit /b 1
)
pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-ReviewUI.ps1" %*
if errorlevel 1 pause
