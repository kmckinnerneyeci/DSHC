'use strict';
// Collection package: the unit a collector hands to the app. Self-describing, read-only data, no secrets.
const { isArea } = require('./areas');

const SCHEMA = 'purview-collection-package/1';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['Success', 'Failed', 'Skipped']);
const SECRET_KEY = /(password|secret|access_?token|refresh_?token|private_?key)/i;

function validate(pkg) {
  const errors = [];
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return ['Package must be a JSON object.'];
  if (pkg.schema !== SCHEMA) errors.push(`schema must be "${SCHEMA}".`);
  if (!isArea(pkg.area)) errors.push('area is missing or not a known collection area.');
  if (!GUID.test(String(pkg.tenantId || ''))) errors.push('tenantId must be a GUID.');
  if (!pkg.collectedAt || Number.isNaN(Date.parse(pkg.collectedAt))) errors.push('collectedAt must be a date/time.');
  if (!pkg.collector || typeof pkg.collector.account !== 'string' || !pkg.collector.account) errors.push('collector.account is required.');
  if (typeof pkg.toolkitVersion !== 'string' || !pkg.toolkitVersion) errors.push('toolkitVersion is required.');
  if (!Array.isArray(pkg.datasets) || pkg.datasets.length === 0) errors.push('datasets must be a non-empty array.');
  else {
    const seen = new Set();
    pkg.datasets.forEach((d, i) => {
      if (!d || typeof d.name !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(d.name)) { errors.push(`datasets[${i}].name is invalid.`); return; }
      if (seen.has(d.name)) errors.push(`datasets[${i}].name "${d.name}" is duplicated.`);
      seen.add(d.name);
      if (!STATUSES.has(d.status)) errors.push(`datasets[${i}] (${d.name}): status must be Success, Failed or Skipped.`);
      if (d.status === 'Success' && d.data === undefined) errors.push(`datasets[${i}] (${d.name}): Success needs data.`);
    });
  }
  if (errors.length === 0 && containsSecret(pkg.datasets)) errors.push('Package appears to contain a secret or token field; remove it and re-export.');
  return errors;
}

function containsSecret(v, depth = 0) {
  if (depth > 12 || v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.some((x) => containsSecret(x, depth + 1));
  return Object.keys(v).some((k) => (SECRET_KEY.test(k) && typeof v[k] === 'string' && v[k].length > 0) || containsSecret(v[k], depth + 1));
}

function normalise(pkg) {
  return {
    schema: SCHEMA,
    area: pkg.area,
    tenantId: pkg.tenantId.toLowerCase(),
    tenantName: pkg.tenantName || undefined,
    collectedAt: new Date(pkg.collectedAt).toISOString(),
    collector: { account: pkg.collector.account, machine: pkg.collector.machine || undefined },
    toolkitVersion: pkg.toolkitVersion,
    datasets: pkg.datasets.map((d) => ({
      name: d.name,
      status: d.status,
      itemCount: Number.isFinite(d.itemCount) ? d.itemCount : (Array.isArray(d.data) ? d.data.length : (d.data == null ? 0 : 1)),
      source: d.source || undefined,
      note: d.note || undefined,
      data: d.status === 'Success' ? d.data : undefined,
    })),
  };
}

module.exports = { SCHEMA, GUID, validate, normalise };
