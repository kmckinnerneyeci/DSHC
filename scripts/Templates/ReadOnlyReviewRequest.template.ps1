#Requires -Version 7.2
# ToolkitVersion: 2.16
<#
.SYNOPSIS
    Read-only Microsoft 365 configuration review request: __BUNDLE_TITLE__

.DESCRIPTION
    Request ID   : __REQUEST_ID__
    Requested by : __REQUESTED_BY__
    Generated    : __GENERATED_AT__

    This script READS configuration settings and returns them as JSON files in a zip you can inspect
    before sending. It cannot change anything:
      * every tenant command is checked against a read-only allow list (Get-* only, plus the read-only
        Export-ActivityExplorerData when Activity explorer checks are requested) before it runs;
      * Microsoft Graph calls are hard-coded to HTTP GET;
      * no email, files, chats or audit records are read; Activity explorer checks keep counts only.
    Email addresses, user names, eDiscovery case names and SharePoint site addresses are pseudonymised
    before they are written. The lookup table stays in a separate KEEP-LOCAL folder that is not
    included in the zip.

    Read README.md (supplied with this script) for the full list of commands and how to verify them.

.PARAMETER ListOnly
    Print every command this script would run, then stop. Does not sign in.

.EXAMPLE
    pwsh -File .\Invoke-ReadOnlyReviewRequest.ps1 -ListOnly
.EXAMPLE
    pwsh -File .\Invoke-ReadOnlyReviewRequest.ps1 -UserPrincipalName admin@contoso.com
#>
[CmdletBinding()]
param(
    [string]$OutputFolder = (Join-Path (Get-Location) 'ReadOnlyReviewRequest-Output'),
    [switch]$ListOnly,
    [string]$UserPrincipalName,
    # Only needed when the request includes SharePoint checks, e.g. https://contoso-admin.sharepoint.com
    [string]$SharePointAdminUrl,
    [switch]$UseDeviceCode,
    # Opt-outs (not recommended): keep real identities / site addresses in the output
    [switch]$KeepIdentities,
    [switch]$KeepSiteUrls,
    [switch]$NoZip
)

