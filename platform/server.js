#!/usr/bin/env node
'use strict';
/*
  Purview Review platform (local first). Zero dependencies.
  Customers are persistent projects; collection packages from any engineer are imported into them; the
  snapshot and licensing review are derived from what has been imported. The access check and collection
  run the read-only toolkit scripts on this computer (lib/runner.js); the server itself never calls a tenant.

  Safety: 127.0.0.1 only, Host header check, random API token printed at start-up, size-limited bodies,
  data stored outside the repo (default %USERPROFILE%\PurviewPlatformData).
  Usage: node server.js [--port 8780] [--data <folder>]
*/
const http = require('http');
const onboard = require('./lib/onboard');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createStore, httpError } = require('./lib/store');
const { AREAS } = require('./lib/areas');
const pkgLib = require('./lib/package');
const snapshot = require('./lib/snapshot');
const licensing = require('./lib/licensing');
const checks = require('./lib/checks');
const requirements = require('./lib/requirements');
const catalogLib = require('./lib/catalog');
const envReport = require('./lib/envreport');
const labelHelp = require('./lib/labelhelp');
const aiContext = require('./lib/aicontext');
const findingsLib = require('./lib/findings');
const history = require('./lib/history');
const { Runner, listRequests, accessSummary, primaryDomain } = require('./lib/runner');
const { makeZip } = require('./lib/zip');
const requestPack = require('./lib/requestpack');
const materialise = require('./lib/materialise');
const pyrun = require('./lib/pyrun');
const brand = require('./lib/brand');
const ACCESS = require('../scripts/access-catalog.json');

