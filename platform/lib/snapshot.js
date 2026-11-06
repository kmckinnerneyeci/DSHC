'use strict';
// Snapshot: the newest good data for every dataset, merged across all imported packages.
// A newer package that failed a dataset never erases an older good one, so imports fill gaps.
const { AREAS } = require('./areas');

const STALE_DAYS = 30;

function build(packages, now = new Date()) {
  const areas = {};
  for (const a of AREAS) areas[a.id] = { id: a.id, label: a.label, needs: a.needs, state: 'missing', datasets: {}, packages: 0 };

  const sorted = [...packages].sort((x, y) => Date.parse(x.collectedAt) - Date.parse(y.collectedAt));
  for (const p of sorted) {
    const area = areas[p.area]; if (!area) continue;
    area.packages += 1;
    for (const d of p.datasets) {
      const prev = area.datasets[d.name];
      const entry = { name: d.name, status: d.status, itemCount: d.itemCount, note: d.note, source: d.source, collectedAt: p.collectedAt, collector: p.collector.account, via: p.import ? p.import.via : 'imported', pkg: { area: p.area, file: p._file } };
      if (d.status === 'Success' || !prev || prev.status !== 'Success') area.datasets[d.name] = entry;
    }
  }

  for (const area of Object.values(areas)) {
    const ds = Object.values(area.datasets);
    if (ds.length === 0) continue;
    const ok = ds.filter((d) => d.status === 'Success');
    const newest = ds.reduce((m, d) => (Date.parse(d.collectedAt) > m ? Date.parse(d.collectedAt) : m), 0);
    area.lastCollected = new Date(newest).toISOString();
    area.ok = ok.length; area.total = ds.length;
    if (ok.length === 0) area.state = 'failed';
    else if (ok.length < ds.length) area.state = 'partial';
    else area.state = (now - newest) / 86400000 > STALE_DAYS ? 'stale' : 'current';
    area.gaps = ds.filter((d) => d.status !== 'Success').map((d) => ({ name: d.name, status: d.status, reason: d.note || '' }));
  }
  return { generatedAt: now.toISOString(), staleDays: STALE_DAYS, areas };
}

// Reads one dataset's data from the packages that supplied it.
function dataFor(packages, snapshot, area, name) {
  const e = snapshot.areas[area] && snapshot.areas[area].datasets[name];
  if (!e || e.status !== 'Success') return undefined;
  const p = packages.find((x) => x.area === e.pkg.area && x._file === e.pkg.file);
  const d = p && p.datasets.find((x) => x.name === name);
  return d ? d.data : undefined;
}

module.exports = { build, dataFor, STALE_DAYS };
