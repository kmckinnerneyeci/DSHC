#!/usr/bin/env node
/*
 * Branded Word report for the DLP deep scan, from a stored DLP scan.
 *   node generate-dlp-report.js --tenant-dir <data/tenantId> --settings <settings.json> [--scan <dlpScanId>] [--out <file.docx>]
 * Reads dlp/latest.json (or --scan) and dlp/<scanId>/dlp-model.json. Flowcharts are drawn as images when
 * @resvg/resvg-js is installed; otherwise each policy gets a rule table only.
 */
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType, AlignmentType,
  HeadingLevel, PageBreak, Header, Footer, PageNumber, BorderStyle, LevelFormat, ImageRun, TableOfContents,
} = require('docx');
const { normalize, flowchartPng, LOC_LABEL, alignment, alignmentPng } = require('../app/lib/dlpshared');

// ---------- inputs ----------
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? a.concat([[v.slice(2), arr[i + 1]]]) : a), []));
if (!args['tenant-dir'] || !args.settings) { console.error('Usage: --tenant-dir <dir> --settings <settings.json> [--scan <id>] [--out <file>]'); process.exit(1); }
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
const tenantDir = args['tenant-dir'];
const settings = readJson(args.settings);
const latestPath = path.join(tenantDir, 'dlp', 'latest.json');
const scanId = args.scan || (fs.existsSync(latestPath) ? readJson(latestPath).scanId : null);
if (!scanId) { console.error('No DLP scan found for this client.'); process.exit(2); }
const m = normalize(readJson(path.join(tenantDir, 'dlp', scanId, 'dlp-model.json')));
const msp = settings.msp || {};
const tenantName = (m.tenant && m.tenant.name) || (m.tenant && m.tenant.id) || 'Client';

// ---------- style ----------
const FONT = 'Arial';
const PRIMARY = (msp.reportColor || '1F4E79').replace('#', '');
const ACCENT = (msp.accentColor || '2E75B6').replace('#', '');
const W = 9360;
const SEV = { High: 'D35400', Medium: 'B7860B', Low: '2E75B6' };
const COV = { Enforced: ['E2EFDA', '2F7D32', 'Enforced'], AuditOnly: ['FFF2CC', '8A6508', 'Audit only'], Missing: ['F8CBAD', 'A12B1F', 'Missing'], NotLicensed: ['EDEDED', '595959', 'Not licensed'] };
const CUST = { Complete: ['E2EFDA', '2F7D32'], Gap: ['F8CBAD', 'A12B1F'], Partial: ['FFF2CC', '8A6508'], Unknown: ['FFF2CC', '8A6508'] };
const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9' };
const borders = { top: border, bottom: border, left: border, right: border };

const fmtDate = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }); };
const fmtDateLong = (iso) => { const d = new Date(iso); return isNaN(d) ? String(iso || '') : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }); };
const str = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
const clip = (s, n = 220) => { s = str(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const num = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US'));
const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const conf = (n) => ['', 'low', 'medium', 'high'][n] || 'medium';

const run = (text, o = {}) => new TextRun({ text: str(text), font: FONT, size: o.size || 20, bold: o.bold, italics: o.italics, color: o.color });
const para = (children, o = {}) => new Paragraph({ children: [].concat(children).map((c) => (typeof c === 'string' ? run(c, o) : c)), spacing: { after: o.after ?? 120, before: o.before ?? 0 }, alignment: o.align, keepNext: o.keepNext, numbering: o.numbering });
const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: t })] });
const h2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: t })] });
const h3 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun({ text: t })] });
const bullet = (children) => para(children, { numbering: { reference: 'bullets', level: 0 }, after: 60 });
const numbered = (children) => para(children, { numbering: { reference: 'steps', level: 0 }, after: 60 });
const spacer = (after = 120) => new Paragraph({ children: [], spacing: { after } });
const note = (t) => para(run(t, { italics: true, size: 16, color: '595959' }), { after: 160 });

