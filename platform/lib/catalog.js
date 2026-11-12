'use strict';
// Per-customer Baseline Catalog report: the ECI Purview Baseline Catalog (config/catalog.json) filled in from
// the customer's collected data. Read-only; works from the stored snapshot. Missing data is "Not assessed",
// never a pass.
const CAT = require('../config/catalog.json');
const { BRAND, logoDataUri, fontFaceCss, cssVars } = require('./brand');
const checksLib = require('./checks');
const dlpLib = require('./dlprules');
const reqLib = require('./requirements');

const arr = (v) => (Array.isArray(v) ? v : v && Array.isArray(v.value) ? v.value : v ? [v] : []);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLowerCase().replace(/[\u2013\u2014\/]/g, '-').replace(/\s+/g, ' ').trim();
const minRank = (t) => (/all/i.test(t) ? 1 : /standard/i.test(t) ? 2 : /advanced/i.test(t) ? 3 : 4);
const mode = (p) => String(p.Mode || (p.Enabled === false ? 'Disable' : 'Enable'));

function labelDefs(plan) {
  const removed = new Set((plan && plan.removed) || []);
  const base = CAT.labels.filter((l) => !removed.has(l.name)).map((l) => ({ ...l, custom: false }));
  const added = ((plan && plan.added) || []).map((a) => ({ ...a, match: `^${norm(a.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, tiers: 'All', custom: true }));
  return { defs: base.concat(added), removed: CAT.labels.filter((l) => removed.has(l.name)).map((l) => l.name) };
}

function labelModel(get, rank, plan) {
  const { defs, removed } = labelDefs(plan);
  const raw = get('InfoProtection', 'SensitivityLabels');
  if (raw === undefined) return { assessed: false, removed, rows: defs.map((l) => ({ ...l, inTier: minRank(l.tiers) <= rank, status: 'Not assessed' })), extra: [], tenant: [] };
  const labels = arr(raw).filter((l) => !l.Disabled).map((l) => {
    const name = l.DisplayName || l.Name;
    const full = l.ParentLabelDisplayName ? `${l.ParentLabelDisplayName} - ${name}` : name;
    return { name, full, norm: norm(full), parent: !!l.IsParent || (!l.ParentLabelDisplayName && !l.ParentId), encrypted: l.EncryptionEnabled === true || String(l.EncryptionEnabled).toLowerCase() === 'true' };
  });
  const used = new Set();
  const rows = defs.map((l) => {
    const re = new RegExp(l.match, 'i');
    const hit = labels.find((x) => !used.has(x) && re.test(x.norm));
    if (hit) used.add(hit);
    const inTier = minRank(l.tiers) <= rank;
    const wantsEnc = !/^(none|optional|footer)/i.test(l.encryption) && !/^none$/i.test(l.encryption);
    return { ...l, inTier, status: hit ? 'In place' : inTier ? 'Missing' : 'Not required at this level', found: hit ? hit.full : null, encrypted: hit ? hit.encrypted : null, encNote: hit && !l.custom && wantsEnc && !hit.encrypted && /highly|hr|financ/i.test(l.name) ? 'Encryption is expected but was not found on this label.' : '' };
  });
  const std = new Set(['personal', 'file mfa', 'transcripts']);
  const extra = labels.filter((x) => !used.has(x) && !x.parent).map((x) => x.full)
    .concat(labels.filter((x) => x.parent && !used.has(x) && !defs.some((l) => norm(l.name).split(' - ')[0] === x.norm)).map((x) => x.full));
  // Every label the tenant holds, with the recommended label it matches and the consultant's decision for it.
  const matched = new Map(); rows.forEach((r) => { if (r.found) matched.set(norm(r.found), r.name); });
  const decided = (plan && plan.existing) || {};
  const tenant = labels.map((x) => {
    const m = matched.get(x.norm);
    const isParentOfRec = x.parent && defs.some((l) => norm(l.name).split(' - ')[0] === x.norm);
    const d = decided[x.full] || null;
    const stdLabel = std.has(norm(x.full));
    const suggested = m || isParentOfRec ? 'keep' : 'review';
    return { name: x.full, parent: x.parent, encrypted: x.encrypted, recommended: m || (isParentOfRec ? 'Parent of a recommended label' : null), standard: stdLabel, action: d ? d.action : suggested, target: d ? d.target : '', note: d ? d.note : '', decided: !!d };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { assessed: true, removed, rows, extra: [...new Set(extra)].filter((n) => !std.has(norm(n))), tenant };
}

// Every DLP policy the tenant holds, with the baseline protection it covers and a suggested next step.
function dlpPolicyMap(get, protections) {
  const pol = get('DLP', 'Policies');
  if (pol === undefined) return { assessed: false, rows: [] };
  const rows = arr(pol).map((x) => {
    const name = x.DisplayName || x.Name || '';
    const md = mode(x);
    const state = /^enable/i.test(md) ? 'On' : /^test/i.test(md) ? 'Simulation' : 'Off';
    const covers = protections.filter((p) => p.found.some((f) => f.startsWith(name + ' ('))).map((p) => p.name);
    let next;
    if (/\b(test|poc|proof|pilot|demo)\b/i.test(name)) next = 'Remove if it is only a test, after confirming nothing relies on it';
    else if (state === 'Simulation') next = 'Turn on with audit-only actions so alerts reach the alert console, then agree a warn or block posture';
    else if (state === 'Off') next = 'Confirm whether it is still needed; remove or turn on';
    else if (!covers.length) next = 'Review against the baseline; it does not match a baseline protection';
    else next = 'Keep; check scope and alert routing';
    return { name, state, covers, next };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { assessed: true, rows };
}

function protectionModel(get, rank) {
  const pol = get('DLP', 'Policies');
  const rules = arr(get('DLP', 'Rules'));
  return CAT.protections.map((p) => {
    const row = { ...p, inTier: minRank(p.tiers) <= rank };
    if (pol === undefined) return { ...row, status: 'Not assessed', found: [] };
    const re = new RegExp(p.match, 'i');
    const hits = arr(pol).filter((x) => {
      const own = rules.filter((r) => (r.ParentPolicyName || r.Policy) && [x.Name, x.DisplayName].includes(r.ParentPolicyName));
      const text = `${x.DisplayName || ''} ${x.Name || ''} ${p.name === 'Anonymous links' || p.name === 'Labeled content shared externally' ? '' : own.map((r) => JSON.stringify(r.ContentContainsSensitiveInformation || '')).join(' ')}`;
      return re.test(text);
    });
    const modes = hits.map((x) => ({ name: x.DisplayName || x.Name, mode: mode(x) }));
    const on = modes.filter((m) => /^enable/i.test(m.mode));
    const sim = modes.filter((m) => /^test/i.test(m.mode));
    const status = on.length ? 'Active' : sim.length ? 'Simulation only' : modes.length ? 'Disabled' : 'Not found';
    return { ...row, status, found: modes.map((m) => `${m.name} (${/^enable/i.test(m.mode) ? 'on' : /^test/i.test(m.mode) ? 'simulation' : 'off'})`) };
  });
}

function dlpRuleModel(get) {
  const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  if (get('DLP', 'Rules') == null) return null;
  return dlpLib.model(arr(get('DLP', 'Policies')), arr(get('DLP', 'Rules')), { labels: arr(get('InfoProtection', 'SensitivityLabels')), sits: arr(get('DLP', 'SensitiveInfoTypes')) })
    .filter((r) => r.workloads.length)
    .map((r) => ({ name: r.name, policy: r.policy, state: r.state, workloads: r.workloads, external: r.external, action: r.action, alerts: r.alerts, severity: r.severity, detects: [...r.sits, ...r.labels.map((l) => `Label: ${l.full}`)],
      copilot: Object.entries(r.copilot).filter(([, v]) => v).map(([k]) => ({ prompt: 'Blocks sensitive prompts', label: 'Excludes labeled content', web: 'Blocks web search', externalMail: 'Excludes external email' })[k]) }));
}

function volumeModel(get) {
  const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const ae = get('Audit', 'ActivityExplorerSummary'); const ds = get('Audit', 'DlpDetectionSummary');
  if (ae == null && ds == null) return null;
  const state = new Map(arr(get('DLP', 'Policies')).map((p) => [String(p.Name || '').toLowerCase(), dlpLib.policyState(p)]));
  const sum = (rows) => { const o = new Map(); for (const r of rows) { const k = `${r.Name}|${r.Policy || ''}|${r.Workload || ''}`; const x = o.get(k) || { name: r.Name, policy: r.Policy || '', workload: r.Workload || '', events: 0 }; x.events += Number(r.Events) || 0; o.set(k, x); } return [...o.values()].sort((a, b) => b.events - a.events); };
  const rows = arr(ds); const kind = (k) => rows.filter((r) => r.Kind === k);
  const policies = sum(kind('Policy')).map((p) => ({ ...p, state: state.get(p.name.toLowerCase()) || 'Not found' }));
  const total = (s) => policies.filter((p) => p.state === s).reduce((n, p) => n + p.events, 0);
  return {
    activities: arr(ae).map((r) => ({ activity: r.Activity, workload: r.Workload, events: Number(r.Events) || 0 })).sort((a, b) => b.events - a.events).slice(0, 20),
    breakdown: ds != null,
    enforced: total('On'), simulation: total('Simulation'),
    policies: policies.slice(0, 20), rules: sum(kind('Rule')).slice(0, 20), sits: sum(kind('SensitiveInfoType')).slice(0, 20), labels: sum(kind('Label')).slice(0, 20),
  };
}

function copilotAuditModel(get) {
  const s = (Array.isArray(get('Audit', 'CopilotInteractionSample')) ? get('Audit', 'CopilotInteractionSample') : [])[0];
  return {
    collected: Boolean(s),
    sample: s ? { days: s.DaysSearched, records: Number(s.Records) || 0, hosts: (s.AppHosts || []).map((h) => ({ name: h.Name, count: h.Count })), withLabel: s.WithSensitivityLabel || 0, withPolicy: s.WithPolicyDetails || 0, jailbreak: s.JailbreakDetected || 0, xpia: s.XpiaDetected || 0, web: s.WebSearch || 0, fields: s.FieldsPresent || [] } : null,
    shows: [
      'Which Copilot experience was used (for example Word, Teams or Copilot Chat) and when.',
      'Which files, emails and sites Copilot referenced, with their sensitivity label when one is applied.',
      'Whether a DLP policy applied to the referenced content.',
      'Whether Microsoft detected a jailbreak or prompt-injection attempt.',
      'Whether Copilot used a plugin such as web search.',
    ],
    notShown: 'Audit records carry message identifiers, not the prompt or response text. The text itself is kept in the user\'s mailbox and is reached through eDiscovery or DSPM for AI, which are outside this review.',
  };
}

function build(customer, get, licensing, now = Date.now()) {
  const assessment = checksLib.run(get, customer, licensing, now);
  const rank = checksLib.TIERS.tiers.find((t) => t.id === assessment.tier).rank;
  const byId = Object.fromEntries(assessment.checks.map((c) => [c.id, c]));
  const inputs = customer.inputs || {};
  const answered = (k) => { const v = inputs[k]; return Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== ''; };
  const labels = labelModel(get, rank, customer.labelPlan);
  const protections = protectionModel(get, rank);
  const present = labels.rows.filter((r) => r.inTier && r.status === 'In place').length;
  const required = labels.rows.filter((r) => r.inTier).length;
  const active = protections.filter((p) => p.inTier && p.status === 'Active').length;
  const reqProt = protections.filter((p) => p.inTier).length;
  return {
    customer: customer.name,
    tier: assessment.tierLabel,
    tierId: assessment.tier,
    generated: new Date(now).toISOString().slice(0, 10),
    author: 'Kevin McKinnerney, Microsoft Purview Principal Consultant',
    stage: assessment.stage,
    counts: assessment.counts,
    labels,
    labelSettings: CAT.labelPolicySettings.map((s) => ({ text: s.text, status: (byId[s.check] || {}).status || 'unknown', detail: (byId[s.check] || {}).detail || 'Not assessed.' })),
    protections,
    lifecycle: CAT.lifecycle.map((l) => ({ ...l, assessed: l.checks.map((id) => byId[id]).filter(Boolean).map((c) => ({ id: c.id, title: c.title, status: c.status, detail: c.detail })) })),
    rollout: CAT.rollout,
    rolloutRules: CAT.rolloutRules || [],
    decisions: CAT.decisions.map((d) => ({ text: d.text, answered: d.input ? answered(d.input) : null, input: d.input, inputLabel: ((checksLib.TIERS.inputs.find((i) => i.key === d.input)) || {}).label || null, value: d.input && answered(d.input) ? [].concat(inputs[d.input]).join(', ') : null })),
    tierRows: CAT.tierRows,
    tiers: checksLib.TIERS.tiers,
    licensing: licensing && licensing.assessed ? { perUser: licensing.perUser, note: licensing.perUserNote, features: licensing.features.map((f) => ({ label: f.label, licensed: f.licensed, coverage: f.coverage })), alignment: licensing.alignment } : null,
    topics: assessment.topics,
    checks: assessment.checks,
    coverage: reqLib.coverage(get, customer, licensing, now),
    dlpMap: dlpPolicyMap(get, protections),
    dlpRules: dlpRuleModel(get),
    volume: volumeModel(get),
    copilotAudit: copilotAuditModel(get),
    kpis: [
      { label: 'Baseline level', value: assessment.tierLabel, sub: 'Target agreed for this customer' },
      { label: 'Labels in place', value: `${present} of ${required}`, sub: labels.assessed ? 'Compared with the catalog label set' : 'Label data not collected' },
      { label: 'Protections active', value: `${active} of ${reqProt}`, sub: 'Protections not tied to a label' },
      { label: 'Checks passed', value: `${assessment.counts.pass || 0}`, sub: `${assessment.counts.fail || 0} gaps, ${assessment.counts.warn || 0} to improve, ${assessment.counts.unknown || 0} not assessed` },
    ],
  };
}

const fs = require('fs');
const path = require('path');
const ASSET = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// Self-contained, interactive report: tabs, a baseline-level selector and expandable cards. The data is
// embedded as JSON and rendered by report.client.js using textContent only.
function html(m, opts = {}) {
  const f = m.findings || null;
  const title = opts.title || CAT.title;
  const tabs = [
    ...(f ? [['summary', 'Summary'], ['findings', 'Findings'], ['changes', 'Changes and trend'], ['plan', 'Remediation plan']] : []),
    ['levels', f ? 'Baseline catalog' : 'Overview'], ['req', 'Requirement coverage'], ['labels', 'Label posture'], ['dlp', 'DLP controls'], ['ai', 'Copilot and detection'], ['life', 'Lifecycle and oversight'],
    ['roll', 'Rollout and decisions'], ['lic', 'Licensing and Microsoft charges'], ['ev', 'Evidence'],
  ];
  const data = { m: { ...m, findings: undefined }, f };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.customer)} - ${esc(title)}</title><style>${fontFaceCss()}${cssVars()}
${ASSET('report.css')}</style></head><body><div class="layout"><aside class="side"><div class="brand"><img class="hlogo" src="${logoDataUri({ onDark: true })}" alt="${esc(BRAND.company)}"></div>
<nav role="tablist" aria-label="Report sections">${tabs.map((t, i) => `<button role="tab" data-tab="${t[0]}" aria-selected="${i === 0}">${esc(t[1])}</button>`).join('')}</nav></aside>
<div class="content"><header><h1>${esc(title)}: ${esc(m.customer)}</h1><p>${esc(opts.subtitle || CAT.subtitle)} &middot; Prepared by ${esc(m.author)} &middot; ${esc(m.generated)} &middot; ${esc(BRAND.confidentiality)}</p>
<div class="optbar"><span>Baseline level:</span><div class="seg" role="group" aria-label="Baseline level">${m.tiers.map((t) => `<button type="button" data-opt="${esc(t.id)}" aria-pressed="${t.id === m.tierId}">${esc(t.label)}</button>`).join('')}</div><span>This customer's target: ${esc(m.tier)}</span><button type="button" id="print" class="btn ghost" style="color:#fff;border-color:rgba(255,255,255,.55)">Print / Save as PDF</button></div></header>
<div class="scroll" id="scroll"><main>${tabs.map((t, i) => `<section id="p-${t[0]}" role="tabpanel"${i ? ' hidden' : ''}></section>`).join('')}<noscript><p>This report needs JavaScript to display. Use the Word version if scripts are blocked.</p></noscript></main>
<footer>${esc(BRAND.confidentiality)} &middot; Based on Microsoft Purview documentation; recommended starting points only. Microsoft licensing or usage charges apply to the capabilities described.</footer></div></div></div>
<script id="report-data" type="application/json">${safeJson(data)}</script><script>${ASSET('report.client.js')}</script></body></html>`;
}

module.exports = { build, html, CAT, esc };