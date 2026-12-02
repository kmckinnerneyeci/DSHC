#Requires -Version 7.2
# ToolkitVersion: 2.18
<#
.SYNOPSIS
    Shared helpers for the ECI Microsoft Purview environment review (READ-ONLY).

.DESCRIPTION
    Every tenant call the review makes goes through Invoke-ReadOnlyCommand, which refuses any
    command that is not on the read-only allow list:
        * Get-*                         (all Exchange / Purview / SharePoint read cmdlets)
        * Search-UnifiedAuditLog        (read-only audit query)
        * Export-ActivityExplorerData   (read-only export of Activity explorer data)
    Microsoft Graph calls go through Get-ReviewGraphData, which can only issue HTTP GET.
    Nothing in this module creates, changes or removes tenant configuration.
#>

$script:ReviewOutputPath   = $null
$script:ReviewLogFile      = $null
$script:ReviewManifest     = [System.Collections.Generic.List[object]]::new()
$script:ReadOnlyExceptions = @('Search-UnifiedAuditLog', 'Export-ActivityExplorerData', 'Export-SPODataAccessGovernanceInsight')
# Errors from Microsoft's service (not permissions): worth retrying, and not a reason to request another role.
$script:TransientErrorPattern = 'server side error|try again|temporarily|timed? ?out|throttl|\b50[0234]\b|ServiceUnavailable|InternalServerError'

function Test-ReviewServiceError {
    param([string]$Message)
    [bool]($Message -match $script:TransientErrorPattern)
}
$script:StripProperties    = @('PSComputerName', 'RunspaceId', 'PSShowComputerName', 'PSSourceJobInstanceId')

function Write-ReviewLog {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Message,
        [ValidateSet('Info', 'Success', 'Warning', 'Error')][string]$Level = 'Info'
    )
    $line  = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level.ToUpper(), $Message
    $color = switch ($Level) { 'Success' { 'Green' } 'Warning' { 'Yellow' } 'Error' { 'Red' } default { 'Gray' } }
    Write-Host $line -ForegroundColor $color
    if ($script:ReviewLogFile) { Add-Content -Path $script:ReviewLogFile -Value $line -Encoding utf8 }
}

function Initialize-PurviewReview {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$OutputRoot,
        [string]$TenantLabel = 'Tenant'
    )
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $path  = Join-Path $OutputRoot ('PurviewReview-{0}-{1}' -f $TenantLabel, $stamp)
    New-Item -ItemType Directory -Path $path -Force | Out-Null
    foreach ($sub in 'json', 'csv', 'logs') {
        New-Item -ItemType Directory -Path (Join-Path $path $sub) -Force | Out-Null
    }
    $script:ReviewOutputPath = (Resolve-Path -Path $path).Path
    $script:ReviewLogFile    = Join-Path (Join-Path $script:ReviewOutputPath 'logs') 'collection.log'
    $script:ReviewManifest.Clear()
    Write-ReviewLog "Review output folder: $($script:ReviewOutputPath)"
    return $script:ReviewOutputPath
}

function Get-ReviewOutputPath { $script:ReviewOutputPath }

function Test-ReadOnlyCommandName {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Command)
    return ($Command -match '^Get-[A-Za-z0-9]+$') -or ($Command -in $script:ReadOnlyExceptions)
}

function Invoke-ReadOnlyCommand {
    <#
      Runs a single allow-listed read-only command and streams its output.
      Throws if the command is not allow-listed or not available in this session.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Command,
        [hashtable]$Parameters = @{}
    )
    if (-not (Test-ReadOnlyCommandName -Command $Command)) {
        throw "Blocked: '$Command' is not on the read-only allow list."
    }
    if (-not (Get-Command -Name $Command -ErrorAction SilentlyContinue)) {
        throw "Command '$Command' is not available in this session."
    }
    $p = @{} + $Parameters
    $p['ErrorAction'] = 'Stop'
    if (-not $p.ContainsKey('WarningAction')) { $p['WarningAction'] = 'SilentlyContinue' }
    & $Command @p
}

function Get-ReviewGraphData {
    <#
      Read-only Microsoft Graph helper. Issues HTTP GET only and follows @odata.nextLink paging.
      Requires an existing Connect-MgGraph session.
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Uri, [switch]$FirstPageOnly)
    $next = $Uri
    while ($next) {
        $resp = Invoke-MgGraphRequest -Method GET -Uri $next -OutputType PSObject -ErrorAction Stop
        if ($resp.PSObject.Properties.Name -contains 'value') {
            foreach ($item in @($resp.value)) { $item }
            $next = if ($FirstPageOnly) { $null } else { $resp.'@odata.nextLink' }
        }
        else {
            $resp
            $next = $null
        }
    }
}

