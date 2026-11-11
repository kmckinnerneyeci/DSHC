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
  const app = create({ dataDir: dir, hosted: true, allowedHosts: ['app.example.com'], allowedGroup: 'grp-1' });
  const port = await app.listen();
  try {
    const principal = (g) => Buffer.from(JSON.stringify({ claims: [{ typ: 'groups', val: g }] })).toString('base64');
    assert.strictEqual(await get(port, '/healthz', { host: 'pod-ip' }), 200);
    assert.strictEqual(await get(port, '/api/customers', { host: 'evil.example.com' }), 403);
    assert.strictEqual(await get(port, '/api/customers', { host: 'app.example.com' }), 401);
    assert.strictEqual(await get(port, '/api/customers', { host: 'app.example.com', 'x-ms-client-principal-id': 'u1', 'x-ms-client-principal': principal('other') }), 403);
    assert.strictEqual(await get(port, '/api/customers', { host: 'app.example.com', 'x-ms-client-principal-id': 'u1', 'x-ms-client-principal': principal('grp-1') }), 200);
    assert.strictEqual(await get(port, '/api/customers', { host: '127.0.0.1' }), 401);
  } finally { app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
