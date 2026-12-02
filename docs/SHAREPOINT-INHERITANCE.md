# SharePoint permission inheritance report

Shows where permission inheritance is broken in SharePoint (items with unique permissions) and who that exposes content to.

## Sources
| Level | Source | How it gets into the export |
|---|---|---|
| Site | Data access governance **Site permissions** report (SharePoint Advanced Management) | Collected by default in the SharePoint phase: reads the latest completed report from the tenant, or `-DagReportCsv <file>` |
| Folder / file | `scripts/Invoke-SharePointFullScan.ps1` (read-only, PnP.PowerShell, certificate or interactive sign-in; download from the app: Access check and collection > SharePoint full collection) | import its JSON on Collection and imports, or pass the CSV with `-SharePointItemScanCsv <file>` |

The toolkit never creates the Data access governance report (`Start-*` is blocked). A SharePoint admin runs it in
SharePoint admin center > Reports > Data access governance > Site permissions. The first report takes up to 5 days.

When the Data access governance report or the folder/file scan is missing, the collector logs a warning (and a Skipped manifest entry) pointing the engineer to the app's SharePoint full collection download. An older SharePoint module only warns; it never stops the run.

## Run
```powershell
.\Start-PurviewReview.ps1 -UserPrincipalName you@eci.com -SharePointAdminUrl https://<tenant>-admin.sharepoint.com -Phase SharePoint
```
```bash
python tools/build_sharepoint_report.py <export folder> --customer "Contoso"
python tools/build_sharepoint_report.py --dag-csv "broken inheritance.csv" --out report.html --customer "Contoso"   # without a tenant run
```

## What the report shows
- Executive summary and headline numbers: sites affected, unique-permission items, concentration in the top sites,
  organization-wide and Anyone links, Everyone / Everyone except external users grants, guest permissions.
- Charts: sites with the most broken inheritance (split by org-wide sharing links), spread across sites, site exposure rating.
- Findings and recommendations, and a sortable, searchable site table with CSV export.
- With folder/file data: risk-rated explorer (site > library > folder), who has access on each item, quick wins
  (items whose permissions match their parent).

Exposure rating: Critical = Anyone links or "Everyone"; High = "Everyone except external users" or guests;
Medium = organization-wide links; Low = other unique permissions only.

## Notes
- The report contains site names and (with folder data) user names: handle it like the export, never commit it.
- Verify on first run: the column names of the downloaded report and the property names returned by
  `Get-SPODataAccessGovernanceInsight` (the collector matches them loosely and logs what it could not find).