function ConvertTo-SafeValue {
    <#
      Normalises any value (deserialized remote objects, hashtables with non-string keys, nested
      collections) into plain strings / numbers / ordered dictionaries / arrays so it can always be
      written to JSON. Dictionary keys are forced to strings and case-only duplicates are renamed.
    #>
    param($Value, [int]$Depth = 0, [int]$MaxDepth = 8)
    if ($null -eq $Value) { return $null }
    if ($Value -is [System.Management.Automation.PSObject] -and $null -ne $Value.PSObject.BaseObject -and
        $Value.PSObject.BaseObject -isnot [System.Management.Automation.PSCustomObject]) {
        $base = $Value.PSObject.BaseObject
        if ($base -is [string] -or $base -is [System.Collections.IEnumerable]) { $Value = $base }
    }
    if ($Value -is [string] -or $Value -is [bool] -or $Value -is [datetime] -or $Value -is [datetimeoffset] -or
        $Value -is [decimal] -or $Value.GetType().IsPrimitive) { return $Value }
    if ($Value -is [guid] -or $Value -is [enum] -or $Value -is [timespan] -or $Value -is [version] -or $Value -is [uri]) { return $Value.ToString() }
    if ($Value -is [byte[]]) { return "<binary: $($Value.Length) bytes>" }
    if ($Depth -ge $MaxDepth) { return "$Value" }

    if ($Value -is [System.Collections.IDictionary]) {
        $o = [ordered]@{}
        foreach ($k in @($Value.Keys)) {
            $key = if ($null -eq $k) { '(null)' } else { "$k" }
            $n = 2
            while ($o.Contains($key)) { $key = '{0}_{1}' -f "$k", $n; $n++ }
            try { $o[$key] = ConvertTo-SafeValue -Value $Value[$k] -Depth ($Depth + 1) -MaxDepth $MaxDepth }
            catch { $o[$key] = '<unreadable>' }
        }
        return $o
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $list = [System.Collections.Generic.List[object]]::new()
        foreach ($i in $Value) { $list.Add((ConvertTo-SafeValue -Value $i -Depth ($Depth + 1) -MaxDepth $MaxDepth)) }
        return , $list.ToArray()
    }

    $props = @($Value.PSObject.Properties | Where-Object { $_.MemberType -in 'NoteProperty', 'Property', 'AliasProperty', 'ScriptProperty', 'CodeProperty' -and $_.Name -notin $script:StripProperties })
    if ($props.Count -eq 0) { return "$Value" }
    $o = [ordered]@{}
    foreach ($p in $props) {
        $key = $p.Name
        $n = 2
        while ($o.Contains($key)) { $key = '{0}_{1}' -f $p.Name, $n; $n++ }
        try { $o[$key] = ConvertTo-SafeValue -Value $p.Value -Depth ($Depth + 1) -MaxDepth $MaxDepth }
        catch { $o[$key] = '<unreadable>' }
    }
    return $o
}

function ConvertTo-FlatRecord {
    <# Flattens a safe (ordered dictionary) record into single-level values for CSV. #>
    [CmdletBinding()]
    param([Parameter(ValueFromPipeline)]$InputObject)
    process {
        if ($null -eq $InputObject) { return }
        $out = [ordered]@{}
        $pairs = if ($InputObject -is [System.Collections.IDictionary]) { $InputObject.GetEnumerator() } else { $InputObject.PSObject.Properties | ForEach-Object { [pscustomobject]@{ Key = $_.Name; Value = $_.Value } } }
        foreach ($pair in $pairs) {
            $v = $pair.Value
            $out[[string]$pair.Key] = if ($null -eq $v) { $null }
                elseif ($v -is [string] -or $v -is [ValueType]) { $v }
                elseif ($v -is [System.Collections.IDictionary]) { ConvertTo-Json -InputObject $v -Depth 6 -Compress -WarningAction SilentlyContinue }
                elseif ($v -is [System.Collections.IEnumerable]) {
                    (@($v) | ForEach-Object { if ($_ -is [System.Collections.IDictionary]) { ConvertTo-Json -InputObject $_ -Depth 6 -Compress -WarningAction SilentlyContinue } else { "$_" } }) -join '; '
                }
                else { "$v" }
        }
        [pscustomobject]$out
    }
}

function Add-ReviewManifestEntry {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Area,
        [Parameter(Mandatory)][string]$Name,
        [string]$Source = '',
        [ValidateSet('Success', 'Failed', 'Skipped', 'Blocked')][string]$Status = 'Success',
        [int]$Count = 0,
        [string]$Note = '',
        [string]$File = ''
    )
    $script:ReviewManifest.Add([pscustomobject]@{
        Area        = $Area
        Name        = $Name
        Status      = $Status
        ItemCount   = $Count
        Source      = $Source
        File        = $File
        Note        = $Note
        CollectedAt = (Get-Date).ToString('s')
    })
}