function cell(content, width, o = {}) {
  const paras = [].concat(content).map((c) => (c instanceof Paragraph ? c : new Paragraph({ children: [].concat(c).map((x) => (typeof x === 'string' || typeof x === 'number' ? run(x, { size: o.size || 17, bold: o.bold, color: o.color }) : x)), spacing: { after: 0 }, alignment: o.align })));
  return new TableCell({ borders, width: { size: width, type: WidthType.DXA }, shading: o.fill ? { fill: o.fill, type: ShadingType.CLEAR, color: 'auto' } : undefined, margins: { top: 50, bottom: 50, left: 90, right: 90 }, children: paras });
}
function table(headers, rows, widths, o = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const head = new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, widths[i], { fill: PRIMARY, color: 'FFFFFF', bold: true, size: 17 })) });
  const body = rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => {
    const spec = c && typeof c === 'object' && !Array.isArray(c) && !(c instanceof TextRun) && !(c instanceof Paragraph) && 'v' in c ? c : { v: c };
    return cell(spec.v == null ? '' : typeof spec.v === 'string' || typeof spec.v === 'number' ? String(spec.v) : spec.v, widths[i], { fill: spec.fill || (o.zebra && ri % 2 ? 'F7F9FC' : undefined), bold: spec.bold, color: spec.color, size: o.size, align: spec.align });
  }) }));
  return new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: widths, rows: [head, ...body] });
}
function kv(pairs, widths = [2800, 6560]) {
  return new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: widths, rows: pairs.map(([k, v]) => new TableRow({ cantSplit: true, children: [cell(k, widths[0], { fill: 'F2F2F2', bold: true }), cell(v, widths[1])] })) });
}

// ---------- wording ----------
const s = m.summary;
const src = m.activity.source === 'ActivityExplorer' ? 'Activity Explorer' : m.activity.source === 'AuditLog' ? 'the unified audit log' : null;
const period = src ? `${fmtDate(m.activity.from)} to ${fmtDate(m.activity.to)}` : 'not available';
const modeText = (p) => (p.enforced ? 'Enforced' : p.mode && p.mode.startsWith('Test') ? `Test mode${p.testDays != null ? ` (${p.testDays} days)` : ''}` : p.mode || 'Off');
function actionsText(r) {
  const ac = r.actions;
  return [
    ac.block ? `Block (${ac.blockScope})` : '', ac.encrypt ? 'Encrypt' : '', ac.approval ? 'Hold for approval' : '', ac.quarantine ? 'Quarantine' : '',
    ac.endpoint.length ? `Device: ${ac.endpoint.join('; ')}` : '',
    ac.override.allowed ? `Override ${ac.override.withoutJustification ? 'without justification' : 'with justification'}` : '',
    ac.notifyUser ? 'User told' : '', ac.alert.on ? (ac.alert.aggregated ? 'Aggregated alert' : 'Alert per match') : 'No alert',
    ac.incidentReport.on ? `Incident report${ac.incidentReport.includesContent ? '' : ' (no content)'}` : '',
  ].filter(Boolean).join(', ');
}
function whenText(r) {
  const parts = r.conditions.sits.map((x) => `${x.minCount}+ ${x.name} (${conf(x.confidence)})`).concat(r.conditions.labels.map((l) => `Label ${l}`)).concat(r.conditions.other);
  return (parts.join('; ') || 'Other conditions') + (r.exceptions.length ? `. Except: ${r.exceptions.join('; ')}` : '');
}

// ---------- sections ----------
const children = [];

