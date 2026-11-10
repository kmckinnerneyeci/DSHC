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
./Install-Prerequisites.ps1   # installs SharePoint too; add -SkipSharePoint to omit it
```

Or double-click `Install-Prerequisites.cmd` (installs PowerShell 7 via winget if missing, then the modules and Node.js). Options: `-SkipSharePoint`, `-CheckOnly`, `-UseCurrentUserScope`. It only installs local software; it does not touch any tenant.

Modules are saved to `%LOCALAPPDATA%\PurviewReview\Modules` (override with `$env:PURVIEW_REVIEW_MODULES`); the toolkit adds that folder to `PSModulePath` when it loads. **Why:** when Documents is synced by OneDrive, OneDrive can rename `Documents\PowerShell` to `PowerShell-<COMPUTERNAME>`, so `Install-Module -Scope CurrentUser` reports success but the modules are never found. Modules already installed in the normal locations are still used.

## Web interface

`ui\Start-ReviewUI.cmd` starts a local page that runs these scripts without the command line (Node.js 18+ is needed; the launcher explains how to install it). See `ui\README.md`. Sign-in for a script started from the page is controlled by `PURVIEW_REVIEW_SIGNIN`, which `Get-ReviewSignInParameters` reads: `Browser` adds `-DisableWAM` (sign-in opens in the browser), `DeviceCode` uses `-Device` where the cmdlet supports it and `-UseDeviceCode` for Graph. When it is not set, the scripts behave exactly as before.

SharePoint sign-in goes through `Connect-ReviewSharePoint`. `Connect-SPOService` has no timeout of its own and fails at once if its sign-in window closes ("User canceled authentication" / "No valid OAuth 2.0 authentication session exists"). The helper retries for up to 300 seconds (set `$env:PURVIEW_REVIEW_SPO_TIMEOUT` to change this) and, when started from the page, signs in through the system browser (`-UseSystemBrowser`).

## Access preflight and read-only review requests

Run the preflight before a review to see what the signed-in account can read and which role to ask for the rest. It signs in to each service and checks which catalog cmdlets the session exposes; Exchange Online and Security & Compliance PowerShell only load the cmdlets your roles allow. It test-reads each Graph check (first page, discarded) and, with `-SharePointAdminUrl`, `Get-SPOTenant`. Nothing else is collected.

```powershell
.\Test-ReviewAccess.ps1 -TenantLabel Contoso -UserPrincipalName you@eci.com -SharePointAdminUrl https://<tenant>-admin.sharepoint.com
.\Test-ReviewAccess.ps1 -Workload Purview -Probe -ResolveRoles      # also test-read each check; list RBAC roles for missing cmdlets
.\Start-PurviewReview.ps1 -UserPrincipalName you@eci.com -PreflightOnly   # same, from the main runner
```

Output (`AccessPreflight\AccessPreflight-<label>-<time>\`): `access-preflight.json`, `.csv` and `.md`. Each check is marked **Ready**, **Partial** (runs with limited results, for example eDiscovery cases you are not a member of), **Not available** or **Not checked**, and gaps are grouped by the role to request.

For the gaps, generate **read-only review requests**: one package per role, for an admin who already holds it.

```powershell
.\New-ReadOnlyReviewRequest.ps1 -PreflightPath .\AccessPreflight\<folder>\access-preflight.json -TenantLabel Contoso
.\New-ReadOnlyReviewRequest.ps1 -Bundle sharepoint-admin -TenantLabel Contoso      # or -CheckId / -All
.\Test-ReviewAccess.ps1 -TenantLabel Contoso -GenerateRequests                     # preflight and requests in one step
```

Each package (`ReviewRequests\RR-<label>-<role>-<date>\`) contains:
- `Invoke-ReadOnlyReviewRequest.ps1`: self-contained, `Get-*` and Graph GET only, checked by an allow list before every call. The generator also verifies it with the PowerShell parser and deletes the package if any other command appears.
- `README.md`: what it reads (exact commands), why, what it does not do, privacy protections, and how the admin can verify the script themselves (hash and a one-line parser check).
- `COVER-NOTE.md`: a short email body. `SHA256.txt`: the script hash.

By default the script pseudonymises email addresses, names and SharePoint site paths with a per-run random key before anything is written. It never reads content, search queries, keyword lists, audit logs or activity. The admin can run `-ListOnly` first to see the commands without signing in. The admin returns a zip; the token lookup table stays with them.

`access-catalog.json` is the single list of checks: command or Graph URI, required parameters, role bundle, data class, properties to exclude or pseudonymise, and the matching health check findings. Offline tests: `pwsh -NoProfile -File .\Tests\Test-ReviewAccess.Offline.ps1`.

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

From version 2.1 the Exchange phase also samples Copilot interaction audit records (`Search-UnifiedAuditLog -RecordType CopilotInteraction`, last 7 days, up to 50 records; change with `-CopilotAuditDays` and `-CopilotAuditSampleSize`, or turn off with `-SkipCopilotAuditSample`). Only counts and field names are exported (`Audit/CopilotInteractionSample`), never users, files or prompt text. With `-IncludeActivityExplorer`, the Purview phase also exports `Audit/DlpDetectionSummary`: DLP match counts by policy, rule, sensitive information type and label, with no user or file names.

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

`Tenant-UserLicenses` (toolkit 2.0) lists each user's UPN, enabled state, member/guest type, assigned SKU ids and disabled service plans (Graph `/users`, read only, no extra scope beyond `Directory.Read.All`). It lets the platform assess licence coverage per user.

> **Handling:** the output contains admin and user names, UPNs and policy scopes. Store it in the ECI engagement location and do not email it.

## Items to capture manually in the portals (no supported read cmdlet)
- Trainable classifiers (custom classifiers and their status)
- Endpoint DLP device onboarding counts (Purview > Settings > Device onboarding, or Defender)
- Content explorer coverage. `Export-ContentExplorerData` is read-only but runs per label or SIT, so add it separately if it is needed.
- Compliance Manager score and improvement actions
- Adaptive Protection settings, DSPM recommendations and data risk assessments
- Purview Data Map and Unified Catalog (Azure and multicloud data governance)
- Information Protection scanner clusters and content scan jobs (portal, or the scanner server)
