'use strict';
process.env.PWSH_PATH = 'definitely-not-installed-pwsh';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const history = require('../lib/history');
const findingsLib = require('../lib/findings');
const catalog = require('../lib/catalog');
const envReport = require('../lib/envreport');
const pkgLib = require('../lib/package');
const { create } = require('../server');

const T = '11111111-2222-3333-4444-555555555555';
const hasPython = ['python', 'py'].some((c) => spawnSync(c, ['--version']).status === 0);

test('history: score, classification and previous record choice', () => {
  assert.strictEqual(history.summarise({ a: 'pass', b: 'warn', c: 'fail', d: 'unknown' }).score, 50);
  assert.strictEqual(history.summarise({ d: 'unknown' }).score, null);
  assert.strictEqual(history.classify('pass', 'fail'), 'resolved');
  assert.strictEqual(history.classify('pass', 'pass'), 'stable');
  assert.strictEqual(history.classify('warn', 'fail'), 'improved');
  assert.strictEqual(history.classify('fail', 'warn'), 'regressed');
  assert.strictEqual(history.classify('fail', 'pass'), 'regressed');
  assert.strictEqual(history.classify('fail', 'fail'), 'open');
  assert.strictEqual(history.classify('fail', undefined), 'new');
  assert.strictEqual(history.classify('unknown', 'pass'), 'unassessed');
  const a = history.makeRecord({ at: '2026-01-01T00:00:00Z', tier: 'standard', items: { x: 'fail' } });
  const b = history.makeRecord({ at: '2026-02-01T00:00:00Z', tier: 'standard', items: { x: 'warn' } });
  assert.strictEqual(history.previousRecord([a, b], b.signature), a);
  assert.strictEqual(history.previousRecord([a], a.signature), null);
  assert.strictEqual(history.previousRecord([a], b.signature), a);
  assert.notStrictEqual(a.signature, history.makeRecord({ at: 'x', tier: 'advanced', items: { x: 'fail' } }).signature);
});

const label = (name, parent) => ({ DisplayName: name, ParentLabelDisplayName: parent || '', IsParent: !parent, Disabled: false });
const dataset = (extra = {}) => {
  const d = { 'InfoProtection/SensitivityLabels': [label('Public'), label('General')], 'DLP/Policies': [{ DisplayName: 'AI sites', Mode: 'TestWithNotifications' }], ...extra };
  return (a, n) => d[`${a}/${n}`];
};
const model = (get) => catalog.build({ name: 'Acme', tier: 'standard', inputs: {} }, get, { assessed: false, features: [] });

test('findings include checks and capabilities with severity and stable ids', () => {
  const f = findingsLib.build(model(dataset()));
  const ids = new Set(f.findings.map((x) => x.id));
  assert.strictEqual(ids.size, f.findings.length);
  assert.ok(f.findings.some((x) => x.id === 'LBL-PUBLISHED'));
  const missing = f.findings.find((x) => x.kind === 'capability' && x.id.startsWith('CAP-LBL-') && x.status === 'fail');
  assert.ok(missing && /^CAP-LBL-/.test(missing.id) && missing.severity === 'Medium');
  const sim = f.findings.find((x) => x.id.startsWith('CAP-PRT-') && x.status === 'warn');
  if (sim) assert.match(sim.detail, /simulation alerts|Simulation alerts/i);
  assert.ok(f.findings.every((x) => !/\$\d/.test(JSON.stringify(x))));
  assert.strictEqual(f.previous, null);
  assert.ok(f.findings.every((x) => x.change === null));
  assert.strictEqual(f.summary.pass + f.summary.warn + f.summary.fail + f.summary.unknown, f.findings.length);
});

test('unmet findings state the problem, met ones keep the goal wording', () => {
  const f = findingsLib.build(model(dataset())).findings;
  const bad = f.find((x) => x.kind === 'check' && (x.status === 'fail' || x.status === 'warn'));
  assert.ok(bad && bad.title !== bad.requirement);
  const pub = findingsLib.build(model(dataset({ 'InfoProtection/LabelPolicies': [] }))).findings.find((x) => x.id === 'LBL-PUBLISHED');
  assert.strictEqual(pub.requirement, 'Label publishing to users');
  assert.match(pub.title, /^No sensitivity labels are published/);
  assert.match(f.find((x) => x.id.startsWith('CAP-LBL-') && x.status === 'fail').title, /^Recommended label is missing: /);
  const ok = f.find((x) => x.status === 'pass' && x.kind === 'check');
  if (ok) assert.strictEqual(ok.title, ok.requirement);
});

