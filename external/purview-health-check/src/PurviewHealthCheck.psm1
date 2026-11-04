# Purview, Privileged Access and Oversharing Health Check engine.
foreach ($f in 'Common', 'Graph', 'Auth', 'Collect-Access', 'Collect-Purview', 'Collect-SharePoint', 'Collect-History', 'Diff', 'Evaluate', 'Collect-Dlp', 'Analyze-Dlp') {
    . (Join-Path $PSScriptRoot "$f.ps1")
}

function Get-PhcSettings {
    <# Loads settings.json plus license-map.json and findings.json from the same config folder. #>
    param([Parameter(Mandatory)][string]$Path)
    $settings = ConvertFrom-PhcJsonFile $Path
    $dir = Split-Path -Parent (Resolve-Path $Path)
    $settings.licenseMap = ConvertFrom-PhcJsonFile (Join-Path $dir 'license-map.json')
    $settings.findingsConfig = ConvertFrom-PhcJsonFile (Join-Path $dir 'findings.json')
    foreach ($pair in @(@('dlpConfig', 'dlp.json'), @('dlpBaselines', 'dlp-baselines.json'))) {
        $f = Join-Path $dir $pair[1]
        if (-not (Test-Path $f)) { $f = Join-Path $PSScriptRoot "../config/$($pair[1])" }   # fall back to the shipped copy
        if (Test-Path $f) { $settings[$pair[0]] = ConvertFrom-PhcJsonFile $f }
    }
    if (-not [System.IO.Path]::IsPathRooted($settings.run.dataRoot)) {
        $settings.run.dataRoot = [System.IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $dir) $settings.run.dataRoot))
    }
    return $settings
}

function Get-PhcTenantState {
    param($Settings, [string]$TenantId)
    $p = Join-Path $Settings.run.dataRoot "$TenantId/state.json"
    if (Test-Path $p) { return ConvertFrom-PhcJsonFile $p }
    return [ordered]@{ tenantId = $TenantId; lastScanId = $null; lastScanUtc = $null; lastHistoryEndUtc = $null; pendingAuditQuery = $null }
}

function Save-PhcTenantState {
    param($Settings, $State)
    Save-PhcJson -Object $State -Path (Join-Path $Settings.run.dataRoot "$($State.tenantId)/state.json")
}

function Invoke-PhcTenantScan {
    <#
      Full pipeline for ONE tenant: collect -> evaluate -> compare with previous scan -> merge history -> save.
      Writes data/<tenantId>/<scanId>/scan.json and results.json, and updates history.json and state.json.
    #>
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][string]$TenantId, [string]$TenantName)
    $scanId = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
    $dir = Join-Path $Settings.run.dataRoot "$TenantId/$scanId"
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $script:PhcLogFile = Join-Path $dir 'scan.log'
    Write-PhcLog "Scan $scanId for $TenantName ($TenantId)"

    $state = Get-PhcTenantState -Settings $Settings -TenantId $TenantId
    $direct = Get-PhcDirectTenant -Settings $Settings -TenantId $TenantId
    $scan = [ordered]@{
        schemaVersion = 1
        scanId    = $scanId
        scannedAt = (Get-Date).ToUniversalTime().ToString('o')
        tenant    = [ordered]@{ id = $TenantId; name = $TenantName; access = $(if (Get-PhcStandaloneTenant -TenantId $TenantId) { 'Standalone' } elseif ($direct) { 'Direct' } else { 'GDAP' }); directUpn = $direct.upn }
        status    = 'Completed'
        errors    = @()
        licensing = $null
        inventory = [ordered]@{}
    }

    $steps = [ordered]@{
        Tenant     = { Invoke-PhcCollectTenant -Settings $Settings -Scan $scan }
        Access     = { if ($Settings.collect.access) { Invoke-PhcCollectAccess -Settings $Settings -Scan $scan } }
        Exchange   = { if ($Settings.collect.exchange) { Invoke-PhcCollectExchange -Settings $Settings -Scan $scan } }
        Purview    = { if ($Settings.collect.purview) { Invoke-PhcCollectPurview -Settings $Settings -Scan $scan } }
        SharePoint = { if ($Settings.collect.sharePoint) { Invoke-PhcCollectSharePoint -Settings $Settings -Scan $scan } }
        History    = { if ($Settings.collect.history) { Invoke-PhcCollectHistory -Settings $Settings -Scan $scan -State $state } }
    }
    foreach ($k in $steps.Keys) {
        Write-PhcLog "Collecting $k"
        try { & $steps[$k] }
        catch {
            # A whole connection failed (for example no GDAP role for that workload).
            $scan.errors += [ordered]@{ section = "step:$k"; message = $_.Exception.Message }
            Write-PhcLog "$k failed: $($_.Exception.Message)" 'ERROR'
            if ($k -eq 'Tenant') { $scan.status = 'Failed'; break }
        }
    }
    if ($scan.status -ne 'Failed' -and @($scan.errors).Count) { $scan.status = 'Partial' }
    Save-PhcJson -Object $scan -Path (Join-Path $dir 'scan.json')

    if ($scan.status -eq 'Failed') { Save-PhcTenantState $Settings $state; return [ordered]@{ tenantId = $TenantId; name = $TenantName; status = 'Failed'; scanId = $scanId; error = $scan.errors[0].message } }

    Complete-PhcTenantResults -Settings $Settings -Scan (ConvertFrom-PhcJsonFile (Join-Path $dir 'scan.json')) -State $state -ScanDir $dir
}

