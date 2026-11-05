'use strict';
/* Purview Review UI. Vanilla JS, no build step. Every value placed in HTML goes through esc(). */

// ------------------------------------------------------------------ session token
const qs = new URLSearchParams(location.search);
if (qs.get('token')) {
  sessionStorage.setItem('reviewToken', qs.get('token'));
  history.replaceState(null, '', location.pathname + location.hash);
}
const TOKEN = sessionStorage.getItem('reviewToken') || '';

// ------------------------------------------------------------------ helpers
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = s => (s ? new Date(s).toLocaleString() : '');

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'X-Review-Token': TOKEN } };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const r = await fetch(path, init);
  const type = r.headers.get('content-type') || '';
  const data = type.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.error) || `Request failed (${r.status})`);
  return data;
}
const withToken = url => `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(TOKEN)}`;

function toast(msg, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 8000 : 4000);
}

// ------------------------------------------------------------------ settings
const settings = {
  get(k, d = '') { return localStorage.getItem(`prv.${k}`) ?? d; },
  set(k, v) { localStorage.setItem(`prv.${k}`, v); },
};
function bindSetting(id, key, def = '') {
  const el = document.getElementById(id);
  el.value = settings.get(key, def);
  el.addEventListener('change', () => settings.set(key, el.value.trim()));
}
bindSetting('s-label', 'label');
bindSetting('s-upn', 'upn');
bindSetting('s-signin', 'signin', 'browser');
const common = () => ({ tenantLabel: $('#s-label').value.trim(), upn: $('#s-upn').value.trim(), signIn: $('#s-signin').value });

function requireLabel() {
  if (!/^[A-Za-z0-9-]{1,40}$/.test($('#s-label').value.trim())) {
    toast('Enter a tenant label at the top (letters, numbers and hyphens, for example Contoso).', 'error');
    $('#s-label').focus();
    return false;
  }
  return true;
}

