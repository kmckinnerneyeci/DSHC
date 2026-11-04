import json, html, sys
# Usage: python tools/build_findings_html.py [output.html]
# Findings content is hand-curated in the data lists below (setup, strengths, opps, scope).
OUT = sys.argv[1] if len(sys.argv) > 1 else 'ECI-Purview-Review-Findings.html'

setup = [
 {"area":"Information Protection","status":"partial","headline":"23 sensitivity labels in two overlapping taxonomies; 5 label policies; no default or mandatory labeling",
  "points":[
   "6 top-level labels and 17 sub-labels. The older set is Personal, Public, General, Confidential/* and Highly Confidential/*. A newer set adds Public–*, Internal–*, Client Data, HR, Regulated and Internal Only.",
   "8 labels apply encryption: Custom Permissions, Encrypt Only, Recipients Only, HR-Nucleus, All Employees, PII, AIP-test and Management Team Only. Client Data, Regulated and Internal Only do not encrypt.",
   "9 labels are scoped to Groups & Sites (container labels).",
   "The main policy, Global Policy, applies to all users and requires justification to downgrade a label. Outlook label recommendations are on, and a custom help page is configured.",
   "No label policy sets a default label or makes labeling mandatory.",
   "The other label policies are HR Policy, Scanner Policy, PII-test and AIP-Test policy. Three of them, created in 2021, are scoped to individual users or a test group.",
   "Co-authoring for encrypted files is off, and so is sensitivity labeling for PDFs (tenant policy settings)."]},
 {"area":"Auto-labeling","status":"partial","headline":"17 auto-labeling policies; 15 enforced and 2 still in simulation",
  "points":[
   "12 site-based policies label every file (any file over 1 byte) in client SharePoint sites: 10 apply Client Data and 2 apply Regulated.",
   "These 12 policies list 1,018 site entries, which cover 954 distinct sites. 61 sites appear in more than one policy.",
   "Two content-based policies (HR-Nucleus, SharePoint) apply labels when personal data is detected. One more (Customer Time Reports) encrypts PDFs sent to one external domain.",
   "Two policies have been in simulation for a long time: Exchange Policy (PII detection, simulation since 2024 or earlier) and AIP-Test AutoLabel Policy (since 2021)."]},
 {"area":"Data Loss Prevention","status":"partial","headline":"23 DLP policies: 12 enforced, 10 in test or simulation, 1 turned off",
  "points":[
   "Enforced: Highly Confidential – Internal Only, which blocks external sharing in Exchange and SharePoint/OneDrive and alerts a shared mailbox.",
   "Enforced: Regulated – Copilot, which stops Copilot from processing Regulated content.",
   "Enforced: Regulated – Claude (endpoint), which blocks Regulated content going to claude.ai.",
   "Enforced: AS-04, which audits labeled content going to unsanctioned AI tools and alerts the SOC.",
   "In test mode: all four policies that protect Client Data and Regulated content in Exchange and SharePoint/OneDrive, plus the default Copilot prompt protection policy and Public Label Monitoring.",
   "Six test policies from 2022 (devices, Exchange, OneDrive, Teams) are still enforced, and their alerts go to an individual administrator.",
   "Every workload is covered by at least one enforced policy: Exchange, SharePoint, OneDrive, Teams, devices and Copilot. All policies deployed successfully.",
   "330 sensitive information types, 3 of them custom (client names, HR, HR-Nucleus), and 1 keyword dictionary. No Exact Data Match schemas."]},
 {"area":"Retention & Records","status":"gap","headline":"3 retention policies, all created in 2019; nothing retains SharePoint, OneDrive or Microsoft 365 Groups content",
  "points":[
   "Exchange mailboxes and public folders: retained 7 years, then deleted.",
   "Teams chats and channel messages: retained 7 years, then deleted.",
   "A label publishing policy publishes 3 keep-only retention labels: Business general (3 yrs), Contract agreement (5 yrs) and Operational procedure (10 yrs).",
   "No retention policies for Teams private channels, Viva Engage or Copilot interactions.",
   "No record labels, regulatory records or disposition reviews. The file plan descriptors (13 categories, 10 departments, 5 citations) aren't attached to any label.",
   "1 adaptive scope (Test-SPO) that no policy uses, and 3 event types with no events.",
   "8 older Exchange retention (MRM) policies with 18 tags. The default MRM policy archives mail after 2 years."]},
 {"area":"Audit & Alerts","status":"partial","headline":"75 alert policies (12 off); no custom audit log retention policies",
  "points":[
   "51 built-in and 24 custom alert policies.",
   "12 alert policies are off, including all 7 Communication Compliance alerts and the built-in 'Creation of forwarding/redirect rule' alert.",
   "Most alerts notify TenantAdmins. Seven DLP alerts go to one individual's mailbox.",
   "No custom audit log retention policies, so the defaults for ECI's licensing apply.",
   "Whether the unified audit log is turned on was outside this review's access (see Scope)."]},
 {"area":"eDiscovery","status":"review","headline":"66 standalone content searches; no cases visible to the reviewing account",
  "points":[
   "All 66 searches sit outside any case. 57 were created in 2024 or later, and 13 have never been run.",
   "5 eDiscovery Administrators are assigned.",
   "No case holds or case hold rules were returned. Cases are only listed for case members, so an eDiscovery Administrator needs to confirm."]},
 {"area":"Insider Risk & Communication Compliance","status":"good","headline":"6 Insider Risk policies and 7 Communication Compliance policies are active",
  "points":[
   "Insider Risk policies cover data leaks (one quick policy is scoped to a single user), anomalous file access volume, departing employee bulk transfer and risky AI usage. Session recording is configured.",
   "Communication Compliance policies cover inappropriate text and images, outbound messages, user-reported messages, unethical AI agent interactions, compliance violations, and a policy named 'Everything' that reviews 100% of messages across all workloads.",
   "Information Barriers are not enabled for the tenant.",
   "No DSPM for AI collection policies are configured."]},
 {"area":"Access (Purview RBAC)","status":"review","headline":"83 Purview role groups, 16 with members (74 assignments across 33 accounts)",
  "points":[
   "Audit Manager has the most members (25), including a service account (bot).",
   "Purview Administrators and Compliance Administrator have 6 members each. eDiscovery Manager has 5. Organization Management has no direct members.",
   "Entra admin roles were outside this review's access (see Scope)."]},
]

