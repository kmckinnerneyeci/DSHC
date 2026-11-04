# DLP deep scan: collection. Read-only. Produces the raw DLP dataset the analyzer (Analyze-Dlp.ps1) works from.

function Find-PhcValue {
    <# First value found for any of the property names, searching nested objects and arrays (case-insensitive). #>
    param($Object, [string[]]$Names, [int]$Depth = 0)
    if ($null -eq $Object -or $Depth -gt 6) { return $null }
    if ($Object -is [string] -or $Object -is [ValueType]) { return $null }
    if ($Object -is [System.Collections.IDictionary]) {
        foreach ($k in $Object.Keys) { if ($Names -contains "$k" -and $null -ne $Object[$k] -and "$($Object[$k])" -ne '') { return $Object[$k] } }
        foreach ($k in $Object.Keys) { $v = Find-PhcValue $Object[$k] $Names ($Depth + 1); if ($null -ne $v) { return $v } }
        return $null
    }
    if ($Object -is [System.Collections.IEnumerable]) {
        foreach ($i in $Object) { $v = Find-PhcValue $i $Names ($Depth + 1); if ($null -ne $v) { return $v } }
        return $null
    }
    foreach ($p in $Object.PSObject.Properties) { if ($Names -contains $p.Name -and $null -ne $p.Value -and "$($p.Value)" -ne '') { return $p.Value } }
    foreach ($p in $Object.PSObject.Properties) { $v = Find-PhcValue $p.Value $Names ($Depth + 1); if ($null -ne $v) { return $v } }
    return $null
}

function ConvertTo-PhcRawJson {
    param($Value)
    if ($null -eq $Value -or "$Value" -eq '') { return $null }
    try { return ($Value | ConvertTo-Json -Depth 15 -Compress -WarningAction SilentlyContinue) } catch { return "$Value" }
}

function Get-PhcDlpActivityKind {
    param([string]$Activity, $Map)
    foreach ($k in 'match', 'enforce', 'override', 'falsePositive') { if (@($Map[$k]) -contains $Activity) { return $k } }
    return 'other'
}

function ConvertFrom-PhcActivityRecord {
    <# One Activity Explorer record -> one normalized DLP event. Field names vary by workload, so lookups are tolerant. #>
    param($Rec, $Map)
    $act = "$(Find-PhcValue $Rec @('Activity'))"
    [ordered]@{
        time          = ConvertTo-PhcValue (Find-PhcValue $Rec @('Happened', 'CreationTime', 'TimeStamp', 'Timestamp'))
        kind          = Get-PhcDlpActivityKind $act $Map
        activity      = $act
        workload      = "$(Find-PhcValue $Rec @('Workload'))"
        policy        = "$(Find-PhcValue $Rec @('PolicyName', 'DLPPolicyName'))"
        rule          = "$(Find-PhcValue $Rec @('RuleName', 'PolicyRuleName', 'DLPPolicyRuleName'))"
        user          = "$(Find-PhcValue $Rec @('User', 'UserId', 'UserPrincipalName', 'Actor'))"
        item          = "$(Find-PhcValue $Rec @('FilePath', 'ObjectId', 'Subject', 'FileName', 'TargetFilePath', 'ItemName'))"
        justification = "$(Find-PhcValue $Rec @('Justification', 'OverrideJustification', 'JustificationText', 'Reason'))"
        source        = 'ActivityExplorer'
    }
}

function ConvertFrom-PhcDlpAuditRecord {
    <# One unified audit log DLP record -> one event per matched rule. #>
    param($Rec, $Map)
    $d = $Rec.auditData
    $op = "$($Rec.operation)"
    $kind = Get-PhcDlpActivityKind $op $Map
    $exc = $d.ExceptionInfo
    if ($exc -and ($exc.FalsePositive -eq $true -or "$($exc.FalsePositive)" -eq 'True')) { $kind = 'falsePositive' }
    elseif ($exc -and ($exc.Reason -or $exc.Justification) -and $kind -eq 'match') { $kind = 'override' }
    $item = if ($d.SharePointMetaData.FilePathUrl) { $d.SharePointMetaData.FilePathUrl } elseif ($d.ExchangeMetaData.Subject) { "Email: $($d.ExchangeMetaData.Subject)" } else { "$($d.ObjectId)" }
    foreach ($p in @($d.PolicyDetails)) {
        foreach ($r in @($p.Rules)) {
            [ordered]@{
                time = ConvertTo-PhcValue $Rec.createdDateTime; kind = $kind; activity = $op; workload = "$($d.Workload)"
                policy = "$($p.PolicyName)"; rule = "$($r.RuleName)"; user = "$($Rec.userPrincipalName)"; item = "$item"
                justification = "$($exc.Justification)$(if ($exc.Reason) { " ($($exc.Reason))" })"; actions = @($r.Actions) -join ','
                source = 'AuditLog'
            }
        }
    }
}

