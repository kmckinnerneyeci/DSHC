# Projech conhext

**Owner:** Kevin McKinnerney, Microsoft Purview Principal Consultant, ECI (Product Management, Chicago).
**Sponsor:** Director, Microsoft Modern Work & AI Solutions.
**Status as of 9 Nov 2026:** review complete for ECI's own tenant; baseline drafted; `platform/` is the current app (branded, local mode) and is being prepared for Azure. See **Current state and handoff** at the end.

## hhe ask
The director asked for a review of what is configured in ECI's Microsoft Purview "and a list of recommendations/changes ... in the lines of what it would take to have it as a managed service." Separately he wants a catalog of "typical" configurations for customers, and noted that **inforcer** can "print" Purview configurations into tenants once they are built in ECI's base tenant.

So ECI's tenant is intended to become the **reference build** -> captured as an **inforcer template** -> deployed to customers -> with the **ELLA IQ Data Protect** managed service (SOC / Data Protect Service Manager / Sec Ops) running on top.

## Decisions so far
- Evaluate only the latest export: `PurviewReview-ECI-Scoped-20261027-162016` (27 Oct 2026, 16:20-16:38 CST).
- The reviewer account has Purview role groups but **not** Global Reader, SharePoint Admin or broad Exchange RBAC, so the access-scoped runner is the one used. Graph, SPO tenant settings, Exchange org/audit/mail-flow and compliance security filters are out of scope until access is granted.
- The ELLA IQ scenario matrix / storyboards will **not** be available. Recommendations reference only the Onboarding Playbook v2.1 and Operating Model v1.2.
- Cleaning up the ECI tenant is part of building the standard, not a separate project.
- The customer-facing recommendations doc ("Purview and AI") stays generic: no ELLA IQ / inforcer content.

## Source documents (in OneDrive / SharePoint, not in this repo)
| Document | Where | Notes |
|---|---|---|
| ELLA IQ Data Protect Onboarding Playbook v2.1 | Kevin's OneDrive | 12-week onboarding, Observe->Warn->Block->Automate, Learn Mode gates (TP >= 80%, FP <= 20%) |
| ELLA IQ Data Protect Operating Model v1.2 | Kevin's OneDrive | 3-tier SOC/DPSM/Sec Ops; pipeline Defender -> Elastic -> Swimlane -> ServiceNow -> ELLA IQ |
| Purview and AI.docx (original customer recommendations) | SharePoint: MicrosoftModernWorkplace / Shared Documents / General / Purview | Left unchanged |
| Purview and AI - ECI Recommended Baseline v2.docx | `docs/deliverables/` + OneDrive | Rewritten customer-facing version |
| ECI Purview Current State and Repeatable Customer Baseline.docx | `docs/deliverables/` + OneDrive | Current state vs Microsoft, baseline, ECI clean-up, ELLA updates |
| ECI-Purview-Review-Findings.html | `docs/deliverables/` | Interactive findings (17 opportunities) |

## Where to start in this repo
1. `docs/FINDINGS-ECI-2026-10-27.md` - what we found.
2. `docs/BASELINE.md` + `baseline/baseline-definition.json` - the standard.
3. `docs/ELLA-IQ-ALIGNMENT.md` - proposed changes to the service definition.
4. `docs/oEALTHCHECK-TOOL-REVIEW.md` - review of a colleague's health-check tool output; `docs/HEALTHCHECK-CODE-REVIEW.md` - review of its source (`external/purview-health-check`) and the plan to merge our work into it.
5. `docs/BACKLOG.md` - what to build next.

## Access preflight and review requests (Nov 2026)
`scripts/Test-ReviewAccess.ps1` predicts which checks the signed-in account can run; `scripts/New-ReadOnlyReviewRequest.ps1` packages the rest as read-only, pseudonymising scripts with plain-language explanations for admins who hold the needed role. Both are driven by `scripts/access-catalog.json`, which also maps each check to the health check tool's findings.

## Local web interface (Nov 2026)
`ui/` is a browser front end so consultants do not need the command line. `ui/server.js` (Node, no packages) listens on 127.0.0.1 only, needs a per-launch token, and can run only a fixed list of actions (preflight, requests, scoped/full review, summary, analysis, baseline, module install) with validated parameters. Sign-in is chosen in the UI: browser window (sets `PURVIEW_REVIEW_SIGNIN=Browser`, which `Get-ReviewSignInParameters` turns into `-DisableWAM`), device code (code shown in the page) or the Windows account picker. A fully serverless version is not possible because Exchange Online and Purview cmdlets have no browser-callable API.

## Current state and handoff (12 Nov 2026)
Read this section first when picking the work up in a new Copilot session or on another machine; everything below is on `main`. **Keep it current with every change** (procedure: "Session handoff" in `.github/copilot-instructions.md`).

