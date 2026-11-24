'use strict';
const { page } = require('./shared');
const { diagram } = require('./diagram');

const AREAS = [
  ['Tenant and Entra', 'Who holds administrative power', ['Admin roles and who holds them', 'Permanent versus on-demand privileged access', 'Tenant-level identity settings that affect data protection']],
  ['Licensing', 'What is paid for versus what is used', ['Purchased and assigned Microsoft licences', 'Coverage per user, not just per tenant', 'Which protection features each user is entitled to']],
  ['Exchange Online', 'Email protection and audit', ['Mail audit and message encryption configuration', 'Mail-flow rules that touch sensitive content', 'Where email protection depends on other settings']],
  ['SharePoint and OneDrive', 'Where files live and who can share them', ['External sharing settings', 'Site labelling and sensitivity coverage', 'Sharing links and access defaults']],
  ['Information protection', 'Sensitivity labels', ['Which labels exist and whether users can see them', 'Default and mandatory labelling', 'Encryption and automatic labelling', 'Comparison with the recommended label set']],
  ['Data loss prevention', 'Stopping sensitive data leaving', ['Policies for email, files, Teams and Copilot', 'Whether policies enforce or only observe', 'Alert and detection volume']],
  ['Retention and records', 'Keeping and deleting the right content', ['Retention policies by workload', 'Records and retention labels', 'Irreversible settings such as Preservation Lock']],
  ['eDiscovery', 'Legal and investigation readiness', ['Cases and who administers them', 'Holds that are off or left on after a case closes']],
  ['Audit and alerts', 'Evidence and early warning', ['Whether auditing is on and for what', 'Alert policies and who receives them', 'Copilot activity in the audit trail']],
  ['Insider Risk and Communication Compliance', 'People-related risk', ['Whether policies exist and are staffed', 'Investigator and reviewer groups']],
  ['Roles and permissions', 'Who can administer Purview', ['Purview role groups and members', 'Separation of duties']],
];

const STEPS = [
  ['Collect', 'Read the tenant configuration, read-only.', 'The customer\u2019s administrator approves the ECI collector once and the app then reads the configuration with no one signing in. It only reads settings; it never changes anything in the customer\u2019s Microsoft 365. A full collection takes about 15 minutes and runs in the background. Where an area cannot be read this way, the app builds a ready-to-run request pack for the person who has the role.'],
  ['Combine', 'One stored picture per customer.', 'Each piece of collected data is stored with its date. The newest good data wins, a failed re-run never erases good data, and anything that was not collected is shown as \u201cnot assessed\u201d rather than guessed.'],
  ['Assess', 'Compare against the ECI baseline.', 'About 50 checks compare what exists with what ECI recommends for the customer\u2019s target level. Each result is Aligned, Partly or Gap, and the customer is placed on a five-stage maturity ladder.'],
  ['Report', 'Plain-language reports.', 'Every gap is written as the problem, why it matters, where to fix it and the Microsoft reference. The same High, Medium and Low findings drive an Executive report, an Environment Review and a label and DLP catalogue.'],
  ['Track', 'Show progress over time.', 'Each assessment is saved. The app shows what is new, fixed or unchanged since the last point and since an agreed baseline, so progress is visible at every review.'],
];

const TIERS = {
  Essentials: ['Customers starting from nothing; most of the customer base.', 'Core labels, basic DLP, audit on, retention basics.', 'Microsoft 365 E3 or Business Premium level, per user.'],
  Standard: ['Customers adopting Microsoft 365 Copilot or with E5-level licensing.', 'Everything in Essentials plus automatic labelling, Copilot protections and wider DLP coverage.', 'Microsoft 365 E5 or E5 Compliance level, per user.'],
  Advanced: ['Customers that want the full control set for a general company.', 'Everything in Standard plus insider risk, communication compliance and deeper governance. Vertical packages are planned on top.', 'E5 level per user; some capabilities are billed by Microsoft pay-as-you-go through Azure.'],
  Regulated: ['Investment managers and other SEC/FINRA-regulated firms.', 'Everything in Advanced with the retention, supervision and evidence expectations of a regulated firm.', 'E5 level per user; some capabilities are billed by Microsoft pay-as-you-go through Azure.'],
};

