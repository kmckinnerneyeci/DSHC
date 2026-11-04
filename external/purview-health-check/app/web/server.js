// Staff web app: Clients, Onboard, Client detail, Activity, Setup, Settings.
// In Azure, App Service authentication (Microsoft sign-in, your tenant only) protects every page except the
// client-facing onboarding steps under /standalone/start, /standalone/consented, /standalone/callback and /healthz.
const path = require('path');
const express = require('express');
const cfg = require('../lib/config');
const store = require('../lib/store');
const ms = require('../lib/microsoft');
const clientsLib = require('../lib/clients');
const { getSecret } = require('../lib/secrets');
const { sign, verify, formToken } = require('../lib/sign');
const { esc, fmtDate, fmtDateTime, grade, status, layout, publicPage } = require('./views');
const dlpViews = require('./dlp');
const { baselines } = require('../lib/baselines');

const app = express();
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false }));
app.use('/static', express.static(path.join(__dirname, '../public'), { maxAge: '1h' }));
app.use((req, res, next) => { res.set('X-Frame-Options', 'DENY'); res.set('Referrer-Policy', 'same-origin'); res.set('X-Content-Type-Options', 'nosniff'); next(); });

const PUBLIC = ['/healthz', '/standalone/start', '/standalone/consented', '/standalone/callback'];
// In Azure, Container Apps authentication signs staff in and sets x-ms-client-principal-name itself (it strips any
// copy sent by a browser). REQUIRE_PLATFORM_AUTH is set only there; without it, staff pages load only with DEV_USER.
const platformAuth = String(process.env.REQUIRE_PLATFORM_AUTH || '').toLowerCase() === 'true';
const userOf = (req) => (platformAuth ? req.get('x-ms-client-principal-name') || null : cfg.devUser || null);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- settings shown in the header and used for defaults ----------
let settingsCache = { at: 0, v: {} };
async function mspSettings() {
  if (Date.now() - settingsCache.at > 60000) settingsCache = { at: Date.now(), v: (await store.getJson('config/settings.json')) || {} };
  return settingsCache.v;
}

// ---------- staff gate + form protection ----------
app.use(wrap(async (req, res, next) => {
  if (PUBLIC.includes(req.path)) return next();
  const user = userOf(req);
  if (!user) return res.status(401).send(layout({ title: 'Sign in required', body: '<h1>Sign in required</h1><p class="sub">This app is for staff. Sign in with your work account.</p>' }));
  req.user = user;
  res.locals.csrf = await formToken(user);
  if (req.method === 'POST' && req.body._csrf !== res.locals.csrf) return res.status(403).send('Form expired. Go back, reload the page and try again.');
  next();
}));

async function page(req, res, { title, active, body }) {
  const flash = req.query.ok ? { type: 'ok', text: req.query.ok } : req.query.err ? { type: 'err', text: req.query.err } : null;
  const s = await mspSettings();
  res.send(layout({ title, active, body, flash, user: req.user, company: s.msp && s.msp.companyName }));
}
const csrf = (res) => `<input type="hidden" name="_csrf" value="${esc(res.locals.csrf)}">`;
const postButton = (res, action, label, cls = 'small') => `<form class="inline" method="post" action="${esc(action)}">${csrf(res)}<button class="${cls}">${esc(label)}</button></form>`;
const back = (res, url, msg, kind = 'ok') => res.redirect(`${url}${url.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`);

app.get('/healthz', (req, res) => res.send('ok'));
app.get('/', (req, res) => res.redirect('/clients'));

