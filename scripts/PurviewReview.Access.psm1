#Requires -Version 7.2
# ToolkitVersion: 2.18
<#
.SYNOPSIS
    Access catalog helpers for the access preflight (Test-ReviewAccess.ps1) and read-only review
    requests (New-ReadOnlyReviewRequest.ps1).

.DESCRIPTION
    Pure functions with no tenant calls: load access-catalog.json, decide whether each check can run
    from what a signed-in session exposes, and verify that a generated request script only calls
    read-only commands (PowerShell AST inspection).
#>

$script:DefaultCatalogPath = Join-Path $PSScriptRoot 'access-catalog.json'

# Commands a generated request script may call. Tenant calls: Get-* (validated per check),
# Connect/Disconnect for the four services, Invoke-MgGraphRequest with -Method GET only.
# Everything else is local file handling and formatting.
$script:RequestLocalCommands = @(
    'Add-Content', 'Compress-Archive', 'ConvertFrom-Json', 'ConvertTo-Csv', 'ConvertTo-Json', 'Export-Csv',
    'ForEach-Object', 'Format-Table', 'Group-Object', 'Import-Module', 'Join-Path', 'Measure-Object',
    'New-Item', 'Out-File', 'Out-Host', 'Out-Null', 'Out-String', 'Resolve-Path', 'Select-Object', 'Set-Content',
    'Sort-Object', 'Split-Path', 'Test-Path', 'Where-Object', 'Write-Error', 'Write-Host', 'Write-Output',
    'Write-Progress', 'Write-Verbose', 'Write-Warning'
)
$script:RequestConnectCommands = @(
    'Connect-ExchangeOnline', 'Connect-IPPSSession', 'Connect-MgGraph', 'Connect-SPOService',
    'Disconnect-ExchangeOnline', 'Disconnect-MgGraph', 'Disconnect-SPOService'
)

function Get-ReviewAccessCatalog {
    [CmdletBinding()]
    param([string]$Path = $script:DefaultCatalogPath)
    if (-not (Test-Path -Path $Path)) { throw "Access catalog not found: $Path" }
    $catalog = Get-Content -Path $Path -Raw -Encoding utf8 | ConvertFrom-Json -Depth 20
    $ids = @{}
    foreach ($c in $catalog.checks) {
        if ($ids.ContainsKey($c.id)) { throw "Duplicate check id in catalog: $($c.id)" }
        $ids[$c.id] = $true
        if ($c.workload -notin 'Graph', 'Exchange', 'Purview', 'SharePoint') { throw "Check $($c.id): unknown workload '$($c.workload)'" }
        if ($c.workload -eq 'Graph' -and -not $c.graphUri) { throw "Check $($c.id): Graph checks need graphUri" }
        if ($c.workload -ne 'Graph' -and -not $c.command) { throw "Check $($c.id): command missing" }
        if ($c.bundle -notin @($catalog.roleBundles.id)) { throw "Check $($c.id): unknown bundle '$($c.bundle)'" }
        if ($c.dataClass -notin 'Configuration', 'ConfigurationWithIdentities', 'Activity') { throw "Check $($c.id): unknown dataClass '$($c.dataClass)'" }
        if ($c.requestable -and $c.dataClass -eq 'Activity' -and -not $c.activityExplorer) { throw "Check $($c.id): Activity data can never be requestable" }
        if ($c.requestable -and $c.workload -ne 'Graph' -and $c.command -notmatch '^(Get-[A-Za-z0-9]+|Export-ActivityExplorerData)$') {
            throw "Check $($c.id): requestable checks must use a Get-* command"
        }
    }
    foreach ($c in $catalog.checks | Where-Object { $_.forEach }) {
        if (-not $ids.ContainsKey($c.forEach.source)) { throw "Check $($c.id): forEach source '$($c.forEach.source)' not in catalog" }
    }
    return $catalog
}

