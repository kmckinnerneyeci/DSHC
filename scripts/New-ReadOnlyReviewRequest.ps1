#Requires -Version 7.2
# ToolkitVersion: 2.15
<#
.SYNOPSIS
    Generates read-only review request packages: a self-contained script plus a plain-language README
    that an administrator with the right role can verify, run and return.

.DESCRIPTION
    Picks checks from access-catalog.json (from a preflight result, by bundle, by id, or all), groups
    them by the role needed, and writes one folder per role:
        Invoke-ReadOnlyReviewRequest.ps1   self-contained, Get-* only, pseudonymises identities
        README.md                          what it reads, what it does not, how to verify and run
        COVER-NOTE.md                      short message to send with the package
        SHA256.txt                         script hash quoted in the README
    Each generated script is parsed with the PowerShell AST and rejected if it can call anything other
    than Get-* reads, sign-in/sign-out, Graph GET and local file handling.
    The audit log and full user/mailbox lists are never included. Activity explorer is available as counts only (no user or file names).

.EXAMPLE
    .\New-ReadOnlyReviewRequest.ps1 -PreflightPath .\AccessPreflight\AccessPreflight-Contoso-20261104-101500\access-preflight.json -TenantLabel Contoso
.EXAMPLE
    .\New-ReadOnlyReviewRequest.ps1 -Bundle ediscovery-manager, insider-risk -TenantLabel Contoso
.EXAMPLE
    .\New-ReadOnlyReviewRequest.ps1 -All -TenantLabel Contoso -IncludeOptional
#>
[CmdletBinding(DefaultParameterSetName = 'Preflight')]
param(
    [Parameter(ParameterSetName = 'Preflight', Mandatory)][string]$PreflightPath,
    [Parameter(ParameterSetName = 'Bundle', Mandatory)][string[]]$Bundle,
    [Parameter(ParameterSetName = 'Check', Mandatory)][string[]]$CheckId,
    [Parameter(ParameterSetName = 'All', Mandatory)][switch]$All,

    [string]$TenantLabel = 'Customer',
    [string]$RequestedBy = 'Kevin McKinnerney, Microsoft Purview Principal Consultant, ECI',
    [string]$ReturnInstructions = 'Send the zip file back to the requester through your organisation''s usual secure file-sharing method.',
    # Include optional, larger inventories (for example the SharePoint site inventory)
    [switch]$IncludeOptional,
    # One package for everything selected, for an administrator who holds several roles (for example Global Administrator)
    [switch]$Combined,
    # Optional: put the administrator's sign-in name and the customer's SharePoint admin URL into the README run command
    [string]$AdminUpn,
    [string]$SharePointAdminUrl,
    [string]$OutputRoot = (Join-Path (Get-Location) 'ReviewRequests'),
    [string]$CatalogPath = (Join-Path $PSScriptRoot 'access-catalog.json')
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'PurviewReview.Access.psm1') -Force
$catalog  = Get-ReviewAccessCatalog -Path $CatalogPath
$template = Join-Path (Join-Path $PSScriptRoot 'Templates') 'ReadOnlyReviewRequest.template.ps1'
if (-not (Test-Path $template)) { throw "Template not found: $template" }

function ConvertTo-SafeText([string]$Text) {
    # Values are placed inside single-quoted strings and a comment block in the generated script.
    ($Text -replace "'", [char]0x2019 -replace '<#|#>', '' -replace '[\r\n]+', ' ').Trim()
}
$safeLabel = ($TenantLabel -replace '[^A-Za-z0-9-]', '')
if (-not $safeLabel) { $safeLabel = 'Customer' }
$requester = ConvertTo-SafeText $RequestedBy
$today     = Get-Date

# ---------------------------------------------------------------- choose checks
$byId = @{}
foreach ($c in $catalog.checks) { $byId[$c.id] = $c }
$skipped = [System.Collections.Generic.List[object]]::new()

