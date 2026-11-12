'use strict';
process.env.PWSH_PATH = 'definitely-not-installed-pwsh';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { build, accessSummary } = require('../lib/runner');
const materialise = require('../lib/materialise');
const snapshot = require('../lib/snapshot');
const pkgLib = require('../lib/package');
const { Store } = require('../lib/store');
const { create } = require('../server');

const SAMPLE = path.resolve(__dirname, '..', '..', 'samples', 'PurviewReview-Synthetic');
const T = '11111111-2222-3333-4444-555555555555';
const hasPython = ['python', 'py'].some((c) => spawnSync(c, ['--version']).status === 0);

// The synthetic sample has no manifest rows, so build one package per area from its json files.
function samplePackages() {
  const byArea = {};
  for (const f of fs.readdirSync(path.join(SAMPLE, 'json'))) {
    const [area, ...rest] = f.replace(/\.json$/, '').split('-');
    const data = JSON.parse(fs.readFileSync(path.join(SAMPLE, 'json', f), 'utf8').replace(/^﻿/, ''));
    (byArea[area] = byArea[area] || []).push({ name: rest.join('-'), status: 'Success', itemCount: data.length, data });
  }
  return Object.entries(byArea).map(([area, datasets]) => ({ schema: pkgLib.SCHEMA, area, tenantId: T, collectedAt: new Date().toISOString(), collector: { account: 'tester' }, toolkitVersion: '1.9', datasets }));
}

test('scoped collection builds only the options that script accepts', () => {
  const s = build('scoped', { name: 'Acme' }, { upn: 'a@b.com', skipExchange: true, activityExplorer: true, activityDays: 14, workloads: ['Graph'], spoUrl: 'x' }, 'C:\\out');
  assert.strictEqual(s.script, 'Start-PurviewReview-AccessScoped.ps1');
  assert.deepStrictEqual(Object.keys(s.args).sort(), ['ActivityExplorerDays', 'IncludeActivityExplorer', 'OutputRoot', 'SkipExchange', 'TenantLabel', 'UserPrincipalName']);
  assert.throws(() => build('scoped', { name: 'A' }, { upn: 'bad;x' }, 'x'), /sign-in name/);
});

test('access results are grouped by the role to request from', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-'));
  assert.strictEqual(accessSummary(dir), null);
  const f = path.join(dir, 'AccessPreflight-Acme-1');
  fs.mkdirSync(f);
  fs.writeFileSync(path.join(f, 'access-preflight.json'), JSON.stringify({ RunAt: '2026-11-06T10:00:00', Accounts: { Graph: 'e@x.com' }, DirectoryRoles: ['Global Reader'], Summary: { Ready: 1, NotAvailable: 2 },
    Checks: [{ Id: 'a', Title: 'A', Workload: 'Graph', Status: 'Ready', RequestFrom: 'Global Reader', Bundle: 'global-reader' },
      { Id: 'b', Title: 'B', Workload: 'Purview', Status: 'NotAvailable', Reason: 'no role', RequestFrom: 'Compliance Administrator', Bundle: 'compliance-admin' },
      { Id: 'c', Title: 'C', Workload: 'Purview', Status: 'NotAvailable', RequestFrom: 'Compliance Administrator', Bundle: 'compliance-admin' }] }));
  const s = accessSummary(dir);
  assert.strictEqual(s.ready, 1);
  assert.strictEqual(s.gaps.length, 1);
  assert.strictEqual(s.gaps[0].role, 'Compliance Administrator');
  assert.strictEqual(s.gaps[0].checks.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('snapshot is written back out as an export folder the Python tools can read', async () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')));
  const c = await store.createCustomer({ name: 'Acme', tenantId: T });
  for (const p of samplePackages()) await store.addPackage(c.id, pkgLib.normalise(p));
  const packages = await store.allPackages(c.id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mat-'));
  const n = materialise.write(dir, c, packages, snapshot.build(packages));
  assert.ok(n > 0);
  assert.ok(fs.existsSync(path.join(dir, 'manifest.csv')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'run-info.json'))).TenantLabel, 'Acme');
  assert.ok(fs.readdirSync(path.join(dir, 'json')).length > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('api: executive report, analysis tools, access and requests', { skip: !hasPython && 'Python not installed' }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plat-'));
  const app = create({ dataDir });
  const port = await app.listen();
  const H = { 'x-platform-token': app.token, 'content-type': 'application/json' };
  const u = (p, q = '') => `http://127.0.0.1:${port}${p}${q}`;
  try {
    const c = await (await fetch(u('/api/customers'), { method: 'POST', headers: H, body: JSON.stringify({ name: 'Acme', tenantId: T }) })).json();
    const none = await fetch(u(`/api/customers/${c.id}/exec-report.html`, `?token=${app.token}`));
    assert.strictEqual(none.status, 409);
    await fetch(u(`/api/customers/${c.id}/import`), { method: 'POST', headers: H, body: JSON.stringify(samplePackages()) });
    assert.strictEqual(await (await fetch(u(`/api/customers/${c.id}/access`), { headers: H })).json(), null);
    assert.strictEqual((await fetch(u(`/api/customers/${c.id}/exec-report.html`))).status, 401);
    const html = await fetch(u(`/api/customers/${c.id}/exec-report.html`, `?token=${app.token}`));
    assert.strictEqual(html.status, 200);
    const htmlText = await html.text();
    assert.match(htmlText, /Executive Review|Acme/);
    assert.match(htmlText, /baseline requirements for the .* level/);
    assert.match(htmlText, /same counts as the Environment Review/);
    const docx = await fetch(u(`/api/customers/${c.id}/exec-report.docx`, `?token=${app.token}`));
    assert.strictEqual(docx.status, 200);
    assert.strictEqual(Buffer.from(await docx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
    const t = await (await fetch(u(`/api/customers/${c.id}/tool/analysis`), { headers: H })).json();
    assert.ok(t.output.length > 0);
    const bad = await fetch(u(`/api/customers/${c.id}/tool/evil`), { headers: H });
    assert.strictEqual(bad.status, 404);
  } finally { app.server.close(); }
});