test('standing Global Admin check reads the raw Graph role-member shape', () => {
  const ga = (n, on = true) => ({ _Parent: 'Global Administrator', '@odata.type': '#microsoft.graph.user', id: `u${n}`, accountEnabled: on });
  const find = (rows) => findingsLib.build(model(dataset({ 'Tenant/DirectoryRoleMembers': rows }))).findings.find((x) => x.id === 'ADM-GA');
  const bad = find([1, 2, 3, 4, 5, 6].map((n) => ga(n)).concat(ga(7, false)));
  assert.strictEqual(bad.status, 'fail');
  assert.strictEqual(bad.severity, 'High');
  assert.match(bad.detail, /^6 accounts/);
  assert.strictEqual(find([ga(1), ga(2), ga(3)]).status, 'pass');
});

test('eDiscovery checks cover administrators and holds', () => {
  const f = (extra) => findingsLib.build(model(dataset(extra))).findings;
  const a = f({ 'eDiscovery/CaseAdmins': [{ Name: 'a' }, { Name: 'b' }], 'eDiscovery/CaseHoldPolicies': [] });
  assert.strictEqual(a.find((x) => x.id === 'EDI-ADMINS').status, 'pass');
  assert.strictEqual(a.find((x) => x.id === 'EDI-HOLDS').status, 'pass');
  const b = f({ 'eDiscovery/CaseAdmins': [1, 2, 3, 4, 5, 6].map((n) => ({ Name: `u${n}` })), 'eDiscovery/CaseHoldPolicies': [{ Name: 'H1', Enabled: false }] });
  assert.strictEqual(b.find((x) => x.id === 'EDI-ADMINS').status, 'warn');
  assert.strictEqual(b.find((x) => x.id === 'EDI-HOLDS').status, 'warn');
});

test('findings compare with the previous record and the baseline', () => {
  const m = model(dataset());
  const first = findingsLib.build(m);
  const items = findingsLib.itemsOf(first.findings);
  const worse = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, v === 'fail' ? 'pass' : v === 'pass' ? 'fail' : v]));
  const rec = history.makeRecord({ at: '2026-01-01T00:00:00Z', tier: 'standard', items: worse });
  const cmp = findingsLib.build(m, { records: [rec], baselineItems: worse });
  assert.ok(cmp.previous);
  assert.strictEqual(cmp.trend.length, 1);
  assert.ok(cmp.changes.regressed > 0 || cmp.changes.resolved > 0);
  assert.ok(cmp.findings.some((x) => x.sinceBaseline && x.sinceBaseline !== 'stable'));
});

test('environment review html carries findings, plan and the catalog pages', () => {
  const html = envReport.html({ ...model(dataset()), findings: findingsLib.build(model(dataset())) });
  for (const t of ['Environment Review', 'id="p-summary"', 'id="p-findings"', 'id="p-changes"', 'id="p-plan"', 'id="p-labels"', 'Remediation plan']) assert.ok(html.includes(t), t);
  assert.ok(!html.includes('undefined'));
});

