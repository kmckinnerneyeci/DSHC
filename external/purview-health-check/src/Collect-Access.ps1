# Tenant context, licensing and privileged access from Microsoft Graph.

function Invoke-PhcCollectTenant {
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][System.Collections.IDictionary]$Scan)
    $token = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope 'https://graph.microsoft.com/.default'

    $org = Invoke-PhcGraph -Token $token -Uri '/organization?$select=id,displayName,verifiedDomains,createdDateTime'
    $o = @($org)[0]
    $Scan.tenant.name = $o.displayName
    $Scan.tenant.defaultDomain = (@($o.verifiedDomains) | Where-Object isDefault | Select-Object -First 1).name
    $Scan.tenant.initialDomain = (@($o.verifiedDomains) | Where-Object isInitial | Select-Object -First 1).name

    Invoke-PhcSection $Scan 'licensing' {
        $skus = Invoke-PhcGraph -Token $token -Uri '/subscribedSkus' -All
        Resolve-PhcLicensing -Skus $skus -LicenseMap $Settings.licenseMap
    }
}

function Resolve-PhcLicensing {
    <# Maps SKUs and service plans to the feature flags the findings engine uses (config/license-map.json). #>
    param($Skus, $LicenseMap)
    $active = @($Skus | Where-Object { $_.capabilityStatus -eq 'Enabled' -and [int]$_.prepaidUnits.enabled -gt 0 })
    $plans = @($active | ForEach-Object { $_.servicePlans } | Where-Object { $_.provisioningStatus -ne 'Disabled' } | ForEach-Object { $_.servicePlanName } | Sort-Object -Unique)
    $skuNames = @($active | ForEach-Object { $_.skuPartNumber })
    $features = [ordered]@{}
    foreach ($f in $LicenseMap.features.Keys) {
        $def = $LicenseMap.features[$f]
        $hit = $false
        foreach ($p in @($def.servicePlans)) { if ($p -and $plans -contains $p) { $hit = $true } }
        foreach ($s in @($def.skuContains)) { if ($s -and ($skuNames | Where-Object { $_ -match [regex]::Escape($s) })) { $hit = $true } }
        $features[$f] = $hit
    }
    foreach ($f in $LicenseMap.features.Keys) {
        foreach ($imp in @($LicenseMap.features[$f].impliedBy)) { if ($imp -and $features[$imp]) { $features[$f] = $true } }
    }
    $copilotSeats = ($active | Where-Object { $_.skuPartNumber -match 'COPILOT' } | Measure-Object -Property consumedUnits -Sum).Sum
    [ordered]@{
        skus         = @($active | ForEach-Object { [ordered]@{ skuPartNumber = $_.skuPartNumber; enabled = [int]$_.prepaidUnits.enabled; consumed = [int]$_.consumedUnits } })
        servicePlans = $plans
        features     = $features
        copilotSeats = [int]$copilotSeats
    }
}

