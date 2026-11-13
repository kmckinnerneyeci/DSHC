#Requires -Version 7.2
# ToolkitVersion: 2.10
<#
.SYNOPSIS
    Builds a first-pass findings summary from a Purview review output folder (offline - no tenant calls).

.DESCRIPTION
    Reads the JSON evidence written by Start-PurviewReview.ps1 and produces:
      Findings.csv        one row per check (Area, Check, Status, Result, Detail)
      ReviewSummary.md    the same findings grouped by area, plus collection coverage
    Status values: OK | Review | Gap | Info | NotCollected
    These are starting points for consultant analysis, not final conclusions.

.EXAMPLE
    .\Build-ReviewSummary.ps1 -ReviewPath .\PurviewReviewOutput\PurviewReview-ECI-20261027-140000
#>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$ReviewPath)

$ReviewPath = (Resolve-Path $ReviewPath).Path
$jsonDir    = Join-Path $ReviewPath 'json'
$findings   = [System.Collections.Generic.List[object]]::new()
$runInfoFile = Join-Path $ReviewPath 'run-info.json'
$runInfo  = if (Test-Path $runInfoFile) { Get-Content $runInfoFile -Raw | ConvertFrom-Json } else { $null }
# Data-set prefixes deliberately excluded by an access-scoped run (Start-PurviewReview-AccessScoped.ps1)
$outOfScope = @(if ($runInfo -and $runInfo.PSObject.Properties['OutOfScopePrefixes']) { $runInfo.OutOfScopePrefixes })

# ----------------------------------------------------------------- helpers
function Get-Data([string]$Name) {
    # $null  = data set not collected;  empty array = collected, nothing returned
    $f = Join-Path $jsonDir "$Name.json"
    if (-not (Test-Path $f)) { return $null }
    try {
        $raw = Get-Content -Path $f -Raw
        if ([string]::IsNullOrWhiteSpace($raw)) { return , @() }
        try { return , @($raw | ConvertFrom-Json -Depth 64) }
        catch {
            # Files written by older versions can hold keys that differ only by case (e.g. 'value' / 'Value').
            $rows = foreach ($h in @($raw | ConvertFrom-Json -AsHashtable -Depth 64)) {
                if ($h -is [System.Collections.IDictionary]) {
                    $o = [pscustomobject]@{}
                    foreach ($k in $h.Keys) {
                        if (-not $o.PSObject.Properties["$k"]) { $o | Add-Member -NotePropertyName "$k" -NotePropertyValue $h[$k] }
                    }
                    $o
                }
                else { $h }
            }
            return , @($rows)
        }
    }
    catch {
        Write-Warning "Could not read $Name.json: $($_.Exception.Message)"
        return $null
    }
}
function V($Obj, [string]$Name) {
    if ($null -ne $Obj -and $Obj.PSObject.Properties[$Name]) { return $Obj.$Name }
    return $null
}
function J($Value) { (@($Value) | Where-Object { $null -ne $_ -and "$_" -ne '' } | ForEach-Object { "$_" }) -join ', ' }
function HasValue($Value) { return ((J $Value) -ne '') }
function Add-Finding {
    param(
        [string]$Area, [string]$Check, $Result,
        [ValidateSet('OK', 'Review', 'Gap', 'Info', 'NotCollected')][string]$Status = 'Info',
        [string]$Detail = ''
    )
    $findings.Add([pscustomobject]@{ Area = $Area; Check = $Check; Status = $Status; Result = "$Result"; Detail = $Detail })
}
function Add-NotCollected([string]$Area, [string]$Check, [string]$DataSet) {
    foreach ($prefix in $outOfScope) {
        if ($DataSet -like "$prefix*") {
            Add-Finding -Area $Area -Check $Check -Result 'Out of scope' -Status 'Info' -Detail 'Not collected by design in this access-scoped run (no read access for the collecting account)'
            return
        }
    }
    Add-Finding -Area $Area -Check $Check -Result 'Not collected' -Status 'NotCollected' -Detail "Data set '$DataSet' missing - see manifest.csv"
}
function ModeCounts($Items, [string]$Prop = 'Mode') {
    (@($Items) | Group-Object { "$(V $_ $Prop)" } | Sort-Object Name | ForEach-Object { '{0}: {1}' -f $(if ($_.Name) { $_.Name } else { '(blank)' }), $_.Count }) -join '; '
}
function NotDistributed($Items) {
    @($Items | Where-Object { $s = "$(V $_ 'DistributionStatus')"; $s -and $s -ne 'Success' })
}

