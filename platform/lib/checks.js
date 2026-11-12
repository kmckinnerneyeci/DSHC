'use strict';
// Baseline checks for one tenant, evaluated against the stored snapshot (read-only; no tenant calls).
// Each check declares the data it needs. Missing data gives "unknown" (not assessed), never a pass.
//   status: pass | warn | fail | unknown | beyond (needs a higher tier than the customer's target)
const TIERS = require('../config/tiers.json');
const CAT = require('../config/catalog.json');
const dlp = require('./dlprules');
let REFS = {};
try { REFS = require('../config/references.json'); } catch { /* references are optional */ }

const arr = (v) => (Array.isArray(v) ? v : v && Array.isArray(v.value) ? v.value : v ? [v] : []);
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const lc = (v) => str(v).toLowerCase();
const locs = (v) => (v == null || v === '' ? [] : Array.isArray(v) ? v : [v]);
const names = (list, n = 5) => list.slice(0, n).map((x) => x.Name || x.DisplayName || x.name).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');
const mode = (p) => String(p.Mode || (p.Enabled === false ? 'Disable' : 'Enable'));
const isTest = (p) => /^test/i.test(mode(p));
const isOn = (p) => /^enable/i.test(mode(p));
const created = (p) => Date.parse(p.WhenCreated || p.WhenCreatedUTC || '') || null;
const ageDays = (p, now) => (created(p) ? Math.floor((now - created(p)) / 864e5) : null);
const POC = /\b(test|poc|pilot|demo|trial|temp|sandbox)\b/i;

function policySettings(p) {
  const out = {};
  for (const s of arr(p.Settings)) { const m = /^\[\s*([^,\]]+?)\s*,\s*(.*?)\s*\]$/.exec(String(s)); if (m) out[m[1].toLowerCase()] = m[2]; }
  return out;
}

// ---- Rule-level DLP helpers (see lib/dlprules.js) ----
const rulesOf = (c) => c.memo('rules', () => dlp.model(c.d('DLP', 'Policies'), c.d('DLP', 'Rules'), { labels: c.d('InfoProtection', 'SensitivityLabels'), sits: c.d('DLP', 'SensitiveInfoTypes') }));
const rnames = (list, n = 4) => list.slice(0, n).map((r) => `${r.name} (${r.policy || 'no policy'})`).join('; ') + (list.length > n ? `; and ${list.length - n} more` : '');
const tally = (list, key) => { const o = {}; for (const r of list) o[r[key]] = (o[r[key]] || 0) + 1; return Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', '); };
const sitList = (name) => (CAT.protections.find((p) => p.name === name) || {}).sits || {};

function externalCheck(c, workload) {
  const all = rulesOf(c).filter((r) => r.workloads.includes(workload) && r.external);
  const on = all.filter((r) => r.state === 'On'); const sim = all.filter((r) => r.state === 'Simulation');
  const what = workload === 'Exchange' ? 'email sent outside the organization' : 'Teams messages shared with people outside the organization';
  if (!all.length) return ['fail', `No DLP rule acts on ${what}.`];
  if (!on.length) return ['warn', `${all.length} rules act on ${what}, but none is on (${sim.length} in simulation). By action: ${tally(all, 'action')}.`];
  const acting = on.filter((r) => r.action !== 'Audit only');
  const tail = sim.length ? ` ${sim.length} more in simulation.` : '';
  return acting.length ? ['pass', `${on.length} rules are on. By action: ${tally(on, 'action')}.${tail}`] : ['warn', `${on.length} rules are on but only record matches (audit only); none warns, encrypts or blocks.${tail}`];
}

function sitCheck(c, name, what) {
  const groups = sitList(name);
  const rules = rulesOf(c);
  const hit = (state) => { const found = rules.filter((r) => r.state === state).flatMap((r) => r.sits); return Object.entries(groups).map(([g, list]) => [g, dlp.sitMatch(found, list)]).filter(([, m]) => m.length); };
  const on = hit('On'); const sim = hit('Simulation');
  if (on.length) return ['pass', `Detected by rules that are on. ${on.map(([g, m]) => `${g}: ${m.join(', ')}`).join('. ')}.`];
  if (sim.length) return ['warn', `Only rules in simulation detect ${what}: ${sim.map(([g, m]) => `${g}: ${m.join(', ')}`).join('. ')}.`];
  return ['fail', `No rule detects ${what}. Looked for: ${Object.values(groups).flat().slice(0, 6).join(', ')} and similar types.`];
}

function alertCheck(c, workloads) {
  const on = rulesOf(c).filter((r) => r.state === 'On' && r.workloads.some((w) => workloads.includes(w)));
  if (!on.length) return ['fail', `No DLP rule is on for ${workloads.join(', ')}.`];
  const silent = on.filter((r) => !r.alerts); const sev = tally(on.filter((r) => r.alerts && r.severity), 'severity');
  if (!silent.length) return ['pass', `All ${on.length} rules raise alerts or incident reports.${sev ? ` Severity: ${sev}.` : ''}`];
  return [silent.length === on.length ? 'fail' : 'warn', `${silent.length} of ${on.length} rules raise no alert or incident report: ${rnames(silent)}.${sev ? ` Alerting rules by severity: ${sev}.` : ''}`];
}

function copilotCheck(c, key, what) {
  const all = rulesOf(c).filter((r) => r.workloads.includes('Copilot') && r.copilot[key]);
  const on = all.filter((r) => r.state === 'On'); const sim = all.filter((r) => r.state === 'Simulation');
  if (on.length) return ['pass', `${what}: ${rnames(on)}.${sim.length ? ` ${sim.length} more in simulation.` : ''}`];
  if (sim.length) return ['warn', `Only in simulation: ${rnames(sim)}.`];
  if (all.length) return ['fail', `Rules exist but are off: ${rnames(all)}.`];
  return ['fail', 'No Copilot rule was found for this control.'];
}

