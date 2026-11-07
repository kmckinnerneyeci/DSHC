#!/usr/bin/env node
// ToolkitVersion: 1.9
/*
  Purview Review local web UI server. Zero dependencies (Node 18+).

  Runs the existing read-only PowerShell scripts and Python tools on this computer and shows their progress,
  sign-in prompts and results in the browser. It does not talk to Microsoft 365 itself: every tenant call is
  made by the scripts in ../scripts, which keep their read-only allow lists.

  Safety:
    * Listens on 127.0.0.1 only and rejects other Host headers (DNS rebinding).
    * Every API call needs the random token printed at start-up (other local users / web pages cannot drive it).
    * Only the actions defined in ACTIONS can run; every parameter is validated; no shell is used.
    * File access is limited to the data folder (default %USERPROFILE%\PurviewReviewWorkspace, outside the repo).

  Usage: node server.js [--port 8765] [--data <folder>] [--no-open]
*/
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');

// ------------------------------------------------------------------ configuration
const argv = process.argv.slice(2);
const argValue = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def; };
const REPO = path.resolve(__dirname, '..');
const SCRIPTS = path.join(REPO, 'scripts');
const TOOLS = path.join(REPO, 'tools');
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.resolve(argValue('--data', process.env.PURVIEW_REVIEW_DATA || path.join(os.homedir(), 'PurviewReviewWorkspace')));
const DIRS = {
  preflight: path.join(DATA, 'AccessPreflight'),
  requests: path.join(DATA, 'ReviewRequests'),
  reviews: path.join(DATA, 'PurviewReviewOutput'),
  jobs: path.join(DATA, 'ui-jobs'),
};
const PWSH = process.env.PWSH_PATH || 'pwsh';
const TOKEN = crypto.randomBytes(24).toString('hex');
const REQUESTED_PORT = Number(argValue('--port', process.env.PURVIEW_REVIEW_UI_PORT || 8765));
const MODULES = [
  { name: 'ExchangeOnlineManagement', min: '3.4.0', for: 'Exchange Online and Microsoft Purview' },
  { name: 'Microsoft.Graph.Authentication', min: '2.0.0', for: 'Microsoft Graph (tenant, roles, licensing)' },
  { name: 'Microsoft.Online.SharePoint.PowerShell', min: '16.0.0', for: 'SharePoint Online (optional)' },
];
// Toolkit module folder outside OneDrive (OneDrive can rename Documents\PowerShell, hiding CurrentUser modules).
// Must match Get-ReviewModuleFolder in scripts\PurviewReview.Common.psm1.
const MODULE_DIR = process.env.PURVIEW_REVIEW_MODULES
  || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'PurviewReview', 'Modules');
function pwshEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PSMODULEPATH') || 'PSModulePath';
  const parts = (env[key] || '').split(path.delimiter).filter(Boolean).filter(p => p.toLowerCase() !== MODULE_DIR.toLowerCase());
  env[key] = [MODULE_DIR, ...parts].join(path.delimiter);
  return env;
}
for (const d of [...Object.values(DIRS), MODULE_DIR]) fs.mkdirSync(d, { recursive: true });
let port = REQUESTED_PORT;

