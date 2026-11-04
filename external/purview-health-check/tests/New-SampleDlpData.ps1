<#
.SYNOPSIS
  Builds a realistic raw DLP dataset (objects shaped like Get-DlpComplianceRule, Activity Explorer records and
  Defender alerts) for the fictional Contoso Dental, runs the real normalization and analysis, and writes
  tests/output/dlp-sample/dlp-raw.json and dlp-model.json.
#>
param([string]$OutDir = (Join-Path $PSScriptRoot 'output/dlp-sample'), [string]$Baseline = 'healthcare')
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $repo 'src/PurviewHealthCheck.psm1') -Force
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$dlpConfig = ConvertFrom-PhcJsonFile (Join-Path $repo 'config/dlp.json')
$baselines = ConvertFrom-PhcJsonFile (Join-Path $repo 'config/dlp-baselines.json')
$now = [datetime]'2026-11-03T12:00:00Z'
$o = { param([hashtable]$h) [pscustomobject]$h }
$sit = { param($name, $min, $conf) @{ name = $name; mincount = "$min"; confidencelevel = $conf } }
$cc = { param([object[]]$types) @(@{ operator = 'Or'; groups = @(@{ name = 'Default'; operator = 'Or'; sensitivetypes = @($types); labels = @() }) }) }

function New-Rule { param($Obj) $i = ConvertTo-PhcItem -InputObject $Obj -Type 'DlpRule'; $i.raw = [ordered]@{
        ContentContainsSensitiveInformation = ConvertTo-PhcRawJson $Obj.ContentContainsSensitiveInformation
        ExceptIfContentContainsSensitiveInformation = $null; AdvancedRule = ''
        AlertProperties = ConvertTo-PhcRawJson $Obj.AlertProperties; EndpointDlpRestrictions = ConvertTo-PhcRawJson $Obj.EndpointDlpRestrictions }; $i }
function New-Policy { param($Obj, $Rules) $i = ConvertTo-PhcItem -InputObject $Obj -Type 'DlpPolicy'; $i.raw = [ordered]@{ policy = ConvertTo-PhcRawJson $Obj }; $i.rules = @($Rules); $i }