const T = { labels: 'Sensitivity labels', auto: 'Automatic labeling', dlp: 'Data loss prevention', ai: 'Copilot and AI', ret: 'Retention and records', audit: 'Audit and alerts', irm: 'Insider Risk', cc: 'Communication Compliance', share: 'SharePoint sharing', admin: 'Administrative access', edisc: 'eDiscovery' };

const CHECKS = [
  { id: 'LBL-PUBLISHED', topic: T.labels, minTier: 1, title: 'Labels are published to users', needs: [['InfoProtection', 'SensitivityLabels'], ['InfoProtection', 'LabelPolicies']],
    fix: 'Publish every label users should be able to choose through one primary label policy, and retire or hide labels that are not needed.',
    run: (c) => {
      const labels = c.d('InfoProtection', 'SensitivityLabels').filter((l) => !l.Disabled);
      const pub = new Set(); for (const p of c.d('InfoProtection', 'LabelPolicies').filter((x) => x.Enabled !== false)) for (const l of arr(p.Labels)) pub.add(lc(l));
      const isPub = (l) => [l.Guid, l.Id, l.Name, l.DisplayName].some((k) => k && pub.has(lc(k)));
      const parents = new Set(labels.filter((l) => l.ParentId && isPub(l)).map((l) => lc(l.ParentId)));
      const un = labels.filter((l) => !isPub(l) && !parents.has(lc(l.Guid)) && !parents.has(lc(l.Id)) && !parents.has(lc(l.Name)));
      if (!labels.length) return ['fail', 'No sensitivity labels are defined.'];
      if (un.length === labels.length) return ['fail', 'No labels are published to users.'];
      return un.length ? ['warn', `${un.length} of ${labels.length} labels are not published: ${names(un)}.`] : ['pass', `All ${labels.length} labels are published.`];
    } },
  { id: 'LBL-ORDER', topic: T.labels, minTier: 1, title: 'Labels are ordered from least to most sensitive', needs: [['InfoProtection', 'SensitivityLabels']],
    fix: 'Reorder labels so Public is lowest and Highly Confidential is highest. Label order decides whether a change counts as a downgrade.',
    run: (c) => {
      const rank = dlp.rank;
      const top = c.d('InfoProtection', 'SensitivityLabels').filter((l) => !l.ParentId && !l.Disabled).map((l) => ({ n: l.DisplayName || l.Name, r: rank(l.DisplayName || l.Name), p: Number(l.Priority) })).filter((l) => l.r && Number.isFinite(l.p));
      const bad = [];
      for (const a of top) for (const b of top) if (a.r < b.r && a.p > b.p) bad.push(`${a.n} is ranked above ${b.n}`);
      if (top.length < 2) return ['unknown', 'Not enough recognisable top-level labels (Public, General or Internal, Confidential, Highly Confidential) to check the order.'];
      return bad.length ? ['fail', `${bad.slice(0, 3).join('; ')}.`] : ['pass', 'Label order runs from least to most sensitive.'];
    } },
  { id: 'LBL-COUNT', topic: T.labels, minTier: 1, title: 'Label taxonomy is short', needs: [['InfoProtection', 'SensitivityLabels']],
    fix: 'Consolidate to no more than four parent labels and ten sublabels. This is ECI guidance for usability, not a Microsoft limit.',
    run: (c) => {
      const l = c.d('InfoProtection', 'SensitivityLabels').filter((x) => !x.Disabled);
      const p = l.filter((x) => !x.ParentId).length; const s = l.length - p;
      return p > 4 || s > 10 ? ['warn', `${p} parent labels and ${s} sublabels (guidance: 4 and 10).`] : ['pass', `${p} parent labels and ${s} sublabels.`];
    } },
  { id: 'LBL-DEFAULT', topic: T.labels, minTier: 1, title: 'A default label is set for documents and email', needs: [['InfoProtection', 'LabelPolicies']],
    fix: 'Set a default label (typically General) in the primary label policy so unlabeled content is not left unclassified.',
    run: (c) => {
      const on = c.d('InfoProtection', 'LabelPolicies').filter((p) => p.Enabled !== false);
      const has = on.filter((p) => { const s = policySettings(p); return s.defaultlabelid && !/^(none|null|)$/i.test(s.defaultlabelid); });
      return has.length ? ['pass', `Default label set in ${names(has)}.`] : ['fail', 'No label policy sets a default label.'];
    } },
  { id: 'LBL-DOWNGRADE', topic: T.labels, minTier: 1, title: 'Users must justify removing or lowering a label', needs: [['InfoProtection', 'LabelPolicies']],
    fix: 'Require a justification when a label is removed or replaced with a less sensitive one.',
    run: (c) => c.d('InfoProtection', 'LabelPolicies').some((p) => /^true$/i.test(policySettings(p).requiredowngradejustification || '')) ? ['pass', 'Justification is required.'] : ['warn', 'No label policy requires a justification for downgrades.'] },
  { id: 'LBL-HELP', topic: T.labels, minTier: 1, title: 'A label help page is linked', needs: [['InfoProtection', 'LabelPolicies']],
    fix: 'Link a one-page plain-language guide to the labels from the label policy.',
    run: (c) => c.d('InfoProtection', 'LabelPolicies').some((p) => (policySettings(p).customurl || '').length > 4) ? ['pass', 'A help page is linked.'] : ['warn', 'No help page is linked from a label policy.'] },
  { id: 'LBL-ENCRYPT', topic: T.labels, minTier: 1, title: 'Highly Confidential labels apply encryption', needs: [['InfoProtection', 'SensitivityLabels']],
    fix: 'Encrypt the most sensitive labels so protection travels with the file.',
    run: (c) => {
      const hc = c.d('InfoProtection', 'SensitivityLabels').filter((l) => !l.Disabled && /highly confidential|restricted/i.test(`${l.DisplayName} ${l.ParentLabelDisplayName || ''}`));
      if (!hc.length) return ['fail', 'No Highly Confidential label was found.'];
      const enc = hc.filter((l) => l.EncryptionEnabled === true);
      return enc.length ? ['pass', `${enc.length} of ${hc.length} Highly Confidential labels encrypt.`] : ['fail', 'No Highly Confidential label applies encryption.'];
    } },
  { id: 'LBL-CONTAINER', topic: T.labels, minTier: 2, title: 'Labels extend to sites, groups and Teams', needs: [['InfoProtection', 'SensitivityLabels']],
    fix: 'Scope Confidential and Highly Confidential labels to Teams, Microsoft 365 Groups and SharePoint sites so a site label controls guest access and sharing.',
    run: (c) => c.d('InfoProtection', 'SensitivityLabels').some((l) => !l.Disabled && /site|unifiedgroup/i.test(str(l.ContentType))) ? ['pass', 'At least one label is scoped to sites or groups.'] : ['fail', 'No label is scoped to sites or groups.'] },
  { id: 'LBL-SPO', topic: T.labels, minTier: 1, title: 'Sensitivity labels are turned on for Office files in SharePoint and OneDrive', needs: [['SharePoint', 'TenantSettings']],
    fix: 'Turn on sensitivity labels for Office files in SharePoint and OneDrive. Confirm that no app depends on the older label location before enabling co-authoring of encrypted files.',
    run: (c) => { const t = c.d('SharePoint', 'TenantSettings')[0] || {}; const v = t.EnableAIPIntegration ?? t.enableAIPIntegration; return v === true ? ['pass', 'Enabled.'] : v === false ? ['fail', 'Not enabled.'] : ['unknown', 'The setting was not present in the collected data.']; } },

  { id: 'AL-ENFORCED', topic: T.auto, minTier: 2, title: 'At least one automatic labeling policy is turned on', needs: [['InfoProtection', 'AutoLabelPolicies']],
    fix: 'Start with up to two labels for the highest-value data. Simulate, review the matches, then turn the policy on.',
    run: (c) => { const p = c.d('InfoProtection', 'AutoLabelPolicies'); const on = p.filter(isOn); return on.length ? ['pass', `${on.length} of ${p.length} policies are on.`] : ['fail', p.length ? `All ${p.length} policies are in simulation or off.` : 'No automatic labeling policies exist.']; } },
  { id: 'AL-STUCK', topic: T.auto, minTier: 2, title: 'No automatic labeling policy is left in simulation', needs: [['InfoProtection', 'AutoLabelPolicies']],
    fix: 'Review each simulation. Turn on the ones that match well, and remove the ones that are no longer needed.',
    run: (c) => {
      const t = c.d('InfoProtection', 'AutoLabelPolicies').filter(isTest); const old = t.filter((p) => (ageDays(p, c.now) || 0) > 90);
      return old.length ? ['warn', `${old.length} have been in simulation for over 90 days: ${names(old)}.`] : t.length ? ['warn', `${t.length} in simulation: ${names(t)}.`] : ['pass', 'Nothing is left in simulation.'];
    } },
  { id: 'AL-SITECAP', topic: T.auto, minTier: 2, title: 'Automatic labeling site lists stay within the 1,000-site limit', needs: [['InfoProtection', 'AutoLabelPolicies']],
    fix: 'A SharePoint automatic labeling policy can explicitly include or exclude at most 1,000 sites (Microsoft Learn, checked Nov 2026; this was 100 in earlier guidance). Use adaptive scopes or a site rule instead of long site lists.',
    run: (c) => {
      const big = c.d('InfoProtection', 'AutoLabelPolicies').map((p) => ({ Name: p.Name, n: locs(p.SharePointLocation).filter((x) => !/^all$/i.test(x.Name || x.DisplayName || x)).length })).filter((p) => p.n >= 800);
      return big.length ? ['warn', big.map((p) => `${p.Name}: ${p.n} sites`).join('; ') + '.'] : ['pass', 'No policy is close to the limit.'];
    } },

  { id: 'DLP-ENFORCED', topic: T.dlp, minTier: 1, title: 'DLP is turned on for email and files', needs: [['DLP', 'Policies']],
    fix: 'Cover personal information, financial information and credentials in email, SharePoint and OneDrive. Observe first, then enforce.',
    run: (c) => { const on = c.d('DLP', 'Policies').filter((p) => isOn(p) && /exchange/i.test(str(p.Workload)) && /sharepoint/i.test(str(p.Workload))); return on.length ? ['pass', `${on.length} policies are on for email and files.`] : ['fail', 'No policy is turned on for email and files.']; } },
  { id: 'DLP-SIM', topic: T.dlp, minTier: 1, title: 'No DLP policy is left in simulation', needs: [['DLP', 'Policies']],
    fix: 'Alerts from simulation-mode policies appear only on the simulation tab, not in the DLP alerts page or Microsoft Defender. Where alerts must reach a security team, run the policy turned on with audit-only actions.',
    run: (c) => { const t = c.d('DLP', 'Policies').filter(isTest); return t.length ? ['warn', `${t.length} in simulation: ${t.slice(0, 4).map((p) => `${p.Name || p.DisplayName}${ageDays(p, c.now) != null ? ` (${ageDays(p, c.now)} days)` : ''}`).join(', ')}${t.length > 4 ? ` and ${t.length - 4} more` : ''}.`] : ['pass', 'Nothing is left in simulation.']; } },
  { id: 'DLP-POC', topic: T.dlp, minTier: 1, title: 'No test or proof-of-concept DLP policies remain', needs: [['DLP', 'Policies']],
    fix: 'Remove test and proof-of-concept policies once the configuration is final so the production set is easy to read and audit.',
    run: (c) => { const p = c.d('DLP', 'Policies').filter((x) => POC.test(x.Name || '') || x.Mode === 'Disable'); return p.length ? ['warn', `${p.length} to review: ${names(p)}.`] : ['pass', 'None found.']; } },
  { id: 'DLP-TEAMS', topic: T.dlp, minTier: 2, title: 'DLP covers Teams', needs: [['DLP', 'Policies']], feature: 'TeamsDlp',
    fix: 'Add Teams to the main DLP policies.',
    run: (c) => c.d('DLP', 'Policies').some((p) => isOn(p) && /teams/i.test(str(p.Workload))) ? ['pass', 'A policy that is on covers Teams.'] : ['fail', 'No policy that is on covers Teams.'] },
  { id: 'DLP-ENDPOINT', topic: T.dlp, minTier: 2, title: 'DLP covers devices and browsers', needs: [['DLP', 'Policies']], feature: 'EndpointDlp',
    fix: 'Onboard devices and add Endpoint DLP controls for USB, unsanctioned cloud services and unapproved AI sites. Audit first.',
    run: (c) => c.d('DLP', 'Policies').some((p) => isOn(p) && /endpoint/i.test(str(p.Workload))) ? ['pass', 'A policy that is on covers devices.'] : ['fail', 'No policy that is on covers devices.'] },
  { id: 'DLP-EXT-EXO', topic: T.dlp, minTier: 1, title: 'Email sent outside the organization is warned, encrypted or blocked', needs: [['DLP', 'Policies'], ['DLP', 'Rules']], feature: 'ExchangeDlp',
    fix: 'Add rules to the email DLP policy for content sent to people outside the organization. Record first, then show a policy tip with justification, then encrypt or block for the most sensitive content.',
    run: (c) => externalCheck(c, 'Exchange') },
  { id: 'DLP-EXT-TEAMS', topic: T.dlp, minTier: 2, title: 'Teams messages to external users are warned or blocked', needs: [['DLP', 'Policies'], ['DLP', 'Rules']], feature: 'TeamsDlp',
    fix: 'Add rules to the Teams DLP policy for messages shared with external or guest users. Record first, then warn, then block.',
    run: (c) => externalCheck(c, 'Teams') },
  { id: 'DLP-ALERTING', topic: T.dlp, minTier: 1, title: 'DLP rules for email, Teams and Copilot raise alerts', needs: [['DLP', 'Policies'], ['DLP', 'Rules']],
    fix: 'Turn on alerts (or incident reports) for every rule that is on, set a severity, and send them to the monitored mailbox or SOC.',
    run: (c) => alertCheck(c, ['Exchange', 'Teams', 'Copilot']) },
  { id: 'DLP-SIM-ALERT', topic: T.dlp, minTier: 1, title: 'Alerting is not expected from policies in simulation', needs: [['DLP', 'Policies'], ['DLP', 'Rules']],
    fix: 'Alerts from simulation-mode policies appear only on the simulation tab and never reach the DLP alerts page or Microsoft Defender. Where alerts must reach a security team, turn the policy on with audit-only actions.',
    run: (c) => { const s = rulesOf(c).filter((r) => r.state === 'Simulation' && r.alerts); return s.length ? ['warn', `${s.length} rules have alerts configured but their policy is in simulation, so no alert reaches the alerts page or Defender: ${rnames(s)}.`] : ['pass', 'No alerting rule sits in a simulation policy.']; } },
  { id: 'DLP-SIT-PII', topic: T.dlp, minTier: 1, title: 'Personal and identity numbers are detected', needs: [['DLP', 'Policies'], ['DLP', 'Rules']],
    fix: 'Add Microsoft sensitive information types for identity numbers in the regions where the customer holds personal data (passport, national ID, driver\'s licence, tax ID).',
    run: (c) => sitCheck(c, 'Personal information', 'personal or identity numbers') },
  { id: 'DLP-SIT-FIN', topic: T.dlp, minTier: 1, title: 'Bank and payment data is detected', needs: [['DLP', 'Policies'], ['DLP', 'Rules']],
    fix: 'Add Microsoft sensitive information types for credit card, bank account, SWIFT, IBAN and routing numbers.',
    run: (c) => sitCheck(c, 'Financial information', 'bank or payment data') },
  { id: 'DLP-LABEL-COND', topic: T.dlp, minTier: 1, title: 'DLP acts on the two most sensitive label groups', needs: [['DLP', 'Policies'], ['DLP', 'Rules'], ['InfoProtection', 'SensitivityLabels']],
    fix: 'Add rules with a sensitivity label condition for Confidential and Highly Confidential (or their equivalents), so labeled content is protected when it is shared.',
    run: (c) => {
      const tops = dlp.labelIndex(c.d('InfoProtection', 'SensitivityLabels')).topGroups;
      if (!tops.length) return ['unknown', 'No recognisable top-level labels were found to compare with.'];
      const cov = (state) => new Set(rulesOf(c).filter((r) => r.state === state).flatMap((r) => r.labels.map((l) => l.rank)));
      const on = cov('On'); const sim = cov('Simulation');
      const nm = (g) => g.names.join(' / ');
      const miss = tops.filter((g) => !on.has(g.rank)); const simOnly = miss.filter((g) => sim.has(g.rank));
      if (!miss.length) return ['pass', `Rules that are on cover ${tops.map(nm).join(' and ')}.`];
      return [miss.length === tops.length && !simOnly.length ? 'fail' : 'warn', `Not covered by a rule that is on: ${miss.map(nm).join(', ')}${simOnly.length ? ` (in simulation only: ${simOnly.map(nm).join(', ')})` : ''}.`];
    } },
  { id: 'DLP-CUSTOM-INV', topic: T.dlp, minTier: 2, title: 'Custom classifiers are in use', needs: [['DLP', 'Policies'], ['DLP', 'Rules'], ['DLP', 'SensitiveInfoTypes']],
    fix: 'Review custom sensitive information types that no rule uses: add them to a policy or retire them. This report does not judge the patterns themselves.',
    run: (c) => {
      const pub = new RegExp(dlp.CFG.microsoftPublisher, 'i');
      const custom = c.d('DLP', 'SensitiveInfoTypes').filter((s) => !pub.test(str(s.Publisher)));
      const used = new Set(rulesOf(c).filter((r) => r.state === 'On').flatMap((r) => r.sits.map((x) => lc(x))));
      const unused = custom.filter((s) => ![s.Name, s.Id, s.Identity].some((k) => k && used.has(lc(k))));
      const kd = c.has('DLP', 'KeywordDictionaries') ? `${c.d('DLP', 'KeywordDictionaries').length} keyword dictionaries` : 'keyword dictionaries not collected';
      const edm = c.has('DLP', 'EdmSchemas') ? `${c.d('DLP', 'EdmSchemas').length} EDM schemas` : 'EDM schemas not collected';
      const inv = `${custom.length} custom sensitive information types, ${kd}, ${edm}.`;
      if (!custom.length) return ['pass', `No custom sensitive information types. ${inv}`];
      return unused.length ? ['warn', `${inv} Not used by a rule that is on: ${names(unused)}.`] : ['pass', `${inv} Every custom type is used by a rule that is on.`];
    } },

  { id: 'AI-COPILOT-DLP', topic: T.ai, minTier: 2, title: 'A DLP policy covers Microsoft 365 Copilot', needs: [['DLP', 'Policies']],
    fix: 'Create a DLP policy for the Microsoft 365 Copilot and Copilot Chat location that keeps the most sensitive labeled content out of Copilot and protects prompts containing sensitive information. Move it from simulation to enforcement.',
    run: (c) => {
      const co = c.d('DLP', 'Policies').filter(dlp.isCopilotPolicy);
      if (!co.length) return ['fail', 'No DLP policy targets Copilot.'];
      return co.some(isOn) ? ['pass', `${co.filter(isOn).length} of ${co.length} Copilot policies are on.`] : ['warn', `${co.length} Copilot policies exist but none is on: ${names(co)}.`];
    } },
  { id: 'AI-CP-PROMPT', topic: T.ai, minTier: 2, title: 'Copilot does not respond to prompts containing sensitive information', needs: [['DLP', 'Policies'], ['DLP', 'Rules']], feature: 'CopilotDlp',
    fix: 'In a Copilot DLP policy, add a rule with a sensitive information type condition and the action to prevent Copilot from processing prompts. Microsoft lists this capability as preview.',
    run: (c) => copilotCheck(c, 'prompt', 'Prompts with sensitive information are blocked by') },
  { id: 'AI-CP-LABEL', topic: T.ai, minTier: 2, title: 'Copilot does not use files and email with the most sensitive labels', needs: [['DLP', 'Policies'], ['DLP', 'Rules'], ['InfoProtection', 'SensitivityLabels']], feature: 'CopilotDlp',
    fix: 'In a Copilot DLP policy, add a rule with a sensitivity label condition for Highly Confidential (and Confidential where agreed) and the action to prevent Copilot from processing content.',
    run: (c) => {
      const [st, detail] = copilotCheck(c, 'label', 'Labeled content is excluded by');
      if (st !== 'pass') return [st, detail];
      const tops = dlp.labelIndex(c.d('InfoProtection', 'SensitivityLabels')).topGroups;
      const covered = new Set(rulesOf(c).filter((r) => r.state === 'On' && r.workloads.includes('Copilot') && r.copilot.label).flatMap((r) => r.labels.map((l) => l.rank)));
      const labels = [...new Set(rulesOf(c).filter((r) => r.state === 'On' && r.copilot.label).flatMap((r) => r.labels.map((l) => l.full)))];
      const miss = tops.filter((g) => !covered.has(g.rank)).map((g) => g.names.join(' / '));
      return [miss.length ? 'warn' : 'pass', `Labels excluded from Copilot: ${labels.join(', ')}.${miss.length ? ` Not excluded: ${miss.join(', ')}.` : ''}`];
    } },
  { id: 'AI-CP-WEB', topic: T.ai, minTier: 2, title: 'Copilot does not use web search for prompts containing sensitive information', needs: [['DLP', 'Policies'], ['DLP', 'Rules']], feature: 'CopilotDlp',
    fix: 'In a Copilot DLP policy, add a rule with a sensitive information type condition and the action to prevent Copilot from performing web searches.',
    run: (c) => copilotCheck(c, 'web', 'Web search is blocked for sensitive prompts by') },
  { id: 'AI-CP-EXTMAIL', topic: T.ai, minTier: 3, title: 'Copilot does not use email received from external senders', needs: [['DLP', 'Policies'], ['DLP', 'Rules']], feature: 'CopilotDlp',
    fix: 'Optional (Microsoft preview): add a Copilot DLP rule with the condition "email is received from external users" to reduce prompt-injection risk from external email.',
    run: (c) => copilotCheck(c, 'externalMail', 'External email is excluded by') },
  { id: 'AI-CP-ALERT', topic: T.ai, minTier: 2, title: 'Copilot DLP rules raise alerts', needs: [['DLP', 'Policies'], ['DLP', 'Rules']], feature: 'CopilotDlp',
    fix: 'Turn on alerts for Copilot DLP rules and send them to the monitored mailbox or SOC.',
    run: (c) => alertCheck(c, ['Copilot']) },
  { id: 'AI-DSPM', topic: T.ai, minTier: 2, title: 'Data Security Posture Management (DSPM for AI) is in use', needs: [['Risk', 'DSPMforAICollectionPolicies']],
    fix: 'Use DSPM for AI to see how users interact with AI apps and to deploy Microsoft\'s recommended policies.',
    run: (c) => { const n = c.d('Risk', 'DSPMforAICollectionPolicies').length; return n ? ['pass', `${n} collection policies exist.`] : ['fail', 'No DSPM for AI collection policies exist.']; } },
  { id: 'AI-RETENTION', topic: T.ai, minTier: 2, title: 'Copilot interactions have retention', needs: [['Lifecycle', 'RetentionPolicies']],
    fix: 'Retain Copilot interactions. Copilot has its own retention location, separate from Teams chats.',
    run: (c) => { const p = c.d('Lifecycle', 'RetentionPolicies').filter((x) => x.Enabled !== false && /copilot/i.test(`${str(x.Applications)} ${str(x.Locations)}`)); return p.length ? ['pass', `Covered by ${names(p)}.`] : ['fail', 'No retention policy covers Copilot interactions.']; } },

  { id: 'RET-CORE', topic: T.ret, minTier: 1, title: 'Retention covers email, files and Teams', needs: [['Lifecycle', 'RetentionPolicies']],
    fix: 'Retain Exchange, SharePoint, OneDrive, Microsoft 365 Groups and Teams according to the customer\'s schedule. Label publishing policies do not retain content by themselves.',
    run: (c) => {
      const rules = c.d('Lifecycle', 'RetentionRules');
      const keeps = (p) => !rules.length || rules.some((r) => [p.Guid, p.Id, p.Name].filter(Boolean).includes(r.Policy) && /keep/i.test(str(r.RetentionComplianceAction)));
      const on = c.d('Lifecycle', 'RetentionPolicies').filter((p) => p.Enabled !== false && !/publish/i.test(str(p.Type)) && keeps(p));
      const cov = (k) => on.some((p) => locs(p[k]).length);
      const missing = [['Email', ['ExchangeLocation']], ['SharePoint and OneDrive', ['SharePointLocation', 'OneDriveLocation']], ['Microsoft 365 Groups', ['ModernGroupLocation']], ['Teams', ['TeamsChatLocation', 'TeamsChannelLocation']]].filter(([, ks]) => !ks.some(cov)).map(([n]) => n);
      return missing.length ? ['fail', `No retention for: ${missing.join(', ')}.`] : ['pass', 'All core workloads are retained.'];
    } },
  { id: 'RET-PERIOD', topic: T.ret, minTier: 1, title: 'Retention period matches the customer input', needs: [['Lifecycle', 'RetentionRules']], input: 'retentionYears',
    fix: 'Align the retention policies with the retention period agreed for this customer.',
    run: (c) => {
      const y = Number(c.inputs.retentionYears); if (!y) return ['unknown', 'No retention period has been entered for this customer.'];
      const days = c.d('Lifecycle', 'RetentionRules').map((r) => Number(r.RetentionDuration)).filter((n) => n > 0);
      if (!days.length) return ['unknown', 'No retention durations were collected.'];
      const off = days.filter((d) => Math.abs(d - y * 365) > y * 2);
      return off.length ? ['warn', `${off.length} of ${days.length} retention rules differ from ${y} years.`] : ['pass', `All durations match ${y} years.`];
    } },
  { id: 'RET-LOCK', topic: T.ret, minTier: 1, title: 'Preservation Lock is intentional', needs: [['Lifecycle', 'RetentionPolicies']],
    fix: 'Preservation Lock cannot be undone and the policy can never be shortened or removed. Confirm it was a deliberate decision.',
    run: (c) => { const p = c.d('Lifecycle', 'RetentionPolicies').filter((x) => x.RestrictiveRetention === true); return p.length ? ['warn', `Preservation Lock is on for ${names(p)}. This is irreversible.`] : ['pass', 'No policy uses Preservation Lock.']; } },
  { id: 'RET-RECORDS', topic: T.ret, minTier: 3, title: 'Records management is in use', needs: [['Lifecycle', 'RetentionLabels']],
    fix: 'Use record labels and disposition review where content must be kept unchanged or reviewed before deletion.',
    run: (c) => { const n = c.d('Lifecycle', 'RetentionLabels').filter((l) => l.IsRecordLabel === true).length; return n ? ['pass', `${n} record labels.`] : ['fail', 'No record labels exist.']; } },

  { id: 'ADM-GA', topic: T.admin, minTier: 1, title: 'Standing Global Administrator access is limited', needs: [['Tenant', 'DirectoryRoleMembers']],
    fix: 'Move day-to-day administrators to least-privileged roles (for example Compliance Administrator or SharePoint Administrator). Make remaining Global Administrator access eligible and time-bound through Privileged Identity Management, and keep two monitored emergency access accounts.',
    run: (c) => {
      const ga = new Set(c.d('Tenant', 'DirectoryRoleMembers').filter((r) => (r.RoleName || r._Parent) === 'Global Administrator' && r.AccountEnabled !== false && r.accountEnabled !== false && /user$/i.test(String(r.MemberType || r['@odata.type'] || 'user'))).map((r) => r.ObjectId || r.id || r.userPrincipalName));
      if (ga.size >= 5) return ['fail', `${ga.size} accounts hold permanent Global Administrator access. Microsoft recommends fewer than five.`];
      if (ga.size < 2) return ['warn', `${ga.size} account holds Global Administrator access. Microsoft recommends at least two so the tenant is not locked out.`];
      return ['pass', `${ga.size} accounts hold permanent Global Administrator access.`];
    } },
  { id: 'EDI-ADMINS', topic: T.edisc, minTier: 1, title: 'eDiscovery administrator access is limited', needs: [['eDiscovery', 'CaseAdmins']],
    fix: 'Keep the eDiscovery Administrator role to a short, named list of people who need to search and hold content, and review it regularly. Use groups only where membership is controlled.',
    run: (c) => { const a = c.d('eDiscovery', 'CaseAdmins'); return a.length > 5 ? ['warn', `${a.length} eDiscovery administrators can search and place holds on any content.`] : ['pass', `${a.length} eDiscovery administrators.`]; } },
  { id: 'EDI-HOLDS', topic: T.edisc, minTier: 1, title: 'Legal holds are on and still needed', needs: [['eDiscovery', 'CaseHoldPolicies']],
    fix: 'Turn on any hold that should be active, and release holds on closed cases so content is not kept longer than the matter requires.',
    run: (c) => {
      const holds = c.d('eDiscovery', 'CaseHoldPolicies'); if (!holds.length) return ['pass', 'No case holds are defined.'];
      const closed = new Set([...c.d('eDiscovery', 'StandardCases'), ...c.d('eDiscovery', 'PremiumCases')].filter((x) => /closed/i.test(str(x.Status))).flatMap((x) => [x.Identity, x.Name, x.Guid, x.DisplayName].filter(Boolean).map(lc)));
      const off = holds.filter((h) => h.Enabled === false || /disable/i.test(str(h.Mode)));
      const stale = holds.filter((h) => h.Enabled !== false && closed.has(lc(h.Case || h.CaseId)));
      if (off.length) return ['warn', `${off.length} of ${holds.length} holds are off: ${names(off)}.`];
      return stale.length ? ['warn', `${stale.length} holds are still on for closed cases: ${names(stale)}.`] : ['pass', `${holds.length} holds, all on.`];
    } },
  { id: 'AUD-ON', topic: T.audit, minTier: 1, title: 'The unified audit log is on', needs: [['Exchange', 'AdminAuditLogConfig']],
    fix: 'Turn on the unified audit log. Most investigations and several Purview features depend on it.',
    run: (c) => { const v = (c.d('Exchange', 'AdminAuditLogConfig')[0] || {}).UnifiedAuditLogIngestionEnabled; return v === true ? ['pass', 'On.'] : v === false ? ['fail', 'Off.'] : ['unknown', 'Not present in the collected data.']; } },
  { id: 'AUD-ALERTS', topic: T.audit, minTier: 1, title: 'Built-in alert policies are on', needs: [['Audit', 'AlertPolicies']],
    fix: 'Turn the built-in alerts back on, especially the alert for new mailbox forwarding or redirect rules.',
    run: (c) => {
      const off = c.d('Audit', 'AlertPolicies').filter((a) => a.Disabled === true); const fwd = off.filter((a) => /forward|redirect/i.test(a.Name || ''));
      return fwd.length ? ['fail', `A forwarding alert is off: ${names(fwd)}. ${off.length} alerts are off in total.`] : off.length ? ['warn', `${off.length} alerts are off: ${names(off)}.`] : ['pass', 'No alert policies are off.'];
    } },
  { id: 'AUD-ROUTE', topic: T.audit, minTier: 1, title: 'Alerts go to a monitored team, not individuals', needs: [['Audit', 'AlertPolicies']], input: 'alertMailbox',
    fix: 'Send alerts to a monitored shared mailbox or security group so they are not missed when one person is away.',
    run: (c) => {
      const box = lc(c.inputs.alertMailbox || '');
      const ind = c.d('Audit', 'AlertPolicies').filter((a) => a.Disabled !== true && arr(a.NotifyUser).some((u) => /@/.test(u) && lc(u) !== box));
      return ind.length ? ['warn', `${ind.length} alerts notify individuals${box ? ' instead of the agreed mailbox' : ''}: ${names(ind, 3)}.`] : ['pass', 'No alert notifies an individual.'];
    } },
  { id: 'AUD-RETENTION', topic: T.audit, minTier: 3, title: 'Audit retention is set to the customer\'s needs', needs: [['Audit', 'AuditRetentionPolicies']], feature: 'AuditPremium',
    fix: 'Create audit retention policies for the records and operations investigators need beyond the licence default.',
    run: (c) => { const n = c.d('Audit', 'AuditRetentionPolicies').length; return n ? ['pass', `${n} audit retention policies.`] : ['fail', 'No custom audit retention policy exists.']; } },
  { id: 'AUD-RET-COPILOT', topic: T.audit, minTier: 3, title: 'Copilot interaction records are kept as long as investigations need', needs: [['Audit', 'AuditRetentionPolicies']], feature: 'AuditPremium',
    fix: 'Create an audit retention policy for the CopilotInteraction record type with the agreed retention period (for example one year or longer), so Copilot use can be investigated after the default period ends.',
    run: (c) => {
      const p = c.d('Audit', 'AuditRetentionPolicies').filter((x) => arr(x.RecordTypes).some((t) => /copilotinteraction/i.test(str(t))));
      if (!p.length) return ['fail', 'No audit retention policy covers the CopilotInteraction record type; the licence default applies.'];
      return ['pass', p.map((x) => `${x.Name || x.Identity}: ${x.RetentionDuration || 'duration not shown'}`).join('; ') + '.'];
    } },
  { id: 'AUD-COPILOT-SAMPLE', topic: T.audit, minTier: 2, title: 'Copilot interactions are being audited', needs: [['Audit', 'CopilotInteractionSample']],
    fix: 'Confirm the unified audit log is on and that Copilot is in use. Copilot interaction records are created automatically when users use Copilot.',
    run: (c) => {
      const s = c.d('Audit', 'CopilotInteractionSample')[0] || {};
      const n = Number(s.Records) || 0;
      return n ? ['pass', `${n} Copilot interaction records were sampled from the last ${s.DaysSearched || '?'} days.`] : ['warn', `No Copilot interaction records were found in the last ${s.DaysSearched || '?'} days. Either Copilot is not in use or its activity is not reaching the audit log.`];
    } },

  { id: 'IRM-COVER', topic: T.irm, minTier: 2, title: 'Insider Risk covers departing users, data leaks and risky AI use', needs: [['Risk', 'InsiderRiskPolicies']], feature: 'InsiderRisk',
    fix: 'Start with three policies scoped to all users: data theft by departing users, data leaks, and risky AI usage. Agree privacy, HR and legal guidelines first.',
    run: (c) => {
      const p = c.d('Risk', 'InsiderRiskPolicies').filter((x) => !/setting$/i.test(str(x.InsiderRiskScenario)) && isOn(x));
      const has = (re) => p.some((x) => re.test(str(x.InsiderRiskScenario)));
      const miss = [['departing users', /theft|depart|resign|ip/i], ['data leaks', /leak/i], ['risky AI use', /unacceptable|ai/i]].filter(([, re]) => !has(re)).map(([n]) => n);
      return miss.length ? [miss.length === 3 ? 'fail' : 'warn', `Not found: ${miss.join(', ')}. Matched by policy scenario type; confirm in the portal.`] : ['pass', 'All three scenarios have a policy.'];
    } },
  { id: 'CC-SAMPLING', topic: T.cc, minTier: 3, title: 'Communication Compliance is sampled at a reviewable volume', needs: [['Risk', 'CommComplianceRules']],
    fix: 'Set the scope and sampling rate to a volume reviewers can realistically manage, and agree a review schedule.',
    run: (c) => { const r = c.d('Risk', 'CommComplianceRules'); if (!r.length) return ['fail', 'No Communication Compliance rules exist.']; const full = r.filter((x) => Number(x.SamplingRate) >= 100); return full.length ? ['warn', `${full.length} of ${r.length} rules review 100% of matching messages.`] : ['pass', 'No rule reviews everything.']; }, feature: 'CommCompliance' },

  { id: 'SHR-ANYONE', topic: T.share, minTier: 1, title: 'Anyone links are controlled', needs: [['SharePoint', 'TenantSettings']],
    fix: 'Limit anyone-with-the-link sharing at tenant level, or block it for Confidential and above with labels and DLP.',
    run: (c) => { const t = c.d('SharePoint', 'TenantSettings')[0] || {}; const v = str(t.SharingCapability ?? t.sharingCapability); if (!v) return ['unknown', 'Not present in the collected data.']; return /^externaluserandguestsharing$/i.test(v) ? ['warn', 'Anyone links are allowed at tenant level.'] : ['pass', `Sharing level: ${v}.`]; } },
];

