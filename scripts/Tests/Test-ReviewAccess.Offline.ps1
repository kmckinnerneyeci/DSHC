#Requires -Version 7.2
# ToolkitVersion: 2.18
<#
    Offline tests for the access preflight and read-only review requests. No tenant connection.
    Run:  pwsh -NoProfile -File .\scripts\Tests\Test-ReviewAccess.Offline.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Import-Module (Join-Path $root 'PurviewReview.Access.psm1') -Force

$script:failures = 0
$script:passes = 0
function Assert([bool]$Condition, [string]$Name) {
    if ($Condition) { $script:passes++; Write-Host "  PASS  $Name" -ForegroundColor Green }
    else { $script:failures++; Write-Host "  FAIL  $Name" -ForegroundColor Red }
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("rr-offline-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null

try {
    Write-Host 'Catalog'
    $catalog = Get-ReviewAccessCatalog
    Assert ($catalog.checks.Count -ge 40) "catalog loads ($($catalog.checks.Count) checks)"
    Assert (-not ($catalog.checks | Where-Object { $_.dataClass -eq 'Activity' -and $_.requestable -and -not $_.activityExplorer })) 'only counts-only Activity explorer checks are requestable'
    Assert (-not ($catalog.checks | Where-Object { $_.requestable -and $_.workload -ne 'Graph' -and $_.command -notmatch '^(Get-|Export-ActivityExplorerData$)' })) 'every requestable cmdlet check is read-only'

    Write-Host 'Script parsing'
    $parseErrors = foreach ($f in Get-ChildItem $root -Recurse -Include *.ps1, *.psm1) {
        $e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$null, [ref]$e)
        if ($e) { "$($f.Name): $($e[0].Message)" }
    }
    Assert (-not $parseErrors) "all toolkit scripts parse $(if ($parseErrors) { $parseErrors -join '; ' })"

    Write-Host 'Availability evaluation'
    $check = { param($id) $catalog.checks | Where-Object id -eq $id }
    $dlp = & $check 'DLP-Policies'
    $session = @{
        Workloads     = @{ Purview = @{ Connected = $true }; Graph = @{ Connected = $true }; Exchange = @{ Connected = $false; Error = 'sign-in cancelled' } }
        Commands      = @{ Purview = @{ $dlp.command = @('Identity', 'DistributionDetail') } }
        Probes        = @{}
        GrantedScopes = @('Directory.Read.All')
    }
    Assert ((Get-ReviewCheckAvailability -Check $dlp -Session $session).Status -eq 'Ready') 'cmdlet with required parameter -> Ready'
    $session.Commands.Purview[$dlp.command] = @('Identity')
    $r = Get-ReviewCheckAvailability -Check $dlp -Session $session
    Assert ($dlp.requiredParameters.Count -eq 0 -or $r.Status -eq 'Partial') 'missing required parameter -> Partial'
    $session.Commands.Purview = @{}
    Assert ((Get-ReviewCheckAvailability -Check $dlp -Session $session).Status -eq 'NotAvailable') 'cmdlet not exposed -> NotAvailable'
    $session.Commands.Purview = @{ $dlp.command = @('Identity', 'DistributionDetail') }
    $session.Probes[$dlp.id] = @{ Ok = $false; Message = 'A server side error has occurred because of which the operation could not be completed.'; ServiceError = $true }
    $r = Get-ReviewCheckAvailability -Check $dlp -Session $session
    Assert ($r.Status -eq 'Partial' -and $r.Reason -like 'Service error:*') 'service error on probe -> Partial, not a permissions gap'
    $session.Probes.Remove($dlp.id)
    $session.Commands.Purview = @{}
    $exo = $catalog.checks | Where-Object workload -eq 'Exchange' | Select-Object -First 1
    $r = Get-ReviewCheckAvailability -Check $exo -Session $session
    Assert ($r.Status -eq 'NotChecked' -and $r.Reason -match 'cancelled') 'workload not connected -> NotChecked with reason'
    $g = $catalog.checks | Where-Object { $_.workload -eq 'Graph' -and -not $_.forEach } | Select-Object -First 1
    $session.Probes[$g.id] = @{ Ok = $false; Message = '403 Forbidden' }
    Assert ((Get-ReviewCheckAvailability -Check $g -Session $session).Status -eq 'NotAvailable') 'Graph failed probe -> NotAvailable'
    $session.Probes[$g.id] = @{ Ok = $true; Message = '' }
    Assert ((Get-ReviewCheckAvailability -Check $g -Session $session).Status -eq 'Ready') 'Graph good probe -> Ready'
    $vl = $catalog.checks | Where-Object visibilityLimited | Select-Object -First 1
    if ($vl) {
        $session.Workloads[$vl.workload] = @{ Connected = $true }
        $session.Commands[$vl.workload] = @{ $vl.command = @($vl.requiredParameters) }
        Assert ((Get-ReviewCheckAvailability -Check $vl -Session $session).Status -eq 'Partial') 'visibility-limited check -> Partial'
    }

    Write-Host 'Read-only verifier (negative cases)'
    $bad = @{
        'Set-Label'           = 'Set-Label -Identity x -Priority 1'
        'Graph POST'          = "Invoke-MgGraphRequest -Method POST -Uri '/v1.0/users'"
        'Graph variable verb' = "`$m = 'PATCH'; Invoke-MgGraphRequest -Method `$m -Uri '/v1.0/users'"
        'dynamic invocation'  = "`$c = 'Remove-Mailbox'; & `$c -Identity x"
        'New-DlpCompliance'   = 'New-DlpCompliancePolicy -Name x'
        'Invoke-Expression'   = "Invoke-Expression 'Remove-Label x'"
    }
    foreach ($k in $bad.Keys) {
        $p = Join-Path $tmp "bad-$($k -replace '\W', '').ps1"
        Set-Content -Path $p -Value $bad[$k]
        Assert (-not (Test-ReadOnlyRequestScript -Path $p).IsCompliant) "rejects $k"
    }
    $good = Join-Path $tmp 'good.ps1'
    Set-Content -Path $good -Value "Get-Label | Select-Object Name`nInvoke-MgGraphRequest -Method GET -Uri '/v1.0/organization'"
    Assert ((Test-ReadOnlyRequestScript -Path $good).IsCompliant) 'accepts Get-* and Graph GET'

    Write-Host 'Request generation'
    $gen = Join-Path $root 'New-ReadOnlyReviewRequest.ps1'
    $idx = @(& $gen -All -IncludeOptional -TenantLabel Contoso -OutputRoot (Join-Path $tmp 'all') 6>$null)
    Assert ($idx.Count -eq @($catalog.roleBundles).Count) "one package per role bundle ($($idx.Count))"
    foreach ($i in $idx) {
        $s = Join-Path $i.Folder 'Invoke-ReadOnlyReviewRequest.ps1'
        Assert ((Test-ReadOnlyRequestScript -Path $s).IsCompliant) "$($i.RequestId) passes read-only verification"
        Assert ((Get-FileHash $s -Algorithm SHA256).Hash -eq $i.Sha256) "$($i.RequestId) hash matches"
        Assert ((Test-Path (Join-Path $i.Folder 'README.md')) -and (Test-Path (Join-Path $i.Folder 'COVER-NOTE.md'))) "$($i.RequestId) has README and cover note"
        Assert (-not (Select-String -Path $s -Pattern '__[A-Z_]+__' -Quiet)) "$($i.RequestId) has no unreplaced placeholders"
    }
    $listOut = & pwsh -NoProfile -File (Join-Path $idx[0].Folder 'Invoke-ReadOnlyReviewRequest.ps1') -ListOnly 2>&1 | Out-String
    Assert ($LASTEXITCODE -eq 0 -and $listOut -match 'nothing was connected') '-ListOnly runs without connecting'

    # Preflight-driven generation: only gaps are requested
    $pf = @{ Checks = @(
            @{ Id = 'DLP-Policies'; Status = 'Ready' }
            @{ Id = 'eDiscovery-StandardCases'; Status = 'Partial' }
            @{ Id = 'Audit-ActivityExplorerSummary'; Status = 'NotAvailable' }) }
    $pfPath = Join-Path $tmp 'access-preflight.json'
    $pf | ConvertTo-Json -Depth 4 | Set-Content $pfPath
    $idx2 = @(& $gen -PreflightPath $pfPath -TenantLabel Contoso -OutputRoot (Join-Path $tmp 'pf') 6>$null)
    $json = ($idx2 | ForEach-Object { Get-Content (Join-Path $_.Folder 'Invoke-ReadOnlyReviewRequest.ps1') -Raw }) -join "`n"
    Assert ($json -match 'eDiscovery-StandardCases' -and $json -match 'Audit-ActivityExplorerSummary' -and $json -notmatch '"DLP-Policies"') 'preflight input requests only the gaps'

    Write-Host 'Pseudonymisation'
    $ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $idx[0].Folder 'Invoke-ReadOnlyReviewRequest.ps1'), [ref]$null, [ref]$null)
    foreach ($fn in $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $args[0].Name -in 'Get-PseudoToken', 'Protect-Text', 'Protect-Name', 'Protect-Node' }, $true)) {
        . ([scriptblock]::Create($fn.Extent.Text))
    }
    foreach ($a in $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.AssignmentStatementAst] -and $args[0].Left.Extent.Text -match '^\$(script:Pseudo(Key|Map)|EmailPattern|SitePattern|KeepTokens)$' }, $false)) {
        . ([scriptblock]::Create($a.Extent.Text))
    }
    $KeepIdentities = $false; $KeepSiteUrls = $false
    $t = Protect-Text 'Owner jane.doe@contoso.com and guest bob_fabrikam.com#EXT#@contoso.onmicrosoft.com on https://contoso.sharepoint.com/sites/Finance-Board'
    Assert ($t -notmatch 'jane\.doe|bob_fabrikam|Finance-Board') "emails, guest UPNs and site paths replaced ($t)"
    Assert ($t -match 'user-[0-9a-f]{8}@contoso\.com' -and $t -match 'contoso\.sharepoint\.com/sites/site-[0-9a-f]{8}') 'domain and host kept'
    Assert ((Protect-Text 'jane.doe@contoso.com') -eq (Protect-Text 'JANE.DOE@contoso.com')) 'tokens are stable and case-insensitive within a run'
    $n = Protect-Node ([ordered]@{ Name = 'Org Admins'; Members = @('Jane Doe', 'All', 'x@contoso.com'); Mode = 'Enforce' }) @('Members')
    Assert ($n.Members[0] -match '^id-[0-9a-f]{8}$' -and $n.Members[1] -eq 'All' -and $n.Members[2] -match '^user-' -and $n.Mode -eq 'Enforce') 'hashProperties pseudonymised, keywords kept'
    Assert ($script:PseudoMap.Count -ge 4) 'lookup table records originals locally'

    Write-Host 'Activity summaries (counts and names only)'
    Import-Module (Join-Path $root 'PurviewReview.Common.psm1') -Force
    $ae = @(
        [pscustomobject]@{ Activity = 'DLPRuleMatch'; Workload = 'Exchange'; User = 'jane.doe@contoso.com'; FilePath = 'secret.docx'; PolicyName = 'BL-Email'; RuleName = 'External PII'
            SensitiveInfoTypeData = @([pscustomobject]@{ SensitiveInfoTypeName = 'Credit Card Number'; Count = 3 }); SensitivityLabel = 'Confidential' },
        [pscustomobject]@{ Activity = 'DLPRuleMatch'; Workload = 'Exchange'; User = 'bob@contoso.com'; PolicyName = 'BL-Email'; RuleName = 'External PII'
            SensitiveInfoTypeData = '[{"SensitiveInfoTypeName":"Credit Card Number"},{"SensitiveInfoTypeName":"ABA Routing Number"}]' }
    )
    $ds = @(ConvertTo-DetectionSummary -Records $ae)
    $rule = $ds | Where-Object { $_.Kind -eq 'Rule' }
    Assert ($rule.Name -eq 'External PII' -and $rule.Policy -eq 'BL-Email' -and $rule.Events -eq 2) 'rule matches counted with their policy'
    Assert ((($ds | Where-Object { $_.Kind -eq 'SensitiveInfoType' -and $_.Name -eq 'Credit Card Number' }).Events) -eq 2) 'classifier names read from objects and JSON text'
    $dsText = $ds | ConvertTo-Json -Depth 5
    Assert ($dsText -notmatch 'contoso|secret\.docx') 'detection summary carries no users or file names'
    $cpRec = [pscustomobject]@{ UserIds = 'jane.doe@contoso.com'; AuditData = (@{ CopilotEventData = @{ AppHost = 'Word'
        Messages = @(@{ Id = '1'; isPrompt = $true; JailbreakDetected = $true }); AccessedResources = @(@{ Name = 'Board plan.docx'; SensitivityLabelId = 'abc'; PolicyDetails = @(@{ PolicyId = 'p' }) })
        AISystemPlugin = @(@{ Id = 'BingWebSearch' }) } } | ConvertTo-Json -Depth 10) }
    $cs = ConvertTo-CopilotAuditSummary -Records @($cpRec, $cpRec) -Days 7
    Assert ($cs.Records -eq 2 -and $cs.WithSensitivityLabel -eq 2 -and $cs.JailbreakDetected -eq 2 -and $cs.WebSearch -eq 2 -and $cs.WithPolicyDetails -eq 2) 'Copilot summary counts'
    Assert (($cs.AppHosts | Where-Object Name -eq 'Word').Count -eq 2 -and 'AccessedResources' -in $cs.FieldsPresent) 'Copilot summary hosts and field names'
    Assert (($cs | ConvertTo-Json -Depth 5) -notmatch 'contoso|Board plan') 'Copilot summary carries no users or file names'
    Assert ((ConvertTo-CopilotAuditSummary -Records @() -Days 7).Records -eq 0) 'empty Copilot sample'

    Write-Host 'Version stamps'
    $stale = Get-ChildItem $root -Recurse -Include *.ps1, *.psm1 | Where-Object {
        -not (Select-String -Path $_.FullName -Pattern '^# ToolkitVersion: 2\.18$' -Quiet)
    }
    Assert (-not $stale) "every script carries ToolkitVersion 2.18 $(($stale.Name) -join ', ')"
}
finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host ("{0} passed, {1} failed" -f $script:passes, $script:failures) -ForegroundColor ($script:failures ? 'Red' : 'Green')
exit $script:failures
