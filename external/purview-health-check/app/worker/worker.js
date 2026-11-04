// Scan worker. Each run of the Container Apps job takes ONE request from the queue, scans that client with
// the PowerShell engine, builds the Word report, and saves everything back to storage. The job's
// max-executions setting (default 3) is what limits how many clients are scanned at once.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const cfg = require('../lib/config');
const store = require('../lib/store');
const { getSecret } = require('../lib/secrets');

const log = (...a) => console.log(new Date().toISOString(), ...a);

function run(cmd, args, env, cwd) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, cwd });
    let out = '';
    p.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    p.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
    p.on('close', (code) => resolve({ code, out }));
    p.on('error', (e) => resolve({ code: -1, out: String(e) }));
  });
}

function deepMerge(base, over) {
  if (Array.isArray(over) || typeof over !== 'object' || over === null) return over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = (base && typeof base[k] === 'object' && !Array.isArray(base[k])) ? deepMerge(base[k], v) : v;
  return out;
}

// Full engine settings: shipped defaults + the overrides saved from the web app's Settings page.
async function buildSettings(workDir) {
  const confDir = path.join(workDir, 'config');
  fs.mkdirSync(confDir, { recursive: true });
  const base = JSON.parse(fs.readFileSync(path.join(cfg.engineRoot, 'config/settings.example.json'), 'utf8'));
  const over = (await store.getJson('config/settings.json')) || {};
  const s = deepMerge(base, over);
  s.run.dataRoot = path.join(workDir, 'data');
  s.auth.partnerTenantId = cfg.partnerTenantId;
  s.auth.appId = cfg.partnerAppId;
  s.auth.secretSource = 'Environment';
  fs.writeFileSync(path.join(confDir, 'settings.json'), JSON.stringify(s, null, 2));
  for (const f of ['license-map.json', 'findings.json', 'dlp.json', 'dlp-baselines.json']) fs.copyFileSync(path.join(cfg.engineRoot, 'config', f), path.join(confDir, f));
  return { settingsPath: path.join(confDir, 'settings.json'), dataRoot: s.run.dataRoot };
}