function Complete-PhcTenantResults {
    <# Offline half of the pipeline: diff against the previous scan, merge history, evaluate, save. #>
    param($Settings, $Scan, $State, [string]$ScanDir)
    $tenantDir = Split-Path -Parent $ScanDir
    $newEvents = @($Scan.history.events)

    if ($State.lastScanId -and (Test-Path (Join-Path $tenantDir "$($State.lastScanId)/scan.json"))) {
        $prev = ConvertFrom-PhcJsonFile (Join-Path $tenantDir "$($State.lastScanId)/scan.json")
        $newEvents += @(Compare-PhcScan -Previous $prev -Current $Scan -Settings $Settings)
    }
    $history = Update-PhcHistoryStore -Path (Join-Path $tenantDir 'history.json') -NewEvents $newEvents -Settings $Settings
    $results = Invoke-PhcEvaluationForScan -Settings $Settings -Scan $Scan -TenantDir $tenantDir -History $history
    $results.previousScanId = $State.lastScanId
    Save-PhcJson -Object $results -Path (Join-Path $ScanDir 'results.json')

    $State.lastScanId = $Scan.scanId
    $State.lastScanUtc = $Scan.scannedAt
    $State.lastStatus = $Scan.status
    $State.lastScore = $results.score
    $State.tenantName = $Scan.tenant.name
    Save-PhcTenantState $Settings $State

    [ordered]@{ tenantId = $Scan.tenant.id; name = $Scan.tenant.name; status = $Scan.status; scanId = $Scan.scanId; score = $results.score; grade = $results.grade; fail = $results.counts.fail; errors = @($Scan.errors).Count }
}

function Invoke-PhcEvaluationForScan {
    param($Settings, $Scan, [string]$TenantDir, $History)
    # Attach the latest client-approved deep scan, if one exists and is recent enough.
    $deep = Join-Path $TenantDir 'deepscan.json'
    if (Test-Path $deep) {
        $d = ConvertFrom-PhcJsonFile $deep
        $age = Get-PhcAgeDays $d.scannedAt
        if ($null -ne $age -and $age -le [int]$Settings.deepScan.maxAgeDays) { $Scan.deepScan = $d }
    }
    $historyOk = $Settings.collect.history -and -not ($Scan.errors | Where-Object { $_.section -eq 'step:History' })
    $results = Invoke-PhcEvaluation -Scan $Scan -FindingsConfig $Settings.findingsConfig -Settings $Settings `
        -History $(if ($historyOk) { @($History) } else { $null }) `
        -Now ([datetime]::Parse($Scan.scannedAt, $null, 'RoundtripKind').ToUniversalTime())
    $results.scanId = $Scan.scanId
    $results.deepScanAt = $Scan.deepScan.scannedAt
    return $results
}

