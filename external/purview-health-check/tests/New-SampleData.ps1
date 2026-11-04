<#
.SYNOPSIS
  Builds two months of realistic scans for a fictional client (Contoso Dental Group) from objects shaped like
  real cmdlet and Graph output, then runs the offline pipeline (diff, history, findings) on them.
  Used by Test-Offline.ps1 and for demoing the report without touching a real tenant.
#>
param([string]$OutRoot = (Join-Path $PSScriptRoot 'output'))
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $repo 'src/PurviewHealthCheck.psm1') -Force

# Settings for the test: example settings with data written under tests/output.
if (Test-Path $OutRoot) { Remove-Item $OutRoot -Recurse -Force }
New-Item -ItemType Directory -Path "$OutRoot/config" -Force | Out-Null
$s = Get-Content -Raw (Join-Path $repo 'config/settings.example.json') | ConvertFrom-Json -AsHashtable
$s.msp.companyName = 'Northwind IT Services'
$s.msp.technicianDomains = @('northwindit.com')
$s.run.dataRoot = (Join-Path $OutRoot 'data')
$s.privilegedAccess.breakGlassAccounts = @('breakglass@contosodental.onmicrosoft.com')
$s | ConvertTo-Json -Depth 20 | Set-Content "$OutRoot/config/settings.json"
Copy-Item (Join-Path $repo 'config/license-map.json'), (Join-Path $repo 'config/findings.json') "$OutRoot/config/"
$settings = Get-PhcSettings -Path "$OutRoot/config/settings.json"

$tenantId = '7c1e5a2b-0d4f-4b8e-9a61-2f3c8d9e1a47'
$o = { param([hashtable]$h) [pscustomobject]$h }
$g = @{ Public = 'a1b2c3d4-0000-4000-8000-000000000001'; General = 'a1b2c3d4-0000-4000-8000-000000000002'; Confidential = 'a1b2c3d4-0000-4000-8000-000000000003'; Highly = 'a1b2c3d4-0000-4000-8000-000000000004' }

