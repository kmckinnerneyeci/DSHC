'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { makeZip } = require('../lib/zip');
const { fromRequestZip } = require('../lib/requestpack');

const T = '11111111-2222-3333-4444-555555555555';
function build(prefix, tamper) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-'));
  fs.mkdirSync(path.join(dir, 'json'));
  const data = Buffer.from(JSON.stringify([{ SharingCapability: 'Disabled' }]));
  fs.writeFileSync(path.join(dir, 'json', 'SharePoint-TenantSettings.json'), data);
  fs.writeFileSync(path.join(dir, 'request-manifest.json'), JSON.stringify({ Request: { Bundle: 'sharepoint-admin' }, RunAt: '2026-11-11T15:26:11-06:00', Checks: [
    { Id: 'SharePoint-TenantSettings', Status: 'Success', Items: 1, Command: 'Get-SPOTenant' },
    { Id: 'Tenant-SubscribedSkus', Status: 'Failed', Items: 0, Note: 'denied' }] }));
  fs.writeFileSync(path.join(dir, 'CHECKSUMS.sha256'), `${crypto.createHash('sha256').update(data).digest('hex')}  json/SharePoint-TenantSettings.json\n`);
  if (tamper) fs.writeFileSync(path.join(dir, 'json', 'SharePoint-TenantSettings.json'), '[]');
  const z = makeZip(dir, prefix); fs.rmSync(dir, { recursive: true, force: true }); return z;
}

test('request zip becomes per-area packages for the customer tenant', () => {
  const pk = fromRequestZip(build('RR-x'), { tenantId: T });
  const spo = pk.find((p) => p.area === 'SharePoint');
  assert.strictEqual(spo.tenantId, T);
  assert.deepStrictEqual(spo.datasets[0].data, [{ SharingCapability: 'Disabled' }]);
  assert.strictEqual(spo.datasets[0].name, 'TenantSettings');
  assert.strictEqual(pk.find((p) => p.area === 'Licensing').datasets[0].status, 'Failed');
});

test('request zip changed after creation is rejected', () => {
  assert.throws(() => fromRequestZip(build('RR-x', true), { tenantId: T }), /Checksum mismatch/);
});