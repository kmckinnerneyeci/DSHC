# Scan-to-scan comparison: field-level before/after for every inventory item, including added and removed items.
# This is the history layer that never ages out (the audit log stops at 180 days on Audit Standard).

function Get-PhcInventoryIndex {
    <# Flattens the inventory into key -> @{ path; item } so two scans can be compared item by item. #>
    param($Inventory)
    $index = [ordered]@{}
    $walk = {
        param($node, [string]$path)
        if ($null -eq $node) { return }
        if ($node -is [System.Collections.IDictionary]) {
            if ($node.Contains('type') -and $node.Contains('settings')) {
                $key = "$path|$($node.type)|$($node.id)"
                $index[$key] = @{ path = $path; item = $node }
                foreach ($child in 'rules', 'holds') {
                    if ($node.Contains($child)) { foreach ($c in @($node[$child])) { & $walk $c "$path/$($node.name)/$child" } }
                }
                return
            }
            $allScalar = $true
            foreach ($k in $node.Keys) { $v = $node[$k]; if ($v -is [System.Collections.IDictionary] -or ($v -is [System.Collections.IEnumerable] -and $v -isnot [string] -and @($v | Where-Object { $_ -is [System.Collections.IDictionary] }).Count -gt 0)) { $allScalar = $false } }
            if ($allScalar -and $node.Count -gt 0 -and $path) {
                # A plain settings object such as audit config, or a site -> owners map.
                $index["$path|Settings|$path"] = @{ path = $path; item = [ordered]@{ type = 'Settings'; id = $path; name = $path; settings = $node } }
                return
            }
            foreach ($k in $node.Keys) { & $walk $node[$k] $(if ($path) { "$path.$k" } else { $k }) }
            return
        }
        if ($node -is [System.Collections.IEnumerable] -and $node -isnot [string]) {
            foreach ($n in $node) { & $walk $n $path }
        }
    }
    & $walk $Inventory ''
    return $index
}

function Get-PhcCategoryForPath {
    param([string]$Path)
    switch -Regex ($Path) {
        '^access' { 'PrivilegedAccess'; break }
        '^sharing' { 'Sharing'; break }
        default { 'Purview' }
    }
}

function Compare-PhcScan {
    param([Parameter(Mandatory)]$Previous, [Parameter(Mandatory)]$Current, $Settings)
    $ignore = @($Settings.diff.ignoreFields)
    $prevIdx = Get-PhcInventoryIndex $Previous.inventory
    $currIdx = Get-PhcInventoryIndex $Current.inventory
    $when = $Current.scannedAt
    $changes = [System.Collections.Generic.List[object]]::new()

    # A section that errored in either scan is not compared (absent data is not a deletion).
    $skipPaths = @(@($Previous.errors) + @($Current.errors) | ForEach-Object { $_.section -replace '^inventory\.', '' })

    foreach ($key in $currIdx.Keys) {
        $c = $currIdx[$key]
        if ($skipPaths | Where-Object { $c.path -like "$_*" }) { continue }
        if (-not $prevIdx.Contains($key)) {
            $changes.Add((New-PhcChange -When $when -Kind 'Added' -Entry $c -Fields @())); continue
        }
        $p = $prevIdx[$key]
        $fields = Compare-PhcSettings -Before $p.item.settings -After $c.item.settings -Ignore $ignore
        if ($p.item.name -ne $c.item.name) { $fields = @([ordered]@{ field = 'name'; before = $p.item.name; after = $c.item.name }) + $fields }
        if ($fields.Count -gt 0) { $changes.Add((New-PhcChange -When $when -Kind 'Changed' -Entry $c -Fields $fields)) }
    }
    foreach ($key in $prevIdx.Keys) {
        if ($currIdx.Contains($key)) { continue }
        $p = $prevIdx[$key]
        if ($skipPaths | Where-Object { $p.path -like "$_*" }) { continue }
        $changes.Add((New-PhcChange -When $when -Kind 'Removed' -Entry $p -Fields @()))
    }
    return $changes.ToArray()
}

function Compare-PhcSettings {
    param($Before, $After, [string[]]$Ignore)
    $out = @()
    $keys = @(@($Before.Keys) + @($After.Keys)) | Sort-Object -Unique
    foreach ($k in $keys) {
        if ($Ignore -contains $k) { continue }
        $b = if ($Before.Contains($k)) { $Before[$k] } else { $null }
        $a = if ($After.Contains($k)) { $After[$k] } else { $null }
        $bj = ConvertTo-Json -InputObject $b -Compress -Depth 10
        $aj = ConvertTo-Json -InputObject $a -Compress -Depth 10
        if ($bj -ne $aj) {
            $out += [ordered]@{ field = $k; before = (Format-PhcDiffValue $b); after = (Format-PhcDiffValue $a) }
        }
    }
    return $out
}

function Format-PhcDiffValue {
    param($Value)
    if ($null -eq $Value) { return '(none)' }
    if ($Value -is [System.Collections.IEnumerable] -and $Value -isnot [string]) {
        $s = (@($Value) -join ', ')
    } else { $s = "$Value" }
    if ($s -eq '') { return '(empty)' }
    if ($s.Length -gt 300) { return $s.Substring(0, 300) + '...' }
    return $s
}

function New-PhcChange {
    param($When, [string]$Kind, $Entry, $Fields)
    $item = $Entry.item
    $summary = switch ($Kind) {
        'Added'   { "Added $($item.type) '$($item.name)'" }
        'Removed' { "Removed $($item.type) '$($item.name)'" }
        default   { "Changed $($item.type) '$($item.name)': " + (($Fields | ForEach-Object { "$($_.field) $($_.before) -> $($_.after)" }) -join '; ') }
    }
    if ($summary.Length -gt 600) { $summary = $summary.Substring(0, 600) + '...' }
    [ordered]@{
        id        = "diff|$When|$($item.type)|$($item.id)"
        timeUtc   = $When
        actor     = $(if ($Kind -ne 'Removed' -and $item.modifiedBy) { $item.modifiedBy } else { '' })
        byMsp     = $false
        operation = "Scan comparison: $Kind"
        category  = Get-PhcCategoryForPath $Entry.path
        recordType = $item.type
        object    = $item.name
        detail    = $summary
        fields    = @($Fields)
        source    = 'ScanDiff'
    }
}

function Update-PhcHistoryStore {
    <# Merges audit events and scan-diff changes into the tenant's cumulative history (dedup by id). #>
    param([string]$Path, [object[]]$NewEvents, $Settings)
    $existing = @()
    if (Test-Path $Path) { $existing = @(ConvertFrom-PhcJsonFile $Path) }
    $byId = [ordered]@{}
    foreach ($e in $existing) { $byId[$e.id] = $e }
    foreach ($e in $NewEvents) { if ($e) { $byId[$e.id] = $e } }
    $keepDays = [int]$Settings.history.keepDays
    $cut = (Get-Date).ToUniversalTime().AddDays(-$keepDays)
    $all = @($byId.Values | Where-Object { -not $_.timeUtc -or ([datetime]::Parse("$($_.timeUtc)", $null, 'RoundtripKind').ToUniversalTime() -ge $cut) } |
        Sort-Object { [datetime]::Parse("$($_.timeUtc)", $null, 'RoundtripKind') } -Descending)
    Save-PhcJson -Object $all -Path $Path
    return $all
}
