#!/usr/bin/env node
/*
 * Branded per-client Word report from a stored scan.
 *   node generate-report.js --tenant-dir <data/tenantId> --settings <config/settings.json> [--scan <scanId>] [--out <file.docx>]
 * Reads <scanId>/scan.json, <scanId>/results.json, history.json and the previous scan's results.json for the trend.
 */
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType, AlignmentType,
  HeadingLevel, PageBreak, Header, Footer, PageNumber, BorderStyle, LevelFormat, ImageRun, TableOfContents,
} = require('docx');

// ---------- inputs ----------
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? a.concat([[v.slice(2), arr[i + 1]]]) : a), []));
if (!args['tenant-dir'] || !args.settings) { console.error('Usage: --tenant-dir <dir> --settings <settings.json> [--scan <id>] [--out <file>]'); process.exit(1); }
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
const tenantDir = args['tenant-dir'];
const settings = readJson(args.settings);
const state = readJson(path.join(tenantDir, 'state.json'));
const scanId = args.scan || state.lastScanId;
const scan = readJson(path.join(tenantDir, scanId, 'scan.json'));
const results = readJson(path.join(tenantDir, scanId, 'results.json'));
const history = fs.existsSync(path.join(tenantDir, 'history.json')) ? [].concat(readJson(path.join(tenantDir, 'history.json'))) : [];
const prevResults = results.previousScanId && fs.existsSync(path.join(tenantDir, results.previousScanId, 'results.json'))
  ? readJson(path.join(tenantDir, results.previousScanId, 'results.json')) : null;
const prevScan = results.previousScanId && fs.existsSync(path.join(tenantDir, results.previousScanId, 'scan.json'))
  ? readJson(path.join(tenantDir, results.previousScanId, 'scan.json')) : null;
const msp = settings.msp || {};
const rcfg = settings.report || {};
const MAX_INST = rcfg.maxInstancesPerFinding || 25;
const MAX_TL = rcfg.maxTimelineRows || 150;
const MAX_INV = rcfg.maxInventoryRowsPerTable || 500;

// ---------- style ----------
const FONT = 'Arial';
const PRIMARY = (msp.reportColor || '1F4E79').replace('#', '');
const ACCENT = (msp.accentColor || '2E75B6').replace('#', '');
const W = 9360; // US Letter, 1" margins
const SEV = { Critical: 'C00000', High: 'D35400', Medium: 'B7860B', Low: '2E75B6', Info: '7F7F7F' };
const GRADE_FILL = { A: 'E2EFDA', B: 'EDF5E1', C: 'FFF2CC', D: 'FCE4D6', F: 'F8CBAD', 'N/A': 'EDEDED' };
const STATUS_LABEL = { Fail: 'Action needed', Warn: 'Improve', Pass: 'Passed', NotLicensed: 'Not licensed', NotApplicable: 'Not applicable', Error: 'Not collected' };
const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9' };
const borders = { top: border, bottom: border, left: border, right: border };

const fmtDate = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }); };
const fmtDateLong = (iso) => { const d = new Date(iso); return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }); };
const str = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
const clip = (s, n = 220) => { s = str(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const gradeOf = (score) => (score == null ? 'N/A' : score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F');
const setting = (item, name) => { const b = (item && item.settings) || {}; const k = Object.keys(b).find((x) => x.toLowerCase() === name.toLowerCase()); return k ? b[k] : undefined; };
const get = (obj, p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const inv = (p) => [].concat(get(scan.inventory, p) || []).filter(Boolean);
const has = (v) => (Array.isArray(v) ? v.filter((x) => String(x).trim() && x !== 'None').length > 0 : v !== undefined && v !== null && String(v).trim() !== '' && v !== 'None');

const run = (text, o = {}) => new TextRun({ text: str(text), font: FONT, size: o.size || 20, bold: o.bold, italics: o.italics, color: o.color });
const para = (children, o = {}) => new Paragraph({ children: [].concat(children).map((c) => (typeof c === 'string' ? run(c, o) : c)), spacing: { after: o.after ?? 120, before: o.before ?? 0 }, alignment: o.align, keepNext: o.keepNext, style: o.style, numbering: o.numbering });
const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: t })] });
const h2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: t })] });
const h3 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun({ text: t })] });
const bullet = (children) => para(children, { numbering: { reference: 'bullets', level: 0 }, after: 60 });

function cell(content, width, o = {}) {
  const paras = [].concat(content).map((c) => (c instanceof Paragraph ? c : new Paragraph({ children: [].concat(c).map((x) => (typeof x === 'string' || typeof x === 'number' ? run(x, { size: o.size || 17, bold: o.bold, color: o.color }) : x)), spacing: { after: 0 }, alignment: o.align })));
  return new TableCell({
    borders, width: { size: width, type: WidthType.DXA },
    shading: o.fill ? { fill: o.fill, type: ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 50, bottom: 50, left: 90, right: 90 }, children: paras, verticalAlign: o.vAlign,
  });
}

function table(headers, rows, widths, o = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const head = new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, widths[i], { fill: PRIMARY, color: 'FFFFFF', bold: true, size: 17 })) });
  const body = rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => {
    const spec = c && typeof c === 'object' && !Array.isArray(c) && !(c instanceof TextRun) && !(c instanceof Paragraph) && 'v' in c ? c : { v: c };
    return cell(spec.v === undefined || spec.v === null ? '' : typeof spec.v === 'string' || typeof spec.v === 'number' ? String(spec.v) : spec.v, widths[i], { fill: spec.fill || (o.zebra && ri % 2 ? 'F7F9FC' : undefined), bold: spec.bold, color: spec.color, size: o.size });
  }) }));
  return new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: widths, rows: [head, ...body] });
}

function keyValueTable(pairs, widths = [3600, 5760]) {
  return new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: widths, rows: pairs.map(([k, v]) => new TableRow({ cantSplit: true, children: [cell(k, widths[0], { fill: 'F2F2F2', bold: true }), cell(str(v), widths[1])] })) });
}