$ErrorActionPreference = 'Stop'
$RequestInfo = [ordered]@{
    RequestId   = '__REQUEST_ID__'
    Bundle      = '__BUNDLE_ID__'
    BundleTitle = '__BUNDLE_TITLE__'
    RequestedBy = '__REQUESTED_BY__'
    GeneratedAt = '__GENERATED_AT__'
}
$DefaultHashProperties = @('__DEFAULT_HASH__')
$Checks = @(@'
__CHECKS_JSON__
'@ | ConvertFrom-Json -Depth 20)

# ------------------------------------------------------------------ read-only guard
function Assert-ReadOnlyCommand([string]$Command) {
    if ($Command -notmatch '^(Get-[A-Za-z0-9]+|Export-ActivityExplorerData)$') { throw "Blocked: '$Command' is not a read-only command." }
}

function Invoke-RequestRead {
    # The ONLY place a tenant command is invoked by name. Refuses anything that is not Get-*.
    param([Parameter(Mandatory)][string]$Command, [hashtable]$Parameters = @{})
    Assert-ReadOnlyCommand $Command
    if (-not (Get-Command -Name $Command -ErrorAction SilentlyContinue)) { throw "NOTAVAILABLE: $Command is not available to this account." }
    $p = @{} + $Parameters
    $p['ErrorAction'] = 'Stop'
    $p['WarningAction'] = 'SilentlyContinue'
    & $Command @p
}

function Invoke-GraphRead([string]$Uri) {
    $next = $Uri
    while ($next) {
        $resp = Invoke-MgGraphRequest -Method GET -Uri $next -OutputType PSObject -ErrorAction Stop
        if ($resp.PSObject.Properties.Name -contains 'value') {
            foreach ($item in @($resp.value)) { $item }
            $next = $resp.'@odata.nextLink'
        }
        else { $resp; $next = $null }
    }
}

# ------------------------------------------------------------------ output helpers
$stamp       = Get-Date -Format 'yyyyMMdd-HHmmss'
$packageName = '{0}-{1}' -f $RequestInfo.RequestId, $stamp
$packagePath = Join-Path $OutputFolder $packageName
$keepLocal   = Join-Path $OutputFolder ($packageName + '-KEEP-LOCAL')
$logFile     = $null

function Write-RequestLog([string]$Message, [string]$Level = 'Info') {
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'HH:mm:ss'), $Level.ToUpper(), $Message
    $color = switch ($Level) { 'Warning' { 'Yellow' } 'Error' { 'Red' } 'Success' { 'Green' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($script:logFile) { Add-Content -Path $script:logFile -Value $line -Encoding utf8 }
}

function ConvertTo-PlainValue($Value, [int]$Depth = 0) {
    # Turns cmdlet output into plain strings/numbers/ordered dictionaries/arrays that always serialise.
    if ($null -eq $Value) { return $null }
    if ($Value -is [System.Management.Automation.PSObject] -and $null -ne $Value.PSObject.BaseObject -and
        $Value.PSObject.BaseObject -isnot [System.Management.Automation.PSCustomObject]) {
        $base = $Value.PSObject.BaseObject
        if ($base -is [string] -or $base -is [System.Collections.IEnumerable]) { $Value = $base }
    }
    if ($Value -is [string] -or $Value -is [bool] -or $Value -is [decimal] -or $Value.GetType().IsPrimitive) { return $Value }
    if ($Value -is [datetime] -or $Value -is [datetimeoffset]) { return $Value.ToString('o') }
    if ($Value -is [guid] -or $Value -is [enum] -or $Value -is [timespan] -or $Value -is [version] -or $Value -is [uri]) { return $Value.ToString() }
    if ($Value -is [byte[]]) { return "<binary: $($Value.Length) bytes>" }
    if ($Depth -ge 10) { return "$Value" }
    if ($Value -is [System.Collections.IDictionary]) {
        $o = [ordered]@{}
        foreach ($k in @($Value.Keys)) {
            $key = "$k"; $n = 2
            while ($o.Contains($key)) { $key = '{0}_{1}' -f "$k", $n; $n++ }
            try { $o[$key] = ConvertTo-PlainValue $Value[$k] ($Depth + 1) } catch { $o[$key] = '<unreadable>' }
        }
        return $o
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $list = [System.Collections.Generic.List[object]]::new()
        foreach ($i in $Value) { $list.Add((ConvertTo-PlainValue $i ($Depth + 1))) }
        return , $list.ToArray()
    }
    $strip = 'PSComputerName', 'RunspaceId', 'PSShowComputerName', 'PSSourceJobInstanceId'
    $props = @($Value.PSObject.Properties | Where-Object { $_.MemberType -in 'NoteProperty', 'Property', 'AliasProperty', 'ScriptProperty', 'CodeProperty' -and $_.Name -notin $strip })
    if ($props.Count -eq 0) { return "$Value" }
    $o = [ordered]@{}
    foreach ($p in $props) {
        $key = $p.Name; $n = 2
        while ($o.Contains($key)) { $key = '{0}_{1}' -f $p.Name, $n; $n++ }
        try { $o[$key] = ConvertTo-PlainValue $p.Value ($Depth + 1) } catch { $o[$key] = '<unreadable>' }
    }
    return $o
}

# ------------------------------------------------------------------ pseudonymisation
# A random key is created for this run only, so tokens cannot be reversed or matched across runs.
$script:PseudoKey = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
$script:PseudoMap = [System.Collections.Generic.Dictionary[string, object]]::new([System.StringComparer]::OrdinalIgnoreCase)
$EmailPattern = "(?<local>[A-Za-z0-9._%+'#-]+)@(?<domain>[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})"
$SitePattern  = '(?<host>https://[A-Za-z0-9.-]+\.sharepoint(?:-df)?\.(?:com|us|de|cn))(?<path>/(?:sites|teams|personal)/[^\s"''<>;,?#]+)'
# Policy location keywords that are not identities and must stay readable.
$KeepTokens = '^(All|None|Owner|SiteAdmin|LastModifier|Default|)$'

function Get-PseudoToken([string]$Kind, [string]$Original) {
    $mapKey = "$Kind|$Original"
    if ($script:PseudoMap.ContainsKey($mapKey)) { return $script:PseudoMap[$mapKey].Token }
    $hmac = [System.Security.Cryptography.HMACSHA256]::new($script:PseudoKey)
    try { $hash = $hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Original.ToLowerInvariant())) } finally { $hmac.Dispose() }
    $token = '{0}-{1}' -f $Kind, (-join ($hash[0..3] | ForEach-Object { $_.ToString('x2') }))
    $script:PseudoMap[$mapKey] = [pscustomobject]@{ Kind = $Kind; Original = $Original; Token = $token }
    return $token
}

