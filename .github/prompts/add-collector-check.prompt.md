---
mode: agent
description: Add a new read-only collector data set and a matching summary check
---
Add a new data set to the review toolkit.

1. Identify the Microsoft `Get-*` cmdlet (or Graph GET endpoint) and confirm on Microsoft Learn that it is read-only and which role it needs.
2. Add an `Invoke-ReviewCollection` (or `Invoke-ReviewDistributionCollection` for policy objects with distribution status) call to the right file in `scripts/Collectors/`. Use Area/Name so the file lands at `json/<Area>-<Name>.json`.
3. If the access-scoped runner should skip it, add the prefix to `OutOfScopePrefixes` in `Start-PurviewReview-AccessScoped.ps1`.
4. Add a check to `scripts/Build-ReviewSummary.ps1` using `Get-Data` and `Add-Finding` (Status: OK | Review | Gap | Info | NotCollected). Uncollected data must report NotCollected, never OK.
5. Add the same check to `tools/check_baseline.py` if it relates to the baseline.
6. Bump `# ToolkitVersion` in every script and `$expectedVersion` in both runners.
7. Update `scripts/TOOLKIT-README.md` ("What is collected") and `docs/BACKLOG.md`.