function Invoke-PhcCollectAccess {
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][System.Collections.IDictionary]$Scan)
    $token = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope 'https://graph.microsoft.com/.default'
    $privilegedIds = @($Settings.privilegedRoleTemplateIds.Values)

    $roleDefs = @{}
    Invoke-PhcSection $Scan 'inventory.access.roleDefinitions' {
        $defs = Invoke-PhcGraph -Token $token -Uri '/roleManagement/directory/roleDefinitions?$select=id,displayName,templateId,isBuiltIn' -All
        foreach ($d in $defs) { $roleDefs[$d.id] = $d }
        $defs | ForEach-Object { [ordered]@{ id = $_.id; name = $_.displayName; templateId = $_.templateId; builtIn = $_.isBuiltIn; privileged = ($privilegedIds -contains $_.templateId) } }
    }

    # Active assignments (all directory roles), enriched with PIM schedule data where the tenant has Entra ID P2.
    Invoke-PhcSection $Scan 'inventory.access.roleAssignments' {
        $active = Invoke-PhcGraph -Token $token -Uri '/roleManagement/directory/roleAssignments?$expand=principal' -All
        $instances = @()
        try { $instances = Invoke-PhcGraph -Token $token -Uri '/roleManagement/directory/roleAssignmentScheduleInstances' -All } catch { }
        $eligible = @()
        try { $eligible = Invoke-PhcGraph -Token $token -Uri '/roleManagement/directory/roleEligibilitySchedules?$expand=principal' -All } catch { }

        $out = foreach ($a in $active) {
            $inst = $instances | Where-Object { $_.principalId -eq $a.principalId -and $_.roleDefinitionId -eq $a.roleDefinitionId } | Select-Object -First 1
            New-PhcAssignmentItem -Assignment $a -State 'Active' -RoleDefs $roleDefs -PrivilegedIds $privilegedIds -Instance $inst
        }
        $out += foreach ($e in $eligible) {
            New-PhcAssignmentItem -Assignment $e -State 'Eligible' -RoleDefs $roleDefs -PrivilegedIds $privilegedIds -Instance $e
        }
        $out
    }

    # Groups that grant roles (role-assignable groups) with transitive members and owners.
    Invoke-PhcSection $Scan 'inventory.access.privilegedGroups' {
        $groupIds = @(Get-PhcPath $Scan 'inventory.access.roleAssignments' | Where-Object { $_.settings.principalType -eq 'group' } | ForEach-Object { $_.settings.principalId })
        $assignable = Invoke-PhcGraph -Token $token -Uri '/groups?$filter=isAssignableToRole eq true&$select=id' -All -Advanced
        $groupIds = @($groupIds + @($assignable | ForEach-Object id)) | Sort-Object -Unique
        foreach ($gid in $groupIds) {
            $g = Invoke-PhcGraph -Token $token -Uri "/groups/$gid`?`$select=id,displayName,isAssignableToRole,securityEnabled,groupTypes,createdDateTime,membershipRule"
            $members = Invoke-PhcGraph -Token $token -Uri "/groups/$gid/transitiveMembers?`$select=id,displayName,userPrincipalName,userType" -All
            $owners = Invoke-PhcGraph -Token $token -Uri "/groups/$gid/owners?`$select=id,displayName,userPrincipalName" -All
            $roles = @(Get-PhcPath $Scan 'inventory.access.roleAssignments' | Where-Object { $_.settings.principalId -eq $gid } | ForEach-Object { $_.settings.roleName } | Sort-Object -Unique)
            [ordered]@{
                type = 'PrivilegedGroup'; id = $g.id; name = $g.displayName
                createdUtc = $g.createdDateTime; createdBy = ''; modifiedUtc = $null; modifiedBy = ''
                settings = [ordered]@{
                    isAssignableToRole = [bool]$g.isAssignableToRole
                    dynamic            = [bool]$g.membershipRule
                    rolesGranted       = $roles
                    members            = @($members | ForEach-Object { if ($_.userPrincipalName) { $_.userPrincipalName } else { $_.displayName } } | Sort-Object)
                    memberIds          = @($members | ForEach-Object id)
                    owners             = @($owners | ForEach-Object { if ($_.userPrincipalName) { $_.userPrincipalName } else { $_.displayName } } | Sort-Object)
                    ownerIds           = @($owners | ForEach-Object id)
                }
            }
        }
    }

    # Every account that holds a role directly or through a group.
    Invoke-PhcSection $Scan 'inventory.access.adminAccounts' {
        $assign = @(Get-PhcPath $Scan 'inventory.access.roleAssignments')
        $groups = @(Get-PhcPath $Scan 'inventory.access.privilegedGroups')
        $userIds = @($assign | Where-Object { $_.settings.principalType -eq 'user' } | ForEach-Object { $_.settings.principalId })
        $userIds += @($groups | ForEach-Object { $_.settings.memberIds })
        foreach ($uid in ($userIds | Sort-Object -Unique)) {
            try {
                $u = Invoke-PhcGraph -Token $token -Uri "/users/$uid`?`$select=id,displayName,userPrincipalName,accountEnabled,userType,onPremisesSyncEnabled,assignedLicenses,createdDateTime"
            } catch { continue }   # service principals and deleted objects
            $lastSignIn = $null
            try { $lastSignIn = (Invoke-PhcGraph -Token $token -Uri "/users/$uid`?`$select=signInActivity").signInActivity.lastSignInDateTime } catch { }
            $roles = @($assign | Where-Object { $_.settings.principalId -eq $uid } | ForEach-Object { "$($_.settings.roleName) ($($_.settings.state))" })
            $roles += @($groups | Where-Object { $_.settings.memberIds -contains $uid } | ForEach-Object { foreach ($r in $_.settings.rolesGranted) { "$r (via $($_.name))" } })
            [ordered]@{
                type = 'AdminAccount'; id = $u.id; name = $u.userPrincipalName
                createdUtc = $u.createdDateTime; createdBy = ''; modifiedUtc = $null; modifiedBy = ''
                settings = [ordered]@{
                    displayName  = $u.displayName
                    enabled      = [bool]$u.accountEnabled
                    userType     = $u.userType
                    synced       = [bool]$u.onPremisesSyncEnabled
                    licensed     = (@($u.assignedLicenses).Count -gt 0)
                    lastSignInUtc = $lastSignIn
                    roles        = @($roles | Sort-Object -Unique)
                }
            }
        }
    }

    # All guests: the "who has access from outside" half of the sharing picture.
    Invoke-PhcSection $Scan 'inventory.sharing.guests' {
        $sel = 'id,displayName,mail,userPrincipalName,createdDateTime,externalUserState,externalUserStateChangeDateTime,accountEnabled'
        $guests = $null
        try { $guests = Invoke-PhcGraph -Token $token -Uri "/users?`$filter=userType eq 'Guest'&`$count=true&`$select=$sel,signInActivity" -All -Advanced }
        catch { $guests = Invoke-PhcGraph -Token $token -Uri "/users?`$filter=userType eq 'Guest'&`$count=true&`$select=$sel" -All -Advanced }
        foreach ($g in $guests) {
            [ordered]@{
                type = 'Guest'; id = $g.id; name = $(if ($g.mail) { $g.mail } else { $g.userPrincipalName })
                createdUtc = $g.createdDateTime; createdBy = ''; modifiedUtc = $g.externalUserStateChangeDateTime; modifiedBy = ''
                settings = [ordered]@{
                    displayName   = $g.displayName
                    state         = $g.externalUserState
                    enabled       = [bool]$g.accountEnabled
                    lastSignInUtc = $g.signInActivity.lastSignInDateTime
                }
            }
        }
    }

    Invoke-PhcSection $Scan 'inventory.sharing.graphTenantSettings' {
        Invoke-PhcGraph -Token $token -Uri '/admin/sharepoint/settings' | ConvertTo-PhcItem -Type 'SharePointGraphSettings'
    }
}