const spacer = (after = 120) => new Paragraph({ children: [], spacing: { after } });
const capNote = (shown, total, where) => (total > shown ? para(run(`Showing ${shown} of ${total}. The full list is in ${where}.`, { italics: true, size: 16, color: '595959' }), { after: 160 }) : spacer(160));

// ---------- friendly names ----------
const SKU_NAMES = Object.assign({
  SPB: 'Microsoft 365 Business Premium', O365_BUSINESS_PREMIUM: 'Microsoft 365 Business Standard', O365_BUSINESS_ESSENTIALS: 'Microsoft 365 Business Basic',
  SPE_E3: 'Microsoft 365 E3', SPE_E5: 'Microsoft 365 E5', ENTERPRISEPACK: 'Office 365 E3', ENTERPRISEPREMIUM: 'Office 365 E5',
  Microsoft_365_Copilot: 'Microsoft 365 Copilot', EMS: 'Enterprise Mobility + Security E3', EMSPREMIUM: 'Enterprise Mobility + Security E5',
  AAD_PREMIUM: 'Microsoft Entra ID P1', AAD_PREMIUM_P2: 'Microsoft Entra ID P2', EXCHANGESTANDARD: 'Exchange Online Plan 1', FLOW_FREE: 'Power Automate Free',
  INFORMATION_PROTECTION_COMPLIANCE: 'Microsoft 365 E5 Compliance',
}, (settings.report && settings.report.skuNames) || {});
const FEATURE_NAMES = Object.assign({
  AdvancedInfoProtection: 'Purview Suite (E5 or Business Premium edition)', TeamsDlp: 'Purview Suite (E5 or Business Premium edition)',
  EndpointDlp: 'Purview Suite (E5 or Business Premium edition)', AuditPremium: 'Purview Suite or Microsoft 365 E5', InsiderRisk: 'Purview Suite or Microsoft 365 E5',
  CommCompliance: 'Purview Suite or Microsoft 365 E5', EntraP1: 'Microsoft Entra ID P1', EntraP2: 'Microsoft Entra ID P2', Copilot: 'Microsoft 365 Copilot',
}, (settings.report && settings.report.featureNames) || {});
const skuName = (s) => SKU_NAMES[s] || s;
const shortUrl = (u) => String(u || '').replace(/^https:\/\/[^/]+/, '') || '/';

// ---------- derived data ----------
const tenantName = scan.tenant.name || scan.tenant.id;
const findings = results.findings || [];
const actionable = findings.filter((f) => f.status === 'Fail' || f.status === 'Warn');
const sevRank = { Critical: 0, High: 1, Medium: 2, Low: 3, Info: 4 };
const bySev = (a, b) => sevRank[a.severity] - sevRank[b.severity] || a.id.localeCompare(b.id);
const counts = results.counts || {};
const prevScore = prevResults ? prevResults.score : null;
const delta = prevScore == null || results.score == null ? null : results.score - prevScore;
const sameInstant = (a, b) => Date.parse(a) === Date.parse(b);
const sinceLast = history.filter((e) => e.source === 'ScanDiff' && sameInstant(e.timeUtc, scan.scannedAt));
const auditEvents = history.filter((e) => e.source === 'AuditLog');
const oldestAudit = auditEvents.length ? auditEvents[auditEvents.length - 1].timeUtc : null;
const sevCount = (sev) => actionable.filter((f) => f.severity === sev).length;
const areas = Object.keys(results.areas || {});

// ---------- sections ----------
const children = [];

// Cover
const logo = msp.logoPath && fs.existsSync(msp.logoPath) ? fs.readFileSync(msp.logoPath) : null;
if (logo) children.push(new Paragraph({ children: [new ImageRun({ type: path.extname(msp.logoPath).slice(1).toLowerCase() === 'jpg' ? 'jpg' : 'png', data: logo, transformation: { width: 180, height: 60 } })], spacing: { after: 600 } }));
else children.push(para(run(msp.companyName || '', { size: 28, bold: true, color: PRIMARY }), { after: 1400 }));
children.push(para(run('Microsoft 365 Data Security Health Check', { size: 48, bold: true, color: PRIMARY }), { after: 120 }));
children.push(para(run('Purview policies, privileged access, and SharePoint and OneDrive sharing', { size: 26, color: '595959' }), { after: 600 }));
children.push(para(run(tenantName, { size: 36, bold: true }), { after: 80 }));
children.push(para(run(`Scan of ${fmtDateLong(scan.scannedAt)}`, { size: 24, color: '595959' }), { after: 600 }));
const g = results.grade || gradeOf(results.score);
children.push(new Table({
  width: { size: 5200, type: WidthType.DXA }, columnWidths: [2600, 2600],
  rows: [
    new TableRow({ children: [cell(run('SCORE', { size: 16, bold: true, color: '595959' }), 2600, { fill: 'F2F2F2' }), cell(run('GRADE', { size: 16, bold: true, color: '595959' }), 2600, { fill: 'F2F2F2' })] }),
    new TableRow({ children: [
      cell([run(results.score == null ? '—' : String(results.score), { size: 72, bold: true, color: PRIMARY }), run(' / 100', { size: 24, color: '595959' })], 2600),
      cell(run(g, { size: 72, bold: true, color: PRIMARY }), 2600, { fill: GRADE_FILL[g] }),
    ] }),
  ],
}));
children.push(para(run(delta == null ? 'First scan for this client.' : `${delta >= 0 ? 'Up' : 'Down'} ${Math.abs(delta)} points since the scan of ${fmtDate(prevScan && prevScan.scannedAt)}.`, { size: 20, color: '595959' }), { before: 160, after: 1400 }));
children.push(para(run(`Prepared by ${msp.companyName || ''}${msp.contact ? ' · ' + msp.contact : ''}`, { size: 18, color: '595959' })));
children.push(para(run('Confidential. This report describes the client\'s security configuration and should be shared only with authorized staff.', { size: 16, italics: true, color: '7F7F7F' })));
children.push(new Paragraph({ children: [new PageBreak()] }));

