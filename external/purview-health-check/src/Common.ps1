# Common helpers: item normalization, section error capture, logging.

$script:PhcNoiseProperties = @(
    'RunspaceId', 'PSComputerName', 'PSShowComputerName', 'PSSourceJobInstanceId',
    'ObjectState', 'IsValid', 'ExchangeVersion', 'OrganizationId', 'OriginatingServer',
    'ObjectCategory', 'ObjectClass', 'DistinguishedName', 'OrganizationalUnitRoot'
)
$script:PhcIdProps       = @('ImmutableId', 'Guid', 'ExchangeObjectId', 'Id', 'Identity', 'Url', 'Name')
$script:PhcNameProps     = @('DisplayName', 'Name', 'Title', 'Url', 'UserPrincipalName')
$script:PhcCreatedProps  = @('WhenCreatedUTC', 'WhenCreated', 'CreationTimeUtc', 'CreatedDateTime', 'createdDateTime')
$script:PhcModifiedProps = @('WhenChangedUTC', 'WhenChanged', 'LastModifiedTime', 'LastModifiedDateTime', 'lastModifiedDateTime', 'LastContentModifiedDate')
$script:PhcCreatedByProps  = @('CreatedBy', 'createdBy')
$script:PhcModifiedByProps = @('LastModifiedBy', 'ModifiedBy', 'lastModifiedBy')

function Write-PhcLog {
    param([string]$Message, [ValidateSet('INFO', 'WARN', 'ERROR')][string]$Level = 'INFO')
    $line = '{0:u} [{1}] {2}' -f (Get-Date).ToUniversalTime(), $Level, $Message
    Write-Host $line
    if ($script:PhcLogFile) { Add-Content -Path $script:PhcLogFile -Value $line }
}

function ConvertTo-PhcValue {
    # Turns any cmdlet or API value into something JSON-stable and comparable between scans.
    param($Value)
    if ($null -eq $Value) { return $null }
    if ($Value -is [datetime]) { return $Value.ToUniversalTime().ToString('o') }
    if ($Value -is [datetimeoffset]) { return $Value.UtcDateTime.ToString('o') }
    if ($Value -is [string] -or $Value -is [bool] -or $Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) { return $Value }
    if ($Value -is [enum] -or $Value -is [guid] -or $Value -is [timespan]) { return $Value.ToString() }
    if ($Value -is [System.Collections.IDictionary]) {
        $parts = foreach ($k in ($Value.Keys | Sort-Object)) { '{0}={1}' -f $k, (ConvertTo-PhcValue $Value[$k]) }
        return ($parts -join '; ')
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $items = @(foreach ($v in $Value) { ConvertTo-PhcValue $v }) | Where-Object { $null -ne $_ -and "$_" -ne '' }
        return @($items | Sort-Object { "$_" })
    }
    # Nested objects: Exchange/S&C often return rich types; their string form is what admins see.
    $s = "$Value"
    if ($s -match '^System\.|^Microsoft\.' -and $Value.PSObject.Properties.Count -gt 0) {
        $parts = foreach ($p in $Value.PSObject.Properties) { if ($p.MemberType -match 'Property') { '{0}={1}' -f $p.Name, "$($p.Value)" } }
        return ($parts -join '; ')
    }
    return $s
}

function Get-PhcFirstProp {
    param($Object, [string[]]$Names)
    foreach ($n in $Names) {
        $p = $Object.PSObject.Properties[$n]
        if ($p -and $null -ne $p.Value -and "$($p.Value)" -ne '') { return $p.Value }
    }
    return $null
}

function ConvertTo-PhcItem {
    <#
      Normalizes one policy, label, rule, assignment or site into the inventory shape:
      type, id, name, created/modified stamps, and every other property as 'settings'.
      Keeping every property is what makes the inventory complete and the scan-to-scan diff field-level.
    #>
    param(
        [Parameter(Mandatory, ValueFromPipeline)]$InputObject,
        [Parameter(Mandatory)][string]$Type,
        [hashtable]$Extra
    )
    process {
        $o = $InputObject
        $settings = [ordered]@{}
        foreach ($p in ($o.PSObject.Properties | Sort-Object Name)) {
            if ($p.MemberType -notmatch 'Property') { continue }
            if ($script:PhcNoiseProperties -contains $p.Name) { continue }
            $settings[$p.Name] = ConvertTo-PhcValue $p.Value
        }
        if ($Extra) { foreach ($k in $Extra.Keys) { $settings[$k] = ConvertTo-PhcValue $Extra[$k] } }

        $id = Get-PhcFirstProp $o $script:PhcIdProps
        [ordered]@{
            type        = $Type
            # Singletons (tenant settings) have no id; fall back to name, then type, so scans compare cleanly.
            id          = if ($id) { "$id" } elseif (Get-PhcFirstProp $o $script:PhcNameProps) { "$(Get-PhcFirstProp $o $script:PhcNameProps)" } else { $Type }
            name        = $(if (Get-PhcFirstProp $o $script:PhcNameProps) { "$(Get-PhcFirstProp $o $script:PhcNameProps)" } else { $Type })
            createdUtc  = ConvertTo-PhcValue (Get-PhcFirstProp $o $script:PhcCreatedProps)
            createdBy   = "$(Get-PhcFirstProp $o $script:PhcCreatedByProps)"
            modifiedUtc = ConvertTo-PhcValue (Get-PhcFirstProp $o $script:PhcModifiedProps)
            modifiedBy  = "$(Get-PhcFirstProp $o $script:PhcModifiedByProps)"
            settings    = $settings
        }
    }
}

