# ToolkitVersion: 1.9
<#
.SYNOPSIS
    Starts the Purview Review web interface on this computer (http://127.0.0.1 only) and opens it in the browser.
.DESCRIPTION
    The interface runs the read-only toolkit scripts for you: setup checks, access preflight, read-only review
    requests, collection and offline analysis. Sign-in happens in the browser. Nothing is reachable from other
    computers, and each start creates a new session token that is part of the address it opens.
.PARAMETER Port
    Local port (default 8765; the next free port is used if it is busy).
.PARAMETER DataFolder
    Where exports, preflights and requests are kept (default: %USERPROFILE%\PurviewReviewWorkspace).
.PARAMETER NoBrowser
    Do not open the browser automatically; copy the printed address instead.
#>
[CmdletBinding()]
param(
    [ValidateRange(0, 65535)][int]$Port = 8765,
    [string]$DataFolder,
    [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host 'Node.js 18 or later is needed to run the interface.' -ForegroundColor Yellow
    Write-Host 'Install it with:  winget install OpenJS.NodeJS.LTS   (then open a new window and run this again)'
    exit 1
}
$major = [int]((& node --version) -replace '^v(\d+).*', '$1')
if ($major -lt 18) { Write-Host "Node.js $(& node --version) is too old; version 18 or later is needed." -ForegroundColor Yellow; exit 1 }

$env:PWSH_PATH = (Get-Process -Id $PID).Path
$serverArgs = @((Join-Path $PSScriptRoot 'server.js'), '--port', $Port)
if ($DataFolder) { $serverArgs += @('--data', $DataFolder) }
if ($NoBrowser) { $serverArgs += '--no-open' }
& node @serverArgs
exit $LASTEXITCODE
