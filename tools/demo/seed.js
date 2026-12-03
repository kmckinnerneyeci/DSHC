'use strict';
// Demo data seeder. Builds ten fictitious tenants (standard Microsoft demo company names) with several back-dated
// collection runs each, so the portfolio, trend, baseline comparison and licensing views have a believable story.
// Everything is synthetic and deterministic (seeded PRNG). Never reads or writes a real tenant.
//   node tools/demo/seed.js --data <folder> [--reset]
const path = require('path');
const lib = (p) => require(path.join(__dirname, '..', '..', 'platform', 'lib', p));
const snapshot = lib('snapshot');
const licensing = lib('licensing');
const catalogLib = lib('catalog');
const findingsLib = lib('findings');
const history = lib('history');
const pkgLib = lib('package');

const DAY = 86400000;

function prng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (a, b) => a + Math.floor(next() * (b - a + 1)), hex: (n) => Array.from({ length: n }, () => Math.floor(next() * 16).toString(16)).join('') };
}
const guid = (r) => `${r.hex(8)}-${r.hex(4)}-4${r.hex(3)}-a${r.hex(3)}-${r.hex(12)}`;

// target = maturity of the latest run (0 to 1); start = maturity of the baseline run.
const TENANTS = [
  { name: 'Contoso Ltd', slug: 'contoso', tier: 'advanced', lic: 'e5copilot', start: 0.5, target: 0.93, runs: 6, regress: true },
  { name: 'Woodgrove Bank', slug: 'woodgrove', tier: 'regulated', lic: 'e5copilot', start: 0.55, target: 0.9, runs: 5 },
  { name: 'Fabrikam Inc', slug: 'fabrikam', tier: 'standard', lic: 'e5copilot', start: 0.35, target: 0.78, runs: 6, regress: true },
  { name: 'Adatum Corporation', slug: 'adatum', tier: 'standard', lic: 'e5', start: 0.3, target: 0.72, runs: 5 },
  { name: 'Northwind Traders', slug: 'northwind', tier: 'standard', lic: 'e5', start: 0.25, target: 0.68, runs: 4, staleArea: 'Risk' },
  { name: 'Tailwind Traders', slug: 'tailwind', tier: 'standard', lic: 'e5', start: 0.1, target: 0.3, runs: 5, partialRun: true },
  { name: 'Proseware Inc', slug: 'proseware', tier: 'essentials', lic: 'e3', start: 0.08, target: 0.26, runs: 4 },
  { name: 'Litware Inc', slug: 'litware', tier: 'essentials', lic: 'e3', start: 0.06, target: 0.24, runs: 3, regress: true },
  { name: 'Wide World Importers', slug: 'wideworldimporters', tier: 'essentials', lic: 'e3', start: 0.02, target: 0.16, runs: 3 },
  { name: "Margie's Travel", slug: 'margiestravel', tier: 'essentials', lic: 'e3', start: 0.0, target: 0.14, runs: 3 },
];

const SKU = {
  e3: { part: 'SPE_E3', plans: ['AAD_PREMIUM', 'EXCHANGE_S_ENTERPRISE', 'MIP_S_CLP1'] },
  e5: { part: 'SPE_E5', plans: ['AAD_PREMIUM', 'AAD_PREMIUM_P2', 'MIP_S_CLP1', 'MIP_S_CLP2', 'ML_CLASSIFICATION', 'COMMUNICATIONS_DLP', 'MICROSOFTENDPOINTDLP', 'M365_ADVANCED_AUDITING', 'INSIDER_RISK', 'INSIDER_RISK_MANAGEMENT', 'MICROSOFT_COMMUNICATION_COMPLIANCE'] },
};