# ----------------------------------------------------------------- Collection coverage
$manifestFile = Join-Path $ReviewPath 'manifest.csv'
$manifest = $null
if (-not (Test-Path $manifestFile) -or -not (Get-Content $manifestFile -Raw)) {
    Add-Finding 'Collection' 'Data sets collected' '0' 'Gap' 'Nothing was collected - check logs\collection.log for connection errors'
}
else {
    $manifest = @(Import-Csv $manifestFile)
    $okSets   = @($manifest | Where-Object Status -eq 'Success')
    $badSets  = @($manifest | Where-Object Status -in 'Failed', 'Skipped', 'Blocked')
    Add-Finding 'Collection' 'Data sets collected' ("{0} of {1}" -f $okSets.Count, $manifest.Count) $(if ($okSets.Count -eq 0) { 'Gap' } elseif ($badSets.Count) { 'Review' } else { 'OK' }) `
        (($badSets | ForEach-Object { "$($_.Area)/$($_.Name)=$($_.Status)" }) -join '; ')
}

# ----------------------------------------------------------------- Licensing
$plans = Get-Data 'Tenant-PurviewServicePlans'
if ($null -eq $plans) { Add-NotCollected 'Licensing' 'Purview service plans' 'Tenant-PurviewServicePlans' }
else {
    $active = @($plans | Where-Object { "$($_.ProvisioningStatus)" -eq 'Success' })
    $capabilities = [ordered]@{
        'Information Protection premium (auto-labeling)' = 'MIP_S_CLP2'
        'Audit (Premium)'                                = 'M365_ADVANCED_AUDITING'
        'Insider Risk Management'                        = 'INSIDER_RISK'
        'Communication Compliance'                       = 'COMMUNICATIONS_COMPLIANCE|MICROSOFT_COMMUNICATION_COMPLIANCE'
        'eDiscovery (Premium)'                           = 'EQUIVIO'
        'Records Management'                             = 'RECORDS_MANAGEMENT'
        'Endpoint DLP'                                   = 'MICROSOFTENDPOINTDLP'
        'DLP for Teams'                                  = 'COMMUNICATIONS_DLP'
        'Information Barriers'                           = 'INFORMATION_BARRIERS'
        'Customer Key'                                   = 'CUSTOMER_KEY'
        'Customer Lockbox'                               = 'LOCKBOX'
        'Premium Message Encryption'                     = 'PREMIUM_ENCRYPTION'
    }
    foreach ($k in $capabilities.Keys) {
        $hit = @($active | Where-Object { $_.ServicePlanName -match $capabilities[$k] })
        $skuList = J ($hit | Select-Object -ExpandProperty SkuPartNumber -Unique)
        Add-Finding 'Licensing' $k $(if ($hit) { 'Service plan present' } else { 'Not found in tenant SKUs' }) 'Info' $skuList
    }
}

# ----------------------------------------------------------------- Audit
$aalc = Get-Data 'Exchange-AdminAuditLogConfig'
if ($null -eq $aalc) { Add-NotCollected 'Audit' 'Unified audit log ingestion' 'Exchange-AdminAuditLogConfig' }
else {
    $on = V $aalc[0] 'UnifiedAuditLogIngestionEnabled'
    Add-Finding 'Audit' 'Unified audit log ingestion enabled' $on $(if ($on -eq $true) { 'OK' } else { 'Gap' })
}
$ual = Get-Data 'Exchange-UALIngestionSample'
if ($null -ne $ual) {
    Add-Finding 'Audit' 'Audit records returned for last 48 hours' $ual.Count $(if ($ual.Count -gt 0) { 'OK' } else { 'Review' }) `
        (J ($ual | Select-Object -ExpandProperty RecordType -Unique))
}
$org = Get-Data 'Exchange-OrganizationConfig'
if ($null -ne $org -and $org.Count) {
    $ad = V $org[0] 'AuditDisabled'
    Add-Finding 'Audit' 'Mailbox auditing on by default (AuditDisabled = False)' $ad $(if ($ad -eq $false) { 'OK' } else { 'Gap' })
}
$arp = Get-Data 'Audit-AuditRetentionPolicies'
if ($null -ne $arp) {
    Add-Finding 'Audit' 'Custom audit log retention policies' $arp.Count 'Info' (J ($arp | ForEach-Object { "$($_.Name) [$($_.RetentionDuration)]" }))
}
$alerts = Get-Data 'Audit-AlertPolicies'
if ($null -ne $alerts) {
    $disabled = @($alerts | Where-Object { (V $_ 'Disabled') -eq $true })
    Add-Finding 'Audit' 'Alert policies (total / disabled)' ("{0} / {1}" -f $alerts.Count, $disabled.Count) 'Info'
}

