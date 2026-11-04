<#
.SYNOPSIS
  Scans selected clients in small batches (default 3 at a time). Never scans every client at once.

.EXAMPLE
  # See clients, when each was last scanned and its score
  ./Invoke-HealthCheckScan.ps1 -ListClients

.EXAMPLE
  # Scan two named clients, two at a time, and build their reports
  ./Invoke-HealthCheckScan.ps1 -Client 'Contoso Dental','Fabrikam Law' -ThrottleLimit 2 -Report

.EXAMPLE
  # Scan the 3 clients whose last scan is oldest
  ./Invoke-HealthCheckScan.ps1 -Next 3

.EXAMPLE
  # Standalone test tenants added with Connect-TestTenant.ps1 (no GDAP)
  ./Invoke-HealthCheckScan.ps1 -Direct -ListClients
  ./Invoke-HealthCheckScan.ps1 -Direct -Client '*' -ThrottleLimit 2 -Report

.EXAMPLE
  # Nightly rolling job: keep taking the oldest-scanned clients, 3 at a time, for up to 120 minutes
  ./Invoke-HealthCheckScan.ps1 -Rolling -WindowMinutes 120
#>
[CmdletBinding(DefaultParameterSetName = 'Client')]
param(
    [Parameter(ParameterSetName = 'Client')][string[]]$Client,          # display names, wildcards allowed
    [Parameter(ParameterSetName = 'TenantId')][string[]]$TenantId,
    [Parameter(ParameterSetName = 'Next')][int]$Next,
    [Parameter(ParameterSetName = 'Rolling')][switch]$Rolling,
    [Parameter(ParameterSetName = 'Rolling')][int]$WindowMinutes,
    [Parameter(ParameterSetName = 'List')][switch]$ListClients,
    [ValidateRange(1, 5)][int]$ThrottleLimit,
    [switch]$Direct,                                                  # standalone tenants added with Connect-TestTenant.ps1
    [switch]$Report,
    [switch]$WhatIf,
    [string]$SettingsPath = (Join-Path $PSScriptRoot '../config/settings.json')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $root 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath
if (-not $ThrottleLimit) { $ThrottleLimit = [int]$settings.run.throttleLimit }
if (-not $ThrottleLimit) { $ThrottleLimit = 3 }

# Client list from active GDAP relationships, joined with each client's last scan.
$customers = if ($Direct) { @(Get-PhcDirectTenants -Settings $settings) }
             else { @(Get-PhcGdapCustomers -Settings $settings | Where-Object { $settings.run.excludeTenantIds -notcontains $_.tenantId }) }
$rows = foreach ($c in $customers) {
    $st = Get-PhcTenantState -Settings $settings -TenantId $c.tenantId
    [pscustomobject]@{ Name = $c.displayName; TenantId = $c.tenantId; LastScanUtc = $st.lastScanUtc; LastStatus = $st.lastStatus; Score = $st.lastScore; GdapEnds = $c.endDate }
}

if ($ListClients) { $rows | Sort-Object Name | Format-Table -AutoSize; return }

function Select-OldestFirst { param($Rows) $Rows | Sort-Object @{ e = { if ($_.LastScanUtc) { [datetime]$_.LastScanUtc } else { [datetime]::MinValue } } }, Name }

$targets = switch ($PSCmdlet.ParameterSetName) {
    'Client'   {
        if (-not $Client) { throw 'Name the clients to scan (-Client), or use -TenantId, -Next, -Rolling or -ListClients.' }
        $sel = foreach ($n in $Client) { $m = @($rows | Where-Object Name -like $n); if (-not $m) { Write-Warning "No $(if ($Direct) { 'direct' } else { 'GDAP' }) client matches '$n'" }; $m }
        @($sel | Sort-Object TenantId -Unique)
    }
    'TenantId' { @($rows | Where-Object { $TenantId -contains $_.TenantId }) }
    'Next'     { @(Select-OldestFirst $rows | Select-Object -First $Next) }
    'Rolling'  { @(Select-OldestFirst $rows) }
}
$targets = @($targets)   # one match must still be a list
if (-not $targets) { Write-Warning 'Nothing to scan.'; return }

if ($WhatIf) {
    Write-Host "Would scan $($targets.Count) client(s), $ThrottleLimit at a time:"
    $targets | Format-Table Name, TenantId, LastScanUtc -AutoSize
    return
}

$runId = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$deadline = if ($Rolling) { (Get-Date).AddMinutes($(if ($WindowMinutes) { $WindowMinutes } else { [int]$settings.run.nightlyWindowMinutes })) } else { [datetime]::MaxValue }
$tenantScript = Join-Path $PSScriptRoot 'Invoke-TenantScan.ps1'
$summaries = [System.Collections.Generic.List[object]]::new()

# Work through the targets one batch at a time. Each client runs in its own PowerShell process,
# so Exchange and Purview sessions never collide.
for ($i = 0; $i -lt $targets.Count; $i += $ThrottleLimit) {
    if ((Get-Date) -ge $deadline) { Write-Host "Window reached; $($targets.Count - $i) client(s) left for the next run."; break }
    $batch = $targets[$i..([math]::Min($i + $ThrottleLimit, $targets.Count) - 1)]
    Write-Host ("Batch {0}: {1}" -f ([int]($i / $ThrottleLimit) + 1), (($batch | ForEach-Object Name) -join ', '))
    $out = $batch | ForEach-Object -ThrottleLimit $ThrottleLimit -Parallel {
        $res = & pwsh -NoProfile -File $using:tenantScript -TenantId $_.TenantId -TenantName $_.Name -SettingsPath $using:SettingsPath 2>&1
        $line = @($res | Where-Object { "$_" -like 'PHC-RESULT:*' } | Select-Object -Last 1)
        if ($line) { ("$line" -replace '^PHC-RESULT:', '') | ConvertFrom-Json }
        else { [pscustomobject]@{ tenantId = $_.TenantId; name = $_.Name; status = 'Failed'; error = (($res | Select-Object -Last 3) -join ' ') } }
    }
    foreach ($o in $out) {
        $summaries.Add($o)
        Write-Host ("  {0,-35} {1,-9} score {2,-4} grade {3,-3} failing {4}" -f $o.name, $o.status, $o.score, $o.grade, $o.fail)
        if ($Report -and $o.status -ne 'Failed') {
            & (Join-Path $PSScriptRoot 'New-ClientReport.ps1') -TenantId $o.tenantId -SettingsPath $SettingsPath
        }
    }
}

$runDir = Join-Path $settings.run.dataRoot 'runs'
New-Item -ItemType Directory -Path $runDir -Force | Out-Null
$summaries | Select-Object name, tenantId, status, scanId, score, grade, fail, errors, error |
    Export-Csv -Path (Join-Path $runDir "$runId.csv") -NoTypeInformation
Write-Host "Run summary: $(Join-Path $runDir "$runId.csv")"
