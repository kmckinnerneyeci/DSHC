#Requires -Version 7.2
# ToolkitVersion: 2.18
<#
.SYNOPSIS
    Access preflight: signs in, checks what the signed-in account can read, and predicts which review
    checks will run. Writes access-preflight.json / .csv / .md, grouped by the role to request.

.DESCRIPTION
    READ-ONLY. Nothing is collected or exported from the tenant except the account's own role names.
      * Exchange Online and Security & Compliance PowerShell only expose the cmdlets the account's RBAC
        roles allow, so Get-Command in each session is the authoritative signal. Required parameters
        (for example -DistributionDetail) are checked too.
      * Microsoft Graph: granted delegated scopes are compared with each check, and each Graph check is
        test-read (first page only, discarded) because the directory role decides the result.
      * SharePoint: Get-SPOTenant is test-read when -SharePointAdminUrl is supplied.
      * -Probe also test-reads each available Exchange/Purview check (first item, discarded). Activity
        checks (audit log, Activity explorer) are never probed.
      * -ResolveRoles asks Get-ManagementRole -Cmdlet which RBAC roles include each missing cmdlet.
    Every tenant call goes through Invoke-ReadOnlyCommand / Get-ReviewGraphData.

.EXAMPLE
    .\Test-ReviewAccess.ps1 -TenantLabel Contoso -UserPrincipalName reviewer@contoso.com -SharePointAdminUrl https://contoso-admin.sharepoint.com
.EXAMPLE
    .\Test-ReviewAccess.ps1 -Workload Purview -Probe -ResolveRoles -GenerateRequests
#>
[CmdletBinding()]
param(
    [ValidateSet('Graph', 'Exchange', 'SharePoint', 'Purview')]
    [string[]]$Workload = @('Graph', 'Exchange', 'SharePoint', 'Purview'),
    [string]$UserPrincipalName,
    [string]$SharePointAdminUrl,
    [switch]$UseDeviceCode,
    [switch]$Probe,
    [switch]$ResolveRoles,
    # Run New-ReadOnlyReviewRequest.ps1 for every check that is not Ready
    [switch]$GenerateRequests,
    [string]$RequestedBy,
    [string]$TenantLabel = 'Tenant',
    [string]$OutputRoot = (Join-Path (Get-Location) 'AccessPreflight'),
    [string]$CatalogPath = (Join-Path $PSScriptRoot 'access-catalog.json')
)