// Contents
children.push(h1('Contents'));
children.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }));
children.push(para(run('Update the table in Word (right-click, Update Field) if page numbers show as blank.', { size: 16, italics: true, color: '7F7F7F' })));
children.push(new Paragraph({ children: [new PageBreak()] }));

// 1. Summary
children.push(h1('1. Summary'));
const topLine = `${tenantName} scores ${results.score ?? '—'} out of 100 (grade ${g})` +
  (delta == null ? '' : `, ${delta >= 0 ? 'up' : 'down'} ${Math.abs(delta)} points since ${fmtDate(prevScan && prevScan.scannedAt)}`) +
  `. ${counts.fail || 0} findings need action and ${counts.warn || 0} need improvement` +
  (sevCount('Critical') + sevCount('High') ? `; ${sevCount('Critical')} critical and ${sevCount('High')} high.` : '.');
children.push(para(topLine, { size: 22 }));
const weakest = areas.filter((a) => results.areas[a].score != null).sort((a, b) => results.areas[a].score - results.areas[b].score).slice(0, 2);
if (weakest.length) children.push(para(`The weakest areas are ${weakest.map((a) => `${a.toLowerCase()} (${results.areas[a].score})`).join(' and ')}.`));

children.push(h2('Score by area'));
children.push(table(['Area', 'Score', 'Grade', 'Need action', 'Not licensed'],
  areas.map((a) => {
    const s = results.areas[a].score; const gr = gradeOf(s);
    const fa = findings.filter((f) => f.area === a);
    return [a, { v: s == null ? '—' : String(s), bold: true }, { v: gr, fill: GRADE_FILL[gr], bold: true }, String(fa.filter((f) => f.status === 'Fail' || f.status === 'Warn').length), String(fa.filter((f) => f.status === 'NotLicensed').length)];
  }), [3960, 1200, 1200, 1500, 1500]));
children.push(spacer(200));

children.push(h2('Top priorities'));
const top = actionable.filter((f) => f.severity === 'Critical' || f.severity === 'High').sort(bySev).slice(0, 8);
if (!top.length) children.push(para('No critical or high findings.'));
for (const f of top) {
  const ex = (f.instances || []).slice(0, 2).map((i) => i.item).join('; ');
  children.push(bullet([run(`${f.severity}: `, { bold: true, color: SEV[f.severity] }), run(f.title, { bold: true }), run(ex ? ` (${clip(ex, 120)}${f.instances.length > 2 ? ` and ${f.instances.length - 2} more` : ''})` : '')]));
}
children.push(spacer());

children.push(h2('What changed since the last scan'));
if (!prevScan) children.push(para('This is the first scan, so there is no earlier scan to compare with. The change history section shows audit log activity for the last 180 days where available.'));
else {
  const ad = sinceLast.filter((c) => /Added/.test(c.operation)).length, rm = sinceLast.filter((c) => /Removed/.test(c.operation)).length, ch = sinceLast.filter((c) => /Changed/.test(c.operation)).length;
  children.push(para(`Between ${fmtDate(prevScan.scannedAt)} and ${fmtDate(scan.scannedAt)}: ${ch} items changed, ${ad} added and ${rm} removed. ${auditEvents.filter((e) => e.timeUtc > prevScan.scannedAt).length} audited admin or sharing actions were recorded in the same period. Section 4 lists them.`));
}
children.push(new Paragraph({ children: [new PageBreak()] }));

// 2. Licensing and opportunities
children.push(h1('2. Licensing and opportunities'));
const lic = scan.licensing || {};
children.push(para(`Findings are scored only against features this tenant is licensed for. ${counts.notLicensed || 0} checks need a license the tenant does not have; they are listed below as options, not scored as failures.`));
children.push(table(['Subscription', 'Licenses', 'Assigned'], (lic.skus || []).map((s) => [skuName(s.skuPartNumber), String(s.enabled), String(s.consumed)]), [5160, 2100, 2100], { zebra: true }));
children.push(spacer());
const opps = findings.filter((f) => f.status === 'NotLicensed');
if (opps.length) {
  children.push(h2('Capabilities available with additional licensing'));
  children.push(table(['Capability', 'Area', 'Why it matters', 'Needs'], opps.sort(bySev).map((f) => [f.title, f.area, clip(f.why, 160), FEATURE_NAMES[f.license] || f.license]), [2300, 1500, 3560, 2000], { zebra: true }));
}
children.push(new Paragraph({ children: [new PageBreak()] }));

