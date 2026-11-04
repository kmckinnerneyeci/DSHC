<#
.SYNOPSIS
  Builds the branded Word report for one or more clients from their latest stored scan.
  No tenant access needed, so it can be run any time after a scan.

.EXAMPLE
  ./New-ClientReport.ps1 -Client 'Contoso Dental'
.EXAMPLE
  ./New-ClientReport.ps1 -TenantId 7c1e5a2b-0d4f-4b8e-9a61-2f3c8d9e1a47 -OutFolder C:\Reports
#>
param(
    [string[]]$TenantId,
    [string[]]$Client,
    [string]$OutFolder,
    [string]$SettingsPath = (Join-Path $PSScriptRoot '../config/settings.json')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $root 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath

$ids = @($TenantId)
if ($Client) {
    # Match against names stored with each client's last scan, so this works offline.
    foreach ($d in Get-ChildItem -Directory $settings.run.dataRoot -ErrorAction SilentlyContinue) {
        $st = Join-Path $d.FullName 'state.json'
        if (Test-Path $st) { $s = ConvertFrom-PhcJsonFile $st; foreach ($n in $Client) { if ($s.tenantName -like $n) { $ids += $s.tenantId } } }
    }
}
$ids = @($ids | Where-Object { $_ } | Sort-Object -Unique)
if (-not $ids) { throw 'No matching client with a stored scan.' }

$generator = Join-Path $root 'report/generate-report.js'
foreach ($id in $ids) {
    $tenantDir = Join-Path $settings.run.dataRoot $id
    $nodeArgs = @($generator, '--tenant-dir', $tenantDir, '--settings', (Resolve-Path $SettingsPath).Path)
    if ($OutFolder) {
        $st = ConvertFrom-PhcJsonFile (Join-Path $tenantDir 'state.json')
        $name = ("$($st.tenantName)" -replace '[^\w.-]+', '-')
        $nodeArgs += @('--out', (Join-Path $OutFolder "$name-Health-Check-$((Get-Date).ToString('yyyy-MM-dd')).docx"))
    }
    $out = & node @nodeArgs
    if ($LASTEXITCODE -ne 0) { Write-Warning "Report failed for $id"; continue }
    Write-Host "Report: $out"
    # DLP Review, when a DLP deep scan has been run for this client.
    if (Test-Path (Join-Path $tenantDir 'dlp/latest.json')) {
        $dlpArgs = @((Join-Path $root 'report/generate-dlp-report.js'), '--tenant-dir', $tenantDir, '--settings', (Resolve-Path $SettingsPath).Path)
        if ($OutFolder) { $dlpArgs += @('--out', (Join-Path $OutFolder "$name-DLP-Review-$((Get-Date).ToString('yyyy-MM-dd')).docx")) }
        $dout = & node @dlpArgs
        if ($LASTEXITCODE -ne 0) { Write-Warning "DLP report failed for $id" } else { Write-Host "DLP report: $dout" }
    }
}
