#Requires -Version 7.2
# ToolkitVersion: 2.15
<#
.SYNOPSIS
    ECI Microsoft Purview environment review - READ-ONLY data collection runner.

.DESCRIPTION
    Connects to each service in turn (interactive sign-in), runs the read-only collectors and writes
    JSON + CSV evidence, a manifest, and a findings summary to a timestamped folder.

    Phases (run in this order):
      Graph       Tenant, licensing (Purview service plans), Entra admin roles, PIM eligibility
      Exchange    Audit config, IRM/OME, mail flow rules, journaling, MRM, Customer Key, PAM,
                  audit ingestion sample, optional mailbox hold/archive inventory
      SharePoint  Tenant label/sharing settings, optional site label inventory
      Purview     Sensitivity labels, auto-labeling, DLP, SITs/EDM, retention & records,
                  eDiscovery, audit retention, alert policies, Insider Risk, Communication
                  Compliance, Information Barriers, DSPM for AI, Purview RBAC,
                  optional Activity explorer summary

    Read-only guarantee: every tenant call is routed through an allow list (Get-*,
    Search-UnifiedAuditLog, Export-ActivityExplorerData) and Graph is GET-only.

.EXAMPLE
    .\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -SharePointAdminUrl https://eci-admin.sharepoint.com

.EXAMPLE
    .\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -SharePointAdminUrl https://eci-admin.sharepoint.com -PreflightOnly

.EXAMPLE
    .\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -Phase Purview -IncludeActivityExplorer

.EXAMPLE
    .\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -Phase Graph -UseDeviceCode

.EXAMPLE
    .\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -IncludeMailboxInventory -IncludeSiteInventory -SharePointAdminUrl https://eci-admin.sharepoint.com
#>
[CmdletBinding()]
param(
    [string]$UserPrincipalName,

    [string]$OutputRoot = (Join-Path (Get-Location) 'PurviewReviewOutput'),

    [string]$TenantLabel = 'ECI',

    [ValidateSet('Graph', 'Exchange', 'SharePoint', 'Purview')]
    [string[]]$Phase = @('Graph', 'Exchange', 'SharePoint', 'Purview'),

    # e.g. https://<tenant>-admin.sharepoint.com  (SharePoint phase is skipped if not supplied)
    [string]$SharePointAdminUrl,

    # Per-mailbox holds / archive / audit inventory (can take a while in large tenants)
    [switch]$IncludeMailboxInventory,

    # Per-site sensitivity label / sharing inventory (excludes OneDrive)
    [switch]$IncludeSiteInventory,

    # Summarise Activity explorer label/DLP activity for the last N days
    [switch]$IncludeActivityExplorer,
    [ValidateRange(1, 30)][int]$ActivityExplorerDays = 7,

    # Copilot interaction audit sample (Exchange phase): counts and field names only
    [ValidateRange(1, 90)][int]$CopilotAuditDays = 7,
    [ValidateRange(1, 1000)][int]$CopilotAuditSampleSize = 50,
    [switch]$SkipCopilotAuditSample,

    # Use device code sign-in for Graph (use if the WAM sign-in window is hidden or cancelled)
    [switch]$UseDeviceCode,

    [switch]$SkipSummary,
    # Collects compliance security filters. Needs Organization Management + eDiscovery Administrator and a second
    # (search-only) Purview sign-in, so it is off by default.
    [switch]$IncludeSecurityFilters,

    # Only check access (Test-ReviewAccess.ps1): which checks this account can run, and what to request
    [switch]$PreflightOnly
)

$ErrorActionPreference = 'Continue'

# ---- Make sure every toolkit file is from the same release (mixed old/new files cause export and summary errors)
$expectedVersion = '2.15'
$toolkitFiles = @(Get-ChildItem -Path $PSScriptRoot -File | Where-Object { $_.Extension -in '.ps1', '.psm1' }) +
                @(Get-ChildItem -Path (Join-Path $PSScriptRoot 'Collectors') -Filter '*.ps1' -File)
