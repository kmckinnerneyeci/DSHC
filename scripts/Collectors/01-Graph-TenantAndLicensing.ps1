# ToolkitVersion: 2.14
<#
  Phase: Graph  -  tenant profile, Purview-relevant licensing, Entra admin roles, PIM eligibility.
  READ-ONLY: every call is an HTTP GET through Get-ReviewGraphData.
  Dot-sourced by Start-PurviewReview.ps1 after Connect-MgGraph.
#>
$area = 'Tenant'

Invoke-ReviewCollection -Area $area -Name 'Organization' -Command 'Get-ReviewGraphData' -NoParameterFallback `
    -Parameters @{ Uri = '/v1.0/organization' }

Invoke-ReviewCollection -Area $area -Name 'VerifiedDomains' -Command 'Get-ReviewGraphData' -NoParameterFallback `
    -Parameters @{ Uri = '/v1.0/domains?$select=id,isDefault,isVerified,authenticationType,supportedServices' }

# ---- SharePoint / OneDrive tenant settings via Graph (read-only fallback when SharePoint Online PowerShell is not permitted)
Invoke-ReviewCollection -Area $area -Name 'SharePointSettingsGraph' -Command 'Get-ReviewGraphData' -NoParameterFallback `
    -Parameters @{ Uri = '/v1.0/admin/sharepoint/settings' }

# ---- Licensing: all SKUs, then the Purview-relevant service plans inside them
$skus = @(Invoke-ReviewCollection -Area $area -Name 'SubscribedSkus' -Command 'Get-ReviewGraphData' -NoParameterFallback -PassThru `
    -Parameters @{ Uri = '/v1.0/subscribedSkus' })

$purviewPlanPattern = 'MIP_|RMS_S_|INFORMATION_PROTECTION|M365_ADVANCED_AUDITING|M365_AUDIT|INSIDER_RISK|COMMUNICATIONS_COMPLIANCE|' +
                      'MICROSOFT_COMMUNICATION_COMPLIANCE|COMMUNICATIONS_DLP|EQUIVIO|INFO_GOVERNANCE|RECORDS_MANAGEMENT|' +
                      'ML_CLASSIFICATION|DATA_INVESTIGATIONS|LOCKBOX|CUSTOMER_KEY|PAM_ENTERPRISE|PREMIUM_ENCRYPTION|' +
                      'INFORMATION_BARRIERS|CONTENT_EXPLORER|MICROSOFTENDPOINTDLP|PURVIEW|DSPM'

$planRows = foreach ($sku in $skus) {
    foreach ($plan in @($sku.servicePlans)) {
        if ($plan.servicePlanName -match $purviewPlanPattern) {
            [pscustomobject]@{
                SkuPartNumber      = $sku.skuPartNumber
                SkuId              = $sku.skuId
                SkuCapability      = $sku.capabilityStatus
                EnabledUnits       = $sku.prepaidUnits.enabled
                ConsumedUnits      = $sku.consumedUnits
                ServicePlanName    = $plan.servicePlanName
                ServicePlanId      = $plan.servicePlanId
                ProvisioningStatus = $plan.provisioningStatus
                AppliesTo          = $plan.appliesTo
            }
        }
    }
}
if ($skus.Count -gt 0) {
    Export-ReviewData -Area $area -Name 'PurviewServicePlans' -Data @($planRows) -Source 'Derived from /v1.0/subscribedSkus'
}

# ---- Per-user licence assignments (read-only GET; Directory.Read.All already covers it).
# Purview licensing is per user, so coverage is judged on who holds a licence, not on what the tenant owns.
# Only the sign-in name, account state, user type and the assigned SKU ids are kept.
try {
    $users = @(Invoke-ReadOnlyCommand -Command 'Get-ReviewGraphData' -Parameters @{
        Uri = '/v1.0/users?$select=id,userPrincipalName,accountEnabled,userType,assignedLicenses&$top=999'
    })
    $userRows = foreach ($u in $users) {
        [pscustomobject]@{
            UserPrincipalName = $u.userPrincipalName
            AccountEnabled    = $u.accountEnabled
            UserType          = $u.userType
            SkuIds            = @($u.assignedLicenses | ForEach-Object { $_.skuId })
            DisabledPlans     = @($u.assignedLicenses | ForEach-Object { $_.disabledPlans } | Where-Object { $_ } | Select-Object -Unique)
        }
    }
    Export-ReviewData -Area $area -Name 'UserLicenses' -Data @($userRows) -Source '/v1.0/users (assignedLicenses)'
}
catch {
    Write-ReviewLog "Per-user licence assignments not collected: $($_.Exception.Message)" -Level Warning
    Add-ReviewManifestEntry -Area $area -Name 'UserLicenses' -Status 'Failed' -Note $_.Exception.Message
}

