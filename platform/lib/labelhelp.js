'use strict';
// Sample employee-facing "Find the right label" help page, built from the customer's label set
// (baseline labels at the customer's level, less any removed, plus customer-specific labels from Settings).
// Self-contained HTML: a question wizard (as in the Baseline Catalog) plus a list of all labels.
const { BRAND, logoDataUri, fontFaceCss, cssVars } = require('./brand');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// Decision tree: each answer leads to another question or to a label key ("L:key").
const TREE = {
  q1: { q: 'Has this content been formally approved for public release?', a: [['Yes, it is approved for public release', 'L:pub'], ['No', 'q2']] },
  q2: { q: 'Is it everyday company content with no particular sensitivity?', a: [['Yes, everyday business work', 'L:int'], ['No, it is sensitive', 'q3']] },
  q3: { q: 'Would any external disclosure be unacceptable, even by mistake?', a: [['Yes, it must never leave the organization', 'q5'], ['No, it can be shared externally with care', 'q4']] },
  q4: { q: 'What makes it sensitive?', a: [['Client, investor or account information', 'L:ci'], ['Personal data, financial records or regulated records', 'L:fr'], ['Employee records, pay, benefits or health', 'L:hr'], ['Other sensitive business content', 'L:cg']] },
  q5: { q: 'What kind of content is it?', a: [['Material non-public information or other must-not-leave content', 'L:rs'], ['Privileged legal advice or matter files', 'L:lp'], ['Board materials, strategy or live transactions', 'L:bm'], ['Only specific named people should open it', 'L:sp']] },
};
// When the customer's set lacks a baseline label, content takes the next label in its chain.
const FALLBACK = { pub: ['int'], cg: ['int'], ci: ['cg', 'int'], fr: ['cg', 'int'], hr: ['cg', 'int'], rs: ['cg', 'int'], lp: ['rs', 'cg', 'int'], bm: ['rs', 'cg', 'int'], sp: ['rs', 'cg', 'int'] };
const keyOf = (name) => {
  const n = name.toLowerCase();
  const sub = n.split(' - ').pop();
  if (n === 'public') return 'pub';
  if (n === 'general') return 'int';
  if (/^confidential/.test(n)) {
    if (/client/.test(sub)) return 'ci';
    if (/financial/.test(sub)) return 'fr';
    if (/\bhr\b|employee/.test(sub)) return 'hr';
    if (/internal/.test(sub)) return 'cg';
  }
  if (/^highly confidential/.test(n)) {
    if (/restricted/.test(sub)) return 'rs';
    if (/legal|privileged/.test(sub)) return 'lp';
    if (/board/.test(sub)) return 'bm';
    if (/specific people/.test(sub)) return 'sp';
  }
  return null;
};

const GROUP_INTRO = {
  public: 'Content that has been approved for anyone to see.',
  general: 'Normal day-to-day work. If you are unsure and the content is not sensitive, this is your label.',
  confidential: 'Sensitive business content. Who may receive it depends on the type of information.',
  'highly confidential': 'Content that would cause serious harm if it reached the wrong people. Sharing is tightly limited.',
};