$stale = foreach ($f in $toolkitFiles) {
    $line = Select-String -Path $f.FullName -Pattern '^# ToolkitVersion: (.+)$' | Select-Object -First 1
    $ver  = if ($line) { $line.Matches[0].Groups[1].Value.Trim() } else { '(none)' }
    if ($ver -ne $expectedVersion) { '{0} = {1}' -f $f.Name, $ver }
}
if ($stale) {
    throw ("Toolkit files are out of date (expected version $expectedVersion): " + ($stale -join '; ') +
           '. Replace the WHOLE ECI-Purview-Review folder (including Collectors and PurviewReview.Common.psm1) from the latest zip.')
}
Import-Module (Join-Path $PSScriptRoot 'PurviewReview.Common.psm1') -Force

if ($PreflightOnly) {
    $pf = @{ Workload = $Phase; TenantLabel = $TenantLabel; OutputRoot = (Join-Path $OutputRoot 'AccessPreflight') }
    if ($UserPrincipalName)  { $pf['UserPrincipalName']  = $UserPrincipalName }
    if ($SharePointAdminUrl) { $pf['SharePointAdminUrl'] = $SharePointAdminUrl }
    if ($UseDeviceCode)      { $pf['UseDeviceCode']      = $true }
    & (Join-Path $PSScriptRoot 'Test-ReviewAccess.ps1') @pf
    return
}
$runPhases = @($Phase)

# ---------------------------------------------------------------- prerequisites
$required = @(
    @{ Name = 'ExchangeOnlineManagement';         MinVersion = '3.4.0'; Phases = @('Exchange', 'Purview') }
    @{ Name = 'Microsoft.Graph.Authentication';   MinVersion = '2.0.0'; Phases = @('Graph') }
    @{ Name = 'Microsoft.Online.SharePoint.PowerShell'; MinVersion = '16.0.0'; Phases = @('SharePoint') }
)
foreach ($m in $required) {
    if (-not ($m.Phases | Where-Object { $_ -in $runPhases })) { continue }
    if ($m.Name -like 'Microsoft.Online.SharePoint*' -and (Get-ReviewAppOnlyConfig)) { continue }
    $found = Get-Module -ListAvailable -Name $m.Name | Sort-Object Version -Descending | Select-Object -First 1
    if (-not $found -or $found.Version -lt [version]$m.MinVersion) {
        Write-Warning ("Module {0} {1}+ not found. Install with: Install-Module {0} -Scope CurrentUser" -f $m.Name, $m.MinVersion)
        Write-Warning ("Phases that need it ({0}) will be skipped." -f ($m.Phases -join ', '))
        $runPhases = @($runPhases | Where-Object { $_ -notin $m.Phases })
    }
}

$outPath = Initialize-PurviewReview -OutputRoot $OutputRoot -TenantLabel $TenantLabel
Start-Transcript -Path (Join-Path (Join-Path $outPath 'logs') 'transcript.txt') -Force | Out-Null
Write-ReviewLog ("Phases: {0}" -f ($runPhases -join ', '))
Write-ReviewLog 'READ-ONLY review: only Get-*, Search-UnifiedAuditLog and Export-ActivityExplorerData are permitted.'

$runInfo = [ordered]@{
    TenantLabel       = $TenantLabel
    RunBy             = $UserPrincipalName
    Machine           = [Environment]::MachineName
    StartedAt         = (Get-Date).ToString('s')
    PowerShell        = $PSVersionTable.PSVersion.ToString()
    Phases            = $runPhases
    Options           = [ordered]@{
        IncludeMailboxInventory = [bool]$IncludeMailboxInventory
        IncludeSiteInventory    = [bool]$IncludeSiteInventory
        IncludeActivityExplorer = [bool]$IncludeActivityExplorer
        ActivityExplorerDays    = $ActivityExplorerDays
        CopilotAuditDays        = $CopilotAuditDays
        CopilotAuditSampleSize  = $CopilotAuditSampleSize
        SkipCopilotAuditSample  = [bool]$SkipCopilotAuditSample
    }
    Modules           = @(Get-Module -ListAvailable ExchangeOnlineManagement, Microsoft.Graph.Authentication, Microsoft.Online.SharePoint.PowerShell |
                          Group-Object Name | ForEach-Object { '{0} {1}' -f $_.Name, ($_.Group | Sort-Object Version -Descending | Select-Object -First 1).Version })
}

