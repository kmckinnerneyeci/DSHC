# Turnover package: Purview review platform and baseline

Prepared 8 Dec 2026 by Kevin McKinnerney, Microsoft Purview Principal Consultant, on leaving ECI. Everything needed to take over the work is in this repository; the only things not in it are listed in `ENVIRONMENT-AND-ACCESS.md` (section "Needs a new owner").

## Read in this order
| # | File | What it gives you |
|---|---|---|
| 1 | `EXECUTIVE-SUMMARY.md` | One page for leadership: what exists, status, decisions needed |
| 2 | `PROJECT-SUMMARY.md` | Full write-up: why, what was built, how it works, decisions, status |
| 3 | `RUNBOOK.md` | Get running: clone, test, run locally, collect, build reports, deploy, rotate secrets |
| 4 | `ENVIRONMENT-AND-ACCESS.md` | Azure resources, Entra apps and groups, secret locations (no values), owners to reassign |
| 5 | `OPEN-ITEMS.md` | Prioritised next steps, untested areas, known risks |
| 6 | `../docs/CONTEXT.md` | Detailed running log of decisions and image/toolkit history (source of truth for state) |

## For GitHub Copilot (new owner's session)
1. Open the repo root. Copilot reads `.github/copilot-instructions.md` (hard rules: read-only against tenants, never commit tenant data, toolkit version stamp, branding, session handoff).
2. First prompt: "Read turnover/README.md, docs/CONTEXT.md (Current state and handoff), docs/BACKLOG.md and docs/PLAN-PLATFORM.md, run the test suites in turnover/RUNBOOK.md, then summarise current state and the top three open items."
3. Keep the handoff current with every change (rule in the instructions file).

## State at handoff
- `main`: platform app image **0.82** (deployed in the Brownbear POC), PowerShell toolkit **2.18** (SharePoint inheritance, PR #4; not yet in a deployed image or live-tested).
- Tests (8 Dec 2026): platform 74/74, ui 10/10, Python 3/3, PowerShell offline suite 59/59.
- Demo environment is live (account team view, synthetic data); data goes stale after 30 days, reseed before use.
- **Move to ECI's tenant is planned, not executed** (`../docs/MIGRATION-ECI-TENANT.md`).

## Not in the repo on purpose
Tenant exports, customer data (`PurviewPlatformData`, `PurviewReviewOutput`), secrets, the collector PFX, and the OneDrive/SharePoint source documents (ELLA IQ playbook and operating model).

## Hand-over zip
`tools/Build-TurnoverPackage.ps1` builds `ECI-Purview-Turnover-<date>.zip` from the committed tree (`git archive`, so ignored tenant data cannot be included) plus a SHA-256 file. Run it after the final merge to `main`.
