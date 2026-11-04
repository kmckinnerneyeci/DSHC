# ECI Microsoft Purview environment review: read-only collection scripts

These scripts collect the configuration data needed for a full Microsoft Purview review of the ECI tenant. They save JSON and CSV evidence, a manifest and a first-pass findings summary. **They only read data and change nothing in the tenant.**

## How the scripts stay read-only
- Every Exchange, Purview and SharePoint call goes through `Invoke-ReadOnlyCommand`. It allows only `Get-*` cmdlets plus two named read-only exports: `Search-UnifiedAuditLog` and `Export-ActivityExplorerData`. It blocks any other verb before the call runs.
- Microsoft Graph calls go through `Get-ReviewGraphData`, which sends **HTTP GET** requests only and requests delegated **read** scopes: `Organization.Read.All`, `Directory.Read.All`, `RoleManagement.Read.Directory` and `SharePointTenantSettings.Read.All`.
- The only writes are local: the output folder, the logs and the transcript on the machine that runs the review.

> **Graph consent:** if *Microsoft Graph Command Line Tools* has not yet been granted the read scopes above, sign-in asks for consent. Granting admin consent changes the tenant, so agree it with ECI first or leave out the Graph phase (`-Phase Exchange,SharePoint,Purview`).

## Prerequisites
| Item | Requirement |
|---|---|
| PowerShell | 7.2 or later. The SharePoint phase works best on Windows. |
| Modules | `ExchangeOnlineManagement` 3.4+, `Microsoft.Graph.Authentication` 2.x and `Microsoft.Online.SharePoint.PowerShell` (SharePoint phase only) |
| Entra role | **Global Reader**, which covers Graph, Exchange and most Purview configuration reads. Exchange Online only loads the cmdlets your RBAC roles allow, so without Global Reader (or the Exchange **View-Only Organization Management** and **View-Only Audit Logs** roles) most Exchange data sets show as *Skipped*. |
| Purview role groups (for complete results) | **eDiscovery Manager** as an eDiscovery Administrator, to see every case. **Insider Risk Management** (Admins or Analysts) for IRM policies. **Communication Compliance** (Admins or Analysts) for CC policies. A role that grants Activity explorer access, for `-IncludeActivityExplorer`. |
| SharePoint | SharePoint Online PowerShell requires the **SharePoint Administrator** role; Global Reader returns *unauthorized*. The scripts run only `Get-SPOTenant` and `Get-SPOSite`. Without that role, sharing settings still come through Graph, but the label integration settings need a portal check. |

```powershell
Install-Module ExchangeOnlineManagement, Microsoft.Graph.Authentication -Scope CurrentUser
Install-Module Microsoft.Online.SharePoint.PowerShell -Scope CurrentUser   # optional
```

## Access-scoped run (recommended for the current reviewer account)
`Start-PurviewReview-AccessScoped.ps1` collects only what the reviewer account can read. It skips Microsoft Graph, SharePoint Online PowerShell and the restricted Exchange cmdlets. It collects the Exchange retention policies, retention tags and PAM approval policies, plus every Purview area. In the summary, the excluded areas are marked *Out of scope* rather than *Not collected*.
```powershell
.\Start-PurviewReview-AccessScoped.ps1 -UserPrincipalName kmckinnerney@eci.com
.\Start-PurviewReview-AccessScoped.ps1 -UserPrincipalName kmckinnerney@eci.com -SkipExchange   # Purview only, one sign-in
```

## Running the full review
```powershell
# Standard configuration review (all phases)
.\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -SharePointAdminUrl https://<tenant>-admin.sharepoint.com

# Full review including per-mailbox, per-site and Activity explorer data
.\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -SharePointAdminUrl https://<tenant>-admin.sharepoint.com `
    -IncludeMailboxInventory -IncludeSiteInventory -IncludeActivityExplorer -ActivityExplorerDays 14

# Graph sign-in falls back to device code automatically if the WAM window fails; to force it:
.\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -Phase Graph -UseDeviceCode

