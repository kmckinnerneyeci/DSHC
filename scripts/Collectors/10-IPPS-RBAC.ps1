# ToolkitVersion: 2.15
<#
  Phase: Purview  -  Purview role groups and their members, compliance security filters.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'RBAC'

$roleGroups = @(Invoke-ReviewCollection -Area $area -Name 'PurviewRoleGroups' -Command 'Get-RoleGroup' -PassThru)

if ($roleGroups.Count -gt 0) {
    $memberRows = foreach ($rg in $roleGroups) {
        # Get-RoleGroup already lists member names. Only call Get-RoleGroupMember for groups that have members
        # (it is slow, and returns nothing for some app-only sessions); fall back to the listed names if it does.
        $listed = @($rg.Members | Where-Object { $_ })
        if ($listed.Count -eq 0) { continue }
        $members = $null
        $lastErr = ''
        foreach ($id in @("$($rg.Name)", "$($rg.Identity)", "$($rg.Guid)", "$($rg.ExchangeObjectId)") | Where-Object { $_ } | Select-Object -Unique) {
            try { $members = @(Invoke-ReadOnlyCommand -Command 'Get-RoleGroupMember' -Parameters @{ Identity = $id }); if ($members.Count -gt 0) { break } }
            catch { $lastErr = $_.Exception.Message }
        }
        if (-not $members -or $members.Count -eq 0) {
            if ($lastErr) { Write-ReviewLog "Members of role group '$($rg.Name)' read from the group listing (member cmdlet: $lastErr)" -Level Warning }
            $members = @($listed | ForEach-Object { [pscustomobject]@{ Name = "$_"; DisplayName = "$_"; Identity = "$_"; RecipientTypeDetails = '' } })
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

Invoke-ReviewCollection -Area $area -Name 'PurviewManagementRoles'    -Command 'Get-ManagementRole'
# Compliance security filters need a search-only session; Start-PurviewReview.ps1 collects them last (-IncludeSecurityFilters).