// ------------------------------------------------------------------ catalog
function loadCatalog() {
  const raw = fs.readFileSync(path.join(SCRIPTS, 'access-catalog.json'), 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}
const catalog = loadCatalog();
const bundleIds = new Set(catalog.roleBundles.map(b => b.id));
const checkIds = new Set(catalog.checks.map(c => c.id));

// ------------------------------------------------------------------ validation
class BadRequest extends Error { constructor(m) { super(m); this.status = 400; } }
const RX = {
  label: /^[A-Za-z0-9-]{1,40}$/,
  upn: /^[A-Za-z0-9._%+'#-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/,
  spo: /^https:\/\/[A-Za-z0-9-]+-admin\.sharepoint\.(com|us|de|cn)\/?$/,
  folder: /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/,
};
function vText(v, name, { required = false, max = 200, rx } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw new BadRequest(`${name} is required`); return undefined; }
  if (typeof v !== 'string' || v.length > max) throw new BadRequest(`${name} is not valid`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v) || /^-/.test(v)) throw new BadRequest(`${name} contains characters that are not allowed`);
  if (rx && !rx.test(v)) throw new BadRequest(`${name} is not in the expected format`);
  return v;
}
const vBool = v => v === true;
function vList(v, allowed, name) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some(x => !allowed.has(x))) throw new BadRequest(`${name} contains an unknown value`);
  return [...new Set(v)];
}
function vInt(v, min, max, def) {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new BadRequest(`value must be ${min}-${max}`);
  return n;
}
function vSignIn(v) { return ['browser', 'wam', 'devicecode'].includes(v) ? v : 'browser'; }
function insideDir(dir, name) {
  vText(name, 'folder', { required: true, rx: RX.folder });
  const full = path.resolve(dir, name);
  if (path.dirname(full) !== path.resolve(dir) || !fs.existsSync(full)) throw new BadRequest('folder not found');
  return full;
}
function resolveData(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 400) throw new BadRequest('path required');
  const full = path.resolve(DATA, rel);
  if (!full.startsWith(DATA + path.sep)) throw new BadRequest('path is outside the data folder');
  return full;
}
const relData = p => path.relative(DATA, p).split(path.sep).join('/');

// ------------------------------------------------------------------ actions
const WORKLOADS = new Set(['Graph', 'Exchange', 'SharePoint', 'Purview']);
const signInEnv = mode => (mode === 'wam' ? {} : { PURVIEW_REVIEW_SIGNIN: mode === 'devicecode' ? 'DeviceCode' : 'Browser' });
const pwshJob = (script, args, env = {}) => ({ kind: 'pwsh', script: path.join(SCRIPTS, script), args, env });