const MAX_BODY = 100 * 1024 * 1024;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function create({ dataDir, token = crypto.randomBytes(24).toString('hex'), port = 0, hosted = process.env.PLATFORM_HOSTED === '1', allowedHosts = (process.env.PLATFORM_ALLOWED_HOSTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean), allowedGroup = process.env.PLATFORM_ALLOWED_GROUP || '', viewerGroup = process.env.PLATFORM_VIEWER_GROUP || '', demo = process.env.PLATFORM_DEMO === '1' }) {
  const store = createStore(dataDir);
  const runner = new Runner(store);

  const inflight = new Map();
  // Concurrent requests for the same customer share one read of the stored packages.
  const view = (id) => {
    if (inflight.has(id)) return inflight.get(id);
    const p = (async () => {
      const customer = await store.getCustomer(id); if (!customer) throw httpError(404, 'Customer not found.');
      const packages = await store.allPackages(id);
      return { customer, packages, snap: snapshot.build(packages) };
    })();
    inflight.set(id, p);
    const done = () => inflight.delete(id);
    p.then(done, done);
    return p;
  };
  // Writes the snapshot to a temporary export folder for the offline Python tools, then removes it.
  const withExport = async (id, fn) => {
    const v = await view(id);
    if (!Object.values(v.snap.areas).some((a) => a.ok)) throw httpError(409, 'Import at least one collection package first.');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-'));
    try { materialise.write(dir, v.customer, v.packages, v.snap); return await fn(dir, v); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const getter = (v) => (area, name) => snapshot.dataFor(v.packages, v.snap, area, name);
  const baselineListOf = (v) => {
    const refs = v.customer.baseline && v.customer.baseline.refs;
    if (!refs || !Object.keys(refs).length) return null;
    const keep = new Set(Object.values(refs).map((r) => `${r.area}/${r.file}`));
    const bp = v.packages.filter((p) => keep.has(`${p.area}/${p._file}`));
    const bsnap = snapshot.build(bp);
    const bget = (area, name) => snapshot.dataFor(bp, bsnap, area, name);
    return findingsLib.fromModel(catalogLib.build(v.customer, bget, licensing.review(bget)));
  };
  // Catalog model plus findings, compared with the previous saved assessment and the agreed baseline.
  const envModel = async (id) => {
    const v = await view(id);
    const get = getter(v);
    const lic = licensing.review(get);
    const model = catalogLib.build(v.customer, get, lic);
    const bl = baselineListOf(v);
    const baselineItems = bl ? findingsLib.itemsOf(bl) : null;
    const findings = findingsLib.build(model, { records: await store.listAssessments(id), baselineItems, accepted: v.customer.acceptedRisks });
    return { v, model: { ...model, findings } };
  };
  // Portfolio overview: only customers with a baseline, comparing the baseline snapshot with the current one.
  const point = (list, accepted) => {
    const s = history.summarise(findingsLib.itemsOf(list));
    const open = findingsLib.applyAccepted(list, accepted).filter((f) => f.status === 'fail' || f.status === 'warn');
    const sev = (n) => open.filter((f) => f.severity === n).length;
    return { score: s.score, pass: s.pass, warn: s.warn, fail: s.fail, unknown: s.unknown, High: sev('High'), Medium: sev('Medium'), Low: sev('Low'), open: open.length };
  };
  const portfolio = async (only) => {
    const one = async (c) => {
      if (!c.baseline) return null;
      try {
        const v = await view(c.id);
        const bl = baselineListOf(v);
        if (!bl) return null;
        const cur = findingsLib.fromModel(catalogLib.build(v.customer, getter(v), licensing.review(getter(v))));
        const was = new Map(bl.map((f) => [f.id, f.status]));
        const resolved = cur.filter((f) => f.status === 'pass' && (was.get(f.id) === 'fail' || was.get(f.id) === 'warn')).length;
        return { id: c.id, name: c.name, tier: c.tier, baselineAt: c.baseline.setAt, baseline: point(bl, v.customer.acceptedRisks), current: point(cur, v.customer.acceptedRisks), resolved, trend: history.trend(await store.listAssessments(c.id)).filter((t) => t.score != null && t.at >= c.baseline.setAt) };
      } catch { return null; /* a customer with unreadable data is left out of the overview */ }
    };
    const list = (await store.listCustomers()).filter((c) => !only || c.id === only);
    return (await Promise.all(list.map(one))).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  };
  const recordPoint = async (id) => {
    const v = await view(id);
    if (!Object.values(v.snap.areas).some((a) => a.ok)) return { saved: false };
    const get = getter(v);
    const model = catalogLib.build(v.customer, get, licensing.review(get));
    const items = findingsLib.itemsOf(findingsLib.fromModel(model));
    return await store.addAssessment(id, history.makeRecord({ at: new Date().toISOString(), tier: model.tierId, stage: model.stage, items }));
  };
  runner.onImported = async (id) => { try { await recordPoint(id); } catch { /* history is best effort */ } };
  const slim = (snap) => ({ ...snap, areas: Object.fromEntries(Object.entries(snap.areas).map(([k, a]) => [k, a])) });

  async function route(req, res, url) {
    const m = (re) => url.pathname.match(re);
    let r;
    if (req.method === 'GET' && url.pathname === '/api/config') return send(res, 200, { hosted, demo, role: req.role || 'consultant', version: require('./package.json').version });
    if (req.method === 'GET' && url.pathname === '/api/request-recipients') return send(res, 200, { recipients: await store.getRecipients() });
    if (req.method === 'PUT' && url.pathname === '/api/request-recipients') return send(res, 200, { recipients: await store.setRecipients((await body(req)).recipients) });
    if (req.method === 'GET' && url.pathname === '/api/areas') return send(res, 200, AREAS);
    if (req.method === 'GET' && url.pathname === '/api/portfolio') return send(res, 200, await portfolio(url.searchParams.get('customer') || ''));
    if (req.method === 'GET' && url.pathname === '/api/customers') {
      if (url.searchParams.get('brief')) return send(res, 200, (await store.listCustomers()).map((c) => ({ id: c.id, name: c.name })));
      return send(res, 200, await Promise.all((await store.listCustomers()).map(async (c) => {
        const s = snapshot.build(await store.allPackages(c.id));
        const areas = Object.values(s.areas);
        return { ...c, coverage: { current: areas.filter((a) => a.state === 'current').length, partial: areas.filter((a) => ['partial', 'stale'].includes(a.state)).length, missing: areas.filter((a) => ['missing', 'failed'].includes(a.state)).length, total: areas.length } };
      })));
    }
    if (req.method === 'POST' && url.pathname === '/api/customer-requests') {
      const b = await body(req);
      const domain = String(b.primaryDomain || '').trim().toLowerCase();
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) throw httpError(400, 'Enter the customer\'s primary domain, for example contoso.com.');
      let tenantId = String(b.tenantId || '').trim();
      if (!tenantId) tenantId = await resolveTenantId(domain);
      const who = String(req.headers['x-ms-client-principal-name'] || '').slice(0, 120) || 'account team';
      const c = await store.createCustomer({ name: b.name, tenantId, primaryDomain: domain, spoAdminUrl: b.spoAdminUrl, tier: b.tier }, { requested: { by: who, at: new Date().toISOString(), details: String(b.details || '').slice(0, 2000) } });
      return send(res, 201, c);
    }
    if (req.method === 'POST' && url.pathname === '/api/customers') return send(res, 201, await store.createCustomer(await body(req)));
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)$/))) {
      if (req.method === 'GET') { const v = await view(r[1]); return send(res, 200, { customer: v.customer, snapshot: slim(v.snap) }); }
      if (req.method === 'PATCH') return send(res, 200, await store.updateCustomer(r[1], await body(req)));
      if (req.method === 'DELETE') {
        if ((await body(req)).confirm !== 'REMOVE') throw httpError(400, 'Type REMOVE to confirm.');
        await store.deleteCustomer(r[1]);
        return send(res, 200, { removed: true });
      }
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/import$/)) && req.method === 'POST') {
      let list;
      if (/zip/i.test(req.headers['content-type'] || '')) {
        const cust = await store.getCustomer(r[1]); if (!cust) throw httpError(404, 'Customer not found.');
        try { list = requestPack.fromRequestZip(await rawBody(req), { tenantId: cust.tenantId }); }
        catch (e) { if (e.status) throw e; return send(res, 422, { results: [{ ok: false, area: 'Package', errors: [e.message] }] }); }
      } else { const raw = await body(req); list = Array.isArray(raw) ? raw : [raw]; }
      const results = [];
      for (const p of list) {
        const errors = pkgLib.validate(p);
        if (errors.length) { results.push({ ok: false, area: p && p.area, errors }); continue; }
        try { const out = await store.addPackage(r[1], pkgLib.normalise(p)); results.push({ ok: true, area: out.area, datasets: p.datasets.length }); }
        catch (e) { if (!e.status) throw e; results.push({ ok: false, area: p.area, errors: [e.message] }); }
      }
      if (results.some((x) => x.ok)) await runner.onImported(r[1]);
      return send(res, results.some((x) => x.ok) ? 200 : 422, { results });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/imports$/)) && req.method === 'GET') {
      const v = await view(r[1]);
      return send(res, 200, v.packages.map((p) => ({ area: p.area, collectedAt: p.collectedAt, collector: p.collector.account, toolkitVersion: p.toolkitVersion, importedAt: p.import && p.import.importedAt, datasets: p.datasets.length, failed: p.datasets.filter((d) => d.status !== 'Success').length }))
        .sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt))));
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/licensing$/)) && req.method === 'GET') {
      const v = await view(r[1]);
      return send(res, 200, licensing.review((area, name) => snapshot.dataFor(v.packages, v.snap, area, name)));
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/assessment$/)) && req.method === 'GET') {
      const v = await view(r[1]);
      const get = (area, name) => snapshot.dataFor(v.packages, v.snap, area, name);
      const lic = licensing.review(get);
      return send(res, 200, { ...checks.run(get, v.customer, lic), coverage: requirements.coverage(get, v.customer, lic) });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/labels$/)) && req.method === 'GET') {
      const v = await view(r[1]);
      const lm = catalogLib.build(v.customer, getter(v), licensing.review(getter(v))).labels;
      return send(res, 200, { assessed: lm.assessed, tenant: lm.tenant, recommended: lm.rows.filter((x) => !x.custom).map((x) => x.name) });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/findings$/)) && req.method === 'GET') {
      const { model } = await envModel(r[1]);
      return send(res, 200, { tier: model.tier, stage: model.stage, ...model.findings });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/findings\/(accept|reopen)$/)) && req.method === 'POST') {
      const b = await body(req);
      await store.setAcceptance(r[1], b.id, r[2] === 'accept' ? { reason: b.reason, by: b.by } : null);
      return send(res, 200, { ok: true });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/findings\/record$/)) && req.method === 'POST') {
      const out = await recordPoint(r[1]);
      return send(res, 200, { saved: out.saved });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/onboarding$/)) && req.method === 'GET') {
      const c = await store.getCustomer(r[1]); if (!c) throw httpError(404, 'Customer not found.');
      const cfg = onboard.config();
      return send(res, 200, { configured: !!(cfg.appId && cfg.publicUrl), appOnlyReady: !!((c.collectorApp || cfg.appId) && (process.env.PLATFORM_COLLECTOR_CERT_THUMBPRINT || (process.env.PLATFORM_COLLECTOR_PFX_B64 && process.env.PLATFORM_COLLECTOR_PFX_PASSWORD)) && c.collector && primaryDomain(c)),
      missing: [!c.collector && 'tenant consent', !primaryDomain(c) && 'primary domain (Settings)'].filter(Boolean), consentUrl: onboard.consentUrl(c, cfg), roleScript: onboard.roleScript(cfg, c), roles: onboard.ROLES.map((x) => x.name), consent: c.collector || null,
        ownApp: { appId: c.collectorApp ? c.collectorApp.appId : null, connectedAt: c.collectorApp ? c.collectorApp.connectedAt : null, available: !!onboard.certB64(), script: onboard.appRegScript(c), email: onboard.emailText(c) } });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/collector-app$/)) && req.method === 'POST') {
      const b = await body(req);
      const c = await store.setCollectorApp(r[1], b.appId || null);
      return send(res, 200, { collectorApp: c.collectorApp || null });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/ai-review\.json$/)) && req.method === 'GET') {
      const { v, model } = await envModel(r[1]);
      const get = getter(v);
      const doc = aiContext.build({ customer: v.customer, snap: v.snap, getData: get, model, licensing: licensing.review(get), records: await store.listAssessments(r[1]), full: url.searchParams.get('full') === '1' });
      const b = Buffer.from(aiContext.text(doc));
      const safe = String(v.customer.name).replace(/[^\w.-]+/g, '-');
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${safe}-AIReview.json"` });
      return res.end(b);
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/label-help\.html$/)) && req.method === 'GET') {
      const vv = await view(r[1]); const get = getter(vv);
      const model = catalogLib.build(vv.customer, get, licensing.review(get));
      const b = Buffer.from(labelHelp.html(model));
      const safe = String(vv.customer.name).replace(/[^\w.-]+/g, '-');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${safe}-LabelHelp.html"`, 'content-security-policy': "sandbox allow-scripts allow-modals allow-popups; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:" });
      return res.end(b);
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/(catalog|env-review)\.(html|docx)$/)) && req.method === 'GET') {
      const env = r[2] === 'env-review';
      const { v, model } = env ? await envModel(r[1]) : await (async () => { const vv = await view(r[1]); const get = getter(vv); return { v: vv, model: catalogLib.build(vv.customer, get, licensing.review(get)) }; })();
      const safe = String(v.customer.name).replace(/[^\w.-]+/g, '-');
      const stem = env ? 'EnvironmentReview' : 'BaselineCatalog';
      r[2] = r[3];
      if (r[2] === 'html') {
        const b = Buffer.from(env ? envReport.html(model) : catalogLib.html(model));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${safe}-${stem}.html"`, 'content-security-policy': "sandbox allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox;         default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:" });
        return res.end(b);
      }
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
      try {
        fs.writeFileSync(path.join(tmp, 'model.json'), JSON.stringify(model));
        await pyrun.run('build_catalog_docx.py', [path.join(tmp, 'model.json'), path.join(tmp, 'out.docx')], { timeout: 60000 });
        const b = fs.readFileSync(path.join(tmp, 'out.docx'));
        res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${safe}-${stem}.docx"` });
        return res.end(b);
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/exec-report\.(html|docx)$/)) && req.method === 'GET') {
      const safe = String((await view(r[1])).customer.name).replace(/[^\w.-]+/g, '-');
      const fmt = r[2];
      const b = await withExport(r[1], async (dir, v) => {
        const out = path.join(dir, 'out');
        const args = [dir, '--out', out, '--format', fmt, '--customer', v.customer.name];
        try {
          const { model } = await envModel(r[1]);
          fs.writeFileSync(path.join(dir, 'assessment.json'), JSON.stringify({ tier: model.tier, findings: model.findings }));
          args.push('--assessment', path.join(dir, 'assessment.json'));
        } catch (e) { /* fall back to the area view */ }
        await pyrun.run('build_exec_report.py', args);
        return fs.readFileSync(path.join(out, `ExecutiveReport.${fmt}`));
      });
      const type = fmt === 'html' ? 'text/html; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const hdr = { 'content-type': type, 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${safe}-ExecutiveReport.${fmt}"` };
      if (fmt === 'html') hdr['content-security-policy'] = "sandbox allow-scripts allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";
      res.writeHead(200, hdr);
      return res.end(b);
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/tool\/(analysis|baseline)$/)) && req.method === 'GET') {
      const script = r[2] === 'analysis' ? 'analyze_export.py' : 'check_baseline.py';
      const text = await withExport(r[1], (dir) => pyrun.run(script, [dir]));
      return send(res, 200, { tool: r[2], output: text.replace(/\u001b\[[0-9;]*m/g, '') });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/access$/)) && req.method === 'GET') {
      await view(r[1]);
      return send(res, 200, accessSummary(path.join(store.dir(r[1]), 'runs', 'access')));
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/requests$/)) && req.method === 'GET') {
      await view(r[1]);
      return send(res, 200, listRequests(path.join(store.dir(r[1]), 'runs', 'requests')));
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/requests\/(RR-[A-Za-z0-9._-]+)\.zip$/)) && req.method === 'GET') {
      await view(r[1]);
      const root = path.join(store.dir(r[1]), 'runs', 'requests');
      const found = listRequests(root).find((x) => x.name === r[2]);
      if (!found) throw httpError(404, 'Request package not found.');
      const b = makeZip(path.join(root, found.name), found.name);
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${found.name}.zip"` });
      return res.end(b);
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/sharepoint-full-scan\.ps1$/)) && req.method === 'GET') {
      const c = (await view(r[1])).customer;
      const guid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
      const adminUrl = /^https:\/\/[a-z0-9-]+-admin\.sharepoint\.(com|us|cn)\/?$/i.test(c.spoAdminUrl || '') ? c.spoAdminUrl : '';
      const app = c.collectorApp && guid.test(c.collectorApp.appId || '') ? c.collectorApp.appId : '';
      const tid = guid.test(c.tenantId || '') ? c.tenantId : '';
      const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'Invoke-SharePointFullScan.ps1'), 'utf8')
        .replace('__TENANT_ADMIN_URL__', adminUrl).replace('__TENANT_ID__', tid).replace('__CLIENT_ID__', app);
      const b = Buffer.from(src, 'utf8');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-length': b.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment; filename="Invoke-SharePointFullScan.ps1"' });
      return res.end(b);
    }
    if (req.method === 'GET' && url.pathname === '/api/access-catalog') {
      return send(res, 200, { roleBundles: ACCESS.roleBundles.map((b) => ({ id: b.id, title: b.title, explanation: b.explanation })), checks: ACCESS.checks.filter((c) => c.requestable).map((c) => ({ id: c.id, title: c.title, area: c.area, bundle: c.bundle })) });
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/run$/)) && req.method === 'POST') {
      const b = await body(req);
      return send(res, 202, await runner.start((await view(r[1])).customer, b.kind, b));
    }
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/jobs$/)) && req.method === 'GET') { await view(r[1]); return send(res, 200, await runner.list(r[1])); }
    if ((r = m(/^\/api\/jobs\/([a-f0-9]+)$/)) && req.method === 'GET') return send(res, 200, await runner.get(r[1], url.searchParams.get('since')));
    if ((r = m(/^\/api\/jobs\/([a-f0-9]+)\/cancel$/)) && req.method === 'POST') return send(res, 200, await runner.cancel(r[1]));
    if (req.method === 'GET' && url.pathname === '/api/tiers') return send(res, 200, { tiers: checks.TIERS.tiers, tierRows: catalogLib.CAT.tierRows, inputs: checks.TIERS.inputs, labels: catalogLib.CAT.labels.map((l) => ({ name: l.name, tiers: l.tiers })) });
    if ((r = m(/^\/api\/customers\/([a-z0-9-]+)\/baseline$/)) && req.method === 'POST') {
      const v = await view(r[1]);
      const refs = {};
      for (const a of Object.values(v.snap.areas)) for (const d of Object.values(a.datasets)) if (d.status === 'Success') refs[`${a.id}/${d.name}`] = d.pkg;
      if (!Object.keys(refs).length) throw httpError(409, 'Import at least one package before setting a baseline.');
      return send(res, 200, await store.setBaseline(r[1], refs));
    }
    throw httpError(404, 'Not found.');
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (hosted && req.url === '/healthz') return send(res, 200, { ok: true });
      const host = (req.headers.host || '').split(':')[0].toLowerCase();
      const isLocal = host === '127.0.0.1' || host === 'localhost';
      if (!isLocal && !(hosted && allowedHosts.includes(host))) return send(res, 403, { error: 'Forbidden host.' });
      let role = demo ? 'viewer' : 'consultant';
      if (hosted && !isLocal && !demo) { const a = hostedAuth(req, allowedGroup, viewerGroup); if (a.status) return send(res, a.status, { error: a.error }); role = a.role; }
      const url = new URL(req.url, 'http://127.0.0.1');
      if (role === 'viewer' && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/onboard/')) && !viewerAllowed(req, url.pathname, demo)) return send(res, 403, { error: 'Read-only access.' });
      req.role = role;
      if (url.pathname.startsWith('/api/')) {
        const hdr = req.headers['x-platform-token'] || (req.method === 'GET' && /\/((catalog|env-review)\.(html|docx)|exec-report\.(html|docx)|ai-review\.json|sharepoint-full-scan\.ps1|requests\/RR-[^/]+\.zip)$/.test(url.pathname) ? url.searchParams.get('token') : '');
        const given = Buffer.from(String(hdr || ''));
        const want = Buffer.from(token);
        if (!(hosted && !isLocal) && !demo && (given.length !== want.length || !crypto.timingSafeEqual(given, want))) return send(res, 401, { error: 'Missing or invalid token.' });
        return await route(req, res, url);
      }
      if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
      if (url.pathname === '/onboard/consented') {
        const cust = await store.getCustomer(String(url.searchParams.get('state') || '').toLowerCase());
        const chk = onboard.checkCallback(Object.fromEntries(url.searchParams), cust);
        if (chk.ok) await store.recordConsent(cust.id, chk.consent);
        res.writeHead(302, { location: `/#/c/${cust ? cust.id : ''}/collect${chk.ok ? '' : '?error=' + encodeURIComponent(chk.error)}` });
        return res.end();
      }
      const brandAsset = url.pathname.startsWith('/brand/') ? brand.asset(url.pathname.slice(7)) : null;
      if (brandAsset) {
        res.writeHead(200, { 'content-type': brandAsset.type, 'cache-control': 'max-age=3600', 'x-content-type-options': 'nosniff' });
        return fs.createReadStream(brandAsset.file).pipe(res);
      }
      const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^([/\\])+/, ''));
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !TYPES[path.extname(file)]) return send(res, 404, { error: 'Not found.' });
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'" });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      if (e.status) return send(res, e.status, { error: e.message, ...(e.job ? { job: e.job } : {}) });
      console.error(e); send(res, 500, { error: 'Unexpected error.' });
    }
  });
  return { server, token, store, listen: () => new Promise((ok) => server.listen(port, hosted ? '0.0.0.0' : '127.0.0.1', () => ok(server.address().port))) };
}

