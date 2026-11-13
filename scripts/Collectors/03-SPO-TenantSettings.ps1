# ToolkitVersion: 2.13
<#
  Phase: SharePoint  -  tenant settings relevant to sensitivity labels and sharing, optional site label inventory.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-SPOService.
  Key fields reviewed: EnableAIPIntegration (labels for Office files in SPO/OneDrive), EnableSensitivityLabelforPDF,
  SharingCapability, DefaultSharingLinkType, ConditionalAccessPolicy, OneDriveSharingCapability.
#>
$area = 'SharePoint'

$spoTenant = @(Invoke-ReviewCollection -Area $area -Name 'TenantSettings' -Command 'Get-SPOTenant' -PassThru)
if ($spoTenant.Count -eq 0) {
    Write-ReviewLog ('Get-SPOTenant returned nothing. SharePoint Online PowerShell requires the SharePoint Administrator role ' +
        '(Global Reader is not enough). Sharing settings are still collected read-only through Graph (Tenant-SharePointSettingsGraph); ' +
        'the label integration settings (EnableAIPIntegration, EnableSensitivityLabelforPDF) need this cmdlet or a portal check.') -Level Warning
}

if ($IncludeSiteInventory) {
    Invoke-ReviewCollection -Area $area -Name 'SiteInventory' -Command 'Get-SPOSite' -NoParameterFallback -JsonDepth 3 `
        -Parameters @{ Limit = 'All'; IncludePersonalSite = $false } `
        -IncludeProperty Url, Title, Template, SensitivityLabel, SharingCapability, LockState, ConditionalAccessPolicy,
                        Owner, GroupId, IsTeamsConnected, StorageUsageCurrent, LastContentModifiedDate
}
else {
    Write-ReviewLog 'Site inventory skipped (use -IncludeSiteInventory to collect per-site label and sharing state).'
}