// One tenant at one point in time. m is the maturity (0 to 1); a capability appears once m passes its threshold,
// and a per-tenant offset (off) moves every threshold a little so tenants are not identical.
function generate(t, m, off, r0) {
  const on = (th) => m >= th + off;
  const sim = (th) => m >= th + off - 0.15;
  const mode = (th) => (on(th) ? 'Enable' : sim(th) ? 'TestWithNotifications' : null);
  const users = t.users;
  const skuIds = { e3: '05e9a617-0261-4cee-bb44-138d3ef5d965', e5: '06ebc4ee-1bb5-47dd-8120-11324bc54e06', copilot: '639dec6b-bb19-468b-871c-c5c441c4b0cb' };
  const R = prng(r0 + Math.round(m * 1000));
  const D = {};
  const set = (area, name, data) => { (D[area] = D[area] || []).push({ name, data }); };

  const dom = `${t.slug}.onmicrosoft.com`;
  set('Tenant', 'Organization', [{ displayName: t.name, id: t.tenantId, verifiedDomains: [{ name: dom, isDefault: true }], countryLetterCode: 'US' }]);
  set('Tenant', 'VerifiedDomains', [{ id: dom, isDefault: true, isVerified: true, authenticationType: 'Managed' }]);
  const gaCount = m > 0.6 ? R.int(2, 4) : m > 0.25 ? R.int(4, 6) : R.int(6, 8);
  set('Tenant', 'DirectoryRoleMembers', Array.from({ length: gaCount }, (_, i) => ({ RoleName: 'Global Administrator', ObjectId: guid(R), DisplayName: `Admin ${i + 1}`, AccountEnabled: true, MemberType: 'User' })));

  const base = t.lic === 'e3' ? 'e3' : 'e5';
  const skus = [{ skuId: skuIds[base], skuPartNumber: SKU[base].part, capabilityStatus: 'Enabled', prepaidUnits: { enabled: users + R.int(0, 8), suspended: 0, warning: 0 }, consumedUnits: users, servicePlans: SKU[base].plans.map((p) => ({ servicePlanId: guid(R), servicePlanName: p, provisioningStatus: 'Success' })) }];
  if (t.lic === 'e5copilot') skus.push({ skuId: skuIds.copilot, skuPartNumber: 'Microsoft_365_Copilot', capabilityStatus: 'Enabled', prepaidUnits: { enabled: Math.round(users * 0.4), suspended: 0, warning: 0 }, consumedUnits: Math.round(users * 0.35), servicePlans: [] });
  set('Licensing', 'SubscribedSkus', skus);
  set('Licensing', 'UserLicenses', Array.from({ length: users + 3 }, (_, i) => ({ UserPrincipalName: `user${i + 1}@${dom}`, AccountEnabled: true, UserType: i >= users ? 'Guest' : 'Member', SkuIds: i >= users ? [] : i < users - R.int(0, 3) ? [skus[0].skuId] : [] })));

  const labels = [];
  const add = (name, enc = false) => labels.push({ Guid: guid(R), Name: name.replace(/\W+/g, ''), DisplayName: name, Priority: 0, EncryptionEnabled: enc, Disabled: false, ContentType: 'File, Email' });
  if (on(0.12)) { add('Public'); add('General'); add('Confidential - Internal'); add('Highly Confidential - Restricted', true); add('Highly Confidential - Specific People', true); }
  if (on(0.45)) { add('Confidential - Client / Investor'); add('Confidential - Financial / Regulated', true); add('Confidential - HR / Employee', true); }
  if (on(0.7)) { add('Highly Confidential - Legal / Privileged', true); add('Highly Confidential - Board & M&A', true); }
  const rank = (l) => (/^Public/.test(l.DisplayName) ? 0 : /^General/.test(l.DisplayName) ? 1 : /^Confidential/.test(l.DisplayName) ? 2 : 3);
  labels.sort((a, b) => rank(a) - rank(b)).forEach((l, i) => { l.Priority = i; });
  if (on(0.55)) labels.forEach((l) => { if (/^(Confidential|Highly)/.test(l.DisplayName)) l.ContentType = 'File, Email, Site, UnifiedGroup'; });
  if (!on(0.12)) labels.push({ Guid: guid(R), Name: 'TestLabel', DisplayName: 'Test label', Priority: 0, EncryptionEnabled: false, Disabled: false, ContentType: 'File, Email' });
  set('InfoProtection', 'SensitivityLabels', labels);
  const general = labels.find((l) => l.DisplayName === 'General');
  const settings = [];
  if (on(0.3) && general) settings.push(`[defaultlabelid, ${general.Guid}]`);
  if (on(0.5)) settings.push('[mandatory, true]');
  if (on(0.6)) settings.push('[requiredowngradejustification, true]');
  if (on(0.55)) settings.push(`[customurl, https://${t.slug}.example.com/labels]`);
  set('InfoProtection', 'LabelPolicies', on(0.2) ? [{ Name: 'Global labels', Enabled: true, Labels: labels.map((l) => l.Name), Settings: settings }] : [{ Name: 'Pilot labels', Enabled: true, Labels: ['TestLabel'], Settings: [] }]);
  const al = mode(0.65);
  set('InfoProtection', 'AutoLabelPolicies', al ? [{ Name: 'Label client sites', Mode: al, WhenCreated: '2026-01-01T00:00:00Z', SharePointLocation: [{ Name: `https://${t.slug}.sharepoint.com/sites/clients`, DisplayName: 'Clients' }] }] : []);

  const SIT_PI = [{ Name: 'U.S. Social Security Number (SSN)' }, { Name: "U.S. Driver's License Number" }];
  const SIT_FIN = [{ Name: 'Credit Card Number' }, { Name: 'U.S. Bank Account Number' }, { Name: 'ABA Routing Number' }];
  const defs = [
    { n: 'Personal information - Exchange and SharePoint', th: 0.28, wl: 'Exchange, SharePoint, OneDrive', sit: SIT_PI },
    { n: 'Financial information - Exchange and SharePoint', th: 0.34, wl: 'Exchange, SharePoint, OneDrive', sit: SIT_FIN },
    { n: 'Credentials and secrets', th: 0.42, wl: 'Exchange, SharePoint, OneDrive', sit: [{ Name: 'Azure Storage Account Key' }, { Name: 'General Password' }] },
    { n: 'Anonymous links', th: 0.5, wl: 'SharePoint, OneDrive', sit: [] },
    { n: 'Labeled content shared externally', th: 0.56, wl: 'Exchange, SharePoint, OneDrive, Teams', sit: [] },
    { n: 'Unapproved AI websites (DSPM for AI)', th: 0.66, wl: 'Endpoint', sit: [] },
    { n: 'Microsoft 365 Copilot', th: 0.7, wl: 'Copilot', sit: [], copilot: true },
  ];
  const pols = []; const rules = [];
  for (const d of defs) {
    const md = mode(d.th); if (!md) continue;
    if (d.copilot && t.lic !== 'e5copilot') continue;
    pols.push({ Name: d.n, Mode: md, Workload: d.wl, WhenCreated: '2026-01-01T00:00:00Z', DistributionStatus: 'Success' });
    const rule = { Name: `${d.n} rule`, ParentPolicyName: d.n, Disabled: false, AccessScope: 'NotInOrganization', GenerateAlert: ['SiteAdmin'], ReportSeverityLevel: m > 0.6 ? 'High' : 'Medium' };
    if (d.sit.length) rule.ContentContainsSensitiveInformation = d.sit;
    if (on(d.th + 0.05)) rule.BlockAccess = true; else rule.NotifyUser = ['LastModifier'];
    if (d.copilot) rule.RestrictAccess = [{ setting: 'Processing prompts', value: 'Block' }];
    rules.push(rule);
  }
  set('DLP', 'Policies', pols);
  set('DLP', 'Rules', rules);
  set('DLP', 'SensitiveInfoTypes', [{ Name: 'Credit Card Number', Publisher: 'Microsoft Corporation', Id: guid(R) }, { Name: 'U.S. Social Security Number (SSN)', Publisher: 'Microsoft Corporation', Id: guid(R) }]);

  const rp = []; const rr = [];
  if (on(0.35)) { rp.push({ Name: 'Exchange and SharePoint 7 years', Enabled: true, Type: 'Retention', ExchangeLocation: [{ Name: 'All' }], SharePointLocation: [{ Name: 'All' }], OneDriveLocation: [{ Name: 'All' }] }); rr.push({ Name: 'Keep 7 years', Policy: 'Exchange and SharePoint 7 years', RetentionComplianceAction: 'Keep', RetentionDuration: 2555 }); }
  if (on(0.5)) { rp.push({ Name: 'Teams chats 3 years', Enabled: true, Type: 'Retention', TeamsChatLocation: [{ Name: 'All' }], TeamsChannelLocation: [{ Name: 'All' }], ModernGroupLocation: [{ Name: 'All' }] }); rr.push({ Name: 'Keep Teams 3 years', Policy: 'Teams chats 3 years', RetentionComplianceAction: 'Keep', RetentionDuration: 1095 }); }
  if (on(0.7) && t.lic === 'e5copilot') { rp.push({ Name: 'Copilot interactions', Enabled: true, Type: 'Retention', Applications: ['MicrosoftCopilotExperiences'], Locations: ['Microsoft Copilot experiences'] }); rr.push({ Name: 'Keep Copilot 1 year', Policy: 'Copilot interactions', RetentionComplianceAction: 'Keep', RetentionDuration: 365 }); }
  set('Lifecycle', 'RetentionPolicies', rp);
  set('Lifecycle', 'RetentionRules', rr);
  set('Lifecycle', 'RetentionLabels', on(0.55) ? [{ Name: 'Contract record', IsRecordLabel: true }, { Name: 'Finance 7 years', IsRecordLabel: false }] : []);

  set('Exchange', 'AdminAuditLogConfig', [{ UnifiedAuditLogIngestionEnabled: m > 0.06 || t.lic !== 'e3' }]);
  set('Audit', 'AlertPolicies', on(0.4) ? [{ Name: 'DLP policy match - high severity', Disabled: false, NotifyUser: ['secops'] }, { Name: 'Forwarding rule created', Disabled: false, NotifyUser: ['secops'] }] : [{ Name: 'Forwarding rule created', Disabled: true, NotifyUser: [] }]);
  set('Audit', 'AuditRetentionPolicies', on(0.62) && t.lic !== 'e3' ? [{ Name: 'Copilot and key workloads', RecordTypes: ['CopilotInteraction', 'ExchangeAdmin', 'SharePointFileOperation'], RetentionDuration: 'OneYear' }] : []);
  set('Audit', 'CopilotInteractionSample', [{ DaysSearched: 7, Records: t.lic === 'e5copilot' ? R.int(40, 400) : 0, AppHosts: t.lic === 'e5copilot' ? [{ Name: 'Copilot Chat', Count: 20 }, { Name: 'Teams', Count: 12 }, { Name: 'Word', Count: 8 }] : [], WithSensitivityLabel: on(0.4) ? R.int(5, 60) : 0, WithPolicyDetails: on(0.7) ? 4 : 0, JailbreakDetected: 0, XpiaDetected: 0, WebSearch: R.int(0, 12), FieldsPresent: ['AppHost', 'Contexts', 'Messages', 'ThreadId'] }]);
  if (pols.length) {
    const ev = (k, n, p, w, e) => ({ Kind: k, Name: n, Policy: p || '', Workload: w, Activity: 'DLPRuleMatch', Events: e });
    set('Audit', 'DlpDetectionSummary', pols.flatMap((p) => [ev('Policy', p.Name, '', 'Exchange', R.int(8, 160)), ev('Rule', `${p.Name} rule`, p.Name, 'Exchange', R.int(8, 160))]).concat([ev('SensitiveInfoType', 'Credit Card Number', '', 'Exchange', R.int(20, 90)), ev('Label', 'Highly Confidential - Restricted', '', 'SharePoint', R.int(10, 80))]));
    set('Audit', 'ActivityExplorerSummary', [{ Activity: 'LabelApplied', Workload: 'SharePoint', Events: R.int(200, 4000) }, { Activity: 'FileCopiedToRemovableMedia', Workload: 'Endpoint', Events: R.int(5, 90) }, { Activity: 'DLPRuleMatch', Workload: 'Exchange', Events: R.int(20, 300) }]);
  }

  set('Risk', 'InsiderRiskPolicies', t.lic !== 'e3' && on(0.6) ? [{ Name: 'Data leaks', InsiderRiskScenario: 'LeakOfInformation', Mode: 'Enable' }, { Name: 'Departing employees', InsiderRiskScenario: 'DataTheft', Mode: 'Enable' }] : []);
  set('Risk', 'CommComplianceRules', t.lic !== 'e3' && on(0.75) ? [{ Name: 'Regulatory review', SamplingRate: 25 }] : []);
  set('Risk', 'DSPMforAICollectionPolicies', t.lic === 'e5copilot' && on(0.68) ? [{ Name: 'Capture Copilot interactions' }] : []);
  set('eDiscovery', 'CaseAdmins', on(0.4) ? [{ Name: 'eDiscovery Manager', Members: ['legal-lead'] }] : []);
  set('eDiscovery', 'CaseHoldPolicies', on(0.55) ? [{ Name: 'Active matter hold', Enabled: true }] : []);
  set('eDiscovery', 'StandardCases', on(0.4) ? [{ Name: 'Matter 2026-01', Status: 'Active' }] : []);
  set('eDiscovery', 'PremiumCases', on(0.7) ? [{ Name: 'Matter 2026-02', Status: 'Active' }] : []);
  set('SharePoint', 'TenantSettings', [{ EnableAIPIntegration: on(0.5), SharingCapability: m > 0.6 ? 'ExistingExternalUserSharingOnly' : 'ExternalUserAndGuestSharing' }]);
  const sp = sharePointInheritance(t, m, r0);
  set('SharePoint', 'SitePermissionsDAG', sp.sites);
  if (sp.items) set('SharePoint', 'ItemUniquePermissions', sp.items);
  return D;
}

