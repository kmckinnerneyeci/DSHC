# Findings engine. Runs offline against a stored scan: no tenant access needed, so it can be re-run
# when thresholds change and is fully testable with sample data.

function Get-PhcInv { param($Scan, [string]$Path) @(Get-PhcPath $Scan "inventory.$Path" | Where-Object { $null -ne $_ }) }
function Get-PhcStr { param($Item, [string]$Name) $v = Get-PhcSetting $Item $Name; if ($v -is [System.Collections.IEnumerable] -and $v -isnot [string]) { ($v -join '; ') } else { "$v" } }
function New-PhcInstance { param([string]$Item, [string]$Detail) [ordered]@{ item = $Item; detail = $Detail } }
function Test-PhcEnabled { param($Item) $e = Get-PhcSetting $Item 'Enabled'; return -not ($e -eq $false -or "$e" -eq 'False') }

function Get-PhcPrivilegedRoleNames {
    param($Scan)
    $defs = Get-PhcInv $Scan 'access.roleDefinitions'
    $names = @($defs | Where-Object { $_.privileged } | ForEach-Object { $_.name })
    if (-not $names) { $names = @(Get-PhcInv $Scan 'access.roleAssignments' | Where-Object { $_.settings.privileged } | ForEach-Object { $_.settings.roleName }) }
    return @($names | Sort-Object -Unique)
}

function Test-PhcHoldsPrivilegedRole {
    param($Account, [string[]]$PrivNames)
    foreach ($r in @($Account.settings.roles)) { foreach ($n in $PrivNames) { if ("$r".StartsWith("$n ")) { return $true } } }
    return $false
}

