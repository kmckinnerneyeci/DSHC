# Backlog (suggested order)

> Handoff view with priorities (8 Dec 2026): `turnover/OPEN-ITEMS.md`. First priority: migrate to ECI's tenant (`docs/MIGRATION-ECI-TENANT.md`), then build an image with toolkit 2.18 and live-test it.

## Platform app (current focus)
0. Follow `docs/PLAN-PLATFORM.md`: decide the base (`platform/` vs `external/purview-health-check`), then phase 1 (async storage and job interfaces behind `PLATFORM_BACKEND=local|azure`) through phase 6 (Bicep, Container Apps, Key Vault, Entra sign-in, CI).

- Platform report: the DLP rules Locations column does not list Devices for endpoint rules (they show only Exchange); read it from `EndpointDlpRestrictions` / the policy's endpoint location, as the action fix did.
- Prod move: dedicated outbound IP for the container, to be added to customer Conditional Access exclusions (hosted collection).
- Platform reports (from the reference catalog review): separate customer help page 'Find the right label' (decision tree); split remediation into 'do now, no user impact' vs 'needs Compliance and Legal'; notes on where tool results and manual review differ; customer inputs and decisions tab.

## Toolkit
- Live-test the SharePoint inheritance collector and full-scan script (toolkit 2.18); add the inheritance report to the Reports page.
1. **Add a Pester test suite** for `PurviewReview.Common.psm1` (allow-list, `ConvertTo-SafeValue` edge cases, manifest) and a `PSScriptAnalyzer` CI workflow (`.github/workflows`).
2. **Merge into the health check framework** (`docs/HEALTHCHECK-CODE-REVIEW.md` section 7): upstream the scoring/data-gap fixes, add a read-only guard, call the access preflight from `Invoke-PhcTenantScan` so missing sections say which role is needed, pseudonymise by default, port our checks as findings, and build an importer for returned review request packages. Read-only coverage already added to the catalog: guests, mailbox audit bypass, Exchange role groups.
   - Validate the access catalog against a live tenant: confirm the role group per cmdlet, `Get-CaseHoldPolicy -Case` per case, and run a generated review request end to end.
   - Web UI (`ui/`): validate browser and device-code sign-in end to end on a live tenant; add an "import returned request zip" page; when merging, mount the `ui/server.js` actions as routes in the health check tool's Express app instead of running two servers. A Graph-only static (serverless) page using MSAL.js is possible later, but Exchange Online and Purview cmdlets need PowerShell, so a local process stays necessary for them.
3. **Per-user licensing check**: map Purview service plans to users and report coverage per capability (DLP Teams/endpoint, IRM, auto-label, Copilot DLP).
4. **Detection gaps: DLP for email, Teams and Copilot**: built 11 Nov 2026 (see "What was built" in `docs/DETECTION-GAPS-DLP-COPILOT.md`). Remaining: confirm the listed field names and service plans against a live tenant export, then add more requirement profiles as customers ask.
4a. **New checks**: Preservation Lock; keep-forever retention; alert recipients outside the tenant domain; simulation-mode DLP with alerting expectations; test-named objects across all areas; label order; Copilot retention location; distribution status for label policies (per-policy read).
5. **Scoring + roadmap output**: first version done in `tools/build_exec_report.py` (area status, overall posture, prioritized recommendations with Microsoft Learn links, Now/Next/Later roadmap, HTML + Word). Still to do: port more `analyze_export.py` checks into `_exec_model.py`, per-user licensing coverage (item 3), and **scan-to-scan diff** (drift) between two exports.
6. **Discovery mode** for ELLA IQ: SIT baseline counts (Content explorer / Activity explorer, read-only) for the Crown Jewels workshop.

## Baseline / inforcer
7. Agree label structure + `BL-` naming with the director; freeze `baseline-definition.json` v1.0.
8. Map each baseline item to the inforcer template object it becomes; keep customer inputs as template variables.
9. Extend `tools/check_baseline.py` to compare settings (mode, locations, actions, recipients), not just presence.

## ECI clean-up (needs a change-capable admin; NOT this toolkit)
10. Stage 1 tidy list in `docs/BASELINE.md`, then stages 2-4. Write a separate, reviewed change script per stage with `-WhatIf` support.

## Docs
11. Fold ELLA IQ updates into the playbook/operating model with the document owner.

## Ignite demo (next week)
- Demo is built and deployed (docs/PLAN-DEMO.md). Before Ignite: reseed (PLATFORM_DEMO_RESEED=1), rehearse with the demo guide, and test the local fallback.
