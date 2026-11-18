"""Build an executive-ready Microsoft Purview report from a PurviewReview export.

Usage:
    python tools/build_exec_report.py <export folder or zip> [--out DIR] [--customer NAME]
                                       [--format both|html|docx] [--json]

Writes ExecutiveReport.html (interactive, prints cleanly to PDF) and ExecutiveReport.docx
(editable Word document) into the export folder unless --out is given. Read-only and offline;
stdlib only. The output contains customer configuration names, so treat it like the export.
"""
import sys, os, json, html, argparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _export import open_export
from _exec_model import assess, align, AREA_NAME
from _docx import Docx
from _brand import BRAND, hexc, logo_data_uri, font_face_css

PRI_COLOR = {'High': ('B42318', 'FDECEA'), 'Medium': ('B54708', 'FEF4E6'), 'Low': ('1D6B48', 'E8F5EE')}
STATUS_COLOR = {'At risk': ('B42318', 'FDECEA'), 'Partially in place': ('B54708', 'FEF4E6'), 'In place': ('1D6B48', 'E8F5EE'), 'Not assessed': ('475467', 'EEF1F5')}


# ====================================================================== HTML
HTML = r"""<!DOCTYPE html>
<html lang="en-US" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__</title>
<meta name="color-scheme" content="light dark">
<style>
__FONTS__
/* ECI brand (branding/BRAND.md): ECI Blue for chrome, headings and emphasis; Lime only as a small active marker on
   ECI Blue; Teal for rules and markers, never small text. Priority and status colours are functional, not brand. */
:root{--display:"Darker Grotesque",Arial,sans-serif;--body:"Poppins",Arial,sans-serif;--bg:#f9f9fb;--card:#fff;--fg:#1d1d28;--muted:#55556a;--border:#e0e2ec;--accent:#2b2867;--accent-soft:#f4f4f7;--brand:#2b2867;--brand2:#00929e;--lime:#96c038;
--High:#b42318;--High-bg:#fdecea;--Medium:#b54708;--Medium-bg:#fef4e6;--Low:#1d6b48;--Low-bg:#e8f5ee;--na:#475467;--na-bg:#eef1f5;--radius:10px}
@media (prefers-color-scheme: dark){:root{--bg:#14141c;--card:#1e1e2a;--fg:#ececf3;--muted:#b3b3c6;--border:#34344a;--accent:#858cb4;--accent-soft:#25244a;--brand:#2b2867;--brand2:#00929e;
--High:#f97066;--High-bg:#3a1714;--Medium:#fdb022;--Medium-bg:#3a2a10;--Low:#47cd89;--Low-bg:#123222;--na:#b0bac5;--na-bg:#222b35}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--body);line-height:1.55}
h1,h2,h3,.rating .rv,.kv{font-family:var(--display);font-weight:500;line-height:1.1}
a{color:var(--accent)}
.shell{display:grid;grid-template-columns:272px minmax(0,1fr);min-height:100vh}
aside.side{background:var(--brand);color:#fff;padding:22px 16px;position:sticky;top:0;height:100vh;overflow-y:auto;display:flex;flex-direction:column;gap:14px}
.brandmark{padding:6px 0 10px;line-height:0}.brandmark img{height:34px;width:auto}aside.side h1{margin:0;font-size:1.7rem}
aside.side .cust{font-size:1rem;font-weight:600;opacity:.95}
.meta{display:flex;flex-direction:column;gap:2px;font-size:.78rem;opacity:.85}
nav.tabs{display:flex;flex-direction:column;gap:2px;margin:6px 0}
nav.tabs button{background:none;border:0;border-left:4px solid transparent;border-radius:0 8px 8px 0;padding:10px 14px;font:inherit;font-weight:600;color:rgba(255,255,255,.8);cursor:pointer;text-align:left;width:100%}
nav.tabs button:hover{background:rgba(255,255,255,.1);color:#fff}
nav.tabs button[aria-selected="true"]{background:rgba(255,255,255,.18);color:#fff;border-left-color:var(--lime)}
.tools{display:flex;flex-direction:column;gap:8px;margin-top:auto}
.tools button,.tools a{background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.4);border-radius:6px;padding:7px 12px;font:inherit;font-size:.85rem;cursor:pointer;text-decoration:none;text-align:center}
.tools button:hover,.tools a:hover{background:rgba(255,255,255,.25)}
main{padding:24px 32px 60px;max-width:none;width:100%}
@media (max-width:900px){.shell{grid-template-columns:1fr}aside.side{position:static;height:auto}nav.tabs{flex-direction:row;flex-wrap:wrap}nav.tabs button{width:auto;border-left:0;border-bottom:3px solid transparent;border-radius:6px}nav.tabs button[aria-selected="true"]{border-bottom-color:#fff}.tools{flex-direction:row;margin-top:0}}
button:focus-visible,a:focus-visible,summary:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--brand2);outline-offset:2px}
section.panel[hidden]{display:none}
h2{font-size:2rem;margin:4px 0 12px;color:var(--accent)}
h3{font-size:1.45rem;margin:0 0 6px}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:16px 18px;margin-bottom:14px}
.hero{display:grid;grid-template-columns:auto 1fr;gap:18px;align-items:center}
.rating{border-radius:12px;padding:14px 18px;text-align:center;background:var(--accent-soft);min-width:170px}
.rating .rv{font-size:2.2rem;color:var(--accent)}.rating .rl{font-size:.8rem;color:var(--muted)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px}
.kpi{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:12px 14px}
.kv{font-size:2rem;color:var(--accent)}.kl{font-weight:600;font-size:.86rem}.ks{color:var(--muted);font-size:.78rem}
.areas{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}
.area{border:1px solid var(--border);border-left:6px solid var(--na);border-radius:var(--radius);padding:12px 14px;background:var(--card);cursor:pointer;text-align:left;font:inherit;color:inherit;width:100%}
.area:hover{box-shadow:0 2px 8px rgba(0,0,0,.08)}
.area .an{font-weight:600}.area .ad{font-size:.82rem;color:var(--muted)}
.st{display:inline-block;font-size:.75rem;font-weight:600;border-radius:999px;padding:2px 9px;margin:4px 0}
.s-risk{color:var(--High);background:var(--High-bg)}.s-part{color:var(--Medium);background:var(--Medium-bg)}.s-ok{color:var(--Low);background:var(--Low-bg)}.s-na{color:var(--na);background:var(--na-bg)}
.b-risk{border-left-color:var(--High)}.b-part{border-left-color:var(--Medium)}.b-ok{border-left-color:var(--Low)}
.pri{display:inline-block;font-size:.75rem;font-weight:600;border-radius:4px;padding:1px 7px}
.p-High{color:var(--High);background:var(--High-bg)}.p-Medium{color:var(--Medium);background:var(--Medium-bg)}.p-Low{color:var(--Low);background:var(--Low-bg)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media (max-width:800px){.two,.hero{grid-template-columns:1fr}}
ul.clean{margin:6px 0 0;padding-left:20px}ul.clean li{margin:3px 0}
.toplist li{margin:6px 0}.toplist a{font-weight:600;text-decoration:none}
.filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.filters select,.filters input{font:inherit;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg)}
.filters input{flex:1;min-width:180px}
.chip{border:1px solid var(--border);background:var(--card);color:var(--fg);border-radius:999px;padding:4px 12px;font:inherit;font-size:.85rem;cursor:pointer}
.chip[aria-pressed="true"]{background:var(--accent);color:#fff;border-color:var(--accent)}
details.rec,.card{scroll-margin-top:56px}
details.rec{background:var(--card);border:1px solid var(--border);border-left:5px solid var(--border);border-radius:var(--radius);margin-bottom:10px}
details.rec.High{border-left-color:var(--High)}details.rec.Medium{border-left-color:var(--Medium)}details.rec.Low{border-left-color:var(--Low)}
details.rec>summary{list-style:none;cursor:pointer;padding:12px 16px;display:grid;grid-template-columns:52px 1fr auto;gap:10px;align-items:center}
details.rec>summary::-webkit-details-marker{display:none}
.rid{font-weight:600;color:var(--muted)}.rt{font-weight:600}.rm{font-size:.8rem;color:var(--muted)}
.rbody{padding:0 16px 14px 78px;display:grid;gap:10px}
@media (max-width:700px){.rbody{padding-left:16px}}
.lbl{font-size:.8rem;font-weight:600;color:var(--muted);margin-bottom:2px}
.why{background:var(--accent-soft);border-radius:8px;padding:10px 12px}
.facts{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:.85rem}
.evidence{font-size:.85rem;color:var(--muted)}
.road{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
@media (max-width:900px){.road{grid-template-columns:1fr}}
.col h3{border-bottom:3px solid var(--brand2);padding-bottom:6px}
.ritem{display:block;background:var(--card);border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:8px;text-decoration:none;color:inherit}
.ritem:hover{border-color:var(--accent)}
table.t{width:100%;border-collapse:collapse;font-size:.88rem}table.t th,table.t td{border-bottom:1px solid var(--border);padding:7px 8px;text-align:left;vertical-align:top}
table.t th{color:var(--muted);font-weight:600}
.muted{color:var(--muted)}.small{font-size:.85rem}
.recchips a{display:inline-block;margin:2px 4px 2px 0;font-size:.8rem;font-weight:600;text-decoration:none;border:1px solid var(--border);border-radius:999px;padding:1px 8px}
footer{margin-top:30px;color:var(--muted);font-size:.8rem}
.printonly{display:none}
@media print{
 body{background:#fff;color:#000;font-size:10.5pt}
 .shell{display:block}
 aside.side{position:static;height:auto;background:#2b2867 !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
 nav.tabs,.tools,.filters,.noprint{display:none !important}
 section.panel,section.panel[hidden]{display:block !important;break-before:page}
 section.panel:first-of-type{break-before:auto}
 .printonly{display:block}
 .card,details.rec,.area,.kpi,.ritem{break-inside:avoid;box-shadow:none}
 details.rec>summary{grid-template-columns:44px 1fr auto}
 a{color:#2b2867;text-decoration:none}
 *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
</style>
</head>
<body>
<div class="shell">
<aside class="side">
 <div class="brandmark"><img src="__LOGO__" alt="__COMPANY__"></div>
 <h1>Microsoft Purview Executive Review</h1>
 <div class="cust" id="cust"></div>
 <nav class="tabs" role="tablist" aria-label="Report sections" aria-orientation="vertical">
  <button role="tab" data-tab="summary">Executive summary</button>
  <button role="tab" data-tab="state">Current state</button>
  <button role="tab" data-tab="recs">Recommendations</button>
  <button role="tab" data-tab="roadmap">Roadmap</button>
  <button role="tab" data-tab="scope">Scope &amp; method</button>
 </nav>
 <div class="meta" id="meta"></div>
 <div class="tools"><button type="button" id="print">Print / Save as PDF</button><a id="docx" href="ExecutiveReport.docx" download>Download Word version</a></div>
</aside>
<main>
 <section class="panel" id="summary" role="tabpanel"></section>
 <section class="panel" id="state" role="tabpanel"></section>
 <section class="panel" id="recs" role="tabpanel"></section>
 <section class="panel" id="roadmap" role="tabpanel"></section>
 <section class="panel" id="scope" role="tabpanel"></section>
 <footer id="foot"></footer>
</main>
</div>
<script type="application/json" id="data">__DATA__</script>
<script>
(function(){
const M = JSON.parse(document.getElementById('data').textContent);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const areaName = Object.fromEntries(M.areas.map(a => [a.id, a.name]));
const stCls = s => ({'At risk':'risk','Partially in place':'part','In place':'ok'}[s] || 'na');
const fmt = d => { if (!d) return ''; const x = new Date(d.length === 10 ? d + 'T12:00:00' : d); return isNaN(x) ? d : x.toLocaleDateString('en-US', {year:'numeric', month:'long', day:'numeric'}); };
const recById = Object.fromEntries(M.recs.map(r => [r.id, r]));
const recLink = id => `<a href="#${esc(id)}" data-rec="${esc(id)}" title="${esc(recById[id] ? recById[id].title : '')}">${esc(id)}</a>`;

$('#cust').textContent = M.customer;
$('#meta').innerHTML = `<span>Prepared by ${esc(M.author)}, ${esc(M.authorTitle)}</span><span>Configuration collected ${esc(fmt(M.collected))}</span><span>Report generated ${esc(fmt(M.generated))}</span>`;
if (location.search) $('#docx').href = 'ExecutiveReport.docx' + location.search;
$('#print').onclick = () => window.print();

// ---------------------------------------------------------------- summary
const top = M.recs.filter(r => r.priority !== 'Low').slice(0, 6);
$('#summary').innerHTML = `
 <div class="card hero"><div class="rating"><div class="rl">Overall posture</div><div class="rv">${esc(M.rating)}</div><div class="rl">${M.baseline ? `against the ${esc(M.baseline.tier)} baseline` : `based on ${M.areas.filter(a => a.status !== 'Not assessed').length} areas`}</div></div>
  <div><h2 style="margin-top:0">Summary</h2><p style="margin:0">${esc(M.summary)}</p></div></div>
 <div class="kpis">${M.kpis.map(k => `<div class="kpi"><div class="kv">${esc(k.value)}</div><div class="kl">${esc(k.label)}</div><div class="ks">${esc(k.sub)}</div></div>`).join('')}</div>
 <div class="two">
  <div class="card"><h2>Top priorities</h2>${top.length ? `<ol class="toplist">${top.map(r => `<li><span class="pri p-${r.priority}">${r.priority}</span> <a href="#${r.id}" data-rec="${r.id}">${esc(r.title)}</a><div class="small muted">${esc(r.why.split('. ')[0].replace(/\.$/, ''))}.</div></li>`).join('')}</ol>` : '<p>No high or medium priority actions were identified.</p>'}</div>
  <div class="card"><h2>What is working well</h2>${M.strengths.length ? `<ul class="clean">${M.strengths.slice(0, 10).map(s => `<li>${esc(s.text)}</li>`).join('')}</ul>` : '<p class="muted">No strengths were identified from the collected data.</p>'}</div>
   </div>
   <div class="card"><h2>Posture by area</h2><p class="muted small noprint">Select an area to see its recommendations.</p>
    <div class="areas">${M.areas.map(a => `<button type="button" class="area b-${stCls(a.status)}" data-area="${esc(a.id)}">
     <div class="an">${esc(a.name)}</div><span class="st s-${stCls(a.status)}">${esc(a.status)}</span>
     <div class="ad">${esc(a.facts[0] || a.description)}</div>
     <div class="ad">${a.recs.length ? `${a.recs.length} recommendation${a.recs.length > 1 ? 's' : ''}` : 'No actions identified'}</div></button>`).join('')}</div></div>`;

// ---------------------------------------------------------------- current state
$('#state').innerHTML = `<h2>Current state by area</h2>` + M.areas.map(a => `
 <div class="card" id="area-${esc(a.id)}"><h3>${esc(a.name)} <span class="st s-${stCls(a.status)}">${esc(a.status)}</span></h3>
  <p class="muted small" style="margin:0 0 8px">${esc(a.description)}</p>
  <div class="two"><div><div class="lbl">What we found</div>${a.facts.length ? `<ul class="clean">${a.facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : '<p class="muted small">Not collected in this review.</p>'}</div>
  <div><div class="lbl">Strengths</div>${a.strengths.length ? `<ul class="clean">${a.strengths.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : '<p class="muted small">None identified.</p>'}</div></div>
  ${a.recs.length ? `<div class="recchips" style="margin-top:8px"><span class="lbl">Recommendations </span>${a.recs.map(recLink).join('')}</div>` : ''}
 </div>`).join('');

// ---------------------------------------------------------------- recommendations
const learn = k => M.learn[k] ? `<li><a href="${esc(M.learn[k].url)}" target="_blank" rel="noopener">${esc(M.learn[k].title)}</a></li>` : '';
const recHtml = r => `<details class="rec ${r.priority}" id="${r.id}" data-p="${r.priority}" data-a="${esc([r.area].concat(r.also || []).join(' '))}" data-h="${esc(r.horizon)}">
 <summary><span class="rid">${r.id}</span><span><span class="rt">${esc(r.title)}</span><br><span class="rm">${esc(areaName[r.area])} · ${esc(r.horizon)} · Effort: ${esc(r.effort)}</span></span><span class="pri p-${r.priority}">${r.priority}</span></summary>
 <div class="rbody">
  <div><div class="lbl">Current state</div>${esc(r.current)}</div>
  <div class="why"><div class="lbl">Why it matters</div>${esc(r.why)}</div>
  <div><div class="lbl">Recommended action</div>${esc(r.action)}</div>
  ${r.refs.length ? `<div><div class="lbl">Microsoft guidance</div><ul class="clean">${r.refs.map(learn).join('')}</ul></div>` : ''}
  <div class="facts"><div><span class="lbl">Licensing </span>${esc(r.licensing)}</div></div>
  <div class="facts"><div><span class="lbl">Effort </span>${esc(M.efforts[r.effort] || r.effort)}</div></div>
  ${r.evidence.length ? `<details class="evidence"><summary>Evidence from the tenant (${r.evidence.length})</summary><ul class="clean">${r.evidence.slice(0, 40).map(e => `<li>${esc(e)}</li>`).join('')}</ul></details>` : ''}
 </div></details>`;
$('#recs').innerHTML = `<h2>Recommendations</h2>
 <div class="filters"><span class="small muted">Priority:</span>${['All','High','Medium','Low'].map(p => `<button type="button" class="chip" data-pf="${p}" aria-pressed="${p === 'All'}">${p}</button>`).join('')}
  <select id="fa" aria-label="Area"><option value="">All areas</option>${M.areas.filter(a => a.recs.length).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select>
  <select id="fh" aria-label="Timeframe"><option value="">All timeframes</option>${M.horizons.map(h => `<option>${esc(h)}</option>`).join('')}</select>
  <input id="fq" type="search" placeholder="Search recommendations" aria-label="Search recommendations">
  <button type="button" class="chip" id="expand">Expand all</button></div>
 <p class="small muted" id="count"></p>
 <div id="reclist">${M.recs.map(recHtml).join('') || '<p>No recommendations.</p>'}</div>`;
let pf = 'All';
function applyFilters(){
  const a = $('#fa').value, h = $('#fh').value, q = $('#fq').value.trim().toLowerCase(); let n = 0;
  $$('details.rec').forEach(d => { const ok = (pf === 'All' || d.dataset.p === pf) && (!a || d.dataset.a.split(' ').includes(a)) && (!h || d.dataset.h === h) && (!q || d.textContent.toLowerCase().includes(q)); d.hidden = !ok; if (ok) n++; });
  $('#count').textContent = `Showing ${n} of ${M.recs.length} recommendations`;
}
$$('[data-pf]').forEach(b => b.onclick = () => { pf = b.dataset.pf; $$('[data-pf]').forEach(x => x.setAttribute('aria-pressed', x === b)); applyFilters(); });
['#fa','#fh','#fq'].forEach(s => $(s).addEventListener('input', applyFilters));
$('#expand').onclick = () => { const open = $('#expand').textContent === 'Expand all'; $$('details.rec').forEach(d => { if (!d.hidden) d.open = open; }); $('#expand').textContent = open ? 'Collapse all' : 'Expand all'; };
applyFilters();

// ---------------------------------------------------------------- roadmap
$('#roadmap').innerHTML = `<h2>Roadmap</h2><p class="muted small">Recommendations grouped by when to start them. High-priority items reduce the largest risks and should start first. Most actions are configuration changes using capabilities the organization already has.</p>
 <div class="road">${M.horizons.map(h => { const rs = M.recs.filter(r => r.horizon === h); return `<div class="col"><h3>${esc(h)} <span class="muted small">(${rs.length})</span></h3>
  ${rs.map(r => `<a class="ritem" href="#${r.id}" data-rec="${r.id}"><span class="rid">${r.id}</span> <span class="pri p-${r.priority}">${r.priority}</span><div class="rt">${esc(r.title)}</div><div class="rm">${esc(areaName[r.area])} · Effort: ${esc(r.effort)}</div></a>`).join('') || '<p class="muted small">Nothing in this timeframe.</p>'}</div>`; }).join('')}</div>`;

if ((M.accepted || []).length) $('#roadmap').innerHTML += `<h3>Accepted risks <span class="muted small">(${M.accepted.length})</span></h3><p class="muted small">The customer has reviewed these findings and decided to accept the risk. They are not part of the roadmap and should be revisited at the next review.</p><table class="t"><thead><tr><th>Finding</th><th>Area</th><th>Reason for accepting</th><th>Accepted</th></tr></thead><tbody>${M.accepted.map(x => `<tr><td>${esc(x.title)}</td><td>${esc(x.topic)}</td><td>${esc(x.reason)}</td><td>${esc(x.at)}${x.by ? ', ' + esc(x.by) : ''}</td></tr>`).join('')}</tbody></table>`;

// ---------------------------------------------------------------- scope
const S = M.scope;
$('#scope').innerHTML = `<h2>Scope &amp; method</h2>
 <div class="card"><h3>How this review was done</h3>
  <p>Configuration was collected with a read-only PowerShell toolkit${S.phases.length ? ` covering ${esc(S.phases.join(', '))}` : ''}${S.started ? ` on ${esc(fmt(S.started))}` : ''}. The toolkit only runs <code>Get-*</code> commands and Microsoft Graph read requests. It changed nothing in the tenant and read no email, files, chats or Copilot content.</p>
  <p>${esc(S.collected)} of ${esc(S.total)} data sets were collected. Each finding was compared with Microsoft's published guidance, linked on each recommendation.</p></div>
 ${S.failed.length ? `<div class="card"><h3>Data sets not collected</h3><table class="t"><thead><tr><th>Data set</th><th>Area</th><th>Reason</th></tr></thead><tbody>${S.failed.map(f => `<tr><td>${esc(f.name)}</td><td>${esc(f.area)}</td><td>${esc(f.note)}</td></tr>`).join('')}</tbody></table></div>` : ''}
 <div class="card"><h3>Not assessed</h3><ul class="clean">${S.notAssessed.map(x => `<li>${esc(x)}</li>`).join('')}${M.areas.filter(a => a.status === 'Not assessed').map(a => `<li>${esc(a.name)}: the data was not collected in this run.</li>`).join('')}</ul></div>
 <div class="card"><h3>Licensing</h3><p>${esc(M.licensingNote)} <a href="${esc(M.learn.licensing.url)}" target="_blank" rel="noopener">${esc(M.learn.licensing.title)}</a>.</p></div>
 <div class="card"><h3>Priority and timeframe</h3><table class="t"><tbody>
  <tr><td><span class="pri p-High">High</span></td><td>Material risk of data loss, unrecoverable deletion or unnoticed compromise. Start within 30 days.</td></tr>
  <tr><td><span class="pri p-Medium">Medium</span></td><td>A control is partly in place or not yet effective. Plan within 90 days.</td></tr>
  <tr><td><span class="pri p-Low">Low</span></td><td>Hygiene and optimization that improves clarity, efficiency or user experience.</td></tr></tbody></table></div>`;
$('#foot').textContent = `${M.author}, ${M.authorTitle}. This report contains configuration details for ${M.customer}; handle it as confidential. ${M.confidentiality}.`;

// ---------------------------------------------------------------- navigation
function show(tab){ $$('nav.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab)); $$('section.panel').forEach(s => s.hidden = s.id !== tab); }
$$('nav.tabs button').forEach(b => b.onclick = () => { show(b.dataset.tab); history.replaceState(null, '', '#' + b.dataset.tab); window.scrollTo(0, 0); });
function openRec(id){ show('recs'); pf = 'All'; $$('[data-pf]').forEach(x => x.setAttribute('aria-pressed', x.dataset.pf === 'All')); $('#fa').value = ''; $('#fh').value = ''; $('#fq').value = ''; applyFilters(); const d = document.getElementById(id); if (d) { d.open = true; d.scrollIntoView({behavior:'smooth', block:'start'}); } }
document.addEventListener('click', e => { const a = e.target.closest('[data-rec]'); if (a) { e.preventDefault(); openRec(a.dataset.rec); history.replaceState(null, '', '#' + a.dataset.rec); }
  const ar = e.target.closest('[data-area]'); if (ar) { show('state'); history.replaceState(null, '', '#state'); const t = document.getElementById('area-' + ar.dataset.area); if (t) t.scrollIntoView(); else window.scrollTo(0, 0); } });
const h = location.hash.slice(1);
if (/^R\d+$/.test(h)) openRec(h); else show(['summary','state','recs','roadmap','scope'].includes(h) ? h : 'summary');
let wasOpen = [];
window.addEventListener('beforeprint', () => { wasOpen = $$('details').map(d => d.open); $$('details').forEach(d => { d.open = true; }); $$('details.rec').forEach(d => { d.dataset.hid = d.hidden; d.hidden = false; }); });
window.addEventListener('afterprint', () => { $$('details').forEach((d, i) => { d.open = wasOpen[i]; }); $$('details.rec').forEach(d => { d.hidden = d.dataset.hid === 'true'; }); });
})();
</script>
</body>
</html>
"""


