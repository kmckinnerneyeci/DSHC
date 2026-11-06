#!/usr/bin/env node
'use strict';
// Usage: node platform/tools/pack-export.js <export folder> --tenant-id <guid> --out <folder> [--toolkit-version 1.9]
const fs = require('fs');
const path = require('path');
const { pack } = require('../lib/exportpack');
const { validate, GUID } = require('../lib/package');

const a = process.argv.slice(2);
const opt = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const dir = a[0], out = opt('--out'), tenantId = opt('--tenant-id');
if (!dir || !out || !GUID.test(tenantId || '')) { console.error('Usage: pack-export.js <export folder> --tenant-id <guid> --out <folder> [--toolkit-version x.y]'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
for (const p of pack(dir, { tenantId, toolkitVersion: opt('--toolkit-version') })) {
  const errs = validate(p);
  if (errs.length) { console.error(`${p.area}: ${errs.join('; ')}`); process.exitCode = 1; continue; }
  const f = path.join(out, `package-${p.area}.json`);
  fs.writeFileSync(f, JSON.stringify(p));
  console.log(`${p.area}: ${p.datasets.length} datasets -> ${f}`);
}
