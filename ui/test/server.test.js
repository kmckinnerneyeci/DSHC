'use strict';
// Offline tests for the local UI server. Run: node --test ui/test
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const SERVER = path.join(__dirname, '..', 'server.js');
let proc, base, token, data;

function request(method, p, { headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(p, base);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      method, hostname: '127.0.0.1', port: u.port, path: u.pathname + u.search,
      headers: { Host: host || u.host, ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...headers },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
const auth = { 'X-Review-Token': '' };
const api = (method, p, opts = {}) => request(method, p, { ...opts, headers: { ...auth, ...(opts.headers || {}) } });

test.before(async () => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'prv-ui-'));
  proc = spawn(process.execPath, [SERVER, '--port', '0', '--no-open', '--data', data], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let out = '';
    const t = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 15000);
    proc.stdout.on('data', c => {
      out += c;
      const m = /UI_READY (http:\/\/127\.0\.0\.1:\d+)\/\?token=([a-f0-9]+)/.exec(out);
      if (m) { clearTimeout(t); base = m[1]; token = m[2]; auth['X-Review-Token'] = token; resolve(); }
    });
    proc.stderr.on('data', c => { out += c; });
  });
});
test.after(() => {
  if (proc) proc.kill();
  fs.rmSync(data, { recursive: true, force: true });
});

test('serves the page with security headers', async () => {
  const r = await request('GET', '/');
  assert.strictEqual(r.status, 200);
  assert.match(r.buf.toString(), /Purview Review/);
  assert.match(r.headers['content-security-policy'], /default-src 'self'/);
  assert.strictEqual(r.headers['x-frame-options'], 'DENY');
});

test('rejects unknown static paths and traversal', async () => {
  assert.strictEqual((await request('GET', '/../server.js')).status, 404);
  assert.strictEqual((await request('GET', '/server.js')).status, 404);
});

test('API needs the session token', async () => {
  assert.strictEqual((await request('GET', '/api/catalog')).status, 401);
  assert.strictEqual((await request('GET', '/api/catalog', { headers: { 'X-Review-Token': 'x'.repeat(48) } })).status, 401);
});

test('rejects other Host headers (DNS rebinding)', async () => {
  assert.strictEqual((await api('GET', '/api/catalog', { host: 'evil.example:80' })).status, 403);
});

test('rejects cross-origin POST', async () => {
  const r = await api('POST', '/api/jobs', { body: { action: 'requests', params: {} }, headers: { Origin: 'http://evil.example' } });
  assert.strictEqual(r.status, 403);
});

test('returns the catalog', async () => {
  const r = await api('GET', '/api/catalog');
  assert.strictEqual(r.status, 200);
  assert.ok(r.json.bundles.length >= 6);
  assert.ok(r.json.checks.length > 20);
});

test('validates job parameters', async () => {
  const bad = async params => (await api('POST', '/api/jobs', { body: { action: 'preflight', params } })).status;
  assert.strictEqual(await bad({ tenantLabel: 'bad label; rm' }), 400);
  assert.strictEqual(await bad({ tenantLabel: 'Ok', upn: 'not-an-upn' }), 400);
  assert.strictEqual(await bad({ tenantLabel: 'Ok', spoUrl: 'https://evil.example' }), 400);
  assert.strictEqual(await bad({ tenantLabel: 'Ok', workloads: ['Graph', 'Nope'] }), 400);
  assert.strictEqual(await bad({ tenantLabel: 'Ok', requestedBy: '-Command evil' }), 400);
  assert.strictEqual((await api('POST', '/api/jobs', { body: { action: 'Set-Label', params: {} } })).status, 400);
  assert.strictEqual((await api('POST', '/api/jobs', { body: { action: 'summary', params: { review: '..\\..\\Windows' } } })).status, 400);
  assert.strictEqual((await api('POST', '/api/jobs', { body: { action: 'requests', params: { tenantLabel: 'Ok', source: 'bundles', bundles: ['global-admin'] } } })).status, 400);
});

test('file and zip endpoints stay inside the data folder', async () => {
  assert.strictEqual((await api('GET', `/api/file?path=${encodeURIComponent('..\\..\\Windows\\win.ini')}`)).status, 400);
  assert.strictEqual((await api('GET', `/api/file?path=${encodeURIComponent('../secret.txt')}`)).status, 400);
  assert.strictEqual((await api('GET', `/api/zip?path=${encodeURIComponent('ui-jobs')}`)).status, 400);
});

test('generates read-only review requests end to end', { timeout: 120000 }, async () => {
  const start = await api('POST', '/api/jobs', { body: { action: 'requests', params: { tenantLabel: 'UiTest', source: 'all', requestedBy: 'Test runner' } } });
  assert.strictEqual(start.status, 202, JSON.stringify(start.json));
  let job;
  for (let i = 0; i < 240; i++) {
    job = (await api('GET', `/api/jobs/${start.json.id}`)).json;
    if (job.status !== 'running') break;
    await new Promise(r => setTimeout(r, 500));
  }
  assert.strictEqual(job.status, 'succeeded', job.lines.map(l => l.text).join('\n'));

  const list = (await api('GET', '/api/requests')).json;
  assert.strictEqual(list.length, 6);
  const gr = list.find(p => /global-reader/.test(p.name));
  assert.ok(gr.checks > 10);
  assert.match(gr.sha256, /^[A-F0-9]{64}$/);

  const readme = await api('GET', `/api/file?path=${encodeURIComponent(`${gr.rel}/README.md`)}`);
  assert.strictEqual(readme.status, 200);
  assert.match(readme.buf.toString(), /Read-only configuration review request/);

  const zip = await api('GET', `/api/zip?path=${encodeURIComponent(gr.rel)}`);
  assert.strictEqual(zip.status, 200);
  assert.strictEqual(zip.buf.subarray(0, 2).toString(), 'PK');

  const sse = await request('GET', `/api/jobs/${start.json.id}/events?from=0&token=${token}`);
  assert.match(sse.buf.toString(), /event: status/);
});