# ----------------------------------------------------------------- Information Protection
$labels = Get-Data 'InfoProtection-SensitivityLabels'
$lp     = Get-Data 'InfoProtection-LabelPolicies'
if ($null -eq $labels) { Add-NotCollected 'Information Protection' 'Sensitivity labels' 'InfoProtection-SensitivityLabels' }
else {
    $sub  = @($labels | Where-Object { HasValue (V $_ 'ParentId') })
    $dis  = @($labels | Where-Object { (V $_ 'Disabled') -eq $true })
    # Prefer the explicit EncryptionEnabled flag (Get-Label -IncludeDetailedLabelActions); LabelActions can list a disabled encrypt action
    $enc  = @($labels | Where-Object {
        $flag = V $_ 'EncryptionEnabled'
        if ($null -ne $flag) { $flag -eq $true } else { (J (V $_ 'LabelActions')) -match '"Type":\s*"encrypt".*"Key":\s*"disabled",\s*"Value":\s*"false"' }
    })
    $mark = @($labels | Where-Object { (J (V $_ 'LabelActions')) -match 'applycontentmarking|applywatermarking' })
    $site = @($labels | Where-Object { "$(V $_ 'ContentType')" -match 'Site|UnifiedGroup' })
    Add-Finding 'Information Protection' 'Sensitivity labels (total / sublabels / disabled)' ("{0} / {1} / {2}" -f $labels.Count, $sub.Count, $dis.Count) $(if ($labels.Count) { 'Info' } else { 'Gap' })
    Add-Finding 'Information Protection' 'Labels applying encryption' $enc.Count 'Info' (J ($enc | ForEach-Object { V $_ 'DisplayName' }))
    Add-Finding 'Information Protection' 'Labels applying content marking' $mark.Count 'Info'
    Add-Finding 'Information Protection' 'Labels scoped to Groups & Sites' $site.Count 'Info' (J ($site | ForEach-Object { V $_ 'DisplayName' }))

    if ($null -ne $lp) {
        $published = @($lp | ForEach-Object { @(V $_ 'Labels') } | ForEach-Object { "$_" }) | Sort-Object -Unique
        $unpub = @($labels | Where-Object { (V $_ 'Disabled') -ne $true -and "$(V $_ 'Name')" -notin $published -and "$(V $_ 'Guid')" -notin $published -and "$(V $_ 'ImmutableId')" -notin $published })
        Add-Finding 'Information Protection' 'Enabled labels not in any label policy' $unpub.Count $(if ($unpub.Count) { 'Review' } else { 'OK' }) (J ($unpub | ForEach-Object { V $_ 'DisplayName' }))
    }
}
if ($null -ne $lp) {
    $mand = @($lp | Where-Object { (J (V $_ 'Settings')) -match 'mandatory\W+true' })
    $deflt = @($lp | Where-Object { (J (V $_ 'Settings')) -match 'defaultlabelid' })
    Add-Finding 'Information Protection' 'Label policies' $lp.Count $(if ($lp.Count) { 'Info' } else { 'Gap' }) (J ($lp | ForEach-Object { V $_ 'Name' }))
    Add-Finding 'Information Protection' 'Label policies with mandatory labeling' $mand.Count 'Info' (J ($mand | ForEach-Object { V $_ 'Name' }))
    Add-Finding 'Information Protection' 'Label policies with a default label' $deflt.Count 'Info' (J ($deflt | ForEach-Object { V $_ 'Name' }))
    $lpNd = NotDistributed $lp
    if ($lpNd.Count) { Add-Finding 'Information Protection' 'Label policies not fully distributed' $lpNd.Count 'Review' (J ($lpNd | ForEach-Object { V $_ 'Name' })) }
}
$alp = Get-Data 'InfoProtection-AutoLabelPolicies'
if ($null -ne $alp) {
    Add-Finding 'Information Protection' 'Auto-labeling policies by mode' $alp.Count 'Info' (ModeCounts $alp)
    $sim = @($alp | Where-Object { "$(V $_ 'Mode')" -like 'Test*' })
    if ($sim.Count) { Add-Finding 'Information Protection' 'Auto-labeling policies still in simulation' $sim.Count 'Review' (J ($sim | ForEach-Object { V $_ 'Name' })) }
}

