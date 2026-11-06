const fs = require('fs'), path = require('path');
const D = require('docx');
const { refs, meta, findings, strengths, domains } = require(path.resolve(process.argv[3] || path.join(__dirname, 'data', 'review.js')));
const OUT = process.argv[2];
const slug = String(meta.customer).replace(/[^A-Za-z0-9-]+/g, '-');
const model = JSON.parse(fs.readFileSync(path.join(OUT, '_model.json'), 'utf8'));
const { inv, summaryFacts, mCount, runInfo } = model;
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, HeadingLevel, AlignmentType, ShadingType, BorderStyle, Header, Footer, PageNumber, TableOfContents, PageBreak, ExternalHyperlink, LevelFormat } = D;

const FONT = 'Calibri', BRAND = '0B4F8A';
const sevColor = { High: 'B42318', Medium: 'B54708', Low: '175CD3', Info: '475467' };
const domColor = { 'Needs attention': 'B42318', 'Partial': 'B54708', 'Good with gaps': '175CD3', 'Foundation in place': '175CD3', 'Limited visibility': 'B54708', 'Not assessed': '475467' };
const P = (t, o = {}) => new Paragraph({ spacing: { after: 120, line: 276 }, ...o.p, children: [new TextRun({ text: String(t), font: FONT, size: 22, ...o.r })] });
const H = (t, l) => new Paragraph({ heading: l, children: [new TextRun({ text: t, font: FONT })], keepNext: true });
const bullet = t => new Paragraph({ numbering: { reference: 'bul', level: 0 }, spacing: { after: 60 }, children: [new TextRun({ text: t, font: FONT, size: 22 })] });
const num = (t, ref) => new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 60 }, children: [new TextRun({ text: t, font: FONT, size: 22 })] });
const label = t => new Paragraph({ keepNext: true, spacing: { before: 140, after: 60 }, children: [new TextRun({ text: t, font: FONT, size: 22, bold: true, color: BRAND })] });
const bd = { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD' };
const borders = { top: bd, bottom: bd, left: bd, right: bd };
const cell = (t, w, o = {}) => new TableCell({ width: { size: w, type: WidthType.DXA }, borders, margins: { top: 60, bottom: 60, left: 90, right: 90 },
  shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined,
  children: [new Paragraph({ children: [new TextRun({ text: String(t ?? ''), font: FONT, size: o.size || 19, bold: o.bold, color: o.color })] })] });
const TW = 9360;
function tbl(head, rows, widths, o = {}) {
  const tot = widths.reduce((a, b) => a + b, 0);
  const w = widths.map(x => Math.round(x * TW / tot));
  return new Table({ width: { size: TW, type: WidthType.DXA }, columnWidths: w,
    rows: [new TableRow({ tableHeader: true, children: head.map((h, i) => cell(h, w[i], { fill: BRAND, bold: true, color: 'FFFFFF' })) }),
      ...rows.map(r => new TableRow({ cantSplit: true, children: r.map((c, i) => { const s = o.colorCol === i && o.colors ? o.colors[c] : null; return cell(c, w[i], s ? { bold: true, color: s } : { size: o.size }); }) }))] });
}
const gap = () => new Paragraph({ spacing: { after: 80 }, children: [] });
const count = s => findings.filter(f => f.sev === s).length;

const body = [];
// Cover
body.push(new Paragraph({ spacing: { before: 2400, after: 200 }, children: [new TextRun({ text: meta.customer.toUpperCase(), font: FONT, size: 28, bold: true, color: BRAND, characterSpacing: 60 })] }));
body.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: meta.title, font: FONT, size: 60, bold: true })] }));
body.push(new Paragraph({ spacing: { after: 600 }, children: [new TextRun({ text: meta.subtitle, font: FONT, size: 30, color: '475467' })] }));
[['Prepared by', `${meta.author}, ${meta.role}, ${meta.org}`], ['Date', meta.date], ['Evidence collected', meta.collected], ['Version', meta.version], ['Classification', 'Confidential - customer tenant configuration']].forEach(([k, v]) =>
  body.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: k + ': ', font: FONT, size: 22, bold: true }), new TextRun({ text: v, font: FONT, size: 22 })] })));