strengths = [
 "Highly Confidential – Internal Only content is blocked from external sharing in both email and SharePoint/OneDrive, and alerts go to a shared mailbox.",
 "Regulated content is excluded from Copilot processing and blocked from claude.ai on managed devices. Labeled content going to unsanctioned AI tools is audited and alerted to the SOC.",
 "Client and regulated sites are labeled automatically at scale, so the work of classifying client content is already done.",
 "Insider Risk policies cover departing employees, data leaks, unusual access volume and risky AI usage.",
 "Exchange email and Teams chats are retained for 7 years. Every DLP and retention policy deployed successfully.",
 "Container labels exist for sites, groups and Teams, ready to manage privacy and sharing at the site level.",
]

LEARN = {
 "dlpsim":("Learn about DLP simulation mode","https://learn.microsoft.com/en-us/purview/dlp-simulation-mode-learn"),
 "dlpsimstart":("Get started with DLP simulation mode","https://learn.microsoft.com/en-us/purview/dlp-simulation-mode-get-started"),
 "dlpalerts":("Get started with DLP alerts","https://learn.microsoft.com/en-us/purview/dlp-alerts-get-started"),
 "autolabel":("Automatically apply a sensitivity label","https://learn.microsoft.com/en-us/purview/apply-sensitivity-label-automatically"),
 "createlabels":("Create and publish sensitivity labels","https://learn.microsoft.com/en-us/purview/create-sensitivity-labels"),
 "defaultlabels":("Default sensitivity labels and policies","https://learn.microsoft.com/en-us/purview/default-sensitivity-labels-policies"),
 "coauth":("Enable co-authoring for encrypted documents","https://learn.microsoft.com/en-us/purview/sensitivity-labels-coauthoring"),
 "retspo":("Learn about retention for SharePoint and OneDrive","https://learn.microsoft.com/en-us/purview/retention-policies-sharepoint"),
 "retention":("Learn about retention policies and labels","https://learn.microsoft.com/en-us/purview/retention"),
 "createret":("Create and configure retention policies","https://learn.microsoft.com/en-us/purview/create-retention-policies"),
 "retlimits":("Limits for retention policies","https://learn.microsoft.com/en-us/purview/retention-limits"),
 "auditret":("Manage audit log retention policies","https://learn.microsoft.com/en-us/purview/audit-log-retention-policies"),
 "auditsol":("Learn about auditing solutions","https://learn.microsoft.com/en-us/purview/audit-solutions-overview"),
 "alerts":("Alert policies in the Microsoft Defender portal","https://learn.microsoft.com/en-us/defender-xdr/alert-policies"),
 "collection":("Collection policies overview","https://learn.microsoft.com/en-us/purview/collection-policies-solution-overview"),
 "dspmai":("Considerations for DSPM for AI","https://learn.microsoft.com/en-us/purview/dspm-for-ai-considerations"),
}