function Get-ReviewCheckCommandText {
    <# Human-readable description of exactly what a check runs. #>
    [CmdletBinding()]
    param([Parameter(Mandatory)]$Check)
    if ($Check.workload -eq 'Graph') {
        $text = "GET https://graph.microsoft.com$($Check.graphUri)"
        if ($Check.forEach) { $text += "  (once per item from $($Check.forEach.source))" }
        return $text
    }
    $parts = @($Check.command)
    if ($Check.parameters) {
        foreach ($p in $Check.parameters.PSObject.Properties) {
            $parts += if ($p.Value -is [bool]) { if ($p.Value) { "-$($p.Name)" } else { "-$($p.Name):`$false" } } else { "-$($p.Name) $($p.Value)" }
        }
    }
    if ($Check.forEach) { $parts += "-$($Check.forEach.parameter) <each item from $($Check.forEach.source)>" }
    $text = $parts -join ' '
    if ($Check.distributionDetail) { $text += "; then $($Check.command) -Identity <each> -DistributionDetail" }
    return $text
}

function Get-ReviewCheckAvailability {
    <#
      Decides whether one check can run, from a description of the signed-in sessions:
        $Session.Workloads   hashtable  workload -> @{ Connected = bool; Account = ''; Error = '' }
        $Session.Commands    hashtable  workload -> hashtable(commandName -> string[] parameter names)
        $Session.Probes      hashtable  checkId  -> @{ Ok = bool; Message = ''; ServiceError = bool }   (optional)
        $Session.GrantedScopes string[] Graph delegated scopes granted to the session
      Status: Ready | Partial | NotAvailable | NotChecked
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Check,
        [Parameter(Mandatory)][hashtable]$Session
    )
    $wl = $Session.Workloads[$Check.workload]
    $result = [ordered]@{ Status = 'NotChecked'; Reason = '' }

    if (-not $wl -or -not $wl.Connected) {
        $result.Reason = if ($wl -and $wl.Error) { "Not connected to $($Check.workload): $($wl.Error)" } else { "$($Check.workload) was not checked in this run" }
        return [pscustomobject]$result
    }

    $probe = if ($Session.Probes) { $Session.Probes[$Check.id] } else { $null }

    if ($Check.workload -eq 'Graph') {
        $granted = @($Session.GrantedScopes)
        $needed  = @($Check.graphScopes)
        $hasScope = ($needed.Count -eq 0) -or [bool]($needed | Where-Object { $_ -in $granted })
        if ($probe) {
            if ($probe.Ok) { $result.Status = 'Ready'; $result.Reason = 'Test read succeeded' }
            else { $result.Status = 'NotAvailable'; $result.Reason = "Test read failed: $($probe.Message)" }
        }
        elseif (-not $hasScope) { $result.Status = 'NotAvailable'; $result.Reason = "Consent missing for any of: $($needed -join ', ')" }
        else { $result.Status = 'Partial'; $result.Reason = 'Consent granted; not test-read (directory role decides the result)' }
        if ($result.Status -eq 'Ready' -and $Check.requiresLicense) { $result.Reason += " (needs $($Check.requiresLicense))" }
        return [pscustomobject]$result
    }

    $cmds = $Session.Commands[$Check.workload]
    if (-not $cmds -or -not $cmds.ContainsKey($Check.command)) {
        $result.Status = 'NotAvailable'
        $result.Reason = "$($Check.command) is not exposed to this account (role not assigned, feature not licensed, or cmdlet retired)"
        return [pscustomobject]$result
    }
    $missing = @($Check.requiredParameters | Where-Object { $_ -and $_ -notin @($cmds[$Check.command]) })
    if ($missing.Count -gt 0) {
        $result.Status = 'Partial'
        $result.Reason = "$($Check.command) is available but without parameter(s): $($missing -join ', ')"
        return [pscustomobject]$result
    }
    if ($probe -and -not $probe.Ok) {
        if ($probe.ServiceError) {
            # The account can run the cmdlet; the service failed. Not a permissions gap, so no review request.
            $result.Status = 'Partial'
            $result.Reason = "Service error: $($Check.command) is available to this account, but Microsoft's service returned an error (not a permissions problem; the review will try again): $($probe.Message)"
            return [pscustomobject]$result
        }
        $result.Status = 'NotAvailable'
        $result.Reason = "Test read failed: $($probe.Message)"
        return [pscustomobject]$result
    }
    if ($Check.visibilityLimited) {
        $result.Status = 'Partial'
        $result.Reason = 'Runs, but only returns items this account is a member of (complete results need the role in the request bundle)'
        return [pscustomobject]$result
    }
    $result.Status = 'Ready'
    $result.Reason = if ($probe) { 'Test read succeeded' } else { 'Cmdlet available to this account' }
    return [pscustomobject]$result
}

