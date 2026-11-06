'use strict';
// Environment Review report: findings, changes and remediation plan in front of the Baseline Catalog pages.
const catalogLib = require('./catalog');
const { chip, table, esc } = catalogLib;

const SEV = ['High', 'Medium', 'Low'];

function sparkline(trend) {
  const pts = trend.filter((t) => t.score != null);
  if (pts.length < 2) return '<p class="sub">A trend appears once at least two assessment points have been saved.</p>';
  const w = 520; const h = 90; const pad = 8;
  const x = (i) => pad + (i * (w - 2 * pad)) / (pts.length - 1);
  const y = (s) => h - pad - ((h - 2 * pad) * s) / 100;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ');
  const dots = pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.score).toFixed(1)}" r="3.5" fill="var(--acc)"><title>${esc(p.at.slice(0, 10))}: ${p.score}%</title></circle>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Alignment score over time" style="width:100%;max-width:${w}px;background:var(--panel);border:1px solid var(--line);border-radius:10px"><path d="${line}" fill="none" stroke="var(--acc)" stroke-width="2"/>${dots}</svg>`;
}

const cell = (f) => `<b>${esc(f.id)}</b><br>${esc(f.title)}`;
const learnHtml = (f) => (f.learn || []).map((l) => `<br><span class="sub">${esc(l.title || l.url || l)}</span>`).join('');

function pages(m) {
  const F = m.findings;
  const open = F.findings.filter((f) => f.status === 'fail' || f.status === 'warn');
  const unknown = F.findings.filter((f) => f.status === 'unknown');
  const score = F.summary.score == null ? 'n/a' : `${F.summary.score}%`;
  const delta = F.previous && F.previous.score != null && F.summary.score != null ? F.summary.score - F.previous.score : null;

  const kpis = [
    { value: score, label: 'Alignment score', sub: delta == null ? 'No earlier assessment to compare' : `${delta >= 0 ? '+' : ''}${delta} points since ${F.previous.at.slice(0, 10)}` },
    { value: String(F.bySeverity.High), label: 'High priority', sub: `${F.bySeverity.Medium} medium, ${F.bySeverity.Low} low` },
    { value: String(F.summary.pass), label: 'In place', sub: `${F.summary.warn} to improve, ${F.summary.fail} gaps` },
    { value: String(F.summary.unknown), label: 'Not assessed', sub: 'Needs data that was not collected' },
  ];
  const top = open.filter((f) => f.severity === 'High').slice(0, 8);
  const summary = `<div class="kpis">${kpis.map((k) => `<div class="card"><div class="kv">${esc(k.value)}</div><div class="kl">${esc(k.label)}</div><div class="ks">${esc(k.sub)}</div></div>`).join('')}</div>
<p class="lead">This review assesses ${esc(m.customer)}'s Microsoft Purview configuration at the <b>${esc(m.tier)}</b> level of the ECI Purview Baseline Catalog. ${F.open ? `${F.open} findings need attention, ${F.bySeverity.High} of them high priority.` : 'No gaps were found in the data collected.'} Findings include the checks and the catalog capabilities (labels and the protections that do not depend on a label). Anything that could not be checked from the collected data is shown as Not assessed rather than assumed.</p>
<h3>Alignment over time</h3>${sparkline(F.trend)}
${top.length ? `<h3>Where to start</h3>${table(['Finding', 'Why it matters', 'Recommended action'], top.map((f) => [cell(f), esc(f.why), esc(f.recommendation)]))}` : ''}`;

  const group = (sev) => {
    const rows = open.filter((f) => f.severity === sev);
    return rows.length ? `<h3>${sev} priority (${rows.length})</h3>${table(['Finding', 'Area', 'Status', 'Change', 'What was found', 'Recommendation'], rows.map((f) => [cell(f), esc(f.topic), chip(f.status), f.change ? chip(f.change) : '<span class="sub">First assessment</span>', esc(f.detail), `${esc(f.recommendation)}${learnHtml(f)}`]))}` : '';
  };
  const findings = `<p>Gaps and items to improve, highest priority first. High priority means the gap leaves a core protection or evidence source missing; Medium and Low are improvements to an existing control.</p>${SEV.map(group).join('') || '<p>No open findings.</p>'}
${unknown.length ? `<h3>Not assessed (${unknown.length})</h3><p>These could not be checked from the collected data. Collect the related area or confirm in the portal.</p>${table(['Finding', 'Area', 'Reason'], unknown.map((f) => [cell(f), esc(f.topic), esc(f.detail)]))}` : ''}`;

  const moved = (label, rows) => (rows.length ? `<h3>${label} (${rows.length})</h3>${table(['Finding', 'Area', 'Status now'], rows.map((f) => [cell(f), esc(f.topic), chip(f.status)]))}` : '');
  const byChange = (k) => F.findings.filter((f) => f.change === k);
  const changes = `${F.previous ? `<p>Compared with the assessment saved on <b>${esc(F.previous.at.slice(0, 10))}</b> (${esc(F.previous.tier)} level).</p>${moved('Resolved', byChange('resolved'))}${moved('Improved', byChange('improved'))}${moved('Regressed', byChange('regressed'))}${moved('New', byChange('new'))}${F.changes.resolved + F.changes.improved + F.changes.regressed + F.changes.new === 0 ? '<p>No findings changed since then.</p>' : ''}` : '<p>No earlier assessment has been saved, so there is nothing to compare with yet. Assessment points are saved automatically after each import.</p>'}
${F.baselineCompared ? `<h3>Since the agreed baseline</h3>${table(['Finding', 'Status now', 'Since baseline'], F.findings.filter((f) => f.sinceBaseline && !['stable', 'unassessed'].includes(f.sinceBaseline)).map((f) => [cell(f), chip(f.status), chip(f.sinceBaseline)]))}` : ''}
${F.trend.length ? `<h3>Saved assessment points</h3>${table(['Date', 'Level', 'Score', 'In place', 'Improve', 'Gaps'], F.trend.slice().reverse().map((t) => [esc(t.at.slice(0, 10)), esc(t.tier), t.score == null ? 'n/a' : `${t.score}%`, t.pass, t.warn, t.fail]))}` : ''}`;

  const tiers = [['Now', 'High', 'Address first. These leave a core protection or evidence source missing.'], ['Next', 'Medium', 'Plan into the next phase of work.'], ['Later', 'Low', 'Refinements to controls that already exist.']];
  const plan = `<p>A suggested order of work. Each policy change follows the rollout stages in this report, with customer approval at each move. Microsoft licensing or usage charges apply to the capabilities involved; see the Licensing page.</p>${tiers.map(([when, sev, text]) => {
    const rows = open.filter((f) => f.severity === sev);
    return rows.length ? `<h3>${when}: ${sev} priority (${rows.length})</h3><p class="sub">${text}</p>${table(['Action', 'Where', 'Finding'], rows.map((f) => [esc(f.recommendation), esc(f.where), cell(f)]))}` : '';
  }).join('') || '<p>No actions are needed from the collected data.</p>'}`;

  return [['summary', 'Summary', summary], ['findings', 'Findings', findings], ['changes', 'Changes and trend', changes], ['plan', 'Remediation plan', plan]]
    .map(([id, title, body]) => [id, title, body]);
}

function html(m) {
  return catalogLib.html(m, { title: 'Environment Review', subtitle: 'Findings, changes and recommendations', pagesFirst: pages(m), overviewTitle: 'Baseline catalog' });
}

module.exports = { html, pages };
