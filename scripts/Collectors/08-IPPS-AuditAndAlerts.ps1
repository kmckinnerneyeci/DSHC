# ToolkitVersion: 2.11
<#
  Phase: Purview  -  Audit retention policies, alert policies, optional Activity explorer summary.
  (Unified audit log ingestion state is collected in the Exchange phase via Get-AdminAuditLogConfig.)
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-IPPSSession.
#>
$area = 'Audit'

Invoke-ReviewCollection -Area $area -Name 'AuditRetentionPolicies' -Command 'Get-UnifiedAuditLogRetentionPolicy'
Invoke-ReviewCollection -Area $area -Name 'AlertPolicies'          -Command 'Get-ProtectionAlert' -JsonDepth 6

# ---- Optional: Activity explorer (label applied/changed/removed, DLP rule matches, etc.) summarised by activity & workload
if ($IncludeActivityExplorer) {
    if (Get-Command Export-ActivityExplorerData -ErrorAction SilentlyContinue) {
        Write-ReviewLog "Collecting Activity explorer summary for the last $ActivityExplorerDays day(s)"
        $records = [System.Collections.Generic.List[object]]::new()
        $params  = @{
            StartTime    = (Get-Date).AddDays(-$ActivityExplorerDays).ToString('MM/dd/yyyy HH:mm:ss')
            EndTime      = (Get-Date).ToString('MM/dd/yyyy HH:mm:ss')
            OutputFormat = 'Json'
            PageSize     = 5000
        }
        $maxPages = 20
        $page     = 0
        try {
            do {
                $resp = Invoke-ReadOnlyCommand -Command 'Export-ActivityExplorerData' -Parameters $params | Select-Object -First 1
                if ($resp.ResultData) { foreach ($r in @($resp.ResultData | ConvertFrom-Json)) { $records.Add($r) } }
                $params['PageCookie'] = $resp.WaterMark
                $page++
            } while (-not $resp.LastPage -and $resp.WaterMark -and $page -lt $maxPages)

            $summary = $records | Group-Object -Property Activity, Workload | ForEach-Object {
                [pscustomobject]@{
                    Activity = $_.Group[0].Activity
                    Workload = $_.Group[0].Workload
                    Events   = $_.Count
                }
            } | Sort-Object Events -Descending
            $note = if ($page -ge $maxPages) { "Stopped at $maxPages pages; counts are partial." } else { '' }
            Export-ReviewData -Area $area -Name 'ActivityExplorerSummary' -Data @($summary) -Note $note `
                -Source "Export-ActivityExplorerData last $ActivityExplorerDays day(s), $($records.Count) records"
            # Detection volume by policy, rule, sensitive information type and label (counts and names only)
            try {
                Export-ReviewData -Area $area -Name 'DlpDetectionSummary' -Data @(ConvertTo-DetectionSummary -Records $records.ToArray()) -Note $note `
                    -Source "Export-ActivityExplorerData last $ActivityExplorerDays day(s), $($records.Count) records; counts only"
            }
            catch {
                Write-ReviewLog "Detection summary not built: $($_.Exception.Message)" -Level Warning
                Add-ReviewManifestEntry -Area $area -Name 'DlpDetectionSummary' -Status 'Failed' -Note $_.Exception.Message
            }
        }
        catch {
            Write-ReviewLog "Activity explorer not collected: $($_.Exception.Message)" -Level Warning
            Add-ReviewManifestEntry -Area $area -Name 'ActivityExplorerSummary' -Status 'Failed' -Note $_.Exception.Message
        }
    }
    else {
        Add-ReviewManifestEntry -Area $area -Name 'ActivityExplorerSummary' -Status 'Skipped' -Note 'Export-ActivityExplorerData not available'
    }
}