function build() {
  const bar = `<nav class="bar" role="tablist">${['Overview', 'How it works', 'What it covers', 'What you receive', 'Safety and licensing', 'Where it stands']
    .map((t, i) => `<button role="tab" data-tab="t${i}" aria-selected="${i === 0}">${t}</button>`).join('')}</nav>`;

  const flow = diagram({
    w: 1000, h: 150, label: 'Collect, combine, assess, report, track',
    nodes: [['Collect', 'read-only'], ['Combine', 'one picture'], ['Assess', 'vs baseline'], ['Report', 'plain language'], ['Track', 'over time']]
      .map((t, i) => ({ id: 'n' + i, x: 10 + i * 200, y: 35, w: 160, h: 80, t, k: ['white', 'mauve', 'teal', 'blue', 'lime'][i] })),
    edges: [0, 1, 2, 3].map((i) => ({ a: 'n' + i, b: 'n' + (i + 1) })),
  });

  const t0 = `<section><h2>A repeatable Purview review, delivered as one application</h2>
<p class="lead">The ECI Purview Review app turns a Microsoft Purview configuration review from a manual, one-off exercise into a consistent, repeatable service. It reads how a customer\u2019s data protection is set up today, compares it with the ECI baseline, explains every gap in plain language and tracks progress over time.</p>
${flow}
<div class="grid">
<div class="card rule"><div class="kpi">11</div><h3>Areas reviewed</h3><p>From identity and licensing through labels, data loss prevention, retention, eDiscovery, audit and insider risk.</p></div>
<div class="card rule lime"><div class="kpi">~50</div><h3>Baseline checks</h3><p>Each rated High, Medium or Low, written as the problem, with why it matters and the Microsoft reference.</p></div>
<div class="card rule mauve"><div class="kpi">4</div><h3>Baseline levels</h3><p>Essentials, Standard, Advanced and Regulated, so each customer is measured against the right target.</p></div>
<div class="card rule blue"><div class="kpi">3</div><h3>Customer reports</h3><p>Executive report, Environment Review and a label and DLP catalogue, as interactive pages and Word documents.</p></div>
</div>
<h3>Why it matters</h3>
<div class="cols"><div class="card"><h3>For the customer</h3><ul><li>A clear, honest view of where data protection stands and what to do first.</li><li>The same findings in every report, so leadership and administrators see one story.</li><li>Evidence of progress at every review.</li></ul></div>
<div class="card"><h3>For ECI</h3><ul><li>Every review is built the same way, so quality does not depend on who runs it.</li><li>Faster, lower-effort reviews and a natural on-ramp to the managed service.</li><li>Customer reviews feed the repeatable baseline.</li></ul></div></div></section>`;

  const t1 = `<section><h2>How it works</h2><p class="lead">Five steps. Select a step for detail.</p>
<div class="steps" id="steps">${STEPS.map((s, i) => `<button class="step" data-step="${i}" aria-pressed="${i === 0}"><h3>${s[0]}</h3><p>${s[1]}</p></button>`).join('')}</div>
<div class="stepdetail" id="stepdetail">${STEPS[0][2]}</div>
<h3>Connecting a customer tenant</h3>
<p>Each customer is connected once. The app produces an approval link and a short, copy-ready script for the customer\u2019s Global Administrator. The script signs in to that customer\u2019s tenant only, confirms it is the right one, and gives the ECI collector three read-only roles (Global Reader, Compliance Administrator and Security Reader). The collector cannot change configuration. After that, collections run on demand without further sign-in, and a run that finishes with skipped or failed items is shown as \u201ccompleted with gaps\u201d, never as a clean pass.</p>
<p>Where a customer prefers to own the connection, their Global Administrator can instead create the app registration in their own tenant using an ECI-provided script and email, then send back the tenant and client IDs; the app collects through that registration.</p>
<h3>Requesting a new customer (account team)</h3>
<p>Account team members request a customer from the app by entering the customer\u2019s details and tenant. The customer appears with an approval pending page and a notification email is prepared for the review team. It becomes viewable once a collection has run.</p>
<h3>When the consultant does not hold every role</h3>
<p>Different parts of Purview need different administrator roles. Rather than blocking the review, the app checks what the signed-in person can read, collects that, and prepares a <b>request pack</b> for the rest: a small read-only package with copy-and-paste instructions for the administrator who holds the role. The results come back as a file and are imported into the same customer record.</p></section>`;

  const t2 = `<section><h2>What it covers</h2><p class="lead">Eleven areas of the Microsoft Purview and Microsoft 365 environment. Open any area to see what is reviewed.</p>
<div class="grid">${AREAS.map((a) => `<details class="card"><summary><span>${a[0]}<br><span class="pill">${a[1]}</span></span></summary><div class="body"><ul>${a[2].map((x) => `<li>${x}</li>`).join('')}</ul></div></details>`).join('')}</div>
<h3>Baseline levels</h3><p>Every customer is measured against a target level. Select one.</p>
<div class="chips" id="tiers">${Object.keys(TIERS).map((k, i) => `<button data-tier="${k}" aria-pressed="${i === 0}">${k}</button>`).join('')}</div>
<div class="card" id="tierdetail"></div>
<h3>Five-stage maturity ladder</h3>
<div class="ladder"><div><b>1 Discover</b>Configuration collected and reviewed</div><div><b>2 Classify</b>Labels published with a default label</div><div><b>3 Protect in simulation</b>Data loss prevention policies deployed</div><div><b>4 Enforce progressively</b>Enforced, nothing left in simulation</div><div><b>5 Govern and monitor</b>Retention, audit and alerting in place</div></div></section>`;

  const t3 = `<section><h2>What you receive</h2><p class="lead">All reports are branded, built from the same stored findings and available as an interactive page and a Word document.</p>
<div class="grid">
<div class="card rule"><h3>Executive report</h3><p>Short, outcome-first. Areas at risk, the high-priority findings and the actions that matter most.</p></div>
<div class="card rule lime"><h3>Environment Review</h3><p>Structured, tabbed review: summary, every finding with recommendation and reasoning, what changed, remediation plan and supporting detail.</p></div>
<div class="card rule mauve"><h3>Label and DLP catalogue</h3><p>The customer\u2019s labels and controls against the recommended set, showing what exists versus what is recommended.</p></div>
<div class="card rule blue"><h3>Findings and trend</h3><p>Every finding with a stable reference, its priority, and what changed since the last review and since the agreed baseline.</p></div>
<div class="card rule"><h3>Licensing review</h3><p>Purchased versus assigned licences and whether the configuration found matches what is licensed, per user.</p></div>
<div class="card rule lime"><h3>Request packs</h3><p>Read-only packages for administrators who hold roles the consultant does not.</p></div>
<div class="card rule mauve"><h3>Portfolio overview</h3><p>All customers with a baseline in one view: alignment score then and now, open findings by priority, and what has been resolved.</p></div>
<div class="card rule"><h3>Accepted risks</h3><p>When a customer decides to accept a risk, the finding is recorded with who accepted it and why. It leaves the roadmap and the score and appears in its own section of the reports; it can be reopened.</p></div>
<div class="card rule lime"><h3>AI review data</h3><p>One structured file per customer (findings with evidence, collection gaps, licensing, trend and collected data) that a consultant can give to Copilot for context and troubleshooting. Consultant-only.</p></div>
<div class="card rule blue"><h3>Account team view</h3><p>A read-only view for the account team: it opens on each customer\u2019s baseline assessment, with findings, reports and licensing, plus a welcome page that explains the baseline levels and how to request a customer.</p></div>
</div>
<div class="note"><b>Consistent by design.</b> The Executive report and the Environment Review use the same High, Medium and Low findings, so the two never disagree.</div></section>`;

  const t4 = `<section><h2>Safety and licensing</h2>
<div class="cols"><div class="card rule"><h3>Read-only against customer tenants</h3><ul><li>Collection only reads configuration. Only a fixed list of read commands is permitted; anything else is blocked.</li><li>Request packs are read-only and can pseudonymise user names, with the lookup kept on the administrator\u2019s machine.</li><li>Collected data is stored in ECI\u2019s Azure subscription and never committed to source control.</li></ul></div>
<div class="card rule lime"><h3>Controlled access</h3><ul><li>ECI consultants sign in with their Entra account; access is limited to a named group.</li><li>The account team has a separate read-only group. Anything that collects, imports, changes settings or removes a customer is blocked for them by the server, not just hidden.</li><li>Collection uses a certificate held in Key Vault, not a person\u2019s credentials.</li><li>Secrets are held in Azure Key Vault.</li><li>Packages that contain secret-like values are rejected on import.</li></ul></div></div>
<div class="card rule mauve"><h3>Licensing and cost</h3><p>Microsoft Purview capabilities are licensed per user by Microsoft, and some features are billed by Microsoft pay-as-you-go through Azure. The app shows, per user, which protection features a customer\u2019s licences cover, and flags where a recommendation needs a capability that is not yet licensed. The app does not include pricing; Microsoft charges apply.</p></div></section>`;

  const t5 = `<section><h2>Where it stands</h2>
<div class="grid"><div class="card rule"><h3>Working today</h3><ul><li>Customer projects, imports, snapshot and trend; customer display names editable</li><li>Tiered baseline assessment and findings</li><li>Executive report, Environment Review and catalogue in HTML and Word</li><li>Request packs, including a combined full-collection pack</li><li>Hosted in Azure with Entra sign-in; unattended read-only collection as a background job, proven on a first customer</li><li>Account team read-only view, customer requests and a portfolio overview</li><li>Employee-facing \u201cwhich label do I use\u201d help page</li><li>Accepted risks, customer-owned app registration option and an AI review data export</li></ul></div>
<div class="card rule lime"><h3>Next</h3><ul><li>Move the platform and collector to ECI\u2019s own tenant with publisher verification before wider customer use (migration plan and IT requirements are prepared)</li><li>Read Purview role group membership and compliance security filters unattended</li><li>Separate \u201cdo now\u201d from \u201cneeds Compliance and Legal\u201d actions</li><li>Vertical packages for the Advanced level</li></ul></div>
<div class="card rule mauve"><h3>Planned hardening</h3><ul><li>Audit trail of who did what</li><li>Automated build and release checks</li><li>Certificate rotation before expiry</li><li>Validation against more live tenants</li></ul></div></div>
<p>For the full architecture, see the companion <b>Technical design</b> document.</p></section>`;

  const body = [t0, t1, t2, t3, t4, t5].map((t, i) => `<div class="panel" id="t${i}"${i ? ' hidden' : ''}>${t}</div>`).join('');

  const script = `
var TIERS=${JSON.stringify(TIERS)},STEPS=${JSON.stringify(STEPS.map((s) => s[2]))};
function show(id){document.querySelectorAll('.panel').forEach(function(p){p.hidden=p.id!==id});document.querySelectorAll('[data-tab]').forEach(function(b){b.setAttribute('aria-selected',b.dataset.tab===id)});window.scrollTo(0,0);history.replaceState(null,'','#'+id)}
document.querySelectorAll('[data-tab]').forEach(function(b){b.onclick=function(){show(b.dataset.tab)}});
document.querySelectorAll('[data-step]').forEach(function(b){b.onclick=function(){document.querySelectorAll('[data-step]').forEach(function(x){x.setAttribute('aria-pressed',x===b)});document.getElementById('stepdetail').textContent=STEPS[b.dataset.step]}});
function tier(k){var t=TIERS[k];document.getElementById('tierdetail').innerHTML='<h3>'+k+'</h3><p><b>Best for:</b> '+t[0]+'</p><p><b>Includes:</b> '+t[1]+'</p><p><b>Licensing:</b> '+t[2]+' Microsoft charges apply.</p>';document.querySelectorAll('[data-tier]').forEach(function(x){x.setAttribute('aria-pressed',x.dataset.tier===k)})}
document.querySelectorAll('[data-tier]').forEach(function(b){b.onclick=function(){tier(b.dataset.tier)}});tier('Essentials');
if(/^#t[0-5]$/.test(location.hash))show(location.hash.slice(1));`;

  return page({
    title: 'ECI Purview Review: executive overview',
    subtitle: 'What the application does, what it covers and what customers receive.',
    meta: 'ECI Confidential. Kevin McKinnerney, Microsoft Purview Principal Consultant.',
    bar, body, script,
  });
}

module.exports = { build };
