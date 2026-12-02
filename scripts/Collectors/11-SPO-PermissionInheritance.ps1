# ToolkitVersion: 2.18
<#
  Phase: SharePoint  -  broken permission inheritance (items with unique permissions) per site.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-SPOService on every SharePoint phase run.
  Nothing here can break the phase: a missing report or older module only logs a warning.

  Site-level data, first source found wins:
    1. -DagReportCsv: a Site permissions report already downloaded from
       SharePoint admin center > Reports > Data access governance > Site permissions.
    2. The latest completed Site permissions snapshot report in the tenant, read with
       Get-SPODataAccessGovernanceInsight and downloaded with Export-SPODataAccessGovernanceInsight (both read-only).
       Needs SharePoint Advanced Management, SharePoint Administrator and Microsoft.Online.SharePoint.PowerShell
       16.0.25409+. The toolkit never CREATES the report (Start-* is blocked): a SharePoint admin runs it in the portal.
  Folder/file detail (optional):
    3. -SharePointItemScanCsv: output of Invoke-SharePointFullScan.ps1 (the app's Access check and collection page offers it as a download;\n     it needs PnP.PowerShell and an app registration, so it is not part of this run).

  Exports: SharePoint-SitePermissionsDAG, SharePoint-DAGReports (report list), SharePoint-ItemUniquePermissions.
  Report: python tools/build_sharepoint_report.py <export folder>
#>
$area      = 'SharePoint'
$uniqueCol = 'Items with unique permissions count'
$dagCsv    = Get-Variable -Name DagReportCsv          -ValueOnly -ErrorAction SilentlyContinue
$itemCsv   = Get-Variable -Name SharePointItemScanCsv -ValueOnly -ErrorAction SilentlyContinue
$fullScanHint = 'For folder and file level detail, open the customer in the ECI Purview Review app, go to Access check and collection > SharePoint full collection and download the script.'

function Import-ReviewDagCsv([string]$Path, [string]$Source) {
    $rows = @(Import-Csv -LiteralPath $Path)
    if ($rows.Count -and @($rows[0].PSObject.Properties.Name) -notcontains $uniqueCol) {
        throw "'$(Split-Path -Leaf $Path)' has no '$uniqueCol' column, so it is not a Data access governance Site permissions report."
    }
    Export-ReviewData -Area $area -Name 'SitePermissionsDAG' -Data $rows -Source $Source -JsonDepth 2
}

function Get-FirstValue($Object, [string]$Pattern) {
    $p = $Object.PSObject.Properties | Where-Object { $_.Name -match $Pattern -and $null -ne $_.Value -and "$($_.Value)" -ne '' } | Select-Object -First 1
    if ($p) { $p.Value }
}

# ---------------- Site level
if ($dagCsv) {
    try {
        if (-not (Test-Path -LiteralPath $dagCsv -PathType Leaf)) { throw "File not found: $dagCsv" }
        Import-ReviewDagCsv -Path $dagCsv -Source ("File: {0}" -f (Split-Path -Leaf $dagCsv))
    }
    catch {
        Write-ReviewLog "$area/SitePermissionsDAG FAILED - $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area $area -Name 'SitePermissionsDAG' -Source 'DagReportCsv' -Status 'Failed' -Note $_.Exception.Message
    }
}
else {
    $spoModule = Get-Module Microsoft.Online.SharePoint.PowerShell | Select-Object -First 1
    if (-not (Get-Command Get-SPODataAccessGovernanceInsight -ErrorAction SilentlyContinue)) {
        $note = ('Microsoft.Online.SharePoint.PowerShell {0} has no Data access governance cmdlets (16.0.25409.0 or later is needed). Update the module, or ' -f $(if ($spoModule) { $spoModule.Version } else { 'is not loaded' })) + $fullScanHint
        Write-ReviewLog "$area/SitePermissionsDAG skipped - $note" -Level Warning
        Add-ReviewManifestEntry -Area $area -Name 'SitePermissionsDAG' -Source 'Get-SPODataAccessGovernanceInsight' -Status 'Skipped' -Note $note
        $skipDag = $true
    }
}
if (-not $dagCsv -and -not $skipDag) {
    $reports = @(Invoke-ReviewCollection -Area $area -Name 'DAGReports' -Command 'Get-SPODataAccessGovernanceInsight' `
        -NoParameterFallback -JsonDepth 3 -PassThru `
        -Parameters @{ ReportEntity = 'PermissionedUsers'; Workload = 'SharePoint'; ReportType = 'Snapshot' })

    $done = @($reports | Where-Object { "$(Get-FirstValue $_ '^(Status|ReportStatus|State)$')" -match 'Complet|Succe|Ready' })
    if (-not $done) {
        $note = 'No completed Site permissions report in the tenant. A SharePoint admin can run one in SharePoint admin center > ' +
                'Reports > Data access governance > Site permissions (needs SharePoint Advanced Management; the first run takes up to 5 days), ' +
                'or download an existing one and pass it with -DagReportCsv. ' + $fullScanHint
        Write-ReviewLog "$area/SitePermissionsDAG skipped - $note" -Level Warning
        Add-ReviewManifestEntry -Area $area -Name 'SitePermissionsDAG' -Source 'Get-SPODataAccessGovernanceInsight' -Status 'Skipped' -Note $note
    }
    else {
        $latest = $done | Sort-Object { try { [datetime](Get-FirstValue $_ '(Created|Generat|Start|Completed).*(Time|Date)|Date') } catch { [datetime]::MinValue } } -Descending | Select-Object -First 1
        $id     = Get-FirstValue $latest '^(ReportId|ReportID|Id)$'
        $source = "Export-SPODataAccessGovernanceInsight -ReportID $id"
        try {
            if (-not $id) { throw 'The report list did not include a report ID.' }
            $dl = Join-Path (Join-Path (Get-ReviewOutputPath) 'raw') 'dag'
            New-Item -ItemType Directory -Path $dl -Force | Out-Null
            Invoke-ReadOnlyCommand -Command 'Export-SPODataAccessGovernanceInsight' -Parameters @{ ReportID = [guid]"$id"; DownloadPath = $dl } | Out-Null
            foreach ($z in Get-ChildItem -LiteralPath $dl -Filter *.zip -File) { Expand-Archive -LiteralPath $z.FullName -DestinationPath $dl -Force }
            $csv = Get-ChildItem -LiteralPath $dl -Filter *.csv -File -Recurse | Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if (-not $csv) { throw "The report download did not produce a CSV file in $dl." }
            Import-ReviewDagCsv -Path $csv.FullName -Source $source
        }
        catch {
            Write-ReviewLog "$area/SitePermissionsDAG FAILED - $($_.Exception.Message)" -Level Error
            Add-ReviewManifestEntry -Area $area -Name 'SitePermissionsDAG' -Source $source -Status 'Failed' -Note $_.Exception.Message
        }
    }
}

# ---------------- Folder / file level (optional, from the separate item scan)
if ($itemCsv) {
    try {
        if (-not (Test-Path -LiteralPath $itemCsv -PathType Leaf)) { throw "File not found: $itemCsv" }
        $items = @(Import-Csv -LiteralPath $itemCsv)
        if ($items.Count -and @($items[0].PSObject.Properties.Name) -notcontains 'ObjectPath') {
            throw "'$(Split-Path -Leaf $itemCsv)' has no ObjectPath column, so it is not Get-SPOBrokenInheritanceFolders output."
        }
        Export-ReviewData -Area $area -Name 'ItemUniquePermissions' -Data $items -Source ("File: {0}" -f (Split-Path -Leaf $itemCsv)) -JsonDepth 2
    }
    catch {
        Write-ReviewLog "$area/ItemUniquePermissions FAILED - $($_.Exception.Message)" -Level Error
        Add-ReviewManifestEntry -Area $area -Name 'ItemUniquePermissions' -Source 'SharePointItemScanCsv' -Status 'Failed' -Note $_.Exception.Message
    }
}

if (-not $itemCsv) {
    Write-ReviewLog ("$area/ItemUniquePermissions not collected in this run. " + $fullScanHint) -Level Warning
}
