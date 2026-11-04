<#
.SYNOPSIS
  Offline test: builds the sample client, then checks findings, scan comparison, history and the report.
  Run before changing rules or thresholds. Needs PowerShell 7 and Node (docx package) only.
#>
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
& (Join-Path $here 'New-SampleData.ps1') | Out-Null
Import-Module (Join-Path (Split-Path -Parent $here) 'src/PurviewHealthCheck.psm1') -Force
$dataDir = Join-Path $here 'output/data/7c1e5a2b-0d4f-4b8e-9a61-2f3c8d9e1a47'
$r = ConvertFrom-PhcJsonFile (Join-Path $dataDir '20261102-020000/results.json')
$h = @(ConvertFrom-PhcJsonFile (Join-Path $dataDir 'history.json'))
$failures = 0
function Assert { param([bool]$Cond, [string]$Msg) if ($Cond) { Write-Host "  ok    $Msg" } else { Write-Host "  FAIL  $Msg" -ForegroundColor Red; $script:failures++ } }
$f = @{}; foreach ($x in $r.findings) { $f[$x.id] = $x }

Write-Host 'Findings'
Assert ($f['PRIV-03'].status -eq 'Fail') 'Guest with SharePoint Administrator is flagged (PRIV-03)'
Assert ($f['PRIV-01'].instances[0].detail -like '5 holders*') 'Global Admin count includes members of role-assignable groups (PRIV-01)'
Assert (@($f['PRIV-05'].instances | ForEach-Object { $_['item'] }) -notcontains 'breakglass@contosodental.onmicrosoft.com') 'Break-glass account excluded from daily-use check (PRIV-05)'
Assert ($f['PRIV-07'].instances[0].detail -like '*office.manager*') 'Non-admin owner of privileged group is flagged (PRIV-07)'
Assert ($f['DLP-02'].status -eq 'Fail') 'DLP policy in test mode 232 days is flagged (DLP-02)'
Assert (@($f['DLP-03'].instances | ForEach-Object { $_['item'] }) -contains 'OneDrive accounts') 'OneDrive gap after location removal is flagged (DLP-03)'
Assert ($f['IP-06'].status -eq 'NotLicensed') 'Auto-labeling not scored without the license (IP-06)'
Assert ($f['AI-01'].status -eq 'Fail') 'Copilot without Copilot DLP is flagged (AI-01)'
Assert ($f['SHR-02'].status -eq 'Warn') 'Org-wide default link is a warning, not a failure (SHR-02)'
Assert ($f['SHR-10'].instances[0].detail -like '3 Anyone links*') 'Anyone links counted from the audit log (SHR-10)'
Assert ($f['SHR-11'].status -eq 'NotApplicable') 'Deep-scan finding not scored without a deep scan (SHR-11)'
Assert ($r.grade -eq 'D' -and $r.score -eq 44) "Score and grade stable (got $($r.score) $($r.grade))"

Write-Host 'Scan comparison and history'
$diff = @($h | Where-Object source -eq 'ScanDiff')
Assert ([bool]($diff | Where-Object { $_.operation -like '*Removed' -and $_.object -eq 'Teams chats - keep 1 year' })) 'Deleted retention policy detected'
Assert ([bool]($diff | Where-Object { $_.object -eq 'U.S. Financial Data' -and ($_.fields.field -contains 'OneDriveLocation') })) 'DLP location change detected field by field'
Assert ([bool]($diff | Where-Object { $_.operation -like '*Added' -and $_.object -like 'Global Administrator - eve*' })) 'New Global Admin assignment detected'
Assert (-not ($diff | Where-Object { $_.recordType -eq 'SharePointTenantSettings' -and $_.operation -notlike '*Changed' })) 'Tenant settings compared as one item, not added/removed'
Assert ([bool]($h | Where-Object { $_.byMsp -and $_.operation -eq 'Remove-RetentionCompliancePolicy' })) 'MSP technician change tagged'

Write-Host 'Report'
$cfg = Join-Path $here 'output/config/settings.json'
$out = & node (Join-Path (Split-Path -Parent $here) 'report/generate-report.js') --tenant-dir $dataDir --settings $cfg
Assert ($LASTEXITCODE -eq 0 -and (Test-Path $out) -and (Get-Item $out).Length -gt 20000) "Report generated: $out"

if ($failures) { Write-Host "$failures check(s) failed" -ForegroundColor Red; exit 1 } else { Write-Host 'All checks passed' }