// ------------------------------------------------------------------ markdown (escape first, then format)
function md(src) {
  const lines = String(src).replace(/\r/g, '').split('\n');
  const out = []; let i = 0;
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre>${esc(buf.join('\n'))}</pre>`); continue;
    }
    let m;
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) { out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`); i++; continue; }
    if (/^\s*\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      const head = rows.length > 1 && /^\s*\|[\s:|-]+\|\s*$/.test(rows[1]) ? body.shift() : null;
      out.push('<table>' + (head ? `<thead><tr>${cells(head).map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : '')
        + `<tbody>${body.map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    if (!l.trim()) { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*\||\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('\n');
}

// ------------------------------------------------------------------ viewer dialog
async function viewFile(rel, title) {
  try {
    const text = await api(`/api/file?path=${encodeURIComponent(rel)}`);
    const isMd = /\.md$/i.test(rel);
    let body;
    if (isMd) body = `<div class="markdown">${md(text)}</div>`;
    else if (/\.json$/i.test(rel)) { let t = text; try { t = JSON.stringify(JSON.parse(text.replace(/^\uFEFF/, '')), null, 2); } catch { /* raw */ } body = `<pre>${esc(t)}</pre>`; }
    else body = `<pre>${esc(text)}</pre>`;
    showDialog(title || rel, body);
  } catch (e) { toast(e.message, 'error'); }
}
function showDialog(title, html) {
  let d = $('#dialog');
  if (!d) { d = document.createElement('dialog'); d.id = 'dialog'; document.body.appendChild(d); }
  d.innerHTML = `<div class="dialog-head"><h2>${esc(title)}</h2><button class="secondary" data-close>Close</button></div><div class="dialog-body">${html}</div>`;
  $('[data-close]', d).onclick = () => d.close();
  d.showModal();
}
async function openFolder(rel) {
  try { await api('/api/open-folder', { method: 'POST', body: { path: rel } }); } catch (e) { toast(e.message, 'error'); }
}

// ------------------------------------------------------------------ jobs
async function runJob(action, params, confirmText) {
  if (confirmText && !confirm(confirmText)) return null;
  try {
    const job = await api('/api/jobs', { method: 'POST', body: { action, params } });
    toast(`Started: ${job.title}`);
    location.hash = `#jobs/${job.id}`;
    pollJobs();
    return job;
  } catch (e) { toast(e.message, 'error'); return null; }
}
let lastJobs = [];
async function pollJobs() {
  try { lastJobs = await api('/api/jobs'); } catch { return; }
  const running = lastJobs.filter(j => j.status === 'running');
  const badge = $('#running-count');
  badge.textContent = running.length; badge.classList.toggle('hidden', !running.length);
  const s = running.find(j => j.signIn);
  renderSignIn(s);
}
setInterval(pollJobs, 3000);

function renderSignIn(job) {
  const b = $('#signin-banner');
  if (!job) { b.classList.add('hidden'); b.innerHTML = ''; return; }
  const { url, code } = job.signIn;
  if (b.dataset.code === code && !b.classList.contains('hidden')) return;
  b.dataset.code = code;
  b.innerHTML = `<div><strong>Sign-in needed for "${esc(job.title)}".</strong> Open the Microsoft sign-in page and enter this code:</div>
    <div class="code">${esc(code)}</div>
    <div class="row"><button data-copy>Copy code</button><a class="button" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open sign-in page</a>
    <span class="muted">Use the account that holds the read-only role. The code is only valid for a few minutes.</span></div>`;
  $('[data-copy]', b).onclick = () => navigator.clipboard.writeText(code).then(() => toast('Code copied'));
  b.classList.remove('hidden');
}

let activeStream = null;
function statusChip(s) { return `<span class="chip ${esc(s)}">${esc(s)}</span>`; }

async function viewJobs(id) {
  const jobs = await api('/api/jobs');
  const list = jobs.length ? `<table class="list"><thead><tr><th>Started</th><th>Task</th><th>Status</th></tr></thead><tbody>
    ${jobs.map(j => `<tr class="${j.id === id ? 'selected' : ''}"><td>${esc(fmtDate(j.startedAt))}</td><td><a href="#jobs/${esc(j.id)}">${esc(j.title)}</a></td><td>${statusChip(j.status)}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">Nothing has run yet in this session.</p>';
  if (!id && jobs.length) id = jobs[0].id;
  view(`<h1>Activity</h1><div class="split"><section class="card narrow">${list}</section><section class="card wide" id="job-detail"></section></div>`);
  if (id) showJob(id);
}

async function showJob(id) {
  if (activeStream) { activeStream.close(); activeStream = null; }
  const el = $('#job-detail');
  let job;
  try { job = await api(`/api/jobs/${encodeURIComponent(id)}`); } catch (e) { el.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  el.innerHTML = `<div class="row space"><h2>${esc(job.title)}</h2><span id="job-status">${statusChip(job.status)}</span></div>
    <p class="muted mono">${esc(job.summary)}</p>
    <div class="row"><button id="job-cancel" class="danger ${job.status === 'running' ? '' : 'hidden'}">Cancel</button>
    <button class="secondary" id="job-log">Open full log</button><span id="job-next"></span></div>
    <pre class="log" id="log"></pre>`;
  const log = $('#log');
  const append = l => {
    const span = document.createElement('span');
    span.className = l.s === 'err' ? 'err' : '';
    span.textContent = l.text + '\n';
    const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
    log.appendChild(span);
    if (atBottom) log.scrollTop = log.scrollHeight;
  };
  $('#job-cancel').onclick = async () => { if (confirm('Stop this task? Anything already exported stays on disk.')) { try { await api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} }); } catch (e) { toast(e.message, 'error'); } } };
  $('#job-log').onclick = () => viewFile(job.logFile, `${job.title} log`);
  const done = j => {
    $('#job-status').innerHTML = statusChip(j.status);
    $('#job-cancel').classList.add('hidden');
    $('#job-next').innerHTML = nextStep(j);
    pollJobs();
  };
  activeStream = new EventSource(withToken(`/api/jobs/${encodeURIComponent(id)}/events?from=0`));
  activeStream.addEventListener('line', e => append(JSON.parse(e.data)));
  activeStream.addEventListener('signin', () => pollJobs());
  activeStream.addEventListener('status', e => { done(JSON.parse(e.data)); activeStream.close(); activeStream = null; });
  activeStream.onerror = () => { if (activeStream && activeStream.readyState === EventSource.CLOSED) activeStream = null; };
  if (job.status !== 'running') $('#job-next').innerHTML = nextStep(job);
}
function nextStep(j) {
  if (j.status !== 'succeeded') return j.status === 'failed' ? '<span class="error">The task did not finish. Check the last lines of the log.</span>' : '';
  const go = { preflight: '#preflight', requests: '#requests', 'review-scoped': '#results', 'review-full': '#results', summary: '#results', analyze: '#results', baseline: '#results', 'exec-report': '#results', 'install-modules': '#setup' }[j.action];
  return go ? `<a class="button" href="${go}">See results</a>` : '';
}

// ------------------------------------------------------------------ views
function view(html) { $('#view').innerHTML = html; }

async function viewSetup(refresh) {
  view('<h1>Setup</h1><p class="muted">Checking this computer...</p>');
  const env = await api(`/api/environment${refresh ? '?refresh=1' : ''}`);
  $('#data-folder').textContent = env.dataFolder;
  const ok = b => (b ? '<span class="chip Ready">OK</span>' : '<span class="chip NotAvailable">Missing</span>');
  const missing = env.modules.filter(m => !m.ok);
  view(`<h1>Setup</h1>
    <section class="card">
      <h2>This computer</h2>
      <table class="list"><thead><tr><th>Component</th><th>Needed for</th><th>Found</th><th></th></tr></thead><tbody>
        <tr><td>PowerShell 7.2+</td><td>All tenant reads</td><td>${esc(env.powershell.version || 'not found')}</td><td>${ok(env.powershell.ok)}</td></tr>
        ${env.modules.map(m => `<tr><td>${esc(m.name)} ${esc(m.min)}+</td><td>${esc(m.for)}</td><td>${esc(m.version || 'not installed')}</td><td>${ok(m.ok)}</td></tr>`).join('')}
        <tr><td>Python 3.9+</td><td>Offline analysis and baseline check</td><td>${esc(env.python.version || 'not found')}</td><td>${ok(env.python.ok)}</td></tr>
        <tr><td>Node.js</td><td>This interface</td><td>${esc(env.node)}</td><td>${ok(true)}</td></tr>
      </tbody></table>
      ${!env.powershell.ok ? '<p class="error">Install PowerShell 7: <code>winget install Microsoft.PowerShell</code>, then restart this interface.</p>' : ''}
      ${env.powershell.ok && missing.length ? `<p>Missing or old modules can be downloaded from the PowerShell Gallery into the toolkit's own module folder (no administrator rights needed). This folder is outside OneDrive, which can otherwise rename <code>Documents\\PowerShell</code> and hide installed modules.</p>
        <button id="install">Install ${missing.length} module(s)</button>` : ''}
      <p class="muted">Module folder: <span class="mono">${esc(env.moduleFolder || '')}</span></p>
      ${!env.python.ok ? '<p class="muted">Python is optional; without it the Analyze and Baseline buttons will not work.</p>' : ''}
      <button class="secondary" id="recheck">Check again</button>
    </section>
    <section class="card">
      <h2>Where results are kept</h2>
      <p class="mono">${esc(env.dataFolder)}</p>
      <p class="muted">Exports contain names and site addresses. They are kept outside the code repository so they are never committed. Delete a customer's folders when the engagement ends.</p>
      <button class="secondary" id="open-data">Open folder</button>
    </section>
    <section class="card">
      <h2>How sign-in works</h2>
      <ul>
        <li><strong>Browser window</strong> (default): each service opens the Microsoft sign-in page in your browser. Single sign-on usually means you only type your password once.</li>
        <li><strong>Device code</strong>: a code appears at the top of this page; open the link, enter the code and sign in. Use this if pop-ups are blocked or you sign in from another device. SharePoint has no device code option; it signs in through your browser and is retried for up to 5 minutes if the sign-in does not complete.</li>
        <li><strong>Windows account picker</strong>: uses the account already signed in to Windows.</li>
      </ul>
      <p class="muted">Sign-in tokens stay inside the PowerShell process and are discarded when the task ends. This interface never sees your password.</p>
    </section>`);
  $('#open-data').onclick = () => openFolder('');
  $('#recheck').onclick = () => viewSetup(true);
  const ib = $('#install');
  if (ib) ib.onclick = () => runJob('install-modules', { modules: missing.map(m => m.name) }, `Download ${missing.map(m => m.name).join(', ')} from the PowerShell Gallery into the toolkit module folder?`);
}

const WORKLOADS = ['Graph', 'Exchange', 'Purview', 'SharePoint'];
const wlBoxes = (name, checked = ['Graph', 'Exchange', 'Purview']) => WORKLOADS.map(w => `<label class="check"><input type="checkbox" name="${name}" value="${w}" ${checked.includes(w) ? 'checked' : ''}> ${w === 'Graph' ? 'Microsoft Graph' : w}</label>`).join('');
const checked = (form, name) => $$(`input[name="${name}"]:checked`, form).map(x => x.value);

async function viewPreflight(name) {
  const list = await api('/api/preflights');
  view(`<h1>Access preflight</h1>
    <p>Signs in, reads which roles and permissions the account has, and shows which review checks will work. It reads role membership and settings only, never content.</p>
    <div class="split">
      <section class="card narrow">
        <form id="pf">
          <h2>Run a preflight</h2>
          <fieldset><legend>Services</legend>${wlBoxes('wl')}</fieldset>
          <label>SharePoint admin URL (if SharePoint is ticked)<input name="spoUrl" placeholder="https://contoso-admin.sharepoint.com" value="${esc(settings.get('spoUrl'))}"></label>
          <label class="check"><input type="checkbox" name="probe" checked> Test-read one item per check (more accurate)</label>
          <label class="check"><input type="checkbox" name="resolveRoles"> Look up which Purview role groups grant each command</label>
          <label class="check"><input type="checkbox" name="generateRequests" checked> Create review requests for anything not available</label>
          <label>Requested by (shown on requests)<input name="requestedBy" value="${esc(settings.get('requestedBy', 'Kevin McKinnerney, Microsoft Purview Principal Consultant'))}"></label>
          <button type="submit">Run preflight</button>
        </form>
        <h2>Previous runs</h2>
        ${list.length ? `<ul class="plain">${list.map(p => `<li><a href="#preflight/${esc(p.name)}">${esc(p.tenantLabel || p.name)}</a> <span class="muted">${esc(fmtDate(p.runAt))}</span>
          ${p.summary ? `<div>${['Ready', 'Partial', 'NotAvailable'].map(s => `<span class="chip ${s}">${esc(p.summary[s] ?? 0)} ${s}</span>`).join(' ')}</div>` : ''}</li>`).join('')}</ul>` : '<p class="muted">None yet.</p>'}
      </section>
      <section class="card wide" id="pf-result"><p class="muted">Choose a run to see its results.</p></section>
    </div>`);
  $('#pf').onsubmit = e => {
    e.preventDefault();
    if (!requireLabel()) return;
    const f = e.target;
    settings.set('spoUrl', f.spoUrl.value.trim()); settings.set('requestedBy', f.requestedBy.value.trim());
    runJob('preflight', { ...common(), workloads: checked(f, 'wl'), spoUrl: f.spoUrl.value.trim(), probe: f.probe.checked, resolveRoles: f.resolveRoles.checked, generateRequests: f.generateRequests.checked, requestedBy: f.requestedBy.value.trim() });
  };
  const pick = name || (list[0] && list[0].name);
  if (pick) showPreflight(pick);
}

async function showPreflight(name) {
  const el = $('#pf-result');
  let r;
  try { r = await api(`/api/preflights/${encodeURIComponent(name)}`); } catch (e) { el.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  const checks = r.Checks || [];
  const groups = {};
  for (const c of checks) (groups[c.RequestFrom || c.Bundle || 'Other'] ||= []).push(c);
  const accounts = r.Accounts ? Object.entries(r.Accounts).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' &middot; ') : '';
  const gaps = checks.filter(c => c.Status !== 'Ready' && c.Requestable).length;
  el.innerHTML = `<div class="row space"><h2>${esc(r.TenantLabel)} <span class="muted">${esc(fmtDate(r.RunAt))}</span></h2>
      <div class="row"><button class="secondary" data-md>Report</button><a class="button secondary" href="${esc(withToken(`/api/zip?path=${encodeURIComponent(`AccessPreflight/${name}`)}`))}">Download zip</a><button class="secondary" data-open>Open folder</button></div></div>
    <p class="muted">${accounts}${r.DirectoryRoles && r.DirectoryRoles.length ? ` &middot; Roles: ${esc(r.DirectoryRoles.join(', '))}` : ''}</p>
    <div>${Object.entries(r.Summary || {}).map(([k, v]) => `<span class="chip ${esc(k)}">${esc(v)} ${esc(k)}</span>`).join(' ')}</div>
    ${gaps ? `<p><button data-gen>Create review requests for the ${gaps} check(s) not available</button></p>` : '<p>Every requestable check is available to this account.</p>'}
    ${Object.entries(groups).map(([g, cs]) => `<details ${cs.some(c => c.Status !== 'Ready') ? 'open' : ''}><summary><strong>${esc(g)}</strong> <span class="muted">${cs.filter(c => c.Status === 'Ready').length}/${cs.length} ready</span></summary>
      <table class="list"><thead><tr><th>Check</th><th>Service</th><th>Status</th><th>Why</th></tr></thead><tbody>
      ${cs.map(c => `<tr><td>${esc(c.Title)}<div class="muted mono small">${esc(c.Command)}</div></td><td>${esc(c.Workload)}</td><td>${statusChip(c.Status)}</td><td>${esc(c.Reason)}${c.RbacRoles ? `<div class="muted small">Granted by: ${esc(c.RbacRoles)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></details>`).join('')}`;
  $('[data-md]', el).onclick = () => viewFile(`AccessPreflight/${name}/access-preflight.md`, 'Preflight report');
  $('[data-open]', el).onclick = () => openFolder(`AccessPreflight/${name}`);
  const g = $('[data-gen]', el);
  if (g) g.onclick = () => runJob('requests', { tenantLabel: r.TenantLabel || $('#s-label').value.trim(), source: 'preflight', preflight: name, requestedBy: settings.get('requestedBy') });
}

async function viewRequests() {
  const [cat, list, pfs] = await Promise.all([api('/api/catalog'), api('/api/requests'), api('/api/preflights')]);
  const areas = {};
  for (const c of cat.checks.filter(x => x.requestable)) (areas[c.area] ||= []).push(c);
  view(`<h1>Read-only review requests</h1>
    <p>A request is a small script plus a plain-language explanation that you send to an administrator who holds a read-only role you do not have. It only reads settings, replaces names with tokens, and returns a zip for you to analyse.</p>
    <div class="split">
      <section class="card narrow">
        <form id="rq">
          <h2>Create requests</h2>
          <fieldset><legend>What to ask for</legend>
            <label class="check"><input type="radio" name="source" value="all" checked> Everything (one request per role)</label>
            <label class="check"><input type="radio" name="source" value="preflight" ${pfs.length ? '' : 'disabled'}> Only what a preflight could not read</label>
            <select name="preflight" ${pfs.length ? '' : 'disabled'}>${pfs.map(p => `<option value="${esc(p.name)}">${esc(p.tenantLabel || '')} ${esc(fmtDate(p.runAt))}</option>`).join('')}</select>
            <label class="check"><input type="radio" name="source" value="bundles"> Chosen roles</label>
            <div class="indent">${cat.bundles.map(b => `<label class="check" title="${esc(b.explanation)}"><input type="checkbox" name="bundle" value="${esc(b.id)}"> ${esc(b.title)}</label>`).join('')}</div>
            <label class="check"><input type="radio" name="source" value="checks"> Chosen checks</label>
            <div class="indent scroll">${Object.entries(areas).map(([a, cs]) => `<div class="small strong">${esc(a)}</div>${cs.map(c => `<label class="check small"><input type="checkbox" name="check" value="${esc(c.id)}"> ${esc(c.title)}</label>`).join('')}`).join('')}</div>
          </fieldset>
          <label class="check"><input type="checkbox" name="includeOptional"> Include larger optional inventories</label>
          <label>Requested by<input name="requestedBy" value="${esc(settings.get('requestedBy', 'Kevin McKinnerney, Microsoft Purview Principal Consultant'))}"></label>
          <label>How to return the zip (optional)<input name="returnInstructions" placeholder="Upload to the shared engagement folder"></label>
          <button type="submit">Create requests</button>
        </form>
      </section>
      <section class="card wide">
        <h2>Request packages</h2>
        ${list.length ? `<table class="list"><thead><tr><th>Role</th><th>Checks</th><th>Created</th><th></th></tr></thead><tbody>
          ${list.map((p, i) => `<tr><td><strong>${esc(p.role)}</strong><div class="muted small mono">${esc(p.name)}</div><div class="muted small">SHA256 ${esc(p.sha256.slice(0, 16))}...</div></td><td>${esc(p.checks)}</td><td>${esc(fmtDate(p.created))}</td>
            <td class="actions"><button class="secondary" data-i="${i}" data-a="readme">Explanation</button><button class="secondary" data-i="${i}" data-a="cover">Cover note</button><button class="secondary" data-i="${i}" data-a="script">Script</button>
            <a class="button" href="${esc(withToken(`/api/zip?path=${encodeURIComponent(p.rel)}`))}">Download zip</a><button class="secondary" data-i="${i}" data-a="open">Folder</button></td></tr>`).join('')}
          </tbody></table>
          <p class="muted small">Tell the administrator to check the SHA256 in the cover note, and to run <code>Unblock-File</code> on the script if Windows blocks a downloaded file.</p>` : '<p class="muted">No requests yet.</p>'}
      </section>
    </div>`);
  $('#rq').onsubmit = e => {
    e.preventDefault();
    if (!requireLabel()) return;
    const f = e.target;
    settings.set('requestedBy', f.requestedBy.value.trim());
    runJob('requests', {
      tenantLabel: $('#s-label').value.trim(), source: f.source.value, preflight: f.preflight.value,
      bundles: checked(f, 'bundle'), checks: checked(f, 'check'), includeOptional: f.includeOptional.checked,
      requestedBy: f.requestedBy.value.trim(), returnInstructions: f.returnInstructions.value.trim(),
    });
  };
  $$('[data-a]').forEach(b => {
    b.onclick = () => {
      const p = list[Number(b.dataset.i)];
      if (b.dataset.a === 'readme') viewFile(`${p.rel}/README.md`, p.role);
      if (b.dataset.a === 'cover') viewFile(`${p.rel}/COVER-NOTE.md`, `Cover note: ${p.role}`);
      if (b.dataset.a === 'script') viewFile(`${p.rel}/Invoke-ReadOnlyReviewRequest.ps1`, 'Invoke-ReadOnlyReviewRequest.ps1');
      if (b.dataset.a === 'open') openFolder(p.rel);
    };
  });
}

function viewCollect() {
  const ae = name => `<label class="check"><input type="checkbox" name="${name}"> Include Activity Explorer summary for the last <input type="number" name="days" min="1" max="30" value="7" class="tiny"> days</label>`;
  view(`<h1>Collect configuration</h1>
    <p>Exports Purview configuration to JSON and CSV in the data folder. Every command is a read; nothing in the tenant is changed.</p>
    <div class="split">
      <section class="card half">
        <form id="scoped">
          <h2>Access-scoped review</h2>
          <p class="muted">Purview and Exchange retention settings only. Works with Compliance Administrator or Global Reader.</p>
          <label class="check"><input type="checkbox" name="skipExchange"> Skip Exchange Online</label>
          ${ae('ae')}
          <button type="submit">Start access-scoped review</button>
        </form>
      </section>
      <section class="card half">
        <form id="full">
          <h2>Full review</h2>
          <p class="muted">Tenant, licensing, labels, DLP, retention, Exchange and optionally SharePoint. Run the preflight first to see what will work.</p>
          <fieldset><legend>Services</legend>${wlBoxes('wl')}</fieldset>
          <label>SharePoint admin URL<input name="spoUrl" placeholder="https://contoso-admin.sharepoint.com" value="${esc(settings.get('spoUrl'))}"></label>
          <label class="check"><input type="checkbox" name="mailboxInventory"> Mailbox inventory (names and sizes, no content)</label>
          <label class="check"><input type="checkbox" name="siteInventory"> SharePoint site inventory (addresses and sizes, no content)</label>
          ${ae('ae')}
          <button type="submit">Start full review</button>
        </form>
      </section>
    </div>`);
  $('#scoped').onsubmit = e => {
    e.preventDefault(); if (!requireLabel()) return;
    const f = e.target;
    runJob('review-scoped', { ...common(), skipExchange: f.skipExchange.checked, activityExplorer: f.ae.checked, activityDays: f.days.value });
  };
  $('#full').onsubmit = e => {
    e.preventDefault(); if (!requireLabel()) return;
    const f = e.target;
    settings.set('spoUrl', f.spoUrl.value.trim());
    runJob('review-full', { ...common(), workloads: checked(f, 'wl'), spoUrl: f.spoUrl.value.trim(), mailboxInventory: f.mailboxInventory.checked, siteInventory: f.siteInventory.checked, activityExplorer: f.ae.checked, activityDays: f.days.value });
  };
}

async function viewResults() {
  const list = await api('/api/reviews');
  view(`<h1>Results</h1>
    <section class="card">
      ${list.length ? `<table class="list"><thead><tr><th>Export</th><th>Collected</th><th>Steps</th><th></th></tr></thead><tbody>
        ${list.map((r, i) => `<tr><td class="mono small">${esc(r.name)}</td><td>${esc(fmtDate(r.created))}</td>
          <td>${Object.entries(r.counts).map(([k, v]) => `<span class="chip ${esc(k)}">${esc(v)} ${esc(k)}</span>`).join(' ')}</td>
          <td class="actions">
            <button data-i="${i}" data-a="summary">${r.summary ? 'Rebuild' : 'Build'} summary</button>
            ${r.summary ? `<button class="secondary" data-i="${i}" data-a="view-summary">View summary</button>` : ''}
            ${r.findings ? `<button class="secondary" data-i="${i}" data-a="view-findings">Findings.csv</button>` : ''}
            <button class="secondary" data-i="${i}" data-a="analyze">Analyze</button>
            ${r.analysis ? `<button class="secondary" data-i="${i}" data-a="view-analysis">Analysis</button>` : ''}
            <button class="secondary" data-i="${i}" data-a="baseline">Baseline check</button>
            <button data-i="${i}" data-a="exec-report">${r.execReport ? 'Rebuild' : 'Build'} executive report</button>
            ${r.execReport ? `<a class="button secondary" target="_blank" rel="noopener" href="${esc(withToken(`/api/report/${encodeURIComponent(r.name)}/ExecutiveReport.html`))}">Executive report</a>
            <a class="button secondary" href="${esc(withToken(`/api/report/${encodeURIComponent(r.name)}/ExecutiveReport.docx`))}">Word</a>` : ''}
            <button class="secondary" data-i="${i}" data-a="open">Folder</button>
          </td></tr>`).join('')}
      </tbody></table>` : '<p class="muted">No exports yet. Use Collect to create one, or copy an export folder (PurviewReview-...) into the PurviewReviewOutput folder.</p>'}
    </section>`);
  $$('[data-a]').forEach(b => {
    b.onclick = () => {
      const r = list[Number(b.dataset.i)];
      const a = b.dataset.a;
      if (a === 'summary' || a === 'analyze' || a === 'baseline' || a === 'exec-report') runJob(a, { review: r.name });
      if (a === 'view-summary') viewFile(`${r.rel}/ReviewSummary.md`, 'Review summary');
      if (a === 'view-findings') viewFile(`${r.rel}/Findings.csv`, 'Findings');
      if (a === 'view-analysis') viewFile(`${r.rel}/analysis.json`, 'Analysis');
      if (a === 'open') openFolder(r.rel);
    };
  });
}

// ------------------------------------------------------------------ router
async function route() {
  if (activeStream) { activeStream.close(); activeStream = null; }
  const [page, arg] = (location.hash.slice(1) || 'setup').split('/');
  $$('#nav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${page}`));
  if (!TOKEN) { view('<h1>Not connected</h1><p>Open the address printed by <code>Start-ReviewUI</code> (it includes a one-time session token).</p>'); return; }
  try {
    if (page === 'preflight') await viewPreflight(arg && decodeURIComponent(arg));
    else if (page === 'requests') await viewRequests();
    else if (page === 'collect') viewCollect();
    else if (page === 'results') await viewResults();
    else if (page === 'jobs') await viewJobs(arg);
    else await viewSetup();
  } catch (e) {
    view(`<h1>Something went wrong</h1><p class="error">${esc(e.message)}</p><p>If the interface was restarted, open the new address it printed.</p>`);
  }
}
window.addEventListener('hashchange', route);
route();
pollJobs();
api('/api/environment').then(e => { $('#data-folder').textContent = e.dataFolder; }).catch(() => { });
