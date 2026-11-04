// Shared by the web app's DLP views and the Word reports: list normalization, the policy flowchart,
// and the expected-vs-actual alignment model.
let _baselines;
try { ({ baselines: _baselines } = require('./baselines')); } catch { _baselines = null; }
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOC_LABEL = { Exchange: 'Exchange', SharePoint: 'SharePoint', OneDrive: 'OneDrive', Teams: 'Teams', Devices: 'Devices', Copilot: 'Copilot' };
const n = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US'));

// ---------- flowchart ----------
// Server-drawn SVG: policy entry and locations on the left, rules in priority order, each rule's outcome on the right.
// Every rule and outcome is a link to that rule's detail card below the chart.
function clip(s, max) { s = String(s ?? ''); return s.length > max ? `${s.slice(0, max - 1)}…` : s; }

function ruleTone(r, policy) {
  if (r.disabled) return 'muted';
  const silent = !r.actions.alert.on && !r.actions.incidentReport.on;
  if (silent || r.actions.override.withoutJustification) return 'bad';
  if (r.noise.noisy || !policy.enforced || r.strength <= 1) return 'warn';
  return 'good';
}

function flowchart(policy, baselineLocs) {
  const W = 760, L = 40, LW = 320, R = 420, RW = 316;
  const rows = [];
  let y = 24;
  const box = (x, yy, w, h, tone, dashed) => `<rect x="${x}" y="${yy}" width="${w}" height="${h}" rx="8" class="fc-box fc-${tone || 'plain'}" ${dashed ? 'stroke-dasharray="5 4"' : ''}/>`;
  const text = (x, yy, s, cls = 'fc-t') => `<text x="${x}" y="${yy}" class="${cls}">${esc(s)}</text>`;
  const arrowDown = (x, y1, y2, label) => `<path d="M${x} ${y1}V${y2 - 2}" class="fc-line" marker-end="url(#fc-arrow)"/>${label ? text(x + 8, (y1 + y2) / 2 + 4, label, 'fc-l') : ''}`;
  const arrowRight = (yy, label) => `<path d="M${L + LW} ${yy}H${R - 2}" class="fc-line" marker-end="url(#fc-arrow)"/>${label ? `<text x="${(L + LW + R) / 2}" y="${yy - 6}" text-anchor="middle" class="fc-l">${esc(label)}</text>` : ''}`;

  // Start
  rows.push(box(L, y, LW, 40) + `<text x="${L + LW / 2}" y="${y + 25}" text-anchor="middle" class="fc-t fc-b">${esc('Email sent, file shared, or device activity')}</text>`);
  let prevBottom = y + 40; y += 64;

  // Locations
  const covered = Object.entries(policy.locations).filter(([, v]) => v.covered).map(([k]) => LOC_LABEL[k] || k);
  const excluded = Object.entries(policy.locations).filter(([, v]) => v.covered && v.excluded.length).map(([k, v]) => `${LOC_LABEL[k] || k} (${v.excluded.length} excluded)`);
  const missing = (baselineLocs || []).filter((k) => !(policy.locations[k] && policy.locations[k].covered)).map((k) => LOC_LABEL[k] || k);
  rows.push(arrowDown(L + LW / 2, prevBottom, y));
  rows.push(box(L, y, LW, 56) + text(L + 12, y + 23, 'In a location this policy covers?', 'fc-t fc-b') + text(L + 12, y + 41, clip(covered.length ? covered.join(', ') : 'No locations', 46), 'fc-s'));
  if (missing.length || excluded.length) {
    const h = excluded.length && missing.length ? 72 : 56;
    rows.push(arrowRight(y + 28, 'no'));
    rows.push(box(R, y, RW, h, 'bad') + text(R + 12, y + 23, 'Not protected by this policy', 'fc-t fc-b')
      + (missing.length ? text(R + 12, y + 41, clip(`Not covered: ${missing.join(', ')}`, 46), 'fc-s fc-ink') : '')
      + (excluded.length ? text(R + 12, y + (missing.length ? 59 : 41), clip(`Exclusions: ${excluded.join(', ')}`, 46), 'fc-s fc-ink') : ''));
  }
  prevBottom = y + 56; y += 80;

  // Rules
  policy.rules.forEach((r, i) => {
    const tone = ruleTone(r, policy);
    const sits = r.conditions.sits.map((s) => `${s.minCount}+ ${s.name.replace(/^U\.S\. /, '')}`).join(' or ') || (r.conditions.labels.length ? `Label: ${r.conditions.labels.join(', ')}` : 'Other conditions');
    const extra = [r.conditions.other.length ? `${r.conditions.other.length} more condition(s)` : '', r.exceptions.length ? `${r.exceptions.length} exception(s)` : ''].filter(Boolean).join(', ');
    rows.push(arrowDown(L + LW / 2, prevBottom, y, i === 0 ? 'yes' : 'no match'));
    rows.push(`<a href="#${esc(r.id)}" class="fc-link">${box(L, y, LW, 72, r.disabled ? 'muted' : 'plain', r.disabled)}${text(L + 12, y + 22, clip(`Rule ${i + 1}: ${r.name}${r.disabled ? ' (disabled)' : ''}`, 40), 'fc-t fc-b')}${text(L + 12, y + 40, clip(sits, 48), 'fc-s')}${text(L + 12, y + 57, clip(extra || `Priority ${r.priority}`, 48), 'fc-s')}</a>`);
    if (!r.disabled) {
      rows.push(arrowRight(y + 36, 'match'));
      const notice = [r.actions.alert.on ? (r.actions.alert.aggregated ? 'aggregated alert' : 'alert per match') : '', r.actions.incidentReport.on ? 'incident report' : '', r.actions.notifyUser ? 'user told' : ''].filter(Boolean).join(', ') || 'no one is notified';
      const a = r.activity;
      const status = r.noise.noisy ? r.noise.flags[0].flag : `30 days: ${n(a.matches)} matches, ${n(a.overrides)} overrides`;
      rows.push(`<a href="#${esc(r.id)}" class="fc-link">${box(R, y, RW, 72, tone)}${text(R + 12, y + 22, clip(r.outcome + (policy.enforced ? '' : ' (test mode)'), 40), 'fc-t fc-b')}${text(R + 12, y + 40, clip(`Then: ${notice}`, 48), 'fc-s fc-ink')}${text(R + 12, y + 57, clip(status, 48), 'fc-s fc-ink')}</a>`);
    }
    prevBottom = y + 72; y += 96;
  });
  rows.push(arrowDown(L + LW / 2, prevBottom, y, policy.rules.length ? 'no match' : ''));
  rows.push(box(L, y, LW, 40) + `<text x="${L + LW / 2}" y="${y + 25}" text-anchor="middle" class="fc-t fc-b">${esc('No DLP action')}</text>`);
  const H = y + 64;
  return `<svg viewBox="0 0 ${W} ${H}" class="flow" role="img" aria-label="${esc(`How ${policy.name} evaluates content`)}">
  <defs><marker id="fc-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="fc-head"/></marker></defs>
  ${rows.join('\n')}</svg>`;
}

