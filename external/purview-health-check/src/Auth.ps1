# Secure Application Model (SAM) authentication over GDAP.
# One multi-tenant app + one service account in the partner tenant. Delegated permissions only:
# GDAP does not allow app-only consent into customer tenants.

$script:PhcTokenCache = @{}
$script:PhcSecrets = $null

function Get-PhcSecrets {
    param([Parameter(Mandatory)]$Settings)
    if ($script:PhcSecrets) { return $script:PhcSecrets }
    $src = $Settings.auth.secretSource
    switch ($src) {
        'KeyVault' {
            Import-Module Az.Accounts, Az.KeyVault -ErrorAction Stop
            if (-not (Get-AzContext)) { Connect-AzAccount -Identity | Out-Null }   # managed identity on the scan host
            $kv = $Settings.auth.keyVaultName
            $read = { param($n) if ($n) { try { Get-AzKeyVaultSecret -VaultName $kv -Name $n -AsPlainText } catch { $null } } }
            $script:PhcSecrets = @{
                AppSecret       = & $read $Settings.auth.appSecretName
                RefreshToken    = & $read $Settings.auth.refreshTokenName
                DirectAppSecret = & $read $Settings.auth.directAppSecretName
            }
        }
        'Environment' {
            # For development and test tenants.
            $script:PhcSecrets = @{ AppSecret = $env:PHC_APP_SECRET; RefreshToken = $env:PHC_REFRESH_TOKEN; DirectAppSecret = $env:PHC_DIRECT_APP_SECRET }
        }
        default { throw "Unknown auth.secretSource '$src' (use KeyVault or Environment)" }
    }
    return $script:PhcSecrets
}

# ---------- Standalone mode: the app's own read access in a tenant with no GDAP (approved once by its admin) ----------

$script:PhcStandalone = @{}