const SITE_POOL = [['Finance', 'Team site'], ['Human Resources', 'Team site'], ['Legal', 'Team site'], ['Executive Team', 'Team site'], ['Projects', 'Team site'], ['Sales', 'Team site'], ['Marketing', 'Communication site'],
  ['Intranet', 'Communication site'], ['IT Operations', 'Team site'], ['Procurement', 'Team site'], ['Customer Success', 'Team site'], ['Engineering', 'Team site'], ['Research', 'Team site'], ['Compliance', 'Team site'],
  ['Board', 'Team site'], ['Facilities', 'Team site'], ['Vendor Collaboration', 'Team site'], ['Training', 'Communication site'], ['Operations', 'Team site'], ['Quality', 'Team site']];
const FOLDERS = ['Contracts', 'Budgets', 'Payroll', 'Reviews', 'Archive', 'Board papers', 'Proposals', 'Customer files', 'Drafts', 'Shared with partners'];
const PEOPLE = ['aisha.khan', 'mark.chen', 'elena.garcia', 'james.wilson', 'priya.nair', 'tom.becker', 'sara.lindqvist', 'omar.farouk'];

// Data access governance Site permissions rows (always) and folder/file level rows (once the full SharePoint scan
// would have been run, modelled as the more mature tenants). Oversharing falls as maturity rises.
function sharePointInheritance(t, m, r0) {
  const R = prng(r0 * 31 + Math.round(m * 1000) + 7);
  const dom = t.slug;
  const nSites = Math.max(8, Math.min(20, Math.round(t.users / 40)));
  const risk = Math.max(0.05, 1 - m);
  const pick = SITE_POOL.slice(0, nSites);
  const sites = pick.map(([name, tpl], i) => {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const uniq = R.next() < 0.25 + risk * 0.6 ? Math.round((i < 3 ? 60 : 4) * (0.4 + R.next() * 2.2) * (0.4 + risk * 1.4)) : 0;
    const anyone = R.next() < risk * 0.35 ? R.int(1, 6) : 0;
    const everyone = R.next() < risk * 0.25 ? 1 : 0;
    const eeeu = R.next() < risk * 0.5 ? R.int(1, 3) : 0;
    const guests = R.next() < risk * 0.55 ? R.int(2, 30) : 0;
    return {
      'Tenant ID': t.tenantId, 'Site ID': guid(R), 'Site name': name, 'Site URL': `https://${dom}.sharepoint.com/sites/${slug}`, 'Site template': tpl,
      'Primary admin': `${name} Owners`, 'Primary admin email': `${slug}@${dom}.onmicrosoft.com`, 'External sharing': String(guests > 0 || anyone > 0),
      'Site privacy': i % 4 === 3 ? 'Public' : 'Private', 'Site sensitivity': m > 0.55 && R.next() < m ? 'Confidential' : '',
      'Number of users having access': String(R.int(8, Math.max(12, Math.round(t.users * 0.6)))), 'Guest user permissions': String(guests), 'External participant permissionst': '0',
      'Entra group count': String(R.int(1, 5)), 'File count': String(R.int(800, 90000)), 'Items with unique permissions count': String(uniq),
      'PeopleInYourOrg link count': String(R.int(0, uniq ? uniq * 2 : 12)), 'Anyone link count': String(anyone), 'EEEU permission count': String(eeeu),
      'Everyone permission count': String(everyone), 'Report date': new Date(Date.UTC(2026, 10, 1, 3, 30, 0)).toISOString(),
    };
  });
  if (m < 0.3) return { sites, items: null };
  const items = [];
  const row = (s, kind, name, folder, pname, login, ptype, level) => ({
    SiteTitle: s['Site name'], SiteUrl: s['Site URL'], Library: 'Documents', ObjectType: kind, ObjectName: name,
    ObjectPath: `${new URL(s['Site URL']).pathname}/Shared Documents/${folder}${kind === 'File' ? '/' + name : ''}`, ParentPath: `${new URL(s['Site URL']).pathname}/Shared Documents${kind === 'File' ? '/' + folder : ''}`,
    PrincipalName: pname, PrincipalLoginName: login, PrincipalType: ptype, PermissionLevels: level, Status: 'Success', Error: '',
  });
  for (const s of sites) {
    const u = Number(s['Items with unique permissions count']);
    if (!u) continue;
    const n = Math.min(10, 1 + Math.round(u / 8));
    for (let k = 0; k < n; k++) {
      const folder = FOLDERS[R.int(0, FOLDERS.length - 1)];
      const kind = R.next() < 0.7 ? 'Folder' : 'File';
      const name = kind === 'Folder' ? folder : `${folder.split(' ')[0]}-${R.int(100, 999)}.docx`;
      const who = PEOPLE[R.int(0, PEOPLE.length - 1)];
      items.push(row(s, kind, name, folder, `${s['Site name']} Owners`, `${s['Site name']} Owners`, 'SharePointGroup', 'Full Control'));
      items.push(row(s, kind, name, folder, who.replace('.', ' ').replace(/\b\w/g, (c) => c.toUpperCase()), `i:0#.f|membership|${who}@${dom}.com`, 'User', R.next() < 0.5 ? 'Edit' : 'Read'));
      if (Number(s['Anyone link count']) && R.next() < 0.5) items.push(row(s, kind, name, folder, 'SharingLinks.Anyone', `SharingLinks.${guid(R)}.AnonymousView.${guid(R)}`, 'SharePointGroup', 'View'));
      if (Number(s['Everyone permission count']) && R.next() < 0.4) items.push(row(s, kind, name, folder, 'Everyone', 'c:0(.s|true', 'SecurityGroup', 'Read'));
      if (Number(s['EEEU permission count']) && R.next() < 0.4) items.push(row(s, kind, name, folder, 'Everyone except external users', `c:0-.f|rolemanager|spo-grid-all-users/${t.tenantId}`, 'SecurityGroup', 'Read'));
      if (Number(s['Guest user permissions']) && R.next() < 0.5) items.push(row(s, kind, name, folder, 'Vendor Contact', `i:0#.f|membership|vendor_partner.com#ext#@${dom}.onmicrosoft.com`, 'User', 'Read'));
      if (R.next() < 0.4) items.push(row(s, kind, name, folder, 'SharingLinks.Organization', `SharingLinks.${guid(R)}.OrganizationEdit.${guid(R)}`, 'SharePointGroup', 'Edit'));
    }
  }
  return { sites, items };
}