// PowerShell saves a one-entry list as a single value; make every list field a real array before drawing.
const ARRAY_KEYS = new Set(['policies', 'rules', 'sits', 'labels', 'other', 'exceptions', 'endpoint', 'recipients', 'flags', 'topUsers', 'justifications', 'alsoMatchedBy', 'included', 'excluded', 'custody', 'items', 'recommendations', 'errors', 'dataTypes', 'locations']);
function normalize(v, key) {
  if (Array.isArray(v)) return v.map((x) => normalize(x));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = normalize(x, k); return o; }
  if (key && ARRAY_KEYS.has(key) && v === null) return [];
  if (key && ARRAY_KEYS.has(key) && (v == null || typeof v !== 'object')) return v == null || v === '' ? [] : [v];
  return v;
}

// Print version of the flowchart for Word: fixed light colors (no CSS variables), no links, rendered to PNG.
const PRINT_CSS = `
  .fc-box{fill:#ffffff;stroke:#c9ced5;stroke-width:1.5}.fc-plain{stroke:#a3abb5}
  .fc-good{fill:#eaf3ea;stroke:#2f7d32;stroke-width:2}.fc-warn{fill:#f8f1df;stroke:#b7860b;stroke-width:2}
  .fc-bad{fill:#f8e6e4;stroke:#c0392b;stroke-width:2}.fc-muted{fill:#ffffff;stroke:#5b6470;opacity:.7}
  .fc-t{font-size:13px;fill:#1b1f24;font-family:Arial,'Liberation Sans','DejaVu Sans',sans-serif}.fc-b{font-weight:600}
  .fc-s{font-size:11.5px;fill:#5b6470;font-family:Arial,'Liberation Sans','DejaVu Sans',sans-serif}.fc-ink{fill:#1b1f24}
  .fc-l{font-size:11.5px;fill:#5b6470;font-family:Arial,'Liberation Sans','DejaVu Sans',sans-serif}
  .fc-line{fill:none;stroke:#8d96a1;stroke-width:1.25}.fc-head{fill:#8d96a1}`;
