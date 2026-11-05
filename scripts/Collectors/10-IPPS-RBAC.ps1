# ToolkitVersion: 1.7
<#
  Phase: Purview  -  Purview role groups and their members, compliance security filters.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'RBAC'

$roleGroups = @(Invoke-ReviewCollection -Area $area -Name 'PurviewRoleGroups' -Command 'Get-RoleGroup' -PassThru)

if ($roleGroups.Count -gt 0) {
    $memberRows = foreach ($rg in $roleGroups) {
        $members = $null
        $lastErr = ''
        foreach ($id in @("$($rg.Name)", "$($rg.Identity)") | Select-Object -Unique) {
            try { $members = @(Invoke-ReadOnlyCommand -Command 'Get-RoleGroupMember' -Parameters @{ Identity = $id }); break }
            catch { $lastErr = $_.Exception.Message }
        }
        if ($null -eq $members) {
            Write-ReviewLog "Members of role group '$($rg.Name)' not readable: $lastErr" -Level Warning
            continue
        }
        foreach ($m in $members) {
            [pscustomobject]@{
                RoleGroup         = if ($rg.DisplayName) { "$($rg.DisplayName)" } else { "$($rg.Name)" }
                RoleGroupName     = "$($rg.Name)"
                RoleGroupRoles    = (@($rg.Roles) | ForEach-Object { ("$_" -split '\\|/')[-1] }) -join '; '
                MemberName        = "$($m.Name)"
                MemberDisplayName = "$($m.DisplayName)"
                MemberIdentity    = if ($m.WindowsLiveID) { "$($m.WindowsLiveID)" } elseif ($m.PrimarySmtpAddress) { "$($m.PrimarySmtpAddress)" } else { "$($m.Identity)" }
                RecipientType     = "$($m.RecipientTypeDetails)"
            }
        }
    }
    Export-ReviewData -Area $area -Name 'PurviewRoleGroupMembers' -Data @($memberRows) -Source 'Get-RoleGroupMember (per role group)'
}

if (-not (Get-Variable -Name SkipComplianceSecurityFilters -ValueOnly -ErrorAction SilentlyContinue)) {
    # Requires Organization Management + eDiscovery Admin; newer tenants also require Connect-IPPSSession -EnableSearchOnlySession
    Invoke-ReviewCollection -Area $area -Name 'ComplianceSecurityFilters' -Command 'Get-ComplianceSecurityFilter'
}
Invoke-ReviewCollection -Area $area -Name 'PurviewManagementRoles'    -Command 'Get-ManagementRole'