function Invoke-PhcSection {
    <#
      Runs one collection step. On failure the section is stored as $null and the error recorded,
      so the evaluator marks dependent findings as Error (data gap) instead of Fail.
    #>
    param(
        [Parameter(Mandatory)][System.Collections.IDictionary]$Scan,
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][scriptblock]$Script
    )
    try {
        $value = & $Script
        Set-PhcPath -Root $Scan -Path $Path -Value $value
        $count = if ($value -is [System.Collections.IEnumerable] -and $value -isnot [string] -and $value -isnot [System.Collections.IDictionary]) { @($value).Count } else { 1 }
        Write-PhcLog "  $Path : $count"
    }
    catch {
        Set-PhcPath -Root $Scan -Path $Path -Value $null
        $Scan.errors += [ordered]@{ section = $Path; message = $_.Exception.Message }
        Write-PhcLog "  $Path : ERROR $($_.Exception.Message)" 'WARN'
    }
}

function Set-PhcPath {
    param([System.Collections.IDictionary]$Root, [string]$Path, $Value)
    $parts = $Path.Split('.')
    $node = $Root
    for ($i = 0; $i -lt $parts.Count - 1; $i++) {
        if (-not $node.Contains($parts[$i]) -or $null -eq $node[$parts[$i]]) { $node[$parts[$i]] = [ordered]@{} }
        $node = $node[$parts[$i]]
    }
    # Keep arrays as arrays even with one element so the JSON shape is stable.
    if ($Value -is [System.Collections.IEnumerable] -and $Value -isnot [string] -and $Value -isnot [System.Collections.IDictionary]) {
        $node[$parts[-1]] = @($Value)
    }
    else { $node[$parts[-1]] = $Value }
}

function Get-PhcPath {
    param($Root, [string]$Path)
    $node = $Root
    foreach ($part in $Path.Split('.')) {
        if ($null -eq $node) { return $null }
        if ($node -is [System.Collections.IDictionary]) { $node = $node[$part] }
        else { $node = $node.$part }
    }
    return $node
}

function Test-PhcPathPresent {
    # True when the section was collected (even if empty). False when it errored or was never collected.
    param($Root, [string]$Path)
    $parts = $Path.Split('.')
    $node = $Root
    foreach ($part in $parts) {
        if ($null -eq $node) { return $false }
        if ($node -is [System.Collections.IDictionary]) {
            if (-not $node.Contains($part)) { return $false }
            $node = $node[$part]
        }
        else {
            if (-not $node.PSObject.Properties[$part]) { return $false }
            $node = $node.$part
        }
    }
    return ($null -ne $node)
}

function ConvertFrom-PhcJsonFile {
    param([string]$Path)
    Get-Content -Raw -Path $Path | ConvertFrom-Json -AsHashtable -Depth 64
}

function Save-PhcJson {
    param($Object, [string]$Path)
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $Object | ConvertTo-Json -Depth 64 | Set-Content -Path $Path -Encoding utf8
}

function Get-PhcSetting {
    # Reads a setting from an item's settings bag, case-insensitively.
    param($Item, [string]$Name)
    if ($null -eq $Item) { return $null }
    $bag = $Item.settings
    if ($null -eq $bag) { return $null }
    foreach ($k in $bag.Keys) { if ($k -ieq $Name) { return $bag[$k] } }
    return $null
}

function Test-PhcHasValue {
    param($Value)
    if ($null -eq $Value) { return $false }
    if ($Value -is [string]) { return ($Value.Trim() -ne '' -and $Value -ne 'None') }
    if ($Value -is [System.Collections.IEnumerable]) { return (@($Value | Where-Object { "$_".Trim() -ne '' -and "$_" -ne 'None' }).Count -gt 0) }
    return $true
}

function Get-PhcAgeDays {
    param($IsoDate, [datetime]$Now = (Get-Date).ToUniversalTime())
    if (-not $IsoDate) { return $null }
    try { return [int]($Now - ([datetime]::Parse("$IsoDate", $null, 'RoundtripKind')).ToUniversalTime()).TotalDays }
    catch { return $null }
}
