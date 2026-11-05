@echo off
rem Double-click to install what the Purview review toolkit needs (PowerShell 7 and the required modules).
rem Options are passed through, e.g.  Install-Prerequisites.cmd -IncludeSharePoint   or   -CheckOnly
set "PWSH=pwsh"
where pwsh >nul 2>nul
if errorlevel 1 (
  echo PowerShell 7 was not found.
  where winget >nul 2>nul
  if errorlevel 1 (
    echo winget is not available. Install PowerShell 7.2 or later from https://aka.ms/powershell and run this again.
    pause
    exit /b 1
  )
  echo Installing PowerShell 7 with winget...
  winget install --id Microsoft.PowerShell --source winget --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo PowerShell 7 install failed.
    pause
    exit /b 1
  )
  rem The current window's PATH is stale after the install, so use the default install location.
  if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" (
    set "PWSH=%ProgramFiles%\PowerShell\7\pwsh.exe"
  ) else (
    echo PowerShell 7 is installed. Close this window and run this file again so it is picked up.
    pause
    exit /b 0
  )
)
"%PWSH%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Prerequisites.ps1" %*
set RC=%ERRORLEVEL%
pause
exit /b %RC%