// 3. Findings
children.push(h1('3. Findings'));
children.push(para('Each finding lists the items it applies to, why it matters and the recommended fix. Passed checks are listed at the end of each area.'));
for (const a of areas) {
  const fa = findings.filter((f) => f.area === a);
  const act = fa.filter((f) => f.status === 'Fail' || f.status === 'Warn').sort(bySev);
  children.push(h2(`${a} — ${results.areas[a].score ?? '—'}`));
  if (!act.length) children.push(para('No findings need action in this area.'));
  for (const f of act) {
    children.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [1300, 6660, 1400], rows: [new TableRow({ cantSplit: true, children: [
      cell(run(f.severity.toUpperCase(), { size: 16, bold: true, color: 'FFFFFF' }), 1300, { fill: SEV[f.severity] }),
      cell(run(`${f.title}`, { size: 20, bold: true }), 6660, { fill: 'F2F2F2' }),
      cell(run(`${f.id} · ${STATUS_LABEL[f.status]}`, { size: 16, color: '595959' }), 1400, { fill: 'F2F2F2' }),
    ] })] }));
    children.push(para([run('Why it matters. ', { bold: true, size: 19 }), run(f.why, { size: 19 })], { before: 80, after: 60 }));
    children.push(para([run('Recommended fix. ', { bold: true, size: 19 }), run(f.fix, { size: 19 })], { after: 80 }));
    const inst = f.instances || [];
    if (inst.length && !(inst.length === 1 && inst[0].item === 'Tenant' && inst[0].detail.length < 60)) {
      children.push(table(['Applies to', 'Detail'], inst.slice(0, MAX_INST).map((i) => [clip(/^https:\/\//.test(i.item) ? shortUrl(i.item) : i.item, 90), clip(i.detail, 200)]), [4200, 5160], { zebra: true }));
      children.push(capNote(Math.min(inst.length, MAX_INST), inst.length, 'the scan results file'));
    } else if (inst.length) children.push(para(run(inst[0].detail, { italics: true, size: 18, color: '595959' }), { after: 200 }));
    else children.push(spacer(160));
  }
  const passed = fa.filter((f) => f.status === 'Pass');
  if (passed.length) children.push(para([run(`Passed (${passed.length}): `, { bold: true, size: 18, color: '548235' }), run(passed.map((f) => f.id).join(', '), { size: 18, color: '548235' })], { after: 60 }));
  const other = fa.filter((f) => ['NotApplicable', 'Error'].includes(f.status));
  if (other.length) children.push(para(run(`Not evaluated: ${other.map((f) => `${f.id} (${f.note || STATUS_LABEL[f.status]})`).join('; ')}`, { size: 16, italics: true, color: '7F7F7F' }), { after: 200 }));
}
children.push(new Paragraph({ children: [new PageBreak()] }));

// 4. Change history
children.push(h1('4. Change history'));
children.push(para(`History combines the unified audit log${oldestAudit ? ` (records from ${fmtDate(oldestAudit)})` : ''} with a field-by-field comparison of each scan against the one before it. Changes made by ${msp.companyName || 'the MSP'} technicians are marked MSP.`));
if (prevScan) {
  children.push(h2(`Changes found between ${fmtDate(prevScan.scannedAt)} and ${fmtDate(scan.scannedAt)}`));
  if (!sinceLast.length) children.push(para('No configuration changes between the two scans.'));
  else {
    const catOrder = { PrivilegedAccess: 0, Purview: 1, Sharing: 2 };
    const rows = sinceLast.slice().sort((a, b) => (catOrder[a.category] ?? 9) - (catOrder[b.category] ?? 9)).map((c) => {
      const what = c.operation.replace('Scan comparison: ', '');
      const fields = (c.fields || []).filter((x) => !/LastModifiedBy|ModifiedBy/i.test(x.field)).map((x) => `${x.field}: ${clip(x.before, 60)} → ${clip(x.after, 60)}`).join('; ');
      return [{ v: what, bold: true, color: what === 'Removed' ? 'C00000' : what === 'Added' ? '548235' : undefined }, c.recordType, clip(c.object, 70), clip(fields || (what === 'Changed' ? '' : '—'), 200)];
    });
    children.push(table(['Change', 'Item type', 'Item', 'What changed'], rows, [1000, 1700, 2600, 4060], { zebra: true }));
  }
  children.push(spacer(200));
}
children.push(h2('Audited actions, newest first'));
if (!auditEvents.length) children.push(para('No audit log records were collected. If audit is off for this tenant (finding AUD-01), history starts from this scan.'));
else {
  const tl = auditEvents.slice(0, MAX_TL).map((e) => [fmtDate(e.timeUtc), [run(clip(e.actor, 40), { size: 16 })].concat(e.byMsp ? [run('  MSP', { size: 14, bold: true, color: ACCENT })] : []), e.category === 'PrivilegedAccess' ? 'Privileged access' : e.category, clip(e.operation, 40), clip(`${e.object}${e.detail ? ' — ' + e.detail : ''}`, 160)]);
  children.push(table(['Date', 'Who', 'Area', 'Action', 'Item and detail'], tl, [1050, 2100, 1250, 1700, 3260], { zebra: true, size: 16 }));
  children.push(capNote(Math.min(auditEvents.length, MAX_TL), auditEvents.length, 'history.json'));
}
children.push(new Paragraph({ children: [new PageBreak()] }));

// 5. Roadmap
children.push(h1('5. 90-day remediation roadmap'));
children.push(para('The roadmap orders the findings by severity. Items marked as needing a license appear in section 2.'));
const phase = (sevs) => actionable.filter((f) => sevs.includes(f.severity)).sort(bySev).map((f) => `${f.title} (${f.instances.length || 1})`);
const ph = [['Days 1–30', 'Critical and high', phase(['Critical', 'High'])], ['Days 31–60', 'Medium', phase(['Medium'])], ['Days 61–90', 'Low and follow-up', phase(['Low']).concat(['Re-scan and review the change history with the client'])]];
children.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [1500, 1700, 6160], rows: [
  new TableRow({ tableHeader: true, children: ['When', 'Focus', 'Actions'].map((h, i) => cell(h, [1500, 1700, 6160][i], { fill: PRIMARY, color: 'FFFFFF', bold: true })) }),
  ...ph.map(([w, fcs, items]) => new TableRow({ cantSplit: false, children: [cell(w, 1500, { bold: true }), cell(fcs, 1700), cell(items.length ? items.map((t) => new Paragraph({ children: [run(t, { size: 17 })], numbering: { reference: 'bullets', level: 0 }, spacing: { after: 20 } })) : 'Nothing at this severity.', 6160)] })),
] }));

