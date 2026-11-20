'use strict';
// Runs the read-only review toolkit (scripts/) for one customer on this computer and imports the result.
// Only two scripts can be started: Test-ReviewAccess.ps1 (access check) and Start-PurviewReview.ps1 (collection).
// Both use only Get-* style calls (see scripts/PurviewReview.Common.psm1); nothing here writes to a tenant.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pack } = require('./exportpack');
const pkgLib = require('./package');
const { httpError } = require('./store');

const SCRIPTS = path.resolve(__dirname, '..', '..', 'scripts');
const PWSH = process.env.PWSH_PATH || 'pwsh';
const MODULE_DIR = process.env.PURVIEW_REVIEW_MODULES
  || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'PurviewReview', 'Modules');
const ACCESS = require('../../scripts/access-catalog.json');
const WORKLOADS = new Set(['Graph', 'Exchange', 'SharePoint', 'Purview']);
const UPN = /^[A-Za-z0-9._%+'#-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const SPO = /^https:\/\/[A-Za-z0-9-]+-admin\.sharepoint\.(com|us|de|cn)\/?$/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const DEVICE = /(https:\/\/(?:microsoft\.com\/devicelogin|login\.microsoft\.com\/device|aka\.ms\/devicelogin)\S*)[\s\S]*?code\s+([A-Z0-9-]{6,})/i;
const PRELUDE = '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $ProgressPreference = "SilentlyContinue"; ';
const MAX_LINES = 20000;

const label = (name) => (String(name).replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'Customer');

function pwshEnv(extra) {
  const env = { ...process.env, ...extra };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PSMODULEPATH') || 'PSModulePath';
  const parts = (env[key] || '').split(path.delimiter).filter(Boolean).filter((p) => p.toLowerCase() !== MODULE_DIR.toLowerCase());
  env[key] = [MODULE_DIR, ...parts].join(path.delimiter);
  return env;
}

// Builds the validated script name and arguments. Anything not listed here is rejected.
// Newest access check result (access-preflight.json) under runs/access.
function latestPreflight(accessDir) {
  if (!fs.existsSync(accessDir)) return null;
  const hits = fs.readdirSync(accessDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^AccessPreflight-[\w-]+$/.test(d.name) && fs.existsSync(path.join(accessDir, d.name, 'access-preflight.json')))
    .map((d) => ({ file: path.join(accessDir, d.name, 'access-preflight.json'), t: fs.statSync(path.join(accessDir, d.name)).mtimeMs })).sort((x, y) => y.t - x.t);
  return hits.length ? hits[0].file : null;
}

// Access check results grouped by the role that would need to collect each gap.
function accessSummary(accessDir) {
  const file = latestPreflight(accessDir);
  if (!file) return null;
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  const bundleTitle = new Map(ACCESS.roleBundles.map((b) => [b.id, b.title]));
  const checks = (Array.isArray(j.Checks) ? j.Checks : [j.Checks].filter(Boolean)).map((c) => ({ id: c.Id, title: c.Title, workload: c.Workload, status: c.Status, reason: c.Reason || '', requestFrom: c.RequestFrom || bundleTitle.get(c.Bundle) || '', bundle: c.Bundle || '', findings: c.PhcFindings || '' }));
  const groups = new Map();
  for (const c of checks.filter((x) => x.status !== 'Ready')) {
    const k = c.requestFrom || 'Unspecified';
    if (!groups.has(k)) groups.set(k, { role: k, bundle: c.bundle, checks: [] });
    groups.get(k).checks.push(c);
  }
  return { runAt: j.RunAt, account: j.Accounts && (j.Accounts.Graph || Object.values(j.Accounts)[0]) || '', directoryRoles: [].concat(j.DirectoryRoles || []), summary: j.Summary || {}, gaps: [...groups.values()], ready: checks.filter((x) => x.status === 'Ready').length, total: checks.length };
}

function buildRequest(customer, p, outRoot) {
  const a = { TenantLabel: label(customer.name), OutputRoot: outRoot };
  const text = (v, name, max) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || v.length > max || /[\u0000-\u001f]/.test(v)) throw httpError(400, `${name} is not valid.`);
    return v;
  };
  const by = text(p.requestedBy, 'Requested by', 200); if (by) a.RequestedBy = by;
  const ret = text(p.returnInstructions, 'Return instructions', 500); if (ret) a.ReturnInstructions = ret;
  if (p.includeOptional === true) a.IncludeOptional = true;
  if (p.combined === true) a.Combined = true;
  if (p.adminUpn) { if (typeof p.adminUpn !== 'string' || !UPN.test(p.adminUpn)) throw httpError(400, 'Administrator sign-in name is not valid.'); a.AdminUpn = p.adminUpn; }
  const spo = p.spoUrl || customer.spoAdminUrl;
  if (spo) { if (typeof spo !== 'string' || !SPO.test(spo)) throw httpError(400, 'SharePoint admin URL is not in the expected format.'); a.SharePointAdminUrl = spo; }
  const pick = (list, known, what) => {
    if (!Array.isArray(list) || !list.length) throw httpError(400, `Choose at least one ${what}.`);
    if (list.some((x) => typeof x !== 'string' || !known.has(x))) throw httpError(400, `Unknown ${what}.`);
    return [...new Set(list)];
  };
  if (p.source === 'all') a.All = true;
  else if (p.source === 'preflight') {
    a.PreflightPath = latestPreflight(path.join(path.dirname(outRoot), 'access'));
    if (!a.PreflightPath) throw httpError(409, 'Run the access check first.');
  }
  else if (p.source === 'bundles') a.Bundle = pick(p.bundles, new Set(ACCESS.roleBundles.map((b) => b.id)), 'role');
  else if (p.source === 'checks') a.CheckId = pick(p.checks, new Set(ACCESS.checks.map((c) => c.id)), 'check');
  else throw httpError(400, 'Choose what to request.');
  return { script: 'New-ReadOnlyReviewRequest.ps1', args: a, env: {} };
}

