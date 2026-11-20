'use strict';
// Customer data store. Business rules live in Store; raw reads and writes go through four storage primitives
// (_get, _put, _names, _del) so the same rules run on local files or Azure Blob Storage (see store.azure.js).
// Key layout, identical on both backends:
//   customers/<id>/customer.json
//   customers/<id>/packages/<area>/<stamp>-<rand>.json   (every import is kept as history)
//   customers/<id>/assessments/<stamp>-<rand>.json
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { isArea, AREAS } = require('./areas');
const { GUID } = require('./package');
const TIERS = require('../config/tiers.json');
const CATALOG = require('../config/catalog.json');

const ID = /^[a-z0-9][a-z0-9-]{2,63}$/;
const FILE = /^[0-9TZ.-]+-[a-f0-9]{8}\.json$/;
const KEEP_ASSESSMENTS = 200;

class Store {
  // root is the local working folder. Run output (pwsh, python) always lives there; on Azure it is job-local scratch space.
  constructor(root) { this.root = path.resolve(root); fs.mkdirSync(path.join(this.root, 'customers'), { recursive: true }); }

  dir(id) { if (!ID.test(id)) throw httpError(400, 'Invalid customer id.'); return path.join(this.root, 'customers', id); }
  key(id, ...parts) { if (!ID.test(id)) throw httpError(400, 'Invalid customer id.'); return ['customers', id, ...parts].join('/'); }

