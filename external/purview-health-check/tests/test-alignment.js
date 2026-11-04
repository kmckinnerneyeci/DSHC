#!/usr/bin/env node
/*
 * Checks for the expected-vs-actual alignment model (app/lib/dlpshared.js).
 * Run: node tests/test-alignment.js
 */
const assert = require('assert');
const { alignment, alignmentSvg, practiceFor } = require('../app/lib/dlpshared');

const LOCS = ['Exchange', 'SharePoint', 'OneDrive', 'Teams', 'Devices', 'Copilot'];
const financial = { key: 'financial', name: 'Financial (PCI, GLBA)', locations: LOCS };
const general = { key: 'general-us', name: 'General US privacy', locations: LOCS };

function rule(o = {}) {
  return Object.assign({
    id: 'r', name: 'R', priority: 1, disabled: false, strength: 2,
    conditions: { sits: [], labels: [], other: [] }, exceptions: [], outcome: 'Audit',
    actions: { block: false, blockScope: '', override: { allowed: true, withJustification: true, withoutJustification: false, falsePositive: false }, encrypt: false, approval: false, endpoint: [], notifyUser: true, policyTip: false, alert: { on: false, aggregated: false, severity: '' }, incidentReport: { on: false, recipients: [], includesContent: true } },
    noise: { noisy: false, flags: [] }, activity: { matches: 0, overrides: 0, topUsers: [], justifications: [] }, alerts: { available: false },
  }, o);
}
const locMap = (covered) => Object.fromEntries(LOCS.map((l) => [l, { covered: covered.includes(l), excluded: [] }]));

let pass = 0;
const check = (name, fn) => { fn(); pass++; console.log('  ok -', name); };

// 1. A fully best-practice policy scores 100 with no gaps.
check('best-practice policy scores 100', () => {
  const p = { name: 'Good', enforced: true, locations: locMap(LOCS),
    rules: [rule({ conditions: { sits: [{ name: 'Credit Card', minCount: 1, confidence: 3 }], labels: [], other: ['external recipient', 'anyone with the link'] }, actions: Object.assign(rule().actions, { block: true, encrypt: true, alert: { on: true, aggregated: true, severity: 'High' } }) })] };
  const al = alignment(p, financial);
  assert.strictEqual(al.score, 100);
  assert.strictEqual(al.gaps, 0);
});

// 2. A deployed-bad policy (2 locations, count 10, audit, no encrypt/alert, test mode) scores low with gaps.
check('deployed-bad policy scores low', () => {
  const p = { name: 'Bad', enforced: false, locations: locMap(['Exchange', 'SharePoint']),
    rules: [rule({ conditions: { sits: [{ name: 'Credit Card', minCount: 10, confidence: 3 }], labels: [], other: ['shared outside the organization'] } })] };
  const al = alignment(p, financial);
  assert.ok(al.score < 30, `expected <30, got ${al.score}`);
  assert.ok(al.gaps >= 6);
  assert.strictEqual(al.steps.find((s) => s.key === 'action').state, 'crit');
  assert.strictEqual(al.steps.find((s) => s.key === 'state').state, 'crit');
});

// 3. Weights always sum to 100.
check('weights sum to 100', () => {
  const w = practiceFor(financial).weights;
  assert.strictEqual(Object.values(w).reduce((a, b) => a + b, 0), 100);
});

// 4. Per-baseline practice override: general-us does not require encryption, so absence is not a gap.
check('general-us treats missing encryption as aligned', () => {
  const p = { name: 'NoEnc', enforced: true, locations: locMap(LOCS),
    rules: [rule({ conditions: { sits: [{ name: 'SSN', minCount: 1, confidence: 3 }], labels: [], other: ['external recipient', 'anyone link'] }, actions: Object.assign(rule().actions, { block: true, encrypt: false, alert: { on: true, aggregated: true, severity: 'High' } }) })] };
  assert.strictEqual(practiceFor(general).encrypt, false);
  assert.strictEqual(alignment(p, general).steps.find((s) => s.key === 'encrypt').state, 'good');
});

// 5. Disabled rules are ignored when summarizing the policy.
check('disabled rules ignored', () => {
  const p = { name: 'Disabled', enforced: true, locations: locMap(LOCS),
    rules: [rule({ disabled: true, actions: Object.assign(rule().actions, { block: true, encrypt: true }) })] };
  assert.strictEqual(alignment(p, financial).steps.find((s) => s.key === 'action').state, 'crit');
});

// 6. alignmentSvg returns themed SVG with the shared fc-* classes.
check('alignmentSvg uses fc-* classes', () => {
  const p = { name: 'Svg', enforced: false, locations: locMap(['Exchange']), rules: [rule()] };
  const svg = alignmentSvg(alignment(p, financial));
  assert.ok(/^<svg /.test(svg) && /class="flow"/.test(svg));
  assert.ok(/fc-box/.test(svg) && /fc-bad/.test(svg) && /fc-good/.test(svg));
  assert.ok(/<marker id="al-arrow"/.test(svg));
});

console.log(`\n${pass} alignment checks passed.`);