function Protect-Text([string]$Text) {
    if ([string]::IsNullOrEmpty($Text)) { return $Text }
    $out = $Text
    if (-not $KeepIdentities) {
        $out = [regex]::Replace($out, $EmailPattern, { param($m) '{0}@{1}' -f (Get-PseudoToken 'user' $m.Groups['local'].Value), $m.Groups['domain'].Value })
    }
    if (-not $KeepSiteUrls) {
        $out = [regex]::Replace($out, $SitePattern, { param($m) '{0}/sites/{1}' -f $m.Groups['host'].Value, (Get-PseudoToken 'site' $m.Groups['path'].Value) })
    }
    return $out
}

function Protect-Name($Value) {
    if ($Value -is [string]) {
        if ($Value -match $KeepTokens) { return $Value }
        if ($Value -match $EmailPattern) { return (Protect-Text $Value) }
        return (Get-PseudoToken 'id' $Value)
    }
    return $Value
}

function Protect-Node($Node, [string[]]$HashProperties) {
    if ($null -eq $Node) { return $null }
    if ($Node -is [string]) { return (Protect-Text $Node) }
    if ($Node -is [System.Collections.IDictionary]) {
        $o = [ordered]@{}
        foreach ($k in @($Node.Keys)) {
            $v = $Node[$k]
            if (-not $KeepIdentities -and "$k" -in $HashProperties -and $null -ne $v) {
                $o[$k] = if ($v -is [string]) { Protect-Name $v }
                         elseif ($v -is [System.Collections.IEnumerable] -and $v -isnot [System.Collections.IDictionary]) { , @($v | ForEach-Object { if ($_ -is [string]) { Protect-Name $_ } else { Protect-Node $_ $HashProperties } }) }
                         else { Protect-Node $v $HashProperties }
            }
            else { $o[$k] = Protect-Node $v $HashProperties }
        }
        return $o
    }
    if ($Node -is [System.Collections.IEnumerable]) { return , @($Node | ForEach-Object { Protect-Node $_ $HashProperties }) }
    return $Node
}

# ------------------------------------------------------------------ list-only mode
function Get-CheckCommandText($c) {
    if ($c.workload -eq 'Graph') { return "GET https://graph.microsoft.com$($c.graphUri)" + $(if ($c.forEach) { " (per item from $($c.forEach.source))" } else { '' }) }
    $parts = @($c.command)
    if ($c.parameters) { foreach ($p in $c.parameters.PSObject.Properties) { $parts += if ($p.Value -is [bool]) { "-$($p.Name):`$$($p.Value.ToString().ToLower())" } else { "-$($p.Name) $($p.Value)" } } }
    if ($c.forEach) { $parts += "-$($c.forEach.parameter) <each from $($c.forEach.source)>" }
    $t = $parts -join ' '
    if ($c.distributionDetail) { $t += "; then -Identity <each> -DistributionDetail" }
    return $t
}

Write-Host ''
Write-Host "Read-only review request $($RequestInfo.RequestId): $($RequestInfo.BundleTitle)" -ForegroundColor Cyan
Write-Host "Requested by $($RequestInfo.RequestedBy). $($Checks.Count) read-only check(s)." -ForegroundColor Cyan
if ($ListOnly) {
    $Checks | ForEach-Object { [pscustomobject]@{ Service = $_.workload; Check = $_.title; Command = (Get-CheckCommandText $_) } } |
        Format-Table -AutoSize -Wrap | Out-Host
    Write-Host 'List only: nothing was connected or read.' -ForegroundColor Green
    return
}