function html(model) {
  const customer = model.customer;
  const fill = (s) => String(s == null ? '' : s).replace(/<company>/gi, customer);
  const rows = model.labels.rows.map((l) => {
    const display = fill(l.name);
    return {
      key: l.custom ? null : keyOf(display), display, custom: !!l.custom, use: fill(l.use),
      settings: [['Marking', fill(l.marking)], ['Protection', fill(l.encryption)], ['External sharing', fill(l.sharing)], ['Data loss prevention', fill(l.dlp)], ['Devices and browsers', fill(l.devices)]].filter((x) => x[1]),
    };
  });
  const byKey = new Map(rows.filter((r) => r.key).map((r) => [r.key, r]));
  const tree = JSON.parse(JSON.stringify(TREE));
  // Customer-specific labels become extra answers on the question that fits their level.
  rows.forEach((r, i) => {
    if (r.custom) tree[/^highly/i.test(r.display) ? 'q5' : 'q4'].a.push([`${r.display.split(' - ').pop()} (${customer}-specific)`, `L:x${i}`]);
  });
  const leaves = {};
  const resolve = (key) => {
    if (byKey.has(key)) return { label: byKey.get(key) };
    for (const f of FALLBACK[key] || []) if (byKey.has(f)) return { label: byKey.get(f), note: `${customer} does not use a dedicated label for this, so it takes the ${byKey.get(f).display} label.` };
    return null;
  };
  Object.values(tree).forEach((n) => n.a.forEach((a) => {
    if (!a[1].startsWith('L:') || a[1].startsWith('L:x')) return;
    const r = resolve(a[1].slice(2));
    leaves[a[1].slice(2)] = r ? { label: r.label.display, use: r.label.use, settings: r.label.settings, note: r.note || '' } : null;
  }));
  rows.forEach((r, i) => { if (r.custom) leaves[`x${i}`] = { label: r.display, use: r.use, settings: r.settings, note: '' }; });

  const groups = [];
  for (const l of rows) {
    const top = l.display.split(' - ')[0];
    let g = groups.find((x) => x.name === top);
    if (!g) groups.push(g = { name: top, items: [] });
    g.items.push({ ...l, sub: l.display.includes(' - ') ? l.display.split(' - ').slice(1).join(' - ') : '' });
  }
  const line = (k, v) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`;
  const card = (l) => `<article class="label" data-text="${esc((l.display + ' ' + l.use).toLowerCase())}"><h4>${esc(l.sub || l.display)}${l.custom ? ' <span class="tag">Customer-specific</span>' : ''}</h4>
<p class="use">${esc(l.use)}</p><details><summary>What happens when you apply it</summary><dl>${l.settings.map((s) => line(s[0], s[1])).join('')}</dl></details></article>`;
  const sections = groups.map((g) => `<section class="grp"><h3>${esc(g.name)}</h3><p class="intro">${esc(GROUP_INTRO[g.name.toLowerCase()] || '')}</p>${g.items.map(card).join('')}</section>`).join('');

  const css = `${fontFaceCss()}${cssVars()}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 "Poppins",Arial,sans-serif;color:var(--tx);background:var(--bg)}:root{--sf:#fff;--tx:#1d1d28;--sb:#55556a;--bg:var(--eci-mauve-05);--ac:var(--eci-blue);--ln:var(--ln);--ts:var(--eci-blue-05)}@media (prefers-color-scheme:dark){:root{--sf:#1e1e2a;--tx:#ececf3;--sb:#b3b3c6;--bg:#14141c;--ac:var(--eci-mauve);--ln:#34344a;--ts:#25253a}}
h1,h2,h3,h4{font-family:"Darker Grotesque",Arial,sans-serif;font-weight:500;line-height:1.1;margin:0}
header{background:var(--eci-blue);color:#fff;padding:22px 32px}header img{height:34px;display:block;margin-bottom:14px}header h1{font-size:2.4rem}header p{margin:6px 0 0;opacity:.9}
.ribbon{background:var(--eci-lime-25);color:#1d1d28;border-left:6px solid var(--eci-lime);padding:10px 32px;font-size:.9rem}
nav{display:flex;gap:4px;padding:8px 24px;background:var(--sf);border-bottom:1px solid var(--ln)}
nav button{background:none;border:0;border-bottom:3px solid transparent;padding:8px 14px;font:inherit;font-weight:600;color:var(--sb);cursor:pointer}nav button[aria-selected=true]{color:var(--ac);border-bottom-color:var(--eci-teal)}
nav button:focus-visible,.ans:focus-visible,.btn:focus-visible{outline:3px solid var(--eci-teal);outline-offset:2px}
main{max-width:none;margin:0;padding:24px 32px 48px}section[hidden]{display:none}
h2{font-size:2rem;color:var(--ac)}.lead{max-width:1100px;color:var(--sb)}
.card{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:18px 22px;margin:14px 0}.card.result{border-left:6px solid var(--eci-lime)}
.q{font-size:1.15rem;font-weight:600;margin:0 0 12px}.crumbs{font-size:.85rem;color:var(--sb);margin-bottom:10px}
.ans{display:block;width:100%;text-align:left;margin:8px 0;padding:12px 16px;border:1px solid var(--ln);border-radius:8px;background:var(--ts);color:inherit;font:inherit;cursor:pointer}.ans:hover{border-color:var(--ac)}
.btn{background:var(--eci-blue);color:#fff;border:0;border-radius:6px;padding:7px 14px;font:inherit;cursor:pointer;margin-right:8px}
table{width:100%;border-collapse:collapse;font-size:.92rem;margin-top:10px}th,td{border:1px solid var(--ln);padding:8px 10px;text-align:left;vertical-align:top}th{background:var(--ts);color:var(--ac)}td:first-child{font-weight:600;width:190px}
.note{background:var(--ts);border-left:4px solid var(--eci-teal);padding:8px 12px;border-radius:6px;margin:10px 0}
.find{display:block;width:100%;max-width:520px;padding:10px 14px;border:1px solid var(--eci-blue-50);border-radius:8px;font:inherit;margin:8px 0 22px}
.grp{margin:26px 0}.grp>h3{font-size:1.8rem;color:var(--ac);border-bottom:3px solid var(--eci-teal);padding-bottom:4px}.intro{margin:8px 0 12px;color:var(--sb)}
.label{background:var(--sf);border:1px solid var(--ln);border-left:5px solid var(--eci-blue);border-radius:10px;padding:14px 18px;margin:10px 0}.label h4{font-size:1.4rem;color:var(--ac)}
.tag{font:600 .7rem "Poppins",Arial;background:var(--ts);border:1px solid var(--eci-teal);padding:1px 8px;border-radius:99px;vertical-align:middle;color:var(--tx)}
.use{margin:6px 0}summary{cursor:pointer;color:var(--ac);font-weight:600;font-size:.9rem}dl{margin:8px 0 0}dl div{display:grid;grid-template-columns:190px 1fr;gap:10px;padding:5px 0;border-top:1px solid var(--ln)}dt{font-weight:600;font-size:.88rem}dd{margin:0;font-size:.92rem}
.help{background:var(--sf);border:1px solid var(--ln);border-radius:10px;padding:14px 22px;margin-top:30px}footer{padding:18px 32px;text-align:center;font-size:.8rem;color:var(--sb)}
.hide{display:none}@media print{nav,.ribbon,.find{display:none}section[hidden]{display:block}}@media (max-width:640px){dl div{grid-template-columns:1fr}td:first-child{width:auto}}`;
  const script = `(function(){var D=JSON.parse(document.getElementById('d').textContent),T=D.tree,L=D.leaves,path=[];
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function show(id){document.querySelectorAll('main>section').forEach(function(s){s.hidden=s.id!==id});document.querySelectorAll('nav button').forEach(function(b){b.setAttribute('aria-selected',String(b.getAttribute('data-tab')===id))})}
document.querySelectorAll('nav button').forEach(function(b){b.addEventListener('click',function(){show(b.getAttribute('data-tab'))})});
var t=document.getElementById('tree');
function draw(){t.textContent='';var cur=path.length?path[path.length-1].next:'q1';
 if(path.length)t.appendChild(el('div','crumbs','Your answers: '+path.map(function(p){return p.ans}).join(' > ')));
 if(cur.indexOf('L:')===0){var r=L[cur.slice(2)];t.className='card result';
  if(!r){t.appendChild(el('p','q','Ask your manager or the service desk'));t.appendChild(el('p',null,'None of the labels in use fits this exactly. Choose the most protective label you can see and ask for help.'))}
  else{t.appendChild(el('p','q','Recommended label: '+r.label));if(r.note)t.appendChild(el('div','note',r.note));t.appendChild(el('p',null,r.use));
   var tb=el('table'),h=el('tr');h.appendChild(el('th','','Setting'));h.appendChild(el('th','','What it means'));tb.appendChild(h);
   r.settings.forEach(function(s){var tr=el('tr');tr.appendChild(el('td','',s[0]));tr.appendChild(el('td','',s[1]));tb.appendChild(tr)});t.appendChild(tb)}}
 else{t.className='card';var n=T[cur];t.appendChild(el('p','q',n.q));n.a.forEach(function(a){var b=el('button','ans',a[0]);b.type='button';b.addEventListener('click',function(){path.push({ans:a[0],next:a[1]});draw()});t.appendChild(b)})}
 if(path.length){var p=el('p'),b1=el('button','btn','Back'),b2=el('button','btn','Start again');b1.type=b2.type='button';b1.addEventListener('click',function(){path.pop();draw()});b2.addEventListener('click',function(){path=[];draw()});p.appendChild(b1);p.appendChild(b2);t.appendChild(p)}}
draw();
var f=document.getElementById('find');f.addEventListener('input',function(){var q=f.value.toLowerCase().trim();document.querySelectorAll('.label').forEach(function(a){a.classList.toggle('hide',q&&a.getAttribute('data-text').indexOf(q)<0)});document.querySelectorAll('.grp').forEach(function(g){g.classList.toggle('hide',!g.querySelector('.label:not(.hide)'))})});})();`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(customer)} - Find the right sensitivity label</title><style>${css}</style></head><body>
<header><img src="${logoDataUri({ onDark: true })}" alt="${esc(BRAND.company)}"><h1>Find the right sensitivity label</h1><p>${esc(customer)} &middot; Label guide for employees</p></header>
<div class="ribbon"><strong>Sample.</strong> Built from the label set agreed for ${esc(customer)}. Review the wording with the customer, then host it on their intranet or wherever staff look for guidance.</div>
<nav role="tablist" aria-label="Sections"><button role="tab" data-tab="finder" aria-selected="true">Find the right label</button><button role="tab" data-tab="all" aria-selected="false">All labels</button></nav>
<main><section id="finder" role="tabpanel"><h2>Find the right label</h2><p class="lead">Labels tell ${esc(customer)} how sensitive a file or email is, and Microsoft Purview uses them to protect it automatically. Answer a few questions to see which label applies and what protection it brings.</p><div class="card" id="tree"></div>
<div class="help"><h3>Need help?</h3><p>Contact your service desk or compliance team. You can change a label at any time from the Sensitivity button in Word, Excel, PowerPoint and Outlook. Some labels ask for a reason when you lower them. If you are unsure, choose the more protective label.</p></div></section>
<section id="all" role="tabpanel" hidden><h2>All labels</h2><p class="lead">Every label ${esc(customer)} uses, from least to most sensitive.</p><label for="find"><strong>Search the labels</strong></label><input id="find" class="find" type="search" placeholder="For example: payroll, board, client, public" autocomplete="off">${sections}</section></main>
<footer>${esc(BRAND.confidentiality || '')} &middot; Prepared by ${esc(model.author)} &middot; ${esc(model.generated)}</footer>
<script id="d" type="application/json">${safeJson({ tree, leaves })}</script><script>${script}</script></body></html>`;
}

module.exports = { html };