  // Storage primitives (local implementation). _names returns the immediate child names under a key prefix.
  async _get(key) { try { return JSON.parse(fs.readFileSync(path.join(this.root, ...key.split('/')), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
  async _put(key, obj) {
    const file = path.join(this.root, ...key.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true });
    const t = `${file}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(obj, null, 2)); fs.renameSync(t, file);
  }
  async _names(prefix) { try { return fs.readdirSync(path.join(this.root, ...prefix.split('/'))).sort(); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } }
  async _del(key) { fs.rmSync(path.join(this.root, ...key.split('/')), { force: true }); }

  // Removes everything held for the customer: record, packages, assessments and local run output.
  async _delTree(prefix) { fs.rmSync(path.join(this.root, ...prefix.split('/')), { recursive: true, force: true }); }
  async deleteCustomer(id) {
    if (!(await this.getCustomer(id))) throw httpError(404, 'Customer not found.');
    await this._delTree(this.key(id));
    fs.rmSync(this.dir(id), { recursive: true, force: true });
    for (const m of [this._pkgCache, this._asmCache]) if (m) for (const k of [...m.keys()]) if (k.startsWith(this.key(id) + '/')) m.delete(k);
  }

  async listCustomers() {
    const names = (await this._names('customers')).filter((n) => ID.test(n));
    return (await Promise.all(names.map((n) => this.getCustomer(n)))).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }
  // Collection job records (status and log) written by Container Apps Job executions and read by the web app.
  async putJob(job) { if (!/^[a-f0-9]{12}$/.test(job.id)) throw httpError(400, 'Invalid job id.'); await this._put(`jobs/${job.id}.json`, job); }
  async getRecipients() { const s = await this._get('settings.json'); return (s && s.requestRecipients) || []; }
  async setRecipients(list) {
    const seen = new Set(); const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const email = String(raw || '').trim().toLowerCase();
      if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email) || email.length > 200) throw httpError(400, `Not a valid email address: ${String(raw).slice(0, 80)}`);
      if (!seen.has(email)) { seen.add(email); out.push(email); }
    }
    if (out.length > 25) throw httpError(400, 'Up to 25 recipients.');
    const s = (await this._get('settings.json')) || {};
    await this._put('settings.json', { ...s, requestRecipients: out });
    return out;
  }
  async getJob(id) { return /^[a-f0-9]{12}$/.test(id) ? this._get(`jobs/${id}.json`) : null; }
  async listJobs(customerId) {
    const out = [];
    for (const n of await this._names('jobs')) { if (!/^[a-f0-9]{12}\.json$/.test(n)) continue; const j = await this._get(`jobs/${n}`); if (j && j.customerId === customerId) out.push(j); }
    return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20);
  }
  async getCustomer(id) { return this._get(this.key(id, 'customer.json')); }

  async createCustomer(f, opts = {}) {
    const name = String(f.name || '').trim();
    if (!name || name.length > 120) throw httpError(400, 'Customer name is required (up to 120 characters).');
    if (!GUID.test(String(f.tenantId || ''))) throw httpError(400, 'Tenant ID must be a GUID.');
    const tenantId = f.tenantId.toLowerCase();
    if ((await this.listCustomers()).some((c) => c.tenantId === tenantId)) throw httpError(409, 'A customer with this tenant ID already exists.');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'customer';
    const id = `${slug}-${crypto.randomBytes(3).toString('hex')}`;
    const primaryDomain = cleanDomain(f.primaryDomain);
    const customer = { id, name, tenantId, spoAdminUrl: cleanUrl(f.spoAdminUrl) || spoFromDomain(primaryDomain), primaryDomain, contacts: str(f.contacts, 500), notes: str(f.notes, 2000), tier: cleanTier(f.tier), inputs: cleanInputs(f.inputs), createdAt: new Date().toISOString(), baseline: null, ...(opts.requested ? { requested: opts.requested } : {}) };
    await this._put(this.key(id, 'customer.json'), customer);
    return customer;
  }
  async updateCustomer(id, f) {
    const c = await this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    if (f.name !== undefined) { const n = String(f.name).trim(); if (!n || n.length > 120) throw httpError(400, 'Invalid name.'); c.name = n; }
    if (f.primaryDomain !== undefined) c.primaryDomain = cleanDomain(f.primaryDomain);
    if (f.spoAdminUrl !== undefined) c.spoAdminUrl = cleanUrl(f.spoAdminUrl);
    if (!c.spoAdminUrl && c.primaryDomain) c.spoAdminUrl = spoFromDomain(c.primaryDomain);
    for (const k of ['contacts', 'notes']) if (f[k] !== undefined) c[k] = str(f[k], 2000);
    if (f.tier !== undefined) c.tier = cleanTier(f.tier);
    if (f.inputs !== undefined) c.inputs = cleanInputs(f.inputs);
    if (f.labelPlan !== undefined) c.labelPlan = cleanLabelPlan(f.labelPlan);
    await this._put(this.key(id, 'customer.json'), c);
    return c;
  }
  // Accept (or reopen, with entry = null) the risk of one finding.
  async setAcceptance(id, findingId, entry) {
    const c = await this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    if (!/^[A-Za-z0-9-]{1,120}$/.test(String(findingId || ''))) throw httpError(400, 'Invalid finding.');
    const map = { ...(c.acceptedRisks || {}) };
    if (entry) {
      const reason = str(entry.reason, 1000).trim();
      if (!reason) throw httpError(400, 'A reason is required to accept a risk.');
      const by = str(entry.by, 120).trim();
      if (!by) throw httpError(400, 'Who accepted the risk is required.');
      map[findingId] = { reason, by, at: new Date().toISOString() };
    } else delete map[findingId];
    c.acceptedRisks = map;
    await this._put(this.key(id, 'customer.json'), c);
    return c;
  }
  // Connect (or, with appId = null, disconnect) an app registration the customer created in their own tenant.
  async setCollectorApp(id, appId) {
    const c = await this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    if (appId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(appId))) throw httpError(400, 'Application (client) ID must be a GUID.');
      const now = new Date().toISOString();
      c.collectorApp = { appId: String(appId).toLowerCase(), connectedAt: now };
      c.collector = { tenant: c.tenantId, consentedAt: now, via: 'customer-app' };
    } else {
      if (c.collector && c.collector.via === 'customer-app') c.collector = null;
      delete c.collectorApp;
    }
    await this._put(this.key(id, 'customer.json'), c);
    return c;
  }
  async recordConsent(id, consent) {
    const c = await this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    c.collector = consent;
    await this._put(this.key(id, 'customer.json'), c);
    return c;
  }

  // A package is accepted only for the customer whose tenant ID it carries.
  async addPackage(id, pkg, via = 'imported') {
    const c = await this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    if (pkg.tenantId !== c.tenantId) throw httpError(409, `Package is for tenant ${pkg.tenantId}, but this customer is ${c.tenantId}. Nothing was imported.`);
    const file = `${new Date().toISOString().replace(/[:]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.json`;
    await this._put(this.key(id, 'packages', pkg.area, file), { ...pkg, import: { via, importedAt: new Date().toISOString() } });
    return { area: pkg.area, file };
  }
  async packageFiles(id, area) {
    if (!isArea(area)) throw httpError(400, 'Unknown area.');
    return (await this._names(this.key(id, 'packages', area))).filter((n) => FILE.test(n)).sort();
  }
  async readPackage(id, area, file) {
    if (!isArea(area) || !FILE.test(file)) throw httpError(400, 'Invalid package reference.');
    // Package files are never rewritten once imported, so they are cached in memory.
    const key = this.key(id, 'packages', area, file);
    if (!this._pkgCache) this._pkgCache = new Map();
    if (this._pkgCache.has(key)) return this._pkgCache.get(key);
    const p = await this._get(key);
    if (p) { this._pkgCache.set(key, p); if (this._pkgCache.size > 400) this._pkgCache.delete(this._pkgCache.keys().next().value); }
    return p;
  }
  async allPackages(id) {
    const perArea = await Promise.all(AREAS.map(async ({ id: area }) => {
      const files = await this.packageFiles(id, area);
      const pkgs = await Promise.all(files.map((file) => this.readPackage(id, area, file)));
      return pkgs.map((p, i) => (p ? { ...p, _file: files[i] } : null)).filter(Boolean);
    }));
    return perArea.flat();
  }

  // Assessment history: one small record per distinct assessed state, oldest first.
  async listAssessments(id) {
    const names = (await this._names(this.key(id, 'assessments'))).filter((n) => FILE.test(n)).sort().slice(-KEEP_ASSESSMENTS);
    if (!this._asmCache) this._asmCache = new Map();
    const recs = await Promise.all(names.map(async (n) => {
      const key = this.key(id, 'assessments', n);
      if (this._asmCache.has(key)) return this._asmCache.get(key);
      const r = await this._get(key);
      if (r) { this._asmCache.set(key, r); if (this._asmCache.size > 2000) this._asmCache.delete(this._asmCache.keys().next().value); }
      return r;
    }));
    return recs.filter(Boolean);
  }
  async addAssessment(id, record) {
    if (!(await this.getCustomer(id))) throw httpError(404, 'Customer not found.');
    const list = await this.listAssessments(id);
    if (list.length && list[list.length - 1].signature === record.signature) return { saved: false, record: list[list.length - 1] };
    const file = `${new Date(record.at).toISOString().replace(/[:]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.json`;
    await this._put(this.key(id, 'assessments', file), record);
    const names = (await this._names(this.key(id, 'assessments'))).filter((n) => FILE.test(n)).sort();
    for (const n of names.slice(0, Math.max(0, names.length - KEEP_ASSESSMENTS))) await this._del(this.key(id, 'assessments', n));
    return { saved: true, record };
  }

  // Baseline = the set of packages that were current when the consultant marked it.
  async setBaseline(id, refs) {
    const c = await this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    c.baseline = { setAt: new Date().toISOString(), refs };
    await this._put(this.key(id, 'customer.json'), c);
    return c;
  }
}

// PLATFORM_BACKEND=local (default) or azure. Azure loads lazily so local mode needs no packages.
function createStore(root, env = process.env) {
  const backend = String(env.PLATFORM_BACKEND || 'local').toLowerCase();
  if (backend === 'local') return new Store(root);
  if (backend === 'azure') { const { AzureStore } = require('./store.azure'); return new AzureStore(root || path.join(os.tmpdir(), 'purview-platform'), env); }
  throw new Error(`Unknown PLATFORM_BACKEND "${backend}". Use local or azure.`);
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function cleanTier(v) {
  if (v === undefined || v === null || v === '') return 'standard';
  if (!TIERS.tiers.some((t) => t.id === v)) throw httpError(400, 'Unknown baseline tier.');
  return v;
}
// Only the known input keys are kept, with bounded sizes, so the record cannot be used to store arbitrary data.
function cleanInputs(v) {
  const out = {};
  for (const d of TIERS.inputs) {
    const x = v && v[d.key]; if (x === undefined || x === null || x === '') continue;
    if (d.type === 'list') { const l = (Array.isArray(x) ? x : String(x).split(/\r?\n/)).map((s) => String(s).trim().slice(0, 200)).filter(Boolean); if (l.length > 100) throw httpError(400, `${d.label}: at most 100 entries.`); if (l.length) out[d.key] = l; }
    else if (d.type === 'number') { const n = Number(x); if (!Number.isFinite(n) || n < 0 || n > 100) throw httpError(400, `${d.label} must be a number from 0 to 100.`); out[d.key] = n; }
    else out[d.key] = String(x).trim().slice(0, 300);
  }
  return out;
}
// Customer label tailoring: baseline labels can be removed and customer-specific labels added.
function cleanLabelPlan(v) {
  const base = new Set(CATALOG.labels.map((l) => l.name));
  const removed = [...new Set((v && Array.isArray(v.removed) ? v.removed : []).map(String))];
  if (removed.some((n) => !base.has(n))) throw httpError(400, 'Unknown baseline label in the removal list.');
  const added = (v && Array.isArray(v.added) ? v.added : []).slice(0, 25).map((a) => {
    const name = str(a && a.name, 100);
    if (!name) throw httpError(400, 'Each added label needs a name.');
    if (base.has(name)) throw httpError(400, `"${name}" is already a baseline label.`);
    return { name, use: str(a.use, 300), marking: str(a.marking, 200), encryption: str(a.encryption, 200), sharing: str(a.sharing, 300), dlp: str(a.dlp, 300), devices: str(a.devices, 300) };
  });
  if (new Set(added.map((a) => a.name.toLowerCase())).size !== added.length) throw httpError(400, 'Added label names must be unique.');
  // What to do with each label the tenant already has: keep, rename, merge into a recommended label, retire, or review.
  const ACTIONS = ['keep', 'rename', 'merge', 'retire', 'review'];
  const existing = {};
  const src = v && v.existing && typeof v.existing === 'object' && !Array.isArray(v.existing) ? v.existing : {};
  for (const [k, e] of Object.entries(src).slice(0, 150)) {
    const name = str(k, 200); if (!name || !e) continue;
    const action = ACTIONS.includes(e.action) ? e.action : 'review';
    existing[name] = { action, target: str(e.target, 100), note: str(e.note, 300) };
  }
  return { removed, added, existing };
}
function str(v, max) { return v === undefined || v === null ? '' : String(v).trim().slice(0, max); }
function cleanDomain(v) {
  const s = str(v, 120).toLowerCase().replace(/^https?:\/\//, '').replace(/^.*@/, '').replace(/\/.*$/, '');
  if (s && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) throw httpError(400, 'Primary domain must look like contoso.com.');
  return s;
}
function spoFromDomain(d) {
  const label = String(d || '').split('.')[0];
  return label ? `https://${label}-admin.sharepoint.com` : '';
}
function cleanUrl(v) {
  const s = str(v, 300); if (!s) return '';
  let u; try { u = new URL(s); } catch { throw httpError(400, 'SharePoint admin URL is not a valid URL.'); }
  if (u.protocol !== 'https:') throw httpError(400, 'SharePoint admin URL must use https.');
  return u.origin;
}

module.exports = { Store, createStore, httpError };
