'use strict';
// Interactive presenter guide for the demo instance. Content mirrors docs/DEMO-GUIDE.md.
const { page } = require('./shared');

const QUESTIONS = [
  ['Do we know what data we have?', 'Labels and classification show what is sensitive.'],
  ['Is it protected wherever it goes?', 'Encryption, data loss prevention and Copilot policies, including AI prompts and responses.'],
  ['Is it kept or deleted on purpose?', 'Retention and records govern content and AI interaction history.'],
  ['Can we see and investigate?', 'Audit, alerts, insider risk and eDiscovery provide evidence.'],
];

// [name, contains, securing data, AI readiness, theme]
const AREAS = [
  ['Tenant and Entra', 'Organisation, domains, admin roles, privileged access', 'Least-privilege admins limit who can change protection.', 'Controls who can administer Copilot and data settings.', 'Access'],
  ['Licensing', 'Purchased and assigned licences, service plans per user', 'Shows which protections are licensed and which users are covered.', 'Confirms Copilot and Purview features are licensed where needed.', 'Access'],
  ['Exchange Online', 'Mail encryption, transport rules, retention tags, holds, audit settings', 'Protects and retains email, the largest data store.', 'Mail is a major Copilot grounding source.', 'Protect'],
  ['SharePoint and OneDrive', 'Sharing and external access settings, site inventory', 'Limits oversharing at the source.', 'Reduces what Copilot can surface to the wrong people.', 'Protect'],
  ['Information protection', 'Sensitivity labels, label policies, auto-labelling', 'Classifies and encrypts data so it stays protected anywhere.', 'Copilot respects labels and usage rights, giving predictable AI behaviour.', 'Classify'],
  ['Data loss prevention', 'Policies and rules, test or enforced mode, Copilot-specific policies', 'Stops sensitive data leaving or being shared inappropriately.', 'Can block sensitive content from AI prompts and responses.', 'Protect'],
  ['Retention and records', 'Retention policies and labels, records, Copilot interactions location', 'Keeps what is required and removes what is not.', 'Governs AI interaction history and reduces stale data exposure.', 'Govern'],
  ['eDiscovery', 'Cases, searches, holds', 'Responds to legal and regulatory requests.', 'Includes AI interactions in investigations.', 'Govern'],
  ['Audit and alerts', 'Audit retention, alert policies, DLP detections, Copilot interaction sample', 'Evidence and detection.', 'Visibility into how AI is used.', 'Monitor'],
  ['Insider risk and communication compliance', 'Policies for risky activity and conduct', 'Detects data theft and misuse.', 'Flags risky AI-related behaviour.', 'Monitor'],
  ['Roles and permissions', 'Purview role groups and members', 'Separation of duties for compliance tools.', 'Keeps AI governance in the right hands.', 'Access'],
];

// [title, shows, say, demo, value]
const STEPS = [
  ['Portfolio overview', 'Every customer with a baseline: starting score, current score, open High, Medium and Low findings, items resolved and trend.', 'This is the account team\u2019s view of progress across the book of business.', 'Compare an advanced tenant with an early one, then open one.', 'One place to see who is ready for AI and who needs help.'],
  ['Overview', 'Tenant details, data collected by area and freshness (current, partial, stale, failed, not assessed), tier and consent status.', 'Missing means not assessed, never \u201cfine\u201d.', 'Point out a stale area and the partial run.', 'Trust in the result: you can see how complete the evidence is.'],
  ['Baseline assessment', 'The customer\u2019s baseline tier and each check rated aligned, improve or gap, grouped by area, with reasoning and the Microsoft capability behind it. This is the default view for the account team.', 'Tiers set expectations; the Welcome page shows the levels table.', 'Open a gap and read the reasoning and reference.', 'A plain-language target and a measurable gap, backed by documentation.'],
  ['Findings and trend', 'Every finding with severity and status, the change since the last point and since baseline, and the score trend.', 'Points are saved automatically after each collection; no manual step.', 'Show a tenant with a regression and one with steady improvement.', 'Progress is evidence, not opinion. Resolved items show the return on the work done.'],
  ['Reports', 'The Environment Review export (HTML and Word), the label help page and the baseline report.', 'Deliverable-grade output with findings, recommendations and supporting reasoning.', 'Open the Environment Review and the label help page.', 'Customer-ready documents with no rework.'],
  ['Licensing', 'Licences held and assigned against the configuration found, for example encryption configured but users not licensed. No pricing.', 'Licensing is per user, so coverage is checked per user.', 'Open a tenant with a licensing gap.', 'Closes licensing gaps before they become compliance or AI rollout problems.'],
  ['Account team view', 'The read-only experience: Welcome page, baseline levels, assessments, findings and reports.', 'Flip with the sidebar switch. Nothing here can change a tenant.', 'Request a new customer: the form asks for all details and the customer appears with an approval pending page until the first collection is run in the admin view.', 'Account managers get visibility and can start engagements safely.'],
  ['How collection works', 'Talk track only; collection is disabled in the demo.', 'The customer\u2019s Global Administrator approves the ECI Purview Collector once and assigns three read roles (Global Reader, Compliance Administrator, Security Reader). Collections then run unattended in about 15 minutes and every call is a read. Areas the collector cannot read are requested from a customer administrator with a request pack.', 'None.', 'Read-only, repeatable and low effort for the customer.'],
];

