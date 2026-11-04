# DLP deep scan: analysis. Runs offline on the raw DLP dataset and produces the model the web app draws:
# rule logic, flowchart inputs, per-rule activity, coverage grid, noise, chain of custody and recommendations.

$script:PhcDlpLocations = [ordered]@{ Exchange = 'Exchange'; SharePoint = 'SharePoint'; OneDrive = 'OneDrive'; Teams = 'Teams'; Devices = 'EndpointDlp' }
$script:PhcLocationLicense = @{ Teams = 'TeamsDlp'; Devices = 'EndpointDlp'; Copilot = 'Copilot' }

function Test-PhcTruthy { param($v) if ($null -eq $v) { return $false }; $s = "$v"; return ($s -ne '' -and $s -ne 'False' -and $s -ne 'None' -and $s -ne '0') }
function Get-PhcList { param($v) if ($null -eq $v) { return @() }; if ($v -is [string]) { return @($v -split '\s*[,;]\s*' | Where-Object { $_ -and $_ -ne 'None' }) }; return @($v | ForEach-Object { "$_" } | Where-Object { $_ -and $_ -ne 'None' }) }

function Test-PhcDlpApproval {
    param($Rule)
    foreach ($k in @($Rule.settings.Keys)) { if ($k -match '(?i)moderat|approv' -and (Test-PhcTruthy $Rule.settings[$k])) { return $true } }
    return $false
}

function Get-PhcConfidenceRank {
    param($c)
    $s = "$c"
    if ($s -match '^(?i)high') { return 3 } if ($s -match '^(?i)medium') { return 2 } if ($s -match '^(?i)low') { return 1 }
    if ($s -match '^\d+$') { $n = [int]$s; if ($n -ge 85) { return 3 } elseif ($n -ge 75) { return 2 } else { return 1 } }
    return 2
}
function Get-PhcConfidenceName { param([int]$r) @('', 'low', 'medium', 'high')[$r] }

function Get-PhcDlpSensitiveTypes {
    <# Sensitive information types and labels in a rule condition, from the raw JSON (any nesting) or the flattened string. #>
    param([string]$RawJson, [string]$Flat)
    $sits = [System.Collections.Generic.List[object]]::new(); $labels = [System.Collections.Generic.List[string]]::new()
    $walk = {
        param($n, [bool]$inLabels)
        if ($null -eq $n) { return }
        if ($n -is [System.Collections.IDictionary]) {
            $keys = @($n.Keys | ForEach-Object { "$_".ToLower() })
            $name = $null; foreach ($k in $n.Keys) { if ("$k" -ieq 'name') { $name = "$($n[$k])" } }
            $get = { param($w) foreach ($k in $n.Keys) { if ("$k" -ieq $w) { return $n[$k] } }; $null }
            if ($name -and ($inLabels -or ("$(& $get 'type')" -ieq 'Sensitivity'))) { $labels.Add($name) }
            elseif ($name -and ($keys -contains 'mincount' -or $keys -contains 'minconfidence' -or $keys -contains 'confidencelevel' -or $keys -contains 'maxcount')) {
                $conf = & $get 'confidencelevel'; if (-not $conf) { $conf = & $get 'minconfidence' }
                $mc = & $get 'mincount'; if (-not "$mc" -or "$mc" -eq '-1') { $mc = 1 }
                $sits.Add([ordered]@{ name = $name; minCount = [int]$mc; confidence = Get-PhcConfidenceRank $conf })
            }
            foreach ($k in $n.Keys) { & $walk $n[$k] ("$k" -ieq 'labels') }
            return
        }
        if ($n -is [System.Collections.IEnumerable] -and $n -isnot [string]) { foreach ($i in $n) { & $walk $i $inLabels } }
    }
    if ($RawJson) { try { & $walk ($RawJson | ConvertFrom-Json -AsHashtable -Depth 40) $false } catch { } }
    if ($sits.Count -eq 0 -and $Flat) {
        foreach ($m in [regex]::Matches($Flat, '(?i)name=([^;]+?)(?:;|$)')) { $sits.Add([ordered]@{ name = $m.Groups[1].Value.Trim(); minCount = 1; confidence = 2 }) }
    }
    # Same type listed twice (for example in two groups): keep the loosest threshold, since that is what matches.
    $byName = [ordered]@{}
    foreach ($s in $sits) { $k = $s.name.ToLower(); if (-not $byName.Contains($k) -or $s.minCount -lt $byName[$k].minCount) { $byName[$k] = $s } }
    [ordered]@{ sits = @($byName.Values); labels = @($labels | Sort-Object -Unique) }
}