function Export-ReviewData {
    <# Writes a data set to json\ and csv\. Never throws: an export problem is logged and recorded as Failed. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Area,
        [Parameter(Mandatory)][string]$Name,
        [AllowNull()][AllowEmptyCollection()][object[]]$Data,
        [string]$Source = '',
        [int]$JsonDepth = 8,
        [string]$Note = ''
    )
    $base = ('{0}-{1}' -f $Area, $Name) -replace '[^\w\-]', '_'
    try {
        $items = @($Data | Where-Object { $null -ne $_ })
        $safe  = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $items) {
            $s = ConvertTo-SafeValue -Value $item -MaxDepth $JsonDepth
            if ($s -isnot [System.Collections.IDictionary]) { $s = [ordered]@{ Value = $s } }
            $safe.Add($s)
        }
        $jsonPath = Join-Path (Join-Path $script:ReviewOutputPath 'json') "$base.json"
        $csvPath  = Join-Path (Join-Path $script:ReviewOutputPath 'csv')  "$base.csv"

        ConvertTo-Json -InputObject $safe.ToArray() -Depth ($JsonDepth + 2) -WarningAction SilentlyContinue |
            Set-Content -Path $jsonPath -Encoding utf8
        if ($safe.Count -gt 0) {
            try { $safe | ConvertTo-FlatRecord | Export-Csv -Path $csvPath -NoTypeInformation -Encoding utf8 }
            catch { Write-ReviewLog "$Area/$Name - CSV copy not written ($($_.Exception.Message)); JSON is complete." -Level Warning }
        }
        Add-ReviewManifestEntry -Area $Area -Name $Name -Source $Source -Status 'Success' -Count $safe.Count -Note $Note -File "json/$base.json"
        Write-ReviewLog ('{0}/{1}: {2} item(s) exported' -f $Area, $Name, $safe.Count) -Level Success
    }
    catch {
        Write-ReviewLog "$Area/$Name EXPORT FAILED - $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area $Area -Name $Name -Source $Source -Status 'Failed' -Note "Export error: $($_.Exception.Message)"
    }
}

function Invoke-ReviewDistributionCollection {
    <#
      For policy cmdlets that support -DistributionDetail (DLP, retention, app retention, auto-labeling).
      Lists the policies, then re-reads each one by Identity with -DistributionDetail, which is the
      accurate way to get distribution status. Falls back to the list item if a per-policy read fails.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Area,
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Command,
        [hashtable]$ListParameters = @{},
        [int]$JsonDepth = 8,
        [switch]$PassThru
    )
    $source = "$Command -Identity <each> -DistributionDetail"
    if (-not (Test-ReadOnlyCommandName -Command $Command)) {
        Add-ReviewManifestEntry -Area $Area -Name $Name -Source $source -Status 'Blocked' -Note 'Not on read-only allow list'
        return
    }
    if (-not (Get-Command -Name $Command -ErrorAction SilentlyContinue)) {
        Write-ReviewLog "$Area/$Name skipped - $Command is not available to this account in this session." -Level Warning
        Add-ReviewManifestEntry -Area $Area -Name $Name -Source $source -Status 'Skipped' -Note 'Cmdlet not available (RBAC role not assigned, service not connected, feature not licensed, or cmdlet retired)'
        return
    }
    Write-ReviewLog "Collecting $Area/$Name  ($source)"
    try { $list = @(Invoke-ReadOnlyCommand -Command $Command -Parameters $ListParameters) }
    catch {
        try { $list = @(Invoke-ReadOnlyCommand -Command $Command) }
        catch {
            Write-ReviewLog "$Area/$Name FAILED - $($_.Exception.Message)" -Level Error
            Add-ReviewManifestEntry -Area $Area -Name $Name -Source $source -Status 'Failed' -Note $_.Exception.Message
            return
        }
    }
    $fallbacks = 0
    $detailed = foreach ($item in $list) {
        $id = if ($item.Guid) { "$($item.Guid)" } elseif ($item.Identity) { "$($item.Identity)" } else { "$($item.Name)" }
        $p  = @{} + $ListParameters
        $p['Identity'] = $id
        $p['DistributionDetail'] = $true
        try { Invoke-ReadOnlyCommand -Command $Command -Parameters $p | Select-Object -First 1 }
        catch {
            $fallbacks++
            Write-ReviewLog "$Area/$Name - distribution detail not read for '$($item.Name)': $($_.Exception.Message)" -Level Warning
            $item
        }
    }
    $note = if ($fallbacks) { "$fallbacks item(s) without distribution detail" } else { '' }
    Export-ReviewData -Area $Area -Name $Name -Data @($detailed) -Source $source -JsonDepth $JsonDepth -Note $note
    if ($PassThru) { $detailed }
}

