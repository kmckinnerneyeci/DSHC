#Requires -Version 7.2
# ToolkitVersion: 2.14
<#
.SYNOPSIS
    ECI Microsoft Purview review - ACCESS-SCOPED, READ-ONLY collection.

.DESCRIPTION
    Collects only the areas the reviewing account can read. Based on the 2026-10-27 test run, this
    version deliberately does NOT attempt:
      - Microsoft Graph (licensing, Entra admin roles, PIM)       - sign-in not available
      - SharePoint Online PowerShell (Get-SPOTenant / Get-SPOSite) - "unauthorized" (needs SharePoint Administrator)
      - Exchange org, audit, encryption and mail-flow cmdlets      - not granted by the account's Exchange RBAC
                                                                     (Get-OrganizationConfig, Get-AdminAuditLogConfig,
                                                                     Search-UnifiedAuditLog, IRM/OME, transport/journal rules,
                                                                     Customer Key)
      - Compliance security filters (Get-ComplianceSecurityFilter) - needs Organization Management + eDiscovery Admin
    It DOES collect:
      Exchange Online : MRM retention policies and tags, Privileged Access approval policies
      Purview         : sensitivity labels, label policies, auto-labeling, policy config, DLP policies/rules,
                        sensitive info types, EDM, keyword dictionaries, retention & records, eDiscovery,
                        audit retention, alert policies, Insider Risk, Communication Compliance,
                        Information Barriers, DSPM for AI, Purview role groups

    Purview areas not yet tested with this account (retention onward) are still attempted; anything the
    account cannot see is recorded as Skipped/Failed in manifest.csv and the run continues.

    Read-only guarantee: every tenant call goes through the shared allow list (Get-* cmdlets, plus the read-only Export-ActivityExplorerData when -IncludeActivityExplorer is used).

.EXAMPLE
    .\Start-PurviewReview-AccessScoped.ps1 -UserPrincipalName kmckinnerney@eci.com

.EXAMPLE
    .\Start-PurviewReview-AccessScoped.ps1 -UserPrincipalName kmckinnerney@eci.com -IncludeActivityExplorer -ActivityExplorerDays 14
#>
[CmdletBinding()]
param(
    [string]$UserPrincipalName,
    [string]$OutputRoot = (Join-Path (Get-Location) 'PurviewReviewOutput'),
    [string]$TenantLabel = 'ECI',

    # Skip the Exchange Online connection entirely (Purview only)
    [switch]$SkipExchange,

    # Summarise Activity explorer activity (only if the account has Activity explorer access)
    [switch]$IncludeActivityExplorer,
    [ValidateRange(1, 30)][int]$ActivityExplorerDays = 7,

    [switch]$SkipSummary
)

$ErrorActionPreference = 'Continue'

# ---- Make sure every toolkit file is from the same release (mixed old/new files cause export and summary errors)
$expectedVersion = '2.14'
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

$exo = Get-Module -ListAvailable -Name ExchangeOnlineManagement | Sort-Object Version -Descending | Select-Object -First 1
if (-not $exo -or $exo.Version -lt [version]'3.4.0') {
    throw 'ExchangeOnlineManagement 3.4.0+ is required. Install with: Install-Module ExchangeOnlineManagement -Scope CurrentUser'
}
Import-Module ExchangeOnlineManagement -ErrorAction Stop

# Variables read by the shared Purview collectors
$IncludeMailboxInventory = $false
$IncludeSiteInventory    = $false
$SkipComplianceSecurityFilters = $true   # needs Organization Management + eDiscovery Admin and a search-only session

$outPath = Initialize-PurviewReview -OutputRoot $OutputRoot -TenantLabel "$TenantLabel-Scoped"
Start-Transcript -Path (Join-Path (Join-Path $outPath 'logs') 'transcript.txt') -Force | Out-Null
Write-ReviewLog 'ACCESS-SCOPED READ-ONLY review: Graph, SharePoint and restricted Exchange cmdlets are not attempted.'

$phases = @()
if (-not $SkipExchange) { $phases += 'Exchange (retention/PAM only)' }
$phases += 'Purview'