function Register-PhcStandaloneTenant {
    <# Marks a tenant as standalone for this run: tokens come from the app's certificate, not a user sign-in. #>
    param(
        [Parameter(Mandatory)][string]$TenantId,
        [Parameter(Mandatory)][string]$AppId,
        [Parameter(Mandatory)][System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate
    )
    $script:PhcStandalone[$TenantId] = @{ AppId = $AppId; Certificate = $Certificate }
}

function Get-PhcStandaloneTenant { param([string]$TenantId) $script:PhcStandalone[$TenantId] }

# ---------- Direct mode: standalone tenants you sign in to yourself (test tenants, non-GDAP clients) ----------

function Get-PhcDirectPath {
    param($Settings, [string]$TenantId)
    Join-Path $Settings.run.dataRoot "_direct/$TenantId.json"
}

function Get-PhcDirectTenant {
    <# Returns the stored sign-in for a direct-mode tenant, or $null when the tenant is reached through GDAP. #>
    param($Settings, [string]$TenantId)
    $p = Get-PhcDirectPath $Settings $TenantId
    if (-not (Test-Path $p)) { return $null }
    $d = ConvertFrom-PhcJsonFile $p
    $d.refreshToken = Unprotect-PhcSecret $d.refreshTokenProtected
    return $d
}

function Get-PhcDirectTenants {
    param($Settings)
    $dir = Join-Path $Settings.run.dataRoot '_direct'
    if (-not (Test-Path $dir)) { return @() }
    foreach ($f in Get-ChildItem $dir -Filter '*.json') { $d = ConvertFrom-PhcJsonFile $f.FullName; [ordered]@{ tenantId = $d.tenantId; displayName = $d.displayName; endDate = $null; direct = $true } }
}

function Protect-PhcSecret {
    # Windows: DPAPI, readable only by the same user on the same machine. Elsewhere: stored as-is (protect the folder).
    param([string]$Value)
    if ($IsWindows) { return 'dpapi:' + (ConvertTo-SecureString $Value -AsPlainText -Force | ConvertFrom-SecureString) }
    return 'plain:' + $Value
}

function Unprotect-PhcSecret {
    param([string]$Value)
    if ($Value -like 'dpapi:*') { return [System.Net.NetworkCredential]::new('', (ConvertTo-SecureString $Value.Substring(6))).Password }
    if ($Value -like 'plain:*') { return $Value.Substring(6) }
    return $Value
}

function Save-PhcDirectTenant {
    param($Settings, $Direct)
    $copy = [ordered]@{}
    foreach ($k in $Direct.Keys) { if ($k -ne 'refreshToken') { $copy[$k] = $Direct[$k] } }
    $copy.refreshTokenProtected = Protect-PhcSecret $Direct.refreshToken
    Save-PhcJson -Object $copy -Path (Get-PhcDirectPath $Settings $Direct.tenantId)
}

function Get-PhcToken {
    <#
      Exchanges a refresh token for an access token scoped to one tenant and one resource
      (Graph, Exchange, SharePoint admin, Partner Center).
      GDAP tenants: the partner service account's refresh token and the partner app.
      Direct tenants: that tenant's own stored sign-in and the direct (test) app.
    #>
    param(
        [Parameter(Mandatory)]$Settings,
        [Parameter(Mandatory)][string]$TenantId,
        [Parameter(Mandatory)][string]$Scope
    )
    $key = "$TenantId|$Scope"
    $cached = $script:PhcTokenCache[$key]
    if ($cached -and $cached.ExpiresOn -gt (Get-Date).AddMinutes(5)) { return $cached.Token }

    $sa = Get-PhcStandaloneTenant -TenantId $TenantId
    if ($sa) { return Get-PhcAppOnlyToken -TenantId $TenantId -ClientId $sa.AppId -Certificate $sa.Certificate -Scope $Scope }

    $s = Get-PhcSecrets -Settings $Settings
    $direct = if ($TenantId -ne $Settings.auth.partnerTenantId) { Get-PhcDirectTenant -Settings $Settings -TenantId $TenantId } else { $null }
    if ($direct) {
        # Device-code sign-ins with "Allow public client flows" produce public-client tokens: refresh them without a secret.
        $clientId = $direct.appId; $secret = $null; $rt = $direct.refreshToken
    }
    else {
        $clientId = $Settings.auth.appId; $secret = $s.AppSecret; $rt = $s.RefreshToken
        if (-not $secret -or -not $rt) { throw 'Partner app secret or refresh token missing. For a standalone tenant, run scripts/Connect-TestTenant.ps1 first.' }
    }
    $body = @{ client_id = $clientId; grant_type = 'refresh_token'; refresh_token = $rt; scope = $Scope }
    if ($secret) { $body.client_secret = $secret }
    $resp = Invoke-RestMethod -Method Post -Uri "https://login.microsoftonline.com/$TenantId/oauth2/v2.0/token" -Body $body -ContentType 'application/x-www-form-urlencoded'
    if ($direct -and $resp.refresh_token -and $resp.refresh_token -ne $rt) {
        # Keep the stored sign-in fresh so it does not expire between scans.
        $direct.refreshToken = $resp.refresh_token
        Save-PhcDirectTenant -Settings $Settings -Direct $direct
    }
    $script:PhcTokenCache[$key] = @{ Token = $resp.access_token; ExpiresOn = (Get-Date).AddSeconds([int]$resp.expires_in) }
    return $resp.access_token
}

function Get-PhcAppOnlyToken {
    <#
      App-only token with a certificate, for the client-approved deep-scan app only.
      This app is consented by the client's own Global Administrator, outside GDAP.
    #>
    param(
        [Parameter(Mandatory)][string]$TenantId,
        [Parameter(Mandatory)][string]$ClientId,
        [Parameter(Mandatory)][System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate,
        [Parameter(Mandatory)][string]$Scope
    )
    $key = "app|$TenantId|$Scope"
    $cached = $script:PhcTokenCache[$key]
    if ($cached -and $cached.ExpiresOn -gt (Get-Date).AddMinutes(5)) { return $cached.Token }

    $b64u = { param([byte[]]$b) [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_') }
    $aud = "https://login.microsoftonline.com/$TenantId/oauth2/v2.0/token"
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $header = @{ alg = 'RS256'; typ = 'JWT'; x5t = (& $b64u $Certificate.GetCertHash()) } | ConvertTo-Json -Compress
    $payload = @{ aud = $aud; iss = $ClientId; sub = $ClientId; jti = [guid]::NewGuid().ToString(); nbf = $now; exp = $now + 600 } | ConvertTo-Json -Compress
    $unsigned = (& $b64u ([Text.Encoding]::UTF8.GetBytes($header))) + '.' + (& $b64u ([Text.Encoding]::UTF8.GetBytes($payload)))
    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($Certificate)
    $sig = $rsa.SignData([Text.Encoding]::UTF8.GetBytes($unsigned), [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $assertion = $unsigned + '.' + (& $b64u $sig)

    $body = @{
        client_id = $ClientId; scope = $Scope; grant_type = 'client_credentials'
        client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'; client_assertion = $assertion
    }
    $resp = Invoke-RestMethod -Method Post -Uri $aud -Body $body -ContentType 'application/x-www-form-urlencoded'
    $script:PhcTokenCache[$key] = @{ Token = $resp.access_token; ExpiresOn = (Get-Date).AddSeconds([int]$resp.expires_in) }
    return $resp.access_token
}

function Get-PhcGdapCustomers {
    <# Lists customers with an active GDAP relationship (Graph tenantRelationships API, partner tenant token). #>
    param([Parameter(Mandatory)]$Settings)
    $token = Get-PhcToken -Settings $Settings -TenantId $Settings.auth.partnerTenantId -Scope 'https://graph.microsoft.com/.default'
    $rels = Invoke-PhcGraph -Token $token -Uri "/tenantRelationships/delegatedAdminRelationships?`$filter=status eq 'active'" -All
    $rels | Group-Object { $_.customer.tenantId } | ForEach-Object {
        $r = $_.Group[0]
        [ordered]@{
            tenantId    = $r.customer.tenantId
            displayName = $r.customer.displayName
            roles       = @($_.Group | ForEach-Object { $_.accessDetails.unifiedRoles.roleDefinitionId } | Sort-Object -Unique)
            endDate     = ($_.Group | ForEach-Object { $_.endDateTime } | Sort-Object -Descending | Select-Object -First 1)
        }
    }
}

function Set-PhcCustomerConsent {
    <#
      Pushes consent for the SAM app into one customer tenant through the Partner Center
      application consents API. Delegated scopes only. Safe to re-run: it deletes then re-adds.
    #>
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][string]$CustomerTenantId)
    $pcToken = Get-PhcToken -Settings $Settings -TenantId $Settings.auth.partnerTenantId -Scope 'https://api.partnercenter.microsoft.com/.default'
    $headers = @{ Authorization = "Bearer $pcToken"; Accept = 'application/json' }
    $appId = $Settings.auth.appId
    $base = "https://api.partnercenter.microsoft.com/v1/customers/$CustomerTenantId/applicationconsents"

    try { Invoke-RestMethod -Method Delete -Uri "$base/$appId" -Headers $headers | Out-Null } catch { }

    $grants = foreach ($g in $Settings.auth.consentGrants) {
        @{ enterpriseApplicationId = $g.enterpriseApplicationId; scope = ($g.scopes -join ',') }
    }
    $body = @{ applicationId = $appId; applicationGrants = @($grants) } | ConvertTo-Json -Depth 5
    Invoke-RestMethod -Method Post -Uri $base -Headers $headers -Body $body -ContentType 'application/json' | Out-Null
}
