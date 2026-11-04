# Repeatable customer baseline (draft)

Machine-readable version: `baseline/baseline-definition.json`. Per-customer values: `baseline/customer-inputs-template.json`.

## Principles
- One label structure for every customer.
- `BL-` prefix on every baseline object (e.g. `BL-DLP-Personal-Information`) so baseline vs customer additions are obvious and drift is easy to check.
- Rules select content automatically (SITs, labels, site properties / adaptive scopes) - no fixed site/user lists in the template.
- Observe first (enabled, audit-only actions + alerts), enforce with customer agreement. **Not simulation** for anything that must alert.
- Alerts go to a shared mailbox or SOC only.
- No test objects in the template.

## Labels (least -> most sensitive)
Public | Internal (General - default) | Confidential (General, Client Data, Regulated) | Highly Confidential (Internal Only, Specific People). Optional department sublabel (e.g. HR) as a customer input.

## Template vs customer inputs
| Area | Template | Customer inputs |
|---|---|---|
| Labels | Structure, order, publish to all, default label, downgrade justification, container labels | Help page URL, department sublabels |
| Auto-labeling | Regulated by SIT; Client Data by site rule; both start in simulation | Client-site rule |
| DLP | Personal, financial, credentials, labeled-external, anonymous links, endpoint AI sites | Alert mailbox, partner domains, device onboarding |
| Copilot / AI | Exclude HC + Regulated from Copilot; prompt protection; DSPM for AI on | Exclude Client Data? Approved AI apps |
| Retention | Exchange, SPO/OD/Groups, Teams, Copilot | Period, delete at end? |
| Audit / alerts | Audit on; built-in alerts on (incl. forwarding rules) | Alert mailbox, audit retention |
| Insider Risk | Departing users, data leaks, risky AI (all users) | Investigator group, HR connector |
| Comm Compliance | AI interactions (managed sampling), regulated content | Reviewer group, obligations |

## Optional add-ons
Records management; extended audit retention; third-party AI collection policies and OCR (Microsoft pay-as-you-go via Azure); Information Barriers / Customer Key / EDM.

## ECI clean-up stages
1. **Tidy** - retire 2021 label tests, AIP-test, Test-SPO scope, 2022 test DLP, [ECI Base]; fix auto-label site lists; re-enable forwarding-rule alert; route alerts to shared mailbox/SOC.
2. **Align** - adopt label structure, reorder, publish, default label; rename to `BL-`; replace site lists with a rule.
3. **Enforce** - Client Data / Regulated DLP; fix AS-01; Copilot prompt policy.
4. **Govern** - SPO/OD/Groups/Copilot retention; confirm audit on + retention; eDiscovery into cases; role group review (Audit Manager has 25 members); CC sampling.
Retire in-use labels gradually; never delete labels applied to content.
