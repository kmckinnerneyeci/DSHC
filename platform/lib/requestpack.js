'use strict';
// Converts a returned review-request zip (request-manifest.json + json/<CheckId>.json) into collection packages.
// The zip carries no tenant id, so the customer's own tenant id is used; checksums are verified when present.
const crypto = require('crypto');
const { readZip } = require('./unzip');
const { SCHEMA } = require('./package');

const LICENSING = /licen|sku|serviceplan/i;
const text = (b) => b.toString('utf8').replace(/^﻿/, '');

function isRequestZip(entries) { return entries.has('request-manifest.json'); }

function verifyChecksums(entries) {
  const sums = entries.get('CHECKSUMS.sha256');
  if (!sums) return [];
  const bad = [];
  for (const line of text(sums).split(/\r?\n/)) {
    const m = /^([0-9A-Fa-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (!m) continue;
    if (m[2] === 'run-log.txt') continue; // the log is still written to after the checksums are taken
    const f = entries.get(m[2].replace(/\\/g, '/'));
    if (!f || crypto.createHash('sha256').update(f).digest('hex').toLowerCase() !== m[1].toLowerCase()) bad.push(m[2]);
  }
  return bad;
}

function fromRequestZip(buf, { tenantId }) {
  let entries = readZip(buf);
  const root = [...entries.keys()].find((k) => /(^|\/)request-manifest\.json$/.test(k));
  if (root && root !== 'request-manifest.json') {
    const base = root.slice(0, -'request-manifest.json'.length);
    entries = new Map([...entries].filter(([k]) => k.startsWith(base)).map(([k, v]) => [k.slice(base.length), v]));
  }
  if (!isRequestZip(entries)) throw new Error('This zip is not a review request package (request-manifest.json is missing).');
  const bad = verifyChecksums(entries);
  if (bad.length) throw new Error(`Checksum mismatch, the package was changed after it was created: ${bad.join(', ')}.`);
  const man = JSON.parse(text(entries.get('request-manifest.json')));
  const byArea = new Map();
  for (const c of man.Checks || []) {
    const i = String(c.Id || '').indexOf('-');
    if (i < 1) continue;
    let area = c.Id.slice(0, i);
    const name = c.Id.slice(i + 1).replace(/[^A-Za-z0-9._-]/g, '-');
    if (area === 'Tenant' && LICENSING.test(name)) area = 'Licensing';
    const d = { name, status: c.Status === 'Success' ? 'Success' : c.Status === 'Skipped' || c.Status === 'NotRun' ? 'Skipped' : 'Failed', itemCount: Number(c.Items) || 0, source: c.Command || undefined, note: c.Note || undefined };
    if (d.status === 'Success') {
      const f = entries.get(`json/${c.Id}.json`);
      if (f) d.data = JSON.parse(text(f)); else { d.status = 'Failed'; d.note = 'Data file missing from the package.'; }
    }
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push(d);
  }
  const at = new Date(Date.parse(man.RunAt) || Date.now()).toISOString();
  const req = man.Request || {};
  return [...byArea].map(([area, datasets]) => ({
    schema: SCHEMA, area, tenantId, collectedAt: at,
    collector: { account: `Review request ${req.Bundle || ''}`.trim() },
    toolkitVersion: String(man.ToolkitVersion || req.ToolkitVersion || 'request'), datasets,
  }));
}

module.exports = { fromRequestZip };