$selected = switch ($PSCmdlet.ParameterSetName) {
    'Preflight' {
        $pf = Get-Content -Path $PreflightPath -Raw -Encoding utf8 | ConvertFrom-Json -Depth 10
        foreach ($r in @($pf.Checks | Where-Object { $_.Status -in 'NotAvailable', 'Partial', 'NotChecked' -and "$($_.Reason)" -notlike 'Service error:*' })) {
            if ($byId.ContainsKey($r.Id)) { $byId[$r.Id] }
        }
    }
    'Bundle' {
        $unknown = @($Bundle | Where-Object { $_ -notin @($catalog.roleBundles.id) })
        if ($unknown) { throw "Unknown bundle(s): $($unknown -join ', '). Valid: $(@($catalog.roleBundles.id) -join ', ')" }
        $catalog.checks | Where-Object { $_.bundle -in $Bundle }
    }
    'Check' {
        foreach ($id in $CheckId) { if ($byId.ContainsKey($id)) { $byId[$id] } else { throw "Unknown check id: $id" } }
    }
    'All' { $catalog.checks }
}

$selected = foreach ($c in @($selected | Where-Object { $_ })) {
    if (-not $c.requestable) { $skipped.Add([pscustomobject]@{ Id = $c.id; Title = $c.title; Reason = "Not offered as a review request ($($c.dataClass) data)" }); continue }
    if ($c.optional -and -not $IncludeOptional) { $skipped.Add([pscustomobject]@{ Id = $c.id; Title = $c.title; Reason = 'Optional inventory (add -IncludeOptional)' }); continue }
    $c
}
if (-not $selected) {
    Write-Host 'Nothing to request: every selected check is either already available or not offered as a request.' -ForegroundColor Yellow
    $skipped | Format-Table -AutoSize | Out-Host
    return
}

# Group by role bundle; add forEach sources to the same request so the script is self-sufficient.
$groups = [ordered]@{}
foreach ($b in $catalog.roleBundles) {
    $ids = [System.Collections.Generic.HashSet[string]]::new()
    foreach ($c in @($selected | Where-Object bundle -eq $b.id)) {
        [void]$ids.Add($c.id)
        $src = $c.forEach.source
        while ($src) { [void]$ids.Add($src); $src = $byId[$src].forEach.source }
    }
    if ($ids.Count -gt 0) { $groups[$b.id] = @($catalog.checks | Where-Object { $ids.Contains($_.id) }) }
}

# One combined package: all selected checks in a single script, for one administrator holding several roles.
$bundleOf = @{}
foreach ($rb in $catalog.roleBundles) { $bundleOf[$rb.id] = $rb }
if ($Combined -and $groups.Count -gt 1) {
    $parts = @($groups.Keys | ForEach-Object { $bundleOf[$_] })
    $merged = [System.Collections.Generic.List[object]]::new()
    foreach ($g in $groups.Values) { foreach ($c in $g) { if ($c -notin $merged) { $merged.Add($c) } } }
    $bundleOf['combined'] = [pscustomobject]@{
        id = 'combined'; title = 'Combined review'
        explanation = 'This request combines checks that normally need different roles: ' + (($parts | ForEach-Object { $_.title }) -join '; ') + '. It is intended for an administrator who holds all of these roles (a Global Administrator usually does). If you hold only some of them, the checks you cannot read are recorded as failed and the rest still complete.'
        entraRoles = @($parts.entraRoles | Where-Object { $_ } | Select-Object -Unique)
        alsoAccepted = @($parts.alsoAccepted | Where-Object { $_ } | Select-Object -Unique)
    }
    $groups = [ordered]@{ combined = $merged.ToArray() }
}

# ---------------------------------------------------------------- write packages
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$embedFields = 'id', 'title', 'workload', 'command', 'graphUri', 'parameters', 'distributionDetail', 'forEach',
               'includeProperties', 'excludeProperties', 'hashProperties', 'whereEquals', 'graphScopes', 'activityExplorer', 'searchOnlySession'
$templateText = Get-Content -Path $template -Raw -Encoding utf8
$index = [System.Collections.Generic.List[object]]::new()