function Get-PhcDlpRuleModel {
    param($Rule, [int]$Index)
    $s = $Rule.settings; $raw = $Rule.raw
    $cond = Get-PhcDlpSensitiveTypes -RawJson $raw.ContentContainsSensitiveInformation -Flat (Get-PhcStr $Rule 'ContentContainsSensitiveInformation')
    if (-not $cond.sits.Count -and $raw.AdvancedRule) { $cond = Get-PhcDlpSensitiveTypes -RawJson $raw.AdvancedRule -Flat '' }
    $exc = Get-PhcDlpSensitiveTypes -RawJson $raw.ExceptIfContentContainsSensitiveInformation -Flat ''

    # Other conditions and exceptions: every non-empty setting whose name is a known condition, or starts with ExceptIf.
    $other = @(); $exceptions = @()
    foreach ($k in @($s.Keys)) {
        $v = $s[$k]
        if (-not (Test-PhcTruthy $v)) { continue }
        if ($k -like 'ExceptIf*' -and $k -ne 'ExceptIfContentContainsSensitiveInformation') { $exceptions += "$($k.Substring(8)): $((Get-PhcList $v) -join ', ')" }
        elseif ($k -in 'AccessScope', 'RecipientDomainIs', 'SentTo', 'SentToMemberOf', 'From', 'FromMemberOf', 'FromScope', 'AnyOfRecipientAddressContainsWords', 'AnyOfRecipientAddressMatchesPatterns', 'SubjectContainsWords', 'SubjectOrBodyContainsWords', 'ContentExtensionMatchesWords', 'DocumentNameMatchesWords', 'DocumentIsPasswordProtected', 'DocumentIsUnsupported', 'ContentPropertyContainsWords', 'ContentIsNotLabeled', 'DocumentSizeOver') {
            if ($k -eq 'AccessScope' -and "$v" -eq 'None') { continue }
            $other += "${k}: $((Get-PhcList $v) -join ', ')"
        }
    }
    if ($exc.sits.Count) { $exceptions += "Contains: $(($exc.sits | ForEach-Object name) -join ', ')" }

    # Actions
    $block = Test-PhcTruthy $s['BlockAccess']
    $scope = switch ("$($s['BlockAccessScope'])") { 'All' { 'everyone' } 'PerUser' { 'people outside the organization' } 'PerAnonymousUser' { 'anyone with the link' } default { 'everyone' } }
    $ov = (Get-PhcList $s['NotifyAllowOverride']) -join ','
    $override = [ordered]@{ allowed = [bool]$ov; withJustification = $ov -match 'WithJustification'; withoutJustification = $ov -match 'WithoutJustification'; falsePositive = $ov -match 'FalsePositive' }
    $alertProps = $null; if ($raw.AlertProperties) { try { $alertProps = $raw.AlertProperties | ConvertFrom-Json -AsHashtable } catch { } }
    $aggType = if ($alertProps) { "$(Find-PhcValue $alertProps @('AggregationType'))" } else { '' }
    $alertOn = (Get-PhcList $s['GenerateAlert']).Count -gt 0
    $incident = Get-PhcList $s['GenerateIncidentReport']
    $incContent = (Get-PhcList $s['IncidentReportContent']) -join ','
    $encrypt = [bool](@($s.Keys) | Where-Object { $_ -match '(?i)^EncryptRMSTemplate$|^ApplyRightsProtection|RightsProtectMessage' -and (Test-PhcTruthy $s[$_]) })
    $approval = Test-PhcDlpApproval $Rule
    $quarantine = Test-PhcTruthy $s['Quarantine']
    $endpoint = @()
    if ($raw.EndpointDlpRestrictions) { try { foreach ($e in @($raw.EndpointDlpRestrictions | ConvertFrom-Json -AsHashtable)) { if ($e) { $endpoint += "$(Find-PhcValue $e @('Setting')): $(Find-PhcValue $e @('Value'))" } } } catch { } }
    $endpointBlock = [bool]($endpoint | Where-Object { $_ -match '(?i)block' })
    $notify = (Get-PhcList $s['NotifyUser']).Count -gt 0

    $strength = if ($block -and -not $override.allowed) { 4 } elseif ($block -or $approval -or $encrypt -or $quarantine) { 3 } elseif ($endpointBlock) { 3 } elseif ($endpoint.Count) { 2 } else { 1 }
    $outcome = if ($block -and -not $override.allowed) { "Block $scope" }
               elseif ($block -and $override.withJustification) { 'Block; override needs justification' }
               elseif ($block) { 'Block; user can override' }
               elseif ($approval) { 'Hold for approval' }
               elseif ($encrypt) { 'Encrypt' }
               elseif ($quarantine) { 'Quarantine' }
               elseif ($endpoint.Count) { 'Device restrictions' }
               elseif ($notify) { 'Policy tip only (audit)' }
               else { 'Log only (no user or admin notice)' }

    [ordered]@{
        id = "r$Index"; name = $Rule.name; priority = [int](Get-PhcSetting $Rule 'Priority'); disabled = Test-PhcTruthy $s['Disabled']
        createdUtc = $Rule.createdUtc; createdBy = $Rule.createdBy; modifiedUtc = $Rule.modifiedUtc; modifiedBy = $Rule.modifiedBy
        conditions = [ordered]@{ sits = @($cond.sits); labels = @($cond.labels); other = @($other) }
        exceptions = @($exceptions)
        actions = [ordered]@{
            block = $block; blockScope = $(if ($block) { $scope } else { $null }); override = $override; approval = $approval; encrypt = $encrypt; quarantine = $quarantine
            endpoint = @($endpoint); notifyUser = $notify; policyTip = Test-PhcTruthy $s['NotifyPolicyTipCustomText']
            alert = [ordered]@{ on = $alertOn; aggregated = ($aggType -and $aggType -notmatch '(?i)^none$'); aggregation = $aggType; severity = "$($s['ReportSeverityLevel'])" }
            incidentReport = [ordered]@{ on = $incident.Count -gt 0; recipients = @($incident); content = $incContent; includesContent = $incContent -match '(?i)All|OriginalContent|MatchedItem|DetectionDetails' }
            stopProcessing = Test-PhcTruthy $s['StopPolicyProcessing']
        }
        strength = $strength; outcome = $outcome
    }
}