# ----------------------------------------------------------------- DLP
$dlp = Get-Data 'DLP-Policies'
if ($null -eq $dlp) { Add-NotCollected 'DLP' 'DLP policies' 'DLP-Policies' }
else {
    Add-Finding 'DLP' 'DLP policies by mode' $dlp.Count $(if ($dlp.Count) { 'Info' } else { 'Gap' }) (ModeCounts $dlp)
    $test = @($dlp | Where-Object { "$(V $_ 'Mode')" -like 'Test*' })
    if ($test.Count) { Add-Finding 'DLP' 'DLP policies in simulation/test mode' $test.Count 'Review' (J ($test | ForEach-Object { V $_ 'Name' })) }
    $off = @($dlp | Where-Object { "$(V $_ 'Mode')" -eq 'Disable' -or (V $_ 'Enabled') -eq $false })
    if ($off.Count) { Add-Finding 'DLP' 'DLP policies turned off' $off.Count 'Review' (J ($off | ForEach-Object { V $_ 'Name' })) }
    $nd = NotDistributed $dlp
    Add-Finding 'DLP' 'DLP policies not fully distributed' $nd.Count $(if ($nd.Count) { 'Review' } else { 'OK' }) (J ($nd | ForEach-Object { "$(V $_ 'Name') [$(V $_ 'DistributionStatus')]" }))

    $workloads = @($dlp | Where-Object { "$(V $_ 'Mode')" -eq 'Enable' } | ForEach-Object { "$(J (V $_ 'Workload'))" -split '[,\s]+' } | Where-Object { $_ } | Sort-Object -Unique)
    $expected  = 'Exchange', 'SharePoint', 'OneDriveForBusiness', 'Teams', 'EndpointDevices'
    $missing   = @($expected | Where-Object { $_ -notin $workloads })
    Add-Finding 'DLP' 'Workloads covered by enforced DLP policies' (J $workloads) $(if ($missing.Count) { 'Review' } else { 'OK' }) $(if ($missing.Count) { "No enforced policy for: $(J $missing)" } else { '' })
}
$rules = Get-Data 'DLP-Rules'
if ($null -ne $rules) {
    $rDis   = @($rules | Where-Object { (V $_ 'Disabled') -eq $true })
    $rBlock = @($rules | Where-Object { (V $_ 'BlockAccess') -eq $true })
    $rTips  = @($rules | Where-Object { HasValue (V $_ 'NotifyUser') })
    Add-Finding 'DLP' 'DLP rules (total / disabled / blocking / with user notification)' ("{0} / {1} / {2} / {3}" -f $rules.Count, $rDis.Count, $rBlock.Count, $rTips.Count) 'Info'
}
$sits = Get-Data 'DLP-SensitiveInfoTypes'
if ($null -ne $sits) {
    $custom = @($sits | Where-Object { "$(V $_ 'Publisher')" -notmatch '^Microsoft' })
    Add-Finding 'DLP' 'Sensitive information types (total / custom)' ("{0} / {1}" -f $sits.Count, $custom.Count) 'Info' (J ($custom | ForEach-Object { V $_ 'Name' }))
}
$edm = Get-Data 'DLP-EdmSchemas';          if ($null -ne $edm) { Add-Finding 'DLP' 'Exact Data Match schemas' $edm.Count 'Info' }
$kwd = Get-Data 'DLP-KeywordDictionaries'; if ($null -ne $kwd) { Add-Finding 'DLP' 'Keyword dictionaries' $kwd.Count 'Info' }
$pc  = Get-Data 'InfoProtection-PolicyConfig'
if ($null -ne $pc -and $pc.Count) { Add-Finding 'DLP' 'Endpoint DLP / tenant policy settings present' 'Yes' 'Info' 'Review InfoProtection-PolicyConfig for Endpoint DLP exclusions, unallowed apps/browsers and service domains' }