test('api: findings, auto-recorded points and environment review exports', async () => {
  const app = create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')) });
  const port = await app.listen();
  const H = { 'x-platform-token': app.token, 'content-type': 'application/json' };
  const u = (p, q = '') => `http://127.0.0.1:${port}${p}${q}`;
  const pkg = (labels) => [{ schema: pkgLib.SCHEMA, area: 'InfoProtection', tenantId: T, collectedAt: new Date().toISOString(), collector: { account: 't' }, toolkitVersion: '2.0', datasets: [{ name: 'SensitivityLabels', status: 'Success', itemCount: labels.length, data: labels }] }];
  try {
    const c = await (await fetch(u('/api/customers'), { method: 'POST', headers: H, body: JSON.stringify({ name: 'Acme', tenantId: T }) })).json();
    assert.strictEqual((await fetch(u(`/api/customers/${c.id}/env-review.html`))).status, 401);
    await fetch(u(`/api/customers/${c.id}/import`), { method: 'POST', headers: H, body: JSON.stringify(pkg([label('Public')])) });
    await new Promise((r) => setTimeout(r, 20));
    await fetch(u(`/api/customers/${c.id}/import`), { method: 'POST', headers: H, body: JSON.stringify(pkg([label('Public'), label('General'), label('Confidential')])) });
    const f = await (await fetch(u(`/api/customers/${c.id}/findings`), { headers: H })).json();
    assert.ok(f.previous, 'a point was saved by the first import');
    assert.ok(f.trend.length >= 2);
    assert.ok(f.findings.some((x) => x.change === 'resolved' || x.change === 'improved'));
    const again = await (await fetch(u(`/api/customers/${c.id}/findings/record`), { method: 'POST', headers: H, body: '{}' })).json();
    assert.strictEqual(again.saved, false);
    const open = f.findings.find((x) => x.status === 'fail' || x.status === 'warn');
    const post = (a, b) => fetch(u(`/api/customers/${c.id}/findings/${a}`), { method: 'POST', headers: H, body: JSON.stringify(b) });
    assert.strictEqual((await post('accept', { id: open.id })).status, 400);
    assert.strictEqual((await post('accept', { id: open.id, reason: 'Risk owner agreed' })).status, 400);
    assert.strictEqual((await post('accept', { id: open.id, reason: 'Risk owner agreed', by: 'IT Director' })).status, 200);
    const acc = await (await fetch(u(`/api/customers/${c.id}/findings`), { headers: H })).json();
    assert.strictEqual(acc.findings.find((x) => x.id === open.id).status, 'accepted');
    assert.strictEqual(acc.open, f.open - 1);
    assert.ok(!hasPython || (await fetch(u(`/api/customers/${c.id}/env-review.docx`, `?token=${app.token}`))).status === 200);
    assert.ok(!hasPython || ((await fetch(u(`/api/customers/${c.id}/exec-report.docx`, `?token=${app.token}`))).status === 200 && (await fetch(u(`/api/customers/${c.id}/exec-report.html`, `?token=${app.token}`))).status === 200));
    await post('reopen', { id: open.id });
    const re = await (await fetch(u(`/api/customers/${c.id}/findings`), { headers: H })).json();
    assert.notStrictEqual(re.findings.find((x) => x.id === open.id).status, 'accepted');
    const html = await fetch(u(`/api/customers/${c.id}/env-review.html`, `?token=${app.token}`));
    assert.strictEqual(html.status, 200);
    assert.match(await html.text(), /Environment Review/);
    if (hasPython) {
      const docx = await fetch(u(`/api/customers/${c.id}/env-review.docx`, `?token=${app.token}`));
      assert.strictEqual(docx.status, 200);
      assert.strictEqual(Buffer.from(await docx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
    }
  } finally { app.server.close(); }
});

test('accepted risks leave the open list and roadmap counts, and only apply to open findings', () => {
  const list = [
    { id: 'A', status: 'fail', severity: 'High' }, { id: 'B', status: 'warn', severity: 'Low' }, { id: 'C', status: 'pass', severity: 'None' },
  ];
  const out = findingsLib.applyAccepted(list, { A: { reason: 'Business decision', at: '2026-01-01T00:00:00Z' }, C: { reason: 'ignored', at: 'x' } });
  assert.strictEqual(out[0].status, 'accepted');
  assert.strictEqual(out[0].acceptedRisk.wasStatus, 'fail');
  assert.strictEqual(out[0].acceptedRisk.reason, 'Business decision');
  assert.strictEqual(out[1].status, 'warn');
  assert.strictEqual(out[2].status, 'pass');
  assert.strictEqual(findingsLib.applyAccepted(list, null), list);
});

test('ai review export is valid JSON with findings, collection and data', () => {
  const doc = require('../lib/aicontext').build({
    customer: { name: 'Acme', tenantId: T, tier: 'standard' }, model: { tier: 'Standard', findings: { summary: { score: 50 }, findings: [{ id: 'A', status: 'fail', severity: 'High', topic: 'DLP', title: 'T', detail: 'd', empty: '' }] } },
    snap: { areas: { DLP: { id: 'DLP', label: 'DLP', state: 'current', datasets: { Policies: { name: 'Policies', status: 'Success', itemCount: 300, collectedAt: 'x' }, Bad: { name: 'Bad', status: 'Failed', note: 'RBAC' } }, gaps: [{ name: 'Bad', status: 'Failed', reason: 'RBAC' }] } } },
    getData: () => Array.from({ length: 300 }, (_, i) => ({ n: i, blank: '' })), licensing: {}, records: [],
  });
  const parsed = JSON.parse(require('../lib/aicontext').text(doc));
  assert.strictEqual(parsed.findings[0].id, 'A');
  assert.strictEqual(parsed.collection.gaps[0].reason, 'RBAC');
  const ds = parsed.data['DLP/Policies'];
  assert.strictEqual(ds.rows.length, 200);
  assert.ok(ds.truncated && !('blank' in ds.rows[0]));
});