const ACTIONS = {
  preflight: {
    title: 'Access preflight', connects: true,
    build(p) {
      const a = { TenantLabel: vText(p.tenantLabel, 'Tenant label', { required: true, rx: RX.label }), OutputRoot: DIRS.preflight };
      const w = vList(p.workloads, WORKLOADS, 'Workloads'); if (w.length) a.Workload = w;
      const upn = vText(p.upn, 'Account', { rx: RX.upn }); if (upn) a.UserPrincipalName = upn;
      const spo = vText(p.spoUrl, 'SharePoint admin URL', { rx: RX.spo }); if (spo) a.SharePointAdminUrl = spo;
      const by = vText(p.requestedBy, 'Requested by'); if (by) a.RequestedBy = by;
      const mode = vSignIn(p.signIn); if (mode === 'devicecode') a.UseDeviceCode = true;
      if (vBool(p.probe)) a.Probe = true;
      if (vBool(p.resolveRoles)) a.ResolveRoles = true;
      if (vBool(p.generateRequests)) a.GenerateRequests = true;
      return pwshJob('Test-ReviewAccess.ps1', a, signInEnv(mode));
    },
  },
  requests: {
    title: 'Generate read-only review requests', connects: false,
    build(p) {
      const a = { TenantLabel: vText(p.tenantLabel, 'Tenant label', { required: true, rx: RX.label }), OutputRoot: DIRS.requests };
      const by = vText(p.requestedBy, 'Requested by'); if (by) a.RequestedBy = by;
      const ret = vText(p.returnInstructions, 'Return instructions', { max: 500 }); if (ret) a.ReturnInstructions = ret;
      if (vBool(p.includeOptional)) a.IncludeOptional = true;
      if (p.source === 'preflight') {
        a.PreflightPath = path.join(insideDir(DIRS.preflight, p.preflight), 'access-preflight.json');
        if (!fs.existsSync(a.PreflightPath)) throw new BadRequest('that preflight has no results file');
      } else if (p.source === 'bundles') {
        a.Bundle = vList(p.bundles, bundleIds, 'Roles'); if (!a.Bundle.length) throw new BadRequest('choose at least one role');
      } else if (p.source === 'checks') {
        a.CheckId = vList(p.checks, checkIds, 'Checks'); if (!a.CheckId.length) throw new BadRequest('choose at least one check');
      } else if (p.source === 'all') a.All = true;
      else throw new BadRequest('choose what to request');
      return pwshJob('New-ReadOnlyReviewRequest.ps1', a);
    },
  },
  'review-scoped': {
    title: 'Access-scoped review (Purview and Exchange retention)', connects: true,
    build(p) {
      const a = { TenantLabel: vText(p.tenantLabel, 'Tenant label', { required: true, rx: RX.label }), OutputRoot: DIRS.reviews };
      const upn = vText(p.upn, 'Account', { rx: RX.upn }); if (upn) a.UserPrincipalName = upn;
      if (vBool(p.skipExchange)) a.SkipExchange = true;
      if (vBool(p.activityExplorer)) { a.IncludeActivityExplorer = true; a.ActivityExplorerDays = vInt(p.activityDays, 1, 30, 7); }
      return pwshJob('Start-PurviewReview-AccessScoped.ps1', a, signInEnv(vSignIn(p.signIn)));
    },
  },
  'review-full': {
    title: 'Full review', connects: true,
    build(p) {
      const a = { TenantLabel: vText(p.tenantLabel, 'Tenant label', { required: true, rx: RX.label }), OutputRoot: DIRS.reviews };
      const w = vList(p.workloads, WORKLOADS, 'Phases'); if (w.length) a.Phase = w;
      const upn = vText(p.upn, 'Account', { rx: RX.upn }); if (upn) a.UserPrincipalName = upn;
      const spo = vText(p.spoUrl, 'SharePoint admin URL', { rx: RX.spo }); if (spo) a.SharePointAdminUrl = spo;
      const mode = vSignIn(p.signIn); if (mode === 'devicecode') a.UseDeviceCode = true;
      if (vBool(p.mailboxInventory)) a.IncludeMailboxInventory = true;
      if (vBool(p.siteInventory)) a.IncludeSiteInventory = true;
      if (vBool(p.activityExplorer)) { a.IncludeActivityExplorer = true; a.ActivityExplorerDays = vInt(p.activityDays, 1, 30, 7); }
      return pwshJob('Start-PurviewReview.ps1', a, signInEnv(mode));
    },
  },
  summary: {
    title: 'Build findings summary', connects: false,
    build(p) { return pwshJob('Build-ReviewSummary.ps1', { ReviewPath: insideDir(DIRS.reviews, p.review) }); },
  },
  analyze: {
    title: 'Offline analysis', connects: false,
    build(p) {
      const dir = insideDir(DIRS.reviews, p.review);
      return { kind: 'python', args: [path.join(TOOLS, 'analyze_export.py'), dir, '--json', path.join(dir, 'analysis.json')] };
    },
  },
  baseline: {
    title: 'Baseline check', connects: false,
    build(p) { return { kind: 'python', args: [path.join(TOOLS, 'check_baseline.py'), insideDir(DIRS.reviews, p.review)] }; },
  },
  'exec-report': {
    title: 'Build executive report (HTML and Word)', connects: false,
    build(p) {
      const args = [path.join(TOOLS, 'build_exec_report.py'), insideDir(DIRS.reviews, p.review)];
      const customer = vText(p.customer, 'Customer name', { max: 80, rx: /^[\w .,&'()-]+$/ });
      if (customer) args.push('--customer', customer);
      return { kind: 'python', args };
    },
  },
  'install-modules': {
    title: 'Install PowerShell modules (toolkit module folder)', connects: false,
    build(p) {
      const names = vList(p.modules, new Set(MODULES.map(m => m.name)), 'Modules');
      if (!names.length) throw new BadRequest('choose at least one module');
      return { kind: 'pwsh-inline', command: 'Save-Module -Name $env:PRV_MODULES.Split(",") -Path $env:PRV_MODULE_DIR -Repository PSGallery -Force -Verbose', env: { PRV_MODULES: names.join(','), PRV_MODULE_DIR: MODULE_DIR } };
    },
  },
};

// ------------------------------------------------------------------ jobs
const jobs = new Map();
const MAX_LINES = 20000;
let pythonCmd = null;
function findPython() {
  if (pythonCmd !== null) return pythonCmd;
  for (const c of ['python', 'py', 'python3']) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) { pythonCmd = { cmd: c, version: (r.stdout || r.stderr).trim() }; return pythonCmd; }
  }
  pythonCmd = false; return pythonCmd;
}
const PS_PRELUDE = '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $ProgressPreference = "SilentlyContinue"; ';
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const DEVICE = /(https:\/\/(?:microsoft\.com\/devicelogin|login\.microsoft\.com\/device|aka\.ms\/devicelogin)\S*)[\s\S]*?code\s+([A-Z0-9-]{6,})/i;

function startJob(actionId, params) {
  const action = ACTIONS[actionId];
  if (!action) throw new BadRequest('unknown action');
  const spec = action.build(params || {});
  if (action.connects) {
    const busy = [...jobs.values()].find(j => j.status === 'running' && ACTIONS[j.action].connects);
    if (busy) { const e = new Error(`"${busy.title}" is still running. Wait for it to finish, or cancel it, before starting another sign-in.`); e.status = 409; throw e; }
  }
  let cmd, args;
  const env = spec.kind === 'python' ? { ...process.env, ...(spec.env || {}) } : pwshEnv(spec.env || {});
  if (spec.kind === 'pwsh') {
    cmd = PWSH;
    env.PRV_SCRIPT = spec.script;
    env.PRV_ARGS = JSON.stringify(spec.args);
    args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      PS_PRELUDE + '$a = $env:PRV_ARGS | ConvertFrom-Json -AsHashtable; & $env:PRV_SCRIPT @a'];
  } else if (spec.kind === 'pwsh-inline') {
    cmd = PWSH; args = ['-NoProfile', '-Command', PS_PRELUDE + spec.command];
  } else {
    const py = findPython();
    if (!py) throw new BadRequest('Python 3.9+ was not found on this computer');
    cmd = py.cmd; args = spec.args; env.PYTHONIOENCODING = 'utf-8'; env.PYTHONUTF8 = '1';
  }
  const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex');
  const job = {
    id, action: actionId, title: action.title, status: 'running', startedAt: new Date().toISOString(), endedAt: null,
    exitCode: null, signIn: null, lines: [], listeners: new Set(), child: null,
    summary: describe(spec), logFile: path.join(DIRS.jobs, `${id}.log`),
  };
  jobs.set(id, job);
  trimJobs();
  const child = spawn(cmd, args, { cwd: spec.kind === 'python' ? REPO : SCRIPTS, env, windowsHide: false });
  job.child = child;
  child.stdin.end();
  const onData = stream => {
    let buf = '';
    child[stream].setEncoding('utf8');
    child[stream].on('data', chunk => {
      buf += chunk;
      const parts = buf.split(/\r?\n/);
      buf = parts.pop();
      for (const l of parts) addLine(job, l, stream);
    });
    child[stream].on('end', () => { if (buf) addLine(job, buf, stream); });
  };
  onData('stdout'); onData('stderr');
  child.on('error', err => { addLine(job, `Could not start ${cmd}: ${err.message}`, 'stderr'); finish(job, -1); });
  child.on('close', code => finish(job, code));
  return job;
}

