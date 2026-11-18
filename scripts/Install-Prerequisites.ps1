# ToolkitVersion: 2.16
#Requires -Version 7.2
<#
.SYNOPSIS
    Installs the PowerShell modules the Purview review toolkit needs. Local installs only; nothing in any tenant is touched.
.DESCRIPTION
    Installs (current user scope, from the PowerShell Gallery) any module that is missing or older than the minimum:
      ExchangeOnlineManagement           3.4.0+  (Exchange and Purview phases)
      Microsoft.Graph.Authentication     2.0.0+  (Graph phase)
      Microsoft.Online.SharePoint.PowerShell 16.0.0+ (SharePoint phase; the phase itself needs the SharePoint Administrator role)
    Also installs Node.js LTS with winget if missing (needed for the web interface in ui/), and reports whether Python 3.9+ is available (optional, for the offline analysis tools in tools/).

    Modules are saved to %LOCALAPPDATA%\PurviewReview\Modules (override with $env:PURVIEW_REVIEW_MODULES), which the
    toolkit adds to PSModulePath when it loads. This avoids OneDrive: when Documents is synced, OneDrive can rename
    Documents\PowerShell to PowerShell-<COMPUTERNAME>, and modules installed there are then not found.
.PARAMETER SkipSharePoint
    Do not install Microsoft.Online.SharePoint.PowerShell (for reviewers who will not run the SharePoint phase).
.PARAMETER IncludeSharePoint
    Kept for older instructions; SharePoint is now installed by default.
.PARAMETER CheckOnly
    Report what is installed or missing without installing anything.
.PARAMETER UseCurrentUserScope
    Use Install-Module -Scope CurrentUser (Documents\PowerShell\Modules) instead of the toolkit module folder.
#>
[CmdletBinding()]
param(
    [switch]$IncludeSharePoint,
    [switch]$SkipSharePoint,
    [switch]$CheckOnly,
    [switch]$UseCurrentUserScope
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'PurviewReview.Common.psm1') -Force
$moduleFolder = Get-ReviewModuleFolder

$required = @(
    @{ Name = 'ExchangeOnlineManagement';       Min = [version]'3.4.0'; Optional = $false }
    @{ Name = 'Microsoft.Graph.Authentication'; Min = [version]'2.0.0'; Optional = $false }
    @{ Name = 'Microsoft.Online.SharePoint.PowerShell';     Min = [version]'16.0.0'; Optional = $true }
)
    if ($SkipSharePoint) { $required = $required | Where-Object { -not $_.Optional } }

$missing = @()
foreach ($m in $required) {
    $have = Get-Module -ListAvailable -Name $m.Name | Sort-Object Version -Descending | Select-Object -First 1
    if ($have -and $have.Version -ge $m.Min) {
        Write-Host ("[ok]      {0} {1}" -f $m.Name, $have.Version) -ForegroundColor Green
    } else {
        $state = if ($have) { "found $($have.Version), need $($m.Min)+" } else { 'not installed' }
        Write-Host ("[missing] {0} ({1})" -f $m.Name, $state) -ForegroundColor Yellow
        $missing += $m
    }
}

if ($missing -and -not $CheckOnly) {
    if (-not (Get-PSRepository -Name PSGallery -ErrorAction SilentlyContinue)) {
        throw 'The PSGallery repository is not registered on this computer.'
    }
    if ((Get-PSRepository -Name PSGallery).InstallationPolicy -ne 'Trusted') {
        Write-Host 'Trusting PSGallery for this user so modules install without prompts.'
        Set-PSRepository -Name PSGallery -InstallationPolicy Trusted
    }
    foreach ($m in $missing) {
        Write-Host ("Installing {0} ..." -f $m.Name)
        try {
            if ($UseCurrentUserScope) {
                Install-Module -Name $m.Name -MinimumVersion $m.Min -Scope CurrentUser -Repository PSGallery -Force -AllowClobber
            }
            else {
                New-Item -ItemType Directory -Path $moduleFolder -Force | Out-Null
                Save-Module -Name $m.Name -MinimumVersion $m.Min -Path $moduleFolder -Repository PSGallery -Force
                Add-ReviewModulePath
            }
            $now = Get-Module -ListAvailable -Name $m.Name | Sort-Object Version -Descending | Select-Object -First 1
            Write-Host ("[ok]      {0} {1}" -f $m.Name, $now.Version) -ForegroundColor Green
        } catch {
            Write-Host ("[failed]  {0}: {1}" -f $m.Name, $_.Exception.Message) -ForegroundColor Red
            $failed = $true
        }
    }
}

$nodeOk = $false
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $nodeVer = (& $nodeCmd.Source --version 2>&1 | Out-String).Trim()
    if ($nodeVer -match '^v(\d+)' -and [int]$Matches[1] -ge 18) {
        Write-Host "[ok]      Node.js $nodeVer (web interface)" -ForegroundColor Green
        $nodeOk = $true
    } else {
        Write-Host "[missing] Node.js 18+ (found $nodeVer)" -ForegroundColor Yellow
    }
} else {
    Write-Host '[missing] Node.js 18+ (needed for the web interface in ui/)' -ForegroundColor Yellow
}
if (-not $nodeOk) {
    if ($CheckOnly) { $missing += @{ Name = 'Node.js' } }
    elseif (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host 'Installing Node.js LTS with winget ...'
        winget install --id OpenJS.NodeJS.LTS --source winget --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -eq 0) { Write-Host '[ok]      Node.js installed. Open a new window before starting the web interface.' -ForegroundColor Green }
        else { Write-Host '[failed]  Node.js install failed.' -ForegroundColor Red; $failed = $true }
    } else {
        Write-Host '[failed]  winget not available. Install Node.js LTS from https://nodejs.org' -ForegroundColor Red
        $failed = $true
    }
}

$py = $null
foreach ($c in 'python', 'py', 'python3') {
    $cmd = Get-Command $c -ErrorAction SilentlyContinue
    if ($cmd) {
        $out = & $cmd.Source --version 2>&1 | Out-String
        if ($out -match 'Python (\d+\.\d+)') { $py = $out.Trim(); break }
    }
}
if ($py) { Write-Host "[ok]      $py (optional, for tools/)" -ForegroundColor Green }
else     { Write-Host '[info]    Python 3.9+ not found (optional; needed only for tools/ analysis. Install with: winget install Python.Python.3.12)' -ForegroundColor DarkYellow }

if ($failed) { exit 1 }
if ($missing -and $CheckOnly) { exit 2 }
if (-not $UseCurrentUserScope) { Write-Host "Toolkit module folder: $moduleFolder" }
Write-Host 'Prerequisites ready.' -ForegroundColor Green
