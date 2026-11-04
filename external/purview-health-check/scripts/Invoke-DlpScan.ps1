<#
.SYNOPSIS
  DLP deep scan for one client: rule logic, 30 days of real activity, coverage against a baseline,
  noise and chain of custody. Read-only. Called by the web app's worker; can also be run by hand.

.EXAMPLE
  ./Invoke-DlpScan.ps1 -TenantId <id> -TenantName 'Contoso Dental' -Baseline healthcare
#>
param(
    [Parameter(Mandatory)][string]$TenantId,
    [string]$TenantName = $TenantId,
    [string]$Baseline = 'general-us',   # a key from config/dlp-baselines.json
    [int]$Days,
    [string]$StandaloneAppId,     # standalone tenant: app-only with the certificate in $env:PHC_STANDALONE_CERT (base64 PFX)
    [string]$SettingsPath = (Join-Path $PSScriptRoot '../config/settings.json')
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'src/PurviewHealthCheck.psm1') -Force
Import-Module ExchangeOnlineManagement -MinimumVersion 3.8.0 -ErrorAction Stop
$settings = Get-PhcSettings -Path $SettingsPath
if ($StandaloneAppId) {
    $pfx = [Convert]::FromBase64String($env:PHC_STANDALONE_CERT)
    $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($pfx, [string]$env:PHC_STANDALONE_CERT_PASSWORD, 'EphemeralKeySet')
    Register-PhcStandaloneTenant -TenantId $TenantId -AppId $StandaloneAppId -Certificate $cert
}
try { $summary = Invoke-PhcDlpScan -Settings $settings -TenantId $TenantId -TenantName $TenantName -Baseline $Baseline -Days $Days }
catch { $summary = [ordered]@{ tenantId = $TenantId; name = $TenantName; status = 'Failed'; error = $_.Exception.Message } }
Write-Output ('PHC-RESULT:' + ($summary | ConvertTo-Json -Compress -Depth 5))
