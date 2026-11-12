'use strict';
const test = require('node:test');
const assert = require('node:assert');
const catalog = require('../lib/catalog');
const labelHelp = require('../lib/labelhelp');

test('label help page follows the customer label set from Settings', () => {
  const customer = { id: 'x', name: 'Acme Corp', tenantId: 't', tier: 'standard', labelPlan: { removed: ['Public'], added: [{ name: 'Highly Confidential - Payroll', use: 'Pay data.', marking: 'Footer', encryption: 'Yes', sharing: 'None', dlp: 'Block', devices: 'Block' }] } };
  const html = labelHelp.html(catalog.build(customer, () => undefined, { alignment: [], tiers: [] }));
  assert.match(html, /Acme Corp Internal/);
  assert.match(html, /Payroll/);
  assert.doesNotMatch(html, /<h4>Public/);
  assert.doesNotMatch(html, /Use <em>Public<\/em>/);
  assert.doesNotMatch(html, /<company>/i);
  const data = JSON.parse(html.match(/<script id="d" type="application\/json">(.*?)<\/script>/s)[1]);
  assert.ok(data.tree.q1 && data.tree.q5);
  assert.match(data.leaves.pub.label, /General/);
  assert.match(data.leaves.pub.note, /Acme Corp/);
  assert.ok(data.tree.q5.a.some((a) => /Payroll/.test(a[0]) && data.leaves[a[1].slice(2)].label.includes('Payroll')));
});
