<#
.SYNOPSIS
  Scans one client tenant. Called by Invoke-HealthCheckScan.ps1 in its own process; can also be run by hand.
#>
param(
    [Parameter(Mandatory)][string]$TenantId,
    [string]$TenantName = $TenantId,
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
try {
    $summary = Invoke-PhcTenantScan -Settings $settings -TenantId $TenantId -TenantName $TenantName
}
catch {
    $summary = [ordered]@{ tenantId = $TenantId; name = $TenantName; status = 'Failed'; error = $_.Exception.Message }
}
# The batch runner reads this line.
Write-Output ('PHC-RESULT:' + ($summary | ConvertTo-Json -Compress))