body.push(new Paragraph({ children: [new PageBreak()] }));
body.push(H('Contents', HeadingLevel.HEADING_1));
body.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }));
body.push(new Paragraph({ children: [new PageBreak()] }));

// 1 Exec summary
body.push(H('1. Executive summary', HeadingLevel.HEADING_1));
body.push(P(meta.overviewShort));
body.push(P('Today, much of the label and policy configuration is still in testing, several important workloads have no retention coverage, and Copilot is in active use ahead of a finished protection standard.'));
body.push(P(`This review identified ${findings.length} findings: ${count('High')} high, ${count('Medium')} medium and ${count('Low')} low priority. We recommend addressing the high-priority items first.`));
body.push(label('Top recommendations'));
['Move the four test-mode DLP policies to enforced (audit first, then block) or retire them, so alerts reach the console and users are protected (F-01).',
  'Rebuild the Copilot protection policy against a short documented AI standard instead of a rule named "Testing" (F-02).',
  'Confirm that both sensitivity label policies are actually distributed to users, and publish or retire the unpublished label (F-03).',
  'Close retention gaps for Exchange, Microsoft 365 Groups, Teams channels and the Copilot location (F-09).',
  'Reduce standing privilege in Purview role groups and name a second eDiscovery administrator (F-11, F-14).'].forEach(t => body.push(num(t, 'top')));
body.push(label('At a glance'));
body.push(tbl(['Measure', 'Result'], summaryFacts, [5, 5]));
body.push(gap());
body.push(tbl(['Severity', 'Findings'], [['High', count('High')], ['Medium', count('Medium')], ['Low', count('Low')]], [5, 5], { colorCol: 0, colors: sevColor }));

body.push(H('2. Scorecard by area', HeadingLevel.HEADING_1));
body.push(tbl(['Area', 'Assessment', 'Summary'], domains, [3, 2, 6], { colorCol: 1, colors: domColor }));

body.push(H('3. Findings overview', HeadingLevel.HEADING_1));
body.push(P('The table below lists every finding. Detailed reasoning and evidence follow in section 4.'));
body.push(tbl(['ID', 'Severity', 'Area', 'Finding', 'Priority'], findings.map(f => [f.id, f.sev, f.area, f.title, f.priority]), [1, 1.3, 2, 6, 1.1], { colorCol: 1, colors: sevColor, size: 18 }));

body.push(new Paragraph({ children: [new PageBreak()] }));
body.push(H('4. Detailed findings and recommendations', HeadingLevel.HEADING_1));
findings.forEach(f => {
  body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, children: [new TextRun({ text: `${f.id}  ${f.title}`, font: FONT })] }));
  body.push(new Table({ width: { size: TW, type: WidthType.DXA }, columnWidths: [1560, 1560, 3120, 3120], rows: [new TableRow({ children: [
    cell('Severity', 1560, { fill: 'EEF2F7', bold: true }), cell(f.sev, 1560, { bold: true, color: sevColor[f.sev] }), cell(`Area: ${f.area}`, 3120, {}), cell(`Priority: ${f.priority}   Effort: ${f.effort}`, 3120, {})] })] }));
  body.push(label('What we found')); body.push(P(f.observation));
  body.push(label('Why it matters')); body.push(P(f.why));
  body.push(label('Recommendation')); body.push(P(f.recommendation));
  body.push(label('Suggested steps')); f.steps.forEach(s => body.push(num(s, 'st-' + f.id)));
  body.push(label('Supporting evidence (from the export)')); f.evidence.forEach(e => body.push(bullet(e)));
  if (f.refs.length) {
    body.push(label('Microsoft documentation'));
    f.refs.forEach(k => body.push(new Paragraph({ numbering: { reference: 'bul', level: 0 }, spacing: { after: 60 }, children: [new ExternalHyperlink({ link: refs[k][1], children: [new TextRun({ text: refs[k][0], font: FONT, size: 22, style: 'Hyperlink' })] })] })));
  }
  body.push(gap());
});