const PATHS = {
  'Executive (10 min)': ['Portfolio overview', 'One advanced and one early tenant', 'Findings and trend', 'A report'],
  'Security or compliance lead (20 min)': ['Portfolio overview', 'Baseline assessment', 'Areas table, with the AI readiness lens', 'A findings deep dive', 'Licensing'],
  'Account team (10 min)': ['Flip to the account team view', 'Welcome levels table', 'Baseline assessment', 'Request a customer'],
};

const CLOSE = [
  'Measured against a repeatable baseline, not opinion.',
  'Read-only and unattended; nothing changes in the customer\u2019s tenant.',
  'Progress is tracked and provable, which is what AI readiness needs.',
  'Microsoft capability, Microsoft charges apply (per-user licensing, plus pay-as-you-go where noted).',
];

const CHECK = ['Open the demo URL and confirm ten customers on the portfolio page.', 'Confirm the Demo data badge is visible and the sidebar switch flips to the account team view.', 'Have the local fallback running on the laptop.'];

const TABS = ['Start here', 'Walkthrough', 'Areas', 'By audience', 'Close and checklist'];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const THEMES = ['All', 'Access', 'Classify', 'Protect', 'Govern', 'Monitor'];

function build() {
  const bar = `<nav class="bar" role="tablist">${TABS.map((t, i) => `<button role="tab" data-tab="t${i}" aria-selected="${i === 0}">${t}</button>`).join('')}</nav>`;

  const t0 = `<section><h2>The story in one line</h2>
<p class="lead">Know where sensitive data is, protect it, and prove it is governed, so the organisation can adopt Microsoft 365 Copilot and other AI safely. The platform measures how far each customer is from that target and tracks progress over time.</p>
<p>About 20 minutes on the demo instance with ten fictitious tenants. Everything shown is synthetic. Microsoft charges apply to the Purview capabilities discussed (per-user licences, plus pay-as-you-go for some services).</p>
<h3>Why it matters for AI readiness</h3>
<p>Copilot and AI agents surface whatever a user can already reach. Oversharing, unlabelled content and weak governance become AI risks overnight. The review answers four questions.</p>
<div class="grid">${QUESTIONS.map((q, i) => `<div class="card rule ${['', 'lime', 'mauve', 'blue'][i]}"><div class="kpi">${i + 1}</div><h3>${q[0]}</h3><p>${q[1]}</p></div>`).join('')}</div></section>`;

  const t1 = `<section><h2>Walkthrough</h2><p class="lead">Eight stops. Select a stop, or use Next and Back.</p>
<div class="steps" id="steps">${STEPS.map((s, i) => `<button class="step" data-step="${i}" aria-pressed="${i === 0}"><h3>${s[0]}</h3></button>`).join('')}</div>
<div class="card" id="stepdetail"></div>
<div class="chips"><button id="prev">Back</button><button id="next">Next</button><button id="done">Mark as shown</button></div></section>`;

  const t2 = `<section><h2>Areas and what they contain</h2><p class="lead">Eleven areas. Filter by theme, then switch lens to talk about securing data or AI readiness.</p>
<div class="chips" id="themes">${THEMES.map((k, i) => `<button data-theme="${k}" aria-pressed="${i === 0}">${k}</button>`).join('')}</div>
<div class="chips" id="lens"><button data-lens="both" aria-pressed="true">Both</button><button data-lens="data" aria-pressed="false">Securing data</button><button data-lens="ai" aria-pressed="false">AI readiness</button></div>
<div class="grid" id="areas">${AREAS.map((a) => `<div class="card area" data-theme="${a[4]}"><h3>${a[0]}</h3><span class="pill">${a[4]}</span><p><b>Contains:</b> ${a[1]}</p><p class="d"><b>Securing data:</b> ${a[2]}</p><p class="a"><b>AI readiness:</b> ${a[3]}</p></div>`).join('')}</div></section>`;

  const t3 = `<section><h2>By audience</h2><p class="lead">Pick the path that fits the room.</p>
<div class="grid">${Object.entries(PATHS).map(([k, v]) => `<div class="card rule"><h3>${k}</h3><ol>${v.map((x) => `<li>${x}</li>`).join('')}</ol></div>`).join('')}</div></section>`;

  const t4 = `<section><h2>Key messages to close</h2><div class="card rule lime"><ul>${CLOSE.map((x) => `<li>${x}</li>`).join('')}</ul></div>
<h3>Pre-demo checklist</h3><div class="card" id="check">${CHECK.map((x, i) => `<label style="display:block;margin:6px 0"><input type="checkbox" data-c="${i}"> ${x}</label>`).join('')}</div></section>`;

  const body = [t0, t1, t2, t3, t4].map((t, i) => `<div class="panel" id="t${i}"${i ? ' hidden' : ''}>${t}</div>`).join('');

  const script = `
var STEPS=${JSON.stringify(STEPS)},cur=0,seen={};
function show(id){document.querySelectorAll('.panel').forEach(function(p){p.hidden=p.id!==id});document.querySelectorAll('[data-tab]').forEach(function(b){b.setAttribute('aria-selected',b.dataset.tab===id)});window.scrollTo(0,0);history.replaceState(null,'','#'+id)}
document.querySelectorAll('[data-tab]').forEach(function(b){b.onclick=function(){show(b.dataset.tab)}});
function e(s){return s.replace(/&/g,'&amp;').replace(/</g,'&lt;')}
function step(i){cur=Math.max(0,Math.min(STEPS.length-1,i));var s=STEPS[cur];
document.querySelectorAll('[data-step]').forEach(function(b){var n=+b.dataset.step;b.setAttribute('aria-pressed',n===cur);b.style.opacity=seen[n]&&n!==cur?.6:1});
document.getElementById('stepdetail').innerHTML='<h3>'+(cur+1)+'. '+e(s[0])+'</h3><p><b>Shows:</b> '+e(s[1])+'</p><p><b>Say:</b> '+e(s[2])+'</p><p><b>Demo:</b> '+e(s[3])+'</p><p><b>Value:</b> '+e(s[4])+'</p>'}
document.querySelectorAll('[data-step]').forEach(function(b){b.onclick=function(){step(+b.dataset.step)}});
document.getElementById('prev').onclick=function(){step(cur-1)};document.getElementById('next').onclick=function(){step(cur+1)};
document.getElementById('done').onclick=function(){seen[cur]=1;step(cur+1)};
document.addEventListener('keydown',function(ev){if(ev.target.tagName==='INPUT')return;if(ev.key==='ArrowRight')step(cur+1);if(ev.key==='ArrowLeft')step(cur-1)});
step(0);
var theme='All';
function areas(){document.querySelectorAll('.area').forEach(function(c){c.hidden=theme!=='All'&&c.dataset.theme!==theme})}
document.querySelectorAll('[data-theme]').forEach(function(b){if(b.classList.contains('area'))return;b.onclick=function(){theme=b.dataset.theme;document.querySelectorAll('#themes [data-theme]').forEach(function(x){x.setAttribute('aria-pressed',x===b)});areas()}});
document.querySelectorAll('[data-lens]').forEach(function(b){b.onclick=function(){document.querySelectorAll('[data-lens]').forEach(function(x){x.setAttribute('aria-pressed',x===b)});document.querySelectorAll('.area .d').forEach(function(p){p.hidden=b.dataset.lens==='ai'});document.querySelectorAll('.area .a').forEach(function(p){p.hidden=b.dataset.lens==='data'})}});
document.querySelectorAll('[data-c]').forEach(function(c){var k='demoguide-c'+c.dataset.c;c.checked=localStorage.getItem(k)==='1';c.onchange=function(){localStorage.setItem(k,c.checked?'1':'0')}});
if(/^#t[0-4]$/.test(location.hash))show(location.hash.slice(1));`;

  return page({
    title: 'ECI Purview Review: demo guide',
    subtitle: 'A presenter walkthrough of each area, and how it helps with AI readiness and securing data.',
    meta: 'ECI Confidential. Kevin McKinnerney, Microsoft Purview Principal Consultant.',
    bar, body, script,
  });
}

module.exports = { build, esc };
