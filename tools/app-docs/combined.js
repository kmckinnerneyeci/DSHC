'use strict';
// One self-contained file with three sections (Executive overview, Migration plan, Technical design).
// Each section is the full generated document, embedded so its own tabs and diagrams keep working.
const { BRAND } = require('./shared');
const { fontFaceCss, logoDataUri, cssVars } = require('../../platform/lib/brand');

const SECTIONS = [
  ['exec', 'Executive overview', './executive'],
  ['migration', 'Migration plan', './migration'],
  ['tech', 'Technical design', './technical'],
];

function build() {
  const frames = SECTIONS.map(([id, , mod], i) => {
    const html = require(mod).build().replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `<iframe id="f-${id}" title="${id}" sandbox="allow-scripts" srcdoc="${html}"${i ? ' hidden' : ''}></iframe>`;
  }).join('');
  const tabs = SECTIONS.map(([id, t], i) => `<button role="tab" data-id="${id}" aria-selected="${i === 0}">${i + 1}. ${t}</button>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ECI Purview Review: overview, migration and technical design</title>
<style>${fontFaceCss({ inline: true })}${cssVars()}
html,body{height:100%;margin:0}body{display:flex;flex-direction:column;font:15px/1.4 Poppins,Arial,sans-serif;background:#fff}
.top{background:var(--eci-blue);color:#fff;display:flex;align-items:center;gap:22px;padding:10px 22px;flex-wrap:wrap}
.top img{height:30px}.top h1{font:500 1.6rem "Darker Grotesque",Arial,sans-serif;margin:0;flex:1;min-width:14em}
.top nav{display:flex;gap:6px;flex-wrap:wrap}
.top button{font:inherit;font-size:.9rem;color:#fff;background:none;border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:6px 16px;cursor:pointer}
.top button:hover{background:rgba(255,255,255,.12)}
.top button[aria-selected=true]{background:#fff;color:var(--eci-blue);border-color:#fff}
iframe{flex:1;width:100%;border:0}iframe[hidden]{display:none}
</style></head><body>
<header class="top"><img src="${logoDataUri({ onDark: true })}" alt="${BRAND.company}"><h1>ECI Purview Review platform</h1><nav role="tablist">${tabs}</nav></header>
${frames}
<script>var b=document.querySelectorAll('[data-id]');function show(id){b.forEach(function(x){x.setAttribute('aria-selected',x.dataset.id===id)});document.querySelectorAll('iframe').forEach(function(f){f.hidden=f.id!=='f-'+id})}b.forEach(function(x){x.onclick=function(){show(x.dataset.id)}});if(location.hash){show(location.hash.slice(1))}</script>
</body></html>`;
}

module.exports = { build };