$collectors = Join-Path $PSScriptRoot 'Collectors'

function Invoke-Collector([string]$File) {
    # Each collector runs in its own error boundary so one failure does not stop the phase.
    try { . (Join-Path $collectors $File) }
    catch {
        Write-ReviewLog "Collector $File stopped early: $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area 'Collector' -Name $File -Status 'Failed' -Note $_.Exception.Message
    }
}
$exoParams  = @{ ShowBanner = $false; ErrorAction = 'Stop' }
if ($UserPrincipalName) { $exoParams['UserPrincipalName'] = $UserPrincipalName }

# ---------------------------------------------------------------- Phase: Graph
if ('Graph' -in $runPhases) {
    Write-ReviewLog '=== Phase: Microsoft Graph (tenant, licensing, admin roles) ==='
    try {
        Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
        # Delegated READ scopes only.
        $scopes = @('Organization.Read.All', 'Directory.Read.All', 'RoleManagement.Read.Directory', 'SharePointTenantSettings.Read.All')
        $mgParams = Get-ReviewGraphConnectParameters -Scopes $scopes
        if ($UseDeviceCode -and -not $mgParams.ContainsKey('ClientId')) { $mgParams['UseDeviceCode'] = $true }
        try { Connect-MgGraph @mgParams }
        catch {
            if ($UseDeviceCode -or $mgParams.ContainsKey('ClientId')) { throw }
            Write-ReviewLog "Interactive Graph sign-in failed ($($_.Exception.Message)). Retrying with device code - follow the instructions printed below." -Level Warning
            $mgParams['UseDeviceCode'] = $true
            Connect-MgGraph @mgParams
        }
        $ctx = Get-MgContext
        $runInfo['GraphAccount'] = $ctx.Account
        $runInfo['TenantId']     = $ctx.TenantId
        Invoke-Collector '01-Graph-TenantAndLicensing.ps1'
    }
    catch {
        Write-ReviewLog "Graph phase failed: $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area 'Tenant' -Name 'GraphConnection' -Status 'Failed' -Note $_.Exception.Message
        if (-not $UseDeviceCode) { Write-ReviewLog 'Tip: re-run with -Phase Graph -UseDeviceCode if the sign-in window was hidden.' -Level Warning }
    }
    finally { try { Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null } catch { } }
}

# ---------------------------------------------------------------- Phase: Exchange
if ('Exchange' -in $runPhases) {
    Write-ReviewLog '=== Phase: Exchange Online ==='
    if ($env:PURVIEW_REVIEW_APPID) { Test-ReviewEndpoints }
    try {
        Import-Module ExchangeOnlineManagement -ErrorAction Stop
        $sp = Get-ReviewSignInParameters -Command 'Connect-ExchangeOnline' -Parameters $exoParams; Connect-ExchangeOnline @sp
        if (-not (Get-Command Get-OrganizationConfig -ErrorAction SilentlyContinue)) {
            Write-ReviewLog ('Exchange Online only exposes the cmdlets your Exchange RBAC roles allow, and core read cmdlets ' +
                '(Get-OrganizationConfig, Get-AdminAuditLogConfig, Search-UnifiedAuditLog) are missing for this account. ' +
                'Assign Entra Global Reader, or Exchange "View-Only Organization Management" + "View-Only Audit Logs", then re-run -Phase Exchange.') -Level Warning
        }
        Invoke-Collector '02-EXO-MessagingCompliance.ps1'
    }
    catch {
        Write-ReviewLog "Exchange phase failed: $(Get-ReviewErrorDetail $_)" -Level Error
        Add-ReviewManifestEntry -Area 'Exchange' -Name 'PhaseError' -Status 'Failed' -Note (Get-ReviewErrorDetail $_)
    }
    finally {
        # Disconnect before the Purview phase so same-named cmdlets (e.g. Get-RoleGroup) resolve to Purview.
        try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { }
    }
}

