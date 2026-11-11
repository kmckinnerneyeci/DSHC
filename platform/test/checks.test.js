'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const checks = require('../lib/checks');
const { Store } = require('../lib/store');

const NOW = Date.parse('2026-11-06T00:00:00Z');
const lic = { assessed: false, features: [] };
const run = (data, customer = { tier: 'standard', inputs: {} }) =>
  checks.run((a, n) => (data[`${a}/${n}`] === undefined ? null : data[`${a}/${n}`]), customer, lic, NOW);
const byId = (r, id) => r.checks.find((c) => c.id === id);

test('missing data is never a pass', () => {
  const r = run({});
  assert.ok(r.checks.every((c) => c.status !== 'pass'));
  assert.strictEqual(byId(r, 'AUD-ON').status, 'unknown');
  assert.ok(r.topics.some((t) => t.rating === 'Not assessed'));
});

test('audit log check passes and fails on the collected value', () => {
  assert.strictEqual(byId(run({ 'Exchange/AdminAuditLogConfig': [{ UnifiedAuditLogIngestionEnabled: true }] }), 'AUD-ON').status, 'pass');
  assert.strictEqual(byId(run({ 'Exchange/AdminAuditLogConfig': [{ UnifiedAuditLogIngestionEnabled: false }] }), 'AUD-ON').status, 'fail');
});

test('auto-labeling in simulation only is a gap', () => {
  const r = run({ 'InfoProtection/AutoLabelPolicies': [{ Name: 'A', Mode: 'TestWithoutNotifications', WhenCreated: '2026-01-01T00:00:00Z' }] });
  assert.strictEqual(byId(r, 'AL-ENFORCED').status, 'fail');
  assert.strictEqual(byId(r, 'AL-STUCK').status, 'warn');
});

test('site cap check uses the 1,000-site limit', () => {
  assert.match(byId(run({}), 'AL-SITECAP').title, /1,000/);
  const sites = Array.from({ length: 850 }, (_, i) => ({ Name: `s${i}` }));
  const r = run({ 'InfoProtection/AutoLabelPolicies': [{ Name: 'Big', Mode: 'Enable', SharePointLocation: sites }] });
  assert.strictEqual(byId(r, 'AL-SITECAP').status, 'warn');
});

test('higher tier checks are marked beyond for a lower target', () => {
  const r = run({}, { tier: 'essentials', inputs: {} });
  assert.ok(r.checks.some((c) => c.status === 'beyond'));
  assert.strictEqual(r.tier, 'essentials');
});

test('learn references are attached', () => {
  assert.ok(byId(run({}), 'RET-LOCK').learn.some((l) => /^https:\/\/learn\.microsoft\.com\//.test(l.url)));
});

test('customer tier and inputs are validated and bounded', async () => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')));
  const c = await s.createCustomer({ name: 'Acme', tenantId: '11111111-2222-3333-4444-555555555555' });
  assert.strictEqual(c.tier, 'standard');
  await assert.rejects(() => s.updateCustomer(c.id, { tier: 'platinum' }), /tier/i);
  const u = await s.updateCustomer(c.id, { tier: 'regulated', inputs: { alertMailbox: 'a@example.com', retentionYears: '7', approvedAIApps: 'x\ny', evil: 'no' } });
  assert.strictEqual(u.tier, 'regulated');
  assert.strictEqual(u.inputs.retentionYears, 7);
  assert.deepStrictEqual(u.inputs.approvedAIApps, ['x', 'y']);
  assert.strictEqual(u.inputs.evil, undefined);
  await assert.rejects(() => s.updateCustomer(c.id, { inputs: { retentionYears: 500 } }), /number/);
});