# ------------------------------------------------------------------ run
New-Item -ItemType Directory -Path (Join-Path $packagePath 'json') -Force | Out-Null
New-Item -ItemType Directory -Path $keepLocal -Force | Out-Null
$script:logFile = Join-Path $packagePath 'run-log.txt'
$results = [System.Collections.Generic.List[object]]::new()
$raw     = @{}
$runBy   = ''

function Save-CheckResult($Check, [string]$Status, [object[]]$Rows, [string]$Note = '') {
    $hashProps = @($DefaultHashProperties) + @($Check.hashProperties | Where-Object { $_ })
    $count = 0
    if ($Status -eq 'Success') {
        $plain = foreach ($r in @($Rows | Where-Object { $null -ne $_ })) { Protect-Node (ConvertTo-PlainValue $r) $hashProps }
        $count = @($plain).Count
        ConvertTo-Json -InputObject @($plain) -Depth 14 -WarningAction SilentlyContinue |
            Set-Content -Path (Join-Path (Join-Path $packagePath 'json') "$($Check.id).json") -Encoding utf8
        Write-RequestLog ('{0}: {1} item(s)' -f $Check.id, $count) 'Success'
    }
    else { Write-RequestLog ('{0}: {1} {2}' -f $Check.id, $Status, $Note) 'Warning' }
    $results.Add([pscustomobject]@{ Id = $Check.id; Title = $Check.title; Service = $Check.workload; Status = $Status; Items = $count; Command = (Get-CheckCommandText $Check); Note = (Protect-Text $Note) })
}

function Get-RecordValue($Object, [string[]]$Name) {
    foreach ($n in $Name) {
        $cur = $Object
        foreach ($part in $n -split '\.') {
            if ($null -eq $cur) { break }
            if ($cur -is [System.Collections.IDictionary]) { $cur = $cur[$part] }
            else { $p = $cur.PSObject.Properties[$part]; $cur = if ($p) { $p.Value } else { $null } }
        }
        if ($null -ne $cur -and "$cur" -ne '') { return $cur }
    }
    $null
}

function Get-RecordNames($Value) {
    if ($null -eq $Value) { return }
    if ($Value -is [string]) {
        $t = $Value.Trim()
        if ($t -match '^[\[{]') { try { Get-RecordNames ($t | ConvertFrom-Json -Depth 20); return } catch { } }
        if ($t) { $t }
        return
    }
    if ($Value -is [System.Collections.IEnumerable] -and $Value -isnot [System.Collections.IDictionary]) { foreach ($v in $Value) { Get-RecordNames $v }; return }
    $n = Get-RecordValue $Value @('SensitiveInfoTypeName', 'SensitiveInformationTypeName', 'LabelName', 'DisplayName', 'Name')
    if ($n) { "$n" }
}

