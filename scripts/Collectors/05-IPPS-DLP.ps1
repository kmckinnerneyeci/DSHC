# ToolkitVersion: 2.14
<#
  Phase: Purview  -  Data Loss Prevention and classification: DLP policies/rules, sensitive info types,
  rule packages, keyword dictionaries, Exact Data Match schemas.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'DLP'

# Per-policy read with -DistributionDetail (accurate distribution status)
Invoke-ReviewDistributionCollection -Area $area -Name 'Policies' -Command 'Get-DlpCompliancePolicy'
Invoke-ReviewCollection -Area $area -Name 'Rules'             -Command 'Get-DlpComplianceRule' -JsonDepth 10

# Classification
Invoke-ReviewCollection -Area $area -Name 'SensitiveInfoTypes' -Command 'Get-DlpSensitiveInformationType' -JsonDepth 5
Invoke-ReviewCollection -Area $area -Name 'SITRulePackages'   -Command 'Get-DlpSensitiveInformationTypeRulePackage' -JsonDepth 4 `
    -ExcludeProperty SerializedClassificationRuleCollection, ClassificationRuleCollectionXml
Invoke-ReviewCollection -Area $area -Name 'KeywordDictionaries' -Command 'Get-DlpKeywordDictionary' -JsonDepth 4
Invoke-ReviewCollection -Area $area -Name 'EdmSchemas'        -Command 'Get-DlpEdmSchema' -JsonDepth 6