function Get-PhcDlpPolicyLocations {
    param($Policy)
    $s = $Policy.settings
    $locs = [ordered]@{}
    foreach ($loc in $script:PhcDlpLocations.Keys) {
        $prefix = $script:PhcDlpLocations[$loc]
        $inc = Get-PhcList $s["${prefix}Location"]
        $exc = @(); foreach ($k in @($s.Keys)) { if ($k -like "$prefix*" -and $k -match 'Exception' -and (Test-PhcTruthy $s[$k])) { $exc += Get-PhcList $s[$k] } }
        $locs[$loc] = [ordered]@{ included = @($inc); excluded = @($exc | Sort-Object -Unique); covered = $inc.Count -gt 0 }
    }
    $copilot = ("$($Policy.raw.policy)" -match '(?i)copilot') -or ("$(Get-PhcStr $Policy 'Workload')" -match '(?i)copilot')
    $locs['Copilot'] = [ordered]@{ included = @($(if ($copilot) { 'All' })); excluded = @(); covered = $copilot }
    $locs
}

function Test-PhcRuleCovers {
    <# True when every match of rule B is also a match of rule A (A is looser or equal on every type and has no extra conditions). #>
    param($A, $B)
    if (-not $A.conditions.sits.Count -or -not $B.conditions.sits.Count) { return $false }
    if ($A.conditions.other.Count -gt $B.conditions.other.Count -or $A.exceptions.Count -gt 0 -or $A.conditions.labels.Count) { return $false }
    foreach ($b in $B.conditions.sits) {
        $a = $A.conditions.sits | Where-Object { $_.name -ieq $b.name } | Select-Object -First 1
        if (-not $a -or $a.minCount -gt $b.minCount -or $a.confidence -gt $b.confidence) { return $false }
    }
    # A must catch B's content: A's types must all appear in B (OR semantics would differ; stay conservative).
    foreach ($a in $A.conditions.sits) { if (-not ($B.conditions.sits | Where-Object { $_.name -ieq $a.name })) { return $false } }
    return $true
}