function Get-ActivityExplorerSummary($Check) {
    # Counts only: user and file names in the records are never kept.
    $days = [int]$Check.activityExplorer.days
    if (-not $raw.ContainsKey('__activityExplorer')) {
        $records = [System.Collections.Generic.List[object]]::new()
        $params = @{ StartTime = (Get-Date).AddDays(-$days).ToString('MM/dd/yyyy HH:mm:ss'); EndTime = (Get-Date).ToString('MM/dd/yyyy HH:mm:ss'); OutputFormat = 'Json'; PageSize = 5000 }
        $page = 0
        do {
            $resp = Invoke-RequestRead -Command 'Export-ActivityExplorerData' -Parameters $params | Select-Object -First 1
            if ($resp.ResultData) { foreach ($r in @($resp.ResultData | ConvertFrom-Json)) { $records.Add($r) } }
            $params['PageCookie'] = $resp.WaterMark
            $page++
        } while (-not $resp.LastPage -and $resp.WaterMark -and $page -lt 20)
        $raw['__activityExplorer'] = $records.ToArray()
    }
    $records = @($raw['__activityExplorer'])
    if ($Check.activityExplorer.summary -eq 'detection') {
        $map = [ordered]@{
            Policy = @('PolicyName', 'DlpPolicyName', 'PolicyMatchInfo.PolicyName')
            Rule = @('RuleName', 'DlpRuleName', 'PolicyMatchInfo.RuleName')
            SensitiveInfoType = @('SensitiveInfoTypeData', 'SensitiveInfoTypes', 'SensitiveInformationTypes', 'SensitiveInfoTypeName')
            Label = @('SensitivityLabel', 'SensitivityLabelName', 'TargetSensitivityLabel', 'LabelName')
        }
        $counts = @{}
        foreach ($r in $records) {
            if ($null -eq $r) { continue }
            $workload = "$(Get-RecordValue $r @('Workload'))"; $activity = "$(Get-RecordValue $r @('Activity'))"
            $policy = @(Get-RecordNames (Get-RecordValue $r $map.Policy)) | Select-Object -First 1
            foreach ($kind in $map.Keys) {
                foreach ($name in @(Get-RecordNames (Get-RecordValue $r $map[$kind]) | Select-Object -Unique)) {
                    $key = '{0}|{1}|{2}|{3}|{4}' -f $kind, $name, $(if ($kind -eq 'Rule') { $policy } else { '' }), $workload, $activity
                    $counts[$key] = 1 + [int]$counts[$key]
                }
            }
        }
        foreach ($k in $counts.Keys) {
            $p = $k -split '\|', 5
            [pscustomobject]@{ Kind = $p[0]; Name = $p[1]; Policy = $p[2]; Workload = $p[3]; Activity = $p[4]; Events = $counts[$k] }
        }
    }
    else {
        $records | Group-Object -Property Activity, Workload | ForEach-Object {
            [pscustomobject]@{ Activity = $_.Group[0].Activity; Workload = $_.Group[0].Workload; Events = $_.Count }
        } | Sort-Object Events -Descending
    }
}

function Invoke-Check($Check) {
    try {
        $rows = @()
        if ($Check.activityExplorer) { $rows = @(Get-ActivityExplorerSummary $Check) }
        elseif ($Check.workload -eq 'Graph') {
            if ($Check.forEach) {
                $rows = foreach ($item in @($raw[$Check.forEach.source])) {
                    $uri = $Check.graphUri.Replace($Check.forEach.token, "$($item.($Check.forEach.property))")
                    Invoke-GraphRead $uri | Select-Object -Property @{ n = '_Parent'; e = { "$($item.($Check.forEach.label))" } }, *
                }
            }
            else { $rows = @(Invoke-GraphRead $Check.graphUri) }
        }
        else {
            $params = @{}
            if ($Check.parameters) { foreach ($p in $Check.parameters.PSObject.Properties) { $params[$p.Name] = $p.Value } }
            if ($Check.forEach) {
                $rows = foreach ($item in @($raw[$Check.forEach.source])) {
                    $p = @{} + $params
                    $p[$Check.forEach.parameter] = "$($item.($Check.forEach.property))"
                    try { Invoke-RequestRead -Command $Check.command -Parameters $p | Select-Object -Property @{ n = '_Parent'; e = { "$($item.($Check.forEach.label))" } }, * }
                    catch { Write-RequestLog "$($Check.id): one item not readable ($(Protect-Text $_.Exception.Message))" 'Warning' }
                }
            }
            elseif ($Check.distributionDetail) {
                $list = @(Invoke-RequestRead -Command $Check.command -Parameters $params)
                $rows = foreach ($item in $list) {
                    $id = if ($item.Guid) { "$($item.Guid)" } elseif ($item.Identity) { "$($item.Identity)" } else { "$($item.Name)" }
                    $p = @{} + $params
                    $p['Identity'] = $id
                    $p['DistributionDetail'] = $true
                    try { Invoke-RequestRead -Command $Check.command -Parameters $p | Select-Object -First 1 } catch { $item }
                }
            }
            else { $rows = @(Invoke-RequestRead -Command $Check.command -Parameters $params) }
        }
        $raw[$Check.id] = @($rows)
        if ($Check.whereEquals) {
            foreach ($w in $Check.whereEquals.PSObject.Properties) { $rows = @($rows | Where-Object { $_.($w.Name) -eq $w.Value }) }
        }
        if ($Check.includeProperties) {
            $keep = @($Check.includeProperties)
            if ($Check.forEach) { $keep = @('_Parent') + $keep }
            $rows = @($rows | Select-Object -Property $keep)
        }
        if ($Check.excludeProperties) { $rows = @($rows | Select-Object -Property * -ExcludeProperty @($Check.excludeProperties)) }
        Save-CheckResult $Check 'Success' $rows
    }
    catch {
        $msg = $_.Exception.Message
        if ($msg -like 'NOTAVAILABLE:*') { Save-CheckResult $Check 'NotAvailable' @() ($msg -replace '^NOTAVAILABLE:\s*', '') }
        else { Save-CheckResult $Check 'Failed' @() $msg }
    }
}

