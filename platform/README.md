# Purview review platform (first slice)

Customer projects, modular collection packages, a stored tenant snapshot and a licensing review. Local, zero dependencies, Node 18+. See `docs/PLAN-PLATFORM.md` for the roadmap.

## Run

```
node platform/server.js [--port 8780] [--data <folder>]
```

Default data folder is `%USERPROFILE%\PurviewPlatformData` (outside the repo; never commit it). The server binds to 127.0.0.1 only and prints a one-time URL with an API token, for example `http://127.0.0.1:8780/#token=...`.

## Workflow

1. Create a customer (name, tenant ID, optional SharePoint admin URL). Re-scans attach to the same customer.
2. Import collection packages, one per area. Any engineer with the right role can produce a package for their area; packages for a different tenant are rejected.
3. The snapshot merges per data set: the newest successful data set wins, and a newer failed one never erases older good data. Areas show current, partial, stale (over 30 days), failed or missing. Missing means not assessed.
4. The Licensing page compares purchased and assigned licences and the configuration found against licensed capabilities. It contains no pricing.
5. "Set current snapshot as baseline" records the package references for later comparison.

## Package format (`purview-collection-package/1`)

```json
{
  "schema": "purview-collection-package/1",
  "area": "Licensing",
  "tenantId": "<guid>",
  "collectedAt": "2026-11-04T12:00:00Z",
  "collector": { "account": "engineer@example.com" },
  "toolkitVersion": "1.9",
  "datasets": [ { "name": "SubscribedSkus", "status": "Success", "data": [] } ]
}
```

Dataset status is Success, Failed or Skipped. Success requires data. Packages containing secret-like keys are rejected.

Licensing data sets: `SubscribedSkus` (Graph `/subscribedSkus` value) and optional `UserLicenses` (`[{UserPrincipalName, AccountEnabled, SkuIds}]`) for per-user coverage.

## Convert an existing export

```
node platform/tools/pack-export.js <export folder> --tenant-id <guid> --out <folder> [--toolkit-version 1.9]
```

## Safety

Read-only with respect to tenants: the platform never connects to a tenant. Tenant data is stored only in the data folder. `config/license-map.json` plan names should be checked against Microsoft Learn before relying on them.

## Branding

The app and every export (Executive report, Baseline Catalog and Environment Review, in HTML and Word) follow the ECI Brand Guide (`../branding/BRAND.md`) using `../branding/brand.json`, the official ECI Marketing logos (colour on white, white on ECI Blue; originals in `../branding/source/`) and the self-hosted Poppins and Darker Grotesque fonts in `../branding/fonts/` (SIL Open Font License). `lib/brand.js` (Node) and `tools/_brand.py` (Python) read those files; update the brand by replacing them. HTML exports embed the logo and fonts as data URIs so they stay self-contained; Word uses Arial, the guide's system fallback. The app serves only allow-listed files under `/brand/`.

## Tests

```
cd platform; node --test test/
```

## Baseline assessment (tiers, checks, customer inputs)

Each customer has a target tier (Essentials, Standard, Advanced, Regulated; Advanced is the full control set for a general company and will take per-vertical packages later) and a set of customer inputs (alert mailbox, approved partner domains, approved AI apps and so on) set on the **Settings** page. The **Baseline assessment** page evaluates the stored snapshot with the checks in `lib/checks.js`:

- Each check declares the data it needs. Missing data is shown as "not assessed", never as a pass.
- Checks above the target tier show as "higher tier". Capabilities not found in the licensing review add a note that Microsoft charges apply per user.
- Each area is rated Aligned, Partly or Gap, and the tenant is placed on a five-stage maturity ladder.
- `config/references.json` maps check ids to Microsoft Learn pages.

