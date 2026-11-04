<#
.SYNOPSIS
  Pushes consent for the scan app into client tenants through the Partner Center application consents API.
  Run once per client before its first scan, and again after adding permissions to the app.

.EXAMPLE
  ./Initialize-PartnerConsent.ps1 -Client 'Contoso Dental'
.EXAMPLE
  ./Initialize-PartnerConsent.ps1 -AllClients     # consent only; it does not scan anything
#>
param(
    [string[]]$Client,
    [string[]]$TenantId,
    [switch]$AllClients,
    [string]$SettingsPath = (Join-Path $PSScriptRoot '../config/settings.json')
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath

$customers = @(Get-PhcGdapCustomers -Settings $settings)
$targets = if ($AllClients) { $customers }
           elseif ($TenantId) { $customers | Where-Object { $TenantId -contains $_.tenantId } }
           elseif ($Client) { foreach ($n in $Client) { $customers | Where-Object displayName -like $n } }
           else { throw 'Use -Client, -TenantId or -AllClients.' }

foreach ($c in $targets) {
    try {
        Set-PhcCustomerConsent -Settings $settings -CustomerTenantId $c.tenantId
        Write-Host "Consented: $($c.displayName)"
    }
    catch { Write-Warning "Failed: $($c.displayName): $($_.Exception.Message)" }
}