// Cover
const logo = msp.logoPath && fs.existsSync(msp.logoPath) ? fs.readFileSync(msp.logoPath) : null;
if (logo) children.push(new Paragraph({ children: [new ImageRun({ type: path.extname(msp.logoPath).slice(1).toLowerCase() === 'jpg' ? 'jpg' : 'png', data: logo, transformation: { width: 180, height: 60 } })], spacing: { after: 600 } }));
else children.push(para(run(msp.companyName || '', { size: 28, bold: true, color: PRIMARY }), { after: 1400 }));
children.push(para(run('Data Loss Prevention Review', { size: 48, bold: true, color: PRIMARY }), { after: 120 }));
children.push(para(run('Rule logic, real activity, coverage, noise and chain of custody', { size: 26, color: '595959' }), { after: 600 }));
children.push(para(run(tenantName, { size: 36, bold: true }), { after: 80 }));
children.push(para(run(`Scan of ${fmtDateLong(m.scannedAt)} · baseline: ${m.baseline.name}`, { size: 24, color: '595959' }), { after: 600 }));
children.push(new Table({
  width: { size: 7800, type: WidthType.DXA }, columnWidths: [2600, 2600, 2600],
  rows: [
    new TableRow({ children: ['DLP SCORE', 'BASELINE ENFORCED', 'CUSTODY LINKS'].map((t) => cell(run(t, { size: 16, bold: true, color: '595959' }), 2600, { fill: 'F2F2F2' })) }),
    new TableRow({ children: [
      cell([run(String(s.score ?? '—'), { size: 64, bold: true, color: PRIMARY }), run(' / 100', { size: 22, color: '595959' })], 2600),
      cell(run(`${s.coveragePct}%`, { size: 64, bold: true, color: PRIMARY }), 2600),
      cell([run(`${s.custodyComplete}`, { size: 64, bold: true, color: PRIMARY }), run(' of 6', { size: 22, color: '595959' })], 2600),
    ] }),
  ],
}));
children.push(spacer(1400));
children.push(para(run(`Prepared by ${msp.companyName || ''}${msp.contact ? ' · ' + msp.contact : ''}`, { size: 18, color: '595959' })));
children.push(para(run('Confidential. This report describes the client\'s data protection configuration and activity and should be shared only with authorized staff.', { size: 16, italics: true, color: '7F7F7F' })));
children.push(new Paragraph({ children: [new PageBreak()] }));

children.push(h1('Contents'));
children.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }));
children.push(note('Update the table in Word (right-click, Update Field) if page numbers show as blank.'));
children.push(new Paragraph({ children: [new PageBreak()] }));

// 1. Summary
children.push(h1('1. Summary'));
children.push(para(`${tenantName} has ${s.policies} DLP ${s.policies === 1 ? 'policy' : 'policies'} (${s.enforcedPolicies} enforced) with ${s.rules} rules. ` +
  (src ? `From ${period} they matched ${num(s.matches)} times; users overrode ${num(s.overrides)} and reported ${num(s.falsePositives)} as false positives, and ${num(s.alerts)} DLP alerts were raised. ` : 'Activity data was not available for this scan, so match and override counts are not shown. ') +
  `${s.coveragePct}% of the ${m.baseline.name} baseline is enforced, with ${s.gaps} data type and location combinations not covered at all. ${s.custodyComplete} of the 6 chain of custody links are complete.`, { size: 22 }));
children.push(kv([
  ['DLP score', `${s.score ?? '—'} / 100 (50% coverage, 30% chain of custody, 20% noise)`],
  ['Policies and rules', `${s.policies} policies, ${s.enforcedPolicies} enforced, ${s.rules} rules`],
  ['Baseline coverage', `${s.coveragePct}% enforced, ${s.gaps} gaps`],
  ['Noisy rules', `${s.noisyRules} of ${s.rules}`],
  ['Activity', src ? `${num(s.matches)} matches, ${num(s.overrides)} overrides, ${num(s.falsePositives)} false-positive reports (${period}, from ${src})` : 'Not available'],
  ['Alerts', num(s.alerts)],
  ['Recommendations', `${s.recommendations} (${s.high || 0} high)`],
]));
children.push(spacer(200));
children.push(h2('Fix first'));
const high = m.recommendations.filter((r) => r.severity === 'High').slice(0, 8);
if (high.length) high.forEach((r) => children.push(numbered([run(r.title, { bold: true }), run(r.detail ? `${/[.!?:]$/.test(r.title) ? '' : '.'} ${r.detail}` : '')])));
else children.push(para('No high-severity findings.'));

