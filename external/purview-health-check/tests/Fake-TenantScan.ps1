<#
.SYNOPSIS
  Stand-in for Invoke-TenantScan.ps1 when testing the web app and worker without a real tenant.
  Replays the Contoso sample scan (run tests/New-SampleData.ps1 first) as a new scan of the given tenant,
  then runs the real offline pipeline (comparison, history, findings) on it.
#>
param(
    [Parameter(Mandatory)][string]$TenantId,
    [string]$TenantName = $TenantId,
    [string]$StandaloneAppId,
    [string]$SettingsPath
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath
$sampleDir = Join-Path $PSScriptRoot 'output/data/7c1e5a2b-0d4f-4b8e-9a61-2f3c8d9e1a47'
$state = Get-PhcTenantState -Settings $settings -TenantId $TenantId
# First fake scan replays the October sample, later ones the November sample, so the comparison has changes to find.
$sampleScan = if ($state.lastScanId) { '20261102-020000' } else { '20261001-020000' }
$scan = ConvertFrom-PhcJsonFile (Join-Path $sampleDir "$sampleScan/scan.json")
$scanId = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$scan.scanId = $scanId
$scan.scannedAt = (Get-Date).ToUniversalTime().ToString('o')
$scan.tenant.id = $TenantId
$scan.tenant.name = $TenantName
$scan.tenant.access = $(if ($StandaloneAppId) { 'Standalone' } else { 'GDAP' })
$dir = Join-Path $settings.run.dataRoot "$TenantId/$scanId"
Save-PhcJson -Object $scan -Path (Join-Path $dir 'scan.json')
'fake scan log' | Set-Content (Join-Path $dir 'scan.log')
$summary = Complete-PhcTenantResults -Settings $settings -Scan (ConvertFrom-PhcJsonFile (Join-Path $dir 'scan.json')) -State $state -ScanDir $dir
Write-Output ('PHC-RESULT:' + ($summary | ConvertTo-Json -Compress))