// Hosted mode relies on Container Apps built-in authentication (Entra), which injects and protects these headers.
// Consultants group = full access; viewer group (account team) = read-only views and reports. Consultant wins when in both.
function hostedAuth(req, group, viewerGroup) {
  if (!req.headers['x-ms-client-principal-id']) return { status: 401, error: 'Sign in required.' };
  if (!group && !viewerGroup) return { role: 'consultant' };
  try {
    const p = JSON.parse(Buffer.from(String(req.headers['x-ms-client-principal'] || ''), 'base64').toString('utf8'));
    const has = (g) => g && (p.claims || []).some((c) => c.typ === 'groups' && c.val === g);
    if (!group || has(group)) return { role: 'consultant' };
    if (has(viewerGroup)) return { role: 'viewer' };
  } catch { /* fall through */ }
  return { status: 403, error: 'Not a member of an allowed group.' };
}

const VIEWER_GET = [
  /^\/api\/(config|areas|portfolio|customers|tiers|request-recipients)$/,
  /^\/api\/customers\/[a-z0-9-]+$/,
  /^\/api\/customers\/[a-z0-9-]+\/(licensing|assessment|labels|findings)$/,
  /^\/api\/customers\/[a-z0-9-]+\/((catalog|env-review)\.(html|docx)|exec-report\.(html|docx))$/,
];
const viewerAllowed = (req, pathname, demo) => (req.method === 'GET' && VIEWER_GET.some((re) => re.test(pathname))) || (!demo && req.method === 'POST' && pathname === '/api/customer-requests');