function describe(spec) {
  if (spec.kind === 'pwsh') {
    const parts = Object.entries(spec.args).map(([k, v]) => (v === true ? `-${k}` : `-${k} ${Array.isArray(v) ? v.join(',') : `'${v}'`}`));
    return `${path.basename(spec.script)} ${parts.join(' ')}`;
  }
  if (spec.kind === 'pwsh-inline') return spec.command.replace('$env:PRV_MODULES.Split(",")', spec.env.PRV_MODULES).replace('$env:PRV_MODULE_DIR', `'${spec.env.PRV_MODULE_DIR}'`);
  return `python ${spec.args.map(a => path.basename(a)).join(' ')}`;
}

function addLine(job, raw, stream) {
  const text = raw.replace(ANSI, '');
  const line = { t: Date.now(), s: stream === 'stderr' ? 'err' : 'out', text };
  if (job.lines.length < MAX_LINES) job.lines.push(line);
  fs.appendFile(job.logFile, text + os.EOL, () => { });
  emit(job, 'line', line);
  const recent = job.lines.slice(-4).map(l => l.text).join(' ');
  const m = DEVICE.exec(recent);
  if (m && (!job.signIn || job.signIn.code !== m[2])) {
    job.signIn = { url: m[1].replace(/[.,;)]+$/, ''), code: m[2], at: Date.now() };
    emit(job, 'signin', job.signIn);
  }
}

