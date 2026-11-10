# Detection and reporting gaps: DLP for email, Teams and Copilot (Nov 2026)

**Status:** built 11 Nov 2026 (items A–F). Field names marked "verify" below still need confirming against a live tenant export. **For:** GitHub Copilot sessions working on `platform/` and `scripts/`.
**Scope:** detection and reporting only, and only what is **generic** (works the same in any tenant). Nothing here configures a tenant. All new collection stays inside the read-only allow list (`Get-*`, `Search-UnifiedAuditLog`, `Export-ActivityExplorerData`).

## Why this note exists
A common customer ask covers these points:
- Detect PII, financial and identity data, client or investor data, and content carrying the top two sensitivity labels.
- Warn or block external sharing in Exchange and Teams, with alerts.
- Stop Copilot processing sensitive prompts and labeled files or email, and stop it using web search when a prompt is sensitive.
- Keep alerts and audit records.
- Run policies in simulation first.
- Confirm what the licences cover.
- Show what a Copilot audit record contains.

We compared that ask against what the app detects today. Today the app checks mainly that policies **exist** and **are on**: `DLP-ENFORCED`, `DLP-TEAMS`, `DLP-SIM`, `AI-COPILOT-DLP`, `AI-RETENTION`, `AUD-ON`, `AUD-ALERTS`, `AUD-RETENTION`. It does not check what the rules **do**.

`DLP/Rules`, `DLP/SensitiveInfoTypes`, `DLP/KeywordDictionaries`, `DLP/EdmSchemas` and `Audit/ActivityExplorerSummary` are already collected by `scripts/Collectors/05` and `08`. Most items below are therefore new checks in `platform/lib/checks.js` with no collector change.

## Out of scope (tenant-specific, do not build)
- Writing SIT patterns, keyword lists or classifiers for MNPI, client or investor data.
- Choosing label names, approved domains or alert recipients.
- Tuning thresholds and reviewing false positives.

The app may **inventory and report** these items. It must not judge whether their content is right.

## Items to add

Conventions: follow the existing check shape (`id`, `topic`, `minTier`, `title`, `needs`, `fix`, `run`). Missing data returns `unknown`, never `pass`. Add Learn links to `config/references.json` and priorities to `config/findings.json`. Add synthetic fixtures under `samples/` and tests in `platform/test/`.

### A. Rule-level DLP detection (needs `DLP/Rules`, already collected)
Join each rule to its policy (`ParentPolicyName` or `Policy`) so that the policy's `Workload` and `Mode` apply to the rule. Report each rule's effective state: **On**, **Simulation** or **Off**.