foreach ($bundleId in $groups.Keys) {
    $b        = $bundleOf[$bundleId]
    $checks   = $groups[$bundleId]
    $reqId    = 'RR-{0}-{1}-{2}' -f $safeLabel, $bundleId, $today.ToString('yyyyMMdd')
    $folder   = Join-Path $OutputRoot $reqId
    New-Item -ItemType Directory -Path $folder -Force | Out-Null

    $embed = foreach ($c in $checks) {
        $o = [ordered]@{}
        foreach ($f in $embedFields) { if ($null -ne $c.$f) { $o[$f] = $c.$f } }
        [pscustomobject]$o
    }
    $json = ConvertTo-Json -InputObject @($embed) -Depth 10
    if ($json -match "(?m)^'@") { throw 'Embedded check definition would break the script here-string.' }
    $defaultHash = (@($catalog.defaultHashProperties) | ForEach-Object { "'$_'" }) -join ', '

    $script = $templateText.
        Replace('__CHECKS_JSON__', $json).
        Replace("'__DEFAULT_HASH__'", $defaultHash).
        Replace('__REQUEST_ID__', $reqId).
        Replace('__BUNDLE_ID__', $bundleId).
        Replace('__BUNDLE_TITLE__', (ConvertTo-SafeText $b.title)).
        Replace('__REQUESTED_BY__', $requester).
        Replace('__GENERATED_AT__', $today.ToString('yyyy-MM-dd'))
    $scriptPath = Join-Path $folder 'Invoke-ReadOnlyReviewRequest.ps1'
    Set-Content -Path $scriptPath -Value $script -Encoding utf8BOM

    $verify = Test-ReadOnlyRequestScript -Path $scriptPath
    if (-not $verify.IsCompliant) {
        Remove-Item -Path $folder -Recurse -Force
        throw "Generated script for $bundleId failed the read-only check:`n - $($verify.Violations -join "`n - ")"
    }
    $hash = (Get-FileHash -Path $scriptPath -Algorithm SHA256).Hash
    Set-Content -Path (Join-Path $folder 'SHA256.txt') -Value "$hash  Invoke-ReadOnlyReviewRequest.ps1" -Encoding utf8

    # ------------------------------------------------ README for the admin
    $workloads = @($checks.workload | Select-Object -Unique)
    $scopes    = @($checks | Where-Object workload -eq 'Graph' | ForEach-Object { @($_.graphScopes)[0] } | Select-Object -Unique)
    $hasIds    = [bool]($checks | Where-Object dataClass -eq 'ConfigurationWithIdentities')
    $svcName   = @{ Graph = 'Microsoft Entra (Microsoft Graph)'; Exchange = 'Exchange Online'; Purview = 'Microsoft Purview'; SharePoint = 'SharePoint Online' }
    $modules   = [System.Collections.Generic.List[string]]::new()
    if ('Graph' -in $workloads) { $modules.Add('Microsoft.Graph.Authentication (2.0 or later)') }
    if ('Exchange' -in $workloads -or 'Purview' -in $workloads) { $modules.Add('ExchangeOnlineManagement (3.4 or later)') }
    if ('SharePoint' -in $workloads) { $modules.Add('Microsoft.Online.SharePoint.PowerShell') }
    $roleLine = @(@($b.entraRoles) + @($b.alsoAccepted) | Where-Object { $_ }) -join '; or '

    $rows = foreach ($c in $checks) {
        $cmd = (Get-ReviewCheckCommandText -Check $c) -replace '\|', '\|'
        $dc  = switch ($c.dataClass) { 'Configuration' { 'Settings only' } 'ConfigurationWithIdentities' { 'Settings with admin or scope names (pseudonymised)' } }
        '| {0} | {1} | `{2}` | {3} | {4} |' -f $svcName[$c.workload], $c.title, $cmd, $c.why, $dc
    }
    $cmdList = ($verify.Commands | ForEach-Object { '`{0}`' -f $_.Command }) -join ', '
    $spoArg  = if ('SharePoint' -in $workloads) { ' -SharePointAdminUrl ' + $(if ($SharePointAdminUrl) { $SharePointAdminUrl } else { 'https://<tenant>-admin.sharepoint.com' }) } else { '' }
    $runIntro = if ($AdminUpn -and (($workloads -notcontains 'SharePoint') -or $SharePointAdminUrl)) {
        "Open PowerShell 7 (``pwsh``) in the folder that holds this script and sign in as **$AdminUpn**. Nothing below needs editing: copy and paste it as is."
    } else {
        'Open PowerShell 7 (``pwsh``) in the folder that holds this script. Replace the placeholder values (for example you@yourdomain.com) with your own, then run:'
    }
    $upnArg  = if ($AdminUpn) { $AdminUpn } else { 'you@yourdomain.com' }
    $scopeSection = if ($scopes) {
        "`n## Sign-in permissions`n`nMicrosoft Graph is used with delegated, read-only permissions for this session only: **$($scopes -join ', ')**. " +
        'If Microsoft Graph PowerShell has not been used in your tenant before, Microsoft asks for consent to these read permissions. ' +
        'That consent is recorded against the Microsoft Graph Command Line Tools app and can be removed afterwards in the Microsoft Entra admin center under Enterprise applications.' + "`n"
    } else { '' }

    $md = @"
# Read-only configuration review request: $($b.title)

| | |
|---|---|
| Request ID | $reqId |
| Requested by | $requester |
| Date | $($today.ToString('d MMMM yyyy')) |
| Services | $(($workloads | ForEach-Object { $svcName[$_] }) -join ', ') |
| Script SHA256 | ``$hash`` |

## What we are asking

We are reviewing how Microsoft Purview and related Microsoft 365 data security settings are configured. A few of those settings can only be read by an account with the **$($b.title)** role. We are asking someone who already holds that role to run the attached script once. It only reads settings, takes a few minutes, and writes the results to a folder on your computer so you can look at them before deciding to send them back.

## Who should run it

$($b.explanation)

Accepted roles: $roleLine.

## What the script does

1. Signs in to $(($workloads | ForEach-Object { $svcName[$_] }) -join ', ') with your account, using the standard Microsoft PowerShell modules.
2. Runs the $($checks.Count) read commands listed below. Each command is checked against a read-only allow list (``Get-*`` only) immediately before it runs, and Microsoft Graph calls are fixed to HTTP GET.
3. Replaces email addresses, user names, eDiscovery case names and SharePoint site addresses with random tokens before anything is written to disk.
4. Writes one JSON file per check, a run log, a manifest and a checksum file, then zips them.
5. Signs out.

## What it reads

| Service | Setting | Exact command | Why we need it | Type of data |
|---|---|---|---|---|
$($rows -join "`n")

## What it does not do

- It does not change, create or remove anything. There are no ``Set-``, ``New-``, ``Remove-``, ``Enable-``, ``Disable-`` or ``Start-`` commands against your tenant, and no Microsoft Graph POST, PATCH or DELETE calls.
- It does not read email, files, Teams chats, Copilot prompts or responses, or any document content.
- It does not read audit logs, alerts, sign-in logs or individual user activity. If Activity explorer checks are included, only counts by activity, workload, policy, rule and label are kept; user and file names are never saved.
- It does not read eDiscovery search queries or results, DLP keyword lists or sensitive information type patterns.
- It does not install software, register applications or create accounts.
- It does not send anything anywhere. You decide whether to return the results.

## Privacy protections

- Email addresses become ``user-xxxxxxxx@yourdomain.com``: the domain is kept so internal and external addresses can still be told apart, but the person is not identifiable.
- Names in fields such as role group members, case names and policy authors become ``id-xxxxxxxx``.
- SharePoint site addresses become ``https://<tenant>.sharepoint.com/sites/site-xxxxxxxx``.
- Tokens come from a random key created for this run only, so they cannot be reversed or matched across runs.
- The lookup table from token to real value is written to a separate ``...-KEEP-LOCAL`` folder. It is **not** in the zip; keep it in case you want to look up a finding later, or delete it.
$(if ($hasIds) { "- Some checks list admins or policy scopes. Only the pseudonymised form leaves your environment unless you choose otherwise.`n" } else { '' })- The opt-out switches ``-KeepIdentities`` and ``-KeepSiteUrls`` exist only for the case where you prefer to share real names. They are off by default.
$scopeSection
## Requirements

- PowerShell 7.2 or later (``pwsh``).
- Modules: $($modules -join '; '). Install any that are missing with ``Install-Module <name> -Scope CurrentUser``.

## How to verify it before running

1. **Check the file is unchanged.** The result must match the SHA256 above:
   ``````powershell
   Get-FileHash .\Invoke-ReadOnlyReviewRequest.ps1 -Algorithm SHA256
   ``````
2. **See exactly what it would run, without signing in:**
   ``````powershell
   pwsh -File .\Invoke-ReadOnlyReviewRequest.ps1 -ListOnly
   ``````
3. **List every command the script can call** (uses the PowerShell parser, not the script itself):
   ``````powershell
   `$ast = [System.Management.Automation.Language.Parser]::ParseFile("`$PWD\Invoke-ReadOnlyReviewRequest.ps1", [ref]`$null, [ref]`$null)
   `$ast.FindAll({ `$args[0] -is [System.Management.Automation.Language.CommandAst] }, `$true) | ForEach-Object { `$_.GetCommandName() } | Sort-Object -Unique
   ``````
   Expected: $cmdList. The only commands that touch your tenant are the ``Get-*`` reads, ``Invoke-MgGraphRequest -Method GET``, and sign-in/sign-out. The rest write the local results folder. One call (inside ``Invoke-RequestRead``) runs a command by name; it is preceded by a check that refuses anything not starting with ``Get-``.
