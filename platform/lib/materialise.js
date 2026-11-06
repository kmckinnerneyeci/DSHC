'use strict';
// Writes a customer's snapshot back out as an export folder (manifest.csv, manifest.json, run-info.json, json/)
// so the offline Python tools in tools/ can read it. Used only for a temporary working folder.
const fs = require('fs');
const path = require('path');
const snapshot = require('./snapshot');

const csv = (v) => `"${String(v === undefined || v === null ? '' : v).replace(/"/g, '""')}"`;

function write(dir, customer, packages, snap) {
  fs.mkdirSync(path.join(dir, 'json'), { recursive: true });
  const rows = [];
  let newest = 0;
  for (const a of Object.values(snap.areas)) {
    // Licensing data is collected under the Tenant area by the toolkit.
    const outArea = a.id === 'Licensing' ? 'Tenant' : a.id;
    for (const d of Object.values(a.datasets)) {
      const base = `${outArea}-${d.name}`.replace(/[^\w-]/g, '_');
      let file = '';
      if (d.status === 'Success') {
        const data = snapshot.dataFor(packages, snap, a.id, d.name);
        if (data !== undefined) { file = `json/${base}.json`; fs.writeFileSync(path.join(dir, file), JSON.stringify(Array.isArray(data) ? data : [data])); }
      }
      newest = Math.max(newest, Date.parse(d.collectedAt) || 0);
      rows.push({ Area: outArea, Name: d.name, Status: d.status, ItemCount: d.itemCount || 0, Source: d.source || '', File: file, Note: d.note || '', CollectedAt: d.collectedAt });
    }
  }
  const head = ['Area', 'Name', 'Status', 'ItemCount', 'Source', 'File', 'Note', 'CollectedAt'];
  fs.writeFileSync(path.join(dir, 'manifest.csv'), [head.map(csv).join(','), ...rows.map((r) => head.map((h) => csv(r[h])).join(','))].join('\r\n'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(rows));
  fs.writeFileSync(path.join(dir, 'run-info.json'), JSON.stringify({ TenantLabel: customer.name, StartedAt: new Date(newest || Date.now()).toISOString(), Phases: Object.values(snap.areas).filter((a) => a.state !== 'missing').map((a) => a.id) }));
  return rows.length;
}

module.exports = { write };