// The public sign-in metadata for a domain names its tenant, so the account team only needs the domain.
async function resolveTenantId(domain) {
  try {
    const r = await fetch(`https://login.microsoftonline.com/${domain}/v2.0/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) });
    const m = r.ok && String((await r.json()).issuer || '').match(/microsoftonline\.com\/([0-9a-f-]{36})\//i);
    if (m) return m[1].toLowerCase();
  } catch { /* fall through */ }
  throw httpError(422, 'That domain is not a Microsoft 365 tenant that could be found. Check the spelling, or ask the ECI Purview team to add the customer.');
}

function send(res, status, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(b);
}
function rawBody(req) {
  return new Promise((ok, fail) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { fail(httpError(413, 'Body too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}
function body(req) {
  return new Promise((ok, fail) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { fail(httpError(413, 'Body too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { fail(httpError(400, 'Body must be JSON.')); } });
    req.on('error', fail);
  });
}

module.exports = { create };

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
  const app = create({ dataDir: opt('--data', process.env.PURVIEW_PLATFORM_DATA || path.join(os.homedir(), 'PurviewPlatformData')), port: Number(opt('--port', process.env.PORT || 8780)) });
  const demoSeed = process.env.PLATFORM_DEMO === '1' ? require('../tools/demo/seed').seed(app.store, { reset: process.env.PLATFORM_DEMO_RESEED === '1', log: console.log }) : Promise.resolve();
  demoSeed.then(() => app.listen()).then((p) => console.log(process.env.PLATFORM_HOSTED === '1' ? `Purview platform (hosted) on port ${p}` : `Purview platform: http://127.0.0.1:${p}/#token=${app.token}`));
}