function Invoke-ReviewCollection {
    <#
      Runs one allow-listed read-only command, exports results to JSON + CSV and records the
      outcome in the manifest. Missing cmdlets are recorded as Skipped; errors as Failed.
      If a parameter is rejected (older module / retired switch), it retries once without
      parameters unless -NoParameterFallback is set.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Area,
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Command,
        [hashtable]$Parameters = @{},
        [string[]]$IncludeProperty,
        [string[]]$ExcludeProperty,
        [int]$JsonDepth = 8,
        [switch]$NoParameterFallback,
        [switch]$PassThru
    )
    $source = $Command
    if ($Parameters.Count -gt 0) {
        $source += ' ' + (($Parameters.GetEnumerator() | Sort-Object Key | ForEach-Object { "-$($_.Key) $($_.Value)" }) -join ' ')
    }

    if (-not (Test-ReadOnlyCommandName -Command $Command)) {
        Write-ReviewLog "BLOCKED $Command - not on the read-only allow list." -Level Error
        Add-ReviewManifestEntry -Area $Area -Name $Name -Source $source -Status 'Blocked' -Note 'Not on read-only allow list'
        return
    }
    if (-not (Get-Command -Name $Command -ErrorAction SilentlyContinue)) {
        Write-ReviewLog "$Area/$Name skipped - $Command is not available to this account in this session." -Level Warning
        Add-ReviewManifestEntry -Area $Area -Name $Name -Source $source -Status 'Skipped' -Note 'Cmdlet not available (RBAC role not assigned, service not connected, feature not licensed, or cmdlet retired)'
        return
    }

    Write-ReviewLog "Collecting $Area/$Name  ($source)"
    $note = ''
    $data = $null
    try {
        $data = @(Invoke-ReadOnlyCommand -Command $Command -Parameters $Parameters)
    }
    catch {
        $errorText = $_.Exception.Message
        for ($try = 1; $try -le 2 -and $errorText -match $script:TransientErrorPattern; $try++) {
            Write-ReviewLog "$Area/$Name - service error, retrying in $(10 * $try)s ($errorText)" -Level Warning
            Start-Sleep -Seconds (10 * $try)
            try { $data = @(Invoke-ReadOnlyCommand -Command $Command -Parameters $Parameters); $note = "Collected after retry: $errorText"; break }
            catch { $errorText = $_.Exception.Message }
        }
        if ($null -eq $data -and $Parameters.Count -gt 0 -and -not $NoParameterFallback -and $errorText -match 'parameter') {
            Write-ReviewLog "$Area/$Name - parameter rejected, retrying without parameters ($errorText)" -Level Warning
            try {
                $data = @(Invoke-ReadOnlyCommand -Command $Command)
                $note = "Collected without parameters after: $errorText"
            }
            catch { $errorText = $_.Exception.Message }
        }
        if ($null -eq $data) {
            Write-ReviewLog "$Area/$Name FAILED - $errorText" -Level Error
            Add-ReviewManifestEntry -Area $Area -Name $Name -Source $source -Status 'Failed' -Note $errorText
            return
        }
    }

    if ($IncludeProperty)  { $data = @($data | Select-Object -Property $IncludeProperty) }
    if ($ExcludeProperty) { $data = @($data | Select-Object -Property * -ExcludeProperty $ExcludeProperty) }

    Export-ReviewData -Area $Area -Name $Name -Data $data -Source $source -JsonDepth $JsonDepth -Note $note
    if ($PassThru) { $data }
}

function Save-ReviewManifest {
    [CmdletBinding()]
    param()
    $items = $script:ReviewManifest.ToArray()
    $items | Export-Csv -Path (Join-Path $script:ReviewOutputPath 'manifest.csv') -NoTypeInformation -Encoding utf8
    ConvertTo-Json -InputObject $items -Depth 3 | Set-Content -Path (Join-Path $script:ReviewOutputPath 'manifest.json') -Encoding utf8
    $byStatus = $items | Group-Object Status | ForEach-Object { '{0}={1}' -f $_.Name, $_.Count }
    Write-ReviewLog ('Manifest saved ({0})' -f ($byStatus -join ', ')) -Level Success
}

