const fs = require('fs'), path = require('path');
const { refs, meta, findings, strengths, domains } = require(path.resolve(process.argv[4] || path.join(__dirname, 'data', 'review.js')));
const SRC = process.argv[2], OUT = process.argv[3];
const slug = String(meta.customer).replace(/[^A-Za-z0-9-]+/g, '-');
fs.mkdirSync(OUT, { recursive: true });

const rd = f => { try { return JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8').replace(/^\uFEFF/, '')); } catch { return []; } };
const arr = x => x == null ? [] : Array.isArray(x) ? x : [x];
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const day = s => s ? String(s).slice(0, 10) : '';

// ---------- inventories ----------
const labels = arr(rd('json/InfoProtection-SensitivityLabels.json'));
const labelName = {}; labels.forEach(l => labelName[l.Guid] = l.DisplayName);
const inv = {};
inv.labels = { head: ['Priority', 'Label', 'Parent', 'Encryption', 'Scope'], rows: labels.map(l => [l.Priority, l.DisplayName, l.ParentLabelDisplayName || '', l.EncryptionEnabled ? 'Yes' : 'No', l.ContentType]) };
inv.labelPolicies = { head: ['Policy', 'Mode', 'Distribution', 'Scope', 'Last changed'], rows: arr(rd('json/InfoProtection-LabelPolicies.json')).map(p => [p.Name, p.Mode, p.DistributionStatus, arr(p.ExchangeLocation).map(x => x.DisplayName).join(', '), day(p.WhenChangedUTC)]) };
inv.autolabel = { head: ['Policy', 'Mode', 'Label applied', 'Workloads', 'Last changed'], rows: arr(rd('json/InfoProtection-AutoLabelPolicies.json')).map(p => [p.Name, p.Mode, labelName[p.ApplySensitivityLabel] || p.ApplySensitivityLabel, p.Workload, day(p.WhenChangedUTC)]) };
inv.dlp = { head: ['Policy', 'Mode', 'Workloads', 'Last changed'], rows: arr(rd('json/DLP-Policies.json')).map(p => [p.Name, p.Mode, p.Workload, day(p.WhenChangedUTC)]) };
inv.dlpRules = { head: ['Rule', 'Policy', 'Blocks (mail/files)', 'Alert', 'Notify user'], rows: arr(rd('json/DLP-Rules.json')).map(r => [r.Name, r.ParentPolicyName, r.BlockAccess ? 'Yes' : 'No', arr(r.GenerateAlert).length ? 'Yes' : 'No', arr(r.NotifyUser).join(', ')]) };
inv.retention = { head: ['Policy', 'Type', 'Mode', 'Workloads'], rows: arr(rd('json/Lifecycle-RetentionPolicies.json')).map(p => [p.Name, arr(p.RetentionRuleTypes).join(', '), p.Mode, p.Workload]) };
inv.retLabels = { head: ['Retention label', 'Action', 'Duration (days)', 'Record'], rows: arr(rd('json/Lifecycle-RetentionLabels.json')).map(p => [p.Name, p.RetentionAction, p.RetentionDuration, p.IsRecordLabel ? 'Yes' : 'No']) };
const mem = arr(rd('json/RBAC-PurviewRoleGroupMembers.json')); const byRG = {};
mem.forEach(m => byRG[m.RoleGroup] = (byRG[m.RoleGroup] || 0) + 1);
inv.roles = { head: ['Role group', 'Members'], rows: Object.entries(byRG).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v]) };
const man = fs.readFileSync(path.join(SRC, 'manifest.csv'), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map(l => { const m = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(x => x.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')); return m; });
inv.manifest = { head: ['Area', 'Data set', 'Status', 'Items', 'Source cmdlet'], rows: man.map(m => [m[0], m[1], m[2], m[3], m[4]]) };
const ae = arr(rd('json/Audit-ActivityExplorerSummary.json'));
inv.activity = { head: ['Activity', 'Workload', 'Events (7 days)'], rows: ae.map(a => [a.Activity, a.Workload, a.Events]) };
const runInfo = JSON.parse(fs.readFileSync(path.join(SRC, 'run-info.json'), 'utf8').replace(/^\uFEFF/, ''));
const mCount = { total: man.length, ok: man.filter(m => m[2] === 'Success').length, failed: man.filter(m => m[2] === 'Failed').length };

const count = s => findings.filter(f => f.sev === s).length;
const summaryFacts = [
  ['Sensitivity labels', `${labels.length} (7 top-level)`], ['DLP policies', `${inv.dlp.rows.length} (5 enforced, 4 test, 3 off)`],
  ['Auto-labeling policies', '5 (all simulation)'], ['Retention policies', '3'], ['Insider Risk policies', '6'],
  ['Alert policies', '65 (all enabled)'], ['Data sets collected', `${mCount.ok} of ${mCount.total}`], ['Copilot interactions (7 days)', '704'],
];
fs.writeFileSync(path.join(OUT, '_model.json'), JSON.stringify({ inv, summaryFacts, mCount, runInfo }, null, 1));

// ---------- HTML ----------
const sevCls = s => s.toLowerCase();
const table = t => `<div class="tblwrap"><table><thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const refLinks = f => f.refs.length ? `<ul>${f.refs.map(k => `<li><a href="${refs[k][1]}" target="_blank" rel="noopener">${esc(refs[k][0])}</a></li>`).join('')}</ul>` : '<p class="muted">Internal configuration review; no external reference required.</p>';
const card = f => `
<article class="finding" id="${f.id}" data-sev="${f.sev}" data-area="${esc(f.area)}" data-prio="${f.priority}" data-text="${esc((f.id + ' ' + f.title + ' ' + f.summary + ' ' + f.observation + ' ' + f.recommendation).toLowerCase())}">
  <header>
    <span class="pill ${sevCls(f.sev)}">${f.sev}</span>
    <span class="fid">${f.id}</span>
    <h3>${esc(f.title)}</h3>
    <div class="meta"><span>${esc(f.area)}</span><span>Priority: <b>${f.priority}</b></span><span>Effort: ${f.effort}</span>
      <label class="rev"><input type="checkbox" data-rev="${f.id}"> Reviewed</label></div>
    <p class="sum">${esc(f.summary)}</p>
  </header>
  <details>
    <summary>Details, reasoning and evidence</summary>
    <div class="cols">
      <section><h4>What we found</h4><p>${esc(f.observation)}</p><h4>Why it matters</h4><p>${esc(f.why)}</p></section>
      <section><h4>Recommendation</h4><p>${esc(f.recommendation)}</p><h4>Suggested steps</h4><ol>${f.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol></section>
    </div>
    <h4>Supporting evidence (from the export)</h4><ul class="ev">${f.evidence.map(e => `<li>${esc(e)}</li>`).join('')}</ul>
    <h4>Microsoft documentation</h4>${refLinks(f)}
  </details>
</article>`;

const rank = { Now: 0, Next: 1, Later: 2 };
const roadmap = ['Now', 'Next', 'Later'].map(p => {
  const lbl = { Now: 'Now (0-30 days)', Next: 'Next (30-90 days)', Later: 'Later (90+ days)' }[p];
  return `<div class="rm"><h4>${lbl}</h4><ul>${findings.filter(f => f.priority === p).map(f => `<li><a href="#${f.id}">${f.id}</a> ${esc(f.title)}</li>`).join('')}</ul></div>`;
}).join('');

const domClass = s => ({ 'Needs attention': 'high', 'Partial': 'medium', 'Good with gaps': 'low', 'Foundation in place': 'low', 'Limited visibility': 'medium', 'Not assessed': 'info' }[s] || 'info');
const areas = [...new Set(findings.map(f => f.area))];
const appendix = [['A', 'Information protection', [['Sensitivity labels', inv.labels], ['Label policies', inv.labelPolicies], ['Auto-labeling policies', inv.autolabel]]],
['B', 'Data loss prevention', [['DLP policies', inv.dlp], ['DLP rules', inv.dlpRules], ['Endpoint and Copilot activity (Activity Explorer, 7 days)', inv.activity]]],
['C', 'Lifecycle and access', [['Retention policies', inv.retention], ['Retention labels', inv.retLabels], ['Role group membership counts', inv.roles]]],
['D', 'Data collection record', [['Data sets collected (manifest)', inv.manifest]]]]
  .map(([k, t, tabs]) => `<section class="app" id="app-${k}"><h3>Appendix ${k}: ${t}</h3>${tabs.map(([n, tb]) => `<details><summary>${esc(n)} <span class="muted">(${tb.rows.length})</span></summary>${table(tb)}</details>`).join('')}</section>`).join('');

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.customer)} - ${esc(meta.title)}</title>
<style>
:root{--side:#0f3d6b;--ink:#1b1f24;--muted:#5b6470;--line:#e2e6eb;--bg:#f6f7f9;--card:#fff;--brand:#0f5ea8;--soft:#e7f0fa;--th:#eef2f7;--code:#344054;--note-bg:#fff8e6;--note-bd:#f5d98b;--high:#b42318;--med:#b54708;--low:#175cd3;--ok:#067647;--info:#475467;--radius:10px}
@media screen and (prefers-color-scheme:dark){.pill{color:#0f141a}.bar button{background:var(--brand);border-color:var(--brand);color:#0f141a}}
@media screen and (prefers-color-scheme:dark){:root{--side:#0b2a4a;--ink:#e8ecf1;--muted:#9aa5b1;--line:#2a3440;--bg:#0f141a;--card:#171e26;--brand:#6aa9e9;--soft:#1b2a3a;--th:#222b35;--code:#c3ccd6;--note-bg:#3a2a10;--note-bd:#6b4e16;--high:#f97066;--med:#fdb022;--low:#7cb4f5;--ok:#47cd89;--info:#b0bac5}}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 "Segoe UI",system-ui,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--brand)}
.top{background:var(--side);color:#fff;padding:22px 16px;position:sticky;top:0;height:100vh;overflow-y:auto;display:flex;flex-direction:column;gap:12px}
.top h1{margin:0;font-size:19px;line-height:1.3}.top p{margin:0;font-size:12.5px;opacity:.85}
.shell{display:grid;grid-template-columns:272px minmax(0,1fr);min-height:100vh}
nav{display:flex;flex-direction:column;gap:2px;margin:6px 0;font-size:14px}
nav a{color:rgba(255,255,255,.8);text-decoration:none;font-weight:600;padding:9px 14px;border-left:4px solid transparent;border-radius:0 8px 8px 0}
nav a:hover{background:rgba(255,255,255,.1);color:#fff}nav a.active{background:rgba(255,255,255,.18);color:#fff;border-left-color:#fff}
main{padding:24px 32px 60px;max-width:1300px;width:100%}
html{scroll-behavior:smooth}h2{scroll-margin-top:16px}
@media(max-width:900px){.shell{display:block}.top{position:static;height:auto}nav{flex-direction:row;flex-wrap:wrap}nav a{border-left:0;border-radius:6px}}
h2{margin:36px 0 12px;font-size:22px;border-bottom:2px solid var(--brand);padding-bottom:4px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:12px 14px;font-weight:600}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px;margin-bottom:14px}.card p:first-child{margin-top:0}.card p:last-child{margin-bottom:0}
.tile b{font-size:26px;display:block;color:var(--brand)}.tile.high b{color:var(--high)}.tile.medium b{color:var(--med)}.tile.low b{color:var(--low)}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:12px}.facts div{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:10px 14px}.facts span{display:block;color:var(--muted);font-size:12px}
.pill{display:inline-block;padding:2px 10px;border-radius:99px;color:#fff;font-size:12px;font-weight:600}
.pill.high{background:var(--high)}.pill.medium{background:var(--med)}.pill.low{background:var(--low)}.pill.info{background:var(--info)}
table{border-collapse:collapse;width:100%;font-size:13px;background:var(--card)}th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{background:var(--th);position:sticky;top:0}
.tblwrap{overflow:auto;max-height:520px;margin:8px 0;border:1px solid var(--line);border-radius:var(--radius)}
.bar{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0;align-items:center}
.bar input,.bar select,.bar button{padding:8px 10px;border:1px solid var(--line);border-radius:6px;font:inherit;background:var(--card);color:var(--ink)}.bar input{min-width:260px}.bar button{cursor:pointer;background:var(--side);color:#fff;border-color:var(--side)}
.finding{background:var(--card);border:1px solid var(--line);border-left:6px solid var(--info);border-radius:var(--radius);padding:16px 18px;margin:12px 0}.finding:hover{box-shadow:0 2px 8px rgba(0,0,0,.12)}
.finding[data-sev=High]{border-left-color:var(--high)}.finding[data-sev=Medium]{border-left-color:var(--med)}.finding[data-sev=Low]{border-left-color:var(--low)}
.finding header h3{display:inline;font-size:17px;margin:0 0 0 6px}.fid{color:var(--muted);font-weight:600;margin-left:6px}
.meta{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:13px;margin:6px 0}.rev{margin-left:auto}
.sum{margin:4px 0 8px}
details>summary{cursor:pointer;font-weight:600;color:var(--brand);padding:4px 0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}@media(max-width:900px){.cols{grid-template-columns:1fr}}
h4{margin:12px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:.03em;color:var(--muted)}
.ev li{font-family:Consolas,monospace;font-size:12.5px;color:var(--code)}
.muted{color:var(--muted);font-weight:400}.hidden{display:none}
.rms{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}.rm{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:6px 16px}
.str li{margin:4px 0}.note{background:var(--note-bg);border:1px solid var(--note-bd);border-radius:var(--radius);padding:10px 14px}
.app{margin-top:14px}.app details{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:6px 14px;margin:8px 0}
footer{color:var(--muted);font-size:12px;margin-top:40px}
.panel[hidden]{display:none}
@media print{.panel[hidden]{display:block}.shell{display:block}.top{position:static;height:auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}nav,.bar,.rev{display:none}details>*{display:block!important}body{background:#fff}.finding{break-inside:avoid}}
</style></head><body>
<div class="shell">
<aside class="top"><h1>${esc(meta.customer)}: ${esc(meta.title)}</h1><p>${esc(meta.subtitle)}</p>
<nav><a href="#summary" data-tab="summary">Executive summary</a><a href="#current" data-tab="current">Current state</a><a href="#recs" data-tab="recs">Recommendations</a><a href="#roadmap" data-tab="roadmap">Roadmap</a><a href="#method" data-tab="method">Scope &amp; method</a></nav>
<p>Prepared by ${esc(meta.author)}, ${esc(meta.role)}, ${esc(meta.org)}</p><p>${esc(meta.date)} &middot; Version ${meta.version}</p></aside>
<div>
<main>
<section class="panel" id="summary">
<h2>Executive summary</h2>
<div class="card"><p>${esc(meta.overview)}</p>
<p>This review identified <b>${findings.length} findings</b>: ${count('High')} high, ${count('Medium')} medium and ${count('Low')} low priority. We recommend addressing the high-priority items first: finish moving DLP policies out of test mode, rebuild the Copilot protection policy against a documented standard, and confirm that sensitivity labels are reaching users.</p></div>
<div class="grid"><div class="tile high"><b>${count('High')}</b>High</div><div class="tile medium"><b>${count('Medium')}</b>Medium</div><div class="tile low"><b>${count('Low')}</b>Low</div><div class="tile"><b>${mCount.ok}/${mCount.total}</b>Data sets collected</div></div>
<div class="facts">${summaryFacts.map(([k, v]) => `<div><span>${esc(k)}</span>${esc(v)}</div>`).join('')}</div>

<h2>Top priorities</h2>
${findings.filter(f => f.sev === 'High').map(f => `<div class="card"><span class="pill high">High</span> <a href="#${f.id}"><b>${f.id}: ${esc(f.title)}</b></a><p class="sum">${esc(f.summary)}</p></div>`).join('')}

<h2>What is working well</h2>
<div class="card"><ul class="str">${strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
</section>

<section class="panel" id="current" hidden>
<h2>Current state by area</h2>
<div class="tblwrap"><table><thead><tr><th>Area</th><th>Assessment</th><th>Summary</th></tr></thead><tbody>${domains.map(d => `<tr><td>${esc(d[0])}</td><td><span class="pill ${domClass(d[1])}">${esc(d[1])}</span></td><td>${esc(d[2])}</td></tr>`).join('')}</tbody></table></div>
<h2>Configuration detail</h2>
<p class="muted">Exported settings that support the assessment above, for the engineers validating and remediating.</p>
${appendix}
</section>

<section class="panel" id="recs" hidden>
<h2>Recommendations</h2>
<div class="bar"><input id="q" type="search" placeholder="Search findings...">
<select id="fs"><option value="">All severities</option><option>High</option><option>Medium</option><option>Low</option></select>
<select id="fa"><option value="">All areas</option>${areas.map(a => `<option>${esc(a)}</option>`).join('')}</select>
<select id="fp"><option value="">All priorities</option><option>Now</option><option>Next</option><option>Later</option></select>
<button id="expand">Expand all</button><button id="csv">Download CSV</button><span id="count" class="muted"></span></div>
<div id="list">${findings.map(card).join('')}</div>
</section>

<section class="panel" id="roadmap" hidden>
<h2>Roadmap</h2>
<div class="rms">${roadmap}</div>
<p class="muted">Microsoft charges may apply to some capabilities. Purview licensing is per user, and some capabilities are billed through Azure pay-as-you-go. Confirm entitlement with Microsoft before enabling new features.</p>
</section>

<section class="panel" id="method" hidden>
<h2>Scope &amp; method</h2>
<p>The review used a read-only export of the tenant configuration collected on ${esc(meta.collected)} (phases: ${runInfo.Phases.join(', ')}; Activity Explorer for the last ${runInfo.Options.ActivityExplorerDays} days). No changes were made to the tenant. An automated first pass produced candidate findings, which were then checked against the underlying exported settings and, where the export showed a different picture from the summary (for example endpoint blocking that the first pass does not count), the finding was corrected.</p>
<div class="note"><b>Limitations.</b> ${mCount.failed} of ${mCount.total} data sets could not be collected (Graph connection, Exchange organisation configuration, OME configuration and compliance security filters), so per-user licensing, message encryption and compliance security filters are not assessed. Policy and object names are shown as they appear in the tenant. Some areas depend on the permissions of the collecting account; empty results for role-gated areas (eDiscovery cases, Insider Risk, Communication Compliance) may reflect those permissions. Recommendations are based on Microsoft documentation and should be validated against your business and regulatory requirements before implementation.</div>
</section>
<footer>Prepared by ${esc(meta.author)}, ${esc(meta.role)}. Confidential: contains information about the customer's tenant configuration.</footer>
</main>
</div></div>
<script>
const FINDINGS=${JSON.stringify(findings.map(f => ({ id: f.id, severity: f.sev, area: f.area, priority: f.priority, effort: f.effort, title: f.title, observation: f.observation, recommendation: f.recommendation })))};
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
function apply(){const q=$('#q').value.toLowerCase(),s=$('#fs').value,a=$('#fa').value,p=$('#fp').value;let n=0;
all('.finding').forEach(e=>{const ok=(!q||e.dataset.text.includes(q))&&(!s||e.dataset.sev===s)&&(!a||e.dataset.area===a)&&(!p||e.dataset.prio===p);e.classList.toggle('hidden',!ok);if(ok)n++});
$('#count').textContent=n+' of '+FINDINGS.length+' shown'}
['#q','#fs','#fa','#fp'].forEach(i=>$(i).addEventListener('input',apply));apply();
let open=false;$('#expand').onclick=()=>{open=!open;all('.finding details').forEach(d=>d.open=open);$('#expand').textContent=open?'Collapse all':'Expand all'};
$('#csv').onclick=()=>{const q=v=>'"'+String(v).replace(/"/g,'""')+'"';const h=Object.keys(FINDINGS[0]);
const rows=[h.map(q).join(',')].concat(FINDINGS.map(f=>h.map(k=>q(f[k])).join(',')));
const b=new Blob(['\\ufeff'+rows.join('\\r\\n')],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='${slug}-Purview-Findings.csv';a.click()};
const K='purview-review-${slug}';let st={};try{st=JSON.parse(localStorage.getItem(K)||'{}')}catch(e){}
all('[data-rev]').forEach(c=>{c.checked=!!st[c.dataset.rev];c.onchange=()=>{st[c.dataset.rev]=c.checked;try{localStorage.setItem(K,JSON.stringify(st))}catch(e){}}});
const links=all('nav a');
function route(){const h=decodeURIComponent(location.hash.slice(1))||'summary';let e=document.getElementById(h);if(!e){e=$('#summary')}
const p=e.closest('.panel');all('.panel').forEach(x=>x.hidden=x!==p);links.forEach(a=>a.classList.toggle('active',a.dataset.tab===p.id));
const d=e.querySelector&&e.querySelector('details');if(d&&e!==p)d.open=true;
if(e===p)scrollTo(0,0);else e.scrollIntoView()}
addEventListener('hashchange',route);route();
</script></body></html>`;
fs.writeFileSync(path.join(OUT, `${slug}-Purview-Review.html`), html);
console.log('html', html.length);