function New-Scan {
    param([string]$ScanId, [string]$When, [bool]$Second)
    $scan = [ordered]@{
        schemaVersion = 1; scanId = $ScanId; scannedAt = $When
        tenant = [ordered]@{ id = $tenantId; name = 'Contoso Dental Group'; defaultDomain = 'contosodental.com'; initialDomain = 'contosodental.onmicrosoft.com'; sharePointAdminUrl = 'https://contosodental-admin.sharepoint.com' }
        status = 'Completed'; errors = @(); inventory = [ordered]@{}
    }
    $skus = @(
        [pscustomobject]@{ skuPartNumber = 'SPB'; capabilityStatus = 'Enabled'; consumedUnits = 82; prepaidUnits = @{ enabled = 85 }
            servicePlans = @('EXCHANGE_S_STANDARD', 'SHAREPOINTSTANDARD', 'AAD_PREMIUM', 'MIP_S_CLP1', 'RMS_S_PREMIUM', 'INTUNE_A', 'ATP_ENTERPRISE', 'MICROSOFT_SEARCH') | ForEach-Object { [pscustomobject]@{ servicePlanName = $_; provisioningStatus = 'Success' } } }
        [pscustomobject]@{ skuPartNumber = 'Microsoft_365_Copilot'; capabilityStatus = 'Enabled'; consumedUnits = 10; prepaidUnits = @{ enabled = 10 }
            servicePlans = @([pscustomobject]@{ servicePlanName = 'M365_COPILOT_APPS'; provisioningStatus = 'Success' }) }
    )
    $scan.licensing = Resolve-PhcLicensing -Skus $skus -LicenseMap $settings.licenseMap

    # ---------- Information protection ----------
    $labels = @(
        & $o @{ Name = 'Public'; DisplayName = 'Public'; ImmutableId = $g.Public; Priority = 0; ContentType = 'File, Email'; EncryptionEnabled = $false; Disabled = $false; WhenCreatedUTC = [datetime]'2025-06-02T15:00:00Z'; WhenChangedUTC = [datetime]'2025-06-02T15:00:00Z' }
        & $o @{ Name = 'General'; DisplayName = 'General'; ImmutableId = $g.General; Priority = 1; ContentType = 'File, Email'; EncryptionEnabled = $false; Disabled = $false; WhenCreatedUTC = [datetime]'2025-06-02T15:00:00Z'; WhenChangedUTC = [datetime]'2025-06-02T15:00:00Z' }
        & $o @{ Name = 'Confidential'; DisplayName = 'Confidential'; ImmutableId = $g.Confidential; Priority = 2; ContentType = 'File, Email'; EncryptionEnabled = $Second; EncryptionProtectionType = $(if ($Second) { 'Template' } else { $null }); Disabled = $false; WhenCreatedUTC = [datetime]'2025-06-02T15:00:00Z'; WhenChangedUTC = $(if ($Second) { [datetime]'2026-10-08T14:12:00Z' } else { [datetime]'2025-06-02T15:00:00Z' }) }
        & $o @{ Name = 'Highly Confidential'; DisplayName = 'Highly Confidential'; ImmutableId = $g.Highly; Priority = 3; ContentType = 'File, Email'; EncryptionEnabled = $true; EncryptionProtectionType = 'Template'; Disabled = $false; WhenCreatedUTC = [datetime]'2025-06-02T15:00:00Z'; WhenChangedUTC = [datetime]'2025-06-09T11:00:00Z' }
    )
    $scan.inventory.informationProtection = [ordered]@{
        labels = @($labels | ConvertTo-PhcItem -Type 'SensitivityLabel')
        labelPolicies = @(& $o @{ Name = 'Global label policy'; Guid = 'b0000000-0000-4000-8000-000000000001'; Labels = @('Public', 'General', 'Confidential', 'Highly Confidential'); ExchangeLocation = @('All'); Settings = @('[requiredowngradejustification, true]', "[defaultlabelid, $($g.General)]"); Enabled = $true; Mode = 'Enforce'; DistributionStatus = 'Success'; WhenCreatedUTC = [datetime]'2025-06-02T15:20:00Z'; WhenChangedUTC = [datetime]'2025-06-02T15:20:00Z' } | ConvertTo-PhcItem -Type 'LabelPolicy')
        autoLabelPolicies = @()
    }

    # ---------- DLP ----------
    $fin = & $o @{ Name = 'U.S. Financial Data'; Guid = 'c0000000-0000-4000-8000-000000000001'; Mode = 'Enable'; Enabled = $true; Priority = 0
        ExchangeLocation = @('All'); SharePointLocation = @('All'); OneDriveLocation = $(if ($Second) { @() } else { @('All') }); TeamsLocation = @(); EndpointDlpLocation = @()
        DistributionStatus = 'Success'; CreatedBy = 'tech1@northwindit.com'; LastModifiedBy = $(if ($Second) { 'dana.lee@contosodental.com' } else { 'tech1@northwindit.com' })
        WhenCreatedUTC = [datetime]'2025-07-11T13:00:00Z'; WhenChangedUTC = $(if ($Second) { [datetime]'2026-10-22T19:41:00Z' } else { [datetime]'2025-07-11T13:00:00Z' }) }
    $finItem = ConvertTo-PhcItem -InputObject $fin -Type 'DlpPolicy'
    $finItem.rules = @(& $o @{ Name = 'Credit card and bank numbers'; ParentPolicyName = 'U.S. Financial Data'; Guid = 'c1000000-0000-4000-8000-000000000001'; Disabled = $false; ContentContainsSensitiveInformation = @('Credit Card Number (min 1, high)', 'U.S. Bank Account Number (min 1, medium)'); BlockAccess = $true; NotifyUser = @('Owner', 'LastModifier'); GenerateIncidentReport = @('SiteAdmin'); GenerateAlert = @('SiteAdmin'); WhenCreatedUTC = [datetime]'2025-07-11T13:00:00Z'; WhenChangedUTC = [datetime]'2025-07-11T13:00:00Z' } | ConvertTo-PhcItem -Type 'DlpRule')
    $phi = & $o @{ Name = 'HIPAA Patient Data'; Guid = 'c0000000-0000-4000-8000-000000000002'; Mode = 'TestWithNotifications'; Enabled = $true; Priority = 1
        ExchangeLocation = @('All'); SharePointLocation = @('All'); OneDriveLocation = @('All'); TeamsLocation = @(); EndpointDlpLocation = @()
        DistributionStatus = 'Success'; CreatedBy = 'tech2@northwindit.com'; LastModifiedBy = 'tech2@northwindit.com'
        WhenCreatedUTC = [datetime]'2026-03-14T16:05:00Z'; WhenChangedUTC = [datetime]'2026-03-14T16:05:00Z' }
    $phiItem = ConvertTo-PhcItem -InputObject $phi -Type 'DlpPolicy'
    $phiItem.rules = @(& $o @{ Name = 'U.S. PHI identifiers'; ParentPolicyName = 'HIPAA Patient Data'; Guid = 'c1000000-0000-4000-8000-000000000002'; Disabled = $false; ContentContainsSensitiveInformation = @('U.S. Social Security Number (min 1, high)', 'Drug Enforcement Agency Number (min 1, high)'); BlockAccess = $false; NotifyUser = @(); GenerateIncidentReport = @(); GenerateAlert = @(); WhenCreatedUTC = [datetime]'2026-03-14T16:05:00Z'; WhenChangedUTC = [datetime]'2026-03-14T16:05:00Z' } | ConvertTo-PhcItem -Type 'DlpRule')
    $scan.inventory.dlp = [ordered]@{ policies = @($finItem, $phiItem); customSensitiveInfoTypes = @(); keywordDictionaries = @() }

    # ---------- Lifecycle ----------
    $ret = @(& $o @{ Name = 'Mail - keep 7 years'; Guid = 'd0000000-0000-4000-8000-000000000001'; Enabled = $true; ExchangeLocation = @('All'); SharePointLocation = @(); OneDriveLocation = @(); TeamsChatLocation = @(); TeamsChannelLocation = @(); DistributionStatus = 'Success'; RestrictiveRetention = $false; CreatedBy = 'tech1@northwindit.com'; WhenCreatedUTC = [datetime]'2025-07-11T13:30:00Z'; WhenChangedUTC = [datetime]'2025-07-11T13:30:00Z' })
    if (-not $Second) { $ret += & $o @{ Name = 'Teams chats - keep 1 year'; Guid = 'd0000000-0000-4000-8000-000000000002'; Enabled = $true; ExchangeLocation = @(); TeamsChatLocation = @('All'); TeamsChannelLocation = @('All'); DistributionStatus = 'Success'; RestrictiveRetention = $false; CreatedBy = 'tech1@northwindit.com'; WhenCreatedUTC = [datetime]'2025-08-01T13:30:00Z'; WhenChangedUTC = [datetime]'2025-08-01T13:30:00Z' } }
    $retItems = foreach ($r in $ret) { $i = ConvertTo-PhcItem -InputObject $r -Type 'RetentionPolicy'; $i.rules = @(& $o @{ Name = "$($r.Name) rule"; Guid = ($r.Guid -replace '^d0','d1'); Policy = $r.Guid; RetentionDuration = $(if ($r.Name -like 'Mail*') { 2555 } else { 365 }); RetentionComplianceAction = 'Keep' } | ConvertTo-PhcItem -Type 'RetentionRule'); $i }
    $scan.inventory.lifecycle = [ordered]@{ retentionPolicies = @($retItems); retentionLabels = @(); adaptiveScopes = @() }

    # ---------- Audit, eDiscovery, Exchange ----------
    $scan.inventory.audit = [ordered]@{
        config = [ordered]@{ unifiedAuditLogIngestionEnabled = $true; mailboxAuditDisabled = $false; customerLockBoxEnabled = $false }
        bypassMailboxes = @(& $o @{ Name = 'scanner@contosodental.com'; Identity = 'scanner'; AuditBypassEnabled = $true } | ConvertTo-PhcItem -Type 'AuditBypassMailbox')
        retentionPolicies = @()
    }
    $case = ConvertTo-PhcItem -Type 'EDiscoveryCase' -InputObject (& $o @{ Name = 'Smith v. Contoso Dental'; Identity = 'e0000000-0000-4000-8000-000000000001'; Status = 'Active'; CaseType = 'eDiscovery'; CreatedDateTime = [datetime]'2025-02-10T17:00:00Z'; CreatedBy = 'dana.lee@contosodental.com' })
    $case.holds = @(& $o @{ Name = 'Smith hold - front desk mailboxes'; Guid = 'e1000000-0000-4000-8000-000000000001'; ExchangeLocation = @('frontdesk@contosodental.com', 'reception@contosodental.com'); Enabled = $true } | ConvertTo-PhcItem -Type 'CaseHold')
    $scan.inventory.ediscovery = [ordered]@{ cases = @($case) }
    $scan.inventory.insiderRisk = [ordered]@{ policies = @() }
    $scan.inventory.communicationCompliance = [ordered]@{ policies = @() }
    $scan.inventory.alerts = [ordered]@{ policies = @(
            & $o @{ Name = 'Elevation of Exchange admin privilege'; Severity = 'Low'; Disabled = $false; NotifyUser = @('TenantAdmins') }
            & $o @{ Name = 'Creation of forwarding/redirect rule'; Severity = 'Informational'; Disabled = $false; NotifyUser = @('TenantAdmins') }
        ) | ConvertTo-PhcItem -Type 'AlertPolicy' }
    $scan.inventory.exchange = [ordered]@{
        transportRules = @(& $o @{ Name = 'Encrypt when subject contains [secure]'; Guid = 'f0000000-0000-4000-8000-000000000001'; State = 'Enabled'; SubjectContainsWords = @('[secure]'); ApplyRightsProtectionTemplate = 'Encrypt'; WhenChanged = [datetime]'2025-07-11T14:00:00Z' } | ConvertTo-PhcItem -Type 'TransportRule')
        irmConfiguration = @(& $o @{ Identity = 'ControlPoint Object'; AzureRMSLicensingEnabled = $true; InternalLicensingEnabled = $true } | ConvertTo-PhcItem -Type 'IrmConfiguration')
        omeConfigurations = @(& $o @{ Identity = 'OME Configuration'; EmailText = ''; PortalText = '' } | ConvertTo-PhcItem -Type 'OmeConfiguration')
    }

    # ---------- Privileged access ----------
    $roles = [ordered]@{
        'Global Administrator' = '62e90394-69f5-4237-9190-012177145e10'; 'Exchange Administrator' = '29232cdf-9323-42fd-ade2-1d097af3e4de'
        'SharePoint Administrator' = 'f28a1f50-f6e7-4571-818b-6a12f2af6b6c'; 'Helpdesk Administrator' = '729827e3-9c14-49f7-bb1b-9608f156bbb8'; 'Global Reader' = 'f2ef992c-3afb-46b9-b7cf-a126ee74c451'
    }
    $priv = @($settings.privilegedRoleTemplateIds.Values)
    $defs = foreach ($k in $roles.Keys) { [ordered]@{ id = $roles[$k]; name = $k; templateId = $roles[$k]; builtIn = $true; privileged = ($priv -contains $roles[$k]) } }
    $people = [ordered]@{
        dana  = @{ id = 'u-dana'; upn = 'dana.lee@contosodental.com'; type = 'Member'; synced = $false; licensed = $true; enabled = $true; last = '2026-11-01T14:00:00Z' }
        mike  = @{ id = 'u-mike'; upn = 'mike.ross@contosodental.com'; type = 'Member'; synced = $true; licensed = $true; enabled = $true; last = '2026-10-30T12:00:00Z' }
        eve   = @{ id = 'u-eve'; upn = 'eve.chan@contosodental.com'; type = 'Member'; synced = $false; licensed = $true; enabled = $true; last = '2026-10-31T09:00:00Z' }
        bg    = @{ id = 'u-bg'; upn = 'breakglass@contosodental.onmicrosoft.com'; type = 'Member'; synced = $false; licensed = $false; enabled = $true; last = '2026-04-02T09:00:00Z' }
        frank = @{ id = 'u-frank'; upn = 'frank.it@contosodental.com'; type = 'Member'; synced = $false; licensed = $false; enabled = $true; last = '2026-06-20T09:00:00Z' }
        cons  = @{ id = 'u-cons'; upn = 'jordan_dentaltechpartners.com#EXT#@contosodental.onmicrosoft.com'; type = 'Guest'; synced = $false; licensed = $false; enabled = $true; last = '2026-10-12T09:00:00Z' }
        old   = @{ id = 'u-old'; upn = 'sam.former@contosodental.com'; type = 'Member'; synced = $false; licensed = $false; enabled = $false; last = '2025-12-01T09:00:00Z' }
        aud   = @{ id = 'u-aud'; upn = 'auditor@contosodental.com'; type = 'Member'; synced = $false; licensed = $true; enabled = $true; last = '2026-10-29T09:00:00Z' }
        om    = @{ id = 'u-om'; upn = 'office.manager@contosodental.com'; type = 'Member'; synced = $false; licensed = $true; enabled = $true; last = '2026-11-01T09:00:00Z' }
    }
    $assign = @(
        @('Global Administrator', 'dana', 'user'), @('Global Administrator', 'mike', 'user'), @('Global Administrator', 'bg', 'user'),
        @('Global Administrator', 'grp', 'group'), @('SharePoint Administrator', 'cons', 'user'), @('Helpdesk Administrator', 'old', 'user'), @('Global Reader', 'aud', 'user')
    )
    if ($Second) { $assign += , @('Global Administrator', 'eve', 'user') }
    $assignItems = foreach ($a in $assign) {
        $rid = $roles[$a[0]]
        if ($a[2] -eq 'group') { $prid = 'g-itadmins'; $pn = 'IT Admins' } else { $prid = $people[$a[1]].id; $pn = $people[$a[1]].upn }
        [ordered]@{ type = 'RoleAssignment'; id = "Active|$rid|$prid|/"; name = "$($a[0]) - $pn"; createdUtc = $null; createdBy = ''; modifiedUtc = $null; modifiedBy = ''
            settings = [ordered]@{ roleName = $a[0]; roleTemplateId = $rid; privileged = ($priv -contains $rid); state = 'Active'; principalId = $prid; principalName = $pn; principalType = $a[2]; scope = '/'; memberType = $null; assignmentType = $null; startUtc = $null; endUtc = $null; pimData = $false } }
    }
    $group = [ordered]@{ type = 'PrivilegedGroup'; id = 'g-itadmins'; name = 'IT Admins'; createdUtc = '2025-05-01T12:00:00Z'; createdBy = ''; modifiedUtc = $null; modifiedBy = ''
        settings = [ordered]@{ isAssignableToRole = $true; dynamic = $false; rolesGranted = @('Global Administrator'); members = @('frank.it@contosodental.com'); memberIds = @('u-frank'); owners = @('mike.ross@contosodental.com', 'office.manager@contosodental.com'); ownerIds = @('u-mike', 'u-om') } }
    $admins = foreach ($k in $people.Keys) {
        if ($k -eq 'om' -or (-not $Second -and $k -eq 'eve')) { continue }
        $p = $people[$k]
        $r = @($assignItems | Where-Object { $_.settings.principalId -eq $p.id } | ForEach-Object { "$($_.settings.roleName) (Active)" })
        if ($k -eq 'frank') { $r += 'Global Administrator (via IT Admins)' }
        [ordered]@{ type = 'AdminAccount'; id = $p.id; name = $p.upn; createdUtc = '2024-01-15T12:00:00Z'; createdBy = ''; modifiedUtc = $null; modifiedBy = ''
            settings = [ordered]@{ displayName = $k; enabled = $p.enabled; userType = $p.type; synced = $p.synced; licensed = $p.licensed; lastSignInUtc = $p.last; roles = $r } }
    }
    $scan.inventory.access = [ordered]@{
        roleDefinitions = @($defs); roleAssignments = @($assignItems); privilegedGroups = @($group); adminAccounts = @($admins)
        purviewRoleGroups = @(
            & $o @{ Name = 'eDiscoveryManager'; DisplayName = 'eDiscovery Manager'; Guid = 'r1'; WhenChangedUTC = [datetime]'2025-02-10T17:00:00Z' }
            & $o @{ Name = 'OrganizationManagement'; DisplayName = 'Organization Management'; Guid = 'r2'; WhenChangedUTC = [datetime]'2025-03-01T17:00:00Z' }
        ) | ForEach-Object {
            $m = if ($_.Name -eq 'eDiscoveryManager') { @('dana.lee@contosodental.com', 'mike.ross@contosodental.com') } else { @('dana.lee@contosodental.com', 'mike.ross@contosodental.com', 'eve.chan@contosodental.com', 'frank.it@contosodental.com', 'office.manager@contosodental.com', 'auditor@contosodental.com', 'sam.former@contosodental.com') }
            ConvertTo-PhcItem -InputObject $_ -Type 'PurviewRoleGroup' -Extra @{ Members = $m; MemberCount = $m.Count } }
        exchangeRoleGroups = @(& $o @{ Name = 'Organization Management'; Guid = 'x1' } | ConvertTo-PhcItem -Type 'ExchangeRoleGroup' -Extra @{ Members = @('dana.lee@contosodental.com', 'mike.ross@contosodental.com', 'frank.it@contosodental.com'); MemberCount = 3 })
    }

    # ---------- Sharing ----------
    $tenantSharing = & $o @{ SharingCapability = $(if ($Second) { 'ExternalUserAndGuestSharing' } else { 'ExternalUserSharingOnly' }); OneDriveSharingCapability = 'ExternalUserSharingOnly'
        DefaultSharingLinkType = 'Internal'; DefaultLinkPermission = 'Edit'; RequireAnonymousLinksExpireInDays = -1; ExternalUserExpirationRequired = $false; ExternalUserExpireInDays = 60
        SharingDomainRestrictionMode = 'None'; PreventExternalUsersFromResharing = $false; ShowEveryoneExceptExternalUsersClaim = $true }
    $site = { param($url, $title, $tpl, $owner, $share, $label, $mod, $grp)
        [ordered]@{ type = $(if ($tpl -like 'SPSPERS*') { 'OneDrive' } else { 'Site' }); id = $url; name = $title; createdUtc = $null; createdBy = ''; modifiedUtc = $mod; modifiedBy = ''
            settings = [ordered]@{ url = $url; template = $tpl; owner = $owner; groupId = $grp; sharingCapability = $share; sensitivityLabel = $label; lockState = 'Unlock'; storageMB = 2048; lastContentModifiedUtc = $mod; isOneDrive = ($tpl -like 'SPSPERS*') } } }
    $base = 'https://contosodental.sharepoint.com'
    $sites = @(
        & $site "$base/" 'Contoso Dental Intranet' 'SITEPAGEPUBLISHING#0' 'dana.lee@contosodental.com' 'Disabled' '' '2026-10-30T10:00:00Z' ''
        & $site "$base/sites/ClinicalOps" 'Clinical Operations' 'GROUP#0' '' 'ExternalUserSharingOnly' '' '2026-10-31T10:00:00Z' 'g-clin'
        & $site "$base/sites/Finance" 'Finance' 'GROUP#0' '' 'Disabled' $g.Confidential '2026-10-28T10:00:00Z' 'g-fin'
        & $site "$base/sites/Marketing" 'Marketing' 'GROUP#0' '' $(if ($Second) { 'ExternalUserAndGuestSharing' } else { 'ExternalUserSharingOnly' }) '' '2026-10-29T10:00:00Z' 'g-mkt'
        & $site "$base/sites/OldProjects2022" 'Old Projects 2022' 'STS#3' '' 'ExternalUserSharingOnly' '' '2024-01-18T10:00:00Z' ''
        & $site "$base/sites/PatientIntake" 'Patient Intake' 'GROUP#0' '' 'ExternalUserSharingOnly' '' '2026-10-25T10:00:00Z' 'g-intake'
        & $site 'https://contosodental-my.sharepoint.com/personal/dana_lee_contosodental_com' 'Dana Lee' 'SPSPERS#10' 'dana.lee@contosodental.com' 'ExternalUserSharingOnly' '' '2026-11-01T10:00:00Z' ''
        & $site 'https://contosodental-my.sharepoint.com/personal/mike_ross_contosodental_com' 'Mike Ross' 'SPSPERS#10' 'mike.ross@contosodental.com' 'ExternalUserSharingOnly' '' '2026-10-30T10:00:00Z' ''
    )
    $guests = @(
        ,@('jordan@dentaltechpartners.com', 'Accepted', '2025-03-01T10:00:00Z', '2026-10-12T09:00:00Z')
        ,@('billing@claimsco.com', 'Accepted', '2025-05-11T10:00:00Z', '2026-10-20T09:00:00Z')
        ,@('lab.orders@smilelab.com', 'Accepted', '2025-01-20T10:00:00Z', '2026-02-02T09:00:00Z')
        ,@('newhire.temp@gmail.com', 'PendingAcceptance', '2026-08-01T10:00:00Z', $null)
        ,@('auditor@cpafirm.com', 'PendingAcceptance', '2026-06-15T10:00:00Z', $null)
        ,@('designer@brightads.com', 'Accepted', '2026-10-27T10:00:00Z', '2026-10-28T09:00:00Z')
    ) | ForEach-Object { [ordered]@{ type = 'Guest'; id = "guest-$($_[0])"; name = $_[0]; createdUtc = $_[2]; createdBy = ''; modifiedUtc = $null; modifiedBy = ''; settings = [ordered]@{ displayName = $_[0]; state = $_[1]; enabled = $true; lastSignInUtc = $_[3] } } }
    $scan.inventory.sharing = [ordered]@{
        tenantSettings = @(ConvertTo-PhcItem -InputObject $tenantSharing -Type 'SharePointTenantSettings')
        sites = $sites; guests = @($guests)
        groupSiteOwners = [ordered]@{ "$base/sites/ClinicalOps" = @('dana.lee@contosodental.com'); "$base/sites/Finance" = @('mike.ross@contosodental.com'); "$base/sites/Marketing" = @('eve.chan@contosodental.com'); "$base/sites/PatientIntake" = @('office.manager@contosodental.com') }
    }
    return $scan
}