const pkgOf = (t, area, datasets, at, version) => ({
  schema: 'purview-collection-package/1', area, tenantId: t.tenantId, collectedAt: new Date(at).toISOString(),
  collector: { account: 'demo.collector@eci.example', host: 'demo' }, toolkitVersion: version,
  datasets: datasets.map((d) => ({ name: d.name, status: 'Success', itemCount: Array.isArray(d.data) ? d.data.length : 1, data: d.data })),
});

const ACCEPT = [
  ['Accepted until the next licence renewal; the business owner signed off.', 'Head of IT'],
  ['Low business impact; compensating controls are in place.', 'Chief Information Security Officer'],
  ['Planned for a later phase; the risk is accepted in the meantime.', 'IT Director'],
  ['Affects a small pilot group only; reviewed with the risk committee.', 'Compliance Manager'],
];

// Accepts a few open findings so the demo shows the Accepted risks section.
async function acceptSome(store, customer, items, ti) {
  if (ti % 3 === 2 || customer.acceptedRisks) return;
  const open = Object.keys(items || {}).filter((k) => items[k] === 'fail' || items[k] === 'warn').sort();
  const n = Math.min(open.length, 2 + (ti % 3));
  for (let i = 0; i < n; i++) {
    const [reason, by] = ACCEPT[(ti + i) % ACCEPT.length];
    await store.setAcceptance(customer.id, open[(i * 3 + ti) % open.length], { reason, by });
  }
}