$policies = @(
    New-Policy (& $o @{ Name = 'U.S. Financial Data'; Guid = 'p1'; Mode = 'Enable'; Enabled = $true; Priority = 0; ExchangeLocation = @('All'); SharePointLocation = @('All'); OneDriveLocation = @(); TeamsLocation = @(); EndpointDlpLocation = @(); DistributionStatus = 'Success'; WhenCreatedUTC = [datetime]'2025-07-11T13:00:00Z'; WhenChangedUTC = [datetime]'2026-10-22T19:41:00Z'; CreatedBy = 'tech1@northwindit.com'; LastModifiedBy = 'dana.lee@contosodental.com' }) @(
        New-Rule (& $o @{ Name = 'High volume card numbers'; ParentPolicyName = 'U.S. Financial Data'; Priority = 0; Disabled = $false
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'Credit Card Number' 10 'High')))
                BlockAccess = $true; BlockAccessScope = 'All'; NotifyAllowOverride = @('WithJustification'); NotifyUser = @('Owner', 'LastModifier'); NotifyPolicyTipCustomText = 'Card data cannot be shared.'
                GenerateAlert = @('SiteAdmin'); AlertProperties = @{ AggregationType = 'SimpleAggregation'; Threshold = 10; Window = 60 }; ReportSeverityLevel = 'High'
                GenerateIncidentReport = @('compliance@contosodental.com'); IncidentReportContent = @('All'); WhenCreatedUTC = [datetime]'2025-07-11T13:00:00Z' })
        New-Rule (& $o @{ Name = 'Low volume card numbers'; ParentPolicyName = 'U.S. Financial Data'; Priority = 1; Disabled = $false
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'Credit Card Number' 1 'Medium'), (& $sit 'U.S. Bank Account Number' 1 'Medium')))
                BlockAccess = $false; NotifyAllowOverride = @('FalsePositive'); NotifyUser = @('Owner')
                GenerateAlert = @('SiteAdmin'); AlertProperties = @{ AggregationType = 'None' }; ReportSeverityLevel = 'Low'
                GenerateIncidentReport = @(); WhenCreatedUTC = [datetime]'2025-07-11T13:00:00Z' })
    )
    New-Policy (& $o @{ Name = 'HIPAA Patient Data'; Guid = 'p2'; Mode = 'TestWithNotifications'; Enabled = $true; Priority = 1; ExchangeLocation = @('All'); SharePointLocation = @('All'); OneDriveLocation = @('All'); OneDriveLocationException = @('https://contosodental-my.sharepoint.com/personal/ceo_contosodental_com'); TeamsLocation = @(); EndpointDlpLocation = @(); DistributionStatus = 'Success'; WhenCreatedUTC = [datetime]'2026-03-14T16:05:00Z'; WhenChangedUTC = [datetime]'2026-03-14T16:05:00Z'; CreatedBy = 'tech2@northwindit.com'; LastModifiedBy = 'tech2@northwindit.com' }) @(
        New-Rule (& $o @{ Name = 'Patient SSNs'; ParentPolicyName = 'HIPAA Patient Data'; Priority = 0; Disabled = $false
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'U.S. Social Security Number (SSN)' 1 'High')))
                AccessScope = 'NotInOrganization'; BlockAccess = $true; BlockAccessScope = 'PerUser'; NotifyAllowOverride = @('WithoutJustification'); NotifyUser = @('Owner')
                GenerateAlert = @(); GenerateIncidentReport = @() })
        New-Rule (& $o @{ Name = 'Many SSNs (notify)'; ParentPolicyName = 'HIPAA Patient Data'; Priority = 1; Disabled = $false
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'U.S. Social Security Number (SSN)' 5 'High')))
                AccessScope = 'NotInOrganization'; BlockAccess = $false; NotifyUser = @('Owner'); GenerateAlert = @('SiteAdmin'); AlertProperties = @{ AggregationType = 'SimpleAggregation' } })
        New-Rule (& $o @{ Name = 'DEA numbers'; ParentPolicyName = 'HIPAA Patient Data'; Priority = 2; Disabled = $true
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'Drug Enforcement Agency (DEA) Number' 1 'High')))
                BlockAccess = $true; BlockAccessScope = 'All'; GenerateAlert = @('SiteAdmin') })
    )
    New-Policy (& $o @{ Name = 'Patient files on devices'; Guid = 'p3'; Mode = 'Enable'; Enabled = $true; Priority = 2; ExchangeLocation = @(); EndpointDlpLocation = @('All'); DistributionStatus = 'Success'; WhenCreatedUTC = [datetime]'2026-05-02T10:00:00Z'; WhenChangedUTC = [datetime]'2026-05-02T10:00:00Z' }) @(
        New-Rule (& $o @{ Name = 'Block USB copy of patient data'; ParentPolicyName = 'Patient files on devices'; Priority = 0; Disabled = $false
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'International Classification of Diseases (ICD-10-CM)' 1 'Medium'), (& $sit 'U.S. Social Security Number (SSN)' 1 'High')))
                EndpointDlpRestrictions = @(@{ Setting = 'CopyToRemovableMedia'; Value = 'Block' }, @{ Setting = 'Print'; Value = 'Audit' })
                GenerateAlert = @('SiteAdmin'); AlertProperties = @{ AggregationType = 'SimpleAggregation' }; GenerateIncidentReport = @('compliance@contosodental.com'); IncidentReportContent = @('Default') })
    )
    New-Policy (& $o @{ Name = 'Outbound finance approval'; Guid = 'p4'; Mode = 'Enable'; Enabled = $true; Priority = 3; ExchangeLocation = @('All'); DistributionStatus = 'Success'; WhenCreatedUTC = [datetime]'2026-08-19T10:00:00Z'; WhenChangedUTC = [datetime]'2026-08-19T10:00:00Z' }) @(
        New-Rule (& $o @{ Name = 'Card lists need manager approval'; ParentPolicyName = 'Outbound finance approval'; Priority = 0; Disabled = $false
                ContentContainsSensitiveInformation = (& $cc @((& $sit 'Credit Card Number' 5 'High')))
                AccessScope = 'NotInOrganization'; ModerateMessageByManager = $true; NotifyUser = @('Owner'); GenerateAlert = @('SiteAdmin'); AlertProperties = @{ AggregationType = 'SimpleAggregation' }; GenerateIncidentReport = @('compliance@contosodental.com'); IncidentReportContent = @('All') })
    )
)

# Activity Explorer-shaped records, then the real normalization.
$recs = [System.Collections.Generic.List[object]]::new()
$addRec = { param($act, $pol, $rule, $user, $item, $wl, $just, $day) $recs.Add([pscustomobject]@{ Happened = $now.AddDays(-$day).ToString('o'); Activity = $act; Workload = $wl; User = $user; FilePath = $item; PolicyMatchInfo = [pscustomobject]@{ PolicyName = $pol; RuleName = $rule }; JustificationText = $just }) }
$users = 'eve.chan@contosodental.com', 'mike.ross@contosodental.com', 'billing@contosodental.com', 'frontdesk@contosodental.com', 'dana.lee@contosodental.com'
for ($i = 0; $i -lt 12; $i++) { & $addRec 'DLPRuleMatch' 'U.S. Financial Data' 'High volume card numbers' $users[$i % 2] "https://contosodental.sharepoint.com/sites/Finance/Card export $i.xlsx" 'SharePoint' '' ($i + 1) }
for ($i = 0; $i -lt 2; $i++) { & $addRec 'DLPRuleUndo' 'U.S. Financial Data' 'High volume card numbers' $users[0] "https://contosodental.sharepoint.com/sites/Finance/Card export $i.xlsx" 'SharePoint' 'Sending to our processor for the monthly reconciliation' ($i + 2) }
for ($i = 0; $i -lt 300; $i++) { & $addRec 'DLPRuleMatch' 'U.S. Financial Data' 'Low volume card numbers' $users[$i % 5] "Email: Invoice $i" 'Exchange' '' ($i % 29) }
for ($i = 0; $i -lt 75; $i++) { & $addRec 'DLPInfo' 'U.S. Financial Data' 'Low volume card numbers' $users[$i % 5] "Email: Invoice $i" 'Exchange' '' ($i % 29) }
for ($i = 0; $i -lt 120; $i++) { & $addRec 'DLPRuleMatch' 'HIPAA Patient Data' 'Patient SSNs' $users[2 + ($i % 3)] "Email: Referral packet $i" 'Exchange' '' ($i % 29) }
for ($i = 0; $i -lt 90; $i++) { & $addRec 'DLPRuleUndo' 'HIPAA Patient Data' 'Patient SSNs' $users[2 + ($i % 3)] "Email: Referral packet $i" 'Exchange' '' ($i % 29) }
for ($i = 0; $i -lt 30; $i++) { & $addRec 'DLPRuleMatch' 'HIPAA Patient Data' 'Many SSNs (notify)' $users[3] "Email: Referral packet $i" 'Exchange' '' ($i % 29) }
for ($i = 0; $i -lt 8; $i++) { & $addRec 'DLPRuleEnforce' 'Patient files on devices' 'Block USB copy of patient data' $users[3] "C:\Users\frontdesk\Documents\Patient list $i.xlsx" 'Endpoint' '' ($i + 3) }
for ($i = 0; $i -lt 6; $i++) { & $addRec 'DLPRuleMatch' 'Outbound finance approval' 'Card lists need manager approval' $users[2] "Email: Card list $i" 'Exchange' '' ($i + 4) }

