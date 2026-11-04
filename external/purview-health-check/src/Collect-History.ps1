# Change history from the unified audit log, via the Microsoft Graph audit log query API.
# Queries run asynchronously inside Microsoft and tenants have daily query limits, so one combined query
# is submitted per scan. If it is not finished within the wait window it is collected on the next scan.

function Invoke-PhcCollectHistory {
    param(
        [Parameter(Mandatory)]$Settings,
        [Parameter(Mandatory)][System.Collections.IDictionary]$Scan,
        [Parameter(Mandatory)][System.Collections.IDictionary]$State
    )
    $token = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope 'https://graph.microsoft.com/.default'
    $events = [System.Collections.Generic.List[object]]::new()
    $Scan.history = [ordered]@{ queries = @(); events = @() }

    # 1. Pick up a query left running by the previous scan.
    if ($State.pendingAuditQuery) {
        $q = $State.pendingAuditQuery
        $got = Receive-PhcAuditQuery -Settings $Settings -Token $token -QueryId $q.id -WaitMinutes 0
        if ($got.done) {
            $got.records | ForEach-Object { $events.Add((ConvertTo-PhcHistoryEvent -Record $_ -Settings $Settings)) }
            $State.lastHistoryEndUtc = $q.endUtc
            $State.pendingAuditQuery = $null
        }
        $Scan.history.queries += [ordered]@{ id = $q.id; status = $got.status; from = $q.startUtc; to = $q.endUtc }
    }

    # 2. Submit a query for everything since the last covered point (first scan: the full audit window).
    if (-not $State.pendingAuditQuery) {
        $end = (Get-Date).ToUniversalTime()
        $start = if ($State.lastHistoryEndUtc) { [datetime]::Parse($State.lastHistoryEndUtc, $null, 'RoundtripKind').ToUniversalTime() } else { $end.AddDays(-[int]$Settings.history.firstScanLookbackDays) }
        $ops = @($Settings.history.operations.Values | ForEach-Object { $_ }) | Sort-Object -Unique
        $body = @{
            '@odata.type'        = '#microsoft.graph.security.auditLogQuery'
            displayName          = "PHC $($Scan.scanId)"
            filterStartDateTime  = $start.ToString('o')
            filterEndDateTime    = $end.ToString('o')
            operationFilters     = $ops
        }
        $created = Invoke-PhcGraph -Token $token -Method POST -Uri '/security/auditLog/queries' -Body $body
        $State.pendingAuditQuery = [ordered]@{ id = $created.id; startUtc = $start.ToString('o'); endUtc = $end.ToString('o') }

        $got = Receive-PhcAuditQuery -Settings $Settings -Token $token -QueryId $created.id -WaitMinutes ([int]$Settings.history.waitMinutes)
        if ($got.done) {
            $got.records | ForEach-Object { $events.Add((ConvertTo-PhcHistoryEvent -Record $_ -Settings $Settings)) }
            $State.lastHistoryEndUtc = $end.ToString('o')
            $State.pendingAuditQuery = $null
        }
        $Scan.history.queries += [ordered]@{ id = $created.id; status = $got.status; from = $start.ToString('o'); to = $end.ToString('o') }
    }
    $Scan.history.events = $events.ToArray()
    Write-PhcLog "  history.events : $($events.Count)"
}

function Receive-PhcAuditQuery {
    param($Settings, [string]$Token, [string]$QueryId, [int]$WaitMinutes)
    $deadline = (Get-Date).AddMinutes($WaitMinutes)
    do {
        $q = Invoke-PhcGraph -Token $Token -Uri "/security/auditLog/queries/$QueryId"
        if ($q.status -eq 'succeeded') {
            $records = Invoke-PhcGraph -Token $Token -Uri "/security/auditLog/queries/$QueryId/records" -All
            return @{ done = $true; status = 'succeeded'; records = @($records) }
        }
        if ($q.status -in 'failed', 'cancelled') { return @{ done = $true; status = $q.status; records = @() } }
        if ((Get-Date) -lt $deadline) { Start-Sleep -Seconds 30 }
    } while ((Get-Date) -lt $deadline)
    return @{ done = $false; status = $q.status; records = @() }
}

function ConvertTo-PhcHistoryEvent {
    <# One audit record -> one timeline row: when, who, what, which item, and whether the MSP did it. #>
    param($Record, $Settings)
    $data = $Record.auditData
    $op = "$($Record.operation)"
    $category = 'Other'
    foreach ($c in $Settings.history.operations.Keys) { if (@($Settings.history.operations[$c]) -contains $op) { $category = $c } }

    # Best-effort object name: S&C cmdlets carry -Identity / -Name in Parameters; SharePoint carries ObjectId.
    $object = $null
    if ($data.Parameters) {
        $params = @($data.Parameters)
        $object = ($params | Where-Object { $_.Name -in 'Identity', 'Name', 'Policy' } | Select-Object -First 1).Value
    }
    if (-not $object -and $data.Target) { $object = (@($data.Target) | Where-Object { $_.Type -eq 1 -or $_.Type -eq 2 } | Select-Object -First 1).ID }
    if (-not $object) { $object = if ($data.ObjectId) { $data.ObjectId } else { $Record.objectId } }

    $actor = "$($Record.userPrincipalName)"
    $mspDomains = @($Settings.msp.technicianDomains)
    $mspAccounts = @($Settings.msp.technicianAccounts)
    $byMsp = ($mspAccounts -contains $actor) -or [bool]($mspDomains | Where-Object { $_ -and $actor -like "*@$_" })

    $detail = $null
    if ($data.Parameters) { $detail = (@($data.Parameters) | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; ' }
    elseif ($data.ModifiedProperties) { $detail = (@($data.ModifiedProperties) | ForEach-Object { "$($_.Name): $($_.OldValue) -> $($_.NewValue)" }) -join '; ' }
    elseif ($data.TargetUserOrGroupName) { $detail = "Target: $($data.TargetUserOrGroupName)" }
    if ($detail -and $detail.Length -gt 600) { $detail = $detail.Substring(0, 600) + '...' }

    [ordered]@{
        id         = $Record.id
        timeUtc    = ConvertTo-PhcValue $Record.createdDateTime
        actor      = $actor
        byMsp      = $byMsp
        operation  = $op
        category   = $category
        recordType = "$($Record.auditLogRecordType)"
        object     = "$object"
        detail     = $detail
        source     = 'AuditLog'
    }
}
