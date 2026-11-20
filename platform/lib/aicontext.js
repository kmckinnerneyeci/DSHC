'use strict';
// AI review export: one self-describing JSON document with the findings, collection status and the collected
// data of a customer, laid out so an assistant (Copilot) can reason over it for context and troubleshooting.
// Contains tenant data (names, UPNs): internal use only, never commit it.
const GUIDE = [
  'ECI Microsoft Purview review: data export for AI-assisted analysis. Internal use; contains customer tenant data.',
  'Read order: customer -> summary -> findings (what is wrong and why) -> collection (what was and was not collected, with reasons) -> licensing -> trend -> data (raw collected datasets).',
  'findings[].status: pass | warn | fail | unknown | accepted (customer accepted the risk; see acceptedRisk). A finding with status unknown usually means a dataset is missing: check collection.gaps.',
  'collection.areas[].datasets[].status other than Success carries the reason in note. Skipped/Failed items are usually missing licence, role or consent, not a tenant fault.',
  'data is keyed by Area/Dataset and holds the newest good rows for that dataset (itemCount, collectedAt, rows). Empty and null fields are removed. If truncated is set, rowsIncluded is less than itemCount; request the full export (?full=1) for every row.',
  'Label priority: a higher number is more sensitive. DLP policies in simulation mode do not raise alerts in the DLP console.',
];

// Drop null, empty-string and empty-array/object values to save tokens.
function slimValue(v, depth = 0) {
  if (v === null || v === undefined || v === '') return undefined;
  if (Array.isArray(v)) { const a = v.map((x) => slimValue(x, depth + 1)).filter((x) => x !== undefined); return a.length ? a : undefined; }
  if (typeof v === 'object') {
    if (depth > 8) return undefined;
    const o = {};
    for (const [k, x] of Object.entries(v)) { const s = slimValue(x, depth + 1); if (s !== undefined) o[k] = s; }
    return Object.keys(o).length ? o : undefined;
  }
  return v;
}

function build({ customer, snap, getData, model, licensing, records = [], full = false, rowCap = 200, now = new Date() }) {
  const f = (model && model.findings) || { findings: [] };
  const data = {};
  for (const a of Object.values(snap.areas)) {
    for (const d of Object.values(a.datasets)) {
      if (d.status !== 'Success') continue;
      const rows = getData(a.id, d.name);
      if (rows === undefined) continue;
      const list = Array.isArray(rows) ? rows : null;
      const cut = list && !full && list.length > rowCap;
      (data[a.id] = data[a.id] || {})[d.name] = {
        itemCount: d.itemCount, collectedAt: d.collectedAt,
        ...(cut ? { truncated: true, rowsIncluded: rowCap } : {}),
        rows: slimValue(cut ? list.slice(0, rowCap) : rows) || [],
      };
    }
  }
  return {
    guide: GUIDE,
    generatedAt: now.toISOString(),
    customer: {
      name: customer.name, tenantId: customer.tenantId, primaryDomain: customer.primaryDomain || '', spoAdminUrl: customer.spoAdminUrl || '',
      tier: customer.tier, tierName: model && model.tier, stage: model && model.stage,
      inputs: customer.inputs || {}, baselineSetAt: customer.baseline ? customer.baseline.setAt : null,
      connection: customer.collectorApp ? 'customer-owned app registration' : customer.collector ? 'shared ECI collector app' : 'not connected',
    },
    summary: f.summary || null,
    findings: (f.findings || []).map((x) => slimValue({
      id: x.id, status: x.status, severity: x.severity, topic: x.topic, title: x.title, detail: x.detail, requirement: x.requirement,
      recommendation: x.recommendation, why: x.why, where: x.where, change: x.change, acceptedRisk: x.acceptedRisk,
    }) || {}),
    collection: {
      areas: Object.values(snap.areas).map((a) => ({
        id: a.id, label: a.label, state: a.state, lastCollected: a.lastCollected || null, needs: a.needs,
        datasets: Object.values(a.datasets).map((d) => slimValue({ name: d.name, status: d.status, itemCount: d.itemCount, note: d.note, collectedAt: d.collectedAt, via: d.via })),
      })),
      gaps: Object.values(snap.areas).flatMap((a) => (a.gaps || []).map((g) => ({ area: a.id, ...slimValue(g) }))),
    },
    licensing: slimValue(licensing) || null,
    trend: records.map((r) => ({ at: r.at, tier: r.tier, stage: r.stage, score: r.summary && r.summary.score, counts: r.summary })),
    data,
  };
}

function text(doc) {
  // One line per dataset keeps the file diff-able and lets tools read it by line; the outer structure stays valid JSON.
  const { data, ...rest } = doc;
  const head = JSON.stringify(rest, null, 1).replace(/\n}$/, '');
  const lines = [];
  for (const [area, sets] of Object.entries(data)) for (const [name, v] of Object.entries(sets)) lines.push(`  ${JSON.stringify(`${area}/${name}`)}: ${JSON.stringify(v)}`);
  return `${head},\n "data": {\n${lines.join(',\n')}\n }\n}\n`;
}

module.exports = { build, text, slimValue };
