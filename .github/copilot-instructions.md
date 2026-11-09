# Copilot instructions: Purview baseline development

## What this repo is
Tooling and design docs for ECI's Microsoft Purview work:
1. A **read-only PowerShell review toolkit** (`scripts/`) that exports a tenant's Purview configuration to JSON/CSV and produces a first-pass findings summary.
2. Offline **Python analysis tools** (`tools/`) that read an export folder and check it against the **repeatable customer baseline** (`baseline/baseline-definition.json`).
3. Design docs (`docs/`) for the baseline, the clean-up of ECI's own tenant (the reference build), the intended **inforcer** template, and alignment with the **ELLA IQ Data Protect** managed service.

Read `docs/CONTEXT.md` first, then `docs/BACKLOG.md` for what to build next.

## Hard rules
- **Read-only against tenants.** Every tenant call in `scripts/` goes through `Invoke-ReadOnlyCommand` (allow list: `Get-*`, `Search-UnifiedAuditLog`, `Export-ActivityExplorerData`) or `Get-ReviewGraphData` (HTTP GET only). Never add `Set-*`, `New-*`, `Remove-*`, `Enable-*`, `Disable-*`, `Start-*` or Graph POST/PATCH/DELETE calls. If a feature needs a write, it belongs in a separate, clearly named deployment project, not this toolkit.
- **Never commit tenant exports.** `PurviewReviewOutput/` and `*.zip` exports contain user names, UPNs and client site names. They are git-ignored; keep it that way. Use `samples/` only for synthetic or fully anonymized data.
- **Version stamp.** Every `.ps1`/`.psm1` carries `# ToolkitVersion: x.y` on line 1 or 2, and both runners check it (`$expectedVersion`). When you change any script, bump the version in **all** script files and both runners in the same commit.
- **PowerShell 7.2+**, ExchangeOnlineManagement 3.4+. Do not use parameter names PowerShell reserves (e.g. `SelectProperty` fails to bind; we use `IncludeProperty`).
- **Every export goes through `Export-ReviewData`**, which normalises values with `ConvertTo-SafeValue` (non-string dictionary keys and case-only duplicate keys break `ConvertTo-Json` / `ConvertFrom-Json`). Never call `ConvertTo-Json` on raw cmdlet output.
- **Collectors must not throw the whole phase.** Wrap per-item loops in try/catch, record failures with `Add-ReviewManifestEntry -Status Failed`, and let the run continue.
- For DLP/retention/auto-label policies use `Invoke-ReviewDistributionCollection` (per-policy `-Identity -DistributionDetail`); the list form gives inaccurate distribution status.
- **Keep the handoff current.** Follow "Session handoff" below on every change.

## Domain facts the code relies on (verify against Microsoft Learn when changing behaviour)
- DLP policies in **simulation/test mode** surface alerts only on the simulation alerts tab; they do **not** reach the DLP alerts console or Microsoft Defender. "Observe" in ELLA IQ must therefore mean *enabled with audit-only actions + alerts*, not simulation.
- Sensitivity label **priority**: higher number = more sensitive. Baseline order is Public < Internal < Confidential < Highly Confidential.
- `Get-Label` returns `EncryptionEnabled`; trust that over parsing `LabelActions`.
- A SharePoint auto-labeling policy can include/exclude at most **1,000 explicitly selected sites** (100 auto-labeling policies per tenant; adaptive scopes avoid the site cap). The old 100-site figure is outdated (checked on Learn, Nov 2026).
- Copilot interactions now have their **own retention location**, separate from Teams chats.
- Retention label *publishing* policies do not retain content by themselves; don't count them as workload coverage.
- **Preservation Lock** on a retention policy is irreversible; always flag it.
- Purview licensing is **per user**; check service-plan coverage per user, not "tenant has one E5".

## Session handoff (every Copilot instance, every machine)
The repo is the only shared memory between Copilot sessions and machines; session history does not sync. So:
1. **Start of session:** `git pull` on `main`, then read the "Current state and handoff" section of `docs/CONTEXT.md`, then `docs/BACKLOG.md` and `docs/PLAN-PLATFORM.md`. Treat them as the current state over anything remembered from earlier sessions.
2. **With every change** (in the same commit, not later): update that CONTEXT section whenever behaviour, decisions, run or test commands, file layout or open items change. Set its date, add new decisions, remove items that are done, and add the PR number to **History**. Update `docs/BACKLOG.md` and `docs/PLAN-PLATFORM.md` when their items change. Record decisions the user makes in conversation there too.
3. **Keep it short and factual:** state, decisions, how to run, open items. No transcripts, tenant data, UPNs, customer names or secrets.
4. **End of work:** commit, push, and get the change onto `main` (PR or direct push, as the user prefers) so the next instance sees it.

## Writing style for anything customer- or exec-facing
- Plain business language, outcome first, not overly technical.
- Describe Microsoft capability, then say Microsoft charges apply and the model (per-user license, pay-as-you-go via Azure). **No dollar figures or estimates.** Don't offer pilots/testing unless asked. Don't mention existing SOWs. Base recommendations on Microsoft documentation.
- Author title: Kevin McKinnerney, Microsoft Purview Principal Consultant.
- Refer to people by role, not name, in reports.

## Branding (app and every export)
- Follow `branding/BRAND.md` (ECI Brand Guide). Colours, fonts and logo come from `branding/brand.json` via `platform/lib/brand.js` or `tools/_brand.py`; never hard-code them elsewhere.
- Official palette only: ECI Blue `#2B2867`, Mauve, Lime, Teal and their 70/50/25/5% tints. Teal and Lime fail contrast as small text on white: use them for rules, borders and markers. Status colours are functional and separate.
- Use official logo files only (`branding/`, originals in `branding/source/`); never recolour, recreate or crop the artwork. Colour logo on white (Word header), official white logo on ECI Blue (app sidebar, report headers), with clear space. Favicon is the official square social tile (`eci-icon.png`).
- HTML: Darker Grotesque 500 for headings, Poppins for body (self-hosted in `branding/fonts/`, inlined in exports), Arial fallback. Word: Arial. Sentence case, no all caps.

## Layout
```
scripts/            PowerShell toolkit (runners, shared module, Collectors/01-10)
tools/              Python offline analysis + report generators (stdlib only)
baseline/           baseline-definition.json (the standard) + customer-inputs template
docs/               CONTEXT, FINDINGS, BASELINE, ELLA-IQ-ALIGNMENT, HEALTHCHECK-REVIEW, KNOWN-ISSUES, BACKLOG
docs/deliverables/  Reports already delivered (reference only)
samples/            Synthetic export for tests (never real tenant data)
```