opps = [
 {"id":"O1","area":"Data Loss Prevention","priority":"High","title":"Move the Client Data and Regulated DLP policies out of test mode",
  "obs":"The 12 auto-labeling policies are already applying Client Data and Regulated labels across about 950 client sites. The four DLP policies that act on those labels are still in test mode. Those four policies encrypt email and send alerts in Exchange, and block anonymous sharing in SharePoint/OneDrive. Neither label encrypts on its own, so labeled client content currently has classification but no enforced protection.",
  "impact":"Labeled client and regulated content can still be emailed externally without encryption or shared through anonymous links. According to Microsoft, alerts from policies in simulation appear only on the simulation alerts tab. They don't reach the DLP alerts console or Microsoft Defender.",
  "rec":"Review the simulation matches for the four policies, adjust any rules that produce false positives, and then turn each policy on. Start with the SharePoint/OneDrive anonymous-sharing block. It has the least effect on users and closes the most direct exposure.",
  "refs":["dlpsim","dlpsimstart"]},
 {"id":"O2","area":"Retention & Records","priority":"High","title":"Add retention for SharePoint, OneDrive and Microsoft 365 Groups",
  "obs":"Only Exchange and Teams have a retention policy. The third policy only publishes three keep-only retention labels. SharePoint, OneDrive and Microsoft 365 Group content is retained only when a user applies one of those labels to an item.",
  "impact":"Files in SharePoint and OneDrive, including the client sites, can be permanently deleted with no retained copy. There's also no consistent schedule for deleting old content.",
  "rec":"Agree a retention schedule with Legal and Compliance and apply it through retention policies at the site and account level. Use adaptive scopes or static scopes as needed, plus auto-applied retention labels where specific content types need item-level handling. Microsoft notes that retained content uses site storage through the Preservation Hold library, so plan for that.",
  "refs":["retspo","retention","createret"]},
 {"id":"O3","area":"Data Loss Prevention","priority":"High","title":"Make 'AS-01 – Exchange – Block Internal/Confidential labels with External' match its name",
  "obs":"This policy is turned on and matches 15 Internal, Confidential and Highly Confidential labels sent outside the organization. Its rule has no block, notification or alert action, so it only records matches. Its alert policy is also off.",
  "impact":"Administrators may assume external sending of those labels is blocked when it isn't.",
  "rec":"Decide the intended outcome for each label tier, such as block, block with override, encrypt or audit only. Add those actions to the rule, or rename the policy so it's clear it only audits.",
  "refs":["dlpsim"]},
 {"id":"O4","area":"Auto-labeling","priority":"Medium","title":"Consolidate and clean up the site-based auto-labeling policies",
  "obs":"12 policies list 1,018 site entries for 954 distinct sites. 61 sites are listed in more than one policy, and most of 'ClientData10' (edited 27 Oct 2026) repeats sites already in 'ClientData05'. 13 test, demo or archived sites are included. ECI's own site and 6 'WL-ECS' sites are labeled Client Data.",
  "impact":"Microsoft allows at most 100 sites to be included or excluded in each policy, so every new batch of client sites needs another policy. Duplicates and test sites make the policies harder to audit, and internal sites may be mislabeled as client data.",
  "rec":"Remove duplicate and test sites and confirm the classification of the ECI and WL-ECS sites. Then consider SharePoint adaptive scopes, for example based on a site property or naming convention, so new client sites are picked up without editing policies.",
  "refs":["autolabel"]},
 {"id":"O5","area":"Information Protection","priority":"Medium","title":"Rationalize the label taxonomy and fix the label order",
  "obs":"An older label set (Personal, General, Confidential/*, Highly Confidential/*) runs alongside a newer one (Public–*, Internal–*, Client Data, HR, Regulated, Internal Only). Internal is priority 19, which ranks it above Highly Confidential (priority 15).",
  "impact":"Label order sets sensitivity. Labels lower in the list are treated as more sensitive, which drives downgrade justification and DLP and auto-labeling behavior. With the current order, moving from Highly Confidential to Internal counts as an upgrade. Two overlapping sets of labels also confuse users.",
  "rec":"Agree one target taxonomy and reorder labels from least to most sensitive. Plan how to retire the labels that are no longer needed, keeping any label still used by DLP, auto-labeling or existing protected content until it's replaced.",
  "refs":["createlabels"]},
 {"id":"O6","area":"Information Protection","priority":"Medium","title":"Publish the newer labels and set default labeling",
  "obs":"7 enabled labels aren't in any label policy: both Public sub-labels, HR, and Internal with its three sub-labels. No policy sets a default label or makes labeling mandatory.",
  "impact":"Users can't choose the Internal or Public sub-labels, even though DLP and monitoring policies already reference them. Content that users don't label stays unlabeled.",
  "rec":"Add the target labels to the Global Policy and set a default label for documents and email, for example Internal – General. Decide whether to require labeling for documents and email, based on how users respond once defaults are in place.",
  "refs":["createlabels","defaultlabels"]},
 {"id":"O7","area":"Information Protection","priority":"Medium","title":"Retire the 2021 test label and auto-labeling policies",
  "obs":"These test policies from 2021 are still active: HR Policy, PII-test and AIP-Test (label policies scoped to individual users or a test group), AIP-Test AutoLabel Policy (in simulation) and the AIP-test label. Exchange Policy (PII auto-labeling) has been in simulation since at least 2024. Scanner Policy targets a scanner service account.",
  "impact":"Leftover test policies give some users different label sets, make troubleshooting harder, and leave it unclear which configuration is authoritative.",
  "rec":"Confirm each test policy's owner and purpose, then remove what's no longer needed. Decide whether to turn on the Exchange PII auto-labeling policy or retire it. Confirm whether the information protection scanner is still in use.",
  "refs":["autolabel"]},
 {"id":"O8","area":"Data Loss Prevention","priority":"Medium","title":"Clean up the 2022 test DLP policies and route alerts to shared mailboxes",
  "obs":"Six test or default policies from 2022 are still enforced. One covers all of OneDrive, and seven of their alerts go to one individual's mailbox. '[ECI Base] Default Policy' is turned off. 'Exchange Policy – Block multiple client names' is in silent test mode.",
  "impact":"Alerts depend on one person, and overlapping policies make it hard to see what is actually enforced.",
  "rec":"Merge test policies into the production policy set or remove them. Send DLP alerts to a monitored shared mailbox or the SOC, and manage them in Microsoft Defender as Microsoft recommends. Decide whether to keep the '[ECI Base]' and 'client names' policies.",
  "refs":["dlpalerts"]},
 {"id":"O9","area":"Audit & Alerts","priority":"Medium","title":"Review the alert policies that are turned off",
  "obs":"12 of 75 alert policies are off. They include all 7 Communication Compliance alerts and the built-in 'Creation of forwarding/redirect rule' alert.",
  "impact":"With the forwarding/redirect alert off, there's no automatic alert when a mailbox forwarding or redirect rule is created, a common way data leaves the organization. With the Communication Compliance alerts off, matches only appear if a reviewer opens the dashboard.",
  "rec":"Turn the forwarding/redirect alert back on, routed to the SOC. For Communication Compliance, decide whether reviewers get email alerts or work from the dashboard, and record that decision.",
  "refs":["alerts"]},
 {"id":"O10","area":"AI & Copilot","priority":"Medium","title":"Extend Copilot and AI protections beyond Regulated content",
  "obs":"Regulated content is excluded from Copilot and blocked from claude.ai. The default Copilot prompt protection policy has been in test mode since March 2026. Client Data and Highly Confidential content aren't excluded from Copilot processing. There are no DSPM for AI collection policies.",
  "impact":"Copilot can include Client Data in responses for anyone who already has access to it. Without collection policies, prompts and responses for AI apps beyond Microsoft 365 Copilot aren't captured for audit, eDiscovery or Insider Risk.",
  "rec":"Turn on the Copilot prompt protection policy after reviewing its matches. Decide whether Client Data and Highly Confidential content should also be excluded from Copilot. Set up collection policies for the AI apps in use. Microsoft notes that some AI app scenarios use pay-as-you-go billing through an Azure subscription, and the portal shows when that applies.",
  "refs":["collection","dspmai"]},
 {"id":"O11","area":"Retention & Records","priority":"Low","title":"Decide whether to use records management",
  "obs":"No record or regulatory labels and no disposition reviews. File plan descriptors exist but aren't attached to any label. Three event types are defined with no events. The adaptive scope 'Test-SPO' isn't used by any policy.",
  "impact":"There's no evidence of records being declared or disposed of in a controlled, reviewable way.",
  "rec":"Once the retention schedule (O2) is agreed, decide whether any content needs to be declared as records with disposition review. Then attach the file plan to those labels and use event-based retention where an event starts the retention period, such as a contract ending. Remove unused test scopes.",
  "refs":["retention","retlimits"]},
 {"id":"O12","area":"Retention & Records","priority":"Low","title":"Rationalize the older Exchange retention (MRM) policies",
  "obs":"There are 8 Exchange MRM policies with 18 tags. They include 'Delete After 1 Month', which has no tags, and 'Delete After 3 Months', which permanently deletes items after 90 days, running alongside the 7-year Purview Exchange retention policy.",
  "impact":"Overlapping settings are hard to explain to auditors and users. Purview retention keeps copies of deleted items, but users still see mail disappear after 90 days in mailboxes under that policy.",
  "rec":"Keep MRM for archiving only, and manage deletion through Purview retention policies. Remove unused MRM policies once you've confirmed no mailboxes use them.",
  "refs":["retention"]},
 {"id":"O13","area":"Information Protection","priority":"Low","title":"Evaluate co-authoring for encrypted files and PDF labeling",
  "obs":"Co-authoring for encrypted files and sensitivity labeling for PDFs are both off.",
  "impact":"Microsoft notes that without co-authoring, users must check out encrypted files stored in SharePoint or OneDrive to edit them in desktop Office, or use Office for the web.",
  "rec":"Evaluate turning on co-authoring. Before you do, confirm that no apps, scripts or mail flow rules read label information from the old document properties, because Microsoft documents that turning it on changes where label information is stored. Evaluate PDF labeling with it.",
  "refs":["coauth"]},
 {"id":"O14","area":"Audit & Alerts","priority":"Low","title":"Confirm audit log retention meets requirements",
  "obs":"No custom audit log retention policies exist. Microsoft's default Audit (Premium) policy keeps Exchange, SharePoint, OneDrive and Entra records for one year, and other records follow the license default.",
  "impact":"Teams, Copilot, DLP and other audit records may age out before an investigation needs them.",
  "rec":"Agree retention periods for audit records with Legal and Security, and create audit retention policies for the record types that need longer retention. Microsoft licenses longer audit retention per user, as part of Audit (Premium) and an add-on for retention up to 10 years.",
  "refs":["auditret","auditsol"]},
 {"id":"O15","area":"eDiscovery","priority":"Low","title":"Bring eDiscovery work into cases and tidy up old searches",
  "obs":"All 66 content searches sit outside any case, and 13 have never been run. The reviewing account can't see any cases.",
  "impact":"Searches outside cases have no case-level access control, holds or audit trail tying them to a matter.",
  "rec":"Have an eDiscovery Administrator confirm the case inventory and active holds. Run new work inside cases and remove old or never-run searches under the agreed process.",
  "refs":[]},
 {"id":"O16","area":"Insider Risk & Communication Compliance","priority":"Low","title":"Check the scope of the Insider Risk and Communication Compliance policies",
  "obs":"'Data leaks quick policy' is scoped to one user. The Communication Compliance policy 'Everything' reviews 100% of messages across all users and workloads, including Copilot.",
  "impact":"A data leak policy scoped to one user gives limited coverage. A 100% review policy across everyone may create more volume than reviewers can handle and raises privacy questions.",
  "rec":"Confirm that each policy's scope is intended and reflects agreed privacy and HR guidance. Widen the data leak policy or retire it, and set the sampling rate and scope of 'Everything' to a level reviewers can manage.",
  "refs":[]},
 {"id":"O17","area":"Data Loss Prevention","priority":"Low","title":"Review the Endpoint DLP global settings",
  "obs":"Text extraction from images (OCR) is off. The only website group defined is for Claude, and no printer, removable media or network share groups are configured.",
  "impact":"Sensitive content in screenshots and scanned images isn't detected, and you can't apply finer controls to printers or USB drives.",
  "rec":"Decide whether OCR is needed. Microsoft bills it on a pay-as-you-go basis through an Azure subscription. Define groups for approved devices and AI sites as the endpoint policies mature.",
  "refs":[]},
]