async function seed(store, { now = Date.now(), reset = false, log = () => {} } = {}) {
  if (reset) for (const c of await store.listCustomers()) await store.deleteCustomer(c.id);
  else if ((await store.listCustomers()).length) {
    // Add accepted risks to an already seeded demo without a reseed.
    const cs = await store.listCustomers();
    for (let i = 0; i < cs.length; i++) {
      const recs = await store.listAssessments(cs[i].id);
      if (recs.length) await acceptSome(store, await store.getCustomer(cs[i].id), recs[recs.length - 1].items, i);
    }
    log('Data already present; nothing seeded.'); return { seeded: false };
  }
  const out = [];
  for (let ti = 0; ti < TENANTS.length; ti++) {
    const base = TENANTS[ti];
    const r = prng(1000 + ti * 77);
    const t = { ...base, tenantId: guid(r), users: [420, 1800, 260, 640, 900, 120, 85, 150, 60, 35][ti] };
    const id = `${t.slug}-${r.hex(6)}`;
    const off = (r.next() - 0.5) * 0.1;
    const firstAt = now - r.int(150, 195) * DAY;
    const lastAt = now - r.int(2, 9) * DAY;
    const n = t.runs;
    const times = Array.from({ length: n }, (_, k) => (k === 0 ? firstAt : k === n - 1 ? lastAt : firstAt + ((lastAt - firstAt) * k) / (n - 1) + (r.next() - 0.5) * 12 * DAY));
    const mats = times.map((_, k) => Math.max(0.01, t.start + (t.target - t.start) * Math.pow(k / (n - 1), 0.85)));
    if (t.regress && n > 3) mats[n - 2] = Math.max(0.02, mats[n - 2] - 0.12);
    const fin = mats[n - 1];
    const inputs = {};
    if (fin > 0.4) inputs.alertMailbox = `secops@${t.slug}.onmicrosoft.com`;
    if (fin > 0.35) inputs.retentionYears = 7;
    const customer = {
      id, name: t.name, tenantId: t.tenantId, spoAdminUrl: `https://${t.slug}-admin.sharepoint.com`, primaryDomain: `${t.slug}.onmicrosoft.com`,
      contacts: 'Customer security lead', notes: 'Fictitious demo tenant.', tier: t.tier, inputs,
      createdAt: new Date(firstAt - DAY).toISOString(), baseline: null, demo: true,
    };
    await store._put(store.key(id, 'customer.json'), customer);
    let stamp = 0;
    for (let k = 0; k < n; k++) {
      const D = generate(t, mats[k], off, 5000 + ti);
      for (const [area, datasets] of Object.entries(D)) {
        if (t.partialRun && k === 2 && !['Tenant', 'Licensing', 'DLP'].includes(area)) continue;
        if (t.staleArea === area && k > 0) continue;
        const at = times[k] + stamp++ * 1000;
        const pkg = pkgOf(t, area, datasets, at, '2.18');
        const errs = pkgLib.validate(pkg); if (errs.length) throw new Error(`${t.name} ${area}: ${errs.join('; ')}`);
        const file = `${new Date(at).toISOString().replace(/:/g, '-')}-${r.hex(8)}.json`;
        await store._put(store.key(id, 'packages', area, file), { ...pkgLib.normalise(pkg), import: { via: 'demo-seed', importedAt: new Date(at).toISOString() } });
      }
    }
    // Each point is computed from only what had been collected at that run.
    const all = await store.allPackages(id);
    let baseRefs = null; let last = null;
    for (let k = 0; k < n; k++) {
      const at = times[k] + 3600000;
      const pk = all.filter((p) => new Date(p.collectedAt).getTime() <= at);
      const snap = snapshot.build(pk, new Date(at));
      const get = (a, nme) => snapshot.dataFor(pk, snap, a, nme);
      const model = catalogLib.build(customer, get, licensing.review(get), at);
      last = history.makeRecord({ at: new Date(at).toISOString(), tier: model.tierId, stage: model.stage, items: findingsLib.itemsOf(findingsLib.fromModel(model)) });
      await store.addAssessment(id, last);
      if (k === 0) { baseRefs = {}; for (const a of Object.values(snap.areas)) for (const d of Object.values(a.datasets)) if (d.status === 'Success') baseRefs[`${a.id}/${d.name}`] = d.pkg; }
    }
    customer.baseline = { setAt: new Date(times[0] + 4500000).toISOString(), refs: baseRefs };
    await store._put(store.key(id, 'customer.json'), customer);
    await acceptSome(store, customer, last.items, ti);
    out.push({ name: t.name, id, runs: n, score: last.summary.score, stage: last.stage });
    log(`${t.name}: ${n} runs, latest score ${last.summary.score}, stage ${last.stage}`);
  }
  return { seeded: true, customers: out };
}

module.exports = { seed, TENANTS };

if (require.main === module) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const { createStore } = lib('store');
  const dir = arg('--data');
  if (!dir) { console.error('Usage: node tools/demo/seed.js --data <folder> [--reset]'); process.exit(2); }
  if (String(process.env.PLATFORM_BACKEND || 'local') !== 'local' && process.env.PLATFORM_DEMO !== '1') { console.error('Refusing to seed a non-local store without PLATFORM_DEMO=1.'); process.exit(2); }
  seed(createStore(dir), { reset: process.argv.includes('--reset'), log: console.log }).then((x) => console.log(x.seeded ? 'Seeded.' : 'Skipped.'), (e) => { console.error(e); process.exit(1); });
}
