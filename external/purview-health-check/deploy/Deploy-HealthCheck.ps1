<#
.SYNOPSIS
  One-command deployment of the Health Check web app and scan worker into your Azure subscription.

.DESCRIPTION
  Run from the repository root in PowerShell 7 (Azure Cloud Shell works) with the Azure CLI signed in to your MSP
  tenant as someone who is both an Owner of the subscription (or resource group) and a Global Administrator or
  Privileged Role Administrator of the tenant. It:
    1. Deploys storage, Key Vault, container registry, identity and a Container Apps environment.
    2. Creates three app registrations: staff sign-in, partner scan app (GDAP), standalone scan app (certificate).
    3. Stores every secret in Key Vault; only deploy/state.json (IDs and names, no secrets) is written locally.
    4. Builds the worker and web images in the registry, then deploys the web app and the scan and nightly jobs.
  Everything runs on Azure Container Apps (consumption), so no App Service quota is needed.
  Safe to run again: it reuses the apps and names in deploy/state.json and only updates what changed. Without
  state.json (a new folder), it finds the web app and app registrations an earlier run created, by name.

.EXAMPLE
  ./deploy/Deploy-HealthCheck.ps1 -ResourceGroup rg-healthcheck -Location eastus
.EXAMPLE
  ./deploy/Deploy-HealthCheck.ps1 -ResourceGroup rg-healthcheck -MaxParallelScans 2 -NoPartnerApp   # no GDAP clients yet
