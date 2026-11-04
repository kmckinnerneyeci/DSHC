<#
.SYNOPSIS
  Adds a standalone tenant (a test tenant, or a client with no GDAP relationship) by signing in once
  as that tenant's admin. Afterwards it scans like any other client with -Direct.

.DESCRIPTION
  Uses a separate "direct" app registration (auth.directAppId): multi-tenant, the same delegated Graph,
  Exchange and SharePoint permissions as the partner app but WITHOUT the Partner Center permission,
  and "Allow public client flows" = Yes. The first sign-in in each tenant must be a Global Administrator,
  who approves the app for that tenant. The sign-in is stored in data/_direct/<tenantId>.json
  (encrypted with Windows DPAPI on Windows; protect the folder on other systems).

.EXAMPLE
  ./Connect-TestTenant.ps1 -Tenant contosotest.onmicrosoft.com
#>
param(
    [Parameter(Mandatory)][string]$Tenant,     # tenant domain or ID
    [string]$SettingsPath = (Join-Path $PSScriptRoot '../config/settings.json')
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath
$appId = $settings.auth.directAppId
if (-not $appId -or $appId -like '00000000-*') { throw 'Set auth.directAppId in settings.json.' }

$scope = 'https://graph.microsoft.com/.default offline_access'
$dc = Invoke-RestMethod -Method Post -Uri "https://login.microsoftonline.com/$Tenant/oauth2/v2.0/devicecode" -Body @{ client_id = $appId; scope = $scope }
Write-Host ''
Write-Host $dc.message -ForegroundColor Cyan
Write-Host 'Sign in as a Global Administrator of that tenant the first time, and tick "Consent on behalf of your organization".'
$deadline = (Get-Date).AddSeconds([int]$dc.expires_in)
$tok = $null
while (-not $tok -and (Get-Date) -lt $deadline) {
    Start-Sleep -Seconds ([int]$dc.interval)
    try {
        $tok = Invoke-RestMethod -Method Post -Uri "https://login.microsoftonline.com/$Tenant/oauth2/v2.0/token" -Body @{
            grant_type = 'urn:ietf:params:oauth:grant-type:device_code'; client_id = $appId; device_code = $dc.device_code }
    }
    catch {
        $err = ($_.ErrorDetails.Message | ConvertFrom-Json -ErrorAction SilentlyContinue).error
        if ($err -notin 'authorization_pending', 'slow_down') { throw }
    }
}
if (-not $tok) { throw 'Sign-in timed out.' }

$org = @(Invoke-PhcGraph -Token $tok.access_token -Uri '/organization?$select=id,displayName')[0]
$me = Invoke-PhcGraph -Token $tok.access_token -Uri '/me?$select=userPrincipalName'
Save-PhcDirectTenant -Settings $settings -Direct ([ordered]@{
        tenantId = $org.id; displayName = $org.displayName; upn = $me.userPrincipalName
        appId = $appId; addedUtc = (Get-Date).ToUniversalTime().ToString('o'); refreshToken = $tok.refresh_token
    })
Write-Host "Added $($org.displayName) ($($org.id)) as $($me.userPrincipalName)." -ForegroundColor Green
Write-Host "Scan it with: ./scripts/Invoke-HealthCheckScan.ps1 -Direct -Client '$($org.displayName)' -Report"
