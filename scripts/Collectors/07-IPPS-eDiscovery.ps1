# ToolkitVersion: 2.17
<#
  Phase: Purview  -  eDiscovery: cases (standard + premium), case holds and hold rules, content searches,
  eDiscovery administrators.
  NOTE: only cases the signed-in account can see are returned. Membership of the eDiscovery Manager role group
  (as an eDiscovery Administrator) is needed for a complete case inventory.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'eDiscovery'

$stdCases  = @(Invoke-ReviewCollection -Area $area -Name 'StandardCases' -Command 'Get-ComplianceCase' -PassThru)
$premCases = @(Invoke-ReviewCollection -Area $area -Name 'PremiumCases'  -Command 'Get-ComplianceCase' -PassThru -NoParameterFallback `
    -Parameters @{ CaseType = 'AdvancedEdiscovery' })

$allCases = @($stdCases + $premCases | Where-Object { $_ })
if ($allCases.Count -gt 0 -and (Get-Command Get-CaseHoldPolicy -ErrorAction SilentlyContinue)) {
    $holds = foreach ($c in $allCases) {
        try {
            Invoke-ReadOnlyCommand -Command 'Get-CaseHoldPolicy' -Parameters @{ Case = "$($c.Identity)"; DistributionDetail = $true } |
                Select-Object -Property @{ n = 'ReviewCaseName'; e = { $c.Name } }, @{ n = 'ReviewCaseType'; e = { "$($c.CaseType)" } },
                                        @{ n = 'ReviewCaseStatus'; e = { "$($c.Status)" } }, *
        }
        catch { Write-ReviewLog "Hold policies for case '$($c.Name)' not readable: $($_.Exception.Message)" -Level Warning }
    }
    Export-ReviewData -Area $area -Name 'CaseHoldPolicies' -Data @($holds) -Source 'Get-CaseHoldPolicy -Case <each> -DistributionDetail' -JsonDepth 8
}
else {
    Write-ReviewLog 'No visible eDiscovery cases (or Get-CaseHoldPolicy unavailable) - case holds not collected.' -Level Warning
}

Invoke-ReviewCollection -Area $area -Name 'CaseHoldRules'      -Command 'Get-CaseHoldRule' -JsonDepth 6
Invoke-ReviewCollection -Area $area -Name 'ComplianceSearches' -Command 'Get-ComplianceSearch' -JsonDepth 4
Invoke-ReviewCollection -Area $area -Name 'CaseAdmins'         -Command 'Get-eDiscoveryCaseAdmin'