function flowchartPng(policy, baselineLocs, widthPx = 1520) {
  let Resvg;
  try { ({ Resvg } = require('@resvg/resvg-js')); } catch { return null; }
  const svg = flowchart(policy, baselineLocs)
    .replace(/<a [^>]*>|<\/a>/g, '')
    .replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" `)
    .replace('<defs>', `<style>${PRINT_CSS}</style><defs>`)
    .replace(/<svg ([^>]*)viewBox="0 0 (\d+) (\d+)"/, (m, pre, w, h) => `<svg ${pre}viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"`);
  const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: widthPx }, background: '#ffffff', font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } });
  return { png: r.render().asPng(), width: Number(vb[1]), height: Number(vb[2]) };
}

// ---------- alignment: expected (best practice) vs actual ----------
// Best-practice targets. config/dlp-baselines.json carries a global "practice" default and an optional
// per-baseline "practice" override; this is the fallback when config can't be read.
// confidence: 1 low / 2 medium / 3 high. maxCount: a rule should trigger at or below this instance count.
// share 'both' = flag external recipients AND anyone-with-the-link. weights sum to 100.
const PRACTICE_DEFAULT = {
  confidence: 3, maxCount: 1, share: 'both', action: 'block', encrypt: true, alert: true, enforced: true,
  weights: { scope: 18, confidence: 9, count: 9, share: 14, action: 20, encrypt: 9, alert: 9, state: 12 },
};

// Resolve the practice targets for a model's baseline (by key, then name), merging global + per-baseline.
function practiceFor(baseline) {
  const cfg = _baselines ? _baselines() : null;
  const globalP = (cfg && cfg.practice) || {};
  let entryP = {};
  if (cfg && cfg.baselines && baseline) {
    const entry = (baseline.key && cfg.baselines[baseline.key])
      || Object.values(cfg.baselines).find((b) => b.name === baseline.name) || {};
    entryP = entry.practice || {};
  }
  return {
    ...PRACTICE_DEFAULT, ...globalP, ...entryP,
    weights: { ...PRACTICE_DEFAULT.weights, ...(globalP.weights || {}), ...(entryP.weights || {}) },
  };
}

const ALIGN_FIX = {
  scope: 'Extend the policy to every baseline location so the same data cannot leave by another door.',
  confidence: 'Match sensitive info types at high confidence to cut both misses and noise.',
  count: 'Lower the instance count to 1 for high-confidence types; raise confidence, not count, to reduce noise.',
  share: 'Flag both external recipients and anyone-with-the-link, and remove any anonymous-link exception.',
  action: 'Set the high-risk rules to Block with override, keeping audit only on the low-confidence tier.',
  encrypt: 'Add an encrypt / apply-label action so a copied file stays protected after it moves.',
  alert: 'Turn on an admin alert and incident report for the block rules; aggregate low-severity matches.',
  state: 'Move the policy from test mode to enforced once the override rate is acceptable.',
};
const CONF_LABEL = ['No match', 'Low', 'Medium', 'High'];
function alGrade(frac) { return frac >= 1 ? 'good' : frac > 0 ? 'warn' : 'crit'; }