// ---------- Clients ----------
app.get('/clients', wrap(async (req, res) => {
  const all = await store.listClients();
  const q = String(req.query.q || '').toLowerCase();
  const f = req.query.f || 'all';
  const needsAttention = (c) => ['Failed', 'Partial'].includes(c.status) || (c.mode === 'GDAP' && c.gdapRolesOk === false) || ['D', 'F'].includes(c.grade);
  let list = all.filter((c) => !q || String(c.name).toLowerCase().includes(q));
  if (f === 'attention') list = list.filter(needsAttention);
  if (f === 'new') list = list.filter((c) => c.status === 'Not onboarded');
  if (f === 'scanned') list = list.filter((c) => c.score !== undefined && c.score !== null);
  list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const onboarded = all.filter((c) => !['Not onboarded', 'GDAP ended'].includes(c.status));
  const scored = all.filter((c) => typeof c.score === 'number');
  const avg = scored.length ? Math.round(scored.reduce((a, c) => a + c.score, 0) / scored.length) : null;
  let depth = 0; try { depth = await store.queueDepth(); } catch { /* ignore */ }

  const rows = list.map((c) => {
    const delta = typeof c.score === 'number' && typeof c.prevScore === 'number' ? c.score - c.prevScore : null;
    const actions = [];
    if (c.mode === 'GDAP' && c.status === 'Not onboarded') actions.push(postButton(res, `/clients/${c.rowKey}/onboard`, 'Onboard', 'small primary'));
    if (clientsLib.SCANNABLE.includes(c.status)) actions.push(postButton(res, `/clients/${c.rowKey}/scan`, 'Scan now'));
    const flags = [];
    if (c.mode === 'GDAP' && c.gdapRolesOk === false) flags.push('<span class="chip warn" title="GDAP relationship lacks Global Reader or Security Reader">Roles missing</span>');
    if (c.dlpScanId) flags.push(`<a class="chip info" href="/clients/${esc(c.rowKey)}/dlp" title="DLP deep scan score">DLP ${c.dlpScore ?? '—'}</a>`);
    else if (['Queued', 'Scanning'].includes(c.dlpState)) flags.push(`<span class="chip info">DLP ${esc(c.dlpState.toLowerCase())}</span>`);
    return `<tr>
      <td><a href="/clients/${esc(c.rowKey)}">${esc(c.name)}</a> ${flags.join(' ')}</td>
      <td><span class="chip">${esc(c.mode)}</span></td>
      <td>${status(c.status)}</td>
      <td>${fmtDate(c.lastScanUtc)}</td>
      <td class="num">${typeof c.score === 'number' ? c.score : '—'}${delta ? ` <span class="small ${delta > 0 ? '' : 'muted'}" style="color:${delta > 0 ? 'var(--good)' : 'var(--bad)'}">${delta > 0 ? '+' : ''}${delta}</span>` : ''}</td>
      <td>${grade(c.grade)}</td>
      <td style="white-space:nowrap">${actions.join(' ')}</td></tr>`;
  }).join('');

  const tab = (k, label) => `<a class="btn small ${f === k ? 'primary' : ''}" href="/clients?f=${k}${q ? `&q=${encodeURIComponent(q)}` : ''}">${label}</a>`;
  await page(req, res, { title: 'Clients', active: 'clients', body: `
    <div class="row spread"><div><h1>Clients</h1><p class="sub">Onboard a client once; scans then run on their own, a few at a time.</p></div>
      <div class="row">${postButton(res, '/clients/sync', 'Refresh GDAP list', '')} <a class="btn primary" href="/standalone/new">Add standalone client</a></div></div>
    <div class="stats">
      <div class="stat"><b>${all.length}</b><span>clients</span></div>
      <div class="stat"><b>${onboarded.length}</b><span>onboarded</span></div>
      <div class="stat"><b>${avg ?? '—'}</b><span>average score</span></div>
      <div class="stat"><b>${all.filter(needsAttention).length}</b><span>need attention</span></div>
      <div class="stat"><b>${depth}</b><span>waiting in scan queue</span></div>
    </div>
    <form class="row" method="get" action="/clients" style="margin-bottom:12px">
      ${tab('all', 'All')} ${tab('attention', 'Need attention')} ${tab('new', 'Not onboarded')} ${tab('scanned', 'Scanned')}
      <input type="hidden" name="f" value="${esc(f)}"><input type="search" name="q" value="${esc(q)}" placeholder="Search clients"></form>
    <div class="wrap"><table><thead><tr><th>Client</th><th>Access</th><th>Status</th><th>Last scan</th><th>Score</th><th>Grade</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="7" class="muted">No clients yet. ${all.length ? 'Nothing matches this filter.' : 'Open Setup to connect Partner Center, or add a standalone client.'}</td></tr>`}</tbody></table></div>` });
}));

app.post('/clients/sync', wrap(async (req, res) => {
  try { const s = await clientsLib.syncGdapClients(); back(res, '/clients', `GDAP list refreshed: ${s.total} clients, ${s.added} new${s.ended ? `, ${s.ended} relationships ended` : ''}.`); }
  catch (e) { back(res, '/clients', `Could not refresh: ${e.message}`, 'err'); }
}));

app.post('/clients/:id/onboard', wrap(async (req, res) => {
  const c = await store.getClient(req.params.id);
  if (!c || c.mode !== 'GDAP') return back(res, '/clients', 'Client not found.', 'err');
  try {
    await store.upsertClient(c.rowKey, { status: 'Onboarding' });
    await ms.consentGdapCustomer(c.rowKey);
    const cur = await store.upsertClient(c.rowKey, { status: 'Onboarded', onboardedUtc: new Date().toISOString(), onboardedBy: req.user, lastError: '' });
    await clientsLib.queueScan(cur, 'onboarding', req.user, cfg.firstScanDelaySeconds);
    const warn = c.gdapRolesOk === false ? ' Its GDAP relationship lacks Global Reader or Security Reader, so parts of the scan will be missing until you add them in Partner Center.' : '';
    back(res, '/clients', `${c.name} onboarded. Its first scan starts in about ${Math.round(cfg.firstScanDelaySeconds / 60)} minutes.${warn}`);
  } catch (e) {
    await store.upsertClient(c.rowKey, { status: 'Not onboarded', lastError: e.message });
    back(res, '/clients', `Onboarding ${c.name} failed: ${e.message}`, 'err');
  }
}));

app.post('/clients/:id/scan', wrap(async (req, res) => {
  const c = await store.getClient(req.params.id);
  if (!c) return back(res, '/clients', 'Client not found.', 'err');
  if (clientsLib.ACTIVE.includes(c.status)) return back(res, req.get('referer') || '/clients', `${c.name} is already ${c.status.toLowerCase()}.`, 'err');
  await clientsLib.queueScan(c, 'manual', req.user);
  back(res, (req.get('referer') || '/clients').replace(/[?&](ok|err)=[^&]*/g, ''), `${c.name} queued. It runs as soon as a scan slot is free.`);
}));

app.post('/clients/:id/report', wrap(async (req, res) => {
  const c = await store.getClient(req.params.id);
  if (!c) return back(res, '/clients', 'Client not found.', 'err');
  await clientsLib.queueReport(c, req.user);
  back(res, `/clients/${c.rowKey}`, 'Report queued; it appears under Reports in a minute or two.');
}));

// ---------- Client detail ----------
const SEV = { Critical: 0, High: 1, Medium: 2, Low: 3, Info: 4 };
const LICENSE_NAMES = {
  AdvancedInfoProtection: 'Purview Suite (E5 or Business Premium edition)', TeamsDlp: 'Purview Suite (E5 or Business Premium edition)',
  EndpointDlp: 'Purview Suite (E5 or Business Premium edition)', AuditPremium: 'Purview Suite or Microsoft 365 E5', InsiderRisk: 'Purview Suite or Microsoft 365 E5',
  CommCompliance: 'Purview Suite or Microsoft 365 E5', EntraP1: 'Microsoft Entra ID P1', EntraP2: 'Microsoft Entra ID P2', Copilot: 'Microsoft 365 Copilot',
};
app.get('/clients/:id', wrap(async (req, res) => {
  const c = await store.getClient(req.params.id);
  if (!c) return back(res, '/clients', 'Client not found.', 'err');
  const id = c.rowKey;
  const [results, scan, history, reports] = await Promise.all([
    c.lastScanId ? store.getJson(`${id}/${c.lastScanId}/results.json`) : null,
    c.lastScanId ? store.getJson(`${id}/${c.lastScanId}/scan.json`) : null,
    store.getJson(`${id}/history.json`),
    store.listBlobs(`${id}/reports/`),
  ]);
  const actions = [clientsLib.SCANNABLE.includes(c.status) ? postButton(res, `/clients/${id}/scan`, 'Scan now', 'primary') : '', (results || c.dlpScanId) ? postButton(res, `/clients/${id}/report`, 'Rebuild reports', '') : ''].join(' ');
  const isDlp = (r) => /-DLP-Review-/.test(r.name);
  const sorted = reports.sort((a, b) => b.modified - a.modified);
  const latest = sorted.find((r) => !isDlp(r));
  const latestDlp = sorted.find(isDlp);
  let body = `<p class="small"><a href="/clients">← Clients</a></p>
    <div class="row spread"><div><h1>${esc(c.name)}</h1><p class="sub"><span class="chip">${esc(c.mode)}</span> ${status(c.status)} · onboarded ${fmtDate(c.onboardedUtc)}${c.onboardedBy ? ` by ${esc(c.onboardedBy)}` : ''}</p></div>
    <div class="row">${latest ? `<a class="btn" href="/clients/${id}/file?name=${encodeURIComponent(latest.name)}">Download health check report</a>` : ''} ${actions}</div></div>`;
  if (c.lastError) body += `<div class="flash err">${esc(c.lastError)}</div>`;
  if (c.status !== 'Not onboarded' && c.status !== 'GDAP ended') {
    const bl = baselines().baselines;
    const busy = ['Queued', 'Scanning'].includes(c.dlpState);
    body += `<div class="panel" style="margin-bottom:20px"><div class="row spread"><div><b>DLP deep scan</b>
      <div class="small muted">${c.dlpLastScanUtc ? `Last run ${fmtDateTime(c.dlpLastScanUtc)} · ${esc((bl[c.dlpBaseline] || {}).name || c.dlpBaseline || '')} · DLP score ${c.dlpScore ?? '—'}` : 'Rule logic, 30 days of activity, coverage against a baseline, noise and chain of custody.'}${busy ? ` · <b>${esc(c.dlpState)}</b>` : ''}${c.dlpState === 'Failed' && c.dlpError ? ` · <b class="bad">Failed: ${esc(c.dlpError.slice(0, 160))}</b>` : c.dlpError ? ` · <b class="warn">${esc(c.dlpError.slice(0, 160))}</b>` : ''}</div></div>
      <div class="row">${c.dlpScanId ? `<a class="btn" href="/clients/${id}/dlp">Open DLP view</a>` : ''}${latestDlp ? ` <a class="btn" href="/clients/${id}/file?name=${encodeURIComponent(latestDlp.name)}">Download DLP report</a>` : ''}
      <form class="inline row" method="post" action="/clients/${id}/dlp">${csrf(res)}<select name="baseline" title="Baseline">${Object.entries(bl).map(([k, v]) => `<option value="${esc(k)}" ${k === (c.dlpBaseline || 'general-us') ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
      <button class="primary" ${busy ? 'disabled' : ''}>Run DLP scan</button></form></div></div></div>`;
  }
  if (!results) {
    body += `<div class="panel"><p>No scan results yet. ${c.status === 'Not onboarded' ? 'Onboard this client to start.' : 'The first scan is queued or running; this page fills in when it finishes.'}</p></div>`;
    return page(req, res, { title: c.name, active: 'clients', body });
  }
  const f = results.findings || [];
  const act = f.filter((x) => x.status === 'Fail' || x.status === 'Warn').sort((a, b) => SEV[a.severity] - SEV[b.severity]);
  const delta = typeof c.prevScore === 'number' ? results.score - c.prevScore : null;
  const inv = scan && scan.inventory || {};
  const n = (p) => { const v = p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), inv); return Array.isArray(v) ? v.length : v ? 1 : 0; };

  body += `<div class="stats">
    <div class="stat"><b>${results.score ?? '—'} ${grade(results.grade)}</b><span>score and grade${delta != null ? ` · ${delta >= 0 ? '+' : ''}${delta} since last scan` : ''}</span></div>
    <div class="stat"><b>${results.counts.fail}</b><span>need action</span></div>
    <div class="stat"><b>${results.counts.notLicensed}</b><span>need a license (opportunities)</span></div>
    <div class="stat"><b>${fmtDate(c.lastScanUtc)}</b><span>last scan${results.counts.error ? ` · ${results.counts.error} not collected` : ''}</span></div></div>`;

  body += `<div class="grid2"><div><h2>Areas</h2><table><thead><tr><th>Area</th><th>Score</th><th></th></tr></thead><tbody>${Object.entries(results.areas || {}).map(([a, v]) => `<tr><td>${esc(a)}</td><td class="num">${v.score ?? '—'}</td><td style="width:40%"><div class="bar"><i style="width:${v.score ?? 0}%"></i></div></td></tr>`).join('')}</tbody></table></div>
    <div><h2>Inventory</h2><table><tbody>${[
      ['Sensitivity labels', n('informationProtection.labels')], ['Label policies', n('informationProtection.labelPolicies')], ['DLP policies', n('dlp.policies')],
      ['Retention policies', n('lifecycle.retentionPolicies')], ['Admin role assignments', n('access.roleAssignments')], ['Admin accounts', n('access.adminAccounts')],
      ['Sites and OneDrives', n('sharing.sites')], ['Guests', n('sharing.guests')]].map(([k, v]) => `<tr><td>${k}</td><td class="num">${v}</td></tr>`).join('')}</tbody></table></div></div>`;

  body += `<h2>Findings that need action (${act.length})</h2>${act.length ? act.map((x) => `<details class="panel" style="margin-bottom:8px"><summary><span class="sev ${esc(x.severity)}">${esc(x.severity.toUpperCase())}</span> <b>${esc(x.title)}</b> <span class="muted small">${esc(x.id)} · ${x.instances.length} item(s)${x.status === 'Warn' ? ' · improve' : ''}</span></summary>
      <p><b>Why it matters.</b> ${esc(x.why)}</p><p><b>Fix.</b> ${esc(x.fix)}</p>
      ${x.instances.length ? `<table><thead><tr><th>Applies to</th><th>Detail</th></tr></thead><tbody>${x.instances.slice(0, 50).map((i) => `<tr><td>${esc(i.item)}</td><td>${esc(i.detail)}</td></tr>`).join('')}</tbody></table>` : ''}</details>`).join('') : '<p class="muted">Nothing needs action.</p>'}`;

  const opp = f.filter((x) => x.status === 'NotLicensed');
  if (opp.length) body += `<h2>Licensing opportunities</h2><table><thead><tr><th>Capability</th><th>Area</th><th>Needs</th></tr></thead><tbody>${opp.map((x) => `<tr><td>${esc(x.title)}</td><td>${esc(x.area)}</td><td>${esc(LICENSE_NAMES[x.license] || x.license)}</td></tr>`).join('')}</tbody></table>`;

  const h = [].concat(history || []).slice(0, 60);
  body += `<h2>Recent changes</h2>${h.length ? `<div class="wrap"><table><thead><tr><th>When</th><th>Who</th><th>Area</th><th>What</th></tr></thead><tbody>${h.map((e) => `<tr><td style="white-space:nowrap">${fmtDate(e.timeUtc)}</td><td>${esc(e.actor || (e.source === 'ScanDiff' ? 'scan comparison' : ''))}${e.byMsp ? ' <span class="chip info">MSP</span>' : ''}</td><td>${esc(e.category === 'PrivilegedAccess' ? 'Privileged access' : e.category)}</td><td>${esc(e.source === 'ScanDiff' ? e.detail : `${e.operation} · ${e.object}${e.detail ? ' — ' + e.detail : ''}`).slice(0, 260)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No changes recorded yet.</p>'}`;

  body += `<h2>Reports</h2>${reports.length ? `<table><tbody>${reports.map((r) => `<tr><td><a href="/clients/${id}/file?name=${encodeURIComponent(r.name)}">${esc(r.name.split('/').pop())}</a></td><td class="muted">${fmtDateTime(r.modified)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No reports yet.</p>'}`;
  await page(req, res, { title: c.name, active: 'clients', body });
}));

app.post('/clients/:id/dlp', wrap(async (req, res) => {
  const c = await store.getClient(req.params.id);
  if (!c) return back(res, '/clients', 'Client not found.', 'err');
  const baseline = String(req.body.baseline || 'general-us');
  if (!baselines().baselines[baseline]) return back(res, `/clients/${c.rowKey}`, 'Unknown baseline.', 'err');
  if (['Queued', 'Scanning'].includes(c.dlpState)) return back(res, `/clients/${c.rowKey}`, 'A DLP scan is already queued or running.', 'err');
  await clientsLib.queueDlp(c, baseline, req.user);
  back(res, `/clients/${c.rowKey}`, `DLP scan queued with the ${baselines().baselines[baseline].name} baseline. It runs as soon as a scan slot is free.`);
}));

app.get('/clients/:id/dlp', wrap(async (req, res) => {
  const c = await store.getClient(req.params.id);
  if (!c) return back(res, '/clients', 'Client not found.', 'err');
  const latest = await store.getJson(`${c.rowKey}/dlp/latest.json`);
  const scanId = req.query.scan && /^[0-9-]+$/.test(req.query.scan) ? req.query.scan : latest && latest.scanId;
  const model = scanId ? await store.getJson(`${c.rowKey}/dlp/${scanId}/dlp-model.json`) : null;
  if (!model) return back(res, `/clients/${c.rowKey}`, 'No DLP scan results yet. Run a DLP scan first.', 'err');
  const dlpReports = (await store.listBlobs(`${c.rowKey}/reports/`)).filter((r) => /-DLP-Review-/.test(r.name)).sort((a, b) => b.modified - a.modified);
  const reportUrl = dlpReports.length ? `/clients/${c.rowKey}/file?name=${encodeURIComponent(dlpReports[0].name)}` : null;
  await page(req, res, { title: `DLP · ${c.name}`, active: 'clients', body: dlpViews.render(model, latest, c, String(req.query.view || 'overview'), reportUrl) });
}));

app.get('/clients/:id/file', wrap(async (req, res) => {
  const name = String(req.query.name || '');
  if (!name.startsWith(`${req.params.id}/reports/`) || name.includes('..')) return res.status(400).send('Bad file name');
  const buf = await store.getBlob(name);
  if (!buf) return res.status(404).send('Not found');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.set('Content-Disposition', `attachment; filename="${name.split('/').pop().replace(/"/g, '')}"`);
  res.send(buf);
}));

// ---------- Standalone onboarding ----------
app.get('/standalone/new', wrap(async (req, res) => {
  await page(req, res, { title: 'Add standalone client', active: 'clients', body: `<p class="small"><a href="/clients">← Clients</a></p>
    <h1>Add a standalone client</h1><p class="sub">For tenants with no GDAP relationship, such as test tenants. The tenant's Global Administrator approves read-only access once; after that, scans need no one's sign-in.</p>
    <form method="post" action="/standalone/new" class="panel">${csrf(res)}
      <label>Tenant domain <small>optional, for example contoso.onmicrosoft.com</small></label><input class="field" type="text" name="tenant" placeholder="contoso.onmicrosoft.com">
      <p><button class="primary">Create onboarding link</button></p></form>` });
}));

app.post('/standalone/new', wrap(async (req, res) => {
  const tenant = String(req.body.tenant || '').trim();
  if (tenant && !/^[a-z0-9.-]+$|^[0-9a-f-]{36}$/i.test(tenant)) return back(res, '/standalone/new', 'That does not look like a tenant domain or ID.', 'err');
  const t = await sign({ k: 'sa-invite', hint: tenant || null, by: req.user }, 7 * 24 * 3600);
  const link = `${cfg.publicBaseUrl}/standalone/start?t=${encodeURIComponent(t)}`;
  await page(req, res, { title: 'Onboarding link', active: 'clients', body: `<p class="small"><a href="/clients">← Clients</a></p>
    <h1>Onboarding link ready</h1><p class="sub">Valid for 7 days. Whoever opens it must be a Global Administrator of the client's tenant.</p>
    <div class="panel"><label>If you have Global Admin access to the tenant yourself</label>
      <p><a class="btn primary" href="${esc(link)}" target="_blank" rel="noopener">Sign in to the tenant now</a> <span class="small muted">Opens in a new tab. Use a private window if you are signed in to your own tenant.</span></p>
      <label>Or send this link to the client's admin</label><input class="copy mono" type="text" readonly value="${esc(link)}" onclick="this.select()">
      <p class="small muted">The client sees two Microsoft sign-in screens: one to approve read-only access for your scan app, and one to finish setup. The client appears on the Clients page when they are done.</p></div>` });
}));

const publicError = async (res, msg) => res.status(400).send(publicPage({ title: 'Something went wrong', company: ((await mspSettings()).msp || {}).companyName, body: `<h1>Something went wrong</h1><p>${esc(msg)}</p>` }));

app.get('/standalone/start', wrap(async (req, res) => {
  let p; try { p = await verify(req.query.t); if (p.k !== 'sa-invite') throw new Error('This link is not valid.'); } catch (e) { return publicError(res, e.message); }
  res.redirect(ms.standaloneAdminConsentUrl(req.query.t, p.hint));
}));

app.get('/standalone/consented', wrap(async (req, res) => {
  let p; try { p = await verify(req.query.state); } catch (e) { return publicError(res, e.message); }
  if (req.query.error || req.query.admin_consent !== 'True') return publicError(res, `Access was not approved${req.query.error_description ? `: ${req.query.error_description}` : '.'}`);
  const tenant = String(req.query.tenant || '');
  if (!/^[0-9a-f-]{36}$/i.test(tenant)) return publicError(res, 'Microsoft did not return the tenant.');
  const st = await sign({ k: 'sa-roles', by: p.by, tenant }, 1800);
  res.redirect(ms.standaloneAuthorizeUrl(tenant, st));
}));

app.get('/standalone/callback', wrap(async (req, res) => {
  let p; try { p = await verify(req.query.state); if (p.k !== 'sa-roles') throw new Error('This link is not valid.'); } catch (e) { return publicError(res, e.message); }
  if (req.query.error) return publicError(res, req.query.error_description || req.query.error);
  let r; try { r = await ms.standaloneFinish(p.tenant, String(req.query.code || '')); } catch (e) { return publicError(res, e.message); }
  const cur = await store.upsertClient(r.tenantId, {
    name: r.name, mode: 'Standalone', initialDomain: r.initialDomain, status: 'Onboarded', onboardedUtc: new Date().toISOString(),
    onboardedBy: `${p.by} (approved by ${r.admin})`, rolesAssigned: r.assigned.join(', '), lastError: '',
  });
  await clientsLib.queueScan(cur, 'onboarding', p.by, cfg.firstScanDelaySeconds);
  const s = await mspSettings();
  res.send(publicPage({ title: 'Done', company: s.msp && s.msp.companyName, body: `<h1>Thank you, setup is complete</h1>
    <p>${esc(r.name)} is connected. Read-only access was approved and the scan app was given these roles: ${esc(r.assigned.join(', '))}.</p>
    <p class="muted">You can close this window. To remove access later, delete the scan app from Enterprise applications in the Microsoft Entra admin center.</p>` }));
}));

// ---------- Activity ----------
app.get('/activity', wrap(async (req, res) => {
  const runs = await store.listRuns(150);
  let depth = 0; try { depth = await store.queueDepth(); } catch { /* ignore */ }
  const rows = runs.map((r) => `<tr><td style="white-space:nowrap">${fmtDateTime(r.startedUtc)}</td><td><a href="/clients/${esc(r.tenantId)}">${esc(r.name)}</a></td><td>${esc(r.type)} · ${esc(r.trigger)}</td><td class="small">${esc(r.requestedBy || '')}</td><td>${status(r.status)}</td><td class="num">${r.seconds ? `${Math.round(r.seconds / 60)} min` : ''}</td><td class="num">${r.score ?? ''}</td><td class="small">${esc(r.detail || '')}</td></tr>`).join('');
  await page(req, res, { title: 'Activity', active: 'activity', body: `<h1>Activity</h1><p class="sub">${depth} request(s) waiting. Scans run a few at a time; a failed scan is retried once after 15 minutes.</p>
    <div class="wrap"><table><thead><tr><th>Started</th><th>Client</th><th>Type</th><th>Requested by</th><th>Status</th><th>Took</th><th>Score</th><th>Detail</th></tr></thead><tbody>${rows || '<tr><td colspan="8" class="muted">No scans yet.</td></tr>'}</tbody></table></div>` });
}));

// ---------- Setup ----------
app.get('/setup', wrap(async (req, res) => {
  const chk = async (fn) => { try { return await fn(); } catch (e) { return { err: e.message }; } };
  const [storageOk, partnerSecret, partnerRt, saSecret, saCert, signKey, partner, clients] = await Promise.all([
    chk(async () => { await store.listClients(); return true; }),
    chk(() => getSecret(cfg.secretNames.partnerAppSecret)), chk(() => getSecret(cfg.secretNames.partnerRefreshToken, { fresh: true })),
    chk(() => getSecret(cfg.secretNames.standaloneAppSecret)), chk(() => getSecret(cfg.secretNames.standaloneCert)), chk(() => getSecret(cfg.secretNames.signingKey)),
    chk(() => store.getJson('config/partner.json')), chk(() => store.listClients()),
  ]);
  const ok = (v) => v && !v.err;
  const line = (state, title, detail, action = '') => `<div class="check"><span class="dot ${state}"></span><div style="flex:1"><b>${title}</b><div class="small muted">${detail}</div></div><div>${action}</div></div>`;
  const gdapCount = Array.isArray(clients) ? clients.filter((c) => c.mode === 'GDAP').length : 0;
  const body = `<h1>Setup</h1><p class="sub">The deploy script created the Azure resources and both app registrations. Two sign-ins finish setup.</p>
    <div class="panel">
      ${line(storageOk === true ? 'ok' : 'no', 'Storage', storageOk === true ? 'Reachable.' : esc(storageOk.err))}
      ${line(ok(partnerSecret) && partnerSecret ? 'ok' : 'no', 'Partner scan app', cfg.partnerAppId ? `App ${esc(cfg.partnerAppId)}${partnerSecret ? ', secret in Key Vault.' : ', secret missing.'}` : 'Not configured. Run the deploy script again.')}
      ${line(ok(partnerRt) && partnerRt ? 'ok' : 'mid', 'Scan service account', partnerRt && ok(partnerRt) ? `Connected${partner && partner.account ? ` as ${esc(partner.account)} on ${fmtDate(partner.connectedUtc)}` : ''}.` : 'Not connected. Sign in as the dedicated service account that is in your GDAP security group, not your own account.', `<a class="btn ${partnerRt ? '' : 'primary'}" href="/auth/partner/start">${partnerRt ? 'Reconnect' : 'Connect'}</a>`)}
      ${line(gdapCount ? 'ok' : 'mid', 'GDAP clients', gdapCount ? `${gdapCount} clients loaded from Partner Center. The list refreshes nightly.` : 'Not loaded yet. Connect the service account, then refresh.', partnerRt ? postButton(res, '/clients/sync', 'Refresh now', '') : '')}
      ${(() => { const miss = [!(ok(saCert) && saCert) && 'certificate', !(ok(saSecret) && saSecret) && 'secret'].filter(Boolean); return line(miss.length ? 'no' : 'ok', 'Standalone app', cfg.standaloneAppId ? `App ${esc(cfg.standaloneAppId)}. ${miss.length ? `Missing from Key Vault: ${miss.join(' and ')}. Run the deploy script again.` : 'Certificate and secret in Key Vault.'}` : 'Not configured.', '<a class="btn" href="/standalone/new">Add a standalone client</a>'); })()}
      ${line(ok(signKey) && signKey ? 'ok' : 'no', 'Link signing key', signKey ? 'Present.' : 'Missing. Onboarding links cannot be created.')}
    </div>
    <h2>How scans run</h2><p>Onboarding a client queues its first scan. Every night the app refreshes the GDAP list and queues the ${cfg.nightlyCount} clients whose last scan is oldest. The scan job takes at most the number of scans you chose at deploy time at once (default 3).</p>`;
  await page(req, res, { title: 'Setup', active: 'setup', body });
}));

app.get('/auth/partner/start', wrap(async (req, res) => {
  const st = await sign({ k: 'partner', by: req.user }, 900);
  res.redirect(ms.partnerAuthorizeUrl(st));
}));

app.get('/auth/partner/callback', wrap(async (req, res) => {
  try {
    const p = await verify(req.query.state); if (p.k !== 'partner') throw new Error('Invalid state.');
    if (req.query.error) throw new Error(req.query.error_description || req.query.error);
    const r = await ms.partnerRedeemCode(String(req.query.code || ''));
    await store.putBlob('config/partner.json', { account: r.account, connectedUtc: new Date().toISOString(), connectedBy: req.user }, 'application/json');
    let msg = `Scan service account connected as ${r.account}.`;
    try { const s = await clientsLib.syncGdapClients(); msg += ` ${s.total} GDAP clients loaded.`; } catch (e) { msg += ` Loading GDAP clients failed: ${e.message}`; }
    back(res, '/setup', msg);
  } catch (e) { back(res, '/setup', `Could not connect: ${e.message}`, 'err'); }
}));

// ---------- Settings ----------
app.get('/settings', wrap(async (req, res) => {
  const s = await mspSettings();
  const m = s.msp || {}; const t = s.thresholds || {}; const pa = s.privilegedAccess || {};
  const v = (x, d = '') => esc(x ?? d);
  const list = (a) => esc((a || []).join(', '));
  const num = (name, label, val, def) => `<div><label>${label}</label><input type="number" name="${name}" value="${v(val, def)}" min="0"></div>`;
  await page(req, res, { title: 'Settings', active: 'settings', body: `<h1>Settings</h1><p class="sub">Used by every scan and report from now on. Re-scan a client to apply them to its score.</p>
    <form method="post" action="/settings" class="panel">${csrf(res)}
      <h3>Report branding</h3>
      <label>Company name</label><input class="field" type="text" name="companyName" value="${v(m.companyName)}">
      <label>Contact <small>shown on the report cover</small></label><input class="field" type="text" name="contact" value="${v(m.contact)}">
      <div class="row"><div><label>Main color <small>hex</small></label><input type="text" name="reportColor" value="${v(m.reportColor, '1F4E79')}" maxlength="7"></div>
      <div><label>Accent color</label><input type="text" name="accentColor" value="${v(m.accentColor, '2E75B6')}" maxlength="7"></div></div>
      <h3>Who counts as your team</h3>
      <label>Technician email domains <small>comma separated; their changes are marked MSP in history</small></label><input class="field" type="text" name="technicianDomains" value="${list(m.technicianDomains)}">
      <label>Individual technician accounts <small>optional</small></label><input class="field" type="text" name="technicianAccounts" value="${list(m.technicianAccounts)}">
      <label>Break-glass accounts <small>excluded from daily-use and sign-in findings</small></label><input class="field" type="text" name="breakGlassAccounts" value="${list(pa.breakGlassAccounts)}">
      <h3>Thresholds</h3>
      <div class="row">${num('simulationDays', 'Policy in test mode (days)', t.simulationDays, 30)}${num('staleAdminDays', 'Admin inactive (days)', t.staleAdminDays, 90)}${num('staleGuestDays', 'Guest inactive (days)', t.staleGuestDays, 90)}${num('inactiveSiteDays', 'Site inactive (days)', t.inactiveSiteDays, 180)}</div>
      <div class="row">${num('minGlobalAdmins', 'Global Admins, minimum', t.minGlobalAdmins, 2)}${num('maxGlobalAdmins', 'Global Admins, maximum', t.maxGlobalAdmins, 4)}${num('maxRoleGroupMembers', 'Sensitive role group, max members', t.maxRoleGroupMembers, 5)}</div>
      <p><button class="primary">Save settings</button></p></form>` });
}));

app.post('/settings', wrap(async (req, res) => {
  const b = req.body;
  const split = (x) => String(x || '').split(',').map((s) => s.trim()).filter(Boolean);
  const hex = (x, d) => (/^#?[0-9a-f]{6}$/i.test(String(x || '').trim()) ? String(x).trim().replace('#', '').toUpperCase() : d);
  const int = (x, d) => (Number.isFinite(parseInt(x, 10)) && parseInt(x, 10) >= 0 ? parseInt(x, 10) : d);
  const cur = (await store.getJson('config/settings.json')) || {};
  const next = {
    ...cur,
    msp: { ...(cur.msp || {}), companyName: String(b.companyName || '').trim(), contact: String(b.contact || '').trim(), reportColor: hex(b.reportColor, '1F4E79'), accentColor: hex(b.accentColor, '2E75B6'), technicianDomains: split(b.technicianDomains), technicianAccounts: split(b.technicianAccounts) },
    privilegedAccess: { ...(cur.privilegedAccess || {}), breakGlassAccounts: split(b.breakGlassAccounts) },
    thresholds: { ...(cur.thresholds || {}), simulationDays: int(b.simulationDays, 30), staleAdminDays: int(b.staleAdminDays, 90), staleGuestDays: int(b.staleGuestDays, 90), inactiveSiteDays: int(b.inactiveSiteDays, 180), minGlobalAdmins: int(b.minGlobalAdmins, 2), maxGlobalAdmins: int(b.maxGlobalAdmins, 4), maxRoleGroupMembers: int(b.maxRoleGroupMembers, 5) },
  };
  await store.putBlob('config/settings.json', next, 'application/json');
  settingsCache.at = 0;
  back(res, '/settings', 'Settings saved.');
}));

// ---------- errors ----------
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).send(layout({ title: 'Error', user: req.user, body: `<h1>Something went wrong</h1><p class="sub">${esc(err.message)}</p><p><a href="javascript:history.back()">Go back</a></p>` }));
});

if (require.main === module) {
  store.ensure().catch((e) => console.error('Storage check failed:', e.message)).finally(() => app.listen(cfg.port, () => console.log(`Listening on ${cfg.port}`)));
}
module.exports = app;