function Get-ReviewDeviceCodeToken {
    <#
      Device-code sign-in for commands that have no -Device switch (Connect-IPPSSession). Signs in as the user with
      the same public client the Exchange Online module uses, then returns the access token and the account name for
      Connect-IPPSSession -AccessToken. Only talks to the Microsoft sign-in endpoint; it reads no tenant data.
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Resource, [string]$ClientId = 'fb78d390-0c51-40cd-8e17-fdbfab77341b', [int]$TimeoutSeconds = 300)
    $base = 'https://login.microsoftonline.com/organizations/oauth2/v2.0'
    $dc = Invoke-RestMethod -Method Post -Uri "$base/devicecode" -Body @{ client_id = $ClientId; scope = "$Resource/.default" }
    Write-Host ('To sign in, use a web browser to open the page {0} and enter the code {1} to authenticate.' -f $dc.verification_uri, $dc.user_code)
    $interval = [Math]::Max(1, [int]$dc.interval)
    $deadline = (Get-Date).AddSeconds([Math]::Min($TimeoutSeconds, [int]$dc.expires_in))
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds $interval
        try {
            $t = Invoke-RestMethod -Method Post -Uri "$base/token" -Body @{ grant_type = 'urn:ietf:params:oauth:grant-type:device_code'; client_id = $ClientId; device_code = $dc.device_code }
            $payload = $t.access_token.Split('.')[1].Replace('-', '+').Replace('_', '/')
            $payload = $payload.PadRight($payload.Length + (4 - $payload.Length % 4) % 4, '=')
            $claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
            $upn = @($claims.upn, $claims.preferred_username, $claims.unique_name) | Where-Object { $_ } | Select-Object -First 1
            return [pscustomobject]@{ AccessToken = $t.access_token; UserPrincipalName = $upn }
        }
        catch {
            $err = $null
            try { $err = ($_.ErrorDetails.Message | ConvertFrom-Json).error } catch { }
            if ($err -eq 'authorization_pending') { continue }
            if ($err -eq 'slow_down') { $interval += 5; continue }
            throw
        }
    }
    throw 'Device-code sign-in timed out before it was completed.'
}

function Get-ReviewErrorDetail {
    param([Parameter(Mandatory)][System.Management.Automation.ErrorRecord]$ErrorRecord)
    $parts = @(); $e = $ErrorRecord.Exception
    while ($e) { $parts += "$($e.GetType().Name): $($e.Message)"; $e = $e.InnerException }
    $parts -join ' <- '
}

function Test-ReviewEndpoints {
    # Logs whether the sign-in and service endpoints answer on 443 from this machine (diagnostic only).
    foreach ($h in 'login.microsoftonline.com', 'outlook.office365.com', 'ps.compliance.protection.outlook.com') {
        $c = [System.Net.Sockets.TcpClient]::new()
        try {
            $ok = $c.ConnectAsync($h, 443).Wait(8000)
            Write-ReviewLog ("Endpoint {0}:443 {1}" -f $h, $(if ($ok) { 'reachable' } else { 'did not answer within 8s' })) -Level Info
        }
        catch { Write-ReviewLog ("Endpoint {0}:443 failed: {1}" -f $h, $_.Exception.InnerException.Message) -Level Warning }
        finally { $c.Dispose() }
    }
}

function Get-ReviewAppOnlyConfig {
    <#
      App-only (certificate) sign-in for the multi-tenant collector app, set by the platform through environment
      variables so a run needs no interactive sign-in. Returns $null when not configured.
      SharePoint admin (Connect-SPOService) has no app-only mode; SharePoint is collected through REST (Get-ReviewSharePointRestData).
    #>
    [CmdletBinding()] param()
    if (-not ($env:PURVIEW_REVIEW_APPID -and $env:PURVIEW_REVIEW_TENANTID)) { return $null }
    if ($env:PURVIEW_REVIEW_CERT_PFX_B64 -and $env:PURVIEW_REVIEW_CERT_PFX_PASSWORD) {
        # Hosted (Linux) has no certificate store: load the PFX the platform passes in.
        if (-not $script:AppOnlyPfx) {
            $bytes = [Convert]::FromBase64String($env:PURVIEW_REVIEW_CERT_PFX_B64)
            $secure = ConvertTo-SecureString $env:PURVIEW_REVIEW_CERT_PFX_PASSWORD -AsPlainText -Force
            $path = Join-Path ([IO.Path]::GetTempPath()) ('collector-' + [guid]::NewGuid().ToString('N') + '.pfx')
            [IO.File]::WriteAllBytes($path, $bytes)
            try { [IO.File]::SetUnixFileMode($path, [IO.UnixFileMode]'UserRead,UserWrite') } catch { }
            $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes, $env:PURVIEW_REVIEW_CERT_PFX_PASSWORD)
            $script:AppOnlyPfx = @{ Path = $path; Password = $secure; Cert = $cert }
        }
        return [pscustomobject]@{ AppId = $env:PURVIEW_REVIEW_APPID; TenantId = $env:PURVIEW_REVIEW_TENANTID; Domain = $env:PURVIEW_REVIEW_DOMAIN; Thumbprint = $null; CertPath = $script:AppOnlyPfx.Path; CertPassword = $script:AppOnlyPfx.Password; Certificate = $script:AppOnlyPfx.Cert }
    }
    if (-not $env:PURVIEW_REVIEW_CERT_THUMBPRINT) { return $null }
    [pscustomobject]@{ AppId = $env:PURVIEW_REVIEW_APPID; Thumbprint = $env:PURVIEW_REVIEW_CERT_THUMBPRINT; TenantId = $env:PURVIEW_REVIEW_TENANTID; Domain = $env:PURVIEW_REVIEW_DOMAIN; CertPath = $null; CertPassword = $null; Certificate = $null }
}

