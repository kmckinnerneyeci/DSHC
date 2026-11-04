# Backlog (suggested order)

## Toolkit
1. **Add a Pester test suite** for `PurviewReview.Common.psm1` (allow-list, `ConvertTo-SafeValue` edge cases, manifest) and a `PSScriptAnalyzer` CI workflow (`.github/workflows`).
2. **Merge health-check coverage** (read-only only): Entra role assignments + PIM eligibility (exists in 01-Graph, needs Graph access), admin account licensing/sign-in, guests and stale accounts, SPO sharing + default link type, mail flow rules that encrypt/bypass, Customer Lockbox.
3. **Per-user licensing check**: map Purview service plans to users and report coverage per capability (DLP Teams/endpoint, IRM, auto-label, Copilot DLP).
4. **New checks**: Preservation Lock; keep-forever retention; alert recipients outside the tenant domain; simulation-mode DLP with alerting expectations; test-named objects across all areas; label order; Copilot retention location; distribution status for label policies (per-policy read).
5. **Scoring + roadmap output** (severity weights, "Not assessed" never scored, no double counting) and **scan-to-scan diff** (drift) - port `tools/analyze_export.py` checks into `Build-ReviewSummary.ps1` or call Python from it.
6. **Discovery mode** for ELLA IQ: SIT baseline counts (Content explorer / Activity explorer, read-only) for the Crown Jewels workshop.

## Baseline / inforcer
7. Agree label structure + `BL-` naming with the director; freeze `baseline-definition.json` v1.0.
8. Map each baseline item to the inforcer template object it becomes; keep customer inputs as template variables.
9. Extend `tools/check_baseline.py` to compare settings (mode, locations, actions, recipients), not just presence.

## ECI clean-up (needs a change-capable admin; NOT this toolkit)
10. Stage 1 tidy list in `docs/BASELINE.md`, then stages 2-4. Write a separate, reviewed change script per stage with `-WhatIf` support.

## Docs
11. Fold ELLA IQ updates into the playbook/operating model with the document owner.
