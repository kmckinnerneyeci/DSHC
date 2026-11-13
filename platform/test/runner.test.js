'use strict';
process.env.PWSH_PATH = 'definitely-not-installed-pwsh';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build, label } = require('../lib/runner');
const { create } = require('../server');

const T = '11111111-2222-3333-4444-555555555555';
const cust = { name: 'Acme Corp & Sons', spoAdminUrl: 'https://acme-admin.sharepoint.com' };

test('run arguments are validated and built from allowed values only', () => {
  const r = build('requests', cust, { source: 'bundles', bundles: ['global-reader'], includeOptional: true, requestedBy: 'Role A' }, 'C:\\out');
  assert.strictEqual(r.script, 'New-ReadOnlyReviewRequest.ps1');
  assert.deepStrictEqual(r.args.Bundle, ['global-reader']);
  assert.strictEqual(r.args.IncludeOptional, true);
  assert.strictEqual(build('requests', cust, { source: 'all' }, 'x').args.All, true);
  assert.strictEqual(build('requests', cust, { source: 'all', combined: true }, 'x').args.Combined, true);
  assert.throws(() => build('requests', cust, { source: 'bundles', bundles: ['nope; calc'] }, 'x'), /Unknown role/);
  assert.throws(() => build('requests', cust, { source: 'checks', checks: [] }, 'x'), /at least one/);
  assert.throws(() => build('requests', cust, { source: 'x' }, 'x'), /Choose what/);
  assert.throws(() => build('requests', cust, { source: 'all', requestedBy: 'a\nb' }, 'x'), /not valid/);
  const u = build('requests', cust, { source: 'all', adminUpn: 'admin@acme.com' }, 'x').args;
  assert.strictEqual(u.AdminUpn, 'admin@acme.com');
  assert.strictEqual(u.SharePointAdminUrl, cust.spoAdminUrl);
  assert.throws(() => build('requests', cust, { source: 'all', adminUpn: 'bad name' }, 'x'), /not valid/);
  assert.strictEqual(label(cust.name), 'Acme-Corp-Sons');
  const a = build('access', cust, { signIn: 'devicecode', workloads: ['Graph'], probe: true }, 'C:\\out');
  assert.strictEqual(a.script, 'Test-ReviewAccess.ps1');
  assert.deepStrictEqual(a.args.Workload, ['Graph']);
  assert.strictEqual(a.args.UseDeviceCode, true);
  assert.strictEqual(a.args.SharePointAdminUrl, cust.spoAdminUrl);
  const c = build('collect', cust, { activityExplorer: true, activityDays: 99 }, 'C:\\out');
  assert.strictEqual(c.script, 'Start-PurviewReview.ps1');
  assert.strictEqual(c.args.ActivityExplorerDays, 7);
  assert.throws(() => build('collect', cust, { workloads: ['Exchange; rm'] }, 'x'), /workload/i);
  assert.throws(() => build('collect', cust, { upn: 'a b;c' }, 'x'), /sign-in name/);
  assert.throws(() => build('collect', cust, { spoUrl: 'https://evil.example.com' }, 'x'), /SharePoint/);
});

test('api: run endpoint rejects bad actions and reports a missing PowerShell as a failed job', async () => {
  const app = create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')), token: 'tok' });
  const port = await app.listen();
  const call = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: { 'x-platform-token': 'tok', 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const c = (await call('POST', '/api/customers', { name: 'Acme', tenantId: T })).body;
    assert.strictEqual((await call('POST', `/api/customers/${c.id}/run`, { kind: 'delete' })).status, 400);
    const j = await call('POST', `/api/customers/${c.id}/run`, { kind: 'access', signIn: 'browser' });
    assert.strictEqual(j.status, 202);
    let s; for (let i = 0; i < 40; i++) { s = (await call('GET', `/api/jobs/${j.body.id}`)).body; if (s.status !== 'running') break; await new Promise((r) => setTimeout(r, 50)); }
    assert.strictEqual(s.status, 'failed');
    assert.ok(s.lines.some((l) => /Could not start/.test(l.text)));
    assert.strictEqual((await call('GET', `/api/customers/${c.id}/jobs`)).body.length, 1);
  } finally { app.server.close(); }
});

test('app-only runs pass the certificate settings and need consent plus a domain', () => {
  const c = { name: 'Acme', tenantId: '11111111-1111-1111-1111-111111111111', primaryDomain: 'acme.onmicrosoft.com', collector: { consentedAt: 'x' } };
  const old = { a: process.env.PLATFORM_COLLECTOR_APP_ID, t: process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT };
  process.env.PLATFORM_COLLECTOR_APP_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT = 'A'.repeat(40);
  try {
    const r = build('collect', c, { appOnly: true }, 'out');
    assert.equal(r.env.PURVIEW_REVIEW_DOMAIN, 'acme.onmicrosoft.com');
    assert.equal(r.env.PURVIEW_REVIEW_SIGNIN, undefined);
    assert.throws(() => build('collect', { ...c, collector: null }, { appOnly: true }, 'out'), /consent/);
    assert.throws(() => build('collect', { ...c, primaryDomain: '' }, { appOnly: true }, 'out'), /domain/);
  } finally {
    for (const [k, v] of [['PLATFORM_COLLECTOR_APP_ID', old.a], ['PLATFORM_COLLECTOR_CERT_THUMBPRINT', old.t]]) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

test('hosted app-only collection starts a job execution and reads its record from storage', async () => {
  const { Runner } = require('../lib/runner');
  const { createStore } = require('../lib/store');
  const store = createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')), { PLATFORM_BACKEND: 'local' });
  const c = { id: 'acme-corp', name: 'Acme', tenantId: '11111111-1111-1111-1111-111111111111', primaryDomain: 'acme.onmicrosoft.com', collector: { consentedAt: 'x' } };
  const env0 = [process.env.PLATFORM_COLLECTOR_APP_ID, process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT];
  process.env.PLATFORM_COLLECTOR_APP_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT = 'A'.repeat(40);
  const calls = [];
  const arm = async (m, p, b) => { calls.push([m, p, b]); return m === 'GET' ? { properties: { template: { containers: [{ name: 'collect', image: 'img', env: [{ name: 'X', secretRef: 's' }] }] } } } : { name: 'exec-1' }; };
  try {
    const r = new Runner(store, { jobCfg: { base: '/subscriptions/s/resourceGroups/g/providers/Microsoft.App/jobs/j' }, arm });
    let recorded = 0; r.onImported = async () => { recorded++; };
    const j = await r.start(c, 'collect', { appOnly: true });
    assert.equal(j.status, 'running');
    const body = calls.find((x) => x[0] === 'POST')[2].containers[0];
    assert.ok(body.env.some((e) => e.secretRef === 's'));
    assert.equal(JSON.parse(body.env.find((e) => e.name === 'PRV_JOB').value).customerId, 'acme-corp');
    const rec = await store.getJob(j.id);
    await store.putJob({ ...rec, status: 'succeeded', imported: [{ ok: true, area: 'x' }], lines: [...rec.lines, { s: 'out', text: 'done' }] });
    assert.equal((await r.get(j.id, 1)).lines[0].text, 'done');
    await r.get(j.id, 0);
    assert.equal(recorded, 1);
    assert.equal((await r.list('acme-corp')).length, 1);
    await store.putJob({ ...rec, status: 'running', updatedAt: '2020-01-01T00:00:00Z' });
    assert.equal((await r.get(j.id, 0)).status, 'failed');
  } finally { [process.env.PLATFORM_COLLECTOR_APP_ID, process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT] = env0; }
});
