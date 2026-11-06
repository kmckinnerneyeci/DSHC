'use strict';
// Per-customer Baseline Catalog report: the ECI Purview Baseline Catalog (config/catalog.json) filled in from
// the customer's collected data. Read-only; works from the stored snapshot. Missing data is "Not assessed",
// never a pass.
const CAT = require('../config/catalog.json');
const checksLib = require('./checks');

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
  if (raw === undefined) return { assessed: false, removed, rows: defs.map((l) => ({ ...l, inTier: minRank(l.tiers) <= rank, status: 'Not assessed' })), extra: [] };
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
  return { assessed: true, removed, rows, extra: [...new Set(extra)].filter((n) => !std.has(norm(n))) };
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
    decisions: CAT.decisions.map((d) => ({ text: d.text, answered: d.input ? answered(d.input) : null, input: d.input })),
    tierRows: CAT.tierRows,
    tiers: checksLib.TIERS.tiers,
    licensing: licensing && licensing.assessed ? { perUser: licensing.perUser, note: licensing.perUserNote, features: licensing.features.map((f) => ({ label: f.label, licensed: f.licensed, coverage: f.coverage })), alignment: licensing.alignment } : null,
    topics: assessment.topics,
    checks: assessment.checks,
    kpis: [
      { label: 'Baseline level', value: assessment.tierLabel, sub: 'Target agreed for this customer' },
      { label: 'Labels in place', value: `${present} of ${required}`, sub: labels.assessed ? 'Compared with the catalog label set' : 'Label data not collected' },
      { label: 'Protections active', value: `${active} of ${reqProt}`, sub: 'Protections not tied to a label' },
      { label: 'Checks passed', value: `${assessment.counts.pass || 0}`, sub: `${assessment.counts.fail || 0} gaps, ${assessment.counts.warn || 0} to improve, ${assessment.counts.unknown || 0} not assessed` },
    ],
  };
}

const CHIP = { 'In place': 'ok', Active: 'ok', pass: 'ok', Aligned: 'ok', Missing: 'bad', 'Not found': 'bad', fail: 'bad', Gap: 'bad', Disabled: 'bad', 'Simulation only': 'warn', warn: 'warn', Partly: 'warn', High: 'bad', Medium: 'warn', Low: 'mute', resolved: 'ok', improved: 'ok', regressed: 'bad', new: 'warn', open: 'mute', stable: 'mute', unassessed: 'mute' };
const chip = (s) => `<span class="chip ${CHIP[s] || 'mute'}">${esc({ pass: 'Aligned', fail: 'Gap', warn: 'Improve', unknown: 'Not assessed', beyond: 'Higher level', resolved: 'Resolved', improved: 'Improved', regressed: 'Regressed', new: 'New', open: 'Still open', stable: 'No change', unassessed: 'Not assessed' }[s] || s)}</span>`;
const table = (head, rows, cls = '') => `<div class="tw"><table class="${cls}"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

function html(m, opts = {}) {
  const page = (id, title, body) => `<section class="page" id="p-${id}"><h2>${esc(title)}</h2>${body}</section>`;
  const gaps = m.labels.rows.filter((r) => r.status === 'Missing').length;
  const overview = `<div class="kpis">${m.kpis.map((k) => `<div class="card"><div class="kv">${esc(k.value)}</div><div class="kl">${esc(k.label)}</div><div class="ks">${esc(k.sub)}</div></div>`).join('')}</div>
<p class="lead">This report compares ${esc(m.customer)}'s collected Microsoft Purview configuration with the ECI Purview Baseline Catalog at the <b>${esc(m.tier)}</b> level.${m.stage ? ` The configuration is currently at stage ${esc(m.stage.n)}, <b>${esc(m.stage.label)}</b>: ${esc(m.stage.meaning)}.` : ''}${gaps ? ` ${gaps} labels in the recommended set are not yet in place.` : ''} Anything that could not be checked from the collected data is shown as Not assessed rather than assumed.</p>
<h3>Baseline levels</h3>
${table(['', ...m.tiers.map((t) => t.label + (t.id === m.tierId ? ' (this customer)' : ''))], m.tierRows.map((r) => r.map((c, i) => (i ? esc(c) : `<b>${esc(c)}</b>`))).concat([[`<b>Licensing model</b>`, ...m.tiers.map((t) => esc(t.licensing))]]))}
<h3>Alignment by area</h3>
${table(['Area', 'Status', 'Checks aligned'], m.topics.map((t) => [esc(t.topic), chip(t.rating), t.total ? `${t.pass} of ${t.total}${t.unknown ? `, ${t.unknown} not assessed` : ''}` : 'None']))}`;

  const labels = `<p>Four top-level labels, ordered from least to most sensitive. The same structure is used at every level; lower levels publish fewer sublabels.</p>
