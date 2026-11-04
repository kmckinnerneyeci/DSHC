// HTML helpers. Server-rendered pages, no client framework.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? esc(iso) : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); };
const fmtDateTime = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? esc(iso) : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const grade = (g) => (g ? `<span class="grade g${esc(g)}">${esc(g)}</span>` : '<span class="muted">—</span>');
const STATUS = {
  'Not onboarded': '', Onboarding: 'info', Onboarded: 'info', Queued: 'info', Scanning: 'info',
  Ready: 'good', Partial: 'warn', Failed: 'bad', 'GDAP ended': 'bad', Completed: 'good', Running: 'info',
};
const status = (s) => `<span class="chip ${STATUS[s] ?? ''}">${esc(s || '—')}</span>`;

function layout({ title, active, user, flash, body, company }) {
  const nav = [['clients', '/clients', 'Clients'], ['activity', '/activity', 'Activity'], ['setup', '/setup', 'Setup'], ['settings', '/settings', 'Settings']]
    .map(([k, href, label]) => `<a href="${href}" class="${k === active ? 'on' : ''}">${label}</a>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Health Check</title><link rel="stylesheet" href="/static/style.css"></head><body>
<header><div class="in"><span class="brand">${esc(company || 'Data Security Health Check')}</span><nav>${user ? nav : ''}</nav><span class="user">${esc(user || '')}</span></div></header>
<main>${flash ? `<div class="flash ${flash.type}">${esc(flash.text)}</div>` : ''}${body}</main></body></html>`;
}

// A page for people outside the staff (client admins following an onboarding link).
function publicPage({ title, body, company }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><link rel="stylesheet" href="/static/style.css"></head><body>
<header><div class="in"><span class="brand">${esc(company || 'Data Security Health Check')}</span></div></header>
<main style="max-width:680px">${body}</main></body></html>`;
}

module.exports = { esc, fmtDate, fmtDateTime, grade, status, layout, publicPage };