function New-PhcAssignmentItem {
    param($Assignment, [string]$State, $RoleDefs, $PrivilegedIds, $Instance)
    $def = $RoleDefs[$Assignment.roleDefinitionId]
    $p = $Assignment.principal
    $ptype = switch -Regex ($p.'@odata.type') { 'user' { 'user' } 'group' { 'group' } 'servicePrincipal' { 'servicePrincipal' } default { 'unknown' } }
    $pname = if ($p.userPrincipalName) { $p.userPrincipalName } elseif ($p.displayName) { $p.displayName } else { $Assignment.principalId }
    $roleName = if ($def) { $def.displayName } else { $Assignment.roleDefinitionId }
    [ordered]@{
        type = 'RoleAssignment'
        id = "$State|$($Assignment.roleDefinitionId)|$($Assignment.principalId)|$($Assignment.directoryScopeId)"
        name = "$roleName - $pname"
        createdUtc = $Instance.startDateTime; createdBy = ''; modifiedUtc = $null; modifiedBy = ''
        settings = [ordered]@{
            roleName      = $roleName
            roleTemplateId = $def.templateId
            privileged    = ($PrivilegedIds -contains $def.templateId)
            state         = $State                       # Active or Eligible
            principalId   = $Assignment.principalId
            principalName = $pname
            principalType = $ptype
            scope         = $Assignment.directoryScopeId
            memberType    = $Instance.memberType          # Direct or Group (PIM tenants)
            assignmentType = $Instance.assignmentType     # Assigned or Activated (PIM tenants)
            startUtc      = $Instance.startDateTime
            endUtc        = $(if ($Instance.endDateTime) { $Instance.endDateTime } elseif ($Instance.scheduleInfo.expiration.endDateTime) { $Instance.scheduleInfo.expiration.endDateTime } else { $null })
            pimData       = [bool]$Instance
        }
    }
}