// 2. Coverage
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('2. Coverage against the baseline'));
children.push(para(`${m.baseline.name}${m.baseline.description ? `: ${m.baseline.description}` : ''}. Each cell shows whether an active rule protects that data type in that location.`));
const locs = m.baseline.locations;
const first = 2400; const lw = Math.floor((W - first) / Math.max(locs.length, 1));
children.push(table(['Data type', ...locs.map((l) => LOC_LABEL[l] || l)],
  m.baseline.dataTypes.map((dt) => [dt.label, ...locs.map((l) => {
    const c = m.coverage[`${dt.key}|${l}`] || { state: 'Missing', policies: [] };
    const [fill, color, label] = COV[c.state] || ['FFFFFF', '000000', c.state];
    return { v: `${label}${c.partial ? ' *' : ''}`, fill, color, bold: c.state === 'Missing' };
  })]), [first, ...locs.map(() => lw)], { size: 16 }));
children.push(note('Enforced: blocks, encrypts, holds for approval or restricts on devices, in an enforced policy. Audit only: matches but only notifies, or the policy is in test mode. Not licensed: the tenant lacks the license for that location. * The policy excludes part of the location.'));
const covRows = [];
for (const dt of m.baseline.dataTypes) for (const l of locs) { const c = m.coverage[`${dt.key}|${l}`]; if (c && c.policies && c.policies.length) covRows.push([dt.label, LOC_LABEL[l] || l, c.policies.join(', ')]); }
if (covRows.length) { children.push(h2('Which policies cover each cell')); children.push(table(['Data type', 'Location', 'Policies'], covRows, [2600, 1600, 5160], { zebra: true })); }

