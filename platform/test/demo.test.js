'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../server');
const { seed } = require('../../tools/demo/seed');

test('demo mode: ten seeded tenants, viewer only, no writes or requests', async () => {
  const app = create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'demo-')), hosted: true, demo: true });
  await seed(app.store, { log: () => {} });
  const port = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  try {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.deepStrictEqual([cfg.demo, cfg.role], [true, 'viewer']);
    const customers = await (await fetch(`${base}/api/customers`)).json();
    assert.strictEqual(customers.length, 10);
    for (const c of customers) {
      const a = await (await fetch(`${base}/api/customers/${c.id}/assessments`)).json();
      assert.ok(JSON.stringify(a).length > 2, c.name);
    }
    for (const [m, p] of [['POST', '/api/customer-requests'], ['POST', '/api/customers'], ['DELETE', `/api/customers/${customers[0].id}`]]) {
      const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: m === 'POST' ? '{}' : undefined });
      assert.strictEqual(r.status, 403, `${m} ${p}`);
    }
  } finally { app.server.close(); }
});
