# ToolkitVersion: 2.13
<#
  Phase: Purview  -  Data Lifecycle & Records Management: retention policies/rules (incl. Teams, Viva Engage,
  Copilot via app retention), retention labels, adaptive scopes, file plan descriptors, event-based retention.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'Lifecycle'

# Per-policy reads with -DistributionDetail (accurate distribution status)
Invoke-ReviewDistributionCollection -Area $area -Name 'RetentionPolicies' -Command 'Get-RetentionCompliancePolicy' `
    -ListParameters @{ RetentionRuleTypes = $true }
Invoke-ReviewCollection -Area $area -Name 'RetentionRules'       -Command 'Get-RetentionComplianceRule' -JsonDepth 8

Invoke-ReviewDistributionCollection -Area $area -Name 'AppRetentionPolicies' -Command 'Get-AppRetentionCompliancePolicy'
Invoke-ReviewCollection -Area $area -Name 'AppRetentionRules'    -Command 'Get-AppRetentionComplianceRule' -JsonDepth 8

Invoke-ReviewCollection -Area $area -Name 'RetentionLabels'      -Command 'Get-ComplianceTag' -JsonDepth 8
Invoke-ReviewCollection -Area $area -Name 'AdaptiveScopes'       -Command 'Get-AdaptiveScope' -JsonDepth 8

# File plan descriptors
foreach ($fp in 'Authority', 'Category', 'Citation', 'Department', 'ReferenceId', 'SubCategory') {
    Invoke-ReviewCollection -Area $area -Name "FilePlan$fp" -Command "Get-FilePlanProperty$fp"
}

# Event-based retention
Invoke-ReviewCollection -Area $area -Name 'RetentionEventTypes'  -Command 'Get-ComplianceRetentionEventType'
Invoke-ReviewCollection -Area $area -Name 'RetentionEvents'      -Command 'Get-ComplianceRetentionEvent'
