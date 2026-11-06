# Plan: Purview Review platform (next evolution)

Goal: move from independent local runs to an Azure-hosted service where each customer is a persistent project, an initial baseline is taken, later scans are compared against it, and every tenant has a standard snapshot that can be reviewed without signing in to the tenant.

## Decisions
- **Sign-in model: attended.** A consultant signs in for each run (browser or device code). Unattended scanning (GDAP or app consent) is a later option, not a dependency.
- **Base:** build on `external/purview-health-check` (Express web app, scan worker on Azure Container Apps, Storage tables/queue/blobs, Key Vault, Bicep, scan diff, licence map). Port this toolkit's collectors and baseline checks into it rather than running two tools.
- **Hard rules unchanged:** read-only against tenants, tenant data stays in Azure storage and never in git, no dollar figures in outputs, toolkit version bump across all scripts and both runners on any script change.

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

## Phase 4 - Look and navigation
- Shared stylesheet based on the executive overview, with a left side navigation rail instead of top tabs, in both the review UI (`ui/`) and the executive overview HTML.
- Target navigation: Customers, then per customer Overview, Findings, Licensing, Changes since baseline, Reports, Runs.

## Phase 5 - Hardening
- Entra-group access control, run audit trail, secret rotation, snapshot retention, Pester and PSScriptAnalyzer CI, documented read-only guarantee.

## Order
Phase 4 (started), then 0, 1, 2, 3, 5.
