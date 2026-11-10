'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const fx = require('./fixtures/dlp-copilot');
const requirements = require('../lib/requirements');
const licensing = require('../lib/licensing');
const catalog = require('../lib/catalog');

const NOW = Date.parse('2026-11-06T00:00:00Z');
const DETECT = [
  { Kind: 'Policy', Name: 'BL-Email PII and Financial', Workload: 'Exchange', Events: 40 },
  { Kind: 'Policy', Name: 'BL-Teams External', Workload: 'MicrosoftTeams', Events: 15 },
  { Kind: 'Rule', Name: 'Email external financial', Policy: 'BL-Email PII and Financial', Workload: 'Exchange', Events: 30 },
  { Kind: 'SensitiveInfoType', Name: 'Credit Card Number', Workload: 'Exchange', Events: 25 },
  { Kind: 'Label', Name: 'Confidential', Workload: 'Exchange', Events: 4 },
];
const getter = (extra = {}) => { const d = { ...fx.data, ...extra }; return (a, n) => d[`${a}/${n}`]; };
const customer = { name: 'Acme', tier: 'essentials', inputs: {} };
const noLic = { assessed: false, features: [] };

test('requirement coverage rates each requirement from its checks', () => {
  const [p] = requirements.coverage(getter(), customer, noLic, NOW);
  assert.strictEqual(p.id, 'dlp-email-teams-copilot');
  const r = Object.fromEntries(p.requirements.map((x) => [x.id, x]));
  assert.ok(['Covered', 'Partly'].includes(r['email-external'].rating), r['email-external'].rating);
  assert.ok(['Covered', 'Partly'].includes(r['copilot-prompts'].rating));
  assert.ok(r['copilot-labels'].evidence.some((e) => e.id === 'AI-CP-LABEL'));
  assert.strictEqual(r.licensing.rating, 'Not assessed');
  assert.ok(r['copilot-extmail'].optional);
  const total = Object.values(p.counts).reduce((a, b) => a + b, 0);
  assert.strictEqual(total, p.requirements.filter((x) => !x.optional).length);
});

test('nothing collected is never rated as covered', () => {
  const [p] = requirements.coverage(() => undefined, customer, noLic, NOW);
  assert.ok(p.requirements.every((r) => r.rating === 'Not assessed' || r.rating === 'Gap'), p.requirements.map((r) => r.rating).join());
  assert.strictEqual(requirements.rate(['pass', 'unknown']), 'Covered');
  assert.strictEqual(requirements.rate(['pass', 'fail']), 'Partly');
  assert.strictEqual(requirements.rate(['fail']), 'Gap');
  assert.strictEqual(requirements.rate(['unknown', 'beyond']), 'Not assessed');
});

test('features with no confirmed service plan are reported as not confirmed', () => {
  const lic = licensing.review((a, n) => (a === 'Licensing' && n === 'SubscribedSkus' ? [{ SkuPartNumber: 'SPE_E5', ServicePlans: [] }] : fx.data[`${a}/${n}`]));
  const f = lic.features.find((x) => x.id === 'CopilotDlp');
  if (lic.assessed) {
    assert.strictEqual(f.licensed, null);
    assert.ok(f.note);
  }
});

test('catalog model carries rules, volume and the Copilot audit trail', () => {
  const m = catalog.build(customer, getter({ 'Audit/DlpDetectionSummary': DETECT, 'Audit/ActivityExplorerSummary': [{ Activity: 'DLPRuleMatch', Workload: 'Exchange', Events: 55 }] }), noLic, NOW);
  assert.ok(m.coverage.length);
  const cp = m.dlpRules.find((r) => r.name === 'Copilot prompts');
  assert.deepStrictEqual(cp.workloads, ['Copilot']);
  assert.ok(cp.copilot.includes('Blocks sensitive prompts'));
  assert.ok(m.dlpRules.find((r) => r.name === 'Email external labeled').detects.includes('Label: Confidential'));
  assert.strictEqual(m.volume.enforced, 40);
  assert.strictEqual(m.volume.simulation, 15);
  assert.strictEqual(m.volume.policies.find((p) => p.name === 'BL-Teams External').state, 'Simulation');
  assert.strictEqual(m.volume.sits[0].name, 'Credit Card Number');
  assert.strictEqual(m.copilotAudit.sample.records, 12);
  assert.match(m.copilotAudit.notShown, /not the prompt or response text/);
  const html = catalog.html(m);
  assert.match(html, /data-tab="req"/);
  assert.match(html, /data-tab="ai"/);
});

test('catalog model without detection data says so rather than failing', () => {
  const m = catalog.build(customer, () => undefined, noLic, NOW);
  assert.strictEqual(m.dlpRules, null);
  assert.strictEqual(m.volume, null);
  assert.strictEqual(m.copilotAudit.collected, false);
});

const py = ['python', 'py'].find((c) => spawnSync(c, ['--version']).status === 0);
test('Word catalog renders the new sections', { skip: !py && 'Python not installed' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-'));
  try {
    for (const [name, get] of [['full', getter({ 'Audit/DlpDetectionSummary': DETECT })], ['empty', () => undefined]]) {
      const m = catalog.build(customer, get, noLic, NOW);
      fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(m));
      const r = spawnSync(py, [path.join(__dirname, '..', '..', 'tools', 'build_catalog_docx.py'), path.join(dir, `${name}.json`), path.join(dir, `${name}.docx`)], { encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stderr);
      assert.strictEqual(fs.readFileSync(path.join(dir, `${name}.docx`)).subarray(0, 2).toString(), 'PK');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