function Test-ReadOnlyRequestScript {
    <#
      Parses a PowerShell script and lists every command it can call. A script is compliant when:
        * every literal command is Get-*, an allowed connect/disconnect, Invoke-MgGraphRequest
          with a literal -Method GET, or an allowed local file/formatting command;
        * dynamic invocations (& $name) only occur inside the guarded function Invoke-RequestRead;
        * no .NET web/process calls ([Net.WebClient], Invoke-RestMethod, Start-Process etc.).
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)
    $tokens = $null; $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $Path).Path, [ref]$tokens, [ref]$errors)
    $violations = [System.Collections.Generic.List[string]]::new()
    foreach ($e in $errors) { $violations.Add("Parse error line $($e.Extent.StartLineNumber): $($e.Message)") }

    $localFunctions = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) | ForEach-Object Name)
    $commands = [System.Collections.Generic.List[object]]::new()

    foreach ($c in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true)) {
        $name = $c.GetCommandName()
        $line = $c.Extent.StartLineNumber
        $parentFn = $c.Parent
        while ($parentFn -and $parentFn -isnot [System.Management.Automation.Language.FunctionDefinitionAst]) { $parentFn = $parentFn.Parent }
        $fnName = if ($parentFn) { $parentFn.Name } else { '' }

        if (-not $name) {
            if ($fnName -ne 'Invoke-RequestRead') { $violations.Add("Line ${line}: dynamic command invocation outside Invoke-RequestRead") }
            $commands.Add([pscustomobject]@{ Command = '(dynamic, guarded)'; Line = $line; Kind = 'TenantRead' })
            continue
        }
        $kind = $null
        if ($name -in $localFunctions) { $kind = 'LocalFunction' }
        elseif ($name -match '^Get-[A-Za-z0-9]+$') { $kind = 'Read' }
        elseif ($name -in $script:RequestConnectCommands) { $kind = 'Connect' }
        elseif ($name -in $script:RequestLocalCommands) { $kind = 'Local' }
        elseif ($name -eq 'Invoke-MgGraphRequest') {
            $kind = 'GraphGet'
            $methodOk = $false
            for ($i = 0; $i -lt $c.CommandElements.Count - 1; $i++) {
                $el = $c.CommandElements[$i]
                if ($el -is [System.Management.Automation.Language.CommandParameterAst] -and $el.ParameterName -eq 'Method') {
                    $val = $c.CommandElements[$i + 1]
                    if ($val -is [System.Management.Automation.Language.StringConstantExpressionAst] -and $val.Value -eq 'GET') { $methodOk = $true }
                }
            }
            if (-not $methodOk) { $violations.Add("Line ${line}: Invoke-MgGraphRequest without a literal -Method GET") }
        }
        else { $violations.Add("Line ${line}: command '$name' is not on the read-only request allow list") }
        $commands.Add([pscustomobject]@{ Command = $name; Line = $line; Kind = $kind })
    }

    $banned = 'Invoke-RestMethod|Invoke-WebRequest|Start-Process|Invoke-Expression|\bIEX\b|Net\.WebClient|HttpClient|Remove-Item|Set-(?!Content\b)[A-Z]|New-Mg|Update-Mg|Remove-Mg'
    foreach ($t in $tokens) {
        if ($t.Kind -in 'Comment', 'StringLiteral', 'StringExpandable', 'HereStringLiteral', 'HereStringExpandable') { continue }
        if ($t.Text -match $banned) { $violations.Add("Line $($t.Extent.StartLineNumber): banned token '$($t.Text)'") }
    }

    [pscustomobject]@{
        Path        = (Resolve-Path $Path).Path
        IsCompliant = ($violations.Count -eq 0)
        Violations  = @($violations | Select-Object -Unique)
        Commands    = @($commands | Group-Object Command | ForEach-Object {
                          [pscustomobject]@{ Command = $_.Name; Kind = $_.Group[0].Kind; Uses = $_.Count }
                      } | Sort-Object Kind, Command)
    }
}

Export-ModuleMember -Function Get-ReviewAccessCatalog, Get-ReviewCheckCommandText, Get-ReviewCheckAvailability, Test-ReadOnlyRequestScript