# Run one phase only
.\Start-PurviewReview.ps1 -UserPrincipalName kmckinnerney@eci.com -Phase Purview

# Rebuild the findings summary offline from an existing output folder
.\Build-ReviewSummary.ps1 -ReviewPath .\PurviewReviewOutput\PurviewReview-ECI-<timestamp>
```
Each service prompts for its own interactive sign-in. Each collector runs in its own error boundary, so one failure is logged in the manifest and the run carries on. Warning noise from the Purview cmdlets is suppressed. The Exchange session is disconnected before the Purview session starts, so cmdlets that share a name, such as `Get-RoleGroup`, read from the correct service.

## What is collected
| Phase / script | Data sets |
|---|---|
| **Graph**: `01-Graph-TenantAndLicensing.ps1` | Organization, verified domains, subscribed SKUs, Purview-related service plans, active Entra role members, PIM-eligible assignments |
| **Exchange**: `02-EXO-MessagingCompliance.ps1` | Org config (mailbox audit default, auto-expanding archive, Customer Lockbox), unified audit log ingestion, IRM, OME, RMS templates, Customer Key DEPs, mail flow rules, journal rules, MRM policies and tags, PAM approval policies, a 48-hour audit sample (operation metadata only). Optional: per-mailbox hold, archive, retention and audit state, plus inactive mailboxes. |
| **SharePoint**: `03-SPO-TenantSettings.ps1` | Tenant settings (sensitivity labels for Office files and PDFs, sharing). Optional: site inventory with container labels. |
| **Information Protection**: `04` | Sensitivity labels (with detailed actions), label policies, auto-labeling policies and rules, tenant policy config including Endpoint DLP global settings |
| **DLP**: `05` | DLP policies with distribution detail, DLP rules, sensitive information types, rule packages, keyword dictionaries, EDM schemas |
| **Data Lifecycle and Records**: `06` | Retention policies and rules, app retention (Teams private channels, Viva Engage, Copilot and AI apps), retention labels, adaptive scopes, file plan descriptors, event types and events |
| **eDiscovery**: `07` | Standard and Premium cases, case holds with distribution status, hold rules, content searches, eDiscovery Administrators |
| **Audit and alerts**: `08` | Audit retention policies, alert policies. Optional: Activity explorer summary by activity and workload. |
| **Risk and compliance**: `09` | Insider Risk policies, Communication Compliance policies and rules, Information Barrier policies, segments and application status, DSPM for AI collection policies |
| **RBAC**: `10` | Purview role groups and members, compliance security filters, management roles |

## Output
```
PurviewReview-ECI-<timestamp>\
  ReviewSummary.md     first-pass findings grouped by area (OK / REVIEW / GAP / info / n/c)
  Findings.csv         the same findings as a table, for the report
  manifest.csv/json    every data set with Success/Failed/Skipped, item count and source cmdlet
  run-info.json        who ran it, when, phases, module versions, tenant ID
  json\                full-fidelity evidence, one file per data set (Area-Name.json)
  csv\                 flattened copies for Excel
  logs\                collection.log and the PowerShell transcript
```
A **Skipped** data set means the cmdlet was not present in the session: the service is not connected, the role is not assigned, the feature is not licensed or the cmdlet has been retired. A **Failed** data set records the error message. An empty result in a role-gated area does not prove that the feature is unconfigured.

> **Handling:** the output contains admin and user names, UPNs and policy scopes. Store it in the ECI engagement location and do not email it.

## Items to capture manually in the portals (no supported read cmdlet)
- Trainable classifiers (custom classifiers and their status)
- Endpoint DLP device onboarding counts (Purview > Settings > Device onboarding, or Defender)
- Content explorer coverage. `Export-ContentExplorerData` is read-only but runs per label or SIT, so add it separately if it is needed.
- Compliance Manager score and improvement actions
- Adaptive Protection settings, DSPM recommendations and data risk assessments
- Purview Data Map and Unified Catalog (Azure and multicloud data governance)
- Information Protection scanner clusters and content scan jobs (portal, or the scanner server)
