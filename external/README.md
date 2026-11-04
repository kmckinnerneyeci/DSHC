# External code

## purview-health-check

"Microsoft 365 Data Security Health Check" by a colleague (the health check tool reviewed in
`docs/HEALTHCHECK-TOOL-REVIEW.md`). It is an MSP web app (Node/Express, Azure Container Apps) with a
PowerShell scan engine (`src/`), a findings catalogue (`config/findings.json`) and a Word report generator
(`report/`).

- **Snapshot:** source zip received 4 Nov 2026. Vendored **unmodified** for evaluation and merge planning.
- **Do not edit in place.** Changes go upstream to the author, or into our own `scripts/` and `tools/`.
  The evaluation and the merge plan are in `docs/HEALTHCHECK-CODE-REVIEW.md`.
- **Not covered by our read-only rules.** Its deploy scripts create Azure resources, app registrations and
  partner consent, and its change-history step creates Microsoft Graph audit log queries (HTTP POST).
  Do not run it against a customer tenant from this repo.
- Runtime data (`data/`, `config/settings.json`, `tests/output/`, `node_modules/`) is git-ignored.

Offline tests (no tenant needed):

```powershell
pwsh -NoProfile -File .\external\purview-health-check\tests\Test-Offline.ps1
```

The last test (Word report) needs `npm install` in `report/` first. Without it, that test fails with
`MODULE_NOT_FOUND` and all engine tests still pass.