function Get-ReviewSharePointRestData {
    <#
      READ-ONLY (HTTP GET only) SharePoint admin REST call for app-only mode. Signs in with the collector
      certificate (client-credentials with a JWT assertion) because the SharePoint admin module has no certificate sign-in.
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$AdminUrl, [Parameter(Mandatory)][string]$Path)
    $cfg = Get-ReviewAppOnlyConfig
    if (-not $cfg -or -not $cfg.Certificate) { throw 'SharePoint REST needs the collector certificate (PFX) in app-only mode.' }
    $spHost = ([uri]$AdminUrl).Host
    if (-not $script:SpoRestToken -or $script:SpoRestToken.Host -ne $spHost -or $script:SpoRestToken.Expires -lt (Get-Date).AddMinutes(2)) {
        $b64 = { param($x) [Convert]::ToBase64String($x).TrimEnd('=').Replace('+', '-').Replace('/', '_') }
        $aud = "https://login.microsoftonline.com/$($cfg.TenantId)/oauth2/v2.0/token"
        $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        $head = @{ alg = 'RS256'; typ = 'JWT'; x5t = (& $b64 $cfg.Certificate.GetCertHash()) } | ConvertTo-Json -Compress
        $claims = @{ aud = $aud; iss = $cfg.AppId; sub = $cfg.AppId; jti = [guid]::NewGuid().ToString(); nbf = $now; exp = $now + 600 } | ConvertTo-Json -Compress
        $unsigned = "$(& $b64 ([Text.Encoding]::UTF8.GetBytes($head))).$(& $b64 ([Text.Encoding]::UTF8.GetBytes($claims)))"
        $rsa = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cfg.Certificate)
        $sig = $rsa.SignData([Text.Encoding]::UTF8.GetBytes($unsigned), [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
        $tok = Invoke-RestMethod -Method Post -Uri $aud -Body @{
            client_id = $cfg.AppId; scope = "https://$spHost/.default"; grant_type = 'client_credentials'
            client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'; client_assertion = "$unsigned.$(& $b64 $sig)"
        }
        $script:SpoRestToken = @{ Host = $spHost; Token = $tok.access_token; Expires = (Get-Date).AddSeconds([int]$tok.expires_in) }
    }
    Invoke-RestMethod -Method Get -Uri "https://$spHost$Path" -Headers @{ Authorization = "Bearer $($script:SpoRestToken.Token)"; Accept = 'application/json;odata=nometadata' }
}

function Get-ReviewGraphConnectParameters {
    <# Connect-MgGraph parameters: certificate app-only when configured, otherwise delegated READ scopes. #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string[]]$Scopes)
    $app = Get-ReviewAppOnlyConfig
    if ($app) {
        $g = @{ ClientId = $app.AppId; TenantId = $app.TenantId; NoWelcome = $true; ContextScope = 'Process'; ErrorAction = 'Stop' }
        if ($app.Certificate) { $g['Certificate'] = $app.Certificate } else { $g['CertificateThumbprint'] = $app.Thumbprint }
        return $g
    }
    @{ Scopes = $Scopes; NoWelcome = $true; ContextScope = 'Process'; ErrorAction = 'Stop' }
}

function Get-ReviewSignInParameters {
    <#
      Adds sign-in options for Connect-ExchangeOnline / Connect-IPPSSession when the run was started from
      the local web UI ($env:PURVIEW_REVIEW_SIGNIN). The UI's PowerShell process has no console window, so
      the Windows sign-in broker (WAM) cannot show its dialog:
        Browser     -DisableWAM: sign-in opens in the default browser on this computer
        DeviceCode  -Device where supported (Exchange Online); otherwise -DisableWAM
      Without the variable the parameters are returned unchanged (normal console behaviour).
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Command, [Parameter(Mandatory)][hashtable]$Parameters)
    $mode = $env:PURVIEW_REVIEW_SIGNIN
    $p = $Parameters.Clone()
    $app = Get-ReviewAppOnlyConfig
    if ($app) {
        if (-not $app.Domain) { throw 'App-only sign-in needs the customer primary domain (PURVIEW_REVIEW_DOMAIN).' }
        $p.Remove('UserPrincipalName')
        $p['AppId'] = $app.AppId; $p['Organization'] = $app.Domain
        if ($app.CertPath) { $p['CertificateFilePath'] = $app.CertPath; $p['CertificatePassword'] = $app.CertPassword }
        else { $p['CertificateThumbprint'] = $app.Thumbprint }
        return $p
    }
    if ($mode -notin 'Browser', 'DeviceCode') { return $p }
    $cmd = Get-Command -Name $Command -ErrorAction SilentlyContinue
    if (-not $cmd) { return $p }
    if ($mode -eq 'DeviceCode' -and $Command -eq 'Connect-IPPSSession' -and $cmd.Parameters.ContainsKey('AccessToken') -and -not $cmd.Parameters.ContainsKey('Device')) {
        $tok = Get-ReviewDeviceCodeToken -Resource 'https://ps.compliance.protection.outlook.com'
        $p.Remove('UserPrincipalName')
        $p['AccessToken'] = $tok.AccessToken
        if ($tok.UserPrincipalName) { $p['UserPrincipalName'] = $tok.UserPrincipalName }
    }
    elseif ($mode -eq 'DeviceCode' -and $cmd.Parameters.ContainsKey('Device')) {
        $p.Remove('UserPrincipalName')
        $p['Device'] = $true
    }
    elseif ($cmd.Parameters.ContainsKey('DisableWAM')) { $p['DisableWAM'] = $true }
    return $p
}

