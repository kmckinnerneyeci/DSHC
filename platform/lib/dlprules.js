'use strict';
// DLP rule model: joins each rule to its policy and reads what the rule detects and what it does.
// Pure functions over collected data (DLP/Policies, DLP/Rules, InfoProtection/SensitivityLabels,
// DLP/SensitiveInfoTypes). Property names that are not documented live in config/dlp-detection.json.
const CFG = require('../config/dlp-detection.json');

const arr = (v) => (Array.isArray(v) ? v : v && Array.isArray(v.value) ? v.value : v ? [v] : []);
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const lc = (v) => str(v).toLowerCase();
const nm = (s) => String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();

function truthy(v) {
  if (v == null || v === false) return false;
  if (v === true) return true;
  if (typeof v === 'number') return v !== 0;
  if (Array.isArray(v)) return v.some(truthy);
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return !/^(|false|none|0|null|\[\])$/i.test(String(v).trim());
}
const get = (o, k) => { if (!o || typeof o !== 'object') return undefined; const key = Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase()); return key === undefined ? undefined : o[key]; };
const parseMaybe = (v) => { if (typeof v === 'string' && /^\s*[[{]/.test(v)) { try { return JSON.parse(v); } catch { /* not JSON */ } } return v; };

// Label rank used by LBL-ORDER: higher means more sensitive.
const rank = (n) => (/^public/i.test(n) ? 1 : /^(general|internal)/i.test(n) ? 2 : /^confidential/i.test(n) ? 3 : /^(highly|restricted)/i.test(n) ? 4 : 0);

// Walks ContentContainsSensitiveInformation (flat strings, objects, grouped form) and AdvancedRule JSON.
function conditions(rule) {
  const out = { sits: [], labels: [], other: {} };
  const walk = (v, ctx) => {
    v = parseMaybe(v);
    if (v == null || v === '') return;
    if (typeof v === 'string') {
      if (ctx === 'labels') out.labels.push(v.trim());
      else if (ctx === 'sits') { const m = /name=([^;]+)/i.exec(v); out.sits.push((m ? m[1] : v.replace(/\s*\([^)]*\)\s*$/, '')).trim()); }
      return;
    }
    if (Array.isArray(v)) { v.forEach((x) => walk(x, ctx)); return; }
    if (typeof v !== 'object') return;
    const cname = get(v, 'ConditionName');
    if (cname !== undefined) {
      const isSit = /ContentContainsSensitiveInformation/i.test(cname);
      if (!isSit && !/^ExceptIf/i.test(cname)) out.other[String(cname)] = get(v, 'Value');
      walk(get(v, 'Value'), isSit ? 'sits' : null);
      walk(get(v, 'SubConditions'), null);
      return;
    }
    if (ctx === 'labels' || /sensitivity/i.test(str(get(v, 'type')))) { const id = get(v, 'name') ?? get(v, 'id'); if (id != null) out.labels.push(String(id)); return; }
    const sub = get(v, 'sensitivetypes'); const labs = get(v, 'labels');
    if (ctx === 'sits' && get(v, 'name') != null && sub === undefined && labs === undefined) { out.sits.push(String(get(v, 'name'))); return; }
    if (labs !== undefined) walk(labs, 'labels');
    if (sub !== undefined) walk(sub, 'sits');
    for (const [k, x] of Object.entries(v)) if (!/^(labels|sensitivetypes)$/i.test(k) && x && typeof x === 'object') walk(x, ctx);
    for (const [k, x] of Object.entries(v)) if (!/^(labels|sensitivetypes)$/i.test(k) && typeof x === 'string' && /^\s*[[{]/.test(x)) walk(x, ctx);
  };
  walk(rule.ContentContainsSensitiveInformation, 'sits');
  walk(rule.AdvancedRule, null);
  out.sits = [...new Set(out.sits.filter(Boolean))];
  out.labels = [...new Set(out.labels.filter(Boolean))];
  return out;
}

// RestrictAccess comes as [{setting, value}], "[setting, value]" strings or JSON text.
function restrictions(v) {
  const out = [];
  const walk = (x) => {
    x = parseMaybe(x);
    if (x == null) return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x === 'object') { const s = get(x, 'setting'); if (s !== undefined) out.push({ setting: String(s), value: String(get(x, 'value') ?? '') }); return; }
    const m = /^\s*\[?\s*([^,\]]+?)\s*,\s*([^\]]*?)\s*\]?\s*$/.exec(String(x));
    if (m) out.push({ setting: m[1], value: m[2] });
  };
  walk(v);
  return out;
}

const pick = (rule, other, k) => (rule[k] !== undefined ? rule[k] : other[k]);

function isExternal(rule, other) {
  const scope = str(pick(rule, other, 'AccessScope'));
  if (CFG.externalScope.accessScope.some((s) => s.toLowerCase() === scope.toLowerCase())) return true;
  return CFG.externalScope.recipientKeys.some((k) => truthy(pick(rule, other, k)));
}

function actionClass(rule) {
  const a = CFG.actions;
  if (a.block.some((k) => truthy(rule[k]))) return truthy(rule.NotifyAllowOverride) ? 'Block (override allowed)' : 'Block';
  // Endpoint and Copilot rules keep their blocks in per-setting lists, not in BlockAccess.
  const settings = [...restrictions(rule.EndpointDlpRestrictions), ...restrictions(rule.RestrictAccess)];
  if (settings.some((x) => /^block$/i.test(x.value.trim()))) return 'Block';
  if (settings.some((x) => /override/i.test(x.value))) return 'Block (override allowed)';
  if (a.encrypt.some((k) => truthy(rule[k]))) return 'Encrypt';
  if (a.warn.some((k) => truthy(rule[k]))) return 'Warn';
  return 'Audit only';
}