$connect = @{ ShowBanner = $false; ErrorAction = 'Stop' }
if ($UserPrincipalName) { $connect['UserPrincipalName'] = $UserPrincipalName }
$workloads = @($Checks.workload | Select-Object -Unique)
Write-RequestLog "Services in this request: $($workloads -join ', ')"

if ('Graph' -in $workloads) {
    $graphChecks = @($Checks | Where-Object workload -eq 'Graph')
    try {
        Import-Module Microsoft.Graph.Authentication -ErrorAction Stop
        $scopes = @($graphChecks | ForEach-Object { @($_.graphScopes)[0] } | Where-Object { $_ } | Select-Object -Unique)
        Write-RequestLog "Microsoft Graph: signing in with read-only permissions: $($scopes -join ', ')"
        $mg = @{ Scopes = $scopes; NoWelcome = $true; ContextScope = 'Process'; ErrorAction = 'Stop' }
        if ($UseDeviceCode) { $mg['UseDeviceCode'] = $true }
        Connect-MgGraph @mg
        $runBy = (Get-MgContext).Account
        foreach ($c in $graphChecks) { Invoke-Check $c }
    }
    catch { foreach ($c in $graphChecks | Where-Object { $_.id -notin $results.Id }) { Save-CheckResult $c 'Failed' @() "Graph sign-in failed: $($_.Exception.Message)" } }
    finally { try { Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null } catch { } }
}

if ('Exchange' -in $workloads) {
    $exoChecks = @($Checks | Where-Object workload -eq 'Exchange')
    try {
        Import-Module ExchangeOnlineManagement -ErrorAction Stop
        Write-RequestLog 'Exchange Online: signing in'
        Connect-ExchangeOnline @connect
        foreach ($c in $exoChecks) { Invoke-Check $c }
    }
    catch { foreach ($c in $exoChecks | Where-Object { $_.id -notin $results.Id }) { Save-CheckResult $c 'Failed' @() "Exchange sign-in failed: $($_.Exception.Message)" } }
    finally { try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { } }
}

if ('SharePoint' -in $workloads) {
    $spoChecks = @($Checks | Where-Object workload -eq 'SharePoint')
    if (-not $SharePointAdminUrl) {
        foreach ($c in $spoChecks) { Save-CheckResult $c 'NotRun' @() 'Re-run with -SharePointAdminUrl https://<tenant>-admin.sharepoint.com' }
    }
    else {
        try {
            try { Import-Module Microsoft.Online.SharePoint.PowerShell -ErrorAction Stop -WarningAction SilentlyContinue }
            catch { if ($IsWindows) { Import-Module Microsoft.Online.SharePoint.PowerShell -UseWindowsPowerShell -ErrorAction Stop -WarningAction SilentlyContinue } else { throw } }
            Write-RequestLog 'SharePoint Online: signing in'
            # The default sign-in (WAM) fails on some machines under PowerShell 7; the system browser does not use it.
            $spoParams = @{ Url = $SharePointAdminUrl; ErrorAction = 'Stop' }
            if ((Get-Command Connect-SPOService).Parameters.ContainsKey('UseSystemBrowser')) { $spoParams['UseSystemBrowser'] = $true }
            Connect-SPOService @spoParams
            foreach ($c in $spoChecks) { Invoke-Check $c }
        }
        catch { foreach ($c in $spoChecks | Where-Object { $_.id -notin $results.Id }) { Save-CheckResult $c 'Failed' @() "SharePoint sign-in failed: $($_.Exception.Message)" } }
        finally { try { Disconnect-SPOService -ErrorAction SilentlyContinue } catch { } }
    }
}

