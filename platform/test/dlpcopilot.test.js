'use strict';
const test = require('node:test');
const assert = require('node:assert');
const dlp = require('../lib/dlprules');
const checks = require('../lib/checks');
const fx = require('./fixtures/dlp-copilot');

const NOW = Date.parse('2026-11-06T00:00:00Z');
const lic = { assessed: false, features: [] };
const run = (data, tier = 'regulated') => checks.run((a, n) => (data[`${a}/${n}`] === undefined ? null : data[`${a}/${n}`]), { tier, inputs: {} }, lic, NOW);
const byId = (r, id) => r.checks.find((c) => c.id === id);
const clone = (o) => JSON.parse(JSON.stringify(o));

test('rule model reads grouped, flat and AdvancedRule conditions', () => {
  const m = dlp.model(fx.policies, fx.rules, { labels: fx.labels });
  const r = Object.fromEntries(m.map((x) => [x.name, x]));
  assert.deepStrictEqual(r['Email external financial'].sits, ['Credit Card Number', 'ABA Routing Number']);
  assert.deepStrictEqual(r['Email external PII'].sits, ['U.S. Social Security Number (SSN)']);
  assert.strictEqual(r['Email external labeled'].labels[0].name, 'Confidential');
  assert.strictEqual(r['Copilot labels'].labels[0].full, 'Highly Confidential - All Employees');
  assert.strictEqual(r['Copilot labels'].labels[0].rank, 4);
});

test('rule model classifies state, workload, scope and action', () => {
  const r = Object.fromEntries(dlp.model(fx.policies, fx.rules, { labels: fx.labels }).map((x) => [x.name, x]));
  assert.strictEqual(r['Email external financial'].action, 'Block (override allowed)');
  assert.strictEqual(r['Email external PII'].action, 'Warn');
  assert.strictEqual(r['Email external labeled'].action, 'Encrypt');
  assert.strictEqual(r['Teams external PII'].state, 'Simulation');
  assert.deepStrictEqual(r['Teams external PII'].workloads, ['Teams']);
  assert.ok(r['Email external PII'].external);
  assert.ok(!r['Copilot prompts'].external);
  assert.deepStrictEqual(r['Copilot prompts'].workloads, ['Copilot']);
  assert.ok(r['Copilot prompts'].copilot.prompt && !r['Copilot prompts'].copilot.label);
  assert.ok(r['Copilot labels'].copilot.label && !r['Copilot labels'].copilot.prompt);
});

test('restrictions accept objects, bracket strings and JSON', () => {
  assert.deepStrictEqual(dlp.restrictions('[{"setting":"A","value":"Block"}]'), [{ setting: 'A', value: 'Block' }]);
  assert.deepStrictEqual(dlp.restrictions(['[B, Block]']), [{ setting: 'B', value: 'Block' }]);
  assert.deepStrictEqual(dlp.restrictions(null), []);
});

test('endpoint and Copilot restrictions count as Block, audit-only settings do not', () => {
  const act = (rule) => dlp.model([{ Name: 'P', Mode: 'Enable' }], [{ Name: 'R', ParentPolicyName: 'P', BlockAccess: false, ...rule }])[0].action;
  assert.strictEqual(act({ EndpointDlpRestrictions: [{ setting: 'CloudEgress', value: 'Block' }] }), 'Block');
  assert.strictEqual(act({ RestrictAccess: [{ setting: 'ExcludeContentProcessing', value: 'Block' }] }), 'Block');
  assert.strictEqual(act({ EndpointDlpRestrictions: [{ setting: 'UnallowedApps', value: 'Audit' }] }), 'Audit only');
});

test('rule-level checks on a mostly complete tenant', () => {
  const r = run(fx.data);
  for (const id of ['DLP-EXT-EXO', 'DLP-SIT-PII', 'DLP-SIT-FIN', 'AI-CP-PROMPT', 'AUD-RET-COPILOT', 'AUD-COPILOT-SAMPLE']) assert.strictEqual(byId(r, id).status, 'pass', `${id}: ${byId(r, id).detail}`);
  assert.match(byId(r, 'DLP-EXT-EXO').detail, /Block \(override allowed\) 1/);
  assert.strictEqual(byId(r, 'DLP-EXT-TEAMS').status, 'warn');
  assert.match(byId(r, 'DLP-EXT-TEAMS').detail, /simulation/);
  assert.strictEqual(byId(r, 'DLP-SIM-ALERT').status, 'warn');
  assert.strictEqual(byId(r, 'DLP-ALERTING').status, 'warn');
  assert.match(byId(r, 'DLP-ALERTING').detail, /Email external PII/);
  assert.strictEqual(byId(r, 'AI-CP-ALERT').status, 'warn');
  assert.strictEqual(byId(r, 'AI-CP-LABEL').status, 'warn');
  assert.match(byId(r, 'AI-CP-LABEL').detail, /Not excluded: Confidential/);
  assert.strictEqual(byId(r, 'AI-CP-WEB').status, 'fail');
  assert.strictEqual(byId(r, 'AI-CP-EXTMAIL').status, 'fail');
  assert.strictEqual(byId(r, 'DLP-LABEL-COND').status, 'pass');
  const d = clone(fx.data); d['DLP/Rules'] = d['DLP/Rules'].filter((x) => x.Name !== 'Copilot labels');
  assert.match(byId(run(d), 'DLP-LABEL-COND').detail, /Not covered by a rule that is on: Highly Confidential/);
  assert.strictEqual(byId(r, 'DLP-CUSTOM-INV').status, 'warn');
  assert.match(byId(r, 'DLP-CUSTOM-INV').detail, /Project Falcon codes/);
  assert.match(byId(r, 'DLP-CUSTOM-INV').detail, /keyword dictionaries not collected/);
  assert.strictEqual(byId(r, 'AI-COPILOT-DLP').status, 'pass');
});

test('simulation-only coverage is a warning, not a pass', () => {
  const d = clone(fx.data);
  d['DLP/Policies'][0].Mode = 'TestWithoutNotifications';
  const r = run(d);
  assert.strictEqual(byId(r, 'DLP-EXT-EXO').status, 'warn');
  assert.strictEqual(byId(r, 'DLP-SIT-PII').status, 'warn');
});

test('no rules means rule checks fail; no data means unknown', () => {
  const r = run({ 'DLP/Policies': [], 'DLP/Rules': [], 'InfoProtection/SensitivityLabels': fx.labels });
  for (const id of ['DLP-EXT-EXO', 'DLP-ALERTING', 'DLP-SIT-PII', 'DLP-SIT-FIN', 'DLP-LABEL-COND', 'AI-CP-PROMPT']) assert.strictEqual(byId(r, id).status, 'fail', id);
  const u = run({});
  for (const id of ['DLP-EXT-EXO', 'AI-CP-LABEL', 'AUD-COPILOT-SAMPLE', 'DLP-CUSTOM-INV']) assert.strictEqual(byId(u, id).status, 'unknown', id);
});

test('copilot audit sample with no records warns', () => {
  const r = run({ 'Audit/CopilotInteractionSample': [{ DaysSearched: 7, Records: 0 }] });
  assert.strictEqual(byId(r, 'AUD-COPILOT-SAMPLE').status, 'warn');
});