$script:PhcRules = @{
    # ---------- Information protection ----------
    'IP-01' = { param($s, $c)
        $published = @(Get-PhcInv $s 'informationProtection.labelPolicies' | Where-Object { (Test-PhcEnabled $_) -and (Test-PhcHasValue (Get-PhcSetting $_ 'Labels')) })
        if ($published.Count -eq 0) { @(New-PhcInstance 'Tenant' 'No label policy publishes any labels') } else { @() } }
    'IP-02' = { param($s, $c)
        foreach ($p in Get-PhcInv $s 'informationProtection.labelPolicies') {
            if (-not (Test-PhcHasValue (Get-PhcSetting $p 'Labels'))) { continue }
            if ((Get-PhcStr $p 'Settings') -notmatch 'defaultlabelid,\s*[0-9a-fA-F-]{36}') { New-PhcInstance $p.name 'No default label for documents or email' } } }
    'IP-03' = { param($s, $c)
        foreach ($p in Get-PhcInv $s 'informationProtection.labelPolicies') {
            if (-not (Test-PhcHasValue (Get-PhcSetting $p 'Labels'))) { continue }
            if ((Get-PhcStr $p 'Settings') -notmatch 'mandatory,\s*true') { New-PhcInstance $p.name 'Labeling is optional' } } }
    'IP-04' = { param($s, $c)
        $enc = @(Get-PhcInv $s 'informationProtection.labels' | Where-Object { "$(Get-PhcSetting $_ 'EncryptionEnabled')" -eq 'True' -and "$(Get-PhcSetting $_ 'Disabled')" -ne 'True' })
        if ($enc.Count -eq 0) { @(New-PhcInstance 'Tenant' "$(@(Get-PhcInv $s 'informationProtection.labels').Count) labels, none with encryption") } else { @() } }
    'IP-05' = { param($s, $c)
        $cont = @(Get-PhcInv $s 'informationProtection.labels' | Where-Object { (Get-PhcStr $_ 'ContentType') -match 'Site|UnifiedGroup' })
        if ($cont.Count -eq 0) { @(New-PhcInstance 'Tenant' 'No label is scoped to groups and sites') } else { @() } }
    'IP-06' = { param($s, $c)
        $pols = @(Get-PhcInv $s 'informationProtection.autoLabelPolicies')
        if ($pols.Count -eq 0) { return @(New-PhcInstance 'Tenant' 'No auto-labeling policy configured') }
        foreach ($p in $pols) {
            $mode = Get-PhcStr $p 'Mode'; $age = Get-PhcAgeDays $p.modifiedUtc $c.now
            if ($mode -ne 'Enable' -and $age -gt $c.thresholds.simulationDays) { New-PhcInstance $p.name "Mode $mode, unchanged for $age days" } } }
    'IP-07' = { param($s, $c)
        foreach ($i in Get-PhcInv $s 'exchange.irmConfiguration') { if ("$(Get-PhcSetting $i 'AzureRMSLicensingEnabled')" -ne 'True') { New-PhcInstance 'Exchange' 'AzureRMSLicensingEnabled is False' } } }

    # ---------- Data loss prevention ----------
    'DLP-01' = { param($s, $c)
        $on = @(Get-PhcInv $s 'dlp.policies' | Where-Object { (Get-PhcStr $_ 'Mode') -eq 'Enable' -and (Test-PhcEnabled $_) })
        if ($on.Count -eq 0) { @(New-PhcInstance 'Tenant' "$(@(Get-PhcInv $s 'dlp.policies').Count) DLP policies, none enforced") } else { @() } }
    'DLP-02' = { param($s, $c)
        foreach ($p in Get-PhcInv $s 'dlp.policies') {
            $mode = Get-PhcStr $p 'Mode'; $age = Get-PhcAgeDays $p.modifiedUtc $c.now
            if ($mode -like 'Test*' -and $age -gt $c.thresholds.simulationDays) { New-PhcInstance $p.name "$mode, unchanged for $age days (last changed by $($p.modifiedBy))" } } }
    'DLP-03' = { param($s, $c)
        $on = @(Get-PhcInv $s 'dlp.policies' | Where-Object { (Get-PhcStr $_ 'Mode') -eq 'Enable' -and (Test-PhcEnabled $_) })
        foreach ($loc in @{ ExchangeLocation = 'Exchange email'; SharePointLocation = 'SharePoint sites'; OneDriveLocation = 'OneDrive accounts' }.GetEnumerator() | Sort-Object Value) {
            if (-not ($on | Where-Object { Test-PhcHasValue (Get-PhcSetting $_ $loc.Key) })) { New-PhcInstance $loc.Value 'Not covered by any enforced policy' } } }
    'DLP-04' = { param($s, $c)
        $on = @(Get-PhcInv $s 'dlp.policies' | Where-Object { (Get-PhcStr $_ 'Mode') -eq 'Enable' })
        if (-not ($on | Where-Object { Test-PhcHasValue (Get-PhcSetting $_ 'TeamsLocation') })) { @(New-PhcInstance 'Teams chat and channel messages' 'Not covered by any enforced policy') } else { @() } }
    'DLP-05' = { param($s, $c)
        $on = @(Get-PhcInv $s 'dlp.policies' | Where-Object { (Get-PhcStr $_ 'Mode') -eq 'Enable' })
        if (-not ($on | Where-Object { Test-PhcHasValue (Get-PhcSetting $_ 'EndpointDlpLocation') })) { @(New-PhcInstance 'Devices' 'Not covered by any enforced policy') } else { @() } }
    'DLP-06' = { param($s, $c)
        foreach ($p in Get-PhcInv $s 'dlp.policies') { foreach ($r in @($p.rules)) {
            if ("$(Get-PhcSetting $r 'Disabled')" -eq 'True') { continue }
            $notify = (Test-PhcHasValue (Get-PhcSetting $r 'NotifyUser')) -or (Test-PhcHasValue (Get-PhcSetting $r 'GenerateAlert')) -or (Test-PhcHasValue (Get-PhcSetting $r 'GenerateIncidentReport'))
            if (-not $notify) { New-PhcInstance "$($p.name) / $($r.name)" 'No policy tip, alert or incident report' } } } }
    'DLP-07' = { param($s, $c)
        foreach ($p in Get-PhcInv $s 'dlp.policies') { $d = Get-PhcStr $p 'DistributionStatus'; if ($d -match 'Error|Fail') { New-PhcInstance $p.name "Distribution status: $d" } } }

    # ---------- Data lifecycle ----------
    'RET-01' = { param($s, $c)
        $on = @(Get-PhcInv $s 'lifecycle.retentionPolicies' | Where-Object { Test-PhcEnabled $_ })
        if ($on.Count -eq 0) { @(New-PhcInstance 'Tenant' 'No enabled retention policy') } else { @() } }
    'RET-02' = { param($s, $c)
        $on = @(Get-PhcInv $s 'lifecycle.retentionPolicies' | Where-Object { Test-PhcEnabled $_ })
        if ($on.Count -eq 0) { return @() }   # already RET-01
        $map = [ordered]@{ 'Exchange email' = @('ExchangeLocation'); 'SharePoint sites' = @('SharePointLocation'); 'OneDrive accounts' = @('OneDriveLocation'); 'Teams messages' = @('TeamsChatLocation', 'TeamsChannelLocation') }
        foreach ($k in $map.Keys) {
            $hit = $on | Where-Object { $p = $_; @($map[$k] | Where-Object { Test-PhcHasValue (Get-PhcSetting $p $_) }).Count -gt 0 }
            if (-not $hit) { New-PhcInstance $k 'Not covered by any enabled retention policy' } } }
    'RET-03' = { param($s, $c)
        foreach ($p in Get-PhcInv $s 'lifecycle.retentionPolicies') { $d = Get-PhcStr $p 'DistributionStatus'; if ($d -match 'Error|Fail') { New-PhcInstance $p.name "Distribution status: $d" } } }
    'RET-04' = { param($s, $c)
        if (@(Get-PhcInv $s 'lifecycle.retentionLabels').Count -eq 0) { @(New-PhcInstance 'Tenant' 'No retention labels') } else { @() } }

    # ---------- Audit ----------
    'AUD-01' = { param($s, $c) if (-not (Get-PhcPath $s 'inventory.audit.config').unifiedAuditLogIngestionEnabled) { @(New-PhcInstance 'Tenant' 'UnifiedAuditLogIngestionEnabled is False') } else { @() } }
    'AUD-02' = { param($s, $c) if ((Get-PhcPath $s 'inventory.audit.config').mailboxAuditDisabled) { @(New-PhcInstance 'Tenant' 'Organization AuditDisabled is True') } else { @() } }
    'AUD-03' = { param($s, $c) foreach ($m in Get-PhcInv $s 'audit.bypassMailboxes') { New-PhcInstance $m.name 'AuditBypassEnabled' } }
    'AUD-04' = { param($s, $c) if (@(Get-PhcInv $s 'audit.retentionPolicies').Count -eq 0) { @(New-PhcInstance 'Tenant' 'Only default audit retention') } else { @() } }

    # ---------- eDiscovery and insider risk ----------
    'EDI-01' = { param($s, $c)
        foreach ($k in Get-PhcInv $s 'ediscovery.cases') {
            $age = Get-PhcAgeDays $k.createdUtc $c.now
            if ((Get-PhcStr $k 'Status') -eq 'Active' -and $age -gt $c.thresholds.staleCaseDays) { New-PhcInstance $k.name "Active for $age days, $(@($k.holds).Count) holds" } } }
    'IRM-01' = { param($s, $c) if (@(Get-PhcInv $s 'insiderRisk.policies').Count -eq 0) { @(New-PhcInstance 'Tenant' 'No insider risk policy') } else { @() } }
    'CC-01'  = { param($s, $c) if (@(Get-PhcInv $s 'communicationCompliance.policies').Count -eq 0) { @(New-PhcInstance 'Tenant' 'No communication compliance policy') } else { @() } }

    # ---------- Privileged access ----------
    'PRIV-01' = { param($s, $c)
        $ga = @(Get-PhcInv $s 'access.roleAssignments' | Where-Object { $_.settings.roleTemplateId -eq $c.globalAdminTemplateId })
        $users = @($ga | Where-Object { $_.settings.principalType -eq 'user' } | ForEach-Object { $_.settings.principalName })
        $groupIds = @($ga | Where-Object { $_.settings.principalType -eq 'group' } | ForEach-Object { $_.settings.principalId })
        $users += @(Get-PhcInv $s 'access.privilegedGroups' | Where-Object { $groupIds -contains $_.id } | ForEach-Object { $_.settings.members })
        $users = @($users | Sort-Object -Unique)
        if ($users.Count -lt $c.thresholds.minGlobalAdmins -or $users.Count -gt $c.thresholds.maxGlobalAdmins) { @(New-PhcInstance 'Global Administrator' "$($users.Count) holders: $($users -join ', ')") } else { @() } }
    'PRIV-02' = { param($s, $c)
        foreach ($a in Get-PhcInv $s 'access.roleAssignments') {
            $x = $a.settings
            if ($x.privileged -and $x.state -eq 'Active' -and $x.pimData -and $x.assignmentType -ne 'Activated' -and -not $x.endUtc -and ($c.breakGlass -notcontains $x.principalName)) {
                New-PhcInstance $x.principalName "$($x.roleName), permanent active assignment" } } }
    'PRIV-03' = { param($s, $c) foreach ($u in Get-PhcInv $s 'access.adminAccounts') { if ($u.settings.userType -eq 'Guest') { New-PhcInstance $u.name ($u.settings.roles -join '; ') } } }
    'PRIV-04' = { param($s, $c) foreach ($u in Get-PhcInv $s 'access.adminAccounts') { if ($u.settings.synced -and (Test-PhcHoldsPrivilegedRole $u $c.privNames)) { New-PhcInstance $u.name ($u.settings.roles -join '; ') } } }
    'PRIV-05' = { param($s, $c) foreach ($u in Get-PhcInv $s 'access.adminAccounts') { if ($u.settings.licensed -and (Test-PhcHoldsPrivilegedRole $u $c.privNames) -and ($c.breakGlass -notcontains $u.name)) { New-PhcInstance $u.name ($u.settings.roles -join '; ') } } }
    'PRIV-06' = { param($s, $c)
        $accts = @(Get-PhcInv $s 'access.adminAccounts')
        if (-not ($accts | Where-Object { $_.settings.lastSignInUtc })) { return @() }   # sign-in data not available
        foreach ($u in $accts) {
            if (-not $u.settings.enabled -or ($c.breakGlass -contains $u.name)) { continue }
            $age = Get-PhcAgeDays $u.settings.lastSignInUtc $c.now
            if ($null -eq $age) { New-PhcInstance $u.name 'No sign-in recorded' }
            elseif ($age -gt $c.thresholds.staleAdminDays) { New-PhcInstance $u.name "Last sign-in $age days ago" } } }
    'PRIV-07' = { param($s, $c)
        $adminIds = @(Get-PhcInv $s 'access.adminAccounts' | Where-Object { Test-PhcHoldsPrivilegedRole $_ $c.privNames } | ForEach-Object id)
        foreach ($g in Get-PhcInv $s 'access.privilegedGroups') {
            if (-not @($g.settings.rolesGranted).Count) { continue }
            $bad = @(for ($i = 0; $i -lt @($g.settings.ownerIds).Count; $i++) { if ($adminIds -notcontains $g.settings.ownerIds[$i]) { $g.settings.owners[$i] } })
            if ($bad.Count) { New-PhcInstance $g.name "Owners without admin roles: $($bad -join ', '); grants $($g.settings.rolesGranted -join ', ')" } } }
    'PRIV-08' = { param($s, $c)
        $groups = @(Get-PhcInv $s 'access.purviewRoleGroups') + @(Get-PhcInv $s 'access.exchangeRoleGroups')
        foreach ($g in $groups) {
            $n = "$($g.name) $(Get-PhcStr $g 'Name') $(Get-PhcStr $g 'DisplayName')"
            if (-not ($c.sensitiveRoleGroups | Where-Object { $n -match [regex]::Escape($_) })) { continue }
            $count = [int](Get-PhcSetting $g 'MemberCount')
            if ($count -gt $c.thresholds.maxRoleGroupMembers) { New-PhcInstance "$($g.name) ($($g.type -replace 'RoleGroup',''))" "$count members" } } }
    'PRIV-09' = { param($s, $c) foreach ($u in Get-PhcInv $s 'access.adminAccounts') { if (-not $u.settings.enabled) { New-PhcInstance $u.name ($u.settings.roles -join '; ') } } }

    # ---------- Sharing and oversharing ----------
    'SHR-01' = { param($s, $c)
        $t = @(Get-PhcInv $s 'sharing.tenantSettings')[0]
        $out = @()
        if ((Get-PhcStr $t 'SharingCapability') -eq 'ExternalUserAndGuestSharing') { $out += New-PhcInstance 'SharePoint' 'Anyone links allowed' }
        if ((Get-PhcStr $t 'OneDriveSharingCapability') -eq 'ExternalUserAndGuestSharing') { $out += New-PhcInstance 'OneDrive' 'Anyone links allowed' }
        $out }
    'SHR-02' = { param($s, $c)
        $t = @(Get-PhcInv $s 'sharing.tenantSettings')[0]
        if ($null -eq (Get-PhcSetting $t 'DefaultSharingLinkType')) { return 'NotApplicable' }
        switch (Get-PhcStr $t 'DefaultSharingLinkType') {
            'AnonymousAccess' { @(New-PhcInstance 'Tenant' 'Default link: Anyone') }
            'Internal' { @([ordered]@{ item = 'Tenant'; detail = 'Default link: People in your organization'; warn = $true }) }
            default { @() } } }
    'SHR-03' = { param($s, $c)
        $t = @(Get-PhcInv $s 'sharing.tenantSettings')[0]
        if ((Get-PhcStr $t 'SharingCapability') -ne 'ExternalUserAndGuestSharing') { return 'NotApplicable' }
        if ($null -eq (Get-PhcSetting $t 'RequireAnonymousLinksExpireInDays')) { return 'NotApplicable' }
        $d = [int](Get-PhcSetting $t 'RequireAnonymousLinksExpireInDays')
        if ($d -le 0) { @(New-PhcInstance 'Tenant' 'Anyone links have no expiry') } else { @() } }
    'SHR-04' = { param($s, $c)
        $t = @(Get-PhcInv $s 'sharing.tenantSettings')[0]
        if ((Get-PhcStr $t 'SharingCapability') -eq 'Disabled' -or $null -eq (Get-PhcSetting $t 'ExternalUserExpirationRequired')) { return 'NotApplicable' }
        if ("$(Get-PhcSetting $t 'ExternalUserExpirationRequired')" -ne 'True') { @(New-PhcInstance 'Tenant' 'Guest access does not expire') } else { @() } }
    'SHR-05' = { param($s, $c)
        $t = @(Get-PhcInv $s 'sharing.tenantSettings')[0]
        if ((Get-PhcStr $t 'SharingCapability') -ne 'ExternalUserAndGuestSharing') { return 'NotApplicable' }
        $sites = @(Get-PhcInv $s 'sharing.sites'); if ($sites.Count -and -not ($sites | Where-Object { $_.settings.sharingCapability })) { return 'NotApplicable' }
        foreach ($site in $sites) { if (-not $site.settings.isOneDrive -and $site.settings.sharingCapability -eq 'ExternalUserAndGuestSharing') { New-PhcInstance $site.settings.url 'Site sharing: Anyone' } } }
    'SHR-06' = { param($s, $c)
        $all = @(Get-PhcInv $s 'sharing.sites'); if ($all.Count -and -not ($all | Where-Object { $_.settings.sharingCapability -or $_.settings.owner })) { return 'NotApplicable' }
        foreach ($site in Get-PhcInv $s 'sharing.sites') {
            $x = $site.settings
            if ($x.isOneDrive -or $x.sharingCapability -eq 'Disabled' -or $x.template -match '^(SRCHCEN|SPSMSITEHOST|APPCATALOG|REDIRECTSITE|TEAMCHANNEL)') { continue }
            if (-not (Test-PhcHasValue $x.sensitivityLabel) -or $x.sensitivityLabel -eq '00000000-0000-0000-0000-000000000000') { New-PhcInstance $x.url "Sharing: $($x.sharingCapability), no label" } } }
    'SHR-07' = { param($s, $c)
        $all = @(Get-PhcInv $s 'sharing.sites'); if ($all.Count -and -not ($all | Where-Object { $_.settings.sharingCapability -or $_.settings.owner })) { return 'NotApplicable' }
        $owners = Get-PhcPath $s 'inventory.sharing.groupSiteOwners'
        foreach ($site in Get-PhcInv $s 'sharing.sites') {
            $x = $site.settings
            if ($x.isOneDrive -or $x.template -match '^(SRCHCEN|SPSMSITEHOST|APPCATALOG|REDIRECTSITE)') { continue }
            $go = if ($owners) { @($owners[$site.id]) } else { @() }
            if (-not (Test-PhcHasValue $x.owner) -and $go.Count -eq 0) { New-PhcInstance $x.url 'No owner' } } }
    'SHR-08' = { param($s, $c)
        $all = @(Get-PhcInv $s 'sharing.sites'); if ($all.Count -and -not ($all | Where-Object { $_.settings.sharingCapability -or $_.settings.owner })) { return 'NotApplicable' }
        foreach ($site in Get-PhcInv $s 'sharing.sites') {
            $x = $site.settings
            if ($x.isOneDrive -or $x.sharingCapability -eq 'Disabled') { continue }
            $age = Get-PhcAgeDays $x.lastContentModifiedUtc $c.now
            if ($age -gt $c.thresholds.inactiveSiteDays) { New-PhcInstance $x.url "No content change for $age days; sharing $($x.sharingCapability)" } } }
    'SHR-09' = { param($s, $c)
        $guests = @(Get-PhcInv $s 'sharing.guests')
        $hasSignIn = [bool]($guests | Where-Object { $_.settings.lastSignInUtc })
        foreach ($g in $guests) {
            $created = Get-PhcAgeDays $g.createdUtc $c.now
            if ($g.settings.state -eq 'PendingAcceptance' -and $created -gt 30) { New-PhcInstance $g.name "Invite not accepted after $created days"; continue }
            if ($hasSignIn -and $created -gt $c.thresholds.staleGuestDays) {
                $age = Get-PhcAgeDays $g.settings.lastSignInUtc $c.now
                if ($null -eq $age) { New-PhcInstance $g.name 'Never signed in' }
                elseif ($age -gt $c.thresholds.staleGuestDays) { New-PhcInstance $g.name "Last sign-in $age days ago" } } } }
    'SHR-10' = { param($s, $c)
        $ev = @($c.history | Where-Object { $_.operation -in 'AnonymousLinkCreated', 'AnonymousLinkUpdated' })
        $ev | Group-Object { ($_.object -split '/')[0..4] -join '/' } | Sort-Object Count -Descending | ForEach-Object {
            New-PhcInstance $_.Name "$($_.Count) Anyone links created or updated; latest by $(($_.Group | Sort-Object timeUtc -Descending | Select-Object -First 1).actor)" } }
    'SHR-11' = { param($s, $c)
        foreach ($e in @(Get-PhcPath $s 'deepScan.everyoneGrants')) { if ($e) { New-PhcInstance $e.site "$($e.count) items shared with $($e.principal)" } } }

    # ---------- Copilot readiness ----------
    'AI-01' = { param($s, $c)
        $hit = Get-PhcInv $s 'dlp.policies' | Where-Object { (Get-PhcStr $_ 'Mode') -eq 'Enable' -and (($_.settings | ConvertTo-Json -Compress -Depth 6) -match 'Copilot') }
        if (-not $hit) { @(New-PhcInstance 'Microsoft 365 Copilot' "$($s.licensing.copilotSeats) Copilot seats, no enforced DLP policy for Copilot") } else { @() } }
    'AI-02' = { param($s, $c)
        if ($c.results['IP-01'].status -eq 'Fail') { @(New-PhcInstance 'Tenant' "$($s.licensing.copilotSeats) Copilot seats and no published labels") } else { @() } }
    'AI-03' = { param($s, $c)
        $out = @()
        foreach ($id in 'SHR-01', 'SHR-02', 'SHR-11') { $r = $c.results[$id]; if ($r -and $r.status -in 'Fail', 'Warn') { $out += New-PhcInstance $id "$($r.title): $(@($r.instances).Count) instance(s)" } }
        $out }
}