// Request package folders (RR-*) under a run folder; the KEEP-LOCAL lookup folders are never listed.
function listRequests(runDir) {
  if (!fs.existsSync(runDir)) return [];
  return fs.readdirSync(runDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^RR-[A-Za-z0-9._-]+$/.test(d.name) && !/KEEP-LOCAL$/i.test(d.name) && fs.existsSync(path.join(runDir, d.name, 'Invoke-ReadOnlyReviewRequest.ps1')))
    .map((d) => {
      const dir = path.join(runDir, d.name);
      const readme = fs.existsSync(path.join(dir, 'README.md')) ? fs.readFileSync(path.join(dir, 'README.md'), 'utf8') : '';
      const sha = fs.existsSync(path.join(dir, 'SHA256.txt')) ? fs.readFileSync(path.join(dir, 'SHA256.txt'), 'utf8').trim().split(/\s+/)[0] : '';
      return { name: d.name, role: (/^# .*?:\s*(.+)$/m.exec(readme) || [])[1] || '', sha256: sha, createdAt: fs.statSync(dir).mtime.toISOString() };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function build(kind, customer, p, outRoot) {
  if (kind === 'requests') return buildRequest(customer, p, outRoot);
  const a = { TenantLabel: label(customer.name), OutputRoot: outRoot };
  const mode = process.env.PLATFORM_HOSTED === '1' ? 'devicecode' : ['browser', 'wam', 'devicecode'].includes(p.signIn) ? p.signIn : 'browser';
  const env = mode === 'wam' ? {} : { PURVIEW_REVIEW_SIGNIN: mode === 'devicecode' ? 'DeviceCode' : 'Browser' };
  if (p.appOnly === true) {
    const appId = (customer.collectorApp && customer.collectorApp.appId) || process.env.PLATFORM_COLLECTOR_APP_ID, thumb = process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT;
    const pfx = process.env.PLATFORM_COLLECTOR_PFX_B64, pfxPw = process.env.PLATFORM_COLLECTOR_PFX_PASSWORD;
    if (!appId || !(thumb || (pfx && pfxPw))) throw httpError(409, 'App-only collection is not configured on this server (collector app ID and certificate).');
    if (!customer.collector) throw httpError(409, 'Connect the tenant first: consent has not been recorded for this customer.');
    const domain = primaryDomain(customer);
    if (!domain) throw httpError(409, 'Set the customer primary domain in Settings; Exchange and Purview need it for app-only sign-in.');
    if (thumb && !/^[A-Fa-f0-9]{40}$/.test(thumb)) throw httpError(500, 'Collector certificate thumbprint is not valid.');
    Object.keys(env).forEach((k) => delete env[k]);
    Object.assign(env, { PURVIEW_REVIEW_APPID: appId, PURVIEW_REVIEW_TENANTID: customer.tenantId, PURVIEW_REVIEW_DOMAIN: domain });
    if (pfx && pfxPw) Object.assign(env, { PURVIEW_REVIEW_CERT_PFX_B64: pfx, PURVIEW_REVIEW_CERT_PFX_PASSWORD: pfxPw });
    else env.PURVIEW_REVIEW_CERT_THUMBPRINT = thumb;
  }
  if (kind === 'scoped') {
    // Collects only what the signed-in account can read; the script takes no workload, SharePoint or device-code options.
    if (p.upn) { if (!UPN.test(p.upn)) throw httpError(400, 'Account is not a valid sign-in name.'); a.UserPrincipalName = p.upn; }
    if (p.skipExchange === true) a.SkipExchange = true;
    if (p.activityExplorer === true) { a.IncludeActivityExplorer = true; const d = Number(p.activityDays || 7); a.ActivityExplorerDays = Number.isInteger(d) && d >= 1 && d <= 30 ? d : 7; }
    return { script: 'Start-PurviewReview-AccessScoped.ps1', args: a, env };
  }
  if (mode === 'devicecode' && p.appOnly !== true) a.UseDeviceCode = true;
  if (p.workloads !== undefined) {
    if (!Array.isArray(p.workloads) || p.workloads.some((w) => !WORKLOADS.has(w))) throw httpError(400, 'Unknown workload.');
    if (p.workloads.length) a[kind === 'access' ? 'Workload' : 'Phase'] = [...new Set(p.workloads)];
  }
  if (p.upn) { if (!UPN.test(p.upn)) throw httpError(400, 'Account is not a valid sign-in name.'); a.UserPrincipalName = p.upn; }
  const spo = p.spoUrl || customer.spoAdminUrl;
  if (spo) { if (!SPO.test(spo)) throw httpError(400, 'SharePoint admin URL is not in the expected format.'); a.SharePointAdminUrl = spo; }
  if (kind === 'access') {
    if (p.probe === true) a.Probe = true;
    return { script: 'Test-ReviewAccess.ps1', args: a, env };
  }
  // Full detail by default; a caller can switch an extra off with an explicit false.
  for (const [k, sw] of [['mailboxInventory', 'IncludeMailboxInventory'], ['siteInventory', 'IncludeSiteInventory']]) if (p[k] !== false) a[sw] = true;
  if (p.activityExplorer !== false) { a.IncludeActivityExplorer = true; const d = Number(p.activityDays || 7); a.ActivityExplorerDays = Number.isInteger(d) && d >= 1 && d <= 30 ? d : 7; }
  return { script: 'Start-PurviewReview.ps1', args: a, env };
}

// Newest export folder (has manifest.csv) under the run folder.
function latestExport(outRoot) {
  if (!fs.existsSync(outRoot)) return null;
  const dirs = fs.readdirSync(outRoot, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(outRoot, d.name, 'manifest.csv')))
    .map((d) => ({ d: path.join(outRoot, d.name), t: fs.statSync(path.join(outRoot, d.name)).mtimeMs })).sort((x, y) => y.t - x.t);
  return dirs.length ? dirs[0].d : null;
}

const ARM = 'https://management.azure.com';
const ARM_API = '2024-03-01';
const STALE_MS = 5 * 60 * 1000;

// Hosted app-only collections run as their own Container Apps Job execution (same image, see jobrunner.js).
function jobConfig(env = process.env) {
  const sub = env.AZURE_SUBSCRIPTION_ID, rg = env.PLATFORM_JOB_RG, name = env.PLATFORM_JOB_NAME;
  return sub && rg && name ? { sub, rg, name, base: `/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.App/jobs/${name}` } : null;
}

class Runner {
  constructor(store, opts = {}) { this.store = store; this.jobs = new Map(); this.jobCfg = 'jobCfg' in opts ? opts.jobCfg : jobConfig(); this.armFn = opts.arm || null; }

  async arm(method, p, body) {
    if (this.armFn) return this.armFn(method, p, body);
    if (!this.cred) { const { DefaultAzureCredential } = require('@azure/identity'); this.cred = new DefaultAzureCredential(); }
    const tok = await this.cred.getToken(`${ARM}/.default`);
    const r = await fetch(ARM + p, { method, headers: { authorization: `Bearer ${tok.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    if (!r.ok) throw httpError(502, `Azure request failed (${r.status}): ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  }

  async startRemote(customer, kind, params) {
    build(kind, customer, params, os.tmpdir());
    const c = this.jobCfg;
    const def = await this.arm('GET', `${c.base}?api-version=${ARM_API}`);
    const base = def.properties.template.containers[0];
    const id = crypto.randomBytes(6).toString('hex');
    const startedAt = new Date().toISOString();
    const rec = { id, customerId: customer.id, customerName: customer.name, kind, title: 'Collection', status: 'running', startedAt, updatedAt: startedAt, endedAt: null, exitCode: null, signIn: null, imported: null, remote: true, lines: [{ s: 'out', text: 'Collection job queued. It starts in about 30 seconds.' }] };
    await this.store.putJob(rec);
    const container = { ...base, env: [...(base.env || []).filter((e) => e.name !== 'PRV_JOB'), { name: 'PRV_JOB', value: JSON.stringify({ id, customerId: customer.id, kind, params }) }] };
    try {
      const ex = await this.arm('POST', `${c.base}/start?api-version=${ARM_API}`, { containers: [container] });
      await this.store._put(`jobs/${id}.meta.json`, { executionName: ex.name || null });
    } catch (e) {
      rec.status = 'failed'; rec.endedAt = new Date().toISOString(); rec.lines.push({ s: 'err', text: e.message });
      await this.store.putJob(rec);
      throw e;
    }
    return this.pubRemote(rec, 0);
  }

  async remoteRecord(id) {
    const rec = await this.store.getJob(id);
    if (!rec) throw httpError(404, 'Job not found.');
    if (rec.status === 'running' && Date.now() - Date.parse(rec.updatedAt || rec.startedAt) > STALE_MS) {
      rec.status = 'failed'; rec.endedAt = new Date().toISOString();
      rec.lines.push({ s: 'err', text: 'The collection job stopped reporting progress. Check the job execution in Azure if this repeats.' });
      await this.store.putJob(rec);
    }
    return rec;
  }

  pubRemote(rec, since) {
    return { id: rec.id, customerId: rec.customerId, kind: rec.kind, title: rec.title, status: rec.status, startedAt: rec.startedAt, endedAt: rec.endedAt, exitCode: rec.exitCode, signIn: rec.signIn, imported: rec.imported, total: rec.lines.length, lines: rec.lines.slice(Number(since) || 0) };
  }

  async start(customer, kind, params, opts = {}) {
    if (!['access', 'collect', 'scoped', 'requests'].includes(kind)) throw httpError(400, 'Unknown action.');
    if (this.jobCfg && !opts.local && kind === 'collect' && (params || {}).appOnly === true) return this.startRemote(customer, kind, params || {});
    // Building request packages needs no sign-in, so it never waits for a sign-in run.
    const busy = kind === 'requests' ? null : [...this.jobs.values()].find((j) => j.status === 'running' && j.kind !== 'requests');
    if (busy) {
      const e = httpError(409, `"${busy.title}" for ${busy.customerName} is still running. Wait for it to finish, or cancel it, before starting another sign-in.`);
      e.job = { id: busy.id, customerId: busy.customerId, customerName: busy.customerName, title: busy.title, startedAt: busy.startedAt };
      throw e;
    }
    const runDir = path.join(this.store.dir(customer.id), 'runs', kind);
    fs.mkdirSync(runDir, { recursive: true });
    const spec = build(kind, customer, params || {}, runDir);
    const env = pwshEnv({ ...spec.env, PRV_SCRIPT: path.join(SCRIPTS, spec.script), PRV_ARGS: JSON.stringify(spec.args) });
    const job = {
      id: opts.id || crypto.randomBytes(6).toString('hex'), customerId: customer.id, customerName: customer.name, kind,
      title: { access: 'Access check', collect: 'Collection', requests: 'Review request package', scoped: 'Access-scoped collection' }[kind], status: 'running', startedAt: new Date().toISOString(), endedAt: null,
      exitCode: null, signIn: null, lines: [], imported: null, runDir,
    };
    this.jobs.set(job.id, job);
    const child = spawn(PWSH, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', PRELUDE + '$a = $env:PRV_ARGS | ConvertFrom-Json -AsHashtable; & $env:PRV_SCRIPT @a'], { cwd: SCRIPTS, env, windowsHide: false });
    job.child = child;
    child.stdin.end();
    for (const s of ['stdout', 'stderr']) {
      let buf = ''; child[s].setEncoding('utf8');
      child[s].on('data', (c) => { buf += c; const parts = buf.split(/\r?\n/); buf = parts.pop(); for (const l of parts) this.line(job, l, s); });
      child[s].on('end', () => { if (buf) this.line(job, buf, s); });
    }
    child.on('error', (e) => { this.line(job, `Could not start ${PWSH}: ${e.message}. Install PowerShell 7.2 or later.`, 'stderr');     this.finish(job, -1).catch(() => {}); });
        child.on('close', (code) => { this.finish(job, code).catch(() => {}); });
    return this.pub(job, 0);
  }

  line(job, raw, stream) {
    const text = raw.replace(ANSI, '');
    if (job.lines.length < MAX_LINES) job.lines.push({ s: stream === 'stderr' ? 'err' : 'out', text });
    const m = DEVICE.exec(job.lines.slice(-4).map((l) => l.text).join(' '));
    if (m && (!job.signIn || job.signIn.code !== m[2])) job.signIn = { url: m[1].replace(/[.,;)]+$/, ''), code: m[2] };
  }

  async finish(job, code) {
    try { await this.finishInner(job, code); } finally { job.finished = true; }
  }

  async finishInner(job, code) {
    if (job.status !== 'running') return;
    job.exitCode = code; job.signIn = null; job.endedAt = new Date().toISOString();
    job.status = job.cancelled ? 'cancelled' : code === 0 ? 'succeeded' : 'failed';
    if (['collect', 'scoped'].includes(job.kind) && job.status !== 'cancelled') {
      try { job.imported = await this.importRun(job); if (job.status === 'failed' && job.imported.some((r) => r.ok)) job.status = 'partial'; if (this.onImported && job.imported.some((r) => r.ok)) await this.onImported(job.customerId); }
      catch (e) { this.line(job, `Import failed: ${e.message}`, 'stderr'); }
      if (job.status === 'succeeded') {
        const m = job.lines.map((l) => /Manifest saved \(Failed=(\d+), Skipped=(\d+)/.exec(l.text || '')).filter(Boolean).pop();
        const failed = m ? Number(m[1]) : 0, skipped = m ? Number(m[2]) : 0;
        if (failed || skipped || job.imported?.some((r) => !r.ok)) {
          job.status = 'partial';
          this.line(job, `Collection finished with gaps: ${failed} failed and ${skipped} skipped items. Review the warnings above. Skipped items are usually features the customer does not license or the collector cannot read; failures need a look.`, 'stderr');
        }
      }
    }
  }

  // Turns the newest export folder into per-area packages for this customer; nothing is kept outside the data folder.
  async importRun(job) {
    const dir = latestExport(job.runDir);
    if (!dir) { this.line(job, 'No export folder was produced, so nothing was imported.', 'stderr'); return []; }
    const customer = await this.store.getCustomer(job.customerId);
    const results = [];
    for (const p of pack(dir, { tenantId: customer.tenantId })) {
      const errors = pkgLib.validate(p);
      if (errors.length) { results.push({ ok: false, area: p.area, errors }); continue; }
      try { await this.store.addPackage(customer.id, pkgLib.normalise(p)); results.push({ ok: true, area: p.area, datasets: p.datasets.length }); }
      catch (e) { results.push({ ok: false, area: p.area, errors: [e.message] }); }
    }
    for (const r of results) this.line(job, r.ok ? `Imported ${r.area}: ${r.datasets} data sets.` : `Not imported ${r.area}: ${r.errors.join(' ')}`, r.ok ? 'stdout' : 'stderr');
    return results;
  }

  async cancel(id) {
    const job = this.jobs.get(id);
    if (!job) {
      const rec = await this.remoteRecord(id);
      if (rec.status !== 'running') return this.pubRemote(rec, 0);
      const meta = (await this.store._get(`jobs/${id}.meta.json`)) || {};
      if (meta.executionName && this.jobCfg) await this.arm('POST', `${this.jobCfg.base}/stop/${meta.executionName}?api-version=${ARM_API}`);
      rec.status = 'cancelled'; rec.endedAt = new Date().toISOString(); rec.lines.push({ s: 'err', text: 'Cancelled.' });
      await this.store.putJob(rec);
      return this.pubRemote(rec, 0);
    }
    if (job.status !== 'running' || !job.child) return this.pub(job, 0);
    job.cancelled = true;
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(job.child.pid), '/T', '/F'], { windowsHide: true });
    else job.child.kill('SIGTERM');
    return this.pub(job, 0);
  }

  async get(id, since) {
    const job = this.jobs.get(id);
    if (job) return this.pub(job, since);
    const rec = await this.remoteRecord(id);
    if (rec.status !== 'running' && rec.imported && rec.imported.some((r) => r.ok) && this.onImported) {
      const meta = (await this.store._get(`jobs/${id}.meta.json`)) || {};
      if (!meta.recorded) { await this.store._put(`jobs/${id}.meta.json`, { ...meta, recorded: true }); await this.onImported(rec.customerId); }
    }
    return this.pubRemote(rec, since);
  }
  async list(customerId) {
    const local = [...this.jobs.values()].filter((j) => j.customerId === customerId).map((j) => this.pub(j, j.lines.length)).reverse();
    if (!this.jobCfg) return local;
    const remote = (await this.store.listJobs(customerId)).map((r) => this.pubRemote(r, r.lines.length));
    return [...local, ...remote].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  pub(job, since) {
    return { id: job.id, customerId: job.customerId, kind: job.kind, title: job.title, status: job.status, startedAt: job.startedAt, endedAt: job.endedAt, exitCode: job.exitCode, signIn: job.signIn, imported: job.imported, total: job.lines.length, lines: job.lines.slice(Number(since) || 0) };
  }
}

function primaryDomain(c) {
  return c.primaryDomain || '';
}

module.exports = { primaryDomain, jobConfig, Runner, build, label, latestExport, listRequests, accessSummary };
