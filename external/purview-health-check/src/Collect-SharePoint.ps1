# SharePoint and OneDrive sharing and site inventory over GDAP (delegated SharePoint admin token, PnP.PowerShell).
# File-level permissions and data access governance (DAG) reports are NOT collected here: they need an app the
# client approves (see scripts/Invoke-DeepScan.ps1).

function Invoke-PhcCollectSharePoint {
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][System.Collections.IDictionary]$Scan)
    $initial = $Scan.tenant.initialDomain
    if (-not $initial) { throw 'Initial domain unknown; tenant collection must run first.' }
    $prefix = $initial.Split('.')[0]
    $adminUrl = "https://$prefix-admin.sharepoint.com"
    $Scan.tenant.sharePointAdminUrl = $adminUrl

    if (Get-PhcStandaloneTenant -TenantId $Scan.tenant.id) { return Invoke-PhcCollectSharePointGraph -Settings $Settings -Scan $Scan }

    Import-Module PnP.PowerShell -ErrorAction Stop
    $token = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope "$adminUrl/.default"
    Connect-PnPOnline -Url $adminUrl -AccessToken $token -ErrorAction Stop
    try {
        Invoke-PhcSection $Scan 'inventory.sharing.tenantSettings' {
            # Every tenant property is kept; the evaluator reads SharingCapability, OneDriveSharingCapability,
            # DefaultSharingLinkType, DefaultLinkPermission, RequireAnonymousLinksExpireInDays,
            # ExternalUserExpirationRequired and ExternalUserExpireInDays.
            Get-PnPTenant | ConvertTo-PhcItem -Type 'SharePointTenantSettings'
        }

        Invoke-PhcSection $Scan 'inventory.sharing.sites' {
            $sites = Get-PnPTenantSite -IncludeOneDriveSites
            $max = [int]$Settings.sharePoint.maxSites
            if ($max -gt 0 -and @($sites).Count -gt $max) {
                $Scan.errors += [ordered]@{ section = 'inventory.sharing.sites'; message = "Truncated to $max of $(@($sites).Count) sites (sharePoint.maxSites)" }
                $sites = $sites | Select-Object -First $max
            }
            foreach ($s in $sites) {
                $isOneDrive = ($s.Template -like 'SPSPERS*' -or $s.Url -like '*-my.sharepoint.com/personal/*')
                [ordered]@{
                    type = $(if ($isOneDrive) { 'OneDrive' } else { 'Site' })
                    id = $s.Url; name = $(if ($s.Title) { $s.Title } else { $s.Url })
                    createdUtc = $null; createdBy = ''
                    modifiedUtc = ConvertTo-PhcValue $s.LastContentModifiedDate; modifiedBy = ''
                    settings = [ordered]@{
                        url               = $s.Url
                        template          = $s.Template
                        owner             = $s.Owner
                        groupId           = "$($s.GroupId)"
                        sharingCapability = "$($s.SharingCapability)"
                        sensitivityLabel  = "$($s.SensitivityLabel)"
                        lockState         = "$($s.LockState)"
                        storageMB         = [int64]$s.StorageUsageCurrent
                        lastContentModifiedUtc = ConvertTo-PhcValue $s.LastContentModifiedDate
                        isOneDrive        = $isOneDrive
                    }
                }
            }
        }
    }
    finally { Disconnect-PnPOnline -ErrorAction SilentlyContinue }

    # Owners of group-connected sites (Microsoft 365 groups / Teams) from Graph.
    Invoke-PhcSection $Scan 'inventory.sharing.groupSiteOwners' {
        $gToken = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope 'https://graph.microsoft.com/.default'
        $sites = @(Get-PhcPath $Scan 'inventory.sharing.sites' | Where-Object { $_.settings.groupId -and $_.settings.groupId -ne '00000000-0000-0000-0000-000000000000' })
        $map = [ordered]@{}
        foreach ($s in $sites) {
            try {
                $owners = Invoke-PhcGraph -Token $gToken -Uri "/groups/$($s.settings.groupId)/owners?`$select=userPrincipalName,displayName" -All
                $map[$s.id] = @($owners | ForEach-Object { if ($_.userPrincipalName) { $_.userPrincipalName } else { $_.displayName } })
            } catch { $map[$s.id] = @() }
        }
        $map
    }
}

function Invoke-PhcCollectSharePointGraph {
    <#
      Standalone tenants (app-only): SharePoint admin cmdlets would need a full-control SharePoint permission,
      so this reads what Graph offers with read-only permissions. Tenant sharing level comes from
      /admin/sharepoint/settings; default link type, Anyone link expiry and per-site sharing level and label
      are not available this way and those findings show as not evaluated.
    #>
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][System.Collections.IDictionary]$Scan)
    $token = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope 'https://graph.microsoft.com/.default'
    $map = @{ disabled = 'Disabled'; externalUserSharingOnly = 'ExternalUserSharingOnly'; externalUserAndGuestSharing = 'ExternalUserAndGuestSharing'; existingExternalUserSharingOnly = 'ExistingExternalUserSharingOnly' }

    Invoke-PhcSection $Scan 'inventory.sharing.tenantSettings' {
        $g = Invoke-PhcGraph -Token $token -Uri '/admin/sharepoint/settings'
        $item = ConvertTo-PhcItem -InputObject $g -Type 'SharePointTenantSettings'
        $item.settings['SharingCapability'] = $map["$($g.sharingCapability)"]
        $item.settings['SharingDomainRestrictionMode'] = "$($g.sharingDomainRestrictionMode)"
        $item.settings['PreventExternalUsersFromResharing'] = -not [bool]$g.isResharingByExternalUsersEnabled
        $item.settings['Source'] = 'Graph (standalone)'
        $item
    }

    Invoke-PhcSection $Scan 'inventory.sharing.sites' {
        $sites = Invoke-PhcGraph -Token $token -Uri '/sites/getAllSites?$select=id,webUrl,displayName,createdDateTime,lastModifiedDateTime,isPersonalSite' -All
        $max = [int]$Settings.sharePoint.maxSites
        if ($max -gt 0 -and @($sites).Count -gt $max) { $sites = $sites | Select-Object -First $max }
        foreach ($s in $sites) {
            $isOneDrive = [bool]$s.isPersonalSite -or $s.webUrl -like '*-my.sharepoint.com/personal/*'
            [ordered]@{
                type = $(if ($isOneDrive) { 'OneDrive' } else { 'Site' })
                id = $s.webUrl; name = $(if ($s.displayName) { $s.displayName } else { $s.webUrl })
                createdUtc = $s.createdDateTime; createdBy = ''
                modifiedUtc = $s.lastModifiedDateTime; modifiedBy = ''
                settings = [ordered]@{
                    url = $s.webUrl; template = ''; owner = ''; groupId = ''
                    sharingCapability = $null; sensitivityLabel = $null; lockState = ''
                    storageMB = $null; lastContentModifiedUtc = $s.lastModifiedDateTime; isOneDrive = $isOneDrive
                    source = 'Graph (standalone)'
                }
            }
        }
    }
}
