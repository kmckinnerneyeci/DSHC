# ToolkitVersion: 1.6
#Requires -Version 7.2
<#
.SYNOPSIS
    Installs the PowerShell modules the Purview review toolkit needs. Local installs only; nothing in any tenant is touched.
.DESCRIPTION
    Installs (current user scope, from the PowerShell Gallery) any module that is missing or older than the minimum:
      ExchangeOnlineManagement           3.4.0+  (Exchange and Purview phases)
      Microsoft.Graph.Authentication     2.0.0+  (Graph phase)
      Microsoft.Online.SharePoint.PowerShell     (SharePoint phase, only with -IncludeSharePoint)
    Also reports whether Python 3.9+ is available (optional, for the offline analysis tools in tools/).
.PARAMETER IncludeSharePoint
    Also install Microsoft.Online.SharePoint.PowerShell.
.PARAMETER CheckOnly
    Report what is installed or missing without installing anything.
#>
[CmdletBinding()]
param(
    [switch]$IncludeSharePoint,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'

$required = @(
    @{ Name = 'ExchangeOnlineManagement';       Min = [version]'3.4.0'; Optional = $false }
    @{ Name = 'Microsoft.Graph.Authentication'; Min = [version]'2.0.0'; Optional = $false }
    @{ Name = 'Microsoft.Online.SharePoint.PowerShell'; Min = [version]'0.0.0'; Optional = $true }
)
if (-not $IncludeSharePoint) { $required = $required | Where-Object { -not $_.Optional } }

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
            Install-Module -Name $m.Name -MinimumVersion $m.Min -Scope CurrentUser -Repository PSGallery -Force -AllowClobber
            $now = Get-Module -ListAvailable -Name $m.Name | Sort-Object Version -Descending | Select-Object -First 1
            Write-Host ("[ok]      {0} {1}" -f $m.Name, $now.Version) -ForegroundColor Green
        } catch {
            Write-Host ("[failed]  {0}: {1}" -f $m.Name, $_.Exception.Message) -ForegroundColor Red
            $failed = $true
        }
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
Write-Host 'Prerequisites ready.' -ForegroundColor Green