function New-Event { param($When, $Actor, $Op, $Cat, $Rec, $Obj, $Detail)
    [ordered]@{ id = "evt-$When-$Op-$Obj"; timeUtc = $When; actor = $Actor; byMsp = ($Actor -like '*@northwindit.com'); operation = $Op; category = $Cat; recordType = $Rec; object = $Obj; detail = $Detail; source = 'AuditLog' } }

# Scan 1: 1 October 2026 (with 180 days of audit history)
$scan1 = New-Scan -ScanId '20261001-020000' -When '2026-10-01T02:00:00.0000000Z' -Second:$false
$scan1.history = [ordered]@{ queries = @(); events = @(
    New-Event '2026-03-14T16:05:00Z' 'tech2@northwindit.com' 'New-DlpCompliancePolicy' 'Purview' 'SecurityComplianceCenterEOPCmdlet' 'HIPAA Patient Data' 'Mode=TestWithNotifications; ExchangeLocation=All; SharePointLocation=All; OneDriveLocation=All'
    New-Event '2026-06-20T09:12:00Z' 'dana.lee@contosodental.com' 'Add member to group.' 'PrivilegedAccess' 'AzureActiveDirectory' 'IT Admins' 'Target: frank.it@contosodental.com'
    New-Event '2026-08-01T10:00:00Z' 'office.manager@contosodental.com' 'SharingInvitationCreated' 'Sharing' 'SharePointSharingOperation' 'https://contosodental.sharepoint.com/sites/ClinicalOps' 'Target: newhire.temp@gmail.com'
) }
# Scan 2: 2 November 2026
$scan2 = New-Scan -ScanId '20261102-020000' -When '2026-11-02T02:00:00.0000000Z' -Second:$true
$scan2.history = [ordered]@{ queries = @(); events = @(
    New-Event '2026-10-08T14:12:00Z' 'tech1@northwindit.com' 'Set-Label' 'Purview' 'SecurityComplianceCenterEOPCmdlet' 'Confidential' 'Identity=Confidential; EncryptionEnabled=True; EncryptionProtectionType=Template'
    New-Event '2026-10-15T20:03:00Z' 'tech1@northwindit.com' 'Remove-RetentionCompliancePolicy' 'Purview' 'SecurityComplianceCenterEOPCmdlet' 'Teams chats - keep 1 year' 'Identity=Teams chats - keep 1 year'
    New-Event '2026-10-22T19:41:00Z' 'dana.lee@contosodental.com' 'Set-DlpCompliancePolicy' 'Purview' 'SecurityComplianceCenterEOPCmdlet' 'U.S. Financial Data' 'Identity=U.S. Financial Data; RemoveOneDriveLocation=All'
    New-Event '2026-10-24T15:30:00Z' 'dana.lee@contosodental.com' 'Add member to role.' 'PrivilegedAccess' 'AzureActiveDirectory' 'Global Administrator' 'Target: eve.chan@contosodental.com'
    New-Event '2026-10-28T13:02:00Z' 'dana.lee@contosodental.com' 'SharingPolicyChanged' 'Sharing' 'SharePoint' 'Tenant' 'SharingCapability: ExternalUserSharingOnly -> ExternalUserAndGuestSharing'
    New-Event '2026-10-29T16:44:00Z' 'eve.chan@contosodental.com' 'AnonymousLinkCreated' 'Sharing' 'SharePointSharingOperation' 'https://contosodental.sharepoint.com/sites/Marketing/Shared Documents/Campaigns/Q4 price list.xlsx' 'Anyone link, edit'
    New-Event '2026-10-30T10:15:00Z' 'eve.chan@contosodental.com' 'AnonymousLinkCreated' 'Sharing' 'SharePointSharingOperation' 'https://contosodental.sharepoint.com/sites/Marketing/Shared Documents/Brand/Logo pack.zip' 'Anyone link, view'
    New-Event '2026-10-30T10:16:00Z' 'designer@brightads.com' 'AnonymousLinkCreated' 'Sharing' 'SharePointSharingOperation' 'https://contosodental.sharepoint.com/sites/Marketing/Shared Documents/Brand/Mockups' 'Anyone link, edit'
    New-Event '2026-10-27T10:00:00Z' 'eve.chan@contosodental.com' 'SharingInvitationCreated' 'Sharing' 'SharePointSharingOperation' 'https://contosodental.sharepoint.com/sites/Marketing' 'Target: designer@brightads.com'
) }

$tenantDir = Join-Path $settings.run.dataRoot $tenantId
foreach ($sc in $scan1, $scan2) {
    $dir = Join-Path $tenantDir $sc.scanId
    Save-PhcJson -Object $sc -Path (Join-Path $dir 'scan.json')
    $state = Get-PhcTenantState -Settings $settings -TenantId $tenantId
    $summary = Complete-PhcTenantResults -Settings $settings -Scan (ConvertFrom-PhcJsonFile (Join-Path $dir 'scan.json')) -State $state -ScanDir $dir
    Write-Host ("{0}: score {1} grade {2}, {3} failing" -f $sc.scanId, $summary.score, $summary.grade, $summary.fail)
}
Write-Host "Sample data: $tenantDir"