# ---------------------------------------------------------------- Phase: SharePoint
if ('SharePoint' -in $runPhases) {
    if (Get-ReviewAppOnlyConfig) {
        if (-not $SharePointAdminUrl) {
            Write-ReviewLog 'SharePoint phase skipped - the customer has no SharePoint admin URL.' -Level Warning
            Add-ReviewManifestEntry -Area 'SharePoint' -Name 'TenantSettings' -Status 'Skipped' -Note 'SharePointAdminUrl not supplied'
        }
        else {
            Write-ReviewLog '=== Phase: SharePoint Online (app-only REST, read-only) ==='
            try {
                $spoTenant = Get-ReviewSharePointRestData -AdminUrl $SharePointAdminUrl -Path '/_api/SPO.Tenant'
                Export-ReviewData -Area 'SharePoint' -Name 'TenantSettings' -Data @($spoTenant) -Source "GET $SharePointAdminUrl/_api/SPO.Tenant"
                Write-ReviewLog 'SharePoint/TenantSettings: 1 item(s) exported' -Level Success
                if ($IncludeSiteInventory) {
                    try {
                        # Site list from SharePoint search, then each site's label and read-only state (GET only).
                        $sites = @(); $start = 0
                        do {
                            $q = "/_api/search/query?querytext='contentclass:STS_Site'&rowlimit=500&startrow=$start&trimduplicates=false&selectproperties='Title,Path,SiteId,WebTemplate,GroupId,Created,LastModifiedTime'"
                            $resp = Get-ReviewSharePointRestData -AdminUrl $SharePointAdminUrl -Path $q
                            $rows = @($resp.PrimaryQueryResult.RelevantResults.Table.Rows)
                            foreach ($r in $rows) {
                                $o = [ordered]@{}; foreach ($c in $r.Cells) { if ($c.Key -in 'Title', 'Path', 'SiteId', 'WebTemplate', 'GroupId', 'Created', 'LastModifiedTime') { $o[$c.Key] = $c.Value } }
                                $sites += [pscustomobject]$o
                            }
                            $start += 500
                        } while ($rows.Count -eq 500 -and $sites.Count -lt 5000)
                        $maxDetail = 1000; $n = 0
                        foreach ($s in $sites) {
                            if ($n++ -ge $maxDetail) { break }
                            try {
                                $u = [uri]$s.Path
                                $d = Get-ReviewSharePointRestData -AdminUrl "$($u.Scheme)://$($u.Host)" -Path "$($u.AbsolutePath.TrimEnd('/'))/_api/site?`$select=SensitivityLabelId,ReadOnly"
                                $s | Add-Member -NotePropertyName SensitivityLabelId -NotePropertyValue $d.SensitivityLabelId -Force
                                $s | Add-Member -NotePropertyName ReadOnly -NotePropertyValue $d.ReadOnly -Force
                            } catch { }
                        }
                        if ($sites.Count -gt $maxDetail) { Write-ReviewLog "Site labels read for the first $maxDetail of $($sites.Count) sites." -Level Warning }
                        Export-ReviewData -Area 'SharePoint' -Name 'SiteInventory' -Data @($sites) -Source 'GET /_api/search/query (contentclass:STS_Site) and /_api/site'
                        Write-ReviewLog "SharePoint/SiteInventory: $($sites.Count) item(s) exported" -Level Success
                    }
                    catch {
                        Write-ReviewLog "Site inventory failed: $(Get-ReviewErrorDetail $_)" -Level Error
                        Add-ReviewManifestEntry -Area 'SharePoint' -Name 'SiteInventory' -Status 'Failed' -Note (Get-ReviewErrorDetail $_)
                    }
                }
            }
            catch {
                Write-ReviewLog "SharePoint phase failed: $(Get-ReviewErrorDetail $_)" -Level Error
                Add-ReviewManifestEntry -Area 'SharePoint' -Name 'PhaseError' -Status 'Failed' -Note (Get-ReviewErrorDetail $_)
            }
        }
    }
    elseif (-not $SharePointAdminUrl) {
        Write-ReviewLog 'SharePoint phase skipped - supply -SharePointAdminUrl https://<tenant>-admin.sharepoint.com' -Level Warning
        Add-ReviewManifestEntry -Area 'SharePoint' -Name 'TenantSettings' -Status 'Skipped' -Note 'SharePointAdminUrl not supplied'
    }
    else {
        Write-ReviewLog '=== Phase: SharePoint Online ==='
        try {
            try { Import-Module Microsoft.Online.SharePoint.PowerShell -ErrorAction Stop -WarningAction SilentlyContinue }
            catch {
                if ($IsWindows) { Import-Module Microsoft.Online.SharePoint.PowerShell -UseWindowsPowerShell -ErrorAction Stop -WarningAction SilentlyContinue }
                else { throw }
            }
            Connect-ReviewSharePoint -Url $SharePointAdminUrl
            Invoke-Collector '03-SPO-TenantSettings.ps1'
        }
        catch {
            Write-ReviewLog "SharePoint phase failed: $($_.Exception.Message)" -Level Error
            Add-ReviewManifestEntry -Area 'SharePoint' -Name 'PhaseError' -Status 'Failed' -Note $_.Exception.Message
        }
        finally { try { Disconnect-SPOService -ErrorAction SilentlyContinue } catch { } }
    }
}

