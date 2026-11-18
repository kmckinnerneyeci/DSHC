'use strict';
// Findings: one stable list drawn from the assessment checks and the Baseline Catalog capabilities
// (labels and label-independent protections). Pure functions over the catalog model.
const CFG = require('../config/findings.json');
const history = require('./history');

const GAP = require('../config/gap-titles.json');
const HIGH = new Set(CFG.highImpact);
const slug = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
const SEV_RANK = { High: 1, Medium: 2, Low: 3, None: 4 };

function severity(id, status, always) {
  if (status === 'fail') return always || HIGH.has(id) ? 'High' : 'Medium';
  if (status === 'warn') return HIGH.has(id) ? 'Medium' : 'Low';
  return 'None';
}

// A requirement reads as a goal ("Labels are published to users"). When it is not met the finding must state the problem instead.
function findingTitle(id, status, requirement, fill) {
  if (status !== 'fail' && status !== 'warn') return requirement;
  if (fill) return GAP[`${fill.kind}${status === 'fail' ? 'Fail' : 'Warn'}`].replace('{name}', fill.name);
  const g = GAP.checks[id];
  return g ? g[status] : requirement;
}

function fromModel(m) {
  const out = [];
  for (const c of m.checks) {
    if (c.status === 'beyond') continue;
    out.push({
      id: c.id, kind: 'check', topic: c.topic, title: findingTitle(c.id, c.status, c.title), requirement: c.title, status: c.status, severity: severity(c.id, c.status),
      detail: c.detail, recommendation: c.recommendation, why: CFG.topicWhy[c.topic] || '', where: CFG.topicWhere[c.topic] || '',
      learn: c.learn || [], tier: c.tier,
    });
  }
  for (const r of m.labels.rows) {
    if (!r.inTier) continue;
    const id = `CAP-LBL-${slug(r.name)}`;
    let status = 'unknown'; let detail = 'Label data was not collected, so this label could not be checked.';
    if (r.status === 'In place') { status = r.encNote ? 'warn' : 'pass'; detail = r.encNote || `Found as "${r.found}".`; }
    else if (r.status === 'Missing') { status = 'fail'; detail = 'This label from the recommended set was not found.'; }
    out.push({
      id, kind: 'capability', topic: 'Sensitivity labels', title: findingTitle(id, status, `Label: ${r.name}`, { kind: 'label', name: r.name }), requirement: `Label: ${r.name}`, status, severity: severity(id, status),
      detail, recommendation: status === 'pass' ? '' : `Create or align the "${r.name}" label. Intended use: ${r.use} Protection: encryption ${r.encryption || 'not set'}, marking ${r.marking || 'not set'}, external sharing ${r.sharing || 'not set'}.`,
      why: CFG.capabilityWhy.label, where: CFG.topicWhere['Sensitivity labels'], learn: [], tier: r.custom ? 'Customer-specific' : r.tiers,
    });
  }
  for (const p of m.protections) {
    if (!p.inTier) continue;
    const id = `CAP-PRT-${slug(p.name)}`;
    const always = /all/i.test(p.tiers);
    let status = 'unknown'; let detail = 'DLP policies were not collected, so this protection could not be checked.';
    if (p.status === 'Active') { status = 'pass'; detail = `Enforced by: ${p.found.join('; ')}.`; }
    else if (p.status === 'Simulation only') { status = 'warn'; detail = `Only in simulation (${p.found.join('; ')}). Simulation alerts appear on the simulation tab only and do not reach the DLP alerts console or Microsoft Defender, so nothing is being enforced or escalated yet.`; }
    else if (p.status === 'Disabled') { status = 'fail'; detail = `Matching policies exist but are switched off (${p.found.join('; ')}).`; }
    else if (p.status === 'Not found') { status = 'fail'; detail = 'No matching policy was found. A policy that protects the same content under a different name may exist; confirm before acting.'; }
    out.push({
      id, kind: 'capability', topic: 'Data loss prevention', title: findingTitle(id, status, `Protection: ${p.name}`, { kind: 'protection', name: p.name }), requirement: `Protection: ${p.name}`, status, severity: severity(id, status, always),
      detail, recommendation: status === 'pass' ? '' : `Move to enforcement with audit-only actions and alerts first, then tighten. Detects: ${p.detects}. Recommended response: ${p.response}`,
      why: CFG.capabilityWhy.protection, where: CFG.topicWhere['Data loss prevention'], learn: [], tier: p.tiers,
    });
  }
  return out;
}

// A customer can accept the risk of an open finding. It then leaves the open list and the roadmap and is reported separately.
function applyAccepted(list, accepted) {
  if (!accepted) return list;
  return list.map((f) => {
    const a = accepted[f.id];
    if (!a || (f.status !== 'fail' && f.status !== 'warn')) return f;
    return { ...f, status: 'accepted', acceptedRisk: { reason: a.reason, by: a.by || '', at: a.at, wasStatus: f.status } };
  });
}

const itemsOf = (list) => Object.fromEntries(list.map((f) => [f.id, f.status]));

// previous / baseline: item maps ({id: status}) or null.
function annotate(list, previous, baseline) {
  return list.map((f) => ({
    ...f,
    change: previous ? history.classify(f.status, previous[f.id]) : null,
    sinceBaseline: baseline ? history.classify(f.status, baseline[f.id]) : null,
  }));
}

function build(m, { records = [], baselineItems = null, accepted = null } = {}) {
  const base = fromModel(m);
  const items = itemsOf(base);
  const live = history.makeRecord({ at: new Date().toISOString(), tier: m.tierId, stage: m.stage, items });
  const prev = history.previousRecord(records, live.signature);
  const list = applyAccepted(annotate(base, prev ? prev.items : null, baselineItems), accepted)
    .sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.topic.localeCompare(b.topic) || a.id.localeCompare(b.id));
  const open = list.filter((f) => f.status === 'fail' || f.status === 'warn');
  const count = (fn) => list.filter(fn).length;
  return {
    summary: live.summary,
    signature: live.signature,
    previous: prev ? { at: prev.at, tier: prev.tier, score: prev.summary.score } : null,
    baselineCompared: Boolean(baselineItems),
    trend: history.trend(records),
    changes: {
      resolved: count((f) => f.change === 'resolved'), improved: count((f) => f.change === 'improved'),
      regressed: count((f) => f.change === 'regressed'), new: count((f) => f.change === 'new'),
    },
    bySeverity: { High: count((f) => f.severity === 'High' && f.status !== 'accepted'), Medium: count((f) => f.severity === 'Medium' && f.status !== 'accepted'), Low: count((f) => f.severity === 'Low' && f.status !== 'accepted') },
    open: open.length,
    acceptedCount: count((f) => f.status === 'accepted'),
    findings: list,
  };
}

module.exports = { build, fromModel, itemsOf, severity, applyAccepted };
