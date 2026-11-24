'use strict';
// Migration plan page, rendered from docs/MIGRATION-ECI-TENANT.md (the single source) into the shared page shell.
const fs = require('fs');
const path = require('path');
const { page } = require('./shared');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

function render(md) {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      closeList();
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i++;
      out.push(`<pre>${esc(code.join('\n'))}</pre>`);
      continue;
    }
    if (/^\|/.test(l)) {
      closeList();
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(rows[0]);
      const body = rows.slice(2).map(cells);
      out.push(`<div style="overflow:auto"><table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    let m;
    if ((m = l.match(/^(\d+)\. (.*)/))) {
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(m[2])}</li>`);
    } else if ((m = l.match(/^- (.*)/))) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = l.match(/^(#{2,3}) (.*)/))) {
      closeList();
      out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`);
    } else if (/^\*\*[A-F]\./.test(l) || l.trim() === '') {
      closeList();
      if (l.trim()) out.push(`<h4>${inline(l)}</h4>`);
    } else if (/^# /.test(l)) {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(l)}</p>`);
    }
    i++;
  }
  closeList();
  return out.join('\n');
}

function build() {
  const md = fs.readFileSync(path.resolve(__dirname, '..', '..', 'docs', 'MIGRATION-ECI-TENANT.md'), 'utf8');
  const status = (md.match(/^Status:.*$/m) || [''])[0];
  const parts = md.split(/^## /m).slice(1).map((p) => {
    const nl = p.indexOf('\n');
    return { title: p.slice(0, nl).replace(/^\d+\.\s*/, ''), body: p.slice(nl + 1) };
  });
  const bar = `<nav class="bar" role="tablist">${parts.map((p, i) => `<button role="tab" data-tab="m${i}" aria-selected="${i === 0}">${i + 1}. ${esc(p.title)}</button>`).join('')}</nav>`;
  const body = parts.map((p, i) => `<div class="panel" id="m${i}"${i ? ' hidden' : ''}><section><h2>${i + 1}. ${esc(p.title)}</h2>${render(p.body)}</section></div>`).join('');
  const script = `var tabs=document.querySelectorAll('[data-tab]');function show(id){tabs.forEach(function(b){b.setAttribute('aria-selected',b.dataset.tab===id)});document.querySelectorAll('.panel').forEach(function(p){p.hidden=p.id!==id});window.scrollTo(0,0)}tabs.forEach(function(b){b.onclick=function(){show(b.dataset.tab)}});`;
  return page({ title: 'Migration to the ECI tenant', subtitle: 'What ECI IT provides, what it costs, and how the move happens.', meta: esc(status), bar, body, script });
}

module.exports = { build };
