'use strict';
// Converts an existing review export folder (manifest.csv + json/) into per-area collection packages.
// Lets the platform use data collected before native packages exist; the output is plain JSON files.
const fs = require('fs');
const path = require('path');
const { SCHEMA } = require('./package');

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const [head, ...rest] = rows.filter((r) => r.some((x) => x !== ''));
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const LICENSING = /licen|sku|serviceplan/i;

function pack(exportDir, { tenantId, toolkitVersion } = {}) {
  const manifest = parseCsv(fs.readFileSync(path.join(exportDir, 'manifest.csv'), 'utf8').replace(/^﻿/, ''));
  const info = fs.existsSync(path.join(exportDir, 'run-info.json')) ? readJson(path.join(exportDir, 'run-info.json')) : {};
  const byArea = new Map();
  for (const m of manifest) {
    const area = m.Area === 'Tenant' && LICENSING.test(m.Name) ? 'Licensing' : m.Area;
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push(m);
  }
  const packages = [];
  for (const [area, items] of byArea) {
    const datasets = items.map((m) => {
      const d = { name: m.Name.replace(/[^A-Za-z0-9._-]/g, '-'), status: m.Status === 'Success' ? 'Success' : m.Status === 'Skipped' ? 'Skipped' : 'Failed', itemCount: Number(m.ItemCount) || 0, source: m.Source || undefined, note: m.Note || undefined };
      if (d.status === 'Success') {
        const f = path.join(exportDir, m.File || '');
        if (m.File && fs.existsSync(f) && path.resolve(f).startsWith(path.resolve(exportDir) + path.sep)) d.data = readJson(f);
        else { d.status = 'Failed'; d.note = 'Data file missing from export.'; }
      }
      return d;
    });
    const times = items.map((m) => Date.parse(m.CollectedAt)).filter((t) => !Number.isNaN(t));
    const collectedAt = new Date(times.length ? Math.max(...times) : Date.parse(info.FinishedAt || info.StartedAt) || Date.now()).toISOString();
    packages.push({
      schema: SCHEMA, area, tenantId, tenantName: info.TenantLabel, collectedAt,
      collector: { account: info.RunBy || 'unknown', machine: info.Machine },
      toolkitVersion: info.ToolkitVersion || toolkitVersion || 'unknown', datasets,
    });
  }
  return packages;
}

module.exports = { pack, parseCsv };
