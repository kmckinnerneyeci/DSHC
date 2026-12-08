# Purview baseline development kit

Read-only Microsoft Purview review toolkit, offline analysis tools, and design docs for ECI's repeatable customer baseline (inforcer template) and the ELLA IQ Data Protect service.

> Start with **`.github/copilot-instructions.md`** (rules GitHub Copilot follows in this repo) and **`docs/CONTEXT.md`**.

## Quick start

### 0. Easiest: the local web interface (Windows, PowerShell 7.2+, Node.js 18+)
Double-click **`ui\Start-ReviewUI.cmd`** (or run `pwsh ui\Start-ReviewUI.ps1`). It opens a page in your browser that checks and installs the PowerShell modules, runs the access preflight, creates read-only review requests, runs the collection with browser-based sign-in, and runs the summary, analysis and baseline check. It runs on this computer only; results are kept in `%USERPROFILE%\PurviewReviewWorkspace`. Details: `ui/README.md`.

### 1. Collect (Windows, PowerShell 7.2+)
```powershell
.\scripts\Install-Prerequisites.ps1   # modules (incl. SharePoint) go to %LOCALAPPDATA%\PurviewReview\Modules (OneDrive-safe); add -SkipSharePoint to omit SharePoint
cd scripts
# Access preflight first: what this account can read, and which role to ask for the rest
.\Test-ReviewAccess.ps1 -TenantLabel Contoso -UserPrincipalName you@eci.com -SharePointAdminUrl https://<tenant>-admin.sharepoint.com
# Read-only review requests (script + plain-language README) for admins who hold the missing roles
.\New-ReadOnlyReviewRequest.ps1 -PreflightPath <AccessPreflight folder>\access-preflight.json -TenantLabel Contoso
# Access-scoped run (what the current reviewer account can read)
.\Start-PurviewReview-AccessScoped.ps1 -UserPrincipalName you@eci.com
# Full run (needs Global Reader; SharePoint Admin for SPO)
.\Start-PurviewReview.ps1 -UserPrincipalName you@eci.com -SharePointAdminUrl https://<tenant>-admin.sharepoint.com -UseDeviceCode
```
Output lands in `scripts/PurviewReviewOutput/PurviewReview-*` (git-ignored). Details: `scripts/TOOLKIT-README.md`.

### 2. Analyze (any OS, Python 3.9+, no packages)
```bash
python tools/analyze_export.py <export folder or .zip>            # deeper checks we ran by hand
python tools/check_baseline.py <export folder or .zip>            # baseline gap/drift check
python tools/analyze_export.py samples/PurviewReview-Synthetic    # try it on synthetic data
```

### 3. Report
- `scripts/Build-ReviewSummary.ps1 -ReviewPath <export>` -> `Findings.csv` + `ReviewSummary.md`
- `python tools/build_exec_report.py <export> [--customer NAME]` -> **executive report**: `ExecutiveReport.html` (interactive; prints to PDF) and `ExecutiveReport.docx` (editable Word) in the export folder. Shows overall posture, status per area, prioritized recommendations (current state, why it matters, action, Microsoft Learn links, licensing model, effort), a Now/Next/Later roadmap and scope. Contains customer configuration names: handle like the export, never commit.
- `python tools/build_findings_html.py out.html` -> interactive HTML (content is curated in the script's data lists)

## Repo map
| Path | What |
|---|---|
| `scripts/` | Toolkit v2.0: runners, shared module (read-only allow list), 10 collectors, summary builder, access preflight (`Test-ReviewAccess.ps1`), review request generator, `access-catalog.json`, offline tests |
| `tools/` | `analyze_export.py`, `check_baseline.py`, `build_exec_report.py` (assessment rules in `_exec_model.py`, Word writer `_docx.py`), `build_findings_html.py`, shared `_export.py` |
| `ui/` | Local web interface (`Start-ReviewUI.cmd`): zero-dependency Node server on 127.0.0.1 that runs the scripts and tools, plus the browser front end and its tests |
| `baseline/` | `baseline-definition.json` (draft standard), `customer-inputs-template.json` |
| `docs/` | Context, ECI findings, baseline, ELLA IQ alignment, health-check tool review and code review, known issues, backlog, migration plan, demo plan |
| `turnover/` | Hand-over package: summaries, runbook, access inventory, open items |
| `platform/` | Current app (Node, local and Azure-hosted), Bicep in `platform/infra` |
| `branding/` | ECI brand assets and `brand.json` |
| `external/` | Colleague's health check tool source, vendored unmodified for evaluation (see `external/README.md`) |
| `docs/deliverables/` | Reports already delivered (HTML + Word) |
| `samples/` | Synthetic export for testing - never put real tenant data here |
| `.github/` | Copilot instructions and reusable prompts (`/add-collector-check`, `/analyze-export`) |

## Picking up in GitHub Copilot
Read **`turnover/README.md`** first (executive summary, project summary, runbook, access inventory, open items).
1. Clone the private repo (or unzip the turnover package; build one with `tools/Build-TurnoverPackage.ps1`).
2. Open in VS Code with GitHub Copilot Chat; agent mode reads `.github/copilot-instructions.md` automatically.
3. Good first prompts:
   - "Read docs/CONTEXT.md and docs/BACKLOG.md and propose a plan for backlog item 1."
   - `/analyze-export` with the path to a new export.
   - `/add-collector-check` to add a read-only data set.
4. Keep tenant exports outside the repo (or in the git-ignored output folder).

## Safety
- The toolkit only reads. Changes to any tenant belong in a separate, reviewed project.
- Exports and deliverables contain internal configuration detail - keep the repo private and share deliverables only with authorized staff.