// Summarize a policy's effective behavior across its enabled rules, then score each step against practice.
// "Actual" takes the best case across enabled rules (does ANY rule block, encrypt, alert, etc.).
function alignment(policy, baseline) {
  const pr = practiceFor(baseline);
  const locs = (baseline && baseline.locations) || Object.keys(LOC_LABEL);
  const rules = (policy.rules || []).filter((r) => !r.disabled);
  const sits = rules.flatMap((r) => (r.conditions && r.conditions.sits) || []);
  const maxConf = sits.reduce((m, s) => Math.max(m, s.confidence || 0), 0);
  const minCount = sits.length ? sits.reduce((m, s) => Math.min(m, s.minCount || 0), Infinity) : Infinity;
  const otherText = rules.flatMap((r) => [...((r.conditions && r.conditions.other) || []), ...(r.exceptions || [])]).join(' ').toLowerCase();
  const hasExternal = /extern|outside|guest|recipient/.test(otherText);
  const hasAnyone = /anyone|anonymous|everyone|any ?link|public/.test(otherText);
  const anyBlock = rules.some((r) => r.actions && r.actions.block);
  const anyEncrypt = rules.some((r) => r.actions && r.actions.encrypt);
  const anyAlert = rules.some((r) => r.actions && ((r.actions.alert && r.actions.alert.on) || (r.actions.incidentReport && r.actions.incidentReport.on)));
  const covered = locs.filter((k) => policy.locations[k] && policy.locations[k].covered);
  const missing = locs.filter((k) => !(policy.locations[k] && policy.locations[k].covered));

  const raw = { covered, maxConf, minCount: minCount === Infinity ? null : minCount, hasExternal, hasAnyone, anyBlock, anyEncrypt, anyAlert, enforced: !!policy.enforced };

  const steps = [
    { key: 'scope', label: 'Scope', expected: `All ${locs.length} locations`, actual: `${covered.length} of ${locs.length} locations`,
      frac: covered.length === locs.length ? 1 : covered.length >= Math.ceil(locs.length / 2) ? 0.5 : 0 },
    { key: 'confidence', label: 'Detect', expected: 'High confidence', actual: `${CONF_LABEL[maxConf] || 'No match'}${maxConf ? ' confidence' : ''}`,
      frac: maxConf >= pr.confidence ? 1 : maxConf === pr.confidence - 1 ? 0.5 : 0 },
    { key: 'count', label: 'Threshold', expected: `Count ≥ ${pr.maxCount}`, actual: minCount === Infinity ? 'No count set' : `Count ≥ ${minCount}`,
      frac: minCount <= pr.maxCount ? 1 : minCount <= 5 ? 0.5 : 0 },
    { key: 'share', label: 'Risky share', expected: 'External + anyone-link', actual: hasExternal && hasAnyone ? 'External + anyone-link' : hasExternal ? 'External only' : 'Not detected',
      frac: hasExternal && hasAnyone ? 1 : hasExternal ? 0.5 : 0 },
    { key: 'action', label: 'Action', expected: 'Block (override)', actual: anyBlock ? 'Block (override)' : 'Audit only',
      frac: anyBlock ? 1 : 0 },
    { key: 'encrypt', label: 'Protect', expected: pr.encrypt ? 'Encrypt / label' : 'Optional', actual: anyEncrypt ? 'Encrypt / label' : 'None',
      frac: anyEncrypt ? 1 : pr.encrypt ? 0 : 1 },
    { key: 'alert', label: 'Notify', expected: 'Tip + admin alert', actual: anyAlert ? 'Tip + admin alert' : 'Policy tip only',
      frac: anyAlert ? 1 : 0 },
    { key: 'state', label: 'State', expected: 'Enforced', actual: policy.enforced ? 'Enforced' : 'Test mode',
      frac: policy.enforced ? 1 : 0 },
  ].map((st) => ({ ...st, state: alGrade(st.frac), weight: pr.weights[st.key] || 0, fix: ALIGN_FIX[st.key] }));

  let total = 0, wsum = 0;
  steps.forEach((st) => { total += st.weight * st.frac; wsum += st.weight; });
  const score = wsum ? Math.round((total / wsum) * 100) : 0;
  const gaps = steps.filter((s) => s.frac < 1).length;
  return { policy: policy.name, enforced: !!policy.enforced, steps, score, gaps, aligned: steps.length - gaps, covered, missing, locs, practice: pr, raw };
}

