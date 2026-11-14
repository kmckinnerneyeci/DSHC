# Demo guide: ECI Purview Review platform

Presenter: Microsoft Purview Principal Consultant. About 20 minutes. Uses the demo instance with ten fictitious tenants (see `PLAN-DEMO.md`). Everything shown is synthetic. Microsoft licensing charges apply to the Purview capabilities discussed (per-user licences, plus pay-as-you-go for some services).

## The story in one line
Know where sensitive data is, protect it, and prove it is governed, so the organisation can adopt Microsoft 365 Copilot and other AI safely. The platform measures how far each customer is from that target and tracks progress over time.

## Why this matters for AI readiness
Copilot and AI agents surface whatever a user can already reach. Oversharing, unlabelled content and weak governance become AI risks overnight. The review answers four questions:
1. Do we know what data we have and how sensitive it is? (labels, classification)
2. Is it protected wherever it goes, including in AI prompts and responses? (encryption, DLP, Copilot policies)
3. Is it kept or deleted on purpose? (retention, records)
4. Can we see and investigate what happens? (audit, alerts, insider risk, eDiscovery)

## Walkthrough

### 1. Portfolio overview (landing page)
- **Shows:** every customer with a baseline: starting score, current score, open High/Medium/Low findings, items resolved, trend.
- **Say:** this is the account team's view of progress across the book of business.
- **Demo:** compare an advanced tenant with an early one. Open one.
- **Value:** one place to see who is ready for AI and who needs help.

### 2. Overview (per customer)
- **Shows:** tenant details, data collected by area and freshness (current, partial, stale, failed, not assessed), tier and consent status.
- **Say:** missing means not assessed, never "fine".
- **Value:** trust in the result: you can see how complete the evidence is.

### 3. Baseline assessment (default view for the account team)
- **Shows:** the customer's chosen baseline tier and each check rated aligned, improve or gap, grouped by area, with reasoning and the Microsoft capability behind it.
- **Say:** tiers set expectations (foundation, standard, advanced); the Welcome page shows the levels table.
- **Value:** a plain-language target and a measurable gap, backed by documentation.

### 4. Areas and what they contain
| Area | What it contains | Securing data | AI readiness |
|---|---|---|---|
| Tenant and Entra | Organisation, domains, admin roles, privileged access | Least-privilege admins limit who can change protection | Controls who can administer Copilot and data settings |
| Licensing | Purchased vs assigned licences, service plans per user | Shows which protections are actually licensed and which users are covered | Confirms Copilot and Purview features are licensed where needed |
| Exchange Online | Mail encryption, transport rules, retention tags, mailbox holds, audit settings | Protects and retains email, the largest data store | Mail is a major Copilot grounding source |
| SharePoint and OneDrive | Sharing and external access settings, site inventory | Limits oversharing at the source | Reduces what Copilot can surface to the wrong people |
| Information protection | Sensitivity labels, label policies, auto-labelling | Classifies and encrypts data so it stays protected anywhere | Copilot respects labels and usage rights; labelled data gives predictable AI behaviour |
| Data loss prevention | Policies and rules, mode (test or enforced), Copilot-specific policies | Stops sensitive data leaving or being shared inappropriately | Can block sensitive content from AI prompts and responses |
| Retention and records | Retention policies and labels, records, Copilot interactions location | Keeps what is required, removes what is not | Governs AI interaction history and reduces stale data exposure |
| eDiscovery | Cases, searches, holds | Responds to legal and regulatory requests | Includes AI interactions in investigations |
| Audit and alerts | Audit retention, alert policies, DLP detections, Copilot interaction sample | Evidence and detection | Visibility into how AI is used |
| Insider risk and communication compliance | Policies for risky activity and conduct | Detects data theft and misuse | Flags risky AI-related behaviour |
| Roles and permissions | Purview role groups and members | Separation of duties for compliance tools | Keeps AI governance in the right hands |

### 5. Findings and trend
- **Shows:** every finding with severity, status, change since the last point and since baseline, plus the score trend over time.
- **Say:** points are saved automatically after each collection; no manual step.
- **Demo:** a tenant with a regression and one with steady improvement.
- **Value:** progress is evidence, not opinion. Resolved items show return on the work done.

### 6. Reports
- **Shows:** the Environment Review export (HTML and Word), the label help page, the baseline report.
- **Value:** deliverable-grade output with findings, recommendations and supporting reasoning, ready for the customer.

### 7. Licensing
- **Shows:** licences held and assigned against the configuration found (for example encryption configured but users not licensed). No pricing.
- **Value:** closes licensing gaps before they become compliance or AI rollout problems.

### 8. Account team view (flip with the sidebar switch)
- **Shows:** the read-only experience: Welcome page, baseline levels, assessments, findings, reports.
- **Demo:** request a new customer: the form asks for all details, the customer appears with an approval pending page until the first collection is run in the admin view.
- **Value:** account managers get visibility and can start engagements without changing anything in a tenant.

### 9. How collection works (talk track; disabled in the demo)
Read-only by design. The customer's Global Administrator approves the ECI Purview Collector once and assigns three read roles (Global Reader, Compliance Administrator, Security Reader). Collections then run unattended in about 15 minutes and every call is a read. Areas the collector cannot read are requested from a customer administrator with a request pack.

## Suggested path by audience
- **Executive (10 min):** portfolio, one advanced and one early tenant, trend, report.
- **Security or compliance lead (20 min):** add the areas table, a findings deep dive and licensing.
- **Account team (10 min):** account team view, Welcome levels, customer request.

## Key messages to close
- Measured against a repeatable baseline, not opinion.
- Read-only and unattended; nothing changes in the customer's tenant.
- Progress is tracked and provable, which is what AI readiness needs.
- Microsoft capability, Microsoft charges apply (per-user licensing and pay-as-you-go where noted).

## Pre-demo checklist
- Open the demo URL and confirm ten customers on the portfolio page.
- Confirm the Demo data badge is visible and the sidebar switch flips to the account team view.
- Have the local fallback running on the laptop.