# ---- Entra directory roles (active members)
$roles = @(Invoke-ReviewCollection -Area $area -Name 'DirectoryRoles' -Command 'Get-ReviewGraphData' -NoParameterFallback -PassThru `
    -Parameters @{ Uri = '/v1.0/directoryRoles?$select=id,displayName,roleTemplateId' })

if ($roles.Count -gt 0) {
    $roleMembers = foreach ($role in $roles) {
        try {
            $members = @(Invoke-ReadOnlyCommand -Command 'Get-ReviewGraphData' -Parameters @{
                Uri = "/v1.0/directoryRoles/$($role.id)/members?`$select=id,displayName,userPrincipalName,accountEnabled"
            })
            foreach ($m in $members) {
                [pscustomobject]@{
                    RoleName          = $role.displayName
                    RoleTemplateId    = $role.roleTemplateId
                    MemberType        = ("$($m.'@odata.type')" -replace '#microsoft.graph.', '')
                    DisplayName       = $m.displayName
                    UserPrincipalName = $m.userPrincipalName
                    AccountEnabled    = $m.accountEnabled
                    ObjectId          = $m.id
                    AssignmentState   = 'Active'
                }
            }
        }
        catch { Write-ReviewLog "Could not read members of role '$($role.displayName)': $($_.Exception.Message)" -Level Warning }
    }
    Export-ReviewData -Area $area -Name 'DirectoryRoleMembers' -Data @($roleMembers) -Source '/v1.0/directoryRoles/{id}/members'
}

# ---- PIM eligible assignments (requires Entra ID P2; recorded as Failed if unavailable)
try {
    $defs   = @(Invoke-ReadOnlyCommand -Command 'Get-ReviewGraphData' -Parameters @{ Uri = '/v1.0/roleManagement/directory/roleDefinitions?$select=id,displayName' })
    $defMap = @{}
    foreach ($d in $defs) { $defMap[$d.id] = $d.displayName }

    try {
        $elig = @(Invoke-ReadOnlyCommand -Command 'Get-ReviewGraphData' -Parameters @{ Uri = '/v1.0/roleManagement/directory/roleEligibilityScheduleInstances?$expand=principal' })
    }
    catch {
        $elig = @(Invoke-ReadOnlyCommand -Command 'Get-ReviewGraphData' -Parameters @{ Uri = '/v1.0/roleManagement/directory/roleEligibilityScheduleInstances' })
    }

    $eligRows = foreach ($e in $elig) {
        [pscustomobject]@{
            RoleName             = $defMap[$e.roleDefinitionId]
            RoleDefinitionId     = $e.roleDefinitionId
            PrincipalDisplayName = $e.principal.displayName
            PrincipalUPN         = $e.principal.userPrincipalName
            PrincipalId          = $e.principalId
            DirectoryScopeId     = $e.directoryScopeId
            MemberType           = $e.memberType
            StartDateTime        = $e.startDateTime
            EndDateTime          = $e.endDateTime
            AssignmentState      = 'Eligible'
        }
    }
    Export-ReviewData -Area $area -Name 'PimEligibleRoleAssignments' -Data @($eligRows) -Source '/v1.0/roleManagement/directory/roleEligibilityScheduleInstances'
}
catch {
    Write-ReviewLog "PIM eligibility not collected: $($_.Exception.Message)" -Level Warning
    Add-ReviewManifestEntry -Area $area -Name 'PimEligibleRoleAssignments' -Status 'Failed' -Note $_.Exception.Message
}