function Invoke-PhcEvaluation {
    param(
        [Parameter(Mandatory)]$Scan,
        [Parameter(Mandatory)]$FindingsConfig,
        [Parameter(Mandatory)]$Settings,
        [object[]]$History,
        [datetime]$Now = (Get-Date).ToUniversalTime()
    )
    $ctx = @{
        now                  = $Now
        thresholds           = $Settings.thresholds
        breakGlass           = @($Settings.privilegedAccess.breakGlassAccounts)
        sensitiveRoleGroups  = @($Settings.privilegedAccess.sensitiveRoleGroups)
        globalAdminTemplateId = $Settings.privilegedRoleTemplateIds['Global Administrator']
        privNames            = Get-PhcPrivilegedRoleNames $Scan
        history              = @($History)
        results              = [ordered]@{}
    }
    $features = $Scan.licensing.features
    $weights = $FindingsConfig.weights

    foreach ($def in $FindingsConfig.findings) {
        $r = [ordered]@{ id = $def.id; area = $def.area; title = $def.title; severity = $def.severity; license = $def.license; why = $def.why; fix = $def.fix; status = $null; instances = @(); note = $null }
        $missing = @($def.requires | Where-Object {
                switch ($_) {
                    'deepScan' { -not (Get-PhcPath $Scan 'deepScan') }
                    'historyEvents' { $null -eq $History }
                    default { -not (Test-PhcPathPresent $Scan $_) } } })
        if ($def.license -and $null -eq $features) { $r.status = 'Error'; $r.note = 'Licensing could not be read' }
        elseif ($def.license -and -not $features[$def.license]) { $r.status = 'NotLicensed'; $r.note = "Needs $($def.license)" }
        elseif ($missing -contains 'deepScan') { $r.status = 'NotApplicable'; $r.note = 'Deep scan not run for this client' }
        elseif ($missing.Count) {
            $r.status = 'Error'
            $errs = @($Scan.errors | Where-Object { $sec = $_.section; $missing | Where-Object { $_ -like "$sec*" -or $sec -like "$_*" } } | ForEach-Object { $_.message })
            $r.note = "Data not collected: $($missing -join ', ')" + $(if ($errs) { " ($($errs[0]))" } else { '' })
        }
        else {
            try {
                $out = & $script:PhcRules[$def.id] $Scan $ctx
                if ($out -is [string] -and $out -eq 'NotApplicable') { $r.status = 'NotApplicable' }
                else {
                    $inst = @($out | Where-Object { $_ })
                    $r.instances = @($inst | ForEach-Object { [ordered]@{ item = $_.item; detail = $_.detail } })
                    $r.status = if ($inst.Count -eq 0) { 'Pass' } elseif (@($inst | Where-Object { -not $_.warn }).Count -eq 0) { 'Warn' } else { 'Fail' }
                }
            }
            catch { $r.status = 'Error'; $r.note = "Rule error: $($_.Exception.Message)" }
        }
        $ctx.results[$def.id] = $r
    }

    $all = @($ctx.results.Values)
    $score = Get-PhcScore -Results $all -Weights $weights
    $areaScores = [ordered]@{}
    foreach ($a in $FindingsConfig.areas) {
        $sub = @($all | Where-Object { $_.area -eq $a })
        $areaScores[$a] = Get-PhcScore -Results $sub -Weights $weights
    }
    $grade = Get-PhcGrade -Score $score.score -CriticalFail ([bool]($all | Where-Object { $_.severity -eq 'Critical' -and $_.status -eq 'Fail' }))
    [ordered]@{
        evaluatedAt = $Now.ToString('o')
        score       = $score.score
        grade       = $grade
        counts      = [ordered]@{
            fail = @($all | Where-Object status -eq 'Fail').Count; warn = @($all | Where-Object status -eq 'Warn').Count
            pass = @($all | Where-Object status -eq 'Pass').Count; notLicensed = @($all | Where-Object status -eq 'NotLicensed').Count
            notApplicable = @($all | Where-Object status -eq 'NotApplicable').Count; error = @($all | Where-Object status -eq 'Error').Count
        }
        areas       = $areaScores
        findings    = $all
    }
}

function Get-PhcScore {
    param([object[]]$Results, $Weights)
    $earned = 0.0; $possible = 0.0
    foreach ($r in $Results) {
        if ($r.status -notin 'Pass', 'Warn', 'Fail') { continue }
        $w = [double]$Weights[$r.severity]
        $possible += $w
        if ($r.status -eq 'Pass') { $earned += $w } elseif ($r.status -eq 'Warn') { $earned += $w / 2 }
    }
    $score = if ($possible -gt 0) { [int][math]::Round(100 * $earned / $possible) } else { $null }
    [ordered]@{ score = $score; scoredChecks = @($Results | Where-Object { $_.status -in 'Pass', 'Warn', 'Fail' }).Count }
}

function Get-PhcGrade {
    param($Score, [bool]$CriticalFail)
    if ($null -eq $Score) { return 'N/A' }
    $g = if ($Score -ge 90) { 'A' } elseif ($Score -ge 75) { 'B' } elseif ($Score -ge 60) { 'C' } elseif ($Score -ge 40) { 'D' } else { 'F' }
    if ($CriticalFail -and $g -in 'A', 'B') { $g = 'C' }
    return $g
}