// 6. DLP deep scan (when one has been run)
const dlpLatestPath = path.join(tenantDir, 'dlp', 'latest.json');
let dlp = null;
try {
  if (fs.existsSync(dlpLatestPath)) {
    const id = readJson(dlpLatestPath).scanId;
    const mp = path.join(tenantDir, 'dlp', id, 'dlp-model.json');
    if (fs.existsSync(mp)) dlp = require('../app/lib/dlpshared').normalize(readJson(mp));
  }
} catch { dlp = null; }
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('6. DLP deep scan'));
if (!dlp) {
  children.push(para('A DLP deep scan has not been run for this client. It maps every DLP rule as a flowchart, measures 30 days of real matches, overrides and alerts, checks coverage against an industry baseline, and finds rules that create noise and gaps in the chain of custody.'));
} else {
  const ds = dlp.summary;
  const dsrc = dlp.activity.source === 'ActivityExplorer' ? 'Activity Explorer' : dlp.activity.source === 'AuditLog' ? 'the unified audit log' : null;
  const age = Math.round((Date.parse(scan.scannedAt) - Date.parse(dlp.scannedAt)) / 86400000);
  children.push(para(`From the DLP deep scan of ${fmtDateLong(dlp.scannedAt)} against the ${dlp.baseline.name} baseline${age > 60 ? ` (${age} days before this health check; consider running it again)` : ''}. The full DLP Review, with a flowchart for every policy, is a separate report.`));
  children.push(keyValueTable([
    ['DLP score', `${ds.score ?? '—'} / 100`],
    ['Policies and rules', `${ds.policies} policies (${ds.enforcedPolicies} enforced), ${ds.rules} rules`],
    ['Baseline enforced', `${ds.coveragePct}%, with ${ds.gaps} data type and location gaps`],
    ['Activity', dsrc ? `${Number(ds.matches || 0).toLocaleString('en-US')} matches, ${Number(ds.overrides || 0).toLocaleString('en-US')} overrides, ${Number(ds.falsePositives || 0).toLocaleString('en-US')} false-positive reports (${fmtDate(dlp.activity.from)} to ${fmtDate(dlp.activity.to)})` : 'Not available'],
    ['Noisy rules', `${ds.noisyRules} of ${ds.rules}`],
    ['Chain of custody', `${ds.custodyComplete} of 6 links complete`],
  ]));
  children.push(spacer(160));
  children.push(h2('Coverage'));
  const dLocs = dlp.baseline.locations;
  const COVC = { Enforced: ['E2EFDA', '2F7D32', 'Enforced'], AuditOnly: ['FFF2CC', '8A6508', 'Audit only'], Missing: ['F8CBAD', 'A12B1F', 'Missing'], NotLicensed: ['EDEDED', '595959', 'Not licensed'] };
  const fw = 2400; const lw = Math.floor((W - fw) / Math.max(dLocs.length, 1));
  children.push(table(['Data type', ...dLocs],
    dlp.baseline.dataTypes.map((dt) => [dt.label, ...dLocs.map((l) => { const c = dlp.coverage[`${dt.key}|${l}`] || { state: 'Missing' }; const [fill, color, label] = COVC[c.state] || ['FFFFFF', '000000', c.state]; return { v: label, fill, color, bold: c.state === 'Missing' }; })]),
    [fw, ...dLocs.map(() => lw)], { size: 16 }));
  children.push(spacer(160));
  children.push(h2('Chain of custody'));
  const CUSTC = { Complete: ['E2EFDA', '2F7D32'], Gap: ['F8CBAD', 'A12B1F'], Partial: ['FFF2CC', '8A6508'], Unknown: ['FFF2CC', '8A6508'] };
  children.push(table(['Link', 'Status', 'Detail'], dlp.custody.map((c, i) => { const [fill, color] = CUSTC[c.status] || ['FFFFFF', '000000']; return [`${i + 1}. ${c.link}`, { v: c.status, fill, color, bold: true }, clip(c.detail, 240)]; }), [2000, 1200, 6160]));
  const dHigh = dlp.recommendations.filter((r) => r.severity === 'High').slice(0, 8);
  if (dHigh.length) {
    children.push(h2('DLP fixes to make first'));
    dHigh.forEach((r) => children.push(bullet([run(r.title, { bold: true }), run(r.detail ? `${/[.!?:]$/.test(r.title) ? '' : '.'} ${r.detail}` : '')])));
    if (dlp.recommendations.length > dHigh.length) children.push(para(run(`${dlp.recommendations.length - dHigh.length} more recommendations are in the DLP Review.`, { italics: true, size: 16, color: '595959' })));
  }
}
children.push(new Paragraph({ children: [new PageBreak()] }));

// Appendix A: inventory
children.push(h1('Appendix A. Inventory'));
children.push(para('Every item found in the tenant at the time of the scan, with its key settings and when it was last changed. Each table is followed by the changes recorded for those items.'));
const lastChanged = (i) => [fmtDate(i.modifiedUtc), i.modifiedBy].filter(Boolean).join(' by ');
const relatedChanges = (items, o = {}) => {
  const names = new Set(items.map((i) => String(i.name).toLowerCase()).filter((n) => n.length > 2));
  const types = new Set(o.types || []);
  return history.filter((e) => names.has(String(e.object || '').toLowerCase())
    || (e.source === 'ScanDiff' && types.has(e.recordType))
    || (o.ops && e.source === 'AuditLog' && o.ops.test(e.operation))).slice(0, 20);
};
function invSection(title, items, headers, widths, rowFn, o = {}) {
  children.push(h2(title));
  if (o.lead) children.push(para(o.lead));
  if (!items.length) {
    children.push(para(run(o.empty || 'None found.', { italics: true, color: '595959' })));
    const gone = o.history === false ? [] : relatedChanges([], o);
    if (gone.length) { children.push(para(run('Recorded changes', { bold: true, size: 18 }), { after: 60 })); gone.forEach((e) => children.push(bullet([run(`${fmtDate(e.timeUtc)} `, { bold: true, size: 17 }), run(`${e.actor || 'scan comparison'}${e.byMsp ? ' (MSP)' : ''}: ${clip(e.source === 'ScanDiff' ? e.detail : `${e.operation} ${e.object}${e.detail ? ' — ' + e.detail : ''}`, 220)}`, { size: 17 })]))); children.push(spacer()); }
    return;
  }
  children.push(table(headers, items.slice(0, MAX_INV).map(rowFn), widths, { zebra: true, size: 16 }));
  children.push(capNote(Math.min(items.length, MAX_INV), items.length, 'scan.json'));
  if (o.history !== false) {
    const rel = relatedChanges(items, o);
    if (rel.length) {
      children.push(para(run('Recorded changes to these items', { bold: true, size: 18 }), { after: 60, keepNext: true }));
      rel.forEach((e) => children.push(bullet([run(`${fmtDate(e.timeUtc)} `, { bold: true, size: 17 }), run(`${e.actor || 'scan comparison'}${e.byMsp ? ' (MSP)' : ''}: ${clip(e.source === 'ScanDiff' ? e.detail : `${e.operation} ${e.object}${e.detail ? ' — ' + e.detail : ''}`, 220)}`, { size: 17 })])));
      children.push(spacer());
    }
  }
}
const locs = (p, keys) => keys.filter(([k]) => has(setting(p, k))).map(([, l]) => l).join(', ') || 'none';
const DLP_LOCS = [['ExchangeLocation', 'Exchange'], ['SharePointLocation', 'SharePoint'], ['OneDriveLocation', 'OneDrive'], ['TeamsLocation', 'Teams'], ['EndpointDlpLocation', 'Devices']];
const RET_LOCS = [['ExchangeLocation', 'Exchange'], ['SharePointLocation', 'SharePoint'], ['OneDriveLocation', 'OneDrive'], ['ModernGroupLocation', 'M365 groups'], ['TeamsChatLocation', 'Teams chats'], ['TeamsChannelLocation', 'Teams channels']];