$runInfo = [ordered]@{
    TenantLabel        = $TenantLabel
    RunBy              = $UserPrincipalName
    Machine            = [Environment]::MachineName
    StartedAt          = (Get-Date).ToString('s')
    PowerShell         = $PSVersionTable.PSVersion.ToString()
    Phases             = $phases
    ScopeNote          = 'Access-scoped run. Excluded by design: Microsoft Graph (licensing, Entra roles), SharePoint Online settings, Exchange org/audit/encryption/mail-flow settings, and compliance security filters.'
    OutOfScopePrefixes = @('Tenant-', 'SharePoint-', 'Exchange-OrganizationConfig', 'Exchange-AdminAuditLogConfig',
                           'Exchange-UALIngestionSample', 'Exchange-IRMConfiguration', 'Exchange-OMEConfiguration',
                           'Exchange-TransportRules', 'Exchange-CustomerKey', 'Exchange-MailboxComplianceInventory',
                           'Exchange-InactiveMailboxes', 'RBAC-ComplianceSecurityFilters')
    Options            = [ordered]@{ IncludeActivityExplorer = [bool]$IncludeActivityExplorer; ActivityExplorerDays = $ActivityExplorerDays }
    Modules            = @("ExchangeOnlineManagement $($exo.Version)")
}

$collectors = Join-Path $PSScriptRoot 'Collectors'
function Invoke-Collector([string]$File) {
    try { . (Join-Path $collectors $File) }
    catch {
        Write-ReviewLog "Collector $File stopped early: $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area 'Collector' -Name $File -Status 'Failed' -Note $_.Exception.Message
    }
}

$connParams = @{ ShowBanner = $false; ErrorAction = 'Stop' }
if ($UserPrincipalName) { $connParams['UserPrincipalName'] = $UserPrincipalName }

# ---------------------------------------------------------------- Exchange: only the cmdlets this account can run
if (-not $SkipExchange) {
    Write-ReviewLog '=== Exchange Online (retention and PAM only) ==='
    try {
        $sp = Get-ReviewSignInParameters -Command 'Connect-ExchangeOnline' -Parameters $connParams; Connect-ExchangeOnline @sp
        Invoke-ReviewCollection -Area 'Exchange' -Name 'MRMRetentionPolicies' -Command 'Get-RetentionPolicy'
        Invoke-ReviewCollection -Area 'Exchange' -Name 'MRMRetentionTags'     -Command 'Get-RetentionPolicyTag'
        Invoke-ReviewCollection -Area 'Exchange' -Name 'PAMApprovalPolicies'  -Command 'Get-ElevatedAccessApprovalPolicy'
    }
    catch {
        Write-ReviewLog "Exchange connection failed: $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area 'Exchange' -Name 'PhaseError' -Status 'Failed' -Note $_.Exception.Message
    }
    finally {
        # Disconnect so same-named cmdlets (e.g. Get-RoleGroup) resolve to Purview in the next phase.
        try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { }
    }
}

# ---------------------------------------------------------------- Purview
Write-ReviewLog '=== Microsoft Purview (Security & Compliance PowerShell) ==='
try {
    $sp = Get-ReviewSignInParameters -Command 'Connect-IPPSSession' -Parameters $connParams; Connect-IPPSSession @sp
    Invoke-Collector '04-IPPS-InformationProtection.ps1'
    Invoke-Collector '05-IPPS-DLP.ps1'
    Invoke-Collector '06-IPPS-DataLifecycleRecords.ps1'
    Invoke-Collector '07-IPPS-eDiscovery.ps1'
    Invoke-Collector '08-IPPS-AuditAndAlerts.ps1'
    Invoke-Collector '09-IPPS-RiskAndCommCompliance.ps1'
    Invoke-Collector '10-IPPS-RBAC.ps1'
}
catch {
    Write-ReviewLog "Purview connection failed: $($_.Exception.Message)" -Level Error
    Add-ReviewManifestEntry -Area 'Purview' -Name 'PhaseError' -Status 'Failed' -Note $_.Exception.Message
}
finally { try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { } }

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
