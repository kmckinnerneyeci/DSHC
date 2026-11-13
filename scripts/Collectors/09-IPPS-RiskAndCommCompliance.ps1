# ToolkitVersion: 2.13
<#
  Phase: Purview  -  Insider Risk Management, Communication Compliance, Information Barriers,
  DSPM for AI collection policies.
  NOTE: Insider Risk and Communication Compliance policies are only returned to members of their
  respective Purview role groups; an empty result may mean "not visible" rather than "not configured".
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'Risk'

Invoke-ReviewCollection -Area $area -Name 'InsiderRiskPolicies'       -Command 'Get-InsiderRiskPolicy' -JsonDepth 8

Invoke-ReviewCollection -Area $area -Name 'CommCompliancePolicies'    -Command 'Get-SupervisoryReviewPolicyV2' -JsonDepth 8
Invoke-ReviewCollection -Area $area -Name 'CommComplianceRules'       -Command 'Get-SupervisoryReviewRule' -JsonDepth 8

Invoke-ReviewCollection -Area $area -Name 'InfoBarrierPolicies'       -Command 'Get-InformationBarrierPolicy'
Invoke-ReviewCollection -Area $area -Name 'OrgSegments'               -Command 'Get-OrganizationSegment'
Invoke-ReviewCollection -Area $area -Name 'InfoBarrierAppStatus'      -Command 'Get-InformationBarrierPoliciesApplicationStatus' `
    -Parameters @{ All = $true }

# DSPM for AI collection policies (Copilot / AI app interaction capture)
Invoke-ReviewCollection -Area $area -Name 'DSPMforAICollectionPolicies' -Command 'Get-FeatureConfiguration' -JsonDepth 8 `
    -Parameters @{ FeatureScenario = 'KnowYourData' }