body.push(H('5. Suggested roadmap', HeadingLevel.HEADING_1));
[['Now (0-30 days)', 'Now'], ['Next (30-90 days)', 'Next'], ['Later (90+ days)', 'Later']].forEach(([t, p]) => {
  body.push(label(t)); findings.filter(f => f.priority === p).forEach(f => body.push(bullet(`${f.id}  ${f.title}`)));
});
body.push(P('Microsoft charges may apply to some capabilities. Purview licensing is per user, and some capabilities are billed through Azure pay-as-you-go. Confirm entitlement with Microsoft before enabling new features.', { r: { italics: true, color: '475467' } }));

body.push(H('6. What is working well', HeadingLevel.HEADING_1));
strengths.forEach(s => body.push(bullet(s)));

body.push(H('7. Method and limitations', HeadingLevel.HEADING_1));
body.push(P(`The review used a read-only export of the tenant configuration collected on ${meta.collected} (phases: ${runInfo.Phases.join(', ')}; Activity Explorer for the last ${runInfo.Options.ActivityExplorerDays} days). No changes were made to the tenant. An automated first pass produced candidate findings, which were then checked against the underlying exported settings. Where the export showed a different picture from the summary (for example endpoint blocking that the first pass does not count), the finding was corrected.`));
body.push(P(`Limitations: ${mCount.failed} of ${mCount.total} data sets could not be collected (Graph connection, Exchange organisation configuration, OME configuration and compliance security filters), so per-user licensing, message encryption and compliance security filters are not assessed. Empty results for role-gated areas (eDiscovery cases, Insider Risk, Communication Compliance) may reflect the permissions of the collecting account. Policy and object names are shown as they appear in the tenant. Recommendations are based on Microsoft documentation and should be validated against business and regulatory requirements before implementation.`));

body.push(new Paragraph({ children: [new PageBreak()] }));
body.push(H('Appendices: supporting data', HeadingLevel.HEADING_1));
const A = [['A', 'Information protection', [['Sensitivity labels', inv.labels, [1, 3, 3, 1.4, 3]], ['Label policies', inv.labelPolicies, [3, 1.2, 1.4, 3, 1.5]], ['Auto-labeling policies', inv.autolabel, [3.5, 2, 2.5, 3, 1.5]]]],
['B', 'Data loss prevention', [['DLP policies', inv.dlp, [4, 2, 4, 1.5]], ['DLP rules', inv.dlpRules, [4, 4, 1.4, 1, 2]], ['Activity Explorer summary (7 days)', inv.activity, [4, 3, 2]]]],
['C', 'Lifecycle and access', [['Retention policies', inv.retention, [4, 1.6, 1.4, 4]], ['Retention labels', inv.retLabels, [5, 2.5, 2, 1.2]], ['Role group membership counts', inv.roles, [7, 2]]]],
['D', 'Data collection record', [['Data sets collected (manifest)', inv.manifest, [2, 4, 1.5, 1, 6]]]]];
A.forEach(([k, t, tabs]) => {
  body.push(H(`Appendix ${k}: ${t}`, HeadingLevel.HEADING_2));
  tabs.forEach(([n, tb, w]) => { body.push(label(`${n} (${tb.rows.length})`)); body.push(tbl(tb.head, tb.rows, w, { size: 16 })); body.push(gap()); });
});

const doc = new Document({
  creator: meta.author, title: `${meta.customer} ${meta.title}`, features: { updateFields: true },
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 34, bold: true, font: FONT, color: BRAND }, paragraph: { spacing: { before: 360, after: 160 }, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 26, bold: true, font: FONT, color: '1B2430' }, paragraph: { spacing: { before: 300, after: 120 }, outlineLevel: 1 } },
    ],
  },
  numbering: { config: [
    { reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '\u2022', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] },
    { reference: 'top', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] },
    ...findings.map(f => ({ reference: 'st-' + f.id, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] })),
  ] },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1300, left: 1440 } } },
    headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `${meta.customer} - ${meta.title}`, font: FONT, size: 18, color: '667085' })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Confidential  |  Page ', font: FONT, size: 18, color: '667085' }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18, color: '667085' })] })] }) },
    children: body,
  }],
});
Packer.toBuffer(doc).then(b => { fs.writeFileSync(path.join(OUT, `${slug}-Purview-Review-Report.docx`), b); console.log('docx', b.length); });