function Connect-ReviewSharePoint {
    <#
      Connect-SPOService with a sign-in time budget. Connect-SPOService has no timeout of its own; when its sign-in
      window closes early ("User canceled authentication" / "No valid OAuth 2.0 authentication session exists"),
      it is retried until the budget runs out. When started from the web UI, sign-in uses the system browser
      (-UseSystemBrowser) because the embedded window cannot be shown reliably from a windowless process.
      Budget: -TimeoutSeconds, else $env:PURVIEW_REVIEW_SPO_TIMEOUT, else 300 seconds.
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Url, [int]$TimeoutSeconds, [int]$MaxAttempts = 5)
    if (-not $TimeoutSeconds) { $TimeoutSeconds = if ([int]$env:PURVIEW_REVIEW_SPO_TIMEOUT -gt 0) { [int]$env:PURVIEW_REVIEW_SPO_TIMEOUT } else { 300 } }
    $p = @{ Url = $Url; ErrorAction = 'Stop' }
    $cmd = Get-Command Connect-SPOService -ErrorAction Stop
    if ($env:PURVIEW_REVIEW_SIGNIN -in 'Browser', 'DeviceCode' -and $cmd.Parameters.ContainsKey('UseSystemBrowser')) { $p['UseSystemBrowser'] = $true }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $attempt = 0
    while ($true) {
        $attempt++
        try {
            $how = if ($p.UseSystemBrowser) { 'in your browser' } else { 'in the sign-in window' }
            Write-ReviewLog ("SharePoint sign-in {0} (attempt {1}; up to {2}s in total)" -f $how, $attempt, $TimeoutSeconds)
            Connect-SPOService @p
            return
        }
        catch {
            $msg = $_.Exception.Message
            $retryable = $msg -match 'cancel|OAuth|timed? ?out|window|interactive'
            if (-not $retryable -or $attempt -ge $MaxAttempts -or (Get-Date).AddSeconds(5) -ge $deadline) { throw }
            Write-ReviewLog "SharePoint sign-in did not complete ($msg). Trying again; complete the sign-in when it opens." -Level Warning
            Start-Sleep -Seconds 5
        }
    }
}

function Get-ReviewModuleFolder {
    <#
      Folder for the toolkit's PowerShell modules, outside OneDrive. When Documents is synced by OneDrive,
      OneDrive can rename Documents\PowerShell to PowerShell-<COMPUTERNAME>, so modules installed with
      Install-Module -Scope CurrentUser are never found again. Override with $env:PURVIEW_REVIEW_MODULES.
    #>
    if ($env:PURVIEW_REVIEW_MODULES) { return $env:PURVIEW_REVIEW_MODULES }
    $base = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME '.local/share' }
    Join-Path $base 'PurviewReview/Modules'
}

function Add-ReviewModulePath {
    # Puts the toolkit module folder first on PSModulePath for this process (if it exists).
    $dir = Get-ReviewModuleFolder
    if (-not (Test-Path -LiteralPath $dir)) { return }
    $sep = [IO.Path]::PathSeparator
    $parts = @($env:PSModulePath -split [regex]::Escape($sep) | Where-Object { $_ })
    if ($parts -notcontains $dir) { $env:PSModulePath = (@($dir) + $parts) -join $sep }
}