scope = {
 "collected":"Microsoft Purview configuration (Information Protection, DLP, retention and records, eDiscovery, audit retention and alerts, Insider Risk, Communication Compliance, Information Barriers, DSPM for AI, Purview role groups), plus Exchange retention (MRM) and privileged access settings. Read-only PowerShell collection on 27 Oct 2026, 16:20–16:38 CDT. 44 of 45 data sets were collected. The one failure was the Information Barriers status check, which reported that the feature isn't enabled.",
 "notcollected":[
  "Whether the unified audit log and mailbox auditing are turned on",
  "Licensing and Purview service plans",
  "Entra admin roles and PIM",
  "SharePoint tenant settings (label integration, sharing)",
  "Exchange encryption (IRM/OME), mail flow and journal rules, Customer Key and Customer Lockbox",
  "Compliance security filters",
  "eDiscovery cases and holds (only visible to case members)",
  "Portal-only items: trainable classifiers, device onboarding, Compliance Manager, Adaptive Protection"]
}

data = {"setup":setup,"strengths":strengths,"opps":opps,"learn":LEARN,"scope":scope}

kpis = [("23","Sensitivity labels","8 encrypt"),("17","Auto-labeling policies","~950 client sites"),("12 / 23","DLP policies enforced","10 in test mode"),
        ("3","Retention policies","No SharePoint/OneDrive"),("12 / 75","Alert policies off",""),("6 + 7","Insider Risk / Comm. Compliance","policies active")]