// 3. Policies
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('3. Policies and rules'));
children.push(para('One chart per policy, rules in priority order: content is checked against each rule until one matches, and the strictest matching rule decides the outcome. Green: enforced with a complete trail. Amber: noisy, audit only or test mode. Red: no one is told, or overrides need no reason.'));
if (!m.policies.length) children.push(para('No DLP policies were found.'));
m.policies.forEach((p, pi) => {
  if (pi > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
  children.push(h2(`3.${pi + 1} ${p.name}`));
  children.push(para(run(`${modeText(p)} · created ${fmtDate(p.createdUtc)}${p.createdBy ? ` by ${p.createdBy}` : ''} · last changed ${fmtDate(p.modifiedUtc)}${p.modifiedBy ? ` by ${p.modifiedBy}` : ''}${p.distribution && p.distribution !== 'Success' ? ` · distribution: ${p.distribution}` : ''}`, { size: 18, color: '595959' })));
  let img = null;
  try { img = flowchartPng(p, locs); } catch (e) { img = null; }
  if (img) {
    let w = 624; let h = Math.round(w * img.height / img.width);
    if (h > 780) { w = Math.round(w * 780 / h); h = 780; }
    children.push(new Paragraph({ children: [new ImageRun({ type: 'png', data: img.png, transformation: { width: w, height: h } })], alignment: AlignmentType.CENTER, spacing: { after: 160 } }));
  }
  if (!p.rules.length) { children.push(para('This policy has no rules.')); return; }
  children.push(table(['#', 'Rule', 'When', 'Then', 'Period'],
    p.rules.map((r, i) => [String(i + 1), { v: `${r.name}${r.disabled ? ' (disabled)' : ''}${r.shadowedBy ? ' (redundant)' : ''}`, bold: true }, clip(whenText(r), 260), clip(actionsText(r), 260),
      `${num(r.activity.matches)} matches, ${pct(r.activity.overrideRate)} overridden, ${pct(r.activity.falsePositiveRate)} false positive${r.alerts.available ? `, ${r.alerts.total} alerts` : ''}`]),
    [400, 1900, 2700, 2560, 1800], { size: 16 }));
  for (const r of p.rules) {
    const a = r.activity; const al = r.alerts;
    const extra = [];
    if (r.noise.flags.length) extra.push(['Noise', r.noise.flags.map((f) => `${f.flag}. ${f.fix}`).join(' ')]);
    if (r.shadowedBy) extra.push(['Redundant', `Fully covered by ${str(r.shadowedBy)}`]);
    if (al.available && al.total) extra.push(['Alerts', `${al.total}: ${al.open} open, ${al.unassigned} unassigned; ${al.truePositive} true, ${al.falsePositive} false, ${al.benign} benign`]);
    if (a.topUsers.length) extra.push(['Top users', a.topUsers.slice(0, 5).map((u) => `${u.user} (${u.count})`).join(', ')]);
    if (a.justifications.length) {
      const seen = new Map(); for (const j of a.justifications) { const t = clip(j.text, 80); seen.set(t, (seen.get(t) || 0) + 1); }
      extra.push(['Override reasons', [...seen].slice(0, 5).map(([t, c]) => `"${t}"${c > 1 ? ` (${c} times)` : ''}`).join('; ')]);
    }
    if (!extra.length) continue;
    children.push(h3(r.name));
    children.push(kv(extra));
    children.push(spacer(80));
  }
});

// 4. Expected vs best practice
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('4. Expected vs best practice'));
children.push(para(`The decision path the ${m.baseline.name} baseline expects, next to each policy as deployed. The alignment score weights eight steps — scope, detection, threshold, risky sharing, action, encryption, alerting and enforcement — against that baseline. Risky-share detection is inferred from rule conditions and may read as partial.`));
if (!m.policies.length) children.push(para('No DLP policies were found.'));
m.policies.forEach((p, pi) => {
  const al = alignment(p, m.baseline);
  children.push(h2(`4.${pi + 1} ${p.name}`));
  children.push(para([run(`Alignment ${al.score} / 100`, { bold: true, color: al.score >= 80 ? '2F7D32' : al.score >= 50 ? 'B7860B' : 'C0392B' }), run(`  ·  ${al.aligned} of ${al.steps.length} steps match best practice`, { size: 18, color: '595959' })]));
  let img = null;
  try { img = alignmentPng(p, m.baseline); } catch (e) { img = null; }
  if (img) {
    let w = 624; let h = Math.round(w * img.height / img.width);
    if (h > 760) { w = Math.round(w * 760 / h); h = 760; }
    children.push(new Paragraph({ children: [new ImageRun({ type: 'png', data: img.png, transformation: { width: w, height: h } })], alignment: AlignmentType.CENTER, spacing: { after: 160 } }));
  }
  const gaps = al.steps.filter((s) => s.frac < 1);
  if (gaps.length) {
    children.push(table(['', 'Step', 'Expected', 'Actual', 'One change that fixes it'],
      gaps.map((s) => [{ v: s.state === 'crit' ? 'GAP' : 'PARTIAL', color: s.state === 'crit' ? 'C0392B' : 'B7860B', bold: true }, { v: s.label, bold: true }, clip(s.expected, 60), clip(s.actual, 60), clip(s.fix, 200)]),
      [900, 1400, 1900, 1900, 3260], { size: 16 }));
  } else children.push(para('Every step matches best practice.'));
  children.push(spacer(120));
});

// 5. Noise
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('5. Noise'));
children.push(para('Rules that create work without matching value, most flags first, each with the change that usually fixes it.'));
const noisy = m.policies.flatMap((p) => p.rules.map((r) => ({ p, r }))).filter((x) => x.r.noise.noisy)
  .sort((a, b) => b.r.noise.flags.length - a.r.noise.flags.length || b.r.activity.matches - a.r.activity.matches);
