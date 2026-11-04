<#
.SYNOPSIS
  Stand-in for Invoke-DlpScan.ps1 when testing the web app and worker without a real tenant.
  Replays the Contoso DLP sample (run tests/New-SampleDlpData.ps1 first) for the given tenant and runs the real analysis.
#>
param(
    [Parameter(Mandatory)][string]$TenantId,
    [string]$TenantName = $TenantId,
    [string]$Baseline = 'general-us',
    [int]$Days,
    [string]$StandaloneAppId,
    [string]$SettingsPath
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath
$raw = ConvertFrom-PhcJsonFile (Join-Path $PSScriptRoot 'output/dlp-sample/dlp-raw.json')
$scanId = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$raw.scanId = $scanId; $raw.scannedAt = (Get-Date).ToUniversalTime().ToString('o'); $raw.baseline = $Baseline
$raw.tenant.id = $TenantId; $raw.tenant.name = $TenantName
$dir = Join-Path $settings.run.dataRoot "$TenantId/dlp/$scanId"
Save-PhcJson -Object $raw -Path (Join-Path $dir 'dlp-raw.json')
$model = Invoke-PhcDlpAnalysis -Raw (ConvertFrom-PhcJsonFile (Join-Path $dir 'dlp-raw.json')) -DlpConfig $settings.dlpConfig -Baselines $settings.dlpBaselines -BaselineKey $Baseline -Now ([datetime]'2026-11-03T12:00:00Z')
$model.status = 'Completed'
Save-PhcJson -Object $model -Path (Join-Path $dir 'dlp-model.json')
Save-PhcJson -Object ([ordered]@{ scanId = $scanId; scannedAt = $raw.scannedAt; baseline = $model.baseline.name; status = 'Completed'; summary = $model.summary }) -Path (Join-Path $settings.run.dataRoot "$TenantId/dlp/latest.json")
Write-Output ('PHC-RESULT:' + ([ordered]@{ tenantId = $TenantId; name = $TenantName; status = 'Completed'; scanId = $scanId; summary = $model.summary } | ConvertTo-Json -Compress -Depth 5))