function Invoke-PhcReevaluate {
    <# Re-scores a tenant's latest scan without touching the tenant: after a deep scan or a threshold change. #>
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][string]$TenantId)
    $state = Get-PhcTenantState -Settings $Settings -TenantId $TenantId
    if (-not $state.lastScanId) { throw "No scan yet for $TenantId" }
    $tenantDir = Join-Path $Settings.run.dataRoot $TenantId
    $scanDir = Join-Path $tenantDir $state.lastScanId
    $scan = ConvertFrom-PhcJsonFile (Join-Path $scanDir 'scan.json')
    $history = if (Test-Path (Join-Path $tenantDir 'history.json')) { @(ConvertFrom-PhcJsonFile (Join-Path $tenantDir 'history.json')) } else { @() }
    $old = if (Test-Path (Join-Path $scanDir 'results.json')) { ConvertFrom-PhcJsonFile (Join-Path $scanDir 'results.json') } else { @{} }
    $results = Invoke-PhcEvaluationForScan -Settings $Settings -Scan $scan -TenantDir $tenantDir -History $history
    $results.previousScanId = $old.previousScanId
    Save-PhcJson -Object $results -Path (Join-Path $scanDir 'results.json')
    $state.lastScore = $results.score
    Save-PhcTenantState $Settings $state
    return $results
}

function Invoke-PhcDlpScan {
    <#
      DLP deep scan for ONE tenant: collect -> analyze -> save under data/<tenantId>/dlp/<scanId>/.
      Writes dlp-raw.json (what was collected) and dlp-model.json (what the web app draws), and dlp/latest.json.
    #>
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][string]$TenantId, [string]$TenantName, [string]$Baseline = 'general-us', [int]$Days)
    if (-not $Days) { $Days = [int]$Settings.dlpConfig.activityDays }
    $scanId = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
    $dir = Join-Path $Settings.run.dataRoot "$TenantId/dlp/$scanId"
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $script:PhcLogFile = Join-Path $dir 'dlp.log'
    Write-PhcLog "DLP scan $scanId for $TenantName ($TenantId), baseline $Baseline, $Days days"
    $direct = Get-PhcDirectTenant -Settings $Settings -TenantId $TenantId
    $raw = [ordered]@{
        schemaVersion = 1; kind = 'dlp'; scanId = $scanId; scannedAt = (Get-Date).ToUniversalTime().ToString('o'); baseline = $Baseline; days = $Days
        tenant = [ordered]@{ id = $TenantId; name = $TenantName; directUpn = $direct.upn }
        errors = @(); licensing = $null; policies = $null; alerts = $null; users = $null
        activity = [ordered]@{ source = $null; events = @() }
        custody = [ordered]@{ ualEnabled = $null }
    }
    # Audit status from the latest health check, when there is one.
    $state = Get-PhcTenantState -Settings $Settings -TenantId $TenantId
    if ($state.lastScanId) {
        $hc = Join-Path $Settings.run.dataRoot "$TenantId/$($state.lastScanId)/scan.json"
        if (Test-Path $hc) { $h = ConvertFrom-PhcJsonFile $hc; if ($h.inventory.audit.config) { $raw.custody.ualEnabled = [bool]$h.inventory.audit.config.unifiedAuditLogIngestionEnabled } }
    }
    $status = 'Completed'
    try { Invoke-PhcCollectDlp -Settings $Settings -Scan $raw -DlpConfig $Settings.dlpConfig }
    catch { $raw.errors += [ordered]@{ section = 'collect'; message = $_.Exception.Message }; Write-PhcLog "DLP collection failed: $($_.Exception.Message)" 'ERROR'; $status = 'Failed' }
    if ($status -ne 'Failed' -and @($raw.errors).Count) { $status = 'Partial' }
    Save-PhcJson -Object $raw -Path (Join-Path $dir 'dlp-raw.json')
    if ($null -eq $raw.policies) { return [ordered]@{ tenantId = $TenantId; name = $TenantName; status = 'Failed'; scanId = $scanId; error = $(if (@($raw.errors).Count) { "$((@($raw.errors)[0]).section): $((@($raw.errors)[0]).message)" } else { 'No DLP policies were collected; see dlp.log' }) } }

    $model = Invoke-PhcDlpAnalysis -Raw (ConvertFrom-PhcJsonFile (Join-Path $dir 'dlp-raw.json')) -DlpConfig $Settings.dlpConfig -Baselines $Settings.dlpBaselines -BaselineKey $Baseline
    $model.status = $status
    Save-PhcJson -Object $model -Path (Join-Path $dir 'dlp-model.json')
    $latest = [ordered]@{ scanId = $scanId; scannedAt = $raw.scannedAt; baseline = $model.baseline.name; status = $status; summary = $model.summary }
    Save-PhcJson -Object $latest -Path (Join-Path $Settings.run.dataRoot "$TenantId/dlp/latest.json")
    [ordered]@{ tenantId = $TenantId; name = $TenantName; status = $status; scanId = $scanId; summary = $model.summary; errors = @($raw.errors).Count }
}

Export-ModuleMember -Function *-Phc*