${table(['Recommended label', 'Use', 'Protection', 'Levels', 'Status', 'Found in this tenant'], m.labels.rows.map((r) => [`<b>${esc(r.name)}</b>${r.custom ? '<br><span class="chip mute">Customer-specific</span>' : ''}`, esc(r.use), `Marking: ${esc(r.marking || 'Not set')}<br>Encryption: ${esc(r.encryption || 'Not set')}<br>External sharing: ${esc(r.sharing || 'Not set')}`, esc(r.custom ? 'This customer' : r.tiers), chip(r.status), r.found ? `${esc(r.found)}${r.encrypted === true ? '<br><span class="sub">Encrypted</span>' : ''}${r.encNote ? `<br><span class="sub">${esc(r.encNote)}</span>` : ''}` : '<span class="sub">None</span>']))}
${m.labels.removed.length ? `<h3>Baseline labels left out for this customer</h3><p>These baseline labels were removed when tailoring the recommendation: ${m.labels.removed.map(esc).join('; ')}.</p>` : ''}
${m.labels.extra.length ? `<h3>Labels in the tenant that are not part of the catalog</h3><p>These can stay where they serve a real need. Review them for overlap with the recommended set.</p><ul>${m.labels.extra.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
<h3>Label policy settings</h3>
${table(['Recommended setting', 'Status', 'What was found'], m.labelSettings.map((s) => [esc(s.text), chip(s.status), esc(s.detail)]))}`;

  const dlp = `<p>DLP reads the label and the content, then allows and records, educates and captures a justification, or blocks and alerts. Controls escalate with the label. All alerts should go to a monitored shared mailbox, the SOC or the compliance team, never an individual.</p>
<h3>Controls by label</h3>
${table(['Label', 'Response when shared externally', 'Devices and browsers'], m.labels.rows.map((r) => [`<b>${esc(r.name)}</b>`, esc(r.dlp || 'Not set'), esc(r.devices || 'Not set')]))}
<h3>Protections that do not depend on a label</h3>
<p>Most content in a new deployment is unlabeled, so the baseline also protects sensitive information wherever it appears.</p>
${table(['Protection', 'Detects', 'Recommended response', 'Status', 'Matching policies'], m.protections.map((p) => [`<b>${esc(p.name)}</b>`, esc(p.detects), esc(p.response), p.inTier ? chip(p.status) : '<span class="chip mute">Higher level</span>', p.found.length ? p.found.map(esc).join('<br>') : '<span class="sub">None</span>']))}
<p class="sub">Policies are matched by name and by the sensitive information types in their rules. A policy that protects the same content under a different name may appear as Not found; confirm against the policy list before acting.</p>`;

  const life = `<p>Audit, alerting, retention and oversight, by baseline level.</p>
${table(['Control', 'Essentials', 'Standard', 'Advanced', 'Regulated', 'This tenant'], m.lifecycle.map((l) => [`<b>${esc(l.control)}</b>`, esc(l.essentials), esc(l.standard), esc(l.advanced), esc(l.regulated), l.assessed.length ? l.assessed.map((c) => `${chip(c.status)} ${esc(c.detail)}`).join('<br>') : '<span class="sub">No automated check; confirm in the portal.</span>']))}`;

  const roll = `<p>Every protective policy moves through the same stages, and the customer approves each move.</p>
${table(['Stage', 'What happens', 'Important detail'], m.rollout.map((r) => [`<b>${esc(r.stage)}</b>`, esc(r.what), esc(r.detail)]))}
<h3>Decisions needed</h3>
${table(['Decision', 'Recorded'], m.decisions.map((d) => [esc(d.text), d.answered === null ? '<span class="chip mute">Workshop</span>' : d.answered ? '<span class="chip ok">Recorded</span>' : '<span class="chip warn">Open</span>']))}`;

  const lic = m.licensing ? `<p>The capabilities in this catalog are provided by Microsoft, and Microsoft licensing or usage charges apply. Licensing is per user; ${esc(m.licensing.note)}</p>
${table(['Capability', 'Licence found', 'User coverage'], m.licensing.features.map((f) => [esc(f.label), f.licensed ? '<span class="chip ok">Found</span>' : '<span class="chip warn">Not found</span>', f.coverage == null ? '<span class="sub">Not assessed</span>' : `${f.coverage}%`]))}
${m.licensing.alignment.length ? `<h3>Licensing and configuration</h3>${table(['Capability', 'Finding'], m.licensing.alignment.map((a) => [esc(a.feature), esc(a.text)]))}` : ''}` : '<p>Licensing has not been collected for this customer. Manual labeling and core DLP are available at the Microsoft 365 E3 or Business Premium level; automatic labeling, Teams and device DLP, Copilot content controls, Insider Risk and Communication Compliance generally require Microsoft 365 E5 or the E5 Compliance add-ons, licensed per user. Some scenarios are billed by Microsoft pay-as-you-go through a linked Azure subscription.</p>';

  const ev = `<p>Every check behind this report, with what was found and the recommended action. References point to Microsoft Learn.</p>
${table(['Check', 'Area', 'Status', 'Finding', 'Recommendation'], m.checks.filter((c) => c.status !== 'beyond').map((c) => [`<b>${esc(c.id)}</b><br>${esc(c.title)}`, esc(c.topic), chip(c.status), esc(c.detail), `${esc(c.recommendation)}${(c.learn || []).map((l) => `<br><span class="sub">${esc(l.title || l.url || l)}</span>`).join('')}`]))}`;

  const pages = [...(opts.pagesFirst || []), ['overview', opts.overviewTitle || 'Overview', overview], ['labels', 'Label posture', labels], ['dlp', 'DLP controls', dlp], ['life', 'Lifecycle and oversight', life], ['roll', 'Rollout and decisions', roll], ['lic', 'Licensing and Microsoft charges', lic], ['ev', 'Evidence', ev]];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.customer)} - ${esc(opts.title || CAT.title)}</title><style>
