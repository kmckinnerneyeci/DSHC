# Plan: Purview Review plahform (nexh evolution)

Goal: move from independent local runs to an Azure-hosted service where each customer is a persistent project, an initial baseline is taken, later scans are compared against it, and every tenant has a standard snapshot that can be reviewed without signing in to the tenant.

## Decisions
- **Sign-in model: attended.** A consultant signs in for each run (browser or device code). Unattended scanning (GDAP or app consent) is a later option, not a dependency.
- **Base: `platform/` (decided 11 Nov 2026).** Port ideas from `external/purview-health-check` (scan diff, licence map, Bicep, Container Apps) into it rather than running two tools.
- **Hard rules unchanged:** read-only against tenants, tenant data stays in Azure storage and never in git, no dollar figures in outputs, toolkit version bump across all scripts and both runners on any script change.
- **Access: ECI consultants only, all customers.** One Entra ID group of ECI consultants signs in to the app; every member can see every customer. There is no per-customer access control.
- **Audit trail kept.** Record who imported, collected, exported and changed baselines or customer inputs, and when.
- **ECI branding** on the app and every export (HTML and Word), following the ECI Brand Guide in `branding/BRAND.md`. The brand lives in `branding/` (`brand.json`, official ECI Marketing logos, self-hosted fonts; Marketing originals including EPS vectors in `branding/source/`) and is read by `platform/lib/brand.js` and `tools/_brand.py`; replace the files there to update it everywhere. SVG logos and a standalone symbol were not supplied; web PNGs are derived from the originals by resizing and trimming transparent padding only.

## Phase 0 - Foundation
- Confirm the attended flow in the worker: Exchange/Purview cmdlets need PowerShell and a person completing sign-in, so a run starts from the UI and waits for the consultant to authenticate (device code shown in the browser).
- Decide how this toolkit's `scripts/` and `tools/` are consumed by the health check worker (shared collectors, one finding library).

## Phase 1 - Customer projects and baselines
- Customer record: tenant ID, display name, SharePoint admin URL, contacts, in-scope domains, baseline version, customer inputs (replaces `baseline/customer-inputs-template.json`).
- Every run belongs to a customer and is stored as a snapshot (manifest, normalised data, findings, score). The first run is flagged as the baseline.
- Comparison to baseline and to the previous run, using stable finding IDs with status New, Open, Improved, Resolved, Regressed, plus a score trend.

## Phase 2 - Standard tenant snapshot
- One schema for licensing (per user, by service plan), labels, DLP, retention, audit, Insider Risk, communication compliance, eDiscovery, roles and SharePoint sharing. Downstream code reads the schema, never raw cmdlet output.
- Tenant overview page with "last collected" and "not collected, because" for gaps; fleet view across customers.
- Pseudonymise by default.

## Phase 3 - Reports
- Server-side generation of the HTML and Word deliverables, driven by a single finding library (move F-xx text out of one-off scripts into config).
- Follow-up reports: progress since baseline, resolved items, remaining items, next roadmap.
- The Environment Review becomes a live view inside the app (engineer-focused: evidence, configuration detail, remediation steps). The executive overview and the Environment Review are exports (HTML, Word) generated from the customer page, from the same data, with the same five sections: Executive summary, Current state, Recommendations, Roadmap, Scope and method.
- The standalone `build-html.js` prototype (outside the repo) defines the target layout and should be ported into the app as the in-app view and export template.

## Modular collection and import
- Collection is split by area (for example Graph and licensing, Exchange, Security and Compliance, SharePoint), each runnable on its own by an engineer who holds the needed role, without the rest of the toolkit.
- Each module writes a self-describing JSON package: schema version, module name, tenant ID, collector account, collection time, toolkit version and the data sets. It stays read-only and contains no secrets.
- The app imports a package into the matching customer, validates the tenant ID against the customer project, and fills only the gaps for that area. Each data set records its source (app-run or imported, who, when) so the snapshot shows what is current and what is stale.
- Re-importing a newer package for the same area replaces the earlier one and is tracked as a new run for baseline comparison.
- Findings that depend on a missing area show as "not assessed" until its package is imported, rather than as a pass.