const AL_TONE = { good: 'good', warn: 'warn', crit: 'bad' };
// Two decision paths side by side (expected | actual), reusing the flowchart's fc-* classes so this
// themes on the web and rasterizes with PRINT_CSS for Word.
function alignmentSvg(al) {
  const colW = 300, gap = 44, L = 20, Rx = L + colW + gap, W = Rx + colW + L;
  const startTop = 38, startH = 34, stepH = 46, stepGap = 16;
  const stepTop = (i) => startTop + startH + stepGap + i * (stepH + stepGap);
  const H = stepTop(al.steps.length - 1) + stepH + 18;
  const box = (x, y, w, h, tone, dashed) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" class="fc-box fc-${tone}" ${dashed ? 'stroke-dasharray="5 4"' : ''}/>`;
  const tL = (x, y, s, cls) => `<text x="${x}" y="${y}" class="${cls}">${esc(s)}</text>`;
  const tC = (x, y, s, cls) => `<text x="${x}" y="${y}" text-anchor="middle" class="${cls}">${esc(s)}</text>`;
  const down = (x, y1, y2) => `<path d="M${x} ${y1}V${y2 - 2}" class="fc-line" marker-end="url(#al-arrow)"/>`;
  function column(x, title, actual) {
    const cx = x + colW / 2;
    let s = tC(cx, 20, title, 'fc-t fc-b');
    s += box(x, startTop, colW, startH, 'plain', true) + tC(cx, startTop + 22, 'Financial / PII content', 'fc-t');
    let prev = startTop + startH;
    al.steps.forEach((st, i) => {
      const y = stepTop(i);
      const tone = actual ? (AL_TONE[st.state] || 'plain') : 'good';
      const val = actual ? st.actual : st.expected;
      s += down(cx, prev, y) + box(x, y, colW, stepH, tone) + tL(x + 12, y + 19, st.label, 'fc-s fc-b') + tL(x + 12, y + 37, clip(val, 40), 'fc-t');
      prev = y + stepH;
    });
    return s;
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="flow" role="img" aria-label="${esc(`Expected versus actual decision path for ${al.policy}`)}">
  <defs><marker id="al-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="fc-head"/></marker></defs>
  ${column(L, 'Expected · best practice', false)}
  ${column(Rx, 'Actual · as deployed', true)}</svg>`;
}

// Print version of the alignment chart for Word: same PRINT_CSS, no links, rendered to PNG.
function alignmentPng(policy, baseline, widthPx = 1520) {
  let Resvg;
  try { ({ Resvg } = require('@resvg/resvg-js')); } catch { return null; }
  const al = alignment(policy, baseline);
  const svg = alignmentSvg(al)
    .replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" `)
    .replace('<defs>', `<style>${PRINT_CSS}</style><defs>`)
    .replace(/<svg ([^>]*)viewBox="0 0 (\d+) (\d+)"/, (m, pre, w, h) => `<svg ${pre}viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"`);
  const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: widthPx }, background: '#ffffff', font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } });
  return { png: r.render().asPng(), width: Number(vb[1]), height: Number(vb[2]), model: al };
}

module.exports = { esc, LOC_LABEL, normalize, flowchart, flowchartPng, ruleTone, alignment, alignmentSvg, alignmentPng, practiceFor };