:root{--bg:#f6f7f9;--panel:#fff;--ink:#1b2430;--mute:#5b6470;--line:#dde2e8;--acc:#0f5ea8;--ok:#1e7a46;--okb:#e3f3ea;--warn:#8a5a00;--warnb:#fff1d6;--bad:#a4262c;--badb:#fde7e9}
@media(prefers-color-scheme:dark){:root{--bg:#12171d;--panel:#1a212a;--ink:#e6eaf0;--mute:#9aa5b1;--line:#2b3440;--acc:#6cb2f2;--ok:#7bd49c;--okb:#173324;--warn:#f0c36b;--warnb:#3a2d10;--bad:#f19097;--badb:#3d1a1d}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 "Segoe UI",system-ui,sans-serif;background:var(--bg);color:var(--ink);display:flex;min-height:100vh}
nav{width:230px;flex:none;background:var(--panel);border-right:1px solid var(--line);padding:20px 12px;position:sticky;top:0;height:100vh;overflow:auto}
nav .brand{font-weight:700;margin:0 8px 2px}nav .cust{color:var(--mute);margin:0 8px 16px;font-size:12px}
nav a{display:block;padding:8px 10px;border-radius:6px;color:var(--ink);text-decoration:none;margin:2px 0}nav a.on{background:var(--acc);color:#fff}
nav button{margin:16px 8px 0;padding:6px 10px;border:1px solid var(--line);background:none;color:var(--ink);border-radius:6px;cursor:pointer}
main{flex:1;min-width:0;padding:28px 36px;max-width:1200px}.page{display:none}.page.on{display:block}
h1{margin:0 0 4px;font-size:26px}h2{margin:0 0 14px;font-size:21px}h3{margin:22px 0 8px;font-size:16px}.meta{color:var(--mute);margin-bottom:22px}.lead{font-size:15px}.sub{color:var(--mute);font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:0 0 18px}.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.kv{font-size:22px;font-weight:700;color:var(--acc)}.kl{font-weight:600}.ks{color:var(--mute);font-size:12px}
.tw{overflow-x:auto;background:var(--panel);border:1px solid var(--line);border-radius:10px}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)}th{background:var(--acc);color:#fff;font-size:12px;position:sticky;top:0}tr:last-child td{border-bottom:0}
.chip{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;white-space:nowrap}.chip.ok{background:var(--okb);color:var(--ok)}.chip.warn{background:var(--warnb);color:var(--warn)}.chip.bad{background:var(--badb);color:var(--bad)}.chip.mute{background:var(--line);color:var(--mute)}
@media print{nav{display:none}.page{display:block!important;page-break-before:always}.page:first-of-type{page-break-before:auto}body{display:block;background:#fff}th{position:static}}
@media(max-width:800px){body{display:block}nav{width:auto;height:auto;position:static}main{padding:16px}}
</style></head><body><nav><div class="brand">${esc(opts.title || CAT.title)}</div><div class="cust">${esc(m.customer)}</div>${pages.map((p, i) => `<a href="#${p[0]}" data-p="${p[0]}"${i ? '' : ' class="on"'}>${esc(p[1])}</a>`).join('')}<button type="button" id="print">Print / Save as PDF</button></nav>
<main><h1>${esc(opts.title || CAT.title)}: ${esc(m.customer)}</h1><div class="meta">${esc(opts.subtitle || CAT.subtitle)} &middot; ${esc(m.tier)} level &middot; Prepared by ${esc(m.author)} &middot; ${esc(m.generated)}</div>${pages.map((p) => page(p[0], p[1], p[2])).join('')}</main>
<script>(function(){var ps=[].slice.call(document.querySelectorAll('.page')),as=[].slice.call(document.querySelectorAll('nav a'));function show(){var first=ps[0].id.slice(2),id=(location.hash||'#'+first).slice(1);if(!document.getElementById('p-'+id))id=first;ps.forEach(function(p){p.classList.toggle('on',p.id==='p-'+id)});as.forEach(function(a){a.classList.toggle('on',a.dataset.p===id)});window.scrollTo(0,0)}window.addEventListener('hashchange',show);show();document.getElementById('print').onclick=function(){window.print()}})();</script></body></html>`;
}

module.exports = { build, html, CAT, chip, table, esc };
