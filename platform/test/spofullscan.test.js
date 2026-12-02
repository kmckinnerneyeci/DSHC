'use strict';
process.env.PWSH_PATH = 'definitely-not-installed-pwsh';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../server');

const T = '11111111-2222-3333-4444-555555555555';

test('api: SharePoint full collection script is served per customer with tokens filled', async () => {
  const app = create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')) });
  const port = await app.listen();
  const H = { 'x-platform-token': app.token, 'content-type': 'application/json' };
  const u = (p) => `http://127.0.0.1:${port}${p}`;
  try {
    const c = await (await fetch(u('/api/customers'), { method: 'POST', headers: H, body: JSON.stringify({ name: 'Acme', tenantId: T, spoAdminUrl: 'https://acme-admin.sharepoint.com' }) })).json();
    const p = `/api/customers/${c.id}/sharepoint-full-scan.ps1`;
    assert.strictEqual((await fetch(u(p))).status, 401);
    const r = await fetch(u(`${p}?token=${app.token}`));
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /Invoke-SharePointFullScan\.ps1/);
    const t = await r.text();
    assert.ok(t.includes("'https://acme-admin.sharepoint.com'") && t.includes(`'${T}'`));
    assert.ok(!t.includes('__TENANT_ADMIN_URL__') && !t.includes('__TENANT_ID__'));
  } finally { app.server.close(); }
});
