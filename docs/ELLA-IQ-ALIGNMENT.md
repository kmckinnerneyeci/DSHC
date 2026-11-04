# Recommended updates to the ELLA IQ Data Protect definition

Based on Onboarding Playbook v2.1 and Operating Model v1.2 (Storyboards v3 / Scenario Matrix not available).

| Topic | Current definition | Recommended update |
|---|---|---|
| Starting point | Labels/DLP designed per client in Configuration | Deploy the baseline (inforcer template) first; configure scenarios on top |
| Service taxonomy | "Classification taxonomy the service requires" - undefined | Make the baseline label structure the service taxonomy; reference it in the SOC Briefing |
| Observe stage | "Audit-only. Alert fires, routes through pipeline" | Observe = **enabled + audit-only actions + alerts**. Simulation mode never reaches Defender, so it can't feed the pipeline |
| Readiness | E5 Readiness Checklist gate | Add: audit on, built-in alerts on, Copilot retention, no test policies; run the review toolkit in Discovery |
| Compliance foundation | Retention/audit/records/eDiscovery absent | Retention + audit in every baseline; records as add-on |
| Customer specifics | Discovery Brief + SOC Briefing | Add a Customer Inputs sheet (`baseline/customer-inputs-template.json`) |
| Alert routing | Per scenario | Always SOC or shared mailbox, never only an individual |
| Operations | Monthly volume/tuning/pipeline | Add monthly baseline drift check; report baseline coverage at QBR |
| Learn Mode metrics | TP/FP targets, no data source | Name sources (DLP alerts, Activity explorer export) and baseline them |
| AI scenarios | AI adoption = primary motion | Align with baseline Copilot controls |

## Tenant evidence of scenarios being built
Policies named AS-01 (Exchange label exfiltration), AS02 (departing employee, IRM), AS-04 (unsanctioned AI, endpoint DLP), AS-06 (CC violations), AS-10 (anomalous file access, IRM). AS-01 has no actions; AS-06's SOC alert is off.