const workloadText = (p) => `${str(p.Workload)} ${str(p.Locations)} ${str(p.Applications)} ${str(p.EnforcementPlanes)}`;
const isCopilotPolicy = (p) => /copilot/i.test(workloadText(p));
const onWorkload = (p, w) => {
  if (w === 'Copilot') return isCopilotPolicy(p);
  if (w === 'Exchange') return /exchange/i.test(workloadText(p)) || arr(p.ExchangeLocation).length > 0;
  if (w === 'Teams') return /teams/i.test(workloadText(p)) || arr(p.TeamsLocation).length > 0;
  return false;
};

function policyState(p) {
  const m = String(p.Mode || (p.Enabled === false ? 'Disable' : 'Enable'));
  return /^enable/i.test(m) ? 'On' : /^test/i.test(m) ? 'Simulation' : 'Off';
}

// Maps label GUIDs and names to {name, full, rank}. Sublabels take the rank of their parent.
function labelIndex(labels) {
  const all = arr(labels);
  const byKey = new Map();
  for (const l of all) for (const k of [l.Guid, l.ImmutableId, l.Id, l.Name, l.DisplayName]) if (k) byKey.set(lc(k), l);
  const parentOf = (l) => (l.ParentId ? byKey.get(lc(l.ParentId)) : null);
  const info = (l) => {
    const p = parentOf(l);
    const name = l.DisplayName || l.Name;
    const top = p ? (p.DisplayName || p.Name) : (l.ParentLabelDisplayName || name);
    return { name, full: top !== name ? `${top} - ${name}` : name, rank: rank(top) || rank(name), top };
  };
  const tops = all.filter((l) => !l.ParentId && !l.Disabled).map((l) => ({ name: l.DisplayName || l.Name, rank: rank(l.DisplayName || l.Name) })).filter((x) => x.rank);
  const ranks = [...new Set(tops.map((t) => t.rank))].sort((a, b) => b - a).slice(0, 2);
  return {
    resolve: (k) => { const l = byKey.get(lc(k)); return l ? info(l) : { name: k, full: k, rank: rank(k), top: k }; },
    topGroups: ranks.map((r) => ({ rank: r, names: tops.filter((t) => t.rank === r).map((t) => t.name) })),
  };
}

// One entry per rule with its policy context, detection and actions.
function model(policies, rules, opts = {}) {
  const pol = arr(policies);
  const keyed = new Map();
  for (const p of pol) for (const k of [p.Name, p.DisplayName, p.Guid, p.Id, p.ImmutableId]) if (k) keyed.set(lc(k), p);
  const sitNames = new Map(arr(opts.sits).map((s) => [lc(s.Id || s.Identity || s.Guid), s.Name || s.DisplayName]).filter(([k, v]) => k && v));
  const labelIx = opts.labels ? labelIndex(opts.labels) : null;
  return arr(rules).map((r) => {
    const p = keyed.get(lc(r.ParentPolicyName || r.Policy)) || null;
    const cond = conditions(r);
    const sits = cond.sits.map((s) => sitNames.get(lc(s)) || s);
    const labels = labelIx ? cond.labels.map((l) => labelIx.resolve(l)) : cond.labels.map((l) => ({ name: l, full: l, rank: rank(l), top: l }));
    const state = truthy(r.Disabled) ? 'Off' : p ? policyState(p) : 'Unknown';
    const ra = restrictions(r.RestrictAccess);
    const blocks = ra.filter((x) => /block/i.test(x.value));
    const cp = CFG.copilot;
    const inList = (list, s) => !list.length || list.some((n) => n.toLowerCase() === s.toLowerCase());
    return {
      name: r.Name || r.DisplayName || '(unnamed rule)',
      policy: p ? (p.Name || p.DisplayName) : (r.ParentPolicyName || r.Policy || ''),
      policyFound: Boolean(p),
      state,
      workloads: ['Exchange', 'Teams', 'Copilot'].filter((w) => p && onWorkload(p, w)),
      sits, labels,
      external: isExternal(r, cond.other),
      action: actionClass(r),
      alerts: CFG.actions.alert.some((k) => truthy(r[k])),
      severity: r.ReportSeverityLevel || '',
      copilot: {
        prompt: sits.length > 0 && blocks.some((x) => !/web/i.test(x.setting) && inList(cp.promptSettings, x.setting)),
        label: labels.length > 0 && blocks.some((x) => !/web/i.test(x.setting) && inList(cp.labelSettings, x.setting)),
        web: sits.length > 0 && (cp.webGroundingKeys.some((k) => truthy(r[k])) || blocks.some((x) => /web/i.test(x.setting))),
        externalMail: cp.externalMail.some((c) => lc(pick(r, cond.other, c.key)) === c.value.toLowerCase()),
      },
    };
  });
}

// Matches collected SIT names against a configured list (exact, or the list entry as a prefix).
function sitMatch(found, wanted) {
  const f = found.map(nm);
  return wanted.filter((w) => { const x = nm(w); return f.some((n) => n === x || n.startsWith(x) || x.startsWith(n) && n.length > 6); });
}

module.exports = { model, conditions, restrictions, labelIndex, policyState, isCopilotPolicy, sitMatch, truthy, rank, CFG };
