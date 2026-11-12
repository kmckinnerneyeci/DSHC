'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const catalog = require('../lib/catalog');
const checks = require('../lib/checks');
const { Store } = require('../lib/store');

const label = (name, parent, extra = {}) => ({ DisplayName: name, ParentLabelDisplayName: parent || '', IsParent: !parent, Disabled: false, ...extra });
const DATA = {
  'InfoProtection/SensitivityLabels': [label('Public'), label('General'), label('Confidential'), label('Confidential', null), label('Internal Only', 'Confidential'), label('Acme Secret', 'Confidential', { EncryptionEnabled: true })],
  'DLP/Policies': [{ DisplayName: 'Credentials block', Mode: 'Enable' }, { DisplayName: 'AI sites', Mode: 'TestWithNotifications' }],
};
const get = (a, n) => (DATA[`${a}/${n}`] === undefined ? undefined : DATA[`${a}/${n}`]);
const build = (customer) => catalog.build({ name: 'Acme', tier: 'standard', inputs: {}, ...customer }, get, { assessed: false, features: [] });

test('four tiers with Advanced between Standard and Regulated', () => {
  assert.deepStrictEqual(checks.TIERS.tiers.map((t) => t.id), ['essentials', 'standard', 'advanced', 'regulated']);
  assert.deepStrictEqual(checks.TIERS.tiers.map((t) => t.rank), [1, 2, 3, 4]);
});

test('labels are matched and tier gating applies', () => {
  const m = build({ tier: 'essentials' });
  const row = (n) => m.labels.rows.find((r) => r.name === n);
  assert.strictEqual(row('Public').status, 'In place');
  assert.strictEqual(row('Confidential - <Company> Internal').status, 'In place');
  assert.strictEqual(row('Confidential - HR / Employee').status, 'Not required at this level');
  assert.strictEqual(build({ tier: 'standard' }).labels.rows.find((r) => r.name === 'Confidential - HR / Employee').status, 'Missing');
  assert.strictEqual(build({ tier: 'advanced' }).labels.rows.find((r) => r.name === 'Highly Confidential - Legal / Privileged').inTier, true);
  assert.strictEqual(build({ tier: 'advanced' }).labels.rows.find((r) => r.name === 'Highly Confidential - Board & M&A').inTier, true);
});

test('label plan removes baseline labels and adds customer labels', () => {
  const m = build({ labelPlan: { removed: ['Confidential - HR / Employee'], added: [{ name: 'Confidential - Acme Secret', use: 'Crown jewels' }] } });
  assert.ok(!m.labels.rows.some((r) => r.name === 'Confidential - HR / Employee'));
  assert.deepStrictEqual(m.labels.removed, ['Confidential - HR / Employee']);
  const added = m.labels.rows.find((r) => r.name === 'Confidential - Acme Secret');
  assert.ok(added.custom);
  assert.strictEqual(added.status, 'In place');
});

test('protections reflect policy mode and missing data is not assessed', () => {
  const m = build({});
  const p = (n) => m.protections.find((x) => x.name === n);
  assert.strictEqual(p('Credentials').status, 'Active');
  assert.strictEqual(p('Unapproved AI websites').status, 'Simulation only');
  assert.strictEqual(p('Anonymous links').status, 'Not found');
  const none = catalog.build({ name: 'X', tier: 'standard' }, () => undefined, { assessed: false, features: [] });
  assert.strictEqual(none.protections[0].status, 'Not assessed');
  assert.strictEqual(none.labels.rows[0].status, 'Not assessed');
});

test('html report escapes customer content', () => {
  const html = catalog.html(build({ name: '<img src=x onerror=1>', labelPlan: { removed: [], added: [{ name: '<script>x</script>' }] } }));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>x</script>'));
  assert.match(html, /Purview Baseline Catalog/);
});

test('label plan is validated and bounded', async () => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')));
  const c = await s.createCustomer({ name: 'Acme', tenantId: '11111111-2222-3333-4444-555555555555' });
  await assert.rejects(() => s.updateCustomer(c.id, { labelPlan: { removed: ['Nope'] } }), /Unknown baseline label/);
  await assert.rejects(() => s.updateCustomer(c.id, { labelPlan: { added: [{ name: 'General' }] } }), /already a baseline/);
  await assert.rejects(() => s.updateCustomer(c.id, { labelPlan: { added: [{ name: '' }] } }), /needs a name/);
  const u = await s.updateCustomer(c.id, { labelPlan: { removed: ['Public'], added: [{ name: 'Mine', use: 'x', evil: 'y' }] } });
  assert.deepStrictEqual(u.labelPlan.removed, ['Public']);
  assert.strictEqual(u.labelPlan.added[0].evil, undefined);
});

test('tenant labels list every label with the recommended match and the saved decision', () => {
  const m = build({ labelPlan: { removed: [], added: [], existing: { 'Confidential - Internal Only': { action: 'merge', target: 'Confidential - <Company> Internal', note: 'Same protection' } } } });
  const t = (n) => m.labels.tenant.find((x) => x.name === n);
  assert.strictEqual(t('Public').recommended, 'Public');
  assert.strictEqual(t('Public').action, 'keep');
  assert.strictEqual(t('Confidential - Internal Only').action, 'merge');
  assert.strictEqual(t('Confidential - Internal Only').decided, true);
  assert.strictEqual(t('Confidential - Acme Secret').recommended, null);
  assert.strictEqual(t('Confidential - Acme Secret').action, 'review');
  assert.strictEqual(t('Confidential - Acme Secret').encrypted, true);
});

test('DLP policy map suggests a next step from mode', () => {
  const rows = build({}).dlpMap.rows;
  assert.strictEqual(rows.find((x) => x.name === 'AI sites').state, 'Simulation');
  assert.match(rows.find((x) => x.name === 'AI sites').next, /audit-only/);
  assert.strictEqual(rows.find((x) => x.name === 'Credentials block').state, 'On');
});

test('label plan keeps valid decisions for existing labels and defaults unknown actions to review', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-'));
  const s = new Store(d);
  const c = await s.createCustomer({ name: 'Acme', tenantId: '11111111-2222-3333-4444-555555555555' });
  const out = await s.updateCustomer(c.id, { labelPlan: { existing: { Foo: { action: 'retire', note: 'n' }, Bar: { action: 'bogus' } } } });
  assert.strictEqual(out.labelPlan.existing.Foo.action, 'retire');
  assert.strictEqual(out.labelPlan.existing.Bar.action, 'review');
});