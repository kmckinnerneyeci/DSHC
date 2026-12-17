# Open items (prioritised, 8 Dec 2026)

## P1: before real customers
1. **Migrate to ECI's tenant** (`docs/MIGRATION-ECI-TENANT.md`): start publisher verification first (longest lead); new collector and sign-in apps, groups, certificate, Key Vault, custom domain `purviewreview.eci.com`; demo environment also behind sign-in. Commands are untested in ECI's tenant.
2. **Build and deploy a new image** carrying toolkit 2.18 (SharePoint inheritance); main is ahead of image 0.82. Reseed the demo.
3. **Live-test** SharePoint inheritance collector, PnP full scan, customer-owned app role script, and confirm DLP/Copilot field names and licence service plans (`docs/DETECTION-GAPS-DLP-COPILOT.md`; until confirmed three licence features show "Not confirmed").
4. Verify in hosted POC: signed-in group-claim check, report downloads, job `stop`, role group member speed (toolkit 2.15) on the next collection.
5. Dedicated outbound IP for the Container App so customers can add it to Conditional Access exclusions (error 53003).

## P2: quality and scale
6. Pester suite for `PurviewReview.Common.psm1` and PSScriptAnalyzer workflow in `.github/workflows` (none exist; delivery is manual).
7. Azure plan: job record/queue/runner interfaces, move access checks, scoped runs and request packs out of the web process (single replica today), CI/CD for image build and deploy, snapshot retention.
8. Per-user licensing coverage by capability; scan-to-scan drift; port remaining `analyze_export.py` checks into `_exec_model.py`.
9. Reports: add SharePoint inheritance report to the Reports page; separate "do now, no user impact" from "needs Compliance and Legal"; customer inputs and decisions tab.
10. Security filters (eDiscovery Administrator / Org Management memberships cannot be granted by Entra consent); add to customer role script once verified.

## P3: baseline, inforcer, ELLA IQ
11. Agree label structure and `BL-` naming with the Director; freeze `baseline-definition.json` v1.0.
12. Map each baseline item to its inforcer template object; keep customer inputs as variables.
13. Extend `tools/check_baseline.py` to compare settings (mode, locations, actions, recipients), not just presence.
14. Fold `docs/ELLA-IQ-ALIGNMENT.md` into the playbook and operating model with the document owner.
15. Discovery mode for ELLA IQ (SIT baseline counts, read-only) for the Crown Jewels workshop.
16. Merge useful parts of the colleague's health-check tool (`docs/HEALTHCHECK-CODE-REVIEW.md` section 7).

## P4: ECI tenant clean-up (separate, change-capable project)
17. Stage 1 tidy list in `docs/BASELINE.md`, then stages 2-4, each as a reviewed change script with `-WhatIf`. Never in this toolkit.

## Housekeeping
- Branding: Marketing still owes SVG logos and a standalone symbol; `branding/BRAND.md` section 6 is truncated. Legacy `tools/build_findings_html.py` and `tools/env-review/` are not rebranded.
- Collector certificate expires Nov 2027; sign-in secret within 1 year of creation.
- Repo root holds earlier reference files: `purview-baseline-dev.zip` (old code snapshot, superseded by this repo; safe to delete), `ECI Purview Gaps.csv` and the Brownbear executive review PDF.

## Known risks
Collector holds write-capable SharePoint permission (accepted; GET only in code). Customers must re-consent on migration. Hosted state for access checks is in-process (lost on restart). Demo data ages out in 30 days.
