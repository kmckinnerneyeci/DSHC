'use strict';
// File-backed store. Layout is shaped so each method can later move to Azure Table/Blob storage unchanged:
//   customers/<id>/customer.json
//   customers/<id>/packages/<area>/<stamp>-<rand>.json   (every import is kept as history)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isArea } = require('./areas');
const { GUID } = require('./package');
const TIERS = require('../config/tiers.json');
const CATALOG = require('../config/catalog.json');

const ID = /^[a-z0-9][a-z0-9-]{2,63}$/;
const FILE = /^[0-9TZ.-]+-[a-f0-9]{8}\.json$/;

class Store {
  constructor(root) { this.root = path.resolve(root); fs.mkdirSync(path.join(this.root, 'customers'), { recursive: true }); }

  dir(id) { if (!ID.test(id)) throw httpError(400, 'Invalid customer id.'); return path.join(this.root, 'customers', id); }
  writeJson(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const t = `${file}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(obj, null, 2)); fs.renameSync(t, file); }
  readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }

  listCustomers() {
    const base = path.join(this.root, 'customers');
    return fs.readdirSync(base).filter((n) => ID.test(n)).map((n) => this.getCustomer(n)).filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  getCustomer(id) { return this.readJson(path.join(this.dir(id), 'customer.json')); }

  createCustomer(f) {
    const name = String(f.name || '').trim();
    if (!name || name.length > 120) throw httpError(400, 'Customer name is required (up to 120 characters).');
    if (!GUID.test(String(f.tenantId || ''))) throw httpError(400, 'Tenant ID must be a GUID.');
    const tenantId = f.tenantId.toLowerCase();
    if (this.listCustomers().some((c) => c.tenantId === tenantId)) throw httpError(409, 'A customer with this tenant ID already exists.');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'customer';
    const id = `${slug}-${crypto.randomBytes(3).toString('hex')}`;
    const customer = { id, name, tenantId, spoAdminUrl: cleanUrl(f.spoAdminUrl), primaryDomain: str(f.primaryDomain, 120), contacts: str(f.contacts, 500), notes: str(f.notes, 2000), tier: cleanTier(f.tier), inputs: cleanInputs(f.inputs), createdAt: new Date().toISOString(), baseline: null };
    this.writeJson(path.join(this.dir(id), 'customer.json'), customer);
    return customer;
  }
  updateCustomer(id, f) {
    const c = this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    if (f.name !== undefined) { const n = String(f.name).trim(); if (!n || n.length > 120) throw httpError(400, 'Invalid name.'); c.name = n; }
    if (f.spoAdminUrl !== undefined) c.spoAdminUrl = cleanUrl(f.spoAdminUrl);
    for (const k of ['primaryDomain', 'contacts', 'notes']) if (f[k] !== undefined) c[k] = str(f[k], k === 'primaryDomain' ? 120 : 2000);
    if (f.tier !== undefined) c.tier = cleanTier(f.tier);
    if (f.inputs !== undefined) c.inputs = cleanInputs(f.inputs);
    if (f.labelPlan !== undefined) c.labelPlan = cleanLabelPlan(f.labelPlan);
    this.writeJson(path.join(this.dir(id), 'customer.json'), c);
    return c;
  }

  // A package is accepted only for the customer whose tenant ID it carries.
  addPackage(id, pkg, via = 'imported') {
    const c = this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    if (pkg.tenantId !== c.tenantId) throw httpError(409, `Package is for tenant ${pkg.tenantId}, but this customer is ${c.tenantId}. Nothing was imported.`);
    const file = `${new Date().toISOString().replace(/[:]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.json`;
    this.writeJson(path.join(this.dir(id), 'packages', pkg.area, file), { ...pkg, import: { via, importedAt: new Date().toISOString() } });
    return { area: pkg.area, file };
  }
  packageFiles(id, area) {
    if (!isArea(area)) throw httpError(400, 'Unknown area.');
    const d = path.join(this.dir(id), 'packages', area);
    return fs.existsSync(d) ? fs.readdirSync(d).filter((n) => FILE.test(n)).sort() : [];
  }
  readPackage(id, area, file) {
    if (!isArea(area) || !FILE.test(file)) throw httpError(400, 'Invalid package reference.');
    return this.readJson(path.join(this.dir(id), 'packages', area, file));
  }
  allPackages(id) {
    const out = [];
    for (const { id: area } of require('./areas').AREAS) for (const file of this.packageFiles(id, area)) { const p = this.readPackage(id, area, file); if (p) out.push({ ...p, _file: file }); }
    return out;
  }

  // Assessment history: one small record per distinct assessed state, oldest first.
  listAssessments(id) {
    const d = path.join(this.dir(id), 'assessments');
    if (!fs.existsSync(d)) return [];
    return fs.readdirSync(d).filter((n) => FILE.test(n)).sort().slice(-200).map((n) => this.readJson(path.join(d, n))).filter(Boolean);
  }
  addAssessment(id, record) {
    if (!this.getCustomer(id)) throw httpError(404, 'Customer not found.');
    const list = this.listAssessments(id);
    if (list.length && list[list.length - 1].signature === record.signature) return { saved: false, record: list[list.length - 1] };
    const file = `${new Date(record.at).toISOString().replace(/[:]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.json`;
    this.writeJson(path.join(this.dir(id), 'assessments', file), record);
    const d = path.join(this.dir(id), 'assessments');
    const names = fs.readdirSync(d).filter((n) => FILE.test(n)).sort();
    for (const n of names.slice(0, Math.max(0, names.length - 200))) fs.rmSync(path.join(d, n), { force: true });
    return { saved: true, record };
  }

  // Baseline = the set of packages that were current when the consultant marked it.
  setBaseline(id, refs) {
    const c = this.getCustomer(id); if (!c) throw httpError(404, 'Customer not found.');
    c.baseline = { setAt: new Date().toISOString(), refs };
    this.writeJson(path.join(this.dir(id), 'customer.json'), c);
    return c;
  }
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
  return { removed, added };
}
function str(v, max) { return v === undefined || v === null ? '' : String(v).trim().slice(0, max); }
function cleanUrl(v) {
  const s = str(v, 300); if (!s) return '';
  let u; try { u = new URL(s); } catch { throw httpError(400, 'SharePoint admin URL is not a valid URL.'); }
  if (u.protocol !== 'https:') throw httpError(400, 'SharePoint admin URL must use https.');
  return u.origin;
}

module.exports = { Store, httpError };
