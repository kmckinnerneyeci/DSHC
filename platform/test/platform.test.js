'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validate, normalise, SCHEMA } = require('../lib/package');
const { Store } = require('../lib/store');
const snapshot = require('../lib/snapshot');
const licensing = require('../lib/licensing');
const { pack } = require('../lib/exportpack');
const { create } = require('../server');

const T = '11111111-2222-3333-4444-555555555555';
const mk = (area, datasets, extra = {}) => ({ schema: SCHEMA, area, tenantId: T, collectedAt: '2026-11-01T10:00:00Z', collector: { account: 'eng@example.com' }, toolkitVersion: '1.9', datasets, ...extra });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plat-'));

test('package validation', () => {
  assert.deepStrictEqual(validate(mk('DLP', [{ name: 'Policies', status: 'Success', data: [] }])), []);
  assert.ok(validate(mk('Nope', [{ name: 'a', status: 'Success', data: 1 }])).length);
  assert.ok(validate(mk('DLP', [{ name: 'a', status: 'Success' }])).some((e) => /needs data/.test(e)));
  assert.ok(validate(mk('DLP', [{ name: '../x', status: 'Failed' }])).length);
  assert.ok(validate(mk('DLP', [{ name: 'a', status: 'Success', data: { clientSecret: 'abc' } }])).some((e) => /secret/i.test(e)));
});

test('store rejects a package for another tenant and duplicate tenants', async () => {
  const s = new Store(tmp());
  const c = await s.createCustomer({ name: 'Acme Corp', tenantId: T });
  await assert.rejects(() => s.createCustomer({ name: 'Other', tenantId: T.toUpperCase() }), /already exists/);
  const other = normalise(mk('DLP', [{ name: 'P', status: 'Success', data: [] }], { tenantId: '99999999-2222-3333-4444-555555555555' }));
  await assert.rejects(() => s.addPackage(c.id, other), /Nothing was imported/);
  await s.addPackage(c.id, normalise(mk('DLP', [{ name: 'P', status: 'Success', data: [1] }])));
  assert.strictEqual((await s.allPackages(c.id)).length, 1);
  await assert.rejects(() => s.createCustomer({ name: 'x', tenantId: T.replace('1111', '2222'), spoAdminUrl: 'http://x' }), /https/);
});

test('snapshot: a later failed dataset does not erase earlier good data; imports fill gaps', () => {
  const p1 = { ...normalise(mk('Exchange', [{ name: 'A', status: 'Success', data: [1] }, { name: 'B', status: 'Failed', note: 'denied' }])), _file: 'f1' };
  const p2 = { ...normalise(mk('Exchange', [{ name: 'A', status: 'Failed', note: 'timeout' }, { name: 'B', status: 'Success', data: [2] }], { collectedAt: '2026-11-02T10:00:00Z' })), _file: 'f2' };
  const s = snapshot.build([p1, p2], new Date('2026-11-05T00:00:00Z'));
  assert.strictEqual(s.areas.Exchange.datasets.A.status, 'Success');
  assert.strictEqual(s.areas.Exchange.datasets.A.pkg.file, 'f1');
  assert.strictEqual(s.areas.Exchange.datasets.B.pkg.file, 'f2');
  assert.strictEqual(s.areas.Exchange.state, 'current');
  assert.strictEqual(s.areas.DLP.state, 'missing');
  assert.strictEqual(snapshot.build([p1, p2], new Date('2027-01-01')).areas.Exchange.state, 'stale');
  assert.deepStrictEqual(snapshot.dataFor([p1, p2], s, 'Exchange', 'B'), [2]);
});

const skus = [
  { skuId: 'sku-e5', skuPartNumber: 'SPE_E5', capabilityStatus: 'Enabled', prepaidUnits: { enabled: 100, suspended: 0, warning: 0 }, consumedUnits: 60, servicePlans: [{ servicePlanName: 'INSIDER_RISK', provisioningStatus: 'Success' }, { servicePlanName: 'M365_ADVANCED_AUDITING', provisioningStatus: 'Success' }] },
  { skuId: 'sku-e3', skuPartNumber: 'SPE_E3', capabilityStatus: 'Enabled', prepaidUnits: { enabled: 50, suspended: 0, warning: 5 }, consumedUnits: 50, servicePlans: [] },
];

test('licensing: not assessed when no data', () => {
  assert.strictEqual(licensing.review(() => undefined).assessed, false);
});

test('licensing: skus, features, per-user coverage and alignment', () => {
  const data = {
    'Licensing/SubscribedSkus': skus,
    'Licensing/UserLicenses': [{ UserPrincipalName: 'a', SkuIds: ['sku-e5'] }, { UserPrincipalName: 'b', SkuIds: ['sku-e3'] }, { UserPrincipalName: 'c', AccountEnabled: false, SkuIds: ['sku-e5'] }],
    'Risk/InsiderRiskPolicies': [{}, {}],
    'Risk/CommCompliancePolicies': [{}],
    'Audit/AuditRetentionPolicies': [],
  };
  const r = licensing.review((a, n) => data[`${a}/${n}`]);
  assert.ok(r.assessed && r.perUser);
  assert.deepStrictEqual(r.skus.find((s) => s.part === 'SPE_E3').flags, ['5 in warning (expiring)']);
  const ir = r.features.find((f) => f.id === 'InsiderRisk');
  assert.strictEqual(ir.licensed, true);
  assert.strictEqual(ir.users, 1);
  assert.strictEqual(ir.coverage, 50);
  assert.strictEqual(r.features.find((f) => f.id === 'CommCompliance').licensed, false);
  const al = Object.fromEntries(r.alignment.map((x) => [x.feature, x.state]));
  assert.strictEqual(al['Insider Risk Management'], 'ok');
  assert.strictEqual(al['Communication Compliance'], 'gap');
  assert.strictEqual(al['Audit (Premium)'], 'unused');
  assert.strictEqual(al['Advanced information protection (auto-labeling, trainable classifiers)'], 'unknown');
});