Learn verification (Nov 2026): DLP simulation alerts staying out of the alerts console and Defender, label priority, Copilot DLP and its default policy (starts in simulation), Copilot retention location (now "Microsoft Copilot experiences"), Preservation Lock and audit on by default were confirmed. Corrected: the auto-labeling site limit is **1,000** explicitly selected sites per policy (100 policies per tenant), not 100; "DSPM for AI" is being merged into the unified Data Security Posture Management. Still to confirm directly: the Graph equivalent of `EnableAIPIntegration`, the per-feature licence table rows, and label count limits.

## Baseline Catalog report (per customer)

The **Reports** page builds a customer-specific version of the "Purview Baseline Catalog: Label Posture and DLP Controls" document from the stored snapshot: label posture, DLP controls, requirement coverage, Copilot and detection (DLP rules, detection volume split by enforced and simulation, Copilot audit trail), lifecycle and oversight, rollout and decisions, licensing and Evidence. Download it as a self-contained interactive HTML file (tabs, a baseline-level selector, expandable cards, search and filters; follows light/dark mode; print to PDF) or a Word document (needs Python on this computer; `tools/build_catalog_docx.py`). The catalog content lives in `config/catalog.json`. The label set is a baseline you can tailor per customer on **Settings** (untick baseline labels, add customer labels); left-out labels are listed in the report.

## Findings, trend and Environment Review

The **Findings and trend** page lists every finding with a stable id (check ids such as `DLP-ENFORCED`, and `CAP-LBL-*` / `CAP-PRT-*` for the Baseline Catalog labels and label-independent protections), a High/Medium/Low priority (`config/findings.json`) and what changed since the previous saved assessment and since the baseline. An assessment point is saved automatically after each import or collection run, or manually with **Save assessment point**; a point is only added when something changed. The **Environment Review** (HTML and Word, from Reports or the Findings page) adds a summary, findings with recommendations, changes, a remediation plan and the Baseline Catalog pages. Word output uses Python (`tools/build_catalog_docx.py`). Licensing coverage is per user when a toolkit 2.0 collection (`UserLicenses`) has been imported.

## Review requests (for an engineer with different access)

The **Review requests** page builds a read-only request package (`scripts\New-ReadOnlyReviewRequest.ps1`) by role, by specific checks, or for everything requestable. It needs no sign-in. Download the zip, send it to the engineer who has the access, then import what they return on **Collection and imports**. The local lookup folder (`...-KEEP-LOCAL`) is never offered for download.

## Review requests (for an engineer with different access)

The **Review requests** page builds a read-only request package (`scripts\New-ReadOnlyReviewRequest.ps1`) by role, by specific checks, for the roles with gaps in the latest access check, or for everything requestable. It needs no sign-in. Download the zip, send it to the engineer who has the access, then import what they return on **Collection and imports**. The local lookup folder (`...-KEEP-LOCAL`) is never offered for download.

## Access check results, scoped collection and reports

- The **Access check and collection** page shows the latest access check grouped by the role each gap must be requested from, and can run an **access-scoped collection** (`Start-PurviewReview-AccessScoped.ps1`) that collects only what the signed-in account can read. Both are imported automatically.
- The **Reports** page also builds the **Executive report** (HTML and Word) and runs the offline **analysis** and **baseline check** tools. The stored snapshot is written to a temporary export folder (`lib/materialise.js`), the Python tools in `tools/` read it, and the folder is deleted. These need Python 3 on the server.

## Access check and collection (run from the customer page)

The **Access check and collection** page runs the read-only toolkit scripts (`scripts\Test-ReviewAccess.ps1` and `scripts\Start-PurviewReview.ps1`) on this computer, signed in as the engineer, using the customer's stored tenant label and SharePoint admin URL. Output streams to the page, device-code sign-in details are shown when requested, and a finished collection is converted into packages and imported into the customer automatically, so the snapshot and assessment update straight away. One sign-in run at a time; runs can be cancelled. Requires PowerShell 7.2+ and the toolkit modules (install them with the original `ui` app's module installer if missing). Raw run output stays in the data folder under `customers\<id>\runs`. Anyone who cannot sign in to the tenant still uses **Collection and imports** with a package from another engineer.
