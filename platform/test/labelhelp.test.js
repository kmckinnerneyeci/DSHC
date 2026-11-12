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
});