$alerts = [System.Collections.Generic.List[object]]::new()
for ($i = 0; $i -lt 40; $i++) {
    $alerts.Add([ordered]@{ id = "a$i"; title = "DLP policy match for rule Low volume card numbers"; severity = 'low'
            status = $(if ($i -lt 22) { 'resolved' } elseif ($i -lt 34) { 'new' } else { 'inProgress' })
            assignedTo = $(if ($i -lt 22) { 'dana.lee@contosodental.com' } else { $null })
            classification = $(if ($i -lt 14) { 'falsePositive' } elseif ($i -lt 20) { 'informationalExpectedActivity' } elseif ($i -lt 22) { $null } else { $null })
            determination = $null; createdUtc = $now.AddDays(-($i % 25) - 1).ToString('o'); updatedUtc = $now.ToString('o'); policyName = ''; description = '' })
}
for ($i = 0; $i -lt 3; $i++) { $alerts.Add([ordered]@{ id = "b$i"; title = "DLP policy match for rule High volume card numbers"; severity = 'high'; status = 'resolved'; assignedTo = 'dana.lee@contosodental.com'; classification = 'truePositive'; determination = 'other'; createdUtc = $now.AddDays(-$i - 2).ToString('o'); updatedUtc = $now.ToString('o'); policyName = ''; description = '' }) }

$raw = [ordered]@{
    schemaVersion = 1; kind = 'dlp'; scanId = '20261103-120000'; scannedAt = $now.ToString('o'); baseline = $Baseline; days = 30
    tenant = [ordered]@{ id = '7c1e5a2b-0d4f-4b8e-9a61-2f3c8d9e1a47'; name = 'Contoso Dental Group'; initialDomain = 'contosodental.onmicrosoft.com' }
    errors = @()
    licensing = [ordered]@{ features = [ordered]@{ AdvancedInfoProtection = $false; TeamsDlp = $false; EndpointDlp = $false; AuditPremium = $false; InsiderRisk = $false; CommCompliance = $false; EntraP1 = $true; EntraP2 = $false; Copilot = $true; SharePointAdvancedManagement = $true }; copilotSeats = 10 }
    policies = $policies
    activity = [ordered]@{ source = 'ActivityExplorer'; from = $now.AddDays(-30).ToString('o'); to = $now.ToString('o'); truncated = $false; events = @($recs | ForEach-Object { ConvertFrom-PhcActivityRecord -Rec $_ -Map $dlpConfig.activityMap }); sample = @($recs | Select-Object -First 3) }
    alerts = @($alerts)
    users = [ordered]@{ checked = $true; total = 82; withoutManager = 7; sample = @('billing@contosodental.com') }
    custody = [ordered]@{ ualEnabled = $true; ediscoveryManagers = @('dana.lee@contosodental.com'); auditRetentionPolicies = @(); evidenceStorage = 'Unknown' }
}
Save-PhcJson -Object $raw -Path (Join-Path $OutDir 'dlp-raw.json')
$model = Invoke-PhcDlpAnalysis -Raw (ConvertFrom-PhcJsonFile (Join-Path $OutDir 'dlp-raw.json')) -DlpConfig $dlpConfig -Baselines $baselines -BaselineKey $Baseline -Now $now
$model.status = 'Completed'
Save-PhcJson -Object $model -Path (Join-Path $OutDir 'dlp-model.json')
Write-Host "DLP sample: score $($model.summary.score), coverage $($model.summary.coveragePct)%, $($model.summary.noisyRules) noisy rules, custody $($model.summary.custodyComplete)/6, $($model.summary.recommendations) recommendations"