kpi_html = "".join(f'<div class="kpi"><div class="kv">{html.escape(a)}</div><div class="kl">{html.escape(b)}</div><div class="ks">{html.escape(c)}</div></div>' for a,b,c in kpis)

page = r"""<!DOCTYPE html>
<html lang="en-US" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ECI Microsoft Purview Environment Review</title>
<meta name="color-scheme" content="light dark">
<style>
:root{--bg:#f6f7f9;--card:#ffffff;--fg:#1b1f24;--muted:#5b6470;--border:#e2e6eb;--accent:#0f5ea8;--accent-soft:#e7f0fa;
--high:#b42318;--high-bg:#fdecea;--med:#b54708;--med-bg:#fef4e6;--low:#1d6b48;--low-bg:#e8f5ee;--info:#475467;--info-bg:#eef1f5;
--good:#1d6b48;--partial:#b54708;--gap:#b42318;--review:#0f5ea8;color-scheme:light;--radius:10px}
@media (prefers-color-scheme: dark){:root{--bg:#0f141a;--card:#171e26;--fg:#e8ecf1;--muted:#9aa5b1;--border:#2a3440;--accent:#6aa9e9;--accent-soft:#1b2a3a;
--high:#f97066;--high-bg:#3a1714;--med:#fdb022;--med-bg:#3a2a10;--low:#47cd89;--low-bg:#123222;--info:#b0bac5;--info-bg:#222b35;
--good:#47cd89;--partial:#fdb022;--gap:#f97066;--review:#6aa9e9;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:"Segoe UI",-apple-system,Roboto,Helvetica,Arial,sans-serif;line-height:1.55;text-align:start}
header.top{background:var(--accent);color:#fff;padding-block:28px 22px;padding-inline:24px}
header.top .wrap,main{max-width:1180px;margin-inline:auto}
header.top h1{margin:0 0 4px;font-size:1.7rem;font-weight:650}
header.top p{margin:0;opacity:.9;font-size:.95rem}
.meta{display:flex;flex-wrap:wrap;gap:6px 18px;margin-block-start:10px;font-size:.85rem;opacity:.92}
main{padding:20px 24px 60px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-block:4px 18px}
.kpi{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:14px 16px}
.kv{font-size:1.55rem;font-weight:700;color:var(--accent)}.kl{font-weight:600;font-size:.88rem}.ks{color:var(--muted);font-size:.8rem}
nav.tabs{display:flex;gap:4px;border-block-end:2px solid var(--border);margin-block-end:18px;flex-wrap:wrap}
nav.tabs button{background:none;border:0;padding:10px 16px;font:inherit;font-weight:600;color:var(--muted);cursor:pointer;border-block-end:3px solid transparent;margin-block-end:-2px}
nav.tabs button[aria-selected="true"]{color:var(--accent);border-block-end-color:var(--accent)}
nav.tabs button:focus-visible,.chip:focus-visible,.card summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
section.panel[hidden]{display:none}
h2{font-size:1.2rem;margin:6px 0 12px}
.lead{color:var(--muted);margin-block:0 16px;max-width:860px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px}
.box{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:16px 18px}
.box h3{margin:0 0 6px;font-size:1rem;display:flex;align-items:center;gap:8px;justify-content:space-between}
.box .hl{font-weight:600;margin:0 0 8px;font-size:.92rem}
.box ul{margin:0;padding-inline-start:18px;font-size:.88rem;color:var(--fg)}.box li{margin-block:3px}
.status{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding:2px 8px;border-radius:999px;white-space:nowrap}
.st-good{color:var(--good);background:var(--low-bg)}.st-partial{color:var(--partial);background:var(--med-bg)}.st-gap{color:var(--gap);background:var(--high-bg)}.st-review{color:var(--review);background:var(--accent-soft)}
.strengths{background:var(--card);border:1px solid var(--border);border-inline-start:4px solid var(--good);border-radius:var(--radius);padding:14px 18px;margin-block-end:16px}
.strengths h3{margin:0 0 6px;font-size:1rem}.strengths ul{margin:0;padding-inline-start:18px;font-size:.9rem}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-block-end:14px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{border:1px solid var(--border);background:var(--card);color:var(--fg);border-radius:999px;padding:5px 12px;font:inherit;font-size:.83rem;cursor:pointer}
.chip[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
input[type=search],select{font:inherit;font-size:.88rem;padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--fg)}
input[type=search]{min-width:220px;flex:1}
.toolbar .spacer{flex:1}
.btn{font:inherit;font-size:.85rem;border:1px solid var(--border);background:var(--card);color:var(--fg);padding:6px 12px;border-radius:8px;cursor:pointer}
.summarybar{display:flex;gap:14px;flex-wrap:wrap;font-size:.85rem;color:var(--muted);margin-block-end:10px}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);margin-block-end:10px;overflow:hidden}
.card.done{opacity:.6}
.card summary{list-style:none;cursor:pointer;padding:12px 16px;display:grid;grid-template-columns:auto auto 1fr auto;gap:10px;align-items:center}
.card summary::-webkit-details-marker{display:none}
.pid{font-weight:700;color:var(--muted);font-size:.85rem;min-width:30px}
.pri{font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;text-transform:uppercase;letter-spacing:.04em}
.pri-High{color:var(--high);background:var(--high-bg)}.pri-Medium{color:var(--med);background:var(--med-bg)}.pri-Low{color:var(--low);background:var(--low-bg)}
.ttl{font-weight:600}.area{font-size:.78rem;color:var(--muted)}
.chev{transition:transform .15s;color:var(--muted)}details[open] .chev{transform:rotate(90deg)}
.body{padding:2px 16px 16px;border-block-start:1px solid var(--border);display:grid;gap:10px}
.body h4{margin:10px 0 2px;font-size:.78rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.body p{margin:0;font-size:.92rem}
.refs a{color:var(--accent);font-size:.86rem;margin-inline-end:14px;display:inline-block}
.track{display:flex;align-items:center;gap:8px;font-size:.85rem;color:var(--muted);margin-block-start:6px}
.empty{padding:24px;text-align:center;color:var(--muted)}
table{border-collapse:collapse;width:100%;font-size:.88rem;background:var(--card);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}
th,td{padding:8px 12px;border-block-end:1px solid var(--border);text-align:start;vertical-align:top}
th{background:var(--accent-soft);font-weight:600}
.matrix td.c{text-align:center;font-weight:700}
footer{max-width:1180px;margin-inline:auto;padding:0 24px 40px;color:var(--muted);font-size:.8rem}
@media print{nav.tabs,.toolbar,.track,.btn{display:none!important}section.panel[hidden]{display:block!important}details{break-inside:avoid}header.top{background:#fff;color:#000;border-block-end:3px solid #0f5ea8}.card .body{display:grid}}
</style>
</head>
<body>
<header class="top"><div class="wrap">
<h1>Microsoft Purview Environment Review</h1>
<p>ECI tenant: current setup and improvement opportunities</p>
<div class="meta"><span>Prepared by Kevin McKinnerney, Microsoft Purview Principal Consultant</span><span>Data collected 27 Oct 2026, 16:20–16:38 CDT</span><span>Read-only, access-scoped review</span></div>
</div></header>
<main>
<div class="kpis">__KPIS__</div>
<nav class="tabs" role="tablist" aria-label="Report sections">
<button role="tab" id="t-setup" aria-controls="p-setup" aria-selected="true">Current setup</button>
<button role="tab" id="t-opps" aria-controls="p-opps" aria-selected="false">Opportunities <span id="oppcount"></span></button>
<button role="tab" id="t-matrix" aria-controls="p-matrix" aria-selected="false">Priority matrix</button>
<button role="tab" id="t-scope" aria-controls="p-scope" aria-selected="false">Scope &amp; method</button>
</nav>

<section class="panel" id="p-setup" role="tabpanel" aria-labelledby="t-setup">
<h2>Summary of current setup</h2>
<p class="lead">ECI has invested in Purview across information protection, DLP, Insider Risk and AI controls. Client sites are labeled automatically at scale, and the most sensitive content tier is protected by enforced DLP. The main gaps are enforcement and lifecycle. Most client data protections are still in test mode, SharePoint and OneDrive content has no retention, and several policies from earlier testing are still in place.</p>
<div class="strengths"><h3>What's working well</h3><ul id="strengths"></ul></div>
<div class="grid2" id="setupgrid"></div>
</section>

<section class="panel" id="p-opps" role="tabpanel" aria-labelledby="t-opps" hidden>
<h2>Opportunities for improvement</h2>
<p class="lead">Select an item for the observation, impact and recommendation. Use the filters to focus on an area or priority, and tick items as you review them (ticks are saved in this browser only).</p>
<div class="toolbar">
<div class="chips" id="prichips" role="group" aria-label="Priority filter"></div>
<select id="areasel" aria-label="Area filter"><option value="">All areas</option></select>
<input type="search" id="q" placeholder="Search opportunities…" aria-label="Search opportunities">
<button class="btn" id="expand" type="button">Expand all</button>
<button class="btn" id="collapse" type="button">Collapse all</button>
<button class="btn" id="print" type="button">Print</button>
</div>
<div class="summarybar" id="sumbar"></div>
<div id="opplist"></div>
</section>

<section class="panel" id="p-matrix" role="tabpanel" aria-labelledby="t-matrix" hidden>
<h2>Priority matrix by area</h2>
<p class="lead">The number of opportunities in each area at each priority. Select a number to see those items.</p>
<table class="matrix" id="matrix"></table>
</section>

<section class="panel" id="p-scope" role="tabpanel" aria-labelledby="t-scope" hidden>
<h2>Scope and method</h2>
<div class="grid2">
<div class="box"><h3>What was reviewed</h3><p id="collected" class="hl" style="font-weight:400"></p></div>
<div class="box"><h3>Not reviewed (no read access) <span class="status st-review">Validate</span></h3><ul id="notcollected"></ul></div>
</div>
<p class="lead" style="margin-block-start:16px">An empty result in an area restricted by role, such as eDiscovery cases, reflects what the reviewing account could see. The areas above should be validated before final conclusions are drawn. Recommendations are based on Microsoft documentation and are linked on each opportunity.</p>
</section>
</main>
<footer>Source: read-only PowerShell export PurviewReview-ECI-Scoped-20261027-162016. Microsoft licensing and billing apply to some capabilities mentioned; refer to the linked Microsoft documentation.</footer>
<script id="data" type="application/json">__DATA__</script>
<script>
(function(){
const D=JSON.parse(document.getElementById('data').textContent);
const $=s=>document.querySelector(s);
const el=(t,c,txt)=>{const e=document.createElement(t);if(c)e.className=c;if(txt!==undefined)e.textContent=txt;return e;};
const store={get(k){try{return JSON.parse(localStorage.getItem(k)||'{}')}catch(e){return {}}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
const KEY='eci-purview-review-2026-10-27';let done=store.get(KEY);
// tabs
const tabs=[...document.querySelectorAll('nav.tabs button')];
function show(id){tabs.forEach(b=>{const on=b.id===id;b.setAttribute('aria-selected',on);document.getElementById(b.getAttribute('aria-controls')).hidden=!on;});}
tabs.forEach(b=>b.addEventListener('click',()=>show(b.id)));
// strengths & setup
D.strengths.forEach(s=>$('#strengths').appendChild(el('li','',s)));
const stLabel={good:'In place',partial:'Partially in place',gap:'Gap',review:'Needs review'};
D.setup.forEach(a=>{const b=el('div','box');const h=el('h3');h.appendChild(el('span','',a.area));h.appendChild(el('span','status st-'+a.status,stLabel[a.status]));b.appendChild(h);
 b.appendChild(el('p','hl',a.headline));const ul=el('ul');a.points.forEach(p=>ul.appendChild(el('li','',p)));b.appendChild(ul);$('#setupgrid').appendChild(b);});
// scope
$('#collected').textContent=D.scope.collected;D.scope.notcollected.forEach(s=>$('#notcollected').appendChild(el('li','',s)));
// filters
const PRI=['High','Medium','Low'];let priSel=new Set();let areaSel='';let q='';
const areas=[...new Set(D.opps.map(o=>o.area))];
areas.forEach(a=>{const o=el('option','',a);o.value=a;$('#areasel').appendChild(o);});
const allChip=el('button','chip','All');allChip.type='button';allChip.setAttribute('aria-pressed','true');$('#prichips').appendChild(allChip);
const chips={};PRI.forEach(p=>{const c=el('button','chip',p);c.type='button';c.setAttribute('aria-pressed','false');chips[p]=c;$('#prichips').appendChild(c);
 c.addEventListener('click',()=>{priSel.has(p)?priSel.delete(p):priSel.add(p);sync();render();});});
allChip.addEventListener('click',()=>{priSel.clear();sync();render();});
function sync(){allChip.setAttribute('aria-pressed',priSel.size===0);PRI.forEach(p=>chips[p].setAttribute('aria-pressed',priSel.has(p)));}
$('#areasel').addEventListener('change',e=>{areaSel=e.target.value;render();});
$('#q').addEventListener('input',e=>{q=e.target.value.toLowerCase();render();});
$('#expand').addEventListener('click',()=>document.querySelectorAll('#opplist details').forEach(d=>d.open=true));
$('#collapse').addEventListener('click',()=>document.querySelectorAll('#opplist details').forEach(d=>d.open=false));
$('#print').addEventListener('click',()=>{document.querySelectorAll('#opplist details').forEach(d=>d.open=true);window.print();});
function card(o){const d=el('details','card'+(done[o.id]?' done':''));d.id='opp-'+o.id;const s=el('summary');
 s.appendChild(el('span','pid',o.id));s.appendChild(el('span','pri pri-'+o.priority,o.priority));
 const t=el('div');t.appendChild(el('div','ttl',o.title));t.appendChild(el('div','area',o.area));s.appendChild(t);s.appendChild(el('span','chev','\u203A'));d.appendChild(s);
 const b=el('div','body');[['Observation',o.obs],['Why it matters',o.impact],['Recommendation',o.rec]].forEach(([h,p])=>{const w=el('div');w.appendChild(el('h4','',h));w.appendChild(el('p','',p));b.appendChild(w);});
 if(o.refs.length){const w=el('div','refs');w.appendChild(el('h4','','Microsoft documentation'));o.refs.forEach(r=>{const L=D.learn[r];if(!L)return;const a=el('a','',L[0]);a.href=L[1];a.target='_blank';a.rel='noopener noreferrer';w.appendChild(a);});b.appendChild(w);}
 const tr=el('label','track');const cb=document.createElement('input');cb.type='checkbox';cb.checked=!!done[o.id];
 cb.addEventListener('change',()=>{if(cb.checked)done[o.id]=1;else delete done[o.id];store.set(KEY,done);d.classList.toggle('done',cb.checked);summary();});
 tr.appendChild(cb);tr.appendChild(document.createTextNode('Reviewed'));b.appendChild(tr);d.appendChild(b);return d;}
function match(o){if(priSel.size&&!priSel.has(o.priority))return false;if(areaSel&&o.area!==areaSel)return false;
 if(q){const h=(o.id+' '+o.title+' '+o.area+' '+o.obs+' '+o.impact+' '+o.rec).toLowerCase();if(!h.includes(q))return false;}return true;}
function summary(){const c={High:0,Medium:0,Low:0};D.opps.forEach(o=>c[o.priority]++);const n=Object.keys(done).length;
 $('#sumbar').textContent='High: '+c.High+'  ·  Medium: '+c.Medium+'  ·  Low: '+c.Low+'  ·  Reviewed: '+n+' of '+D.opps.length;
 $('#oppcount').textContent='('+D.opps.length+')';}
function render(){const L=$('#opplist');L.textContent='';const items=D.opps.filter(match);
 if(!items.length){L.appendChild(el('div','empty','No opportunities match the current filters.'));}
 items.forEach(o=>L.appendChild(card(o)));summary();}
// matrix
(function(){const T=$('#matrix');const hr=el('tr');['Area'].concat(PRI,['Total']).forEach(h=>hr.appendChild(el('th','',h)));const th=el('thead');th.appendChild(hr);T.appendChild(th);const tb=el('tbody');
 areas.forEach(a=>{const r=el('tr');r.appendChild(el('td','',a));let tot=0;PRI.forEach(p=>{const n=D.opps.filter(o=>o.area===a&&o.priority===p).length;tot+=n;const td=el('td','c');
  if(n){const btn=el('button','chip pri-'+p,String(n));btn.type='button';btn.addEventListener('click',()=>{priSel=new Set([p]);areaSel=a;$('#areasel').value=a;q='';$('#q').value='';sync();render();show('t-opps');});td.appendChild(btn);}else td.textContent='–';r.appendChild(td);});
  r.appendChild(el('td','c',String(tot)));tb.appendChild(r);});T.appendChild(tb);})();
render();
})();
</script>
</body>
</html>"""
page = page.replace("__KPIS__", kpi_html).replace("__DATA__", json.dumps(data).replace("</","<\\/"))
open(OUT,"w",encoding="utf-8").write(page)
print(len(page))
