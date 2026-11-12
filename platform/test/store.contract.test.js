'use strict';
// One contract suite, run against every storage backend: local files, an in-memory fake of the Blob container
// (checks the Azure key mapping with no packages), and real Azurite when AZURE_STORAGE_CONNECTION_STRING is set.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SCHEMA, normalise } = require('../lib/package');
const { Store, createStore } = require('../lib/store');
const { AzureStore } = require('../lib/store.azure');

const T = '11111111-2222-3333-4444-555555555555';
const pkg = (area = 'DLP', extra = {}) => normalise({ schema: SCHEMA, area, tenantId: T, collectedAt: '2026-11-01T10:00:00Z', collector: { account: 'eng@example.com' }, toolkitVersion: '2.1', datasets: [{ name: 'Policies', status: 'Success', data: [{ n: 1 }] }], ...extra });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plat-'));

// Minimal in-memory stand-in for an Azure ContainerClient, including delimiter listing.
function fakeContainer() {
  const blobs = new Map();
  const notFound = () => Object.assign(new Error('not found'), { statusCode: 404 });
  return {
    createIfNotExists: async () => {},
    getBlockBlobClient: (key) => ({
      downloadToBuffer: async () => { if (!blobs.has(key)) throw notFound(); return Buffer.from(blobs.get(key)); },
      uploadData: async (buf) => { blobs.set(key, Buffer.from(buf)); },
      deleteIfExists: async () => { blobs.delete(key); },
    }),
    async *listBlobsFlat({ prefix }) { for (const k of [...blobs.keys()].sort()) if (k.startsWith(prefix)) yield { name: k }; },
    async *listBlobsByHierarchy(delim, { prefix }) {
      const seen = new Set();
      for (const k of [...blobs.keys()].sort()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length); const i = rest.indexOf(delim);
        if (i < 0) yield { name: k };
        else if (!seen.has(rest.slice(0, i))) { seen.add(rest.slice(0, i)); yield { name: `${prefix}${rest.slice(0, i)}${delim}`, kind: 'prefix' }; }
      }
    },
  };
}

const backends = [
  ['local', () => new Store(tmp())],
  ['azure (in-memory container)', () => new AzureStore(tmp(), {}, fakeContainer())],
];
if (process.env.AZURE_STORAGE_CONNECTION_STRING) {
  backends.push(['azure (Azurite)', () => new AzureStore(tmp(), { ...process.env, AZURE_STORAGE_CONTAINER: `t${Date.now().toString(36)}` })]);
}

for (const [name, make] of backends) {
  test(`store contract: customers and packages (${name})`, async () => {
    const s = make();
    assert.deepStrictEqual(await s.listCustomers(), []);
    assert.strictEqual(await s.getCustomer('nobody-000000'), null);
    const c = await s.createCustomer({ name: 'Acme Corp', tenantId: T });
    await assert.rejects(() => s.createCustomer({ name: 'Other', tenantId: T.toUpperCase() }), /already exists/);
    assert.deepStrictEqual((await s.listCustomers()).map((x) => x.id), [c.id]);
    const u = await s.updateCustomer(c.id, { tier: 'regulated', notes: 'hello' });
    assert.strictEqual((await s.getCustomer(c.id)).tier, 'regulated');
    assert.strictEqual(u.notes, 'hello');

    const a = await s.addPackage(c.id, pkg('DLP'));
    await s.addPackage(c.id, pkg('DLP'));
    await s.addPackage(c.id, pkg('Exchange'));
    await assert.rejects(() => s.addPackage(c.id, pkg('DLP', { tenantId: '22222222-2222-3333-4444-555555555555' })), /Nothing was imported/);
    assert.strictEqual((await s.packageFiles(c.id, 'DLP')).length, 2);
    assert.strictEqual((await s.readPackage(c.id, 'DLP', a.file)).import.via, 'imported');
    assert.strictEqual((await s.allPackages(c.id)).length, 3);
    await assert.rejects(() => s.packageFiles(c.id, 'Nope'), /Unknown area/);
    await assert.rejects(() => s.getCustomer('../x'), /Invalid customer id/);
  });

  test(`store contract: assessments and baseline (${name})`, async () => {
    const s = make();
    const c = await s.createCustomer({ name: 'Acme Corp', tenantId: T });
    await assert.rejects(() => s.addAssessment('missing-000000', { at: '2026-11-01T00:00:00Z', signature: 'a' }), /not found/);
    assert.strictEqual((await s.addAssessment(c.id, { at: '2026-11-01T00:00:00Z', signature: 'a' })).saved, true);
    assert.strictEqual((await s.addAssessment(c.id, { at: '2026-11-02T00:00:00Z', signature: 'a' })).saved, false);
    assert.strictEqual((await s.addAssessment(c.id, { at: '2026-11-03T00:00:00Z', signature: 'b' })).saved, true);
    assert.deepStrictEqual((await s.listAssessments(c.id)).map((r) => r.signature), ['a', 'b']);
    const withBase = await s.setBaseline(c.id, { DLP: { area: 'DLP', file: 'x.json' } });
    assert.ok(withBase.baseline.setAt);
    assert.deepStrictEqual((await s.getCustomer(c.id)).baseline.refs, { DLP: { area: 'DLP', file: 'x.json' } });
    await s.addPackage(c.id, { tenantId: T, area: 'DLP', collectedAt: '2026-11-01T00:00:00Z', datasets: {} });
    await s.deleteCustomer(c.id);
    assert.strictEqual(await s.getCustomer(c.id), null);
    assert.deepStrictEqual(await s.listAssessments(c.id), []);
    assert.deepStrictEqual(await s.listCustomers(), []);
    await assert.rejects(() => s.deleteCustomer(c.id), /not found/);
  });
}

test('createStore chooses the backend from PLATFORM_BACKEND', () => {
  assert.ok(createStore(tmp(), {}) instanceof Store);
  assert.ok(createStore(tmp(), { PLATFORM_BACKEND: 'local' }) instanceof Store);
  assert.ok(createStore(tmp(), { PLATFORM_BACKEND: 'azure' }) instanceof AzureStore);
  assert.throws(() => createStore(tmp(), { PLATFORM_BACKEND: 'nope' }), /Unknown PLATFORM_BACKEND/);
});

test('azure backend reports missing configuration clearly', async () => {
  const s = new AzureStore(tmp(), {});
  await assert.rejects(() => s.getCustomer('acme-000000'), /storage-blob|AZURE_STORAGE/);
});