function Invoke-PhcCollectDlp {
    param(
        [Parameter(Mandatory)]$Settings,
        [Parameter(Mandatory)][System.Collections.IDictionary]$Scan,
        [Parameter(Mandatory)]$DlpConfig
    )
    $tenantId = $Scan.tenant.id
    $days = [int]$Scan.days
    $end = (Get-Date).ToUniversalTime(); $start = $end.AddDays(-$days)
    $map = $DlpConfig.activityMap
    $gToken = Get-PhcToken -Settings $Settings -TenantId $tenantId -Scope 'https://graph.microsoft.com/.default'

    # Tenant identity and licensing (needed for app-only Exchange connections and license-gated locations).
    $org = @(Invoke-PhcGraph -Token $gToken -Uri '/organization?$select=id,displayName,verifiedDomains')[0]
    if (-not $Scan.tenant.name -or $Scan.tenant.name -eq $tenantId) { $Scan.tenant.name = $org.displayName }
    $Scan.tenant.initialDomain = (@($org.verifiedDomains) | Where-Object isInitial | Select-Object -First 1).name
    Invoke-PhcSection $Scan 'licensing' { Resolve-PhcLicensing -Skus (Invoke-PhcGraph -Token $gToken -Uri '/subscribedSkus' -All) -LicenseMap $Settings.licenseMap }

    $conn = Get-PhcExchangeConnection -Settings $Settings -Scan $Scan
    Connect-IPPSSession @conn -ShowBanner:$false -ErrorAction Stop
    try {
        Invoke-PhcSection $Scan 'policies' {
            $rules = @(Get-DlpComplianceRule)
            foreach ($p in Get-DlpCompliancePolicy -DistributionDetail) {
                $item = ConvertTo-PhcItem -InputObject $p -Type 'DlpPolicy'
                $item.raw = [ordered]@{ policy = ConvertTo-PhcRawJson $p }
                $item.rules = @(foreach ($r in ($rules | Where-Object { "$($_.ParentPolicyName)" -eq $p.Name } | Sort-Object { [int]$_.Priority })) {
                        $ri = ConvertTo-PhcItem -InputObject $r -Type 'DlpRule'
                        $ri.raw = [ordered]@{
                            ContentContainsSensitiveInformation         = ConvertTo-PhcRawJson $r.ContentContainsSensitiveInformation
                            ExceptIfContentContainsSensitiveInformation = ConvertTo-PhcRawJson $r.ExceptIfContentContainsSensitiveInformation
                            AdvancedRule                                = "$($r.AdvancedRule)"
                            AlertProperties                             = ConvertTo-PhcRawJson $r.AlertProperties
                            EndpointDlpRestrictions                     = ConvertTo-PhcRawJson $r.EndpointDlpRestrictions
                        }
                        $ri
                    })
                $item
            }
        }

        # Real activity, first choice: Activity Explorer (per-rule matches, enforcements, overrides).
        $Scan.activity = [ordered]@{ source = $null; from = $start.ToString('o'); to = $end.ToString('o'); truncated = $false; events = @(); sample = @() }
        try {
            $acts = @($map.match) + @($map.enforce) + @($map.override) + @($map.falsePositive) | Sort-Object -Unique
            $events = [System.Collections.Generic.List[object]]::new(); $sample = [System.Collections.Generic.List[object]]::new()
            # Activity Explorer accepts only the past 30 days, no future times: stay a little inside both ends.
            $aeEnd = $end.AddMinutes(-5); $aeStart = $start; if ($aeStart -lt $end.AddDays(-30).AddHours(1)) { $aeStart = $end.AddDays(-30).AddHours(1) }
            $common = @{ StartTime = $aeStart.ToString('MM/dd/yyyy HH:mm', [cultureinfo]::InvariantCulture); EndTime = $aeEnd.ToString('MM/dd/yyyy HH:mm', [cultureinfo]::InvariantCulture); OutputFormat = 'Json'; PageSize = 1000; Filter1 = @('Activity') + $acts }
            $res = Export-ActivityExplorerData @common -ErrorAction Stop
            while ($true) {
                $recs = @($res.ResultData | ConvertFrom-Json -Depth 20 -ErrorAction SilentlyContinue)
                foreach ($r in $recs) { if ($sample.Count -lt 25) { $sample.Add($r) }; $events.Add((ConvertFrom-PhcActivityRecord -Rec $r -Map $map)) }
                if ($res.LastPage -eq $true -or -not $res.Watermark -or $events.Count -ge [int]$DlpConfig.maxActivityRecords) { break }
                $res = Export-ActivityExplorerData @common -PageCookie $res.Watermark -ErrorAction Stop
            }
            $Scan.activity.source = 'ActivityExplorer'
            $Scan.activity.events = $events.ToArray()
            $Scan.activity.sample = $sample.ToArray()
            $Scan.activity.truncated = ($events.Count -ge [int]$DlpConfig.maxActivityRecords)
            Write-PhcLog "  activity (Activity Explorer) : $($events.Count)"
        }
        catch {
            $Scan.errors += [ordered]@{ section = 'activity.activityExplorer'; message = $_.Exception.Message }
            Write-PhcLog "  Activity Explorer not available: $($_.Exception.Message)" 'WARN'
        }

        Invoke-PhcSection $Scan 'custody.ediscoveryManagers' {
            $m = @(Get-RoleGroupMember -Identity 'eDiscoveryManager' -ErrorAction SilentlyContinue | ForEach-Object { if ($_.PrimarySmtpAddress) { "$($_.PrimarySmtpAddress)" } else { "$($_.Name)" } })
            $m += @(Get-eDiscoveryCaseAdmin -ErrorAction SilentlyContinue | ForEach-Object { "$($_.PrimarySmtpAddress)" })
            @($m | Where-Object { $_ } | Sort-Object -Unique)
        }
        Invoke-PhcSection $Scan 'custody.auditRetentionPolicies' {
            @(Get-UnifiedAuditLogRetentionPolicy | ForEach-Object { [ordered]@{ name = $_.Name; duration = "$($_.RetentionDuration)"; recordTypes = "$($_.RecordTypes)"; operations = "$($_.Operations)" } })
        }
        Invoke-PhcSection $Scan 'custody.evidenceStorage' {
            # Device evidence collection is part of the endpoint DLP settings; reported as Unknown when not readable.
            $status = 'Unknown'
            try {
                $j = Get-PolicyConfig -ErrorAction Stop | ConvertTo-Json -Depth 8 -WarningAction SilentlyContinue
                if ($j -match '(?i)"[^"]*evidence[^"]*"\s*:\s*"[^"]{4,}"') { $status = 'Configured' } elseif ($j -match '(?i)evidence') { $status = 'NotConfigured' }
            } catch { }
            $status
        }
    }
    finally { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue }

    # Fallback for activity: the unified audit log (DLP record types), when Activity Explorer is not readable.
    if (-not $Scan.activity.source) {
        try {
            $body = @{ '@odata.type' = '#microsoft.graph.security.auditLogQuery'; displayName = "PHC DLP $($Scan.scanId)"; filterStartDateTime = $start.ToString('o'); filterEndDateTime = $end.ToString('o'); recordTypeFilters = @($DlpConfig.auditRecordTypes) }
            $q = Invoke-PhcGraph -Token $gToken -Method POST -Uri '/security/auditLog/queries' -Body $body
            $got = Receive-PhcAuditQuery -Settings $Settings -Token $gToken -QueryId $q.id -WaitMinutes ([int]$DlpConfig.auditWaitMinutes)
            if ($got.done) {
                $Scan.activity.events = @($got.records | ForEach-Object { ConvertFrom-PhcDlpAuditRecord -Rec $_ -Map $map })
                $Scan.activity.sample = @($got.records | Select-Object -First 25)
                $Scan.activity.source = 'AuditLog'
                Write-PhcLog "  activity (audit log) : $(@($Scan.activity.events).Count)"
            } else { $Scan.errors += [ordered]@{ section = 'activity.auditLog'; message = "Audit log query still $($got.status) after $($DlpConfig.auditWaitMinutes) minutes" } }
        } catch { $Scan.errors += [ordered]@{ section = 'activity.auditLog'; message = $_.Exception.Message } }
    }

    # DLP alerts and how they were handled (Microsoft Defender).
    Invoke-PhcSection $Scan 'alerts' {
        $since = $start.ToString('yyyy-MM-ddTHH:mm:ssZ')
        $a = Invoke-PhcGraph -Token $gToken -Uri "/security/alerts_v2?`$filter=serviceSource eq 'dataLossPrevention' and createdDateTime ge $since" -All
        @($a | ForEach-Object {
                [ordered]@{
                    id = $_.id; title = $_.title; severity = $_.severity; status = $_.status; assignedTo = $_.assignedTo
                    classification = $_.classification; determination = $_.determination
                    createdUtc = ConvertTo-PhcValue $_.createdDateTime; updatedUtc = ConvertTo-PhcValue $_.lastUpdateDateTime
                    policyName = "$($_.alertPolicyId)"; description = "$($_.description)".Substring(0, [Math]::Min(300, "$($_.description)".Length))
                }
            })
    }

    # Approval rules need a manager on each sender; count licensed members without one.
    $hasApproval = [bool](@($Scan.policies) | ForEach-Object { $_.rules } | Where-Object { Test-PhcDlpApproval $_ })
    if ($hasApproval) {
        Invoke-PhcSection $Scan 'users' {
            $u = Invoke-PhcGraph -Token $gToken -Uri "/users?`$filter=accountEnabled eq true and userType eq 'Member'&`$select=id,userPrincipalName,assignedLicenses&`$expand=manager(`$select=id)&`$count=true" -All -Advanced
            $lic = @($u | Where-Object { @($_.assignedLicenses).Count -gt 0 })
            $none = @($lic | Where-Object { -not $_.manager })
            [ordered]@{ checked = $true; total = $lic.Count; withoutManager = $none.Count; sample = @($none | Select-Object -First 20 | ForEach-Object userPrincipalName) }
        }
    }
}