test('exportpack converts an export folder into valid packages and routes licensing', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'json'));
  fs.writeFileSync(path.join(dir, 'json', 'DLP-Policies.json'), '\ufeff[{"Name":"p, \\"one\\""}]');
  fs.writeFileSync(path.join(dir, 'json', 'Tenant-SubscribedSkus.json'), JSON.stringify(skus));
  fs.writeFileSync(path.join(dir, 'manifest.csv'), [
    '"Area","Name","Status","ItemCount","Source","File","Note","CollectedAt"',
    '"DLP","Policies","Success","1","Get-DlpCompliancePolicy","json/DLP-Policies.json","","2026-11-04T12:43:28"',
    '"Tenant","SubscribedSkus","Success","2","/v1.0/subscribedSkus","json/Tenant-SubscribedSkus.json","","2026-11-04T12:43:29"',
    '"Tenant","GraphConnection","Failed","0","","","Auth timed out, retry","2026-11-04T12:43:21"',
    '"DLP","Rules","Success","1","x","json/missing.json","","2026-11-04T12:43:30"'].join('\r\n'));
  fs.writeFileSync(path.join(dir, 'run-info.json'), JSON.stringify({ RunBy: 'eng@example.com', TenantLabel: 'Acme' }));
  const pk = pack(dir, { tenantId: T, toolkitVersion: '1.9' });
  assert.deepStrictEqual(pk.map((p) => p.area).sort(), ['DLP', 'Licensing', 'Tenant']);
  for (const p of pk) assert.deepStrictEqual(validate(p), [], p.area);
  assert.deepStrictEqual(pk.find((p) => p.area === 'DLP').datasets[0].data, [{ Name: 'p, "one"' }]);
  assert.strictEqual(pk.find((p) => p.area === 'DLP').datasets[1].status, 'Failed');
  assert.strictEqual(pk.find((p) => p.area === 'Licensing').datasets[0].name, 'SubscribedSkus');
});

test('api: create customer, import, snapshot, licensing, token enforced', async () => {
  const app = create({ dataDir: tmp() });
  const port = await app.listen();
  const call = async (method, p, b, token = app.token) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'x-platform-token': token, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try {
    assert.strictEqual((await call('GET', '/api/customers', null, 'bad')).status, 401);
    const c = await call('POST', '/api/customers', { name: 'Acme', tenantId: T });
    assert.strictEqual(c.status, 201);
    const id = c.body.id;
    assert.strictEqual((await call('POST', `/api/customers/${id}/baseline`)).status, 409);
    const imp = await call('POST', `/api/customers/${id}/import`, [mk('Licensing', [{ name: 'SubscribedSkus', status: 'Success', data: skus }], { collectedAt: new Date(Date.now() - 86400000).toISOString() }), mk('DLP', [{ name: 'P', status: 'Failed', note: 'x' }], { tenantId: 'aaaaaaaa-2222-3333-4444-555555555555' })]);
    assert.strictEqual(imp.status, 200);
    assert.deepStrictEqual(imp.body.results.map((x) => x.ok), [true, false]);
    const v = await call('GET', `/api/customers/${id}`);
    assert.strictEqual(v.body.snapshot.areas.Licensing.state, 'current');
    const l = await call('GET', `/api/customers/${id}/licensing`);
    assert.strictEqual(l.body.assessed, true);
    assert.strictEqual(l.body.perUser, false);
    assert.strictEqual((await call('POST', `/api/customers/${id}/baseline`)).status, 200);
    const page = await fetch(`http://127.0.0.1:${port}/../../etc/passwd`);
    assert.notStrictEqual(page.status, 200);
  } finally { app.server.close(); }
});

test('licensing: raw Graph rows, guests excluded, disabled plans respected', () => {
  const skus = [{ skuId: 'sku-1', skuPartNumber: 'SPE_E5', capabilityStatus: 'Enabled', prepaidUnits: { enabled: 10 }, consumedUnits: 3,
    servicePlans: [{ servicePlanName: 'INSIDER_RISK', servicePlanId: 'plan-ir', provisioningStatus: 'Success' }] }];
  const users = [
    { userPrincipalName: 'a', accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: 'sku-1', disabledPlans: [] }] },
    { userPrincipalName: 'b', accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: 'sku-1', disabledPlans: ['plan-ir'] }] },
    { userPrincipalName: 'c', accountEnabled: true, userType: 'Member', assignedLicenses: [] },
    { userPrincipalName: 'd', accountEnabled: true, userType: 'Guest', assignedLicenses: [] },
    { userPrincipalName: 'e', accountEnabled: false, userType: 'Member', assignedLicenses: [] },
  ];
  const r = licensing.review((a, n) => (n === 'SubscribedSkus' ? skus : n === 'UserLicenses' ? users : undefined));
  assert.deepStrictEqual(r.population, { members: 3, unlicensed: 1, guests: 1 });
  const ir = r.features.find((f) => f.id === 'InsiderRisk');
  assert.strictEqual(ir.users, 1);
});
