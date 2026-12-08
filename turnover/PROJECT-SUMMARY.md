# Project summary

## 1. Why this exists
The Director, Microsoft Modern Work & AI Solutions, asked for a review of ECI's own Microsoft Purview configuration and "a list of recommendations/changes ... in the lines of what it would take to have it as a managed service". He also wanted a catalog of typical customer configurations, and noted that **inforcer** can deploy Purview configuration into tenants once built in ECI's base tenant.

Resulting strategy: ECI's tenant becomes the **reference build** -> captured as an **inforcer template** -> deployed to customers -> **ELLA IQ Data Protect** (SOC / Data Protect Service Manager / Sec Ops) runs on top. The review tooling grew into a platform that assesses any customer against the same baseline.

## 2. What was delivered
| Area | Deliverable | Where |
|---|---|---|
| Review of ECI's tenant | 17 opportunities, interactive findings, current state vs Microsoft, ECI clean-up stages | `docs/FINDINGS-ECI-2026-10-27.md`, `docs/deliverables/` |
| Customer baseline | Tiered, machine-readable standard, `BL-` naming, customer inputs sheet | `docs/BASELINE.md`, `baseline/` |
| ELLA IQ alignment | Recommended changes to the service definition | `docs/ELLA-IQ-ALIGNMENT.md` |
| Customer recommendations | "Purview and AI - ECI Recommended Baseline v2" (generic, no ELLA IQ / inforcer content) | `docs/deliverables/` |
| Read-only toolkit (v2.18) | Runners, shared module with read-only allow list, 11 collectors, access preflight, request packs | `scripts/` |
| Offline analysis | Baseline check, deeper checks, executive report (HTML + Word), SharePoint inheritance report | `tools/` |
| Platform app (image 0.82) | Multi-customer web app, local and Azure-hosted | `platform/` |
| Earlier local UI | Single-tenant app, superseded but working | `ui/` |
| Health-check tool review | Review of a colleague's tool and merge plan | `docs/HEALTHCHECK-*.md`, `external/` |
| App documentation | Executive overview, technical design, IT briefing, demo guide (built, branded HTML) | `tools/app-docs`, `docs/deliverables/` |
| Migration plan | Moving from the POC to ECI's tenant, IT list, steps, rollback | `docs/MIGRATION-ECI-TENANT.md` |

## 3. Architecture in brief
```mermaid
flowchart LR
  C[Consultant / account team] -->|Entra sign-in| W[Container App: platform/server.js]
  W --> S[(Blob storage: customers, packages, assessments)]
  W -->|start execution| J[Container Apps Job: jobrunner.js + pwsh toolkit]
  J -->|certificate app-only, GET only| T[Customer tenant: Graph, Exchange, Purview, SharePoint]
  J --> S
  W --> R[Python report builders: Executive, Environment Review, Word]
  K[(Key Vault: collector PFX, auth secret)] --> W
  K --> J
```
- **Platform** (`platform/`): zero-dependency Node 18+ server and vanilla JS single-page app. Storage and jobs sit behind interfaces chosen by `PLATFORM_BACKEND=local|azure`. Roles come from two Entra groups (consultants, read-only account team). `PLATFORM_DEMO=1` gives the demo mode.
- **Collection**: one multi-tenant Entra app ("collector") signs in by certificate; customer Global Admin approves a consent link and runs a generated role script (Global Reader, Compliance Administrator, Security Reader). Alternative: customer-owned app registration script. Other routes: request packs returned as zips, or manual import.
- **Snapshot**: newest successful data set per area wins; a later failed data set never erases good data; areas show current, partial, stale (>30 days), failed or missing (missing = not assessed, never a pass).
- **Assessment**: findings are checked against the tiered baseline; the same findings drive the Executive report, the Environment Review and the trend. Accepted risks (reason and name required) drop out of open counts but stay visible.
- **Reports**: Python standard library only, branded from `branding/`.

## 4. Hard rules that shaped the code
Read-only against tenants (allow list `Get-*`, `Search-UnifiedAuditLog`, `Export-ActivityExplorerData`; Graph and SharePoint GET only); tenant exports never committed; every script carries `# ToolkitVersion` checked by both runners; all exports go through `Export-ReviewData` / `ConvertTo-SafeValue`; collectors never throw the whole phase; distribution status read per policy; ECI brand guide on every output; no dollar figures in customer material. Full list: `.github/copilot-instructions.md`.

## 5. Domain facts to keep verifying on Microsoft Learn
DLP in simulation mode never reaches the alerts console or Defender, so "Observe" means enabled + audit-only actions + alerts. Label priority: higher number = more sensitive. Use `EncryptionEnabled` from `Get-Label`. SharePoint auto-labelling: 1,000 explicit sites, 100 policies per tenant. Copilot interactions have their own retention location. Retention label publishing alone does not retain content. Preservation Lock is irreversible: always flag it. Purview licensing is per user.

## 6. Key decisions (chronological highlights)
- Evaluate only the 27 Oct 2026 export; reviewer lacked Global Reader, so an access-scoped runner and an access preflight were built.
- ELLA IQ scenario matrix unavailable; recommendations cite only Playbook v2.1 and Operating Model v1.2.
- 11 Nov: base is `platform/` (not the colleague's health-check tool); target is Azure; consultants see all customers; audit trail kept.
- 11 Nov: hosted collection blocked by customer Conditional Access (error 53003) is not solved in the POC; use request packs, and in production give the app a dedicated outbound IP.
- Collector holds `Sites.FullControl.All` because SPO tenant settings need it; accepted because ECI administers these environments and the toolkit only issues GETs.
- Account team is read-only; demo is a separate environment with synthetic data.
- Publisher verification (MPN ID, verified `eci.com`) is required before real customers; recommended URL `purviewreview.eci.com`.

## 7. Status and quality
- Tests (8 Dec 2026): platform 74/74, ui 10/10, Python 3/3, PowerShell offline 59/59. One platform test depended on the calendar (a fixture aged past the 30-day stale rule) and was fixed.
- Verified live: Graph, Exchange and Purview app-only collection against one tenant; hosted job execution start; Entra redirect; healthz.
- **Not verified live:** SharePoint inheritance collector and full scan (2.18), customer-owned app role script, DLP/Copilot field names and licence plans (`docs/DETECTION-GAPS-DLP-COPILOT.md`), job `stop`, signed-in group-claim check in hosted POC, the whole migration procedure.

## 8. Lessons learned
See `docs/KNOWN-ISSUES.md` for tool and API pitfalls (reserved parameter names, WAM sign-in, JSON key casing, per-policy distribution reads, role-based cmdlet availability). Practical: build images from a clean staging folder (long-path failures), and role group member lookups are slow.

## 9. Backlog headline
Move to ECI's tenant; Pester and PSScriptAnalyzer CI; live-test 2.18 and detection checks; freeze baseline v1.0 and map to inforcer objects; extend `check_baseline.py` to compare settings; scan-to-scan drift; discovery mode for ELLA IQ; separate reviewed change scripts for the ECI clean-up. Detail in `OPEN-ITEMS.md` and `docs/BACKLOG.md`.