| ID | Check | Logic (verify property names against a synthetic or dev export before relying on them) |
|---|---|---|
| `DLP-EXT-EXO` | Email: an enabled rule acts on external recipients | The policy workload includes Exchange, and the rule has `AccessScope = NotInOrganization` (or recipient-domain conditions). Classify the action as **Block** (`BlockAccess = true`), **Warn** (`NotifyUser` with `NotifyAllowOverride`, or a policy tip), **Encrypt** (`EncryptRMSTemplate`), or **Audit only**. Report the counts per class. |
| `DLP-EXT-TEAMS` | Teams: an enabled rule acts on external users | Same logic, with a policy workload that includes Teams. |
| `DLP-ALERTING` | Matching rules raise alerts | For enabled rules on Exchange, Teams and Copilot: `GenerateAlert` or `GenerateIncidentReport` is set. List rules with neither. Show `ReportSeverityLevel`. This is equivalent to `DLP-06` in `external/purview-health-check`. |
| `DLP-SIM-ALERT` | Alerts configured on a policy in simulation | A rule has alerting but its policy `Mode` starts with `Test`. Simulation alerts stay on the simulation tab and do not reach the DLP alerts console or Defender (a domain fact in `.github/copilot-instructions.md`). This covers BACKLOG item 4, "simulation-mode DLP with alerting expectations". |
| `DLP-SIT-PII` | PII and identity numbers are detected | An enabled rule references Microsoft identity SITs (passport, national ID, driver's licence, tax ID). Keep the SIT name list in `config/catalog.json` protections, grouped by region, so new regions are config only. |
| `DLP-SIT-FIN` | Bank and payment data is detected | Same pattern for bank account, SWIFT, IBAN, ABA routing and credit card SITs. |
| `DLP-LABEL-COND` | Labeled content is detected | An enabled rule uses a label condition (`ContentContainsSensitiveInformation` with `labels[].type = Sensitivity`, or the label inside `AdvancedRule` JSON). Map label GUIDs to names via `InfoProtection/SensitivityLabels`. Using the `LBL-ORDER` rank helper, report whether the **two highest-ranked** label groups (Confidential and Highly Confidential, or their equivalents) are covered. |
| `DLP-CUSTOM-INV` | Custom classifiers are inventoried and used | List custom SITs (publisher not Microsoft), keyword dictionaries and EDM schemas. For each one, report whether an enabled rule references it. **Report only:** never judge the pattern content. |

### B. Copilot DLP detection (needs `DLP/Policies` and `DLP/Rules`)
Microsoft Learn facts (checked Nov 2026, [DLP for Microsoft 365 Copilot](https://learn.microsoft.com/en-us/purview/dlp-microsoft365-copilot-location-learn-about)):
- The Copilot location exists only in the Custom template, and it disables all other locations in that policy.
- A single rule cannot combine SIT and label conditions.
- Alerts, notifications and simulation are supported.
- Blocking SITs in prompts is in preview.
- Files uploaded into a prompt are not scanned.

Split the existing `AI-COPILOT-DLP` check into these capability checks, keeping it as the umbrella:

| ID | Check | Logic |
|---|---|---|
| `AI-CP-PROMPT` | Sensitive prompts are blocked | A Copilot-location rule has a SIT condition and the "prevent processing prompts" restriction (`RestrictAccess` entry). The setting name is not documented on the cmdlet page, so read it from an export of a known-good rule and keep it in config. |
| `AI-CP-LABEL` | Labeled files and email are excluded | A Copilot-location rule has a label condition and the "prevent processing content" restriction. Report which labels are covered, compared with the two highest-ranked label groups. |
| `AI-CP-WEB` | Web search is blocked for sensitive prompts | A Copilot-location rule has a SIT condition and `RestrictWebGrounding = true` (a documented Boolean on `New-DlpComplianceRule`). |
| `AI-CP-EXTMAIL` | External email is excluded from grounding (preview) | A Copilot-location rule uses the "email is received from external users" condition. Informational only; report it at a higher tier. |
| `AI-CP-ALERT` | Copilot rules raise alerts | Apply the `DLP-ALERTING` logic to Copilot-location rules. |

Each check reports the effective state (On, Simulation or Off), so "exists but only in simulation" is visible.

### C. Audit and evidence (collector change, read-only)
| ID | Item | Detail |
|---|---|---|
| `AUD-COPILOT-SAMPLE` | New dataset `Audit/CopilotInteractionSample` | Add to `scripts/Collectors/08`: `Search-UnifiedAuditLog -RecordType CopilotInteraction` over the last N days, with a small `-ResultSize` (parameter, default 50). Export only a **pseudonymised summary**: counts by `AppHost`, count of records whose `AccessedResources` carry a `SensitivityLabelId`, count with `PolicyDetails` (DLP restricted access), count with `AISystemPlugin.Id = BingWebSearch` (web used), and count with `JailbreakDetected` or `XPIADetected`. Also export one fully redacted sample record showing **which fields exist**, never values. Bump `ToolkitVersion` in all scripts and both runners, and add the cmdlet and role to `scripts/access-catalog.json`. |
| `AUD-COPILOT-FIELDS` | Report section "What a Copilot audit record shows" | Generated from the sample: user, time, app, accessed resources and their labels, policy blocks, web use. State plainly that the record carries **message IDs, not prompt or response text**. Reviewing text is a separate capability (DSPM for AI or eDiscovery); verify the current Learn wording before publishing. Source: [Audit logs for Copilot and AI applications](https://learn.microsoft.com/en-us/purview/audit-copilot). Copilot interaction audit is part of Audit (Standard). |
| `AUD-RET-COPILOT` | Audit retention covers Copilot records | `Audit/AuditRetentionPolicies`: a policy whose `RecordTypes` include `CopilotInteraction` and whose `RetentionDuration` is reported. Feature: `AuditPremium`. |

### D. Simulation and volume reporting
| ID | Item | Detail |
|---|---|---|
| `RPT-DLP-VOLUME` | Report section "Detection volume" | From the existing `Audit/ActivityExplorerSummary`: matches per policy, rule, SIT or label and workload over the collection window, with simulation and enforced shown separately. This is input for false-positive review. The app does not judge which matches are false positives. |

### E. Licensing
| ID | Item | Detail |
|---|---|---|
| `LIC-DLP-COPILOT` | Add feature entries to `platform/config/license-map.json` | `CopilotDlp` (DLP for the Copilot location), `ExchangeDlp` and `CopilotAudit`, each with `configuredBy` linking to the new checks. **Do not guess service-plan names.** Leave `servicePlans` empty with a `_verify` note until they are confirmed against the Microsoft 365 service descriptions and the licensing service-plan reference. Output wording follows the repo rule: describe the capability, then state that Microsoft charges apply per user. No figures. |

### F. Requirement coverage view (generic reporting)
| ID | Item | Detail |
|---|---|---|
| `RPT-REQ-PROFILE` | `platform/config/requirement-profiles.json` and a report section | Reusable profiles that map plain-language requirements to check IDs. First profile: "DLP for email, Teams and Copilot". It covers detection classes, external sharing with alerts, Copilot prompts, labels and web search, alert and audit retention, simulate-then-enforce, licence coverage, and Copilot audit evidence. Rate each requirement **Covered**, **Partly**, **Gap** or **Not assessed** from the check results, and show it on the Baseline assessment page and in the Environment Review. No customer names in the profile. |

## Done when
- The new checks are in `platform/lib/checks.js`, with references, findings priorities, synthetic fixtures and passing tests.
- The collector change ships with a version bump, an access-catalog entry and an offline test.
- The CONTEXT handoff section and BACKLOG are updated, and this note is marked done or removed.

## What was built (11 Nov 2026)
- **Rule parsing:** `platform/lib/dlprules.js` reads `DLP/Rules` (SIT and label conditions, external scope, actions, alerts, Copilot restrictions) using property names in `platform/config/dlp-detection.json`. Change names there, not in code.
- **Checks** in `platform/lib/checks.js`: `DLP-EXT-EXO`, `DLP-EXT-TEAMS`, `DLP-ALERTING`, `DLP-SIM-ALERT`, `DLP-SIT-PII`, `DLP-SIT-FIN`, `DLP-LABEL-COND`, `DLP-CUSTOM-INV`, `AI-CP-PROMPT`, `AI-CP-LABEL`, `AI-CP-WEB`, `AI-CP-EXTMAIL`, `AI-CP-ALERT`, `AUD-RET-COPILOT`, `AUD-COPILOT-SAMPLE`. References in `references.json`; high-impact IDs in `findings.json`.
- **Collector (toolkit 2.1):** `Audit/DlpDetectionSummary` (collector 08, counts by policy, rule, SIT and label from Activity Explorer) and `Audit/CopilotInteractionSample` (collector 02, `Search-UnifiedAuditLog -RecordType CopilotInteraction`, counts and field names only; runner options `-CopilotAuditDays`, `-CopilotAuditSampleSize`, `-SkipCopilotAuditSample`). No user names, file names or prompt text are exported.
- **Licensing:** `CopilotDlp`, `ExchangeDlp`, `CopilotAudit` added with no service plans; they report **Not confirmed** until plans are verified.
- **Reports:** Baseline Catalog and Environment Review (HTML and Word) gain **Requirement coverage** and **Copilot and detection** (rule table, detection volume split by enforced and simulation, Copilot audit trail). The assessment page shows requirement coverage. Profile: `platform/config/requirement-profiles.json`; logic: `platform/lib/requirements.js`.
- **Tests:** `platform/test/dlpcopilot.test.js`, `platform/test/coverage.test.js`, fixtures in `platform/test/fixtures/dlp-copilot.js`, offline PowerShell tests for the summaries.

**Verify against a live tenant (assumptions in code):** `RestrictAccess` setting names and any web-grounding key; external-mail exclusion key (`FromScope=NotInOrganization`); Activity Explorer field names (PolicyName, RuleName, SensitiveInfoTypeData, SensitivityLabel); Copilot audit fields (`CopilotEventData.AppHost`, `AccessedResources[].SensitivityLabelId`/`PolicyDetails`/`XPIADetected`, `Messages[].JailbreakDetected`, `AISystemPlugin[].Id`); service plans for the three new licence features.