children.push(h1('A.1 Purview'));
invSection('Sensitivity labels', inv('informationProtection.labels'), ['Label', 'Priority', 'Applies to', 'Encryption', 'Last changed'], [2400, 900, 2200, 1200, 2660],
  (l) => [l.name, str(setting(l, 'Priority')), str(setting(l, 'ContentType')), String(setting(l, 'EncryptionEnabled')) === 'true' ? 'Yes' : 'No', lastChanged(l)], { types: ['SensitivityLabel'], ops: /-Label$/ });
invSection('Label policies', inv('informationProtection.labelPolicies'), ['Policy', 'Labels published', 'Default label', 'Mandatory', 'Last changed'], [2000, 2900, 1500, 1060, 1900],
  (p) => { const s = str(setting(p, 'Settings')); const def = (s.match(/defaultlabelid,\s*([0-9a-fA-F-]{36})/) || [])[1]; const lbl = def ? (inv('informationProtection.labels').find((l) => l.id === def) || {}).name || def : 'None'; return [p.name, str(setting(p, 'Labels')), lbl, /mandatory,\s*true/i.test(s) ? 'Yes' : 'No', lastChanged(p)]; }, { types: ['LabelPolicy'], ops: /-LabelPolicy$/ });
invSection('Auto-labeling policies', inv('informationProtection.autoLabelPolicies'), ['Policy', 'Mode', 'Locations', 'Last changed'], [2800, 1600, 2600, 2360],
  (p) => [p.name, str(setting(p, 'Mode')), locs(p, DLP_LOCS), lastChanged(p)]);
invSection('DLP policies', inv('dlp.policies'), ['Policy', 'Mode', 'Locations', 'Rules', 'Created', 'Last changed'], [2000, 1500, 2000, 700, 1500, 1660],
  (p) => [p.name, str(setting(p, 'Mode')), locs(p, DLP_LOCS), String((p.rules || []).length), [fmtDate(p.createdUtc), p.createdBy].filter(Boolean).join(' by '), lastChanged(p)], { types: ['DlpPolicy', 'DlpRule'], ops: /DlpCompliance/ });
const dlpRules = inv('dlp.policies').flatMap((p) => (p.rules || []).map((r) => ({ ...r, parent: p.name })));
invSection('DLP rules', dlpRules, ['Policy / rule', 'Detects', 'Actions', 'Notifies'], [2300, 3300, 1800, 1960],
  (r) => [`${r.parent} / ${r.name}`, clip(setting(r, 'ContentContainsSensitiveInformation'), 180), String(setting(r, 'BlockAccess')) === 'true' ? 'Blocks access' : 'Audit only', [has(setting(r, 'NotifyUser')) ? 'Policy tip' : '', has(setting(r, 'GenerateAlert')) ? 'Alert' : '', has(setting(r, 'GenerateIncidentReport')) ? 'Incident report' : ''].filter(Boolean).join(', ') || 'Nobody'], { history: false });
invSection('Custom sensitive information types and dictionaries', inv('dlp.customSensitiveInfoTypes').concat(inv('dlp.keywordDictionaries')), ['Name', 'Type', 'Created', 'Last changed'], [3200, 2200, 2000, 1960],
  (i) => [i.name, i.type, fmtDate(i.createdUtc), lastChanged(i)], { history: false });
invSection('Retention policies', inv('lifecycle.retentionPolicies'), ['Policy', 'Locations', 'Retention', 'Preservation lock', 'Last changed'], [2200, 2400, 1800, 1100, 1860],
  (p) => { const r = (p.rules || [])[0]; const d = r ? setting(r, 'RetentionDuration') : ''; return [p.name, locs(p, RET_LOCS), r ? `${d === 'Unlimited' ? 'Forever' : d + ' days'}, ${str(setting(r, 'RetentionComplianceAction'))}` : '', String(setting(p, 'RestrictiveRetention')) === 'true' ? 'Yes' : 'No', lastChanged(p)]; }, { types: ['RetentionPolicy', 'RetentionRule'], ops: /RetentionCompliance/ });
invSection('Retention labels', inv('lifecycle.retentionLabels'), ['Label', 'Retention', 'Action', 'Record', 'Last changed'], [2600, 1500, 1600, 1300, 2360],
  (l) => [l.name, str(setting(l, 'RetentionDuration')), str(setting(l, 'RetentionAction')), String(setting(l, 'IsRecordLabel')) === 'true' ? 'Record' : 'No', lastChanged(l)]);