# ----------------------------------------------------------------- Data Lifecycle & Records
$ret = Get-Data 'Lifecycle-RetentionPolicies'
if ($null -eq $ret) { Add-NotCollected 'Lifecycle' 'Retention policies' 'Lifecycle-RetentionPolicies' }
else {
    Add-Finding 'Lifecycle' 'Retention policies (all types)' $ret.Count $(if ($ret.Count) { 'Info' } else { 'Gap' }) (ModeCounts $ret 'RetentionRuleTypes')
    $off = @($ret | Where-Object { (V $_ 'Enabled') -eq $false })
    if ($off.Count) { Add-Finding 'Lifecycle' 'Retention policies disabled' $off.Count 'Review' (J ($off | ForEach-Object { V $_ 'Name' })) }
    $nd = NotDistributed $ret
    Add-Finding 'Lifecycle' 'Retention policies not fully distributed' $nd.Count $(if ($nd.Count) { 'Review' } else { 'OK' }) (J ($nd | ForEach-Object { "$(V $_ 'Name') [$(V $_ 'DistributionStatus')]" }))
    $locMap = [ordered]@{
        'Exchange mailboxes'      = 'ExchangeLocation'
        'SharePoint sites'        = 'SharePointLocation'
        'OneDrive accounts'       = 'OneDriveLocation'
        'Microsoft 365 Groups'    = 'ModernGroupLocation'
        'Teams channel messages'  = 'TeamsChannelLocation'
        'Teams chats'             = 'TeamsChatLocation'
    }
    $adaptive = @($ret | Where-Object { HasValue (V $_ 'AdaptiveScopeLocation') })
    foreach ($k in $locMap.Keys) {
        # Retention label publishing / auto-apply policies do not retain content by themselves - count only retention policies
        $covered = @($ret | Where-Object { (V $_ 'Enabled') -ne $false -and (J (V $_ 'RetentionRuleTypes')) -notmatch 'Publish|AutoApply' -and (HasValue (V $_ $locMap[$k])) })
        Add-Finding 'Lifecycle' "Retention coverage: $k" $(if ($covered.Count) { "$($covered.Count) policy(ies)" } else { 'No retention policy (label publishing does not count)' }) $(if ($covered.Count) { 'OK' } else { 'Review' }) `
            $(if (-not $covered.Count -and $adaptive.Count) { 'Adaptive-scope policies exist - confirm coverage in AdaptiveScopes' } else { '' })
    }
    $locked = @($ret | Where-Object { (V $_ 'RestrictiveRetention') -eq $true })
    Add-Finding 'Lifecycle' 'Policies with Preservation Lock' $locked.Count 'Info' (J ($locked | ForEach-Object { V $_ 'Name' }))
}
$appRet = Get-Data 'Lifecycle-AppRetentionPolicies'
if ($null -ne $appRet) {
    Add-Finding 'Lifecycle' 'App retention policies (Teams private channels, Viva Engage, Copilot / AI apps)' $appRet.Count 'Info' `
        (J ($appRet | ForEach-Object { "$(V $_ 'Name') [$(J (V $_ 'Applications'))]" }))
}
$rl = Get-Data 'Lifecycle-RetentionLabels'
if ($null -ne $rl) {
    $rec  = @($rl | Where-Object { (V $_ 'IsRecordLabel') -eq $true })
    $reg  = @($rl | Where-Object { (V $_ 'Regulatory') -eq $true })
    $evt  = @($rl | Where-Object { HasValue (V $_ 'EventType') })
    $disp = @($rl | Where-Object { HasValue (V $_ 'ReviewerEmail') })
    Add-Finding 'Lifecycle' 'Retention labels (total / record / regulatory / event-based / disposition review)' `
        ("{0} / {1} / {2} / {3} / {4}" -f $rl.Count, $rec.Count, $reg.Count, $evt.Count, $disp.Count) 'Info'
}
$scopes = Get-Data 'Lifecycle-AdaptiveScopes'
if ($null -ne $scopes) { Add-Finding 'Lifecycle' 'Adaptive scopes' $scopes.Count 'Info' (J ($scopes | ForEach-Object { "$(V $_ 'Name') [$(V $_ 'LocationType')]" })) }
$mrm = Get-Data 'Exchange-MRMRetentionPolicies'
if ($null -ne $mrm) { Add-Finding 'Lifecycle' 'Exchange MRM retention policies (legacy)' $mrm.Count 'Info' (J ($mrm | ForEach-Object { V $_ 'Name' })) }
if ($null -ne $org -and $org.Count) {
    $aea = V $org[0] 'AutoExpandingArchiveEnabled'
    Add-Finding 'Lifecycle' 'Auto-expanding archiving enabled org-wide' $aea 'Info'
}
$mbx = Get-Data 'Exchange-MailboxComplianceInventory'
if ($null -ne $mbx) {
    $emptyGuid = '00000000-0000-0000-0000-000000000000'
    $users = @($mbx | Where-Object { "$($_.RecipientTypeDetails)" -eq 'UserMailbox' })
    $arch  = @($users | Where-Object { "$($_.ArchiveStatus)" -eq 'Active' -or ($_.ArchiveGuid -and "$($_.ArchiveGuid)" -ne $emptyGuid) })
    $lh    = @($mbx | Where-Object { $_.LitigationHoldEnabled -eq $true })
    $delay = @($mbx | Where-Object { $_.DelayHoldApplied -eq $true -or $_.DelayReleaseHoldApplied -eq $true })
    $elc   = @($mbx | Where-Object { $_.ElcProcessingDisabled -eq $true })
    $noAud = @($mbx | Where-Object { $_.AuditEnabled -eq $false })
    $pct   = if ($users.Count) { [math]::Round(100 * $arch.Count / $users.Count, 1) } else { 0 }
    Add-Finding 'Lifecycle' 'User mailboxes with archive enabled' ("{0} of {1} ({2}%)" -f $arch.Count, $users.Count, $pct) 'Info'
    Add-Finding 'Lifecycle' 'Mailboxes on Litigation Hold' $lh.Count 'Info'
    Add-Finding 'Lifecycle' 'Mailboxes with delay hold applied' $delay.Count $(if ($delay.Count) { 'Review' } else { 'OK' })
    Add-Finding 'Lifecycle' 'Mailboxes with retention processing disabled (ElcProcessingDisabled)' $elc.Count $(if ($elc.Count) { 'Review' } else { 'OK' })
    Add-Finding 'Audit' 'Mailboxes with auditing disabled' $noAud.Count $(if ($noAud.Count) { 'Review' } else { 'OK' })
}
$inact = Get-Data 'Exchange-InactiveMailboxes'
if ($null -ne $inact) { Add-Finding 'Lifecycle' 'Inactive mailboxes' $inact.Count 'Info' }

# ----------------------------------------------------------------- eDiscovery
$std  = Get-Data 'eDiscovery-StandardCases'
$prem = Get-Data 'eDiscovery-PremiumCases'
foreach ($pair in @(@('Standard eDiscovery cases', $std), @('Premium eDiscovery cases', $prem))) {
    if ($null -ne $pair[1]) { Add-Finding 'eDiscovery' $pair[0] $pair[1].Count 'Info' (ModeCounts $pair[1] 'Status') }
}
$holds = Get-Data 'eDiscovery-CaseHoldPolicies'
if ($null -ne $holds) {
    $nd = NotDistributed $holds
    $closedWithHold = @($holds | Where-Object { "$(V $_ 'ReviewCaseStatus')" -eq 'Closed' -and (V $_ 'Enabled') -eq $true })
    Add-Finding 'eDiscovery' 'Case hold policies' $holds.Count 'Info'
    Add-Finding 'eDiscovery' 'Case holds not fully distributed' $nd.Count $(if ($nd.Count) { 'Review' } else { 'OK' }) (J ($nd | ForEach-Object { "$(V $_ 'ReviewCaseName')/$(V $_ 'Name')" }))
    if ($closedWithHold.Count) { Add-Finding 'eDiscovery' 'Enabled holds on closed cases' $closedWithHold.Count 'Review' }
}
$srch = Get-Data 'eDiscovery-ComplianceSearches'; if ($null -ne $srch) { Add-Finding 'eDiscovery' 'Content searches' $srch.Count 'Info' }
$eda  = Get-Data 'eDiscovery-CaseAdmins';         if ($null -ne $eda)  { Add-Finding 'eDiscovery' 'eDiscovery Administrators' $eda.Count 'Info' (J ($eda | ForEach-Object { V $_ 'Name' })) }

# ----------------------------------------------------------------- Insider Risk, Comm Compliance, IB, DSPM for AI
$riskSets = [ordered]@{
    'Insider Risk Management policies'      = 'Risk-InsiderRiskPolicies'
    'Communication Compliance policies'     = 'Risk-CommCompliancePolicies'
    'Information Barrier policies'          = 'Risk-InfoBarrierPolicies'
    'Information Barrier segments'          = 'Risk-OrgSegments'
    'DSPM for AI collection policies'       = 'Risk-DSPMforAICollectionPolicies'
}
foreach ($k in $riskSets.Keys) {
    $d = Get-Data $riskSets[$k]
    if ($null -eq $d) { Add-NotCollected 'Risk & Compliance' $k $riskSets[$k] }
    else { Add-Finding 'Risk & Compliance' $k $d.Count 'Info' $(if ($d.Count) { J ($d | ForEach-Object { V $_ 'Name' }) } else { 'None returned - confirm role group membership before concluding none exist' }) }
}

if ($manifest) {
    $ibOff = $manifest | Where-Object { $_.Name -eq 'InfoBarrierAppStatus' -and $_.Note -match 'IBNotEnabledForTenant' }
    if ($ibOff) { Add-Finding 'Risk & Compliance' 'Information Barriers feature enabled for tenant' 'Not enabled' 'Info' 'Tenant reports IBNotEnabledForTenantException - Information Barriers are not in use' }
}
if ($null -ne $std -and $null -ne $prem -and ($std.Count + $prem.Count) -eq 0 -and $null -ne $srch -and $srch.Count -gt 0) {
    Add-Finding 'eDiscovery' 'Content searches exist but no cases are visible' "$($srch.Count) searches / 0 cases" 'Review' 'Cases are only listed for members; confirm case inventory with an eDiscovery Administrator'
}

# ----------------------------------------------------------------- Encryption & key management
$irm = Get-Data 'Exchange-IRMConfiguration'
if ($null -ne $irm -and $irm.Count) {
    $lic = V $irm[0] 'AzureRMSLicensingEnabled'
    Add-Finding 'Encryption' 'Azure RMS licensing enabled in Exchange (AzureRMSLicensingEnabled)' $lic $(if ($lic -eq $true) { 'OK' } else { 'Gap' })
    Add-Finding 'Encryption' 'Decrypt attachments for encrypt-only (DecryptAttachmentForEncryptOnly)' (V $irm[0] 'DecryptAttachmentForEncryptOnly') 'Info'
}
$ome = Get-Data 'Exchange-OMEConfiguration';                 if ($null -ne $ome) { Add-Finding 'Encryption' 'OME branding configurations' $ome.Count 'Info' (J ($ome | ForEach-Object { V $_ 'Identity' })) }
$ck1 = Get-Data 'Exchange-CustomerKeyMailboxPolicies';       if ($null -ne $ck1) { Add-Finding 'Encryption' 'Customer Key mailbox DEPs' $ck1.Count 'Info' }
$ck2 = Get-Data 'Exchange-CustomerKeyMultiWorkloadPolicies'; if ($null -ne $ck2) { Add-Finding 'Encryption' 'Customer Key multi-workload DEPs' $ck2.Count 'Info' }
if ($null -ne $org -and $org.Count) { Add-Finding 'Encryption' 'Customer Lockbox enabled' (V $org[0] 'CustomerLockBoxEnabled') 'Info' }
$tr = Get-Data 'Exchange-TransportRules'
if ($null -ne $tr) {
    $encRules = @($tr | Where-Object { HasValue (V $_ 'ApplyRightsProtectionTemplate') -or (V $_ 'ApplyOME') -eq $true })
    Add-Finding 'Encryption' 'Mail flow rules applying encryption' $encRules.Count 'Info' (J ($encRules | ForEach-Object { V $_ 'Name' }))
    Add-Finding 'DLP' 'Exchange mail flow rules (total)' $tr.Count 'Info' 'Review for rules overlapping or bypassing Purview DLP'
}

# ----------------------------------------------------------------- SharePoint
$spo = Get-Data 'SharePoint-TenantSettings'
if ($null -ne $spo -and $spo.Count) {
    $t = $spo[0]
    $aip = V $t 'EnableAIPIntegration'
    Add-Finding 'SharePoint' 'Sensitivity labels for Office files in SharePoint/OneDrive (EnableAIPIntegration)' $aip $(if ($aip -eq $true) { 'OK' } else { 'Gap' })
    Add-Finding 'SharePoint' 'Sensitivity labels for PDFs (EnableSensitivityLabelforPDF)' (V $t 'EnableSensitivityLabelforPDF') 'Info'
    Add-Finding 'SharePoint' 'External sharing level (SharingCapability)' (V $t 'SharingCapability') 'Info'
    Add-Finding 'SharePoint' 'Default sharing link type' (V $t 'DefaultSharingLinkType') 'Info'
}
elseif ($null -ne ($spg = Get-Data 'Tenant-SharePointSettingsGraph') -and $spg.Count) {
    Add-Finding 'SharePoint' 'External sharing level (from Graph)' (V $spg[0] 'sharingCapability') 'Info' 'SharePoint Online PowerShell not available - label integration settings need a portal check'
    Add-Finding 'SharePoint' 'Sensitivity labels for Office files in SharePoint/OneDrive' 'Not collected' 'NotCollected' 'Requires Get-SPOTenant (SharePoint Administrator) or check in the Purview portal'
}
$sites = Get-Data 'SharePoint-SiteInventory'
if ($null -ne $sites) {
    $labeled = @($sites | Where-Object { HasValue (V $_ 'SensitivityLabel') })
    $pct = if ($sites.Count) { [math]::Round(100 * $labeled.Count / $sites.Count, 1) } else { 0 }
    Add-Finding 'SharePoint' 'Sites with a container sensitivity label' ("{0} of {1} ({2}%)" -f $labeled.Count, $sites.Count, $pct) 'Info'
}

# ----------------------------------------------------------------- Access (RBAC)
$roleMembers = Get-Data 'Tenant-DirectoryRoleMembers'
if ($null -ne $roleMembers) {
    $ga = @($roleMembers | Where-Object { $_.RoleName -eq 'Global Administrator' })
    $gaStatus = if ($ga.Count -ge 5 -or $ga.Count -lt 2) { 'Review' } else { 'OK' }
    Add-Finding 'Access' 'Active Global Administrators' $ga.Count $gaStatus 'Microsoft guidance: fewer than five Global Administrators, at least two (break-glass) accounts'
    foreach ($r in 'Compliance Administrator', 'Compliance Data Administrator', 'Information Protection Administrator', 'Security Administrator', 'Global Reader') {
        $m = @($roleMembers | Where-Object { $_.RoleName -eq $r })
        Add-Finding 'Access' "Entra role (active): $r" $m.Count 'Info' (J ($m | ForEach-Object { if ($_.UserPrincipalName) { $_.UserPrincipalName } else { $_.DisplayName } }))
    }
}
$pim = Get-Data 'Tenant-PimEligibleRoleAssignments'
if ($null -ne $pim) { Add-Finding 'Access' 'PIM eligible role assignments' $pim.Count 'Info' (ModeCounts $pim 'RoleName') }
$rgm = Get-Data 'RBAC-PurviewRoleGroupMembers'
if ($null -ne $rgm) {
    $byGroup = $rgm | Group-Object RoleGroup | Sort-Object Count -Descending
    Add-Finding 'Access' 'Purview role groups with members' @($byGroup).Count 'Info' (($byGroup | ForEach-Object { '{0}: {1}' -f $_.Name, $_.Count }) -join '; ')
    $orgMgmt = @($rgm | Where-Object { $_.RoleGroupName -match 'OrganizationManagement' })
    Add-Finding 'Access' 'Purview Organization Management members' $orgMgmt.Count 'Review' (J ($orgMgmt | ForEach-Object { $_.MemberIdentity }))
}
$csf = Get-Data 'RBAC-ComplianceSecurityFilters'
if ($null -ne $csf) { Add-Finding 'Access' 'Compliance security filters (eDiscovery boundaries)' $csf.Count 'Info' }

# ----------------------------------------------------------------- Output
$findings | Export-Csv -Path (Join-Path $ReviewPath 'Findings.csv') -NoTypeInformation -Encoding utf8

$icon = @{ OK = 'OK'; Review = 'REVIEW'; Gap = 'GAP'; Info = 'info'; NotCollected = 'n/c' }
function Esc([string]$s) { ($s -replace '\|', '/' -replace "`r?`n", ' ') }

$sb = [System.Text.StringBuilder]::new()
[void]$sb.AppendLine('# Microsoft Purview Environment Review - Data Collection Summary')
[void]$sb.AppendLine()
if ($runInfo) {
    [void]$sb.AppendLine("- **Tenant:** $($runInfo.TenantLabel) $(if ($runInfo.TenantId) { "($($runInfo.TenantId))" })")
    [void]$sb.AppendLine("- **Collected by:** $($runInfo.RunBy)  ")
    [void]$sb.AppendLine("- **Collected:** $($runInfo.StartedAt) to $($runInfo.FinishedAt)")
    [void]$sb.AppendLine("- **Phases:** $(J $runInfo.Phases)")
    if ($runInfo.PSObject.Properties['ScopeNote']) { [void]$sb.AppendLine("- **Scope:** $($runInfo.ScopeNote)") }
}
[void]$sb.AppendLine()
$counts = $findings | Group-Object Status | ForEach-Object { "$($_.Name): $($_.Count)" }
[void]$sb.AppendLine("**Status counts:** $(J $counts)")
[void]$sb.AppendLine()
[void]$sb.AppendLine('> Automated first pass. REVIEW/GAP items are prompts for consultant analysis, not final findings. Empty results for role-gated areas (eDiscovery, Insider Risk, Communication Compliance) may reflect the collecting account''s permissions.')
foreach ($grp in ($findings | Group-Object Area)) {
    [void]$sb.AppendLine()
    [void]$sb.AppendLine("## $($grp.Name)")
    [void]$sb.AppendLine()
    [void]$sb.AppendLine('| Status | Check | Result | Detail |')
    [void]$sb.AppendLine('|---|---|---|---|')
    foreach ($f in $grp.Group) {
        [void]$sb.AppendLine(('| {0} | {1} | {2} | {3} |' -f $icon[$f.Status], (Esc $f.Check), (Esc $f.Result), (Esc $f.Detail)))
    }
}
Set-Content -Path (Join-Path $ReviewPath 'ReviewSummary.md') -Value $sb.ToString() -Encoding utf8

Write-Host ''
Write-Host 'Findings summary' -ForegroundColor Cyan
$findings | Group-Object Status | Sort-Object Name | Format-Table Name, Count -AutoSize | Out-Host
Write-Host "Written: $(Join-Path $ReviewPath 'Findings.csv')"
Write-Host "Written: $(Join-Path $ReviewPath 'ReviewSummary.md')"