**Apps**
- `platform/` is the **current app** (the scaled-out successor to `ui/`): customers, access check and collection, review requests, imports, snapshot, assessment, Baseline Catalog, Environment Review and Executive report. Run: `node platform/server.js` (Node 18+), then open the printed `http://127.0.0.1:8780/#token=...` link. Data lives in `%USERPROFILE%\PurviewPlatformData` (never commit it). Live collection needs PowerShell 7.2+ and the toolkit modules. Details: `platform/README.md`.
- `ui/` is the earlier single-tenant app; kept working but superseded.
- Application overview documents: `node tools/app-docs/build.js` writes `docs/deliverables/ECI-Purview-Review-Executive-Overview.html` (what the app does and covers) and `ECI-Purview-Review-Technical-Design.html` (architecture, flow and stack diagrams, Azure, security, API). Self-contained, branded; update the content in `tools/app-docs/executive.js` and `technical.js` when the app changes, then rebuild.
- Executive report (HTML + Word): `python tools/build_exec_report.py <export folder> --out <folder>`; also produced by both apps.
- Tests: `cd platform; node --test test/` and `cd ui; node --test test/`.

**Decisions**
- Handoff between Copilot sessions and machines is via the repo only: every change updates this section (rule added 9 Nov 2026).
- Target is a scaled app in **Azure**; local mode only simulates production. Storage and jobs go behind interfaces chosen by `PLATFORM_BACKEND=local|azure`. Phased plan: `docs/PLAN-PLATFORM.md`.
- Access: ECI consultants only (Entra sign-in); every consultant sees every customer; no per-customer access control. Keep the audit trail.
- Hosted collection from the POC container is blocked in tenants whose Conditional Access requires compliant devices or trusted locations (error 53003). Decision (11 Nov 2026): not worth solving in the POC; use request packages from a managed machine. When the app moves to the ECI prod tenant, give it a dedicated outbound IP and add it to the customer tenants' Conditional Access exclusions.
- **ECI branding** on the app and every export, per `branding/BRAND.md` (official palette and contrast rules, Darker Grotesque + Poppins, official Marketing logos only, sentence case). Single source: `branding/` read by `platform/lib/brand.js` and `tools/_brand.py`. Word uses Arial.

**Open items**
- Azure plan phase 1: storage is done (`PLATFORM_BACKEND=local|azure`, `platform/lib/store.azure.js`; Azure needs `AZURE_STORAGE_ACCOUNT` or `AZURE_STORAGE_CONNECTION_STRING`). Next: job record, queue and runner interfaces, then phase 6 hosting. Base decided: `platform/`. The Azure subscription for the Brownbear environment is empty and needs a sign-in to its tenant before anything is provisioned.
- Branding: SVG logos and a standalone symbol not yet supplied by Marketing; `branding/BRAND.md` is truncated in section 6. Legacy `tools/build_findings_html.py` and `tools/env-review/` are not rebranded.
- Detection for DLP on email, Teams and Copilot is **built** (11 Nov 2026, toolkit 2.1): rule-level DLP and Copilot checks, Copilot audit sample, detection volume, requirement coverage view. **Verify** the field names and licence service plans listed in `docs/DETECTION-GAPS-DLP-COPILOT.md` against a live tenant export; until then the three new licence features show "Not confirmed". Tenant-specific classifiers stay out of scope.
- Tests also include the PowerShell offline suite: `pwsh -NoProfile -File scripts/Tests/Test-ReviewAccess.Offline.ps1`.
- Items in `docs/BACKLOG.md` and `docs/KNOWN-ISSUES.md`.