if ('Purview' -in $workloads) {
    $ippsAll = @($Checks | Where-Object workload -eq 'Purview')
    $ippsChecks = @($ippsAll | Where-Object { -not $_.searchOnlySession })
    $ippsSearch = @($ippsAll | Where-Object { $_.searchOnlySession })
    try {
        Import-Module ExchangeOnlineManagement -ErrorAction Stop
        Write-RequestLog 'Microsoft Purview (Security & Compliance PowerShell): signing in'
        Connect-IPPSSession @connect
        foreach ($c in $ippsChecks) { Invoke-Check $c }
    }
    catch { foreach ($c in $ippsChecks | Where-Object { $_.id -notin $results.Id }) { Save-CheckResult $c 'Failed' @() "Purview sign-in failed: $($_.Exception.Message)" } }
    finally { try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { } }
    if ($ippsSearch.Count -gt 0) {
        # Compliance security filters are only readable in a search-only session (second sign-in).
        try {
            Write-RequestLog 'Microsoft Purview: second sign-in (search-only session) for compliance security filters'
            Connect-IPPSSession @connect -EnableSearchOnlySession
            foreach ($c in $ippsSearch) { Invoke-Check $c }
        }
        catch { foreach ($c in $ippsSearch | Where-Object { $_.id -notin $results.Id }) { Save-CheckResult $c 'Failed' @() "Purview search-only sign-in failed: $($_.Exception.Message)" } }
        finally { try { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { } }
    }
}

# ------------------------------------------------------------------ package
$selfHash = if ($PSCommandPath) { (Get-FileHash -Path $PSCommandPath -Algorithm SHA256).Hash } else { '' }
$manifest = [ordered]@{
    Request      = $RequestInfo
    RunAt        = (Get-Date).ToString('o')
    RunBy        = if ($KeepIdentities -or -not $runBy) { $runBy } else { Protect-Text $runBy }
    ScriptSha256 = $selfHash
    PowerShell   = $PSVersionTable.PSVersion.ToString()
    Privacy      = [ordered]@{
        IdentitiesPseudonymised = (-not $KeepIdentities)
        SiteUrlsPseudonymised   = (-not $KeepSiteUrls)
        PseudonymsCreated       = $script:PseudoMap.Count
        LookupTableLocation     = 'KEEP-LOCAL folder next to the zip; not included in the zip'
    }
    Checks       = $results.ToArray()
}
ConvertTo-Json -InputObject $manifest -Depth 6 | Set-Content -Path (Join-Path $packagePath 'request-manifest.json') -Encoding utf8
@($script:PseudoMap.Values) | Sort-Object Kind, Token | Export-Csv -Path (Join-Path $keepLocal 'pseudonym-lookup.csv') -NoTypeInformation -Encoding utf8

$sums = Get-ChildItem -Path $packagePath -Recurse -File | Where-Object Name -ne 'CHECKSUMS.sha256' | Sort-Object FullName | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash, $_.FullName.Substring($packagePath.Length + 1).Replace('\', '/')
}
$sums | Set-Content -Path (Join-Path $packagePath 'CHECKSUMS.sha256') -Encoding utf8

$ok = @($results | Where-Object Status -eq 'Success').Count
Write-Host ''
$results | Select-Object Id, Status, Items | Format-Table -AutoSize | Out-Host
Write-RequestLog ("{0} of {1} checks collected." -f $ok, $results.Count) 'Success'
if (-not $NoZip) {
    $zip = Join-Path $OutputFolder ($packageName + '.zip')
    Compress-Archive -Path (Join-Path $packagePath '*') -DestinationPath $zip -Force
    Write-Host "Send this file back:  $zip" -ForegroundColor Green
}
else { Write-Host "Results folder:  $packagePath" -ForegroundColor Green }
Write-Host "Keep private (do not send): $keepLocal" -ForegroundColor Yellow
Write-Host 'You can open any JSON file in the results to see exactly what is being returned.' -ForegroundColor Gray