## Phase 4 - Look and navigation
- Shared stylesheet based on the executive overview, with a left side navigation rail instead of top tabs, in both the review UI (`ui/`) and the executive overview HTML.
- Target navigation: Customers, then per customer Overview, Findings, Licensing, Changes since baseline, Reports, Runs.

## Phase 5 - Hardening
- Entra-group access control, run audit trail, secret rotation, snapshot retention, Pester and PSScriptAnalyzer CI, documented read-only guarantee.

## Order
Phase 4 (started), then 0, 1, 2, 3, 5.

## Status: feature parity reached with the original ui/ app

Built in platform/ (see platform/README.md):
- Customer projects, JSON package import, per-area snapshots with gap-fill, baseline marking.
- Licensing review and tier-based assessment (Essentials, Standard, Advanced, Regulated).
- Per-customer Baseline Catalog report (HTML and Word) with a tailorable label plan.
- Collection runner: access check, full collection and access-scoped collection, with results grouped by role.
- Read-only review request packages for engineers with access, downloadable as a zip.
- Executive report (HTML and Word) plus the analysis and baseline-check tools, run from a snapshot.
- Findings and trend: one stable finding list (baseline checks plus Baseline Catalog capabilities for labels and label-independent protections) with High/Medium/Low priority, change against the previous saved assessment and the agreed baseline, and a score trend. Assessment points are saved automatically after each import.
- Environment Review report (HTML and Word) exported from the app: summary, findings with recommendations, changes, remediation plan and the Baseline Catalog pages.
- Toolkit 2.0: per-user licence assignment collector (UserLicenses); licensing review now measures coverage per user, excluding guests and respecting disabled service plans.
- Server-side only; the Setup page was dropped.

Outside the app: tools/env-review/ still holds the hand-authored Brownbear-style generators (findings in a git-ignored data/ file). The in-app Environment Review is generated from the assessment.

Next, in order:
1. Advanced-tier vertical packages.
2. Fleet view across customers.
3. Phase 5: Entra auth, Azure hosting, audit trail, CI.

Not yet verified: access-scoped collection against a live tenant.

## Path to Azure (agreed direction)

Local mode exists only to test and simulate the hosted app. Every backend piece sits behind an async interface with a local and an Azure implementation, chosen by `PLATFORM_BACKEND=local|azure`. One contract test suite runs against both (Azure through the Azurite emulator).

| Interface | Local | Azure |
|---|---|---|
| Customers and assessments | JSON files | Table Storage or Cosmos DB |
| Packages, run output, reports | Folders | Blob Storage |
| Job records and logs | JSON files | Table plus append blobs |
| Job queue | In-process | Storage Queue or Service Bus |
| Job runner | pwsh child process | Container Apps Jobs |
| Secrets | Env file | Key Vault |
| App sign-in | Start-up token | Entra ID (ECI consultants group) |

Phases:
1. **Storage and job interfaces** as above; `server.js` routes become async.
2. **Durable runs:** saved job records with a state machine, heartbeat, cancel by flag, and logs and device code read from the record so a run survives navigation and restarts. Device code is the only tenant sign-in when hosted.
3. **Snapshot cache:** build the snapshot and assessment on import and cache them instead of re-reading every package per request.
4. **Declarative checks** in `config/checks.json`, with coded handlers only for complex checks.
5. **Verify domain facts:** confirm the auto-labeling site limit on Microsoft Learn and keep it as one config value; validate access-scoped collection on the dev tenant.
6. **Hosting:** Bicep, Container Apps, Key Vault, Application Insights, Entra sign-in, audit trail, and CI (Node and contract tests, Pester, PSScriptAnalyzer, version-stamp check).

Order: 1, 2, 3, with 4 and 5 in parallel; 6 needs 1 and 2.

Decided 11 Nov 2026: `platform/` is the base. Phase 1 is done for storage (async `Store` with local and Azure Blob backends, one contract suite, tested against Azurite); the job queue and runner interfaces are still local only.