# ---------------------------------------------------------------- Phase: Purview
if ('Purview' -in $runPhases) {
    Write-ReviewLog '=== Phase: Microsoft Purview (Security & Compliance PowerShell) ==='
    try {
        Import-Module ExchangeOnlineManagement -ErrorAction Stop
        $sp = Get-ReviewSignInParameters -Command 'Connect-IPPSSession' -Parameters $exoParams; Connect-IPPSSession @sp
        Invoke-Collector '04-IPPS-InformationProtection.ps1'
        Invoke-Collector '05-IPPS-DLP.ps1'
        Invoke-Collector '06-IPPS-DataLifecycleRecords.ps1'
        Invoke-Collector '07-IPPS-eDiscovery.ps1'
        Invoke-Collector '08-IPPS-AuditAndAlerts.ps1'
        Invoke-Collector '09-IPPS-RiskAndCommCompliance.ps1'
        Invoke-Collector '10-IPPS-RBAC.ps1'
        if ($IncludeSecurityFilters) {
            try {
                Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
                $sp = Get-ReviewSignInParameters -Command 'Connect-IPPSSession' -Parameters $exoParams
                Connect-IPPSSession @sp -EnableSearchOnlySession
                Invoke-ReviewCollection -Area 'RBAC' -Name 'ComplianceSecurityFilters' -Command 'Get-ComplianceSecurityFilter'
            }
            catch { Add-ReviewManifestEntry -Area 'RBAC' -Name 'ComplianceSecurityFilters' -Status 'Failed' -Note $_.Exception.Message }
        }
    }
    catch {
        Write-ReviewLog "Purview phase failed: $(Get-ReviewErrorDetail $_)" -Level Error
        Add-ReviewManifestEntry -Area 'Purview' -Name 'PhaseError' -Status 'Failed' -Note (Get-ReviewErrorDetail $_)
    }
    finally { try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { } }
}

# ---------------------------------------------------------------- wrap-up
$runInfo['FinishedAt'] = (Get-Date).ToString('s')
$runInfo | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $outPath 'run-info.json') -Encoding utf8
Save-ReviewManifest

if (-not $SkipSummary) {
    try { & (Join-Path $PSScriptRoot 'Build-ReviewSummary.ps1') -ReviewPath $outPath }
    catch { Write-ReviewLog "Summary build failed: $($_.Exception.Message)" -Level Error }
}

Stop-Transcript | Out-Null
Write-ReviewLog "Done. Review package: $outPath" -Level Success