children.push(h2('Audit configuration'));
const ac = get(scan.inventory, 'audit.config');
if (ac) children.push(keyValueTable([
  ['Unified audit log', ac.unifiedAuditLogIngestionEnabled ? 'On' : 'Off'], ['Mailbox auditing (organization)', ac.mailboxAuditDisabled ? 'Disabled' : 'On'], ['Customer Lockbox', ac.customerLockBoxEnabled ? 'On' : 'Off'],
  ['Mailboxes that bypass auditing', inv('audit.bypassMailboxes').map((m) => m.name).join(', ') || 'None'],
  ['Audit retention policies', inv('audit.retentionPolicies').map((p) => `${p.name} (${str(setting(p, 'RetentionDuration'))})`).join(', ') || 'Default retention only'],
]));
else children.push(para(run('Not collected.', { italics: true })));
children.push(spacer(160));
invSection('eDiscovery cases', inv('ediscovery.cases'), ['Case', 'Status', 'Opened', 'Holds', 'Locations on hold'], [2600, 1000, 1400, 800, 3560],
  (c) => [c.name, str(setting(c, 'Status')), [fmtDate(c.createdUtc), c.createdBy].filter(Boolean).join(' by '), String((c.holds || []).length), clip((c.holds || []).map((h) => [setting(h, 'ExchangeLocation'), setting(h, 'SharePointLocation')].flat().filter(Boolean).join(', ')).join('; '), 200)]);
invSection('Insider risk and communication compliance policies', inv('insiderRisk.policies').concat(inv('communicationCompliance.policies')), ['Policy', 'Type', 'Last changed'], [4000, 2800, 2560], (p) => [p.name, p.type.replace('Policy', ''), lastChanged(p)]);
invSection('Alert policies', inv('alerts.policies'), ['Alert policy', 'Severity', 'On', 'Notifies'], [4200, 1300, 800, 3060], (p) => [p.name, str(setting(p, 'Severity')), String(setting(p, 'Disabled')) === 'true' ? 'No' : 'Yes', clip(setting(p, 'NotifyUser'), 120)], { history: false });
invSection('Compliance mail flow rules', inv('exchange.transportRules'), ['Rule', 'State', 'Conditions and actions', 'Last changed'], [2600, 900, 4000, 1860],
  (r) => [r.name, str(setting(r, 'State')), clip(Object.entries(r.settings).filter(([k, v]) => /Contains|Encrypt|RightsProtection|Disclaimer|Reject|Delete|Label|Recipient|Sender/i.test(k) && has(v)).map(([k, v]) => `${k}: ${str(v)}`).join('; '), 220), lastChanged(r)]);

children.push(h1('A.2 Privileged access'));
const ras = inv('access.roleAssignments').filter((a) => a.settings.privileged || /Global Reader|Compliance|Security/.test(a.settings.roleName));
invSection('Admin role assignments', ras.sort((a, b) => a.settings.roleName.localeCompare(b.settings.roleName)), ['Role', 'Held by', 'Type', 'State', 'Ends'], [2600, 3400, 1100, 1060, 1200],
  (a) => [a.settings.roleName, a.settings.principalName, a.settings.principalType, a.settings.state, a.settings.endUtc ? fmtDate(a.settings.endUtc) : a.settings.pimData ? 'Permanent' : 'No end date'], { types: ['RoleAssignment'], ops: /role/i, lead: 'Privileged and compliance-related directory roles. Roles held through a group are listed under the group.' });
invSection('Role-assignable and privileged groups', inv('access.privilegedGroups'), ['Group', 'Roles granted', 'Members', 'Owners'], [1900, 2200, 2700, 2560],
  (gp) => [gp.name, str(gp.settings.rolesGranted) || 'None', clip(gp.settings.members, 200), clip(gp.settings.owners, 200)], { types: ['PrivilegedGroup'], ops: /group\.$/ });
invSection('Admin accounts', inv('access.adminAccounts'), ['Account', 'Roles', 'Enabled', 'Synced', 'Licensed', 'Last sign-in'], [2500, 2700, 950, 950, 1000, 1260],
  (u) => [u.name, clip(u.settings.roles, 160), u.settings.enabled ? 'Yes' : { v: 'No', color: 'C00000' }, u.settings.synced ? { v: 'Yes', color: 'C00000' } : 'No', u.settings.licensed ? 'Yes' : 'No', u.settings.lastSignInUtc ? fmtDate(u.settings.lastSignInUtc) : '—']);
invSection('Purview and Exchange role groups', inv('access.purviewRoleGroups').concat(inv('access.exchangeRoleGroups')).filter((x) => Number(setting(x, 'MemberCount')) > 0),
  ['Role group', 'Service', 'Members', 'Who'], [2300, 1100, 900, 5060], (x) => [str(setting(x, 'DisplayName')) || x.name, x.type === 'ExchangeRoleGroup' ? 'Exchange' : 'Purview', str(setting(x, 'MemberCount')), clip(setting(x, 'Members'), 260)],
  { lead: 'Role groups with at least one member.' });