4. Read the script. It is a single plain-text file with no downloaded code.

## How to run it

$runIntro

``````powershell
Unblock-File .\Invoke-ReadOnlyReviewRequest.ps1
pwsh -File .\Invoke-ReadOnlyReviewRequest.ps1 -UserPrincipalName $upnArg$spoArg
``````

Add ``-UseDeviceCode`` if the Microsoft sign-in window does not appear. Results are written under ``.\ReadOnlyReviewRequest-Output`` (change with ``-OutputFolder``).

## What to send back

$ReturnInstructions Send **only** the ``.zip`` file. Do not send the ``-KEEP-LOCAL`` folder. You are welcome to open the JSON files first; ``request-manifest.json`` lists every check and its outcome, and ``CHECKSUMS.sha256`` lets the reviewer confirm nothing was changed after you sent it.

## How the results are used

The results are used only to assess configuration for this review and are kept with the review records. They contain settings, not content. Contact $requester with any questions before running.
"@
    Set-Content -Path (Join-Path $folder 'README.md') -Value $md -Encoding utf8

    $cover = @"
Subject: Read-only Microsoft 365 configuration check ($($b.title)) - request $reqId

Hello,

As part of the Microsoft Purview data security review, we need to read a small number of settings that are only visible to the $($b.title) role. Could someone who holds that role run the attached PowerShell script?

