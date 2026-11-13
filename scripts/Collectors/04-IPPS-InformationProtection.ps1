# ToolkitVersion: 2.11
<#
  Phase: Purview  -  Information Protection: sensitivity labels, label policies, auto-labeling, tenant policy config.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'InfoProtection'

# Labels with expanded encryption / marking / scope settings
Invoke-ReviewCollection -Area $area -Name 'SensitivityLabels'  -Command 'Get-Label' -JsonDepth 8 `
    -Parameters @{ IncludeDetailedLabelActions = $true }

# Label publishing policies (scope, default label, mandatory labeling, justification settings)
Invoke-ReviewCollection -Area $area -Name 'LabelPolicies'      -Command 'Get-LabelPolicy' -JsonDepth 8

# Service-side auto-labeling policies (mode = simulation vs enforced) and their rules
Invoke-ReviewCollection -Area $area -Name 'AutoLabelPolicies'  -Command 'Get-AutoSensitivityLabelPolicy' -JsonDepth 8 `
    -Parameters @{ IncludeTestModeResults = $true }
Invoke-ReviewCollection -Area $area -Name 'AutoLabelRules'     -Command 'Get-AutoSensitivityLabelRule' -JsonDepth 8

# Tenant-wide Purview policy config (includes Endpoint DLP global settings, file path exclusions, etc.)
Invoke-ReviewCollection -Area $area -Name 'PolicyConfig'       -Command 'Get-PolicyConfig' -JsonDepth 8