$ErrorActionPreference = 'Continue'
Import-Module (Join-Path $PSScriptRoot 'PurviewReview.Common.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'PurviewReview.Access.psm1') -Force
$catalog = Get-ReviewAccessCatalog -Path $CatalogPath

$session = @{
    Workloads     = @{}
    Commands      = @{}
    Probes        = @{}
    GrantedScopes = @()
}
$accountInfo = [ordered]@{}
$myRoles     = @()
$roleHints   = @{}
$exoParams   = @{ ShowBanner = $false; ErrorAction = 'Stop' }
if ($UserPrincipalName) { $exoParams['UserPrincipalName'] = $UserPrincipalName }

function Get-WorkloadChecks([string]$Name) { @($catalog.checks | Where-Object workload -eq $Name) }

function Read-CommandExposure([string]$Name) {
    # Records which catalog cmdlets (and their parameters) this session exposes.
    $map = @{}
    foreach ($c in Get-WorkloadChecks $Name) {
        if ($map.ContainsKey($c.command)) { continue }
        $cmd = Get-Command -Name $c.command -ErrorAction SilentlyContinue
        if ($cmd) { $map[$c.command] = @($cmd.Parameters.Keys) }
    }
    $session.Commands[$Name] = $map
}

function Invoke-CheckProbe($Check) {
    # Reads the first item only and discards it. Never used for Activity data or per-item checks.
    if ($Check.dataClass -eq 'Activity' -or $Check.forEach) { return }
    if (-not $session.Commands[$Check.workload].ContainsKey($Check.command)) { return }
    $params = @{}
    if ($Check.parameters) { foreach ($p in $Check.parameters.PSObject.Properties) { $params[$p.Name] = $p.Value } }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    for ($try = 1; ; $try++) {
        try {
            Invoke-ReadOnlyCommand -Command $Check.command -Parameters $params | Select-Object -First 1 | Out-Null
            $session.Probes[$Check.id] = @{ Ok = $true; Message = '' }
            Write-ReviewLog ('  {0}: readable ({1:n0}s)' -f $Check.title, $sw.Elapsed.TotalSeconds)
            return
        }
        catch {
            $msg = $_.Exception.Message
            $isService = Test-ReviewServiceError $msg
            if ($isService -and $try -lt 3) { Start-Sleep -Seconds (5 * $try); continue }
            $session.Probes[$Check.id] = @{ Ok = $false; Message = $msg; ServiceError = $isService }
            $what = if ($isService) { 'service error, not a permissions problem' } else { 'not readable' }
            Write-ReviewLog ('  {0}: {1} ({2:n0}s)' -f $Check.title, $what, $sw.Elapsed.TotalSeconds) -Level Warning
            return
        }
    }
}

function Resolve-MissingRoles([string]$Name) {
    if (-not $ResolveRoles -or -not (Get-Command Get-ManagementRole -ErrorAction SilentlyContinue)) { return }
    foreach ($c in Get-WorkloadChecks $Name) {
        if ($session.Commands[$Name].ContainsKey($c.command) -or $roleHints.ContainsKey("$Name|$($c.command)")) { continue }
        try {
            $roles = @(Invoke-ReadOnlyCommand -Command 'Get-ManagementRole' -Parameters @{ Cmdlet = $c.command } | ForEach-Object Name | Sort-Object -Unique)
            $roleHints["$Name|$($c.command)"] = $roles -join '; '
        }
        catch { $roleHints["$Name|$($c.command)"] = '' }
    }
}

# ---------------------------------------------------------------- Graph
if ('Graph' -in $Workload) {
    Write-ReviewLog '=== Preflight: Microsoft Graph ==='
    try {
        Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
        $scopes = @('Organization.Read.All', 'Directory.Read.All', 'RoleManagement.Read.Directory', 'SharePointTenantSettings.Read.All')
        $mg = Get-ReviewGraphConnectParameters -Scopes $scopes
        if ($UseDeviceCode -and -not $mg.ContainsKey('ClientId')) { $mg['UseDeviceCode'] = $true }
        try { Connect-MgGraph @mg }
        catch {
            if ($UseDeviceCode -or $mg.ContainsKey('ClientId')) { throw }
            Write-ReviewLog "Interactive Graph sign-in failed ($($_.Exception.Message)); retrying with device code." -Level Warning
            $mg['UseDeviceCode'] = $true
            Connect-MgGraph @mg
        }
        $ctx = Get-MgContext
        $session.GrantedScopes = @($ctx.Scopes)
        $session.Workloads['Graph'] = @{ Connected = $true; Account = $ctx.Account }
        $accountInfo['Graph'] = $ctx.Account
        $accountInfo['TenantId'] = $ctx.TenantId
        try {
            $myRoles = @(Get-ReviewGraphData -Uri '/v1.0/me/transitiveMemberOf/microsoft.graph.directoryRole?$select=displayName,roleTemplateId' |
                ForEach-Object displayName | Sort-Object -Unique)
        }
        catch { Write-ReviewLog "Could not read the account's directory roles: $($_.Exception.Message)" -Level Warning }

        foreach ($c in Get-WorkloadChecks 'Graph') {
            if ($c.forEach) { continue }
            try {
                Get-ReviewGraphData -Uri $c.graphUri -FirstPageOnly | Select-Object -First 1 | Out-Null
                $session.Probes[$c.id] = @{ Ok = $true; Message = '' }
            }
            catch { $session.Probes[$c.id] = @{ Ok = $false; Message = $_.Exception.Message } }
        }
        foreach ($c in Get-WorkloadChecks 'Graph' | Where-Object { $_.forEach }) { $session.Probes[$c.id] = $session.Probes[$c.forEach.source] }
    }
    catch {
        $session.Workloads['Graph'] = @{ Connected = $false; Error = $_.Exception.Message }
        Write-ReviewLog "Graph sign-in failed: $($_.Exception.Message)" -Level Error
    }
    finally { try { Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null } catch { } }
}

# ---------------------------------------------------------------- Exchange
if ('Exchange' -in $Workload) {
    Write-ReviewLog '=== Preflight: Exchange Online ==='
    try {
        Import-Module ExchangeOnlineManagement -ErrorAction Stop
        $sp = Get-ReviewSignInParameters -Command 'Connect-ExchangeOnline' -Parameters $exoParams; Connect-ExchangeOnline @sp
        $session.Workloads['Exchange'] = @{ Connected = $true; Account = $UserPrincipalName }
        Read-CommandExposure 'Exchange'
        if ($Probe) { foreach ($c in Get-WorkloadChecks 'Exchange') { Invoke-CheckProbe $c } }
        Resolve-MissingRoles 'Exchange'
    }
    catch {
        $session.Workloads['Exchange'] = @{ Connected = $false; Error = $_.Exception.Message }
        Write-ReviewLog "Exchange sign-in failed: $($_.Exception.Message)" -Level Error
    }
    finally {
        # Disconnect before Purview so same-named cmdlets (e.g. Get-RoleGroup) are not confused.
        try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { }
    }
}

# ---------------------------------------------------------------- SharePoint
if ('SharePoint' -in $Workload) {
    if (Get-ReviewAppOnlyConfig) {
        $session.Workloads['SharePoint'] = @{ Connected = $false; Error = 'Not checked: SharePoint admin has no app-only sign-in' }
    }
    elseif (-not $SharePointAdminUrl) {
        $session.Workloads['SharePoint'] = @{ Connected = $false; Error = 'Not checked: supply -SharePointAdminUrl         https://<tenant>-admin.sharepoint.com' }
    }
    else {
        Write-ReviewLog '=== Preflight: SharePoint Online ==='
        try {
            try { Import-Module Microsoft.Online.SharePoint.PowerShell -ErrorAction Stop -WarningAction SilentlyContinue }
            catch { if ($IsWindows) { Import-Module Microsoft.Online.SharePoint.PowerShell -UseWindowsPowerShell -ErrorAction Stop -WarningAction SilentlyContinue } else { throw } }
            Connect-ReviewSharePoint -Url $SharePointAdminUrl
            $session.Workloads['SharePoint'] = @{ Connected = $true }
            Read-CommandExposure 'SharePoint'
            Invoke-CheckProbe ($catalog.checks | Where-Object id -eq 'SharePoint-TenantSettings')
            if (-not $session.Probes['SharePoint-TenantSettings'].Ok) {
                foreach ($c in Get-WorkloadChecks 'SharePoint') { $session.Probes[$c.id] = $session.Probes['SharePoint-TenantSettings'] }
            }
        }
        catch {
            $msg = $_.Exception.Message
            $session.Workloads['SharePoint'] = @{ Connected = $false; Error = "$msg (SharePoint Online Management Shell needs SharePoint Administrator or Global Administrator)" }
            Write-ReviewLog "SharePoint sign-in failed: $msg" -Level Error
        }
        finally { try { Disconnect-SPOService -ErrorAction SilentlyContinue } catch { } }
    }
}

# ---------------------------------------------------------------- Purview
if ('Purview' -in $Workload) {
    Write-ReviewLog '=== Preflight: Microsoft Purview (Security & Compliance PowerShell) ==='
    try {
        Import-Module ExchangeOnlineManagement -ErrorAction Stop
        $sp = Get-ReviewSignInParameters -Command 'Connect-IPPSSession' -Parameters $exoParams; Connect-IPPSSession @sp
        $session.Workloads['Purview'] = @{ Connected = $true; Account = $UserPrincipalName }
        Write-ReviewLog 'Signed in to Security & Compliance; checking which settings this account can read (this can take a few minutes)'
        Read-CommandExposure 'Purview'
        if ($Probe) { foreach ($c in Get-WorkloadChecks 'Purview') { Invoke-CheckProbe $c } }
        Resolve-MissingRoles 'Purview'
    }
    catch {
        $session.Workloads['Purview'] = @{ Connected = $false; Error = $_.Exception.Message }
        Write-ReviewLog "Purview sign-in failed: $($_.Exception.Message)" -Level Error
    }
    finally { try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { } }
}

# ---------------------------------------------------------------- evaluate and report
$bundles = @{}
foreach ($b in $catalog.roleBundles) { $bundles[$b.id] = $b }

$rows = foreach ($c in $catalog.checks) {
    $a = Get-ReviewCheckAvailability -Check $c -Session $session
    [pscustomobject]@{
        Id          = $c.id
        Area        = $c.area
        Title       = $c.title
        Workload    = $c.workload
        Status      = $a.Status
        Reason      = $a.Reason
        RequestFrom = $bundles[$c.bundle].title
        Bundle      = $c.bundle
        RbacRoles   = $roleHints["$($c.workload)|$($c.command)"]
        DataClass   = $c.dataClass
        Requestable = [bool]$c.requestable
        Optional    = [bool]$c.optional
        Command     = Get-ReviewCheckCommandText -Check $c
        PhcFindings = (@($c.usedBy.phcFindings) -join ', ')
    }
}

$stamp  = Get-Date -Format 'yyyyMMdd-HHmmss'
$folder = Join-Path $OutputRoot ('AccessPreflight-{0}-{1}' -f ($TenantLabel -replace '[^\w-]', ''), $stamp)
New-Item -ItemType Directory -Path $folder -Force | Out-Null

$summary = [ordered]@{}
foreach ($s in 'Ready', 'Partial', 'NotAvailable', 'NotChecked') { $summary[$s] = @($rows | Where-Object Status -eq $s).Count }
$result = [ordered]@{
    Tool           = 'Test-ReviewAccess'
    ToolkitVersion = '2.18'
    RunAt          = (Get-Date).ToString('s')
    TenantLabel    = $TenantLabel
    Accounts       = $accountInfo
    DirectoryRoles = $myRoles
    GrantedScopes  = $session.GrantedScopes
    Workloads      = $session.Workloads
    Summary        = $summary
    Checks         = @($rows)
}
ConvertTo-Json -InputObject $result -Depth 6 | Set-Content -Path (Join-Path $folder 'access-preflight.json') -Encoding utf8
$rows | Export-Csv -Path (Join-Path $folder 'access-preflight.csv') -NoTypeInformation -Encoding utf8

$icon = @{ Ready = 'Ready'; Partial = 'Partial'; NotAvailable = 'Not available'; NotChecked = 'Not checked' }
$md = [System.Text.StringBuilder]::new()
[void]$md.AppendLine("# Access preflight: $TenantLabel")
[void]$md.AppendLine()
[void]$md.AppendLine("Run $($result.RunAt). Account: $($accountInfo['Graph'] ?? $UserPrincipalName). Directory roles: $(if ($myRoles) { $myRoles -join ', ' } else { 'none read' }).")
[void]$md.AppendLine()
[void]$md.AppendLine("| Ready | Partial | Not available | Not checked |`n|---|---|---|---|`n| $($summary.Ready) | $($summary.Partial) | $($summary.NotAvailable) | $($summary.NotChecked) |")
[void]$md.AppendLine()
[void]$md.AppendLine('## Connections')
[void]$md.AppendLine()
foreach ($w in $session.Workloads.Keys | Sort-Object) {
    $wl = $session.Workloads[$w]
    [void]$md.AppendLine("- **$w**: $(if ($wl.Connected) { 'connected' } else { "not connected - $($wl.Error)" })")
}
[void]$md.AppendLine()
[void]$md.AppendLine('## What to request, by role')
[void]$md.AppendLine()
$gaps = @($rows | Where-Object { $_.Status -ne 'Ready' })
if (-not $gaps) { [void]$md.AppendLine('Nothing: every check is ready for this account.') }
foreach ($g in $gaps | Group-Object Bundle) {
    $b = $bundles[$g.Name]
    [void]$md.AppendLine("### $($b.title)")
    [void]$md.AppendLine()
    [void]$md.AppendLine($b.explanation)
    [void]$md.AppendLine()
    [void]$md.AppendLine('| Check | Status | Reason | Health check findings affected |')
    [void]$md.AppendLine('|---|---|---|---|')
    foreach ($r in $g.Group) {
        $title = if (-not $r.Requestable) { "$($r.Title) (full review only)" } else { $r.Title }
        $why = if ($r.RbacRoles) { "$($r.Reason). RBAC roles with this cmdlet: $($r.RbacRoles)" } else { $r.Reason }
        [void]$md.AppendLine("| $title | $($icon[$r.Status]) | $($why -replace '\|', '/') | $($r.PhcFindings) |")
    }
    [void]$md.AppendLine()
}
[void]$md.AppendLine('## Next step')
[void]$md.AppendLine()
[void]$md.AppendLine('Generate read-only review requests for the gaps above (one package per role):')
[void]$md.AppendLine()
[void]$md.AppendLine('```powershell')
[void]$md.AppendLine(".\New-ReadOnlyReviewRequest.ps1 -PreflightPath '$(Join-Path $folder 'access-preflight.json')' -TenantLabel $TenantLabel")
[void]$md.AppendLine('```')
[void]$md.AppendLine()
[void]$md.AppendLine('## All checks')
[void]$md.AppendLine()
[void]$md.AppendLine('| Check | Service | Status | Reason |')
[void]$md.AppendLine('|---|---|---|---|')
foreach ($r in $rows) { [void]$md.AppendLine("| $($r.Title) | $($r.Workload) | $($icon[$r.Status]) | $($r.Reason -replace '\|', '/') |") }
Set-Content -Path (Join-Path $folder 'access-preflight.md') -Value $md.ToString() -Encoding utf8

Write-Host ''
$rows | Select-Object Workload, Title, Status, RequestFrom | Format-Table -AutoSize | Out-Host
Write-ReviewLog ("Preflight: Ready {0}, Partial {1}, Not available {2}, Not checked {3}" -f $summary.Ready, $summary.Partial, $summary.NotAvailable, $summary.NotChecked) -Level Success
Write-ReviewLog "Preflight report: $folder" -Level Success

if ($GenerateRequests) {
    $gen = @{ PreflightPath = (Join-Path $folder 'access-preflight.json'); TenantLabel = $TenantLabel; OutputRoot = (Join-Path $folder 'ReviewRequests') }
    if ($RequestedBy) { $gen['RequestedBy'] = $RequestedBy }
    & (Join-Path $PSScriptRoot 'New-ReadOnlyReviewRequest.ps1') @gen | Out-Null
    Write-ReviewLog "Review requests: $(Join-Path $folder 'ReviewRequests')" -Level Success
}
