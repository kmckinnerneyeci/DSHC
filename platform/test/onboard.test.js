'use strict';
const test = require('node:test');
const assert = require('node:assert');
const onboard = require('../lib/onboard');

const cust = { id: 'acme-1', tenantId: '11111111-1111-1111-1111-111111111111' };
const cfg = { appId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', publicUrl: 'https://x.example' };

test('consent url targets the customer tenant and carries the customer id', () => {
  const u = new URL(onboard.consentUrl(cust, cfg));
  assert.ok(u.pathname.startsWith(`/${cust.tenantId}/adminconsent`));
  assert.equal(u.searchParams.get('state'), 'acme-1');
  assert.equal(onboard.consentUrl(cust, { appId: '', publicUrl: '' }), null);
});

test('callback accepts only matching tenant with consent granted', () => {
  assert.ok(onboard.checkCallback({ admin_consent: 'True', tenant: cust.tenantId.toUpperCase() }, cust).ok);
  assert.ok(!onboard.checkCallback({ admin_consent: 'True', tenant: '22222222-2222-2222-2222-222222222222' }, cust).ok);
  assert.ok(!onboard.checkCallback({ error: 'access_denied' }, cust).ok);
  assert.ok(!onboard.checkCallback({ admin_consent: 'True', tenant: cust.tenantId }, null).ok);
});

test('role script is read-only roles only', () => {
  const s = onboard.roleScript(cfg, cust);
  assert.ok(s.includes(cfg.appId));
  assert.ok(s.split('\n').find((l) => !l.startsWith('#')).startsWith('Disconnect-MgGraph'));
  assert.ok(s.includes(`$tenantId = '${cust.tenantId}'`));
  assert.ok(!/Global Administrator'/.test(s));
});

test('customer-owned app script carries the tenant and public certificate, and the email lists permissions and the values to return', () => {
  const s = onboard.appRegScript(cust);
  assert.ok(s.includes(`$tenantId = '${cust.tenantId}'`));
  assert.ok(onboard.certB64().length > 500 && s.includes(onboard.certB64()));
  for (const p of ['Exchange.ManageAsApp', 'Sites.FullControl.All', 'Directory.Read.All']) assert.ok(s.includes(p));
  assert.ok(!/client secret.*value|passwordCredentials|addPassword/i.test(s));
  const e = onboard.emailText(cust);
  assert.match(e, /Application \(client\) ID/);
  assert.match(e, /Compliance Administrator/);
});

test('store: connecting a customer app records consent, disconnecting reverts', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { Store } = require('../lib/store');
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'own-')));
  const c = await s.createCustomer({ name: 'Acme', tenantId: cust.tenantId });
  await assert.rejects(s.setCollectorApp(c.id, 'nope'), /GUID/);
  const on = await s.setCollectorApp(c.id, cfg.appId.toUpperCase());
  assert.equal(on.collectorApp.appId, cfg.appId);
  assert.equal(on.collector.via, 'customer-app');
  const off = await s.setCollectorApp(c.id, null);
  assert.ok(!off.collectorApp && !off.collector);
});