function finish(job, code) {
  if (job.status !== 'running') return;
  job.exitCode = code;
  job.status = job.cancelled ? 'cancelled' : code === 0 ? 'succeeded' : 'failed';
  job.endedAt = new Date().toISOString();
  job.signIn = null;
  if (job.action === 'install-modules') envCache = null;
  emit(job, 'status', publicJob(job));
  for (const res of job.listeners) res.end();
  job.listeners.clear();
}

function cancelJob(job) {
  if (job.status !== 'running' || !job.child) return;
  job.cancelled = true;
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(job.child.pid), '/T', '/F'], { windowsHide: true });
  else job.child.kill('SIGTERM');
}

function emit(job, event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of job.listeners) res.write(msg);
}
function trimJobs() {
  const done = [...jobs.values()].filter(j => j.status !== 'running');
  while (jobs.size > 50 && done.length) jobs.delete(done.shift().id);
}
const publicJob = j => ({
  id: j.id, action: j.action, title: j.title, status: j.status, startedAt: j.startedAt, endedAt: j.endedAt,
  exitCode: j.exitCode, signIn: j.signIn, summary: j.summary, lineCount: j.lines.length, logFile: relData(j.logFile),
});

// ------------------------------------------------------------------ listings
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
function subdirs(dir, rx) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && rx.test(d.name))
    .map(d => ({ name: d.name, full: path.join(dir, d.name), mtime: fs.statSync(path.join(dir, d.name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}
function listPreflights() {
  return subdirs(DIRS.preflight, /^AccessPreflight-/).map(d => {
    const j = readJson(path.join(d.full, 'access-preflight.json')) || {};
    return { name: d.name, rel: relData(d.full), runAt: j.RunAt, tenantLabel: j.TenantLabel, summary: j.Summary, accounts: j.Accounts, directoryRoles: j.DirectoryRoles };
  });
}
function listRequests() {
  const roots = [{ dir: DIRS.requests, source: 'Generated' }]
    .concat(subdirs(DIRS.preflight, /^AccessPreflight-/).map(p => ({ dir: path.join(p.full, 'ReviewRequests'), source: p.name })));
  const out = [];
  for (const r of roots) {
    for (const d of subdirs(r.dir, /^RR-/)) {
      const script = path.join(d.full, 'Invoke-ReadOnlyReviewRequest.ps1');
      if (!fs.existsSync(script)) continue;
      const readme = fs.existsSync(path.join(d.full, 'README.md')) ? fs.readFileSync(path.join(d.full, 'README.md'), 'utf8') : '';
      const role = (/^# .*?:\s*(.+)$/m.exec(readme) || [])[1] || '';
      const sha = fs.existsSync(path.join(d.full, 'SHA256.txt')) ? fs.readFileSync(path.join(d.full, 'SHA256.txt'), 'utf8').trim().split(/\s+/)[0] : '';
      const checks = (fs.readFileSync(script, 'utf8').match(/"id"\s*:/g) || []).length;
      out.push({ name: d.name, rel: relData(d.full), role: role.trim(), sha256: sha, checks, source: r.source, created: new Date(d.mtime).toISOString() });
    }
  }
  return out.sort((a, b) => b.created.localeCompare(a.created));
}
function readManifestStatuses(dir) {
  const manifest = readJson(path.join(dir, 'manifest.json'));
  if (manifest) return (Array.isArray(manifest) ? manifest : [manifest]).map(m => m.Status);
  const csv = path.join(dir, 'manifest.csv');
  if (!fs.existsSync(csv)) return [];
  const rows = fs.readFileSync(csv, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
    .map(l => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')));
  const col = rows.length ? rows[0].indexOf('Status') : -1;
  return col < 0 ? [] : rows.slice(1).map(r => r[col]);
}
function listReviews() {
  return subdirs(DIRS.reviews, /^PurviewReview-/).map(d => {
    const counts = {};
    for (const s of readManifestStatuses(d.full)) if (s) counts[s] = (counts[s] || 0) + 1;
    const has = f => fs.existsSync(path.join(d.full, f));
    return { name: d.name, rel: relData(d.full), created: new Date(d.mtime).toISOString(), counts, summary: has('ReviewSummary.md'), findings: has('Findings.csv'), analysis: has('analysis.json'), execReport: has('ExecutiveReport.html') };
  });
}

let envCache = null;
function getEnvironment(refresh) {
  if (envCache && !refresh && Date.now() - envCache.at < 60000) return envCache.data;
  const script = PS_PRELUDE + '$m = foreach ($n in $env:PRV_MODULES.Split(",")) { $x = Get-Module -ListAvailable -Name $n | Sort-Object Version -Descending | Select-Object -First 1; [pscustomobject]@{ Name = $n; Version = if ($x) { "$($x.Version)" } else { $null } } }; [pscustomobject]@{ PSVersion = "$($PSVersionTable.PSVersion)"; Modules = @($m) } | ConvertTo-Json -Depth 3 -Compress';
  const r = spawnSync(PWSH, ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true, env: pwshEnv({ PRV_MODULES: MODULES.map(m => m.name).join(',') }), timeout: 60000 });
  let ps = null;
  try { ps = JSON.parse((r.stdout || '').trim()); } catch { /* PowerShell 7 not available */ }
  const py = findPython();
  const verOk = (v, min) => {
    if (!v) return false;
    const a = v.split('.').map(n => parseInt(n, 10) || 0), b = min.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
    return true;
  };
  const data = {
    node: process.version,
    powershell: ps ? { version: ps.PSVersion, ok: verOk(ps.PSVersion, '7.2.0') } : { version: null, ok: false },
    modules: MODULES.map(m => { const v = ps && (ps.Modules || []).find(x => x.Name === m.name); const version = v ? v.Version : null; return { ...m, version, ok: verOk(version, m.min) }; }),
    python: py ? { version: py.version, ok: true } : { version: null, ok: false },
    dataFolder: DATA,
    moduleFolder: MODULE_DIR,
    platform: process.platform,
  };
  envCache = { at: Date.now(), data };
  return data;
}

// ------------------------------------------------------------------ zip (deflate, no dependencies)
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full, base) : [{ name: path.relative(base, full).split(path.sep).join('/'), full }];
  });
}
function makeZip(dir, prefix) {
  const parts = [], central = []; let offset = 0;
  const files = walk(dir);
  for (const f of files) {
    const data = fs.readFileSync(f.full), comp = zlib.deflateRawSync(data), crc = crc32(data);
    const name = Buffer.from(`${prefix}/${f.name}`, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// ------------------------------------------------------------------ HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.sha256': 'text/plain; charset=utf-8' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
// Executive reports are self-contained generated files with inline script. They are served in a CSP sandbox
// (opaque origin, no network access) so they can never read the UI's session token storage or call the API.
const REPORT_FILES = {
  'ExecutiveReport.html': {
    type: 'text/html; charset=utf-8',
    headers: () => ({ 'Content-Security-Policy': "sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" }),
  },
  'ExecutiveReport.docx': {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    headers: review => ({ 'Content-Disposition': `attachment; filename="${review.replace(/[^\w.-]/g, '')}-ExecutiveReport.docx"` }),
  },
};
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': payload.length, ...SECURITY_HEADERS, ...extra });
  res.end(payload);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 65536) { reject(new BadRequest('request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new BadRequest('invalid JSON')); } });
  });
}
function tokenOk(req, url) {
  const t = req.headers['x-review-token'] || url.searchParams.get('token') || '';
  const a = Buffer.from(String(t)), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function route(req, res) {
  const host = (req.headers.host || '').toLowerCase();
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: 'Host not allowed' });
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const p = url.pathname;

  if (!p.startsWith('/api/')) {
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (!/^[a-z0-9-]+\.(html|js|css|svg)$/.test(file)) return send(res, 404, { error: 'Not found' });
    const full = path.join(PUBLIC, file);
    if (!fs.existsSync(full)) return send(res, 404, { error: 'Not found' });
    return send(res, 200, fs.readFileSync(full), MIME[path.extname(file)]);
  }

  if (!tokenOk(req, url)) return send(res, 401, { error: 'Missing or wrong session token. Open the address printed by Start-ReviewUI.' });
  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) return send(res, 403, { error: 'Origin not allowed' });
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON required' });
  }
  let mm;

  if (req.method === 'GET' && p === '/api/environment') return send(res, 200, getEnvironment(url.searchParams.get('refresh') === '1'));
  if (req.method === 'GET' && p === '/api/catalog') {
    return send(res, 200, {
      bundles: catalog.roleBundles.map(b => ({ id: b.id, title: b.title, explanation: b.explanation })),
      checks: catalog.checks.map(c => ({ id: c.id, title: c.title, area: c.area, workload: c.workload, bundle: c.bundle, requestable: !!c.requestable, optional: !!c.optional, dataClass: c.dataClass })),
    });
  }
  if (req.method === 'GET' && p === '/api/jobs') return send(res, 200, [...jobs.values()].map(publicJob).reverse());
  if (req.method === 'POST' && p === '/api/jobs') {
    const body = await readBody(req);
    const job = startJob(String(body.action || ''), body.params);
    return send(res, 202, publicJob(job));
  }
  if ((mm = /^\/api\/jobs\/([\w-]+)$/.exec(p)) && req.method === 'GET') {
    const job = jobs.get(mm[1]); if (!job) return send(res, 404, { error: 'Job not found' });
    return send(res, 200, { ...publicJob(job), lines: job.lines });
  }
  if ((mm = /^\/api\/jobs\/([\w-]+)\/cancel$/.exec(p)) && req.method === 'POST') {
    const job = jobs.get(mm[1]); if (!job) return send(res, 404, { error: 'Job not found' });
    cancelJob(job); return send(res, 202, publicJob(job));
  }
  if ((mm = /^\/api\/jobs\/([\w-]+)\/events$/.exec(p)) && req.method === 'GET') {
    const job = jobs.get(mm[1]); if (!job) return send(res, 404, { error: 'Job not found' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
    const from = Number(url.searchParams.get('from') || 0);
    for (const l of job.lines.slice(from)) res.write(`event: line\ndata: ${JSON.stringify(l)}\n\n`);
    if (job.signIn) res.write(`event: signin\ndata: ${JSON.stringify(job.signIn)}\n\n`);
    if (job.status !== 'running') { res.write(`event: status\ndata: ${JSON.stringify(publicJob(job))}\n\n`); return res.end(); }
    job.listeners.add(res);
    req.on('close', () => job.listeners.delete(res));
    return undefined;
  }
  if (req.method === 'GET' && p === '/api/preflights') return send(res, 200, listPreflights());
  if ((mm = /^\/api\/preflights\/([\w.-]+)$/.exec(p)) && req.method === 'GET') {
    const j = readJson(path.join(insideDir(DIRS.preflight, mm[1]), 'access-preflight.json'));
    return j ? send(res, 200, j) : send(res, 404, { error: 'No results in that preflight' });
  }
  if (req.method === 'GET' && p === '/api/requests') return send(res, 200, listRequests());
  if (req.method === 'GET' && p === '/api/reviews') return send(res, 200, listReviews());
  if ((mm = /^\/api\/report\/([\w.-]+)\/([\w.]+)$/.exec(p)) && req.method === 'GET') {
    if (!REPORT_FILES[mm[2]]) return send(res, 400, { error: 'Only the executive report files can be opened here' });
    const full = path.join(insideDir(DIRS.reviews, mm[1]), mm[2]);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return send(res, 404, { error: 'Report not built yet; choose Build executive report first' });
    return send(res, 200, fs.readFileSync(full), REPORT_FILES[mm[2]].type, REPORT_FILES[mm[2]].headers(mm[1]));
  }
  if (req.method === 'GET' && p === '/api/file') {
    const full = resolveData(url.searchParams.get('path'));
    const ext = path.extname(full).toLowerCase();
    if (!MIME[ext] || ['.html', '.js', '.svg'].includes(ext)) return send(res, 400, { error: 'File type not viewable' });
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return send(res, 404, { error: 'File not found' });
    if (fs.statSync(full).size > 5 * 1024 * 1024) return send(res, 413, { error: 'File too large to view; open the folder instead' });
    return send(res, 200, fs.readFileSync(full), 'text/plain; charset=utf-8');
  }
  if (req.method === 'GET' && p === '/api/zip') {
    const full = resolveData(url.searchParams.get('path'));
    const name = path.basename(full);
    if (!/^(RR-|PurviewReview-|AccessPreflight-)/.test(name) || !fs.existsSync(full) || !fs.statSync(full).isDirectory()) return send(res, 400, { error: 'Only request packages, review folders and preflights can be downloaded' });
    return send(res, 200, makeZip(full, name), 'application/zip', { 'Content-Disposition': `attachment; filename="${name}.zip"` });
  }
  if (req.method === 'POST' && p === '/api/open-folder') {
    const body = await readBody(req);
    const full = body.path ? resolveData(body.path) : DATA;
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new BadRequest('folder not found');
    const opener = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(opener, [full], { detached: true, stdio: 'ignore' }).unref();
    return send(res, 202, { ok: true });
  }
  return send(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => {
  route(req, res).catch(err => {
    if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : `Server error: ${err.message}` });
    else res.end();
  });
});

function openBrowser(url) {
  if (argv.includes('--no-open')) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* address is printed */ }
}

function listen(p, attempts) {
  server.once('error', err => {
    if (err.code === 'EADDRINUSE' && attempts > 0 && p !== 0) return listen(p + 1, attempts - 1);
    console.error(`Could not start: ${err.message}`); process.exit(1);
  });
  server.listen(p, '127.0.0.1', () => {
    port = server.address().port;
    const url = `http://127.0.0.1:${port}/?token=${TOKEN}`;
    console.log('Purview Review UI (read-only toolkit) is running on this computer only.');
    console.log(`Data folder: ${DATA}`);
    console.log(`UI_READY ${url}`);
    console.log('Keep this window open while you use the UI. Press Ctrl+C to stop.');
    openBrowser(url);
  });
}
const shutdown = () => { for (const j of jobs.values()) cancelJob(j); server.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
listen(REQUESTED_PORT, 10);
