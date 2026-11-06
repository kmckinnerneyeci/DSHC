'use strict';
// Assessment history: score, per-finding change classification and trend. Pure functions, no I/O.
const crypto = require('crypto');

const RANK = { fail: 1, warn: 2, pass: 3 };

// Share of assessed findings that are aligned; "improve" counts half. Not assessed findings are excluded.
function summarise(items) {
  const c = { pass: 0, warn: 0, fail: 0, unknown: 0 };
  for (const s of Object.values(items)) if (s in c) c[s] += 1;
  const assessed = c.pass + c.warn + c.fail;
  return { ...c, assessed, score: assessed ? Math.round((100 * (c.pass + 0.5 * c.warn)) / assessed) : null };
}

const signature = (tier, items) =>
  crypto.createHash('sha1').update(tier + '|' + Object.keys(items).sort().map((k) => `${k}=${items[k]}`).join(';')).digest('hex').slice(0, 16);

function makeRecord({ at, tier, stage, items }) {
  return { at, tier, stage: stage || null, summary: summarise(items), items, signature: signature(tier, items) };
}

// change: new | open | improved | resolved | regressed | stable | unassessed (vs. a previous item map, or null)
function classify(current, previous) {
  if (current === 'unknown') return 'unassessed';
  if (current === 'pass') return previous === 'warn' || previous === 'fail' ? 'resolved' : 'stable';
  if (!previous || previous === 'unknown') return 'new';
  if (previous === 'pass') return 'regressed';
  if (previous === current) return 'open';
  return RANK[current] > RANK[previous] ? 'improved' : 'regressed';
}

// The comparison point is the latest saved record that differs from the live state.
function previousRecord(records, liveSignature) {
  const list = records || [];
  if (!list.length) return null;
  const last = list[list.length - 1];
  if (last.signature !== liveSignature) return last;
  return list.length > 1 ? list[list.length - 2] : null;
}

const trend = (records) => (records || []).map((r) => ({ at: r.at, score: r.summary.score, pass: r.summary.pass, warn: r.summary.warn, fail: r.summary.fail, tier: r.tier }));

module.exports = { summarise, signature, makeRecord, classify, previousRecord, trend };