function Invoke-PhcDlpAnalysis {
    param(
        [Parameter(Mandatory)]$Raw,
        [Parameter(Mandatory)]$DlpConfig,
        [Parameter(Mandatory)]$Baselines,
        [string]$BaselineKey = 'general-us',
        [datetime]$Now = (Get-Date).ToUniversalTime()
    )
    $baseline = $Baselines.baselines[$BaselineKey]; if (-not $baseline) { $BaselineKey = 'general-us'; $baseline = $Baselines.baselines['general-us'] }
    $noiseCfg = $DlpConfig.noise
    $features = if ($Raw.licensing) { $Raw.licensing.features } else { @{} }
    $events = @($Raw.activity.events)
    $alerts = @($Raw.alerts)
    $alertsAvailable = $null -ne $Raw.alerts -and -not (@($Raw.errors) | Where-Object { $_.section -eq 'alerts' })

    # ---------- policies and rules ----------
    $ri = 0
    $policies = @(foreach ($p in @($Raw.policies)) {
            $mode = Get-PhcStr $p 'Mode'
            $enforced = $mode -eq 'Enable' -and (Test-PhcEnabled $p)
            $rules = @(foreach ($r in @($p.rules)) { $ri++; Get-PhcDlpRuleModel -Rule $r -Index $ri })
            $rules = @($rules | Sort-Object priority)
            [ordered]@{
                name = $p.name; mode = $mode; enforced = $enforced; enabled = Test-PhcEnabled $p
                priority = [int](Get-PhcSetting $p 'Priority'); distribution = Get-PhcStr $p 'DistributionStatus'
                createdUtc = $p.createdUtc; createdBy = $p.createdBy; modifiedUtc = $p.modifiedUtc; modifiedBy = $p.modifiedBy
                testDays = $(if ($mode -like 'Test*') { Get-PhcAgeDays $p.modifiedUtc $Now } else { $null })
                locations = Get-PhcDlpPolicyLocations $p
                rules = $rules
            }
        })

    # ---------- activity per rule ----------
    $key = { param($pol, $rule) "$pol|$rule".ToLower() }
    $display = @{}; foreach ($p in $policies) { foreach ($r in $p.rules) { $display[(& $key $p.name $r.name)] = @($p.name, $r.name) } }
    $byRule = @{}; $byPolicy = @{}
    foreach ($e in $events) {
        $k = & $key $e.policy $e.rule
        if (-not $byRule[$k]) { $byRule[$k] = [System.Collections.Generic.List[object]]::new() }; $byRule[$k].Add($e)
        $pk = "$($e.policy)".ToLower(); if (-not $byPolicy[$pk]) { $byPolicy[$pk] = 0 }; $byPolicy[$pk]++
    }
    # Items matched by more than one rule (duplicate matching).
    $itemRules = @{}
    foreach ($e in ($events | Where-Object { $_.kind -in 'match', 'enforce' -and $_.item })) {
        if (-not $itemRules[$e.item]) { $itemRules[$e.item] = [System.Collections.Generic.HashSet[string]]::new() }
        [void]$itemRules[$e.item].Add((& $key $e.policy $e.rule))
    }

    foreach ($p in $policies) {
        foreach ($r in $p.rules) {
            $ev = @($byRule[(& $key $p.name $r.name)])
            $m = @($ev | Where-Object { $_.kind -in 'match', 'enforce' })
            $matchItems = @($m | ForEach-Object { if ($_.item) { $_.item } else { [guid]::NewGuid() } } | Sort-Object -Unique)
            $ovr = @($ev | Where-Object kind -eq 'override'); $fp = @($ev | Where-Object kind -eq 'falsePositive')
            $matches = [Math]::Max($matchItems.Count, @($m | Where-Object kind -eq 'match').Count)
            $dups = @{}
            foreach ($it in ($m | ForEach-Object item | Where-Object { $_ } | Sort-Object -Unique)) {
                foreach ($other in $itemRules[$it]) { if ($other -ne (& $key $p.name $r.name)) { $dups[$other] = 1 + [int]$dups[$other] } }
            }
            $r.activity = [ordered]@{
                matches = $matches; enforcements = @($ev | Where-Object kind -eq 'enforce').Count; overrides = $ovr.Count; falsePositives = $fp.Count
                overrideRate = $(if ($matches) { [Math]::Round($ovr.Count / $matches, 2) } else { 0 })
                falsePositiveRate = $(if ($matches) { [Math]::Round($fp.Count / $matches, 2) } else { 0 })
                byWorkload = [ordered]@{}; topUsers = @(); justifications = @()
                alsoMatchedBy = @($dups.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 3 | ForEach-Object { $n = $display[$_.Key]; if (-not $n) { $n = $_.Key -split '\|' }; [ordered]@{ rule = $n[1]; policy = $n[0]; items = $_.Value } })
            }
            foreach ($g in ($m | Group-Object workload)) { $r.activity.byWorkload[$(if ($g.Name) { $g.Name } else { 'Unknown' })] = $g.Count }
            $r.activity.topUsers = @($m | Where-Object user | Group-Object user | Sort-Object Count -Descending | Select-Object -First 5 | ForEach-Object { [ordered]@{ user = $_.Name; count = $_.Count } })
            $r.activity.justifications = @($ovr | Where-Object { $_.justification.Trim() } | Select-Object -First 8 | ForEach-Object { [ordered]@{ user = $_.user; text = $_.justification.Trim(); time = $_.time } })

            # Alerts linked to this rule (by rule name in the title) or, failing that, to its policy.
            $ra = @($alerts | Where-Object { $_.title -and ($_.title -match [regex]::Escape($r.name)) })
            if (-not $ra.Count -and $p.rules.Count -eq 1) { $ra = @($alerts | Where-Object { ("$($_.title) $($_.policyName)") -match [regex]::Escape($p.name) }) }
            $r.alerts = [ordered]@{
                available = $alertsAvailable; total = $ra.Count
                open = @($ra | Where-Object { $_.status -in 'new', 'inProgress' }).Count
                stale = @($ra | Where-Object { $_.status -eq 'new' -and (Get-PhcAgeDays $_.createdUtc $Now) -gt [int]$noiseCfg.staleAlertDays }).Count
                unassigned = @($ra | Where-Object { -not $_.assignedTo }).Count
                truePositive = @($ra | Where-Object classification -eq 'truePositive').Count
                falsePositive = @($ra | Where-Object classification -eq 'falsePositive').Count
                benign = @($ra | Where-Object classification -eq 'informationalExpectedActivity').Count
                unclassified = @($ra | Where-Object { $_.status -eq 'resolved' -and (-not $_.classification -or $_.classification -eq 'unknown') }).Count
            }
        }
    }

    # ---------- shadowed rules and noise ----------
    foreach ($p in $policies) {
        for ($i = 0; $i -lt $p.rules.Count; $i++) {
            $r = $p.rules[$i]; $r.shadowedBy = $null
            for ($j = 0; $j -lt $p.rules.Count; $j++) {
                if ($i -eq $j) { continue }
                $a = $p.rules[$j]
                if (-not $a.disabled -and (Test-PhcRuleCovers $a $r) -and $a.strength -ge $r.strength -and ($a.strength -gt $r.strength -or $j -lt $i)) { $r.shadowedBy = $a.name; break }
            }
        }
    }
    foreach ($p in $policies) {
        for ($i = 0; $i -lt $p.rules.Count; $i++) {
            $r = $p.rules[$i]
            $flags = [System.Collections.Generic.List[object]]::new()
            $act = $r.activity
            if ($act.matches -ge [int]$noiseCfg.minMatches -and $act.overrideRate -ge [double]$noiseCfg.overrideRate) {
                $flags.Add([ordered]@{ flag = "Most matches overridden ($([int]($act.overrideRate * 100))%)"; fix = 'Raise the instance count or confidence, or add trusted partner domains as an exception.' }) }
            if ($act.matches -ge [int]$noiseCfg.minMatches -and $act.falsePositiveRate -ge [double]$noiseCfg.falsePositiveRate) {
                $flags.Add([ordered]@{ flag = "Users report false positives ($([int]($act.falsePositiveRate * 100))%)"; fix = 'Review the reported items and require higher confidence, or use a sensitivity label as the condition.' }) }
            if ($r.actions.alert.on -and -not $r.actions.alert.aggregated -and $act.matches -ge [int]$noiseCfg.singleAlertMinMatches) {
                $flags.Add([ordered]@{ flag = "One alert per match ($($act.matches) matches)"; fix = 'Aggregate the alert, for example 10 matches within 60 minutes per user.' }) }
            $classified = $r.alerts.truePositive + $r.alerts.falsePositive + $r.alerts.benign
            if ($classified -ge 5 -and (($r.alerts.falsePositive + $r.alerts.benign) / $classified) -ge [double]$noiseCfg.benignAlertShare) {
                $flags.Add([ordered]@{ flag = 'Most alerts closed as benign or false positive'; fix = 'Lower the alert severity or raise the alert threshold; keep the rule if it protects data.' }) }
            if ($r.alerts.stale -gt 0) { $flags.Add([ordered]@{ flag = "$($r.alerts.stale) alert(s) untriaged for more than $($noiseCfg.staleAlertDays) days"; fix = 'Assign DLP alerts to a named owner or queue.' }) }
            $low = @($r.conditions.sits | Where-Object { $_.minCount -le 1 -and $_.confidence -lt 3 -and $_.name -match $noiseCfg.commonTypesPattern })
            if ($low.Count -and $r.strength -le 1) { $flags.Add([ordered]@{ flag = "Low threshold on common data: $(($low | ForEach-Object name) -join ', ')"; fix = 'Require high confidence or several instances before acting.' }) }
            foreach ($d in $act.alsoMatchedBy) {
                # A redundant pair is reported once, as 'Redundant', on the weaker rule.
                if ($d.rule -eq $r.shadowedBy -or ($p.rules | Where-Object { $_.name -eq $d.rule -and $_.shadowedBy -eq $r.name })) { continue }
                if ($d.items -ge 10) { $flags.Add([ordered]@{ flag = "$($d.items) items also matched by '$($d.rule)'"; fix = 'Merge the overlapping rules or exclude one from the other.' }) } }
            if ($r.shadowedBy) { $flags.Add([ordered]@{ flag = "Redundant: '$($r.shadowedBy)' catches the same content with an equal or stronger action"; fix = 'Remove this rule or merge it into the other.' }) }
            $r.noise = [ordered]@{ flags = @($flags); noisy = $flags.Count -gt 0 }
        }
    }

    # ---------- coverage grid ----------
    $allRules = @($policies | ForEach-Object { $p = $_; $p.rules | ForEach-Object { [ordered]@{ policy = $p; rule = $_ } } })
    $cells = [ordered]@{}
    foreach ($dt in $baseline.dataTypes) {
        $def = $Baselines.dataTypes[$dt]
        foreach ($loc in $baseline.locations) {
            $state = 'Missing'; $pols = @(); $partial = $false
            foreach ($pr in $allRules) {
                $p = $pr.policy; $r = $pr.rule
                if ($r.disabled -or -not $p.enabled -or -not $p.locations[$loc].covered) { continue }
                if (-not ($r.conditions.sits | Where-Object { $_.name -match $def.match })) { continue }
                $s = if ($p.enforced -and $r.strength -ge 3) { 'Enforced' } else { 'AuditOnly' }
                if ($s -eq 'Enforced' -or $state -eq 'Missing') { $state = $s }
                $pols += $p.name
                if ($p.locations[$loc].excluded.Count) { $partial = $true }
            }
            $lic = $script:PhcLocationLicense[$loc]
            if ($state -eq 'Missing' -and $lic -and -not $features[$lic]) { $state = 'NotLicensed' }
            $cells["$dt|$loc"] = [ordered]@{ state = $state; policies = @($pols | Sort-Object -Unique); partial = $partial }
        }
    }
    $scored = @($cells.Values | Where-Object state -ne 'NotLicensed')
    $coveragePct = if ($scored.Count) { [int][Math]::Round(100 * @($scored | Where-Object state -eq 'Enforced').Count / $scored.Count) } else { 0 }

    # ---------- chain of custody ----------
    $live = @($allRules | Where-Object { -not $_.rule.disabled -and $_.policy.enabled })
    $link = { param($name, $status, $detail, $items) [ordered]@{ link = $name; status = $status; detail = $detail; items = @($items) } }
    $silent = @($live | Where-Object { -not $_.rule.actions.alert.on -and -not $_.rule.actions.incidentReport.on } | ForEach-Object { "$($_.policy.name) / $($_.rule.name)" })
    $noJust = @($live | Where-Object { $_.rule.actions.override.withoutJustification } | ForEach-Object { "$($_.policy.name) / $($_.rule.name)" })
    $approvalRules = @($live | Where-Object { $_.rule.actions.approval })
    $noMgr = if ($Raw.users) { [int]$Raw.users.withoutManager } else { 0 }
    $decisionItems = @($noJust | ForEach-Object { "${_}: override without justification" })
    if ($approvalRules.Count -and $noMgr) { $decisionItems += "$noMgr licensed user(s) have no manager in Entra, so approval rules cannot route their messages" }
    $allAlerts = $alerts
    $unassigned = @($allAlerts | Where-Object { -not $_.assignedTo }).Count
    $staleAll = @($allAlerts | Where-Object { $_.status -eq 'new' -and (Get-PhcAgeDays $_.createdUtc $Now) -gt [int]$noiseCfg.staleAlertDays }).Count
    $unclassified = @($allAlerts | Where-Object { $_.status -eq 'resolved' -and (-not $_.classification -or $_.classification -eq 'unknown') }).Count
    $deviceRules = @($live | Where-Object { $_.policy.locations.Devices.covered })
    $incNoContent = @($live | Where-Object { $_.rule.actions.incidentReport.on -and -not $_.rule.actions.incidentReport.includesContent } | ForEach-Object { "$($_.policy.name) / $($_.rule.name): incident report without the matched content" })
    $evidenceItems = @($incNoContent)
    $ev = "$($Raw.custody.evidenceStorage)"
    if ($deviceRules.Count -and $ev -ne 'Configured') { $evidenceItems = @("Device evidence storage: $(if ($ev) { $ev } else { 'Unknown' })") + $evidenceItems }
    $window = [int]$DlpConfig.custody.investigationWindowDays
    $retDays = 180
    if ($features['AuditPremium']) { $retDays = 365 }
    foreach ($rp in @($Raw.custody.auditRetentionPolicies)) { if ($rp.duration -match '(?i)TenYears') { $retDays = [Math]::Max($retDays, 3650) } elseif ($rp.duration -match '(?i)SevenYears') { $retDays = [Math]::Max($retDays, 2555) } elseif ($rp.duration -match '(?i)FiveYears') { $retDays = [Math]::Max($retDays, 1825) } elseif ($rp.duration -match '(?i)ThreeYears') { $retDays = [Math]::Max($retDays, 1095) } elseif ($rp.duration -match '(?i)OneYear|TwelveMonths') { $retDays = [Math]::Max($retDays, 365) } }
    $ual = $Raw.custody.ualEnabled
    $mgrs = @($Raw.custody.ediscoveryManagers)

    $custody = @(
        (& $link 'Detection' $(if ($silent.Count) { 'Gap' } else { 'Complete' }) $(if ($silent.Count) { "$($silent.Count) active rule(s) raise no alert and no incident report, so no one is told when they match." } else { 'Every active rule alerts or sends an incident report.' }) $silent)
        (& $link 'User decision' $(if ($decisionItems.Count) { 'Gap' } else { 'Complete' }) $(if ($decisionItems.Count) { 'Some overrides or approvals leave no reason or approver on record.' } else { 'Overrides require a justification; approvals can be routed.' }) $decisionItems)
        (& $link 'Triage' $(if (-not $alertsAvailable) { 'Unknown' } elseif ($unassigned -or $staleAll -or $unclassified) { 'Gap' } else { 'Complete' }) $(if (-not $alertsAvailable) { 'Defender alerts could not be read.' } else { "$($allAlerts.Count) DLP alert(s) in the period: $unassigned unassigned, $staleAll untouched for more than $($noiseCfg.staleAlertDays) days, $unclassified closed without a classification." }) @())
        (& $link 'Evidence' $(if ($evidenceItems.Count -and ($deviceRules.Count -and $ev -eq 'Unknown') -and -not $incNoContent.Count) { 'Unknown' } elseif ($evidenceItems.Count) { 'Gap' } else { 'Complete' }) $(if ($evidenceItems.Count) { 'Copies of matched items are not kept for every rule.' } else { 'Matched items are kept for review.' }) $evidenceItems)
        (& $link 'Retention' $(if ($ual -eq $false) { 'Gap' } elseif ($retDays -lt $window) { 'Gap' } else { 'Complete' }) $(if ($ual -eq $false) { 'The unified audit log is off, so DLP activity is not recorded.' } else { "DLP records are kept about $retDays days; the investigation window is $window days." }) @())
        (& $link 'Escalation' $(if ($mgrs.Count) { 'Complete' } else { 'Gap' }) $(if ($mgrs.Count) { "eDiscovery managers: $($mgrs -join ', ')." } else { 'No eDiscovery manager is assigned, so incidents have no path to a legal hold.' }) $mgrs)
    )

    # ---------- recommendations ----------
    $recs = [System.Collections.Generic.List[object]]::new()
    $add = { param($sev, $area, $title, $detail, $pol, $rule) $recs.Add([ordered]@{ severity = $sev; area = $area; title = $title; detail = $detail; policy = $pol; rule = $rule }) }
    foreach ($dt in $baseline.dataTypes) {
        $label = $Baselines.dataTypes[$dt].label
        $miss = @($baseline.locations | Where-Object { $cells["$dt|$_"].state -eq 'Missing' })
        $aud = @($baseline.locations | Where-Object { $cells["$dt|$_"].state -eq 'AuditOnly' })
        if ($miss.Count) { & $add 'High' 'Coverage' "$label not protected in $($miss -join ', ')" "No active rule looks for $($label.ToLower()) in these locations." $null $null }
        if ($aud.Count) { & $add 'Medium' 'Coverage' "$label only audited in $($aud -join ', ')" 'Rules match but do not block, encrypt or hold the content, or the policy is in test mode.' $null $null }
    }
    foreach ($p in $policies) {
        if ($p.testDays -gt 30) { & $add 'High' 'Configuration' "Policy '$($p.name)' in test mode for $($p.testDays) days" 'Review its matches and turn it on.' $p.name $null }
        if ($p.distribution -match '(?i)error|fail') { & $add 'High' 'Configuration' "Policy '$($p.name)' failed to deploy" "Distribution status: $($p.distribution)." $p.name $null }
        foreach ($loc in $p.locations.Keys) { if ($p.locations[$loc].excluded.Count) { & $add 'Low' 'Coverage' "Policy '$($p.name)' excludes some of $loc" "Excluded: $(($p.locations[$loc].excluded | Select-Object -First 5) -join ', ')$(if ($p.locations[$loc].excluded.Count -gt 5) { ' and more' })." $p.name $null } }
        foreach ($r in $p.rules) {
            foreach ($f in $r.noise.flags) { & $add 'Medium' 'Noise' "$($p.name) / $($r.name): $($f.flag)" $f.fix $p.name $r.name }
            if ($r.disabled) { & $add 'Low' 'Configuration' "Rule '$($r.name)' is disabled" 'Remove it or turn it back on, so the policy reads as it behaves.' $p.name $r.name }
        }
    }
    foreach ($c in $custody) { if ($c.status -eq 'Gap') { & $add $(if ($c.link -in 'Detection', 'Retention', 'Escalation') { 'High' } else { 'Medium' }) 'Chain of custody' "$($c.link): $($c.detail)" (($c.items | Select-Object -First 5) -join '; ') $null $null } }
    $sevRank = @{ High = 0; Medium = 1; Low = 2 }
    $recsSorted = @($recs | Sort-Object { $sevRank[$_.severity] }, area, title)

    # ---------- summary and score ----------
    $rulesAll = @($policies | ForEach-Object { $_.rules })
    $noisy = @($rulesAll | Where-Object { $_.noise.noisy }).Count
    $custodyOk = @($custody | Where-Object status -eq 'Complete').Count
    $noiseScore = if ($rulesAll.Count) { 1 - ($noisy / $rulesAll.Count) } else { 1 }
    $score = [int][Math]::Round(100 * (0.5 * ($coveragePct / 100) + 0.3 * ($custodyOk / 6) + 0.2 * $noiseScore))
    [ordered]@{
        kind = 'dlp-model'; scanId = $Raw.scanId; scannedAt = $Raw.scannedAt; tenant = $Raw.tenant
        baseline = [ordered]@{ key = $BaselineKey; name = $baseline.name; description = $baseline.description
            dataTypes = @($baseline.dataTypes | ForEach-Object { [ordered]@{ key = $_; label = $Baselines.dataTypes[$_].label } }); locations = @($baseline.locations) }
        activity = [ordered]@{ source = $Raw.activity.source; from = $Raw.activity.from; to = $Raw.activity.to; truncated = $Raw.activity.truncated; events = $events.Count }
        summary = [ordered]@{
            score = $score; policies = $policies.Count; enforcedPolicies = @($policies | Where-Object enforced).Count; rules = $rulesAll.Count
            matches = [int]($rulesAll | ForEach-Object { $_.activity.matches } | Measure-Object -Sum).Sum
            overrides = [int]($rulesAll | ForEach-Object { $_.activity.overrides } | Measure-Object -Sum).Sum
            falsePositives = [int]($rulesAll | ForEach-Object { $_.activity.falsePositives } | Measure-Object -Sum).Sum
            alerts = $alerts.Count; coveragePct = $coveragePct; gaps = @($cells.Values | Where-Object state -eq 'Missing').Count
            noisyRules = $noisy; custodyComplete = $custodyOk; recommendations = $recsSorted.Count; high = @($recsSorted | Where-Object severity -eq 'High').Count
        }
        policies = $policies; coverage = $cells; custody = $custody; recommendations = $recsSorted; errors = @($Raw.errors)
    }
}