# ---- Activity summaries: pure functions over already-retrieved records. Counts and names of policies,
# rules, classifiers and labels only; user names, file names, prompt text and other values are never kept.
function Get-ReviewRecordValue {
    param($Object, [string[]]$Name)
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

function Get-ReviewRecordNames {
    param($Value)
    if ($null -eq $Value) { return }
    if ($Value -is [string]) {
        $t = $Value.Trim()
        if ($t -match '^[\[{]') { try { Get-ReviewRecordNames ($t | ConvertFrom-Json -Depth 20); return } catch { } }
        if ($t) { $t }
        return
    }
    if ($Value -is [System.Collections.IEnumerable] -and $Value -isnot [System.Collections.IDictionary]) { foreach ($v in $Value) { Get-ReviewRecordNames $v }; return }
    $n = Get-ReviewRecordValue $Value @('SensitiveInfoTypeName', 'SensitiveInformationTypeName', 'LabelName', 'DisplayName', 'Name')
    if ($n) { "$n" }
}

function ConvertTo-DetectionSummary {
    <# Activity explorer records -> one row per policy, rule, sensitive information type and label with event counts. #>
    param([object[]]$Records)
    $map = @{
        Policy            = @('PolicyName', 'DlpPolicyName', 'PolicyMatchInfo.PolicyName')
        Rule              = @('RuleName', 'DlpRuleName', 'PolicyMatchInfo.RuleName')
        SensitiveInfoType = @('SensitiveInfoTypeData', 'SensitiveInfoTypes', 'SensitiveInformationTypes', 'SensitiveInfoTypeName')
        Label             = @('SensitivityLabel', 'SensitivityLabelName', 'TargetSensitivityLabel', 'LabelName')
    }
    $counts = @{}
    foreach ($r in @($Records)) {
        if ($null -eq $r) { continue }
        $workload = "$(Get-ReviewRecordValue $r @('Workload'))"
        $activity = "$(Get-ReviewRecordValue $r @('Activity'))"
        $policy = @(Get-ReviewRecordNames (Get-ReviewRecordValue $r $map.Policy)) | Select-Object -First 1
        foreach ($kind in $map.Keys) {
            foreach ($name in @(Get-ReviewRecordNames (Get-ReviewRecordValue $r $map[$kind]) | Select-Object -Unique)) {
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

function ConvertTo-CopilotAuditSummary {
    <# CopilotInteraction audit records -> one summary row of counts and the field names present (no values). #>
    param([object[]]$Records, [int]$Days)
    $hosts = @{}; $fields = [System.Collections.Generic.HashSet[string]]::new()
    $label = 0; $policy = 0; $jail = 0; $xpia = 0; $web = 0; $n = 0
    foreach ($r in @($Records)) {
        if ($null -eq $r) { continue }
        $ad = Get-ReviewRecordValue $r @('AuditData')
        if ($ad -is [string]) { try { $ad = $ad | ConvertFrom-Json -Depth 20 } catch { $ad = $null } }
        if ($null -eq $ad) { $ad = $r }
        $ce = Get-ReviewRecordValue $ad @('CopilotEventData')
        if ($null -eq $ce) { $ce = $ad }
        $n++
        foreach ($p in $ce.PSObject.Properties) { [void]$fields.Add($p.Name) }
        $appHost = "$(Get-ReviewRecordValue $ce @('AppHost'))"; if (-not $appHost) { $appHost = 'Not stated' }
        $hosts[$appHost] = 1 + [int]$hosts[$appHost]
        $res = @(Get-ReviewRecordValue $ce @('AccessedResources'))
        if ($res | Where-Object { $_ -and (Get-ReviewRecordValue $_ @('SensitivityLabelId')) }) { $label++ }
        if ($res | Where-Object { $_ -and (Get-ReviewRecordValue $_ @('PolicyDetails')) }) { $policy++ }
        if ($res | Where-Object { $_ -and (Get-ReviewRecordValue $_ @('XPIADetected')) -eq $true }) { $xpia++ }
        if (@(Get-ReviewRecordValue $ce @('Messages')) | Where-Object { $_ -and (Get-ReviewRecordValue $_ @('JailbreakDetected')) -eq $true }) { $jail++ }
        if (@(Get-ReviewRecordValue $ce @('AISystemPlugin')) | Where-Object { $_ -and "$(Get-ReviewRecordValue $_ @('Id', 'Name'))" -match 'bing|web' }) { $web++ }
    }
    [pscustomobject]@{
        DaysSearched         = $Days
        Records              = $n
        AppHosts             = @($hosts.Keys | Sort-Object | ForEach-Object { [pscustomobject]@{ Name = $_; Count = $hosts[$_] } })
        WithSensitivityLabel = $label
        WithPolicyDetails    = $policy
        JailbreakDetected    = $jail
        XpiaDetected         = $xpia
        WebSearch            = $web
        FieldsPresent        = @($fields | Sort-Object)
    }
}

Add-ReviewModulePath

Export-ModuleMember -Function Write-ReviewLog, Initialize-PurviewReview, Get-ReviewOutputPath, Test-ReadOnlyCommandName,
    Invoke-ReadOnlyCommand, Get-ReviewGraphData, ConvertTo-SafeValue, ConvertTo-FlatRecord, Invoke-ReviewDistributionCollection, Add-ReviewManifestEntry, Export-ReviewData,
    Invoke-ReviewCollection, Save-ReviewManifest, Get-ReviewSignInParameters, Get-ReviewAppOnlyConfig, Get-ReviewSharePointRestData, Get-ReviewErrorDetail, Test-ReviewEndpoints, Get-ReviewGraphConnectParameters, Connect-ReviewSharePoint, Test-ReviewServiceError, Get-ReviewModuleFolder, Add-ReviewModulePath,
    ConvertTo-DetectionSummary, ConvertTo-CopilotAuditSummary