if (noisy.length) children.push(table(['Rule', 'Matches', 'Overrides', 'False positives', 'Alerts', 'Flags and fixes'],
  noisy.map(({ p, r }) => [[run(r.name, { size: 16, bold: true }), new Paragraph({ children: [run(p.name, { size: 14, color: '595959' })], spacing: { after: 0 } })], num(r.activity.matches), pct(r.activity.overrideRate), pct(r.activity.falsePositiveRate), r.alerts.available ? String(r.alerts.total) : '—',
    r.noise.flags.map((f) => new Paragraph({ children: [run(`${f.flag}. `, { size: 16, bold: true }), run(f.fix, { size: 16 })], spacing: { after: 40 } }))]),
  [2000, 900, 1000, 1000, 760, 3700], { size: 16 }));
else children.push(para('No noisy rules found.'));

// 6. Chain of custody
children.push(h1('6. Chain of custody'));
children.push(para('Each link must hold for an incident to be provable, from the moment a rule matches to a legal hold.'));
children.push(table(['Link', 'Status', 'Detail'], m.custody.map((c, i) => {
  const [fill, color] = CUST[c.status] || ['FFFFFF', '000000'];
  const items = (c.items || []).length && c.link !== 'Escalation' ? ` Affected: ${c.items.slice(0, 10).join('; ')}` : '';
  return [`${i + 1}. ${c.link}`, { v: c.status, fill, color, bold: true }, `${c.detail}${items}`];
}), [2000, 1200, 6160]));

// 7. Recommendations
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('7. Recommendations'));
children.push(para('Everything the scan found, highest impact first. Use it as the scope for remediation work.'));
children.push(table(['Severity', 'Area', 'Finding', 'Fix or detail'],
  m.recommendations.map((r) => [{ v: r.severity.toUpperCase(), color: SEV[r.severity] || '595959', bold: true }, r.area, r.title, clip(r.detail || '', 300)]),
  [1000, 1400, 3200, 3760], { size: 16, zebra: true }));

// Appendix
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('Appendix. Method and data gaps'));
children.push(para(`This scan read the tenant's DLP policies and rules, ${src ? `DLP activity from ${src} (${period})` : 'no activity data'}, Microsoft Defender DLP alerts and the settings that make up the chain of custody, with read-only access. No settings were changed. Results are a point-in-time view as of ${fmtDateLong(m.scannedAt)}.`));
if (m.activity.truncated) children.push(para('The activity data reached the record limit, so counts are a lower bound.'));
if ((m.errors || []).length) { children.push(h2('Data that could not be collected')); children.push(table(['Section', 'Reason'], m.errors.map((e) => [e.section, clip(e.message, 220)]), [3200, 6160])); }
else children.push(para('All data was collected.'));

// ---------- document ----------
const doc = new Document({
  creator: msp.companyName || 'MSP', title: `${tenantName} DLP Review`, features: { updateFields: true },
  styles: {
    default: { document: { run: { font: FONT, size: 20 } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true, color: PRIMARY }, paragraph: { spacing: { before: 240, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 24, bold: true, color: ACCENT }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 21, bold: true }, paragraph: { spacing: { before: 160, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: { config: [
    { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 240 } } } }] },
    { reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 300 } } } }] },
  ] },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1300, left: 1440 } }, titlePage: true },
    headers: { default: new Header({ children: [new Paragraph({ children: [run(`${tenantName} · DLP Review · ${fmtDate(m.scannedAt)}`, { size: 16, color: '7F7F7F' })], border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9', space: 4 } } })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [run(`Confidential · ${msp.companyName || ''} · Page `, { size: 16, color: '7F7F7F' }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: '7F7F7F' })] })] }) },
    children,
  }],
});

const out = args.out || path.join(tenantDir, 'reports', `${tenantName.replace(/[^\w.-]+/g, '-')}-DLP-Review-${String(m.scannedAt).slice(0, 10)}.docx`);
fs.mkdirSync(path.dirname(out), { recursive: true });
Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(out, buf); console.log(out); });