def render_html(m):
    m = {**m, 'confidentiality': BRAND['confidentiality']}
    data = json.dumps(m, ensure_ascii=False).replace('</', '<\\/').replace('<!--', '<\\!--')
    return HTML.replace('__FONTS__', font_face_css()).replace('__LOGO__', logo_data_uri(on_dark=True)).replace('__COMPANY__', html.escape(BRAND['company'])).replace('__TITLE__', html.escape(f'Microsoft Purview Executive Review: {m["customer"]}')).replace('__DATA__', data)


# ====================================================================== DOCX
def render_docx(m, path):
    d = Docx()
    learn = m['learn']
    d.title('Microsoft Purview Executive Review', m['customer'])
    d.para([('Prepared by ', {'color': '5B6470'}), (f'{m["author"]}, {m["authorTitle"]}', {'b': True})], after=40)
    d.para([('Configuration collected ', {'color': '5B6470'}), (m['collected'], {}), ('   Report date ', {'color': '5B6470'}), (m['generated'], {})])
    d.para([('Overall posture: ', {'b': True}), (m['rating'], {'b': True, 'color': hexc('blue')}), ('\n' + m['summary'], {})], 'Callout')

    d.heading('Executive summary')
    kp = m['kpis']
    cols = 4
    for i in range(0, len(kp), cols):
        chunk = kp[i:i + cols]
        d.table([[[(k['value'], {'b': True, 'size': 16, 'color': hexc('blue')}), ('\n' + k['label'], {'b': True}), ('\n' + k['sub'], {'color': '5B6470', 'size': 8})] for k in chunk]],
                widths=[7.0 / cols] * len(chunk), header=False, fills=['F6F7F9'])
    top = [r for r in m['recs'] if r['priority'] != 'Low'][:6]
    d.heading('Top priorities', 2)
    if top:
        for r in top:
            d.bullet([(f'{r["id"]} ', {'b': True}), (f'[{r["priority"]}] ', {'b': True, 'color': PRI_COLOR[r['priority']][0]}), (r['title'] + '. ', {'b': True}), r['why'].split('. ')[0].rstrip('.') + '.'])
    else:
        d.para('No high or medium priority actions were identified.')
    d.heading('What is working well', 2)
    for s in m['strengths'][:10] or [{'text': 'No strengths were identified from the collected data.'}]:
        d.bullet(s['text'])
    d.heading('Posture by area', 2)
    rows = [['Area', 'Status', 'Key observation', 'Actions']]
    for a in m['areas']:
        fg, bg = STATUS_COLOR[a['status']]
        rows.append([[(a['name'], {'b': True})], {'c': [(a['status'], {'b': True, 'color': fg})], 'fill': bg},
                     a['facts'][0] if a['facts'] else a['description'], ', '.join(a['recs']) or 'None'])
    d.table(rows, widths=[1.8, 1.2, 3.1, 0.9])

    d.heading('Roadmap', page_break=True)
    d.para('Recommendations grouped by when to start them. High-priority items reduce the largest risks. Most actions are configuration changes using capabilities the organization already has.')
    rows = [['Timeframe', 'ID', 'Recommendation', 'Area', 'Effort']]
    fills = [None]
    for h in m['horizons']:
        for r in [r for r in m['recs'] if r['horizon'] == h]:
            rows.append([h, [(r['id'], {'b': True})], r['title'], AREA_NAME[r['area']], r['effort']])
            fills.append(PRI_COLOR[r['priority']][1])
    d.table(rows, widths=[1.3, 0.5, 2.9, 1.6, 0.7], fills=fills)
    if m.get('accepted'):
        d.heading('Accepted risks', 2)
        d.para('The customer has reviewed these findings and decided to accept the risk. They are not part of the roadmap and should be revisited at the next review.')
        d.table([['Finding', 'Area', 'Reason for accepting', 'Accepted']] + [[x['title'], x['topic'], x['reason'], (x['at'] + (', ' + x['by'] if x['by'] else '')).strip()] for x in m['accepted']], widths=[2.4, 1.3, 2.4, 0.9], font_size=8)

    d.heading('Recommendations', page_break=True)
    for r in m['recs']:
        fg, bg = PRI_COLOR[r['priority']]
        d.heading(f'{r["id"]}  {r["title"]}', 2)
        d.table([[{'c': [('Priority: ', {'color': '5B6470'}), (r['priority'], {'b': True, 'color': fg})], 'fill': bg},
                  [('Area: ', {'color': '5B6470'}), AREA_NAME[r['area']]], [('Timeframe: ', {'color': '5B6470'}), r['horizon']], [('Effort: ', {'color': '5B6470'}), r['effort']]]],
                widths=[1.3, 2.3, 1.9, 1.5], header=False)
        d.para([('Current state. ', {'b': True}), r['current']])
        d.para([('Why it matters. ', {'b': True}), r['why']])
        d.para([('Recommended action. ', {'b': True}), r['action']])
        if r['refs']:
            d.para([('Microsoft guidance', {'b': True})], keep_next=True, after=40)
            for k in r['refs']:
                d.bullet([('link', learn[k]['title'], learn[k]['url'])])
        d.para([('Licensing. ', {'b': True}), r['licensing']])
        if r['evidence']:
            ev = r['evidence'][:12]
            d.para([('Evidence: ', {'b': True, 'size': 8, 'color': '5B6470'}), ('; '.join(ev) + (f'; and {len(r["evidence"]) - 12} more' if len(r['evidence']) > 12 else ''), {'size': 8, 'color': '5B6470'})])

    d.heading('Current state by area', page_break=True)
    for a in m['areas']:
        fg, _ = STATUS_COLOR[a['status']]
        d.heading(a['name'], 2)
        d.para([('Status: ', {'b': True}), (a['status'], {'b': True, 'color': fg}), ('   ' + a['description'], {'i': True, 'color': '5B6470'})])
        if a['facts']:
            d.para([('What we found', {'b': True})], keep_next=True, after=40)
            for f in a['facts']: d.bullet(f)
        else:
            d.para('Not collected in this review.', 'Small')
        if a['strengths']:
            d.para([('Strengths', {'b': True})], keep_next=True, after=40)
            for f in a['strengths']: d.bullet(f)
        if a['recs']:
            d.para([('Recommendations: ', {'b': True}), ', '.join(f'{i} {next(r["title"] for r in m["recs"] if r["id"] == i)}' for i in a['recs'])])

    s = m['scope']
    d.heading('Scope and method', page_break=True)
    d.para('Configuration was collected with a read-only PowerShell toolkit' + (f' covering {", ".join(s["phases"])}' if s['phases'] else '')
           + (f' on {s["started"][:10]}' if s.get('started') else '') + '. The toolkit only runs Get-* commands and Microsoft Graph read requests. '
           'It changed nothing in the tenant and read no email, files, chats or Copilot content.')
    d.para(f'{s["collected"]} of {s["total"]} data sets were collected. Each finding was compared with Microsoft\'s published guidance, linked on each recommendation.')
    if s['failed']:
        d.heading('Data sets not collected', 3)
        d.table([['Data set', 'Area', 'Reason']] + [[f['name'], f['area'] or '', f['note']] for f in s['failed']], widths=[1.8, 1.0, 4.2])
    d.heading('Not assessed', 3)
    for x in s['notAssessed'] + [f'{a["name"]}: the data was not collected in this run.' for a in m['areas'] if a['status'] == 'Not assessed']:
        d.bullet(x)
    d.heading('Licensing', 3)
    d.para([m['licensingNote'] + ' ', ('link', learn['licensing']['title'], learn['licensing']['url'])])
    d.heading('Priority definitions', 3)
    d.table([['Priority', 'Meaning'],
             [{'c': [('High', {'b': True, 'color': PRI_COLOR['High'][0]})], 'fill': PRI_COLOR['High'][1]}, 'Material risk of data loss, unrecoverable deletion or unnoticed compromise. Start within 30 days.'],
             [{'c': [('Medium', {'b': True, 'color': PRI_COLOR['Medium'][0]})], 'fill': PRI_COLOR['Medium'][1]}, 'A control is partly in place or not yet effective. Plan within 90 days.'],
             [{'c': [('Low', {'b': True, 'color': PRI_COLOR['Low'][0]})], 'fill': PRI_COLOR['Low'][1]}, 'Hygiene and optimization that improves clarity, efficiency or user experience.']],
            widths=[1.2, 5.8])
    d.save(path, title=f'Microsoft Purview Executive Review: {m["customer"]}', author=m['author'],
           footer=f'{m["customer"]}: Microsoft Purview Executive Review. {BRAND["confidentiality"]}.')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('export')
    ap.add_argument('--out', help='output folder (default: the export folder)')
    ap.add_argument('--customer', help='customer name shown in the report (default: tenant label from run-info.json)')
    ap.add_argument('--assessment', help='baseline assessment model (JSON) so the rating and summary match the Environment Review')
    ap.add_argument('--format', choices=['both', 'html', 'docx'], default='both')
    ap.add_argument('--json', action='store_true', help='also write the assessment model as ExecutiveReport.json')
    a = ap.parse_args(argv)
    folder = open_export(a.export)
    out = a.out or (folder if os.path.isdir(a.export) else os.getcwd())
    os.makedirs(out, exist_ok=True)
    m = assess(folder, a.customer)
    if a.assessment:
        with open(a.assessment, encoding='utf-8') as f: m = align(m, json.load(f))
    written = []
    if a.format in ('both', 'html'):
        p = os.path.join(out, 'ExecutiveReport.html')
        with open(p, 'w', encoding='utf-8') as f: f.write(render_html(m))
        written.append(p)
    if a.format in ('both', 'docx'):
        p = os.path.join(out, 'ExecutiveReport.docx')
        render_docx(m, p); written.append(p)
    if a.json:
        p = os.path.join(out, 'ExecutiveReport.json')
        with open(p, 'w', encoding='utf-8') as f: json.dump(m, f, indent=2)
        written.append(p)
    hi = sum(1 for r in m['recs'] if r['priority'] == 'High')
    print(f'Overall posture: {m["rating"]}. {len(m["recs"])} recommendations ({hi} high priority).')
    for p in written: print(f'Written {p}')


if __name__ == '__main__':
    main()
