'use strict';
// Requirement coverage: rates plain-language requirements (config/requirement-profiles.json) from check results.
// Checks are run at the highest tier so a requirement the customer asked for is judged even when it sits
// above their target tier.
const PROFILES = require('../config/requirement-profiles.json');
const checks = require('./checks');
const GAP = require('../config/gap-titles.json');
const FCFG = require('../config/findings.json');

const TOP = checks.TIERS.tiers[checks.TIERS.tiers.length - 1].id;

function rate(statuses) {
  const scored = statuses.filter((s) => s === 'pass' || s === 'warn' || s === 'fail');
  if (!scored.length) return 'Not assessed';
  if (scored.every((s) => s === 'pass')) return 'Covered';
  if (scored.every((s) => s === 'fail')) return 'Gap';
  return 'Partly';
}

function featureStatus(f) {
  if (!f || f.licensed == null) return { status: 'unknown', detail: f && f.note ? f.note : 'Licensing not assessed.' };
  if (!f.licensed) return { status: 'fail', detail: 'No licence found. Microsoft charges apply per user.' };
  if (f.coverage != null && f.coverage < 100) return { status: 'warn', detail: `Licensed for ${f.coverage}% of enabled users. Purview licensing is per user.` };
  return { status: 'pass', detail: `Licensed${f.coverage != null ? ` for ${f.coverage}% of enabled users` : ''}.` };
}

// get(area, name), customer, lic (licensing.review output) -> [{ id, name, requirements: [...] }]
function coverage(get, customer, lic, now = Date.now()) {
  const res = checks.run(get, { ...(customer || {}), tier: TOP }, lic, now);
  const byId = Object.fromEntries(res.checks.map((c) => [c.id, c]));
  const feats = Object.fromEntries(((lic && lic.assessed && lic.features) || []).map((f) => [f.id, f]));
  return PROFILES.profiles.map((p) => {
    const requirements = p.requirements.map((r) => {
      const evidence = [
        ...(r.checks || []).filter((id) => byId[id]).map((id) => {
          const c = byId[id], g = GAP.checks[id];
          return { id, title: c.title, status: c.status, detail: c.detail, recommendation: c.recommendation, why: FCFG.topicWhy[c.topic] || '', problem: g && g[c.status] || '' };
        }),
        ...(r.features || []).map((id) => { const f = feats[id]; return { id, title: f ? f.label : id, ...featureStatus(f) }; }),
      ];
      return { id: r.id, text: r.text, optional: Boolean(r.optional), rating: rate(evidence.map((e) => e.status)), evidence };
    });
    const counts = {}; for (const r of requirements) if (!r.optional) counts[r.rating] = (counts[r.rating] || 0) + 1;
    return { id: p.id, name: p.name, counts, requirements };
  });
}

module.exports = { coverage, rate, PROFILES };