const STAGE_PASS = [null, null, ['LBL-PUBLISHED', 'LBL-DEFAULT'], ['DLP-ENFORCED'], ['DLP-ENFORCED', 'DLP-SIM'], ['RET-CORE', 'AUD-ON', 'AUD-ALERTS']];

function run(get, customer, lic, now = Date.now()) {
  const tier = TIERS.tiers.find((t) => t.id === (customer.tier || 'standard')) || TIERS.tiers[1];
  const inputs = customer.inputs || {};
  const memo = {};
  const c = { now, inputs, d: (a, n) => arr(get(a, n)), has: (a, n) => get(a, n) != null, memo: (k, f) => (k in memo ? memo[k] : (memo[k] = f())) };
  const have = (a, n) => get(a, n) != null;
  const feat = Object.fromEntries(((lic && lic.assessed && lic.features) || []).map((f) => [f.id, f]));

  const checks = CHECKS.map((k) => {
    const out = { id: k.id, topic: k.topic, title: k.title, tier: TIERS.tiers[k.minTier - 1].id, recommendation: k.fix, learn: REFS[k.id] || [] };
    const missing = k.needs.filter(([a, n]) => !have(a, n));
    if (k.minTier > tier.rank) return { ...out, status: 'beyond', detail: `Recommended from the ${TIERS.tiers[k.minTier - 1].label} tier.` };
    if (missing.length) return { ...out, status: 'unknown', detail: `Not assessed: ${[...new Set(missing.map(([a]) => a))].join(', ')} data has not been collected.` };
    let status, detail;
    try { [status, detail] = k.run(c); } catch (e) { status = 'unknown'; detail = 'Could not be evaluated from the collected data.'; }
    if (k.feature && feat[k.feature] && feat[k.feature].licensed === false) detail += ' The licence for this capability was not found; Microsoft charges apply per user.';
    return { ...out, status, detail };
  });

  const topics = [...new Set(checks.map((x) => x.topic))].map((topic) => {
    const own = checks.filter((x) => x.topic === topic && x.status !== 'beyond');
    const scored = own.filter((x) => x.status !== 'unknown'); const pass = scored.filter((x) => x.status === 'pass').length;
    const rating = !own.length ? 'Not in tier' : !scored.length ? 'Not assessed' : pass === scored.length ? 'Aligned' : pass === 0 ? 'Gap' : 'Partly';
    return { topic, rating, pass, total: scored.length, unknown: own.length - scored.length };
  });

  const passed = (id) => (checks.find((x) => x.id === id) || {}).status === 'pass';
  let stage = 0; const anyData = checks.some((x) => x.status !== 'unknown' && x.status !== 'beyond');
  if (anyData) { stage = 1; for (let n = 2; n <= 5 && STAGE_PASS[n].every(passed); n++) stage = n; }
  const counts = {}; for (const x of checks) counts[x.status] = (counts[x.status] || 0) + 1;
  return { tier: tier.id, tierLabel: tier.label, stage: stage ? { ...TIERS.stages[stage - 1] } : null, stages: TIERS.stages, topics, counts, checks };
}

module.exports = { run, CHECKS, TIERS };
