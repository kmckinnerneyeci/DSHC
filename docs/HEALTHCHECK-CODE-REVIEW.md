# Health check tool: code review and merge plan

Review of the colleague's "Microsoft 365 Data Security Health Check" source (`external/purview-health-check`,
snapshot 4 Nov 2026). It follows `docs/HEALTHCHECK-TOOL-REVIEW.md`, which reviewed the tool's report output.
The aim is to merge our read-only Purview work into his framework instead of running two tools.

## 1. What it is

| Part | Where | Notes |
|---|---|---|
| Scan engine | `src/PurviewHealthCheck.psm1`, `src/Collect-*.ps1` | `Invoke-PhcTenantScan` runs Tenant, Access, Exchange, Purview, SharePoint and History steps, then diff and evaluate. |
| Section wrapper | `src/Common.ps1` (`Invoke-PhcSection`) | A failed section is set to `$null` and the error is added to `scan.errors`; the scan carries on. |
| Findings | `config/findings.json` (48 findings) + `$script:PhcRules` in `src/Evaluate.ps1` | Each finding declares the `inventory.*` paths it `requires`. Missing data gives status "Error"/"not collected". |
| Report | `report/generate-report.js` | Branded Word document. |
| Web app and jobs | `app/`, `deploy/`, `infra/`, `Dockerfile*` | Multi-tenant MSP service over GDAP; queue limits parallel scans. |
| Tests | `tests/Test-Offline.ps1` | Synthetic tenant; engine tests pass locally, the report test needs `npm install`. |

Auth: app-only over GDAP (partner app) or a delegated scan service account. Exchange uses `Exchange.Manage`,
which is required for delegated Exchange Online PowerShell, so it is not excessive.

## 2. Read-only posture

- Collection reads are `Get-*` cmdlets and Graph GETs, **except** the History step, which creates audit log
  queries with Graph **POST** `/security/auditLog/queries`. That is a write to the tenant (a query object) and
  should be disclosed to customers or made optional.
- Deploy and onboarding make writes (app registrations, consent, Key Vault, Azure resources). That is fine at
  deploy time but must be kept separate from the scan in any customer-facing read-only statement.
- No central allow list like our `Invoke-ReadOnlyCommand`. Adding one is a small change in `Common.ps1`.
- His privileged-role list includes Compliance Administrator. The tool does not request that role; the earlier
  report observation was about the service principal's actual assignment in the lab tenant.

## 3. Sensitive data it keeps

| Data | Where | Recommendation |
|---|---|---|
| DLP activity / audit records (raw records retained) | History step | Keep counts and change metadata only; drop record bodies. |
| UPNs, display names, last sign-in times | Access step | Pseudonymise by default (our HMAC approach), with an opt-out. |
| eDiscovery case names | Purview step | Pseudonymise; never read search queries. |
| SharePoint site URLs and owners | SharePoint step | Pseudonymise path and owner; keep host and sharing settings. |

## 4. Verified bugs (ranked)

| # | Issue | Location | Effect |
|---|---|---|---|
| 1 | Score excludes findings in Error status | `src/Evaluate.ps1` `Get-PhcScore` (~288-298) | Missing data inflates the score and grade. |
| 2 | "All sections were collected." whenever `scan.errors` is empty | `report/generate-report.js:440` | Contradicts "Data not collected" findings in the same report. |
| 3 | Licensing assessed per tenant, not per user | Access / Evaluate | Recommends features most users are not licensed for. |
| 4 | Copilot seats taken from `consumedUnits` | `src/Collect-Access.ps1:36` | Seat count differs from assigned users. |
| 5 | PIM read failure swallowed, PIM assumed | Access step | Wrong advice when Entra ID P2 is absent. |
| 6 | SHR-01 and AI-03 both scored from `tenantSettings` | `config/findings.json` | Same setting counted twice. |
| 7 | First scan reports every item as "added" | Diff | Noisy first report; should be a baseline. |
| 8 | "and N more" uses `instances.length - 2` | `report/generate-report.js:178` | Count is wrong in the report. |

Grade bands are A >= 90, B >= 75, C >= 60, D >= 40, and a critical fail caps the grade at C. Once bug 1 is
fixed, decide whether "not assessed" lowers the grade or is reported separately (our view: separately, never scored).

## 5. What we can reuse

1. **Findings model** (`findings.json` with `requires` paths, severity, remediation): the natural home for our checks.
2. **Section wrapper and `scan.errors`**: the hook for permission-aware "not collected because" reasons.
3. **Diff/history** (scan-to-scan drift), once the first-scan baseline bug is fixed.
4. **Word report and web app**: delivery and scheduling we do not have.
5. **Offline synthetic tests**: extend them with our sample export.

What we bring: the read-only allow list, safe JSON normalisation (`ConvertTo-SafeValue`), per-policy
distribution status, Purview depth (retention, records, eDiscovery, audit, IRM, Communication Compliance,
DSPM for AI, Purview RBAC), the baseline comparison, per-user licensing, and now the access preflight and
read-only review requests.

## 6. Coverage gaps (his tool vs ours)

| Area | His tool | Ours |
|---|---|---|
| DLP policies and rules | Yes | Yes, plus distribution status and simulation-mode flags |
| Sensitivity labels and policies | Yes | Yes, plus label order and encryption |
| Retention, records, Preservation Lock | Partial | Yes |
| eDiscovery cases and holds | Count only | Yes (holds, distribution) |
| Audit config and retention | Yes | Yes |
| Insider Risk / Communication Compliance | Partial | Yes |
| Purview role groups | Yes | Yes |
| Entra roles, PIM | Yes | Yes (needs P2) |
| Guests, mailbox audit bypass, Exchange role groups | Yes | Added to the access catalog |
| SharePoint sharing, site inventory | Yes | Yes |
| Change history (who changed what) | Yes (audit query POST) | No (by design) |
| Per-user licensing | No | Backlog item 3 |
| Access preflight / review requests | No | Yes (`scripts/Test-ReviewAccess.ps1`) |

`scripts/access-catalog.json` maps each of our checks to his `inventory.*` section and finding IDs
(`usedBy.phcSection`, `usedBy.phcFindings`), so preflight results can say which findings will be "not collected".

## 7. Merge plan (phased)

1. **Fix scoring and data gaps upstream**: bugs 1, 2, 5 and 6 first. Small, low-risk changes to share with the author.
2. **Add a read-only guard**: route his collectors through an allow list; make the History audit query opt-in and disclosed.
3. **Preflight hook**: call the access catalog at the start of `Invoke-PhcTenantScan`; for each section that
   will fail, write the permission reason into `scan.errors` so findings say "not collected: needs role X"
   instead of failing silently or being scored.
4. **Redaction defaults**: pseudonymise identities and site paths in stored scans, as the review request script does.
5. **Port our checks as findings**: Preservation Lock, simulation-mode DLP, label order, Copilot retention
   location, distribution status, per-user licensing, keep-forever retention, external alert recipients.
6. **Review requests for gaps**: when the scan account lacks a role, generate a read-only review request
   package (`scripts/New-ReadOnlyReviewRequest.ps1`) and import its returned JSON into the same scan.
   This needs a small importer that maps `json/<checkId>.json` to his `inventory.*` paths using the catalog.

Open points: confirm authorship and agreement to upstream the fixes; confirm the exact Purview role group for
each cmdlet against a live tenant (the catalog's role suggestions say "verify"); test per-case
`Get-CaseHoldPolicy -Case` in a tenant with eDiscovery cases.