- **Azure infra deployed (dev).** Resource group `rg-purview-platform-dev` (East US, Brownbear subscription) from `platform/infra`: storage, Key Vault, ACR, Container Apps (internal ingress, placeholder image), Log Analytics, App Insights, managed identity. Not usable by consultants yet: needs hosted mode in `server.js` (bind 0.0.0.0, Host allow-list, Entra sign-in), then image build and `appImage`.


- **Hosted mode built (server.js).** PLATFORM_HOSTED=1 binds 0.0.0.0, enforces PLATFORM_ALLOWED_HOSTS, requires the Container Apps Entra identity headers and optionally PLATFORM_ALLOWED_GROUP; /healthz for probes; no API token when hosted. Bicep sets these. **Open:** create the Entra app registration and enable Container Apps authentication (needs the consultants group ID, passed as llowedGroupId), build and push the image (z acr build), set ppImage. Without Easy Auth configured the identity headers are not trustworthy, so keep ingress internal until then. 54 platform tests pass.


- **Platform live in POC (dev).** URL `https://ca-purview-platform-dev.delightfulmoss-feb5860d.eastus.azurecontainerapps.io`. Image `purview-platform:0.1` built in ACR (stage a clean context without node_modules, as `az acr build` from the repo root fails on long paths). Public ingress is on, with Container Apps Entra sign-in (app registration `ECI Purview Platform (POC)`, client ID in `main.bicepparam`; secret was passed on the command line at deploy and is not in the repo, rotate within 1 year). Access limited to Entra group `ECI Purview Platform Users (POC)` (ID in `main.bicepparam`). Redeploy needs `--parameters authClientSecret=<secret>` or the secret is blanked. **Verified:** redirect to Microsoft sign-in, `/healthz`. **Not yet verified:** a signed-in session (group claim check), report downloads, collection (pwsh is not in the image, so scans still run only on a consultant machine and are imported).


- **Client secret now in Key Vault.** Secret `auth-client-secret` in the platform vault (1 year expiry; rotate with `az ad app credential reset` then `az keyvault secret set`, then restart the revision). The container app reads it through its managed identity, so deploys need no secret parameter (supersedes the earlier `authClientSecret` note). Hosted POC now runs image `0.2` with the new collection and import flow.


- **Collection runs on the server (hosted).** Image `0.4` includes PowerShell 7.4 and ExchangeOnlineManagement and Microsoft.Graph.Authentication (`/opt/purview-modules`). In hosted mode the runner forces device-code sign-in and the UI shows only that option (`GET /api/config`). Run output is held in the container's temporary storage and imported to Blob Storage on completion; job state is in-process (single replica, lost on restart). Container is 1 vCPU, 2 GiB. **Not yet verified against a live customer tenant.** SharePoint admin module is not in the image (Windows-only), so the SharePoint area still needs import from a consultant machine. Later: move runs to Container Apps Jobs with durable job records.


- **Toolkit 2.2 (hosted Purview sign-in):** `Connect-IPPSSession` has no `-Device` switch, so in DeviceCode mode `Get-ReviewDeviceCodeToken` (Common module) gets a delegated token for the compliance resource via the device-code flow and passes it with `-AccessToken`. Verified live locally (labels and DLP policies read). Hosted image 0.5 deployed. Open: re-run collection in the hosted app; `Get-OrganizationConfig`/`Get-OMEConfiguration` still return a Microsoft server-side error (tenant-side, unresolved).



## Status (13 Nov 2026)

Live in the POC (image 0.68, toolkit 2.15): hosted app-only collection as Container Apps Job executions with durable job records, tenant onboarding (consent link and tenant-pinned role script), account team read-only role and customer-request flow, portfolio overview, partial-run status, label help page. First real customer collection (K2EM) succeeded; role group members now read from the group listing (verify next run). Supersedes the earlier device-code and in-process runner notes above. Open: move the collector app to ECI's tenant, security-filter role-group steps, audit trail, CI, certificate rotation before Nov 2027.