#>
param(
    [Parameter(Mandatory)][string]$ResourceGroup,
    [string]$Location = 'eastus',
    [ValidatePattern('^[a-z][a-z0-9]{1,9}$')][string]$Prefix = 'phc',
    [ValidateRange(1, 5)][int]$MaxParallelScans = 3,
    [int]$NightlyCount = 30,
    [ValidateRange(0, 2)][int]$MinWebReplicas = 0,   # 0 = web app sleeps when idle (cheapest); 1 = always warm
    [switch]$NoPartnerApp,           # skip the GDAP partner app (standalone clients only)
    [switch]$RotateSecrets,          # create new app secrets and certificate even if they exist
    [string]$StaffGroup = 'Health Check Staff'   # Entra security group whose members may sign in to the web app
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $PSScriptRoot 'state.json'
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "phc-deploy-$([guid]::NewGuid().ToString('N').Substring(0,8))"
New-Item -ItemType Directory -Path $tmp | Out-Null

function Step($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Az {
    # Runs az and returns parsed JSON (or $null). Throws with az's own message on failure.
    # Calls the az executable itself: PowerShell names are case-insensitive, so a bare 'az' here would call this function.
    $out = & $script:AzExe @args --only-show-errors 2>&1
    if ($LASTEXITCODE -ne 0) { throw "az $($args[0..2] -join ' ') failed: $($out -join "`n")" }
    $text = ($out | Where-Object { $_ -is [string] }) -join "`n"
    if ($text.Trim()) { try { return $text | ConvertFrom-Json -Depth 50 } catch { return $text } }
    return $null
}
function Graph([string]$Method, [string]$Url, $Body) {
    $a = @('rest', '--method', $Method, '--url', "https://graph.microsoft.com/v1.0$Url", '--headers', 'Content-Type=application/json')
    if ($null -ne $Body) { $f = Join-Path $tmp "$([guid]::NewGuid().ToString('N')).json"; $Body | ConvertTo-Json -Depth 20 | Set-Content $f -Encoding utf8; $a += @('--body', "@$f") }
    Az @a
}
function Save-State { $state | ConvertTo-Json | Set-Content $statePath }

try {
    # ---------- 0. Who and where ----------
    Step 'Checking Azure CLI sign-in'
    $script:AzExe = (Get-Command az -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $script:AzExe) { throw 'Azure CLI not found. Install it from https://aka.ms/installazurecli and run az login.' }
    $acct = Az account show
    $me = Az ad signed-in-user show --query '{id:id,upn:userPrincipalName}'
    Write-Host "Tenant $($acct.tenantId), subscription '$($acct.name)', as $($me.upn)"
    $state = if (Test-Path $statePath) { Get-Content $statePath -Raw | ConvertFrom-Json -AsHashtable } else { @{} }
    if ($state.tenantId -and $state.tenantId -ne $acct.tenantId) { throw "deploy/state.json belongs to tenant $($state.tenantId); you are signed in to $($acct.tenantId)." }
    $state.tenantId = $acct.tenantId

    # No state.json (new folder, new Cloud Shell): find what an earlier run created, so nothing is duplicated.
    if (-not $state.webAppName) {
        $rgExists = (& $script:AzExe group exists --name $ResourceGroup 2>$null) -eq 'true'
        if ($rgExists) {
            $names = @(Az resource list -g $ResourceGroup --resource-type Microsoft.App/containerApps --query "[?starts_with(name, '$Prefix-web-')].name")
            if ($names.Count -ge 1 -and $names[0]) { $state.webAppName = [string]$names[0]; Write-Host "Found existing web app $($state.webAppName)" }
            if ($names.Count -gt 1) { Write-Warning "More than one web app in $ResourceGroup ($($names -join ', ')); reusing $($names[0])." }
        }
    }
    foreach ($pair in @(@('signInAppId', 'Health Check - staff sign-in'), @('partnerAppId', 'Health Check - partner scan (GDAP)'), @('standaloneAppId', 'Health Check - standalone scan'))) {
        if ($state[$pair[0]]) { continue }
        $found = @(Az ad app list --display-name $pair[1] --query '[].{appId:appId,created:createdDateTime}' | Where-Object { $_ } | Sort-Object created -Descending)
        if ($found.Count -ge 1) {
            $state[$pair[0]] = $found[0].appId
            Write-Host "Found existing app '$($pair[1])' ($($found[0].appId))"
            if ($found.Count -gt 1) { Write-Warning "$($found.Count) apps are named '$($pair[1])'; reusing the newest. Delete the others in Entra > App registrations when convenient." }
        }
    }

    if (-not $state.webAppName -or $state.webAppName.Length -gt 32) { $state.webAppName = "$Prefix-web-$(-join ((48..57) + (97..122) | Get-Random -Count 5 | ForEach-Object { [char]$_ }))" }

    # ---------- 1. Role IDs and providers ----------
    Step 'Looking up Azure role IDs and registering resource providers'
    $roleIds = [ordered]@{}
    foreach ($r in @(@('blobContributor', 'Storage Blob Data Contributor'), @('queueContributor', 'Storage Queue Data Contributor'), @('tableContributor', 'Storage Table Data Contributor'), @('kvSecretsOfficer', 'Key Vault Secrets Officer'), @('acrPull', 'AcrPull'))) {
        $id = Az role definition list --name $r[1] --query '[0].name'
        if (-not $id) { throw "Azure role '$($r[1])' not found." }
        $roleIds[$r[0]] = $id
    }
    foreach ($ns in 'Microsoft.App', 'Microsoft.ContainerRegistry', 'Microsoft.KeyVault', 'Microsoft.OperationalInsights', 'Microsoft.Storage', 'Microsoft.ManagedIdentity') {
        Az provider register --namespace $ns | Out-Null
    }

    # ---------- 2. Azure resources (phase 1: no apps yet) ----------
    Step "Deploying Azure resources to $ResourceGroup ($Location)"
    Az group create --name $ResourceGroup --location $Location | Out-Null
    $paramFile = Join-Path $tmp 'params.json'
    function Write-Params([bool]$Apps, [string]$Tag) {
        $p = [ordered]@{
            prefix = $Prefix; location = $Location; webAppName = $state.webAppName; mspTenantId = $acct.tenantId
            roleIds = $roleIds; deployerObjectId = $me.id; maxParallelScans = $MaxParallelScans; nightlyCount = $NightlyCount
            minWebReplicas = $MinWebReplicas; deployApps = $Apps; imageTag = $(if ($Tag) { $Tag } else { 'latest' })
            signInAppId = [string]$state.signInAppId; partnerAppId = $(if ($NoPartnerApp) { '' } else { [string]$state.partnerAppId }); standaloneAppId = [string]$state.standaloneAppId
        }
        $wrapped = [ordered]@{ '$schema' = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#'; contentVersion = '1.0.0.0'; parameters = [ordered]@{} }
        foreach ($k in $p.Keys) { $wrapped.parameters[$k] = @{ value = $p[$k] } }
        $wrapped | ConvertTo-Json -Depth 10 | Set-Content $paramFile -Encoding utf8
    }
    Write-Params $false ''
    $out = Az deployment group create -g $ResourceGroup -n "phc-base-$(Get-Date -Format yyyyMMddHHmm)" -f (Join-Path $repo 'infra/main.bicep') -p "@$paramFile" --query properties.outputs
    $kvName = $out.keyVaultName.value; $acrName = $out.acrName.value; $base = $out.webUrl.value
    $state.keyVaultName = $kvName; $state.resourceGroup = $ResourceGroup; $state.webUrl = $base
    Save-State
    Write-Host "Web app address will be $base"

    # ---------- 3. App registrations ----------
    Step 'Creating or updating app registrations'
    $apis = @{ Graph = '00000003-0000-0000-c000-000000000000'; Exchange = '00000002-0000-0ff1-ce00-000000000000'; SharePoint = '00000003-0000-0ff1-ce00-000000000000'; PartnerCenter = 'fa3d9a0c-3fb0-42cc-9193-47c7ecd2edbd' }
    if (-not $NoPartnerApp) {
        $pc = Az ad sp list --filter "appId eq '$($apis.PartnerCenter)'" --query '[0].id'
        if (-not $pc) { Write-Host 'Creating the Microsoft Partner Center service principal in your tenant'; Az ad sp create --id $apis.PartnerCenter | Out-Null }
    }
    $spCache = @{}
    function Get-Access([string]$Api, [string[]]$Delegated = @(), [string[]]$Application = @()) {
        $appId = $apis[$Api]
        if (-not $spCache[$appId]) { $spCache[$appId] = Az ad sp show --id $appId --query '{scopes:oauth2PermissionScopes[].{id:id,value:value}, roles:appRoles[].{id:id,value:value}}' }
        $sp = $spCache[$appId]
        $access = @()
        foreach ($d in $Delegated) { $x = $sp.scopes | Where-Object value -eq $d; if (-not $x) { throw "Delegated permission $d not found on $Api" }; $access += @{ id = $x.id; type = 'Scope' } }
        foreach ($r in $Application) { $x = $sp.roles | Where-Object value -eq $r; if (-not $x) { throw "Application permission $r not found on $Api" }; $access += @{ id = $x.id; type = 'Role' } }
        @{ resourceAppId = $appId; resourceAccess = $access }
    }
    function Ensure-App([string]$Key, [hashtable]$Definition) {
        $app = $null
        if ($state[$Key]) { try { $app = Graph GET "/applications(appId='$($state[$Key])')" } catch { $app = $null } }
        if ($app) {
            Graph PATCH "/applications/$($app.id)" $Definition | Out-Null
            Write-Host "Updated $($Definition.displayName) ($($app.appId))"
        } else {
            $app = Graph POST '/applications' $Definition
            Graph POST '/servicePrincipals' @{ appId = $app.appId } | Out-Null
            $state[$Key] = $app.appId
            $state["$Key-new"] = $true
            Write-Host "Created $($Definition.displayName) ($($app.appId))"
        }
        Save-State
        return $app
    }
    function New-AppSecret($App, [string]$Name) {
        (Graph POST "/applications/$($App.id)/addPassword" @{ passwordCredential = @{ displayName = $Name; endDateTime = (Get-Date).AddYears(2).ToString('o') } }).secretText
    }

    $signIn = Ensure-App 'signInAppId' @{
        displayName = 'Health Check - staff sign-in'
        signInAudience = 'AzureADMyOrg'
        web = @{ redirectUris = @("$base/.auth/login/aad/callback"); implicitGrantSettings = @{ enableIdTokenIssuance = $true } }
        requiredResourceAccess = @((Get-Access Graph -Delegated 'User.Read', 'openid', 'profile', 'email'))
    }
    if (-not $signIn.identifierUris) { Graph PATCH "/applications/$($signIn.id)" @{ identifierUris = @("api://$($signIn.appId)") } | Out-Null }

    # Only members of the staff group may sign in (otherwise every account in your tenant, guests included, could).
    Step "Limiting web app sign-in to the '$StaffGroup' group"
    $signInSp = $null
    for ($i = 0; $i -lt 6 -and -not $signInSp; $i++) { try { $signInSp = Graph GET "/servicePrincipals(appId='$($signIn.appId)')" } catch { Start-Sleep 5 } }
    if (-not $signInSp) { throw 'The staff sign-in app has no enterprise application yet; run the script again in a minute.' }
    Graph PATCH "/servicePrincipals/$($signInSp.id)" @{ appRoleAssignmentRequired = $true } | Out-Null
    $grp = @(Az ad group list --display-name $StaffGroup --query '[].id') | Where-Object { $_ } | Select-Object -First 1
    if (-not $grp) { $grp = (Az ad group create --display-name $StaffGroup --mail-nickname ($StaffGroup -replace '[^A-Za-z0-9]', '') --description 'Staff allowed to sign in to the Health Check web app').id; Write-Host "Created group '$StaffGroup'" }
    $isMember = (Az ad group member check --group $grp --member-id $me.id).value
    if (-not $isMember) { Az ad group member add --group $grp --member-id $me.id | Out-Null; Write-Host "Added $($me.upn) to '$StaffGroup'" }
    $existing = @((Graph GET "/servicePrincipals/$($signInSp.id)/appRoleAssignedTo").value)
    try {
        if (-not ($existing | Where-Object principalId -eq $grp)) {
            Graph POST "/servicePrincipals/$($signInSp.id)/appRoleAssignedTo" @{ principalId = $grp; resourceId = $signInSp.id; appRoleId = '00000000-0000-0000-0000-000000000000' } | Out-Null
        }
        Write-Host "Sign-in allowed for members of '$StaffGroup'. Add staff in Entra > Groups > $StaffGroup > Members."
    } catch {
        # Assigning a group to an app needs Entra ID P1; without it, assign people one by one.
        Write-Warning "Could not assign the group to the app (this needs Entra ID P1). Assigning you directly instead; add other staff in Entra > Enterprise applications > Health Check - staff sign-in > Users and groups."
        if (-not ($existing | Where-Object principalId -eq $me.id)) {
            Graph POST "/servicePrincipals/$($signInSp.id)/appRoleAssignedTo" @{ principalId = $me.id; resourceId = $signInSp.id; appRoleId = '00000000-0000-0000-0000-000000000000' } | Out-Null
        }
    }

    $partner = $null
    if (-not $NoPartnerApp) {
        $partner = Ensure-App 'partnerAppId' @{
            displayName = 'Health Check - partner scan (GDAP)'
            signInAudience = 'AzureADMultipleOrgs'
            web = @{ redirectUris = @("$base/auth/partner/callback") }
            requiredResourceAccess = @(
                (Get-Access Graph -Delegated 'User.Read', 'offline_access', 'Organization.Read.All', 'RoleManagement.Read.Directory', 'Group.Read.All', 'User.Read.All', 'AuditLog.Read.All', 'AuditLogsQuery.Read.All', 'SharePointTenantSettings.Read.All', 'InformationProtectionPolicy.Read', 'DelegatedAdminRelationship.Read.All', 'SecurityAlert.Read.All')
                (Get-Access Exchange -Delegated 'Exchange.Manage')
                (Get-Access SharePoint -Delegated 'AllSites.Read')
                (Get-Access PartnerCenter -Delegated 'user_impersonation')
            )
        }
    }

    $standalone = Ensure-App 'standaloneAppId' @{
        displayName = 'Health Check - standalone scan'
        signInAudience = 'AzureADMultipleOrgs'
        web = @{ redirectUris = @("$base/standalone/consented", "$base/standalone/callback") }
        requiredResourceAccess = @(
            (Get-Access Graph -Delegated 'User.Read', 'Organization.Read.All', 'RoleManagement.ReadWrite.Directory' `
                -Application 'Organization.Read.All', 'RoleManagement.Read.Directory', 'Group.Read.All', 'User.Read.All', 'AuditLog.Read.All', 'AuditLogsQuery.Read.All', 'SharePointTenantSettings.Read.All', 'Sites.Read.All', 'InformationProtectionPolicy.Read.All', 'SecurityAlert.Read.All')
            (Get-Access Exchange -Application 'Exchange.ManageAsApp')
        )
    }

    Step 'Granting admin consent in your tenant'
    foreach ($a in @($signIn, $partner) | Where-Object { $_ }) {
        try { Az ad app permission admin-consent --id $a.appId | Out-Null; Write-Host "Consent granted: $($a.displayName)" }
        catch { Write-Warning "Could not grant consent for '$($a.displayName)'. A Global Administrator can do it in Entra > App registrations > API permissions > Grant admin consent. ($($_.Exception.Message.Split("`n")[0]))" }
    }

    # ---------- 4. Secrets ----------
    Step 'Storing secrets in Key Vault'
    function Has-Secret($n) { try { Az keyvault secret show --vault-name $kvName --name $n --query id | Out-Null; $true } catch { $false } }
    function Set-Secret($n, $v) {
        $f = Join-Path $tmp "s-$n"; Set-Content -Path $f -Value $v -NoNewline
        for ($i = 0; $i -lt 18; $i++) {   # new role assignments can take a few minutes to apply
            try { Az keyvault secret set --vault-name $kvName --name $n --file $f --encoding utf-8 --query id | Out-Null; Remove-Item $f; return }
            catch { if ($i -eq 17) { throw }; if ($i -eq 0) { Write-Host 'Waiting for Key Vault access to apply...' }; Start-Sleep 10 }
        }
    }
    if ($RotateSecrets -or $state['signInAppId-new'] -or -not (Has-Secret 'signin-app-secret')) { Set-Secret 'signin-app-secret' (New-AppSecret $signIn 'web app sign-in') }
    if ($partner -and ($RotateSecrets -or $state['partnerAppId-new'] -or -not (Has-Secret 'partner-app-secret'))) { Set-Secret 'partner-app-secret' (New-AppSecret $partner 'scan') }
    if ($RotateSecrets -or $state['standaloneAppId-new'] -or -not (Has-Secret 'standalone-app-secret')) { Set-Secret 'standalone-app-secret' (New-AppSecret $standalone 'onboarding') }
    if ($RotateSecrets -or $state['standaloneAppId-new'] -or -not (Has-Secret 'standalone-cert-pfx')) {
        Write-Host 'Creating the standalone app certificate (2 years)'
        $rsa = [System.Security.Cryptography.RSA]::Create(2048)
        $req = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Health Check standalone scan', $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
        $cert = $req.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5), [DateTimeOffset]::UtcNow.AddYears(2))
        $pfx = [Convert]::ToBase64String($cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, ''))
        # Replaces the app's certificate list with the new certificate; the private key goes to Key Vault only.
        Graph PATCH "/applications/$($standalone.id)" @{ keyCredentials = @(@{ type = 'AsymmetricX509Cert'; usage = 'Verify'; key = [Convert]::ToBase64String($cert.RawData); displayName = 'CN=Health Check standalone scan' }) } | Out-Null
        Set-Secret 'standalone-cert-pfx' $pfx
    }
    if (-not (Has-Secret 'link-signing-key')) { Set-Secret 'link-signing-key' ([Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))) }
    foreach ($k in @($state.Keys | Where-Object { $_ -like '*-new' })) { $state.Remove($k) }
    Save-State

    # ---------- 5. Images ----------
    $tag = Get-Date -Format 'yyyyMMddHHmm'
    Push-Location $repo
    try {
        Step 'Building the scan worker image (about 5-10 minutes)'
        Az acr build -r $acrName -t "phc-worker:$tag" -t 'phc-worker:latest' -f Dockerfile . --no-logs | Out-Null
        Step 'Building the web app image'
        Az acr build -r $acrName -t "phc-web:$tag" -t 'phc-web:latest' -f Dockerfile.web . --no-logs | Out-Null
    } finally { Pop-Location }

    # ---------- 6. Phase 2: web app and jobs ----------
    Step 'Deploying the web app, scan job and nightly job'
    Write-Params $true $tag
    Az deployment group create -g $ResourceGroup -n "phc-apps-$tag" -f (Join-Path $repo 'infra/main.bicep') -p "@$paramFile" --query properties.provisioningState | Out-Null

    Step 'Done'
    Write-Host "Web app: $base" -ForegroundColor Green
    Write-Host "Next: open $base/setup and sign in with your work account, then:"
    if ($partner) { Write-Host '  - Click Connect and sign in as the scan service account (the one in your GDAP security group).' }
    Write-Host '  - Add standalone clients from Clients > Add standalone client.'
    Write-Host "Scans run at most $MaxParallelScans at a time. IDs and names are saved in deploy/state.json (no secrets)."
}
finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