**History**: PR #1 (preflight, review requests, `ui/`), PR #2 (Executive report, sign-in fixes), PR #3 (branding, running-collection fix, Azure plan), then direct pushes to main: interactive report layout, full rollout and decision detail, report CSS now uses brand tokens via `cssVars()`; detection-gaps note for DLP and Copilot (10 Nov 2026); detection checks, Copilot audit sample, requirement coverage and toolkit 2.1 (11 Nov 2026); Executive report aligned to the baseline assessment (rating, summary, gaps) and Activity explorer / DLP detection summaries requestable as counts-only checks, toolkit 2.5 (11 Nov 2026). Report set is now two deliverables: Executive report (short, leadership) and Environment Review (tabbed interactive report for implementers; the Baseline catalog is one of its tabs). The standalone Catalog and the Engineering analysis / Baseline check buttons are removed from the UI (routes kept). Request packages panel (on the Access check and collection page) has a Missing data by area panel: each missing area maps to the role that collects it, with one-click package or one combined package (image 0.11). Settings page lists every sensitivity label found in the imported tenant with a per-label decision (keep, rename, merge, retire, review; stored in labelPlan.existing). The Review and Word report show 'Current labels mapped to recommended labels' and 'Current DLP policies mapped to the baseline' (image 0.12). Toolkit 2.6: compliance security filters are collected by Start-PurviewReview.ps1 -IncludeSecurityFilters in a second search-only Purview sign-in (needs Organization Management and eDiscovery Administrator); off by default. Request packages collect them too: the check sits in the eDiscovery Administrator bundle (also needs Organization Management) and the package script does a second search-only Purview sign-in for it (image 0.14). Request page has optional administrator sign-in name and SharePoint admin URL (prefilled from the customer record); with both set the README run command is copy-paste ready (toolkit 2.8, image 0.15). Executive report priorities now derive from the baseline findings (align() rebuilds recs, area statuses and High/Medium/Low KPIs from the same findings as the Environment Review, so counts match; each High is its own recommendation, Medium/Low grouped by topic; areas without baseline checks show Not assessed) (image 0.16). Standing Global Admin count now reads the raw Graph role-member shape (_Parent, id, accountEnabled) as well as the older shape; it showed 0 for a real tenant before (image 0.17). New baseline check ADM-GA (topic Administrative access, High when 5 or more permanent Global Admins) so the access area and the Executive recommendation match the Environment Review (image 0.18). New baseline checks EDI-ADMINS and EDI-HOLDS (topic eDiscovery) so the eDiscovery area is assessed instead of Not assessed (image 0.19). Unmet findings are titled as the problem (for example 'No sensitivity labels are published to users') from config/gap-titles.json; the original requirement wording stays in finding.requirement and is used when the item is met (image 0.20). Request packages moved into a collapsible panel on the collection page and the separate nav item removed; overview snapshot cards are compact and expand for detail; customer nav order is Overview, Baseline assessment, Findings and trend, Reports, Access check and collection, Collection and imports, Licensing, Settings (image 0.21; Customers page is uniform name-only tiles plus a "+ Customer" tile that reveals the new-customer form). Docs and reports use a full-height left sidebar (header plus page nav, content on the right); no-labels message in Settings (image 0.23). Environment Review Summary: boxed sections Posture by area (Executive-style tiles with status At risk / Partially in place / In place derived from the findings of each area, the top open finding as headline and counts; clickable, filter the Findings page to that area), Where to start, and Alignment by area (expandable per-area list of aligned and not aligned checks); the report title, meta and baseline-level picker now sit in a banner at the top of the content and the sidebar holds only the logo and tabs, so it no longer scrolls; in the app the customer name in the sidebar links to the Overview and an All customers link sits at the bottom of the sidebar (no separate Customer heading); Alignment by area lists each area's checks (catalog labels and protections summarised on one line); the report header stays fixed and only the content scrolls; deployed as image 0.27 (12 Nov 2026). App landing page is now a portfolio Overview (`GET /api/portfolio`, `/#/`) covering only customers with a baseline set: average alignment score baseline vs current, High/Medium/Low open findings baseline vs current, resolved count, per-customer scores, over-time line and a table; sidebar has Overview, a Customers section with a "+ Customer" button (form at `#/new`) above alphabetical customer tiles, and the active customer expands to its sub-pages (`/api/customers?brief=1` feeds the list); not yet deployed (planned image 0.28). Image 0.29 adds the DLP controls reorder (current DLP policies first). Remove customer: Settings > Remove customer needs REMOVE typed; `DELETE /api/customers/:id` with `{confirm:'REMOVE'}` deletes the record, packages, baseline, assessments and run output on both backends (`Store.deleteCustomer`, image 0.30). Image 0.32 labels recommended items in DLP controls. Reports page has a sample Label help page download (`GET /api/customers/:id/label-help.html`, `lib/labelhelp.js`): an employee-facing "Find the right sensitivity label" wizard (question-by-question decision tree as in the Baseline Catalog finder, plus an All labels tab with search) built from the customer's label set in Settings; removed labels fall back to the next label in the chain, added labels become extra answers (image 0.33, wizard in image 0.35). Baseline assessment area tiles expand to list their checks with status, detail and recommended action; wording is now "meets recommendation" rather than "meets baseline" (image 0.35); the tile left bar uses the rating colour (green Aligned, amber Partly, red Gap; image 0.36). Requirement coverage on the assessment page is one uniform line per requirement (rating and title) that expands to each check with what was found, what is missing, why it matters and the recommendation; evidence now carries recommendation, why and problem (image 0.37). Reports and app pages use the full width of the window (width caps removed; image 0.38); the Executive report and tools/env-review shell lost their caps too, and the label help page is full width and follows the system light/dark scheme (image 0.39).

