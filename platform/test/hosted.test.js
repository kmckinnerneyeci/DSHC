'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { create } = require('../server');

function get(port, p, headers) {
  return new Promise((ok, fail) => {
    http.get({ host: '127.0.0.1', port, path: p, headers }, (r) => {
      r.resume(); r.on('end', () => ok(r.statusCode));
    }).on('error', fail);
  });
}

test('hosted mode: host allow-list, Entra identity and group', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hosted-'));
  const app = create({ dataDir: dir, hosted: true, allowedHosts: ['app.example.com'], allowedGroup: 'grp-1', viewerGroup: 'grp-view' });
  const port = await app.listen();
  try {
    const principal = (g) => Buffer.from(JSON.stringify({ claims: [{ typ: 'groups', val: g }] })).toString('base64');
    assert.strictEqual(await get(port, '/healthz', { host: 'pod-ip' }), 200);
    assert.strictEqual(await get(port, '/api/customers', { host: 'evil.example.com' }), 403);
    assert.strictEqual(await get(port, '/api/customers', { host: 'app.example.com' }), 401);
    assert.strictEqual(await get(port, '/api/customers', { host: 'app.example.com', 'x-ms-client-principal-id': 'u1', 'x-ms-client-principal': principal('other') }), 403);
    assert.strictEqual(await get(port, '/api/customers', { host: 'app.example.com', 'x-ms-client-principal-id': 'u1', 'x-ms-client-principal': principal('grp-1') }), 200);
    assert.strictEqual(await get(port, '/api/customers', { host: '127.0.0.1' }), 401);
    const viewer = { host: 'app.example.com', 'x-ms-client-principal-id': 'u2', 'x-ms-client-principal': principal('grp-view') };
    assert.strictEqual(await get(port, '/api/customers', viewer), 200);
    assert.strictEqual(await get(port, '/api/customers/acme/assessment', viewer), 404);
    assert.strictEqual(await get(port, '/api/customers/acme/requests', viewer), 403);
    assert.strictEqual(await get(port, '/api/customers/acme/jobs', viewer), 403);
    assert.strictEqual(await get(port, '/api/request-recipients', viewer), 200);
    assert.strictEqual(await get(port, '/onboard/consented', viewer), 403);
    const post = (body) => new Promise((ok, fail) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/api/customer-requests', method: 'POST', headers: { ...viewer, 'content-type': 'application/json' } }, (x) => { x.resume(); x.on('end', () => ok(x.statusCode)); });
      r.on('error', fail); r.end(JSON.stringify(body));
    });
    assert.strictEqual(await post({ name: 'Bad', primaryDomain: 'not a domain' }), 400);
    assert.strictEqual(await post({ name: 'Contoso', primaryDomain: 'contoso.com', tenantId: '11111111-2222-3333-4444-555555555555', tier: 'standard' }), 201);
  } finally { app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
