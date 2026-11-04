<#
.SYNOPSIS
  Offline test of the DLP deep scan analysis on the Contoso sample (no tenant needed).
#>
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'New-SampleDlpData.ps1') | Out-Null
$m = Get-Content -Raw (Join-Path $PSScriptRoot 'output/dlp-sample/dlp-model.json') | ConvertFrom-Json -AsHashtable
$failures = 0
function Assert { param([bool]$Cond, [string]$Msg) if ($Cond) { Write-Host "  ok    $Msg" } else { Write-Host "  FAIL  $Msg" -ForegroundColor Red; $script:failures++ } }
$rule = { param($n) foreach ($p in $m.policies) { foreach ($r in $p.rules) { if ($r.name -eq $n) { return $r } } } }

Write-Host 'Rule logic'
$hv = & $rule 'High volume card numbers'
Assert ($hv.conditions.sits[0].minCount -eq 10 -and $hv.conditions.sits[0].confidence -eq 3) 'Sensitive type, count and confidence parsed from grouped conditions'
Assert ($hv.outcome -eq 'Block; override needs justification') 'Block with justified override recognized'
Assert ($hv.actions.alert.aggregated) 'Aggregated alert recognized'
Assert ((& $rule 'Card lists need manager approval').actions.approval) 'Manager approval recognized'
Assert ((& $rule 'Block USB copy of patient data').outcome -eq 'Device restrictions') 'Device restrictions recognized'
Assert ((& $rule 'Patient SSNs').actions.blockScope -eq 'people outside the organization') 'Block scope recognized'
Assert ((& $rule 'Many SSNs (notify)').shadowedBy -eq 'Patient SSNs') 'Redundant rule detected'

Write-Host 'Activity and noise'
$lv = & $rule 'Low volume card numbers'
Assert ($lv.activity.matches -eq 300 -and $lv.activity.falsePositives -eq 75) 'Matches and false positives counted per rule'
Assert (($lv.noise.flags.flag -join '|') -match 'One alert per match') 'Single-event alerts on a busy rule flagged'
Assert ((& $rule 'Patient SSNs').activity.overrideRate -eq 0.75) 'Override rate computed'
Assert ($hv.activity.justifications.Count -eq 2) 'Override justifications kept'
Assert ($lv.alerts.unassigned -eq 18 -and $lv.alerts.falsePositive -eq 14) 'Alerts linked to the rule and their handling counted'

Write-Host 'Coverage and custody'
Assert ($m.coverage['creditCard|Exchange'].state -eq 'Enforced') 'Card numbers enforced in Exchange'
Assert ($m.coverage['creditCard|OneDrive'].state -eq 'Missing') 'OneDrive gap found'
Assert ($m.coverage['ssn|Exchange'].state -eq 'AuditOnly') 'Test-mode policy counts as audit only'
Assert ($m.coverage['ssn|OneDrive'].partial) 'Location exclusion marked'
Assert ($m.coverage['ssn|Teams'].state -eq 'NotLicensed') 'Unlicensed location not scored as a gap'
$c = @{}; foreach ($x in $m.custody) { $c[$x.link] = $x }
Assert ($c['Detection'].status -eq 'Gap' -and ($c['Detection'].items -contains 'HIPAA Patient Data / Patient SSNs')) 'Silent rule breaks detection'
Assert ([bool]($c['User decision'].items -match 'no manager')) 'Approval without managers flagged'
Assert ($c['Escalation'].status -eq 'Complete') 'eDiscovery manager present'
Assert ($m.summary.high -gt 0 -and $m.recommendations[0].severity -eq 'High') 'Recommendations sorted by severity'

Write-Host 'Collector plumbing'
$od = [ordered]@{ errors = @() }
Invoke-PhcSection $od 'policies' { @(1, 2, 3) }
Invoke-PhcSection $od 'custody.x' { throw 'boom' }
Assert (@($od.policies).Count -eq 3) 'Section results land in an ordered scan object (not a copy)'
Assert (@($od.errors).Count -eq 1 -and $od.errors[0].message -eq 'boom') 'Section errors land in an ordered scan object'

if ($failures) { Write-Host "$failures check(s) failed" -ForegroundColor Red; exit 1 } else { Write-Host 'All DLP checks passed' }