- **Azure infra deployed (dev).** Resource group `rg-purview-platform-dev` (East US, Brownbear subscription) from `platform/infra`: storage, Key Vault, ACR, Container Apps (internal ingress, placeholder image), Log Analytics, App Insights, managed identity. Not usable by consultants yet: needs hosted mode in `server.js` (bind 0.0.0.0, Host allow-list, Entra sign-in), then image build and `appImage`.


- **Hosted mode built (server.js).** PLATFORM_HOSTED=1 binds 0.0.0.0, enforces PLATFORM_ALLOWED_HOSTS, requires the Container Apps Entra identity headers and optionally PLATFORM_ALLOWED_GROUP; /healthz for probes; no API token when hosted. Bicep sets these. **Open:** create the Entra app registration and enable Container Apps authentication (needs the consultants group ID, passed as llowedGroupId), build and push the image (z acr build), set ppImage. Without Easy Auth configured the identity headers are not trustworthy, so keep ingress internal until then. 54 platform tests pass.


- **Platform live in POC (dev).** URL `https://ca-purview-platform-dev.delightfulmoss-feb5860d.eastus.azurecontainerapps.io`. Image `purview-platform:0.1` built in ACR (stage a clean context without node_modules, as `az acr build` from the repo root fails on long paths). Public ingress is on, with Container Apps Entra sign-in (app registration `ECI Purview Platform (POC)`, client ID in `main.bicepparam`; secret was passed on the command line at deploy and is not in the repo, rotate within 1 year). Access limited to Entra group `ECI Purview Platform Users (POC)` (ID in `main.bicepparam`). Redeploy needs `--parameters authClientSecret=<secret>` or the secret is blanked. **Verified:** redirect to Microsoft sign-in, `/healthz`. **Not yet verified:** a signed-in session (group claim check), report downloads, collection (pwsh is not in the image, so scans still run only on a consultant machine and are imported).


- **UI flow change.** Creating a customer now lands on the collection page. The overview has Run collection and Import buttons; Set/Reset baseline moved to the Baseline assessment page. Image not rebuilt yet (hosted POC still runs 0.1).


- **Client secret now in Key Vault.** Secret `auth-client-secret` in the platform vault (1 year expiry; rotate with `az ad app credential reset` then `az keyvault secret set`, then restart the revision). The container app reads it through its managed identity, so deploys need no secret parameter (supersedes the earlier `authClientSecret` note). Hosted POC now runs image `0.2` with the new collection and import flow.


- **Collection runs on the server (hosted).** Image `0.4` includes PowerShell 7.4 and ExchangeOnlineManagement and Microsoft.Graph.Authentication (`/opt/purview-modules`). In hosted mode the runner forces device-code sign-in and the UI shows only that option (`GET /api/config`). Run output is held in the container's temporary storage and imported to Blob Storage on completion; job state is in-process (single replica, lost on restart). Container is 1 vCPU, 2 GiB. **Not yet verified against a live customer tenant.** SharePoint admin module is not in the image (Windows-only), so the SharePoint area still needs import from a consultant machine. Later: move runs to Container Apps Jobs with durable job records.


- **Toolkit 2.2 (hosted Purview sign-in):** `Connect-IPPSSession` has no `-Device` switch, so in DeviceCode mode `Get-ReviewDeviceCodeToken` (Common module) gets a delegated token for the compliance resource via the device-code flow and passes it with `-AccessToken`. Verified live locally (labels and DLP policies read). Hosted image 0.5 deployed. Open: re-run collection in the hosted app; `Get-OrganizationConfig`/`Get-OMEConfiguration` still return a Microsoft server-side error (tenant-side, unresolved).


- **Toolkit 2.3:** the review-request template signs in to SharePoint with `-UseSystemBrowser` (WAM threw a native-interop error under PowerShell 7). Re-send the SharePoint request package regenerated from the platform.


- Hosted image 0.6 deployed (carries toolkit 2.3). Request packages are named by role and date, so regenerating on the same day reuses the same folder name.


- **Import accepts review-request zips:** drop the returned `RR-*.zip` on Collection and imports. `platform/lib/unzip.js` and `requestpack.js` turn `request-manifest.json` + `json/<Area>-<Name>.json` into per-area packages for the customer's tenant (checksums verified; `run-log.txt` is skipped because the template writes to it after hashing). Image 0.7.


- Fixed Settings page: nested form rows were printed as `[object HTMLLabelElement]` (UI helper now flattens nested arrays). Image 0.8.


- **Toolkit 2.4: combined request package.** `New-ReadOnlyReviewRequest.ps1 -Combined` (and a checkbox on Request packages (a collapsible panel on the collection page; #/c/<id>/requests redirects there), on by default) merges every selected role's checks into one script/zip, for one administrator holding several roles; checks they cannot read are recorded as failed and the rest complete. Works with By role, access-check gaps, Everything and Specific checks. Re-import the returned zip as usual.