- It only reads settings ($($checks.Count) read commands, listed in README.md). It cannot change anything.
- It does not read email, files, chats, audit logs or other user activity.
- Names, email addresses and site addresses are replaced with random tokens before anything is saved. The lookup table stays with you.
- You can check exactly what it will run first with: pwsh -File .\Invoke-ReadOnlyReviewRequest.ps1 -ListOnly
- Script SHA256: $hash

It takes a few minutes. Please send back only the zip file it produces.

Thank you,
$requester
"@
    Set-Content -Path (Join-Path $folder 'COVER-NOTE.md') -Value $cover -Encoding utf8

    $index.Add([pscustomobject]@{ RequestId = $reqId; Role = $b.title; Checks = $checks.Count; Services = ($workloads -join ', '); Folder = $folder; Sha256 = $hash })
    Write-Host ("{0}: {1} check(s) for {2}  ->  {3}" -f $reqId, $checks.Count, $b.title, $folder) -ForegroundColor Green
}

$summary = @"
# Read-only review requests for $safeLabel ($($today.ToString('yyyy-MM-dd')))

| Request | Role needed | Checks | Services | Script SHA256 |
|---|---|---|---|---|
$(($index | ForEach-Object { '| {0} | {1} | {2} | {3} | `{4}` |' -f $_.RequestId, $_.Role, $_.Checks, $_.Services, $_.Sha256 }) -join "`n")

$(if ($skipped.Count) { "## Not included`n`n| Check | Reason |`n|---|---|`n" + (($skipped | ForEach-Object { '| {0} | {1} |' -f $_.Title, $_.Reason }) -join "`n") })

Send each request folder (script, README.md, COVER-NOTE.md, SHA256.txt) to an administrator who holds the role.
Returned zips can be unpacked and read by the offline tools the same way as a full export (json/<check id>.json).
"@
Set-Content -Path (Join-Path $OutputRoot 'REQUESTS.md') -Value $summary -Encoding utf8
$index