children.push(h1('A.3 SharePoint and OneDrive sharing'));
const ts = inv('sharing.tenantSettings')[0];
children.push(h2('Tenant sharing settings'));
if (ts) {
  const cap = { ExternalUserAndGuestSharing: 'Anyone (including anonymous links)', ExternalUserSharingOnly: 'New and existing guests', ExistingExternalUserSharingOnly: 'Existing guests only', Disabled: 'Only people in the organization' };
  const link = { AnonymousAccess: 'Anyone', Internal: 'People in the organization', Direct: 'Specific people', None: 'Tenant default' };
  children.push(keyValueTable([
    ['SharePoint sharing', cap[setting(ts, 'SharingCapability')] || str(setting(ts, 'SharingCapability'))],
    ['OneDrive sharing', cap[setting(ts, 'OneDriveSharingCapability')] || str(setting(ts, 'OneDriveSharingCapability'))],
    ['Default link type', link[setting(ts, 'DefaultSharingLinkType')] || str(setting(ts, 'DefaultSharingLinkType'))],
    ['Default link permission', str(setting(ts, 'DefaultLinkPermission'))],
    ['Anyone links expire after', Number(setting(ts, 'RequireAnonymousLinksExpireInDays')) > 0 ? `${setting(ts, 'RequireAnonymousLinksExpireInDays')} days` : 'Never'],
    ['Guest access expires', String(setting(ts, 'ExternalUserExpirationRequired')) === 'true' ? `After ${setting(ts, 'ExternalUserExpireInDays')} days` : 'Never'],
    ['Domain restrictions', str(setting(ts, 'SharingDomainRestrictionMode'))],
    ['Guests can reshare', String(setting(ts, 'PreventExternalUsersFromResharing')) === 'true' ? 'No' : 'Yes'],
  ]));
  const rel = relatedChanges([ts]).concat(history.filter((e) => e.operation === 'SharingPolicyChanged')).filter((v, i, a) => a.indexOf(v) === i);
  if (rel.length) { children.push(para(run('Recorded changes to these settings', { bold: true, size: 18 }), { before: 120, after: 60 })); rel.forEach((e) => children.push(bullet([run(`${fmtDate(e.timeUtc)} `, { bold: true, size: 17 }), run(`${e.actor || 'scan comparison'}${e.byMsp ? ' (MSP)' : ''}: ${clip(e.detail, 200)}`, { size: 17 })]))); }
} else children.push(para(run('Not collected.', { italics: true })));
children.push(spacer(160));
const capShort = { ExternalUserAndGuestSharing: 'Anyone', ExternalUserSharingOnly: 'Guests', ExistingExternalUserSharingOnly: 'Existing guests', Disabled: 'Internal only' };
const labelName = (id) => (id ? (inv('informationProtection.labels').find((l) => l.id === id) || {}).name || id : '');
const owners = get(scan.inventory, 'sharing.groupSiteOwners') || {};
const siteRow = (s) => [s.name, clip(s.settings.owner || (owners[s.id] || []).join(', ') || '—', 60), { v: capShort[s.settings.sharingCapability] || s.settings.sharingCapability, color: s.settings.sharingCapability === 'ExternalUserAndGuestSharing' ? 'C00000' : undefined, bold: s.settings.sharingCapability === 'ExternalUserAndGuestSharing' }, labelName(s.settings.sensitivityLabel) || '—', fmtDate(s.settings.lastContentModifiedUtc)];
invSection('SharePoint sites', inv('sharing.sites').filter((s) => !s.settings.isOneDrive), ['Site', 'Owner', 'Sharing', 'Label', 'Last activity'], [2900, 2400, 1300, 1300, 1460], siteRow, { types: ['Site'] });
invSection('OneDrive accounts', inv('sharing.sites').filter((s) => s.settings.isOneDrive), ['OneDrive', 'Owner', 'Sharing', 'Label', 'Last activity'], [2900, 2400, 1300, 1300, 1460], siteRow, { history: false });
invSection('Guests', inv('sharing.guests').sort((a, b) => String(b.createdUtc).localeCompare(String(a.createdUtc))), ['Guest', 'State', 'Invited', 'Last sign-in'], [4000, 1700, 1800, 1860],
  (u) => [u.name, u.settings.state === 'PendingAcceptance' ? { v: 'Not accepted', color: 'D35400' } : u.settings.state || '', fmtDate(u.createdUtc), u.settings.lastSignInUtc ? fmtDate(u.settings.lastSignInUtc) : '—'], { history: false });
const deep = scan.deepScan;
children.push(h2('File-level sharing (deep scan)'));
if (deep && deep.sites) {
  children.push(para(`Client-approved deep scan of ${fmtDate(deep.scannedAt)}.`));
  children.push(table(['Site', 'Items checked', 'Shared items', 'Anyone links', 'Org-wide links', 'Everyone grants', 'Guest grants'], deep.sites.map((d) => [clip(d.site.replace(/^https:\/\/[^/]+/, ''), 50), String(d.itemsChecked), String(d.sharedItems), String(d.anyoneLinks), String(d.orgLinks), String(d.everyoneGrants), String(d.guestGrants)]), [2560, 1100, 1100, 1100, 1200, 1100, 1200], { zebra: true, size: 16 }));
} else children.push(para('Not run for this client. File-level permissions need an app the client approves; ask about the deep scan add-on.'));

// Appendix B: method and data gaps
children.push(new Paragraph({ children: [new PageBreak()] }));
children.push(h1('Appendix B. Method and data gaps'));
children.push(para(`This scan read the tenant's configuration through ${msp.companyName || 'the MSP'}'s delegated administrator relationship with read-only roles. No settings were changed. Results are a point-in-time view as of ${fmtDateLong(scan.scannedAt)}.`));
children.push(para('Scoring: Critical findings weigh 10, High 6, Medium 3, Low 1. A finding that only partly fails earns half. Checks the tenant is not licensed for, or that could not be collected, are left out of the score. Any failed critical finding caps the grade at C.'));
const gaps = (scan.errors || []);
if (gaps.length) { children.push(h2('Sections that could not be collected')); children.push(table(['Section', 'Reason'], gaps.map((e) => [e.section, clip(e.message, 220)]), [3200, 6160])); }
else children.push(para('All sections were collected.'));

// ---------- document ----------
const doc = new Document({
  creator: msp.companyName || 'MSP', title: `${tenantName} Data Security Health Check`, features: { updateFields: true },
  styles: {
    default: { document: { run: { font: FONT, size: 20 } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true, color: PRIMARY }, paragraph: { spacing: { before: 240, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 24, bold: true, color: ACCENT }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 21, bold: true }, paragraph: { spacing: { before: 160, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 240 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1300, left: 1440 } }, titlePage: true },
    headers: { default: new Header({ children: [new Paragraph({ children: [run(`${tenantName} · Data Security Health Check · ${fmtDate(scan.scannedAt)}`, { size: 16, color: '7F7F7F' })], border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9', space: 4 } } })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [run(`Confidential · ${msp.companyName || ''} · Page `, { size: 16, color: '7F7F7F' }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: '7F7F7F' })] })] }) },
    children,
  }],
});

const out = args.out || path.join(tenantDir, 'reports', `${tenantName.replace(/[^\w.-]+/g, '-')}-Health-Check-${scan.scannedAt.slice(0, 10)}.docx`);
fs.mkdirSync(path.dirname(out), { recursive: true });
Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(out, buf); console.log(out); });