// Brings down what the engine needs from earlier scans: state, history, the last scan, any deep scan.
async function pullTenant(tenantId, tenantDir) {
  fs.mkdirSync(tenantDir, { recursive: true });
  const fetchTo = async (rel) => { const b = await store.getBlob(`${tenantId}/${rel}`); if (b) { fs.mkdirSync(path.dirname(path.join(tenantDir, rel)), { recursive: true }); fs.writeFileSync(path.join(tenantDir, rel), b); } return !!b; };
  await fetchTo('state.json'); await fetchTo('history.json'); await fetchTo('deepscan.json');
  const statePath = path.join(tenantDir, 'state.json');
  if (fs.existsSync(statePath)) {
    const st = JSON.parse(fs.readFileSync(statePath, 'utf8').replace(/^﻿/, ''));
    if (st.lastScanId) { await fetchTo(`${st.lastScanId}/scan.json`); await fetchTo(`${st.lastScanId}/results.json`); }
  }
  // Latest DLP deep scan, for the DLP report and the DLP section of the health check report.
  if (await fetchTo('dlp/latest.json')) {
    const dl = JSON.parse(fs.readFileSync(path.join(tenantDir, 'dlp/latest.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (dl.scanId) await fetchTo(`dlp/${dl.scanId}/dlp-model.json`);
  }
  if (fs.existsSync(statePath)) {
    return JSON.parse(fs.readFileSync(statePath, 'utf8').replace(/^\uFEFF/, ''));
  }
  return null;
}

// Uploads every file written or changed during this run.
async function pushTenant(tenantId, tenantDir, since) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  let n = 0;
  for (const f of walk(tenantDir)) {
    if (fs.statSync(f).mtimeMs < since) continue;
    const rel = path.relative(tenantDir, f).split(path.sep).join('/');
    const type = f.endsWith('.json') ? 'application/json' : f.endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain';
    await store.putBlob(`${tenantId}/${rel}`, fs.readFileSync(f), type);
    n++;
  }
  return n;
}

async function buildReport(settingsPath, tenantDir, kind = 'health') {
  const script = kind === 'dlp' ? 'report/generate-dlp-report.js' : 'report/generate-report.js';
  const r = await run(process.execPath, [path.join(cfg.engineRoot, script), '--tenant-dir', tenantDir, '--settings', settingsPath], { NODE_PATH: path.join(__dirname, '../node_modules') });
  if (r.code !== 0) throw new Error(`Report failed: ${r.out.slice(-300)}`);
  return r.out.trim().split('\n').pop();
}

async function scanEnv(client) {
  const env = {}; const args = [];
  if (client.mode === 'Standalone') {
    env.PHC_STANDALONE_CERT = await getSecret(cfg.secretNames.standaloneCert);
    args.push('-StandaloneAppId', cfg.standaloneAppId);
  } else {
    env.PHC_APP_SECRET = await getSecret(cfg.secretNames.partnerAppSecret);
    env.PHC_REFRESH_TOKEN = await getSecret(cfg.secretNames.partnerRefreshToken, { fresh: true });
  }
  return { env, args };
}

// DLP deep scan: rule logic, 30 days of activity, coverage, noise and chain of custody (scripts/Invoke-DlpScan.ps1).
async function runDlp({ msg, client, tenantId, settingsPath, tenantDir, since, runKey, started }) {
  const baseline = msg.body.baseline || 'general-us';
  await store.upsertClient(tenantId, { dlpState: 'Scanning', dlpStartedUtc: new Date().toISOString() });
  const { env, args: extra } = await scanEnv(client);
  const script = cfg.dlpCommand || path.join(cfg.engineRoot, 'scripts/Invoke-DlpScan.ps1');
  const args = ['-NoProfile', '-NonInteractive', '-File', script, '-TenantId', tenantId, '-TenantName', client.name, '-SettingsPath', settingsPath, '-Baseline', baseline, ...extra];
  const r = await run(cfg.pwsh, args, env, cfg.engineRoot);
  const line = r.out.split('\n').reverse().find((l) => l.startsWith('PHC-RESULT:'));
  const res = line ? JSON.parse(line.slice('PHC-RESULT:'.length)) : { status: 'Failed', error: r.out.slice(-400) || `pwsh exited ${r.code}` };
  const failed = res.status === 'Failed';
  // A finished DLP scan gets its own report, and the health check report is rebuilt to include its summary.
  let dlpReport = ''; let healthReport = ''; const reportErrors = [];
  if (!failed) {
    try { dlpReport = path.basename(await buildReport(settingsPath, tenantDir, 'dlp')); } catch (e) { reportErrors.push(`DLP report: ${e.message}`); }
    if (client.lastScanId && fs.existsSync(path.join(tenantDir, client.lastScanId, 'results.json'))) {
      try { healthReport = path.basename(await buildReport(settingsPath, tenantDir, 'health')); } catch (e) { reportErrors.push(`Health check report: ${e.message}`); }
    }
  }
  const uploaded = await pushTenant(tenantId, tenantDir, since);
  const sm = res.summary || {};
  await store.upsertClient(tenantId, {
    dlpState: failed ? 'Failed' : res.status, dlpLastScanUtc: failed ? client.dlpLastScanUtc : new Date().toISOString(),
    dlpScanId: failed ? client.dlpScanId : res.scanId, dlpBaseline: baseline,
    dlpScore: failed ? client.dlpScore : sm.score, dlpError: failed ? String(res.error || '').slice(0, 900) : reportErrors.join('; ').slice(0, 900),
    dlpReport: dlpReport || client.dlpReport || '', latestReport: healthReport || client.latestReport || '',
  });
  await store.updateRun(runKey, { status: res.status, endedUtc: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), score: sm.score, detail: failed ? String(res.error || '').slice(0, 900) : `DLP: ${sm.policies ?? 0} policies, ${sm.rules ?? 0} rules, ${sm.recommendations ?? 0} recommendations; ${uploaded} files saved` });
  log(`DLP done ${client.name}: ${res.status} ${sm.score ?? ''}`);
  return failed ? 'failed' : 'done';
}

async function processMessage(msg) {
  const { tenantId, type = 'scan', trigger = 'manual', requestedBy = '' } = msg.body;
  const client = await store.getClient(tenantId);
  if (!client) { log('Unknown client', tenantId); return 'drop'; }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phc-'));
  const started = Date.now();
  const runKey = await store.addRun({ tenantId, name: client.name, type, trigger, requestedBy, status: 'Running', startedUtc: new Date().toISOString(), attempt: msg.dequeueCount });
  try {
    const { settingsPath, dataRoot } = await buildSettings(workDir);
    const tenantDir = path.join(dataRoot, tenantId);
    await pullTenant(tenantId, tenantDir);
    const since = Date.now() - 1000;

    if (type === 'report') {
      // Rebuilds whichever reports have data: the health check and, when a DLP scan exists, the DLP Review.
      const which = msg.body.which || 'all';
      const made = [];
      if (which !== 'dlp' && client.lastScanId) made.push(path.basename(await buildReport(settingsPath, tenantDir, 'health')));
      if (which !== 'health' && fs.existsSync(path.join(tenantDir, 'dlp/latest.json'))) made.push(path.basename(await buildReport(settingsPath, tenantDir, 'dlp')));
      if (!made.length) throw new Error('Nothing to report yet: run a scan first.');
      await pushTenant(tenantId, tenantDir, since);
      const upd = {};
      for (const f of made) { if (/-DLP-Review-/.test(f)) upd.dlpReport = f; else upd.latestReport = f; }
      await store.upsertClient(tenantId, upd);
      await store.updateRun(runKey, { status: 'Completed', endedUtc: new Date().toISOString(), detail: made.join(', ') });
      return 'done';
    }

    if (type === 'dlp') return await runDlp({ msg, client, tenantId, settingsPath, tenantDir, since, runKey, started });

    await store.upsertClient(tenantId, { status: 'Scanning', scanStartedUtc: new Date().toISOString() });
    const { env, args: extra } = await scanEnv(client);
    const args = ['-NoProfile', '-NonInteractive', '-File', cfg.scanCommand || path.join(cfg.engineRoot, 'scripts/Invoke-TenantScan.ps1'), '-TenantId', tenantId, '-TenantName', client.name, '-SettingsPath', settingsPath, ...extra];
    const r = await run(cfg.pwsh, args, env, cfg.engineRoot);
    const line = r.out.split('\n').reverse().find((l) => l.startsWith('PHC-RESULT:'));
    const res = line ? JSON.parse(line.slice('PHC-RESULT:'.length)) : { status: 'Failed', error: r.out.slice(-400) || `pwsh exited ${r.code}` };

    let report = '';
    if (res.status !== 'Failed') report = path.basename(await buildReport(settingsPath, tenantDir));
    const uploaded = await pushTenant(tenantId, tenantDir, since);

    const failed = res.status === 'Failed';
    await store.upsertClient(tenantId, {
      status: failed ? 'Failed' : res.status === 'Partial' ? 'Partial' : 'Ready',
      lastScanUtc: failed ? client.lastScanUtc : new Date().toISOString(),
      lastScanId: res.scanId || client.lastScanId,
      prevScore: failed ? client.prevScore : client.score,
      score: failed ? client.score : res.score, grade: failed ? client.grade : res.grade,
      failing: failed ? client.failing : res.fail, lastError: failed ? String(res.error || '').slice(0, 900) : (res.errors ? `${res.errors} section(s) not collected` : ''),
      latestReport: report || client.latestReport,
    });
    await store.updateRun(runKey, { status: res.status, endedUtc: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), score: res.score, grade: res.grade, detail: failed ? String(res.error || '').slice(0, 900) : `${uploaded} files saved` });
    log(`Done ${client.name}: ${res.status} ${res.score ?? ''}`);
    return failed ? 'failed' : 'done';
  }
  catch (e) {
    log('Error', e);
    await store.updateRun(runKey, { status: 'Failed', endedUtc: new Date().toISOString(), detail: String(e.message).slice(0, 900) });
    await store.upsertClient(tenantId, type === 'dlp' ? { dlpState: 'Failed', dlpError: String(e.message).slice(0, 900) } : { status: 'Failed', lastError: String(e.message).slice(0, 900) });
    return 'failed';
  }
  finally { fs.rmSync(workDir, { recursive: true, force: true }); }
}

async function main() {
  await store.ensure();
  const msg = await store.receiveOne(7200);
  if (!msg) { log('Queue empty'); return; }
  log('Processing', msg.body);
  const outcome = await processMessage(msg);
  if (outcome === 'failed' && msg.dequeueCount < 2) { await store.retryLater(msg, 900); log('Will retry in 15 minutes'); }
  else await store.deleteMessage(msg);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { main, processMessage };
