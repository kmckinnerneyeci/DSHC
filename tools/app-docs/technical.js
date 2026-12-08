'use strict';
const { page } = require('./shared');
const { diagram, sequence } = require('./diagram');

const SECTIONS = [
  ['purpose', 'Purpose and scope'], ['context', 'System context'], ['pipeline', 'Data pipeline'], ['layers', 'Software layers'],
  ['collection', 'Collection and request packs'], ['snapshot', 'Snapshot and storage'], ['findings', 'Assessment and findings'],
  ['reports', 'Reports'], ['azure', 'Azure hosting'], ['security', 'Security model'], ['stack', 'Technology stack'],
  ['api', 'REST API'], ['config', 'Configuration files'], ['quality', 'Testing and delivery'], ['limits', 'Known limits and roadmap'],
];

const table = (head, rows) => `<div style="overflow:auto"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

function build() {
  const bar = `<nav class="bar" role="tablist">${SECTIONS.map(([id, t], i) => `<button role="tab" data-tab="${id}" aria-selected="${i === 0}">${i + 1}. ${t}</button>`).join('')}</nav>`;

  const context = diagram({
    w: 1000, h: 520, label: 'System context',
    groups: [
      { x: 10, y: 10, w: 205, h: 500, t: 'People' },
      { x: 235, y: 10, w: 490, h: 500, t: 'ECI Azure subscription (resource group per environment)' },
      { x: 745, y: 10, w: 245, h: 500, t: 'Customer Microsoft 365 tenant' },
    ],
    nodes: [
      { id: 'cons', x: 30, y: 215, w: 165, h: 70, t: ['ECI consultant', 'Browser'] },
      { id: 'entra', x: 30, y: 60, w: 165, h: 70, t: ['Microsoft Entra ID', 'Sign-in, group check'], k: 'mauve' },
      { id: 'eng', x: 30, y: 390, w: 165, h: 80, t: ['Customer engineer', 'Holds the admin role', 'Runs a request pack'] },
      { id: 'app', x: 300, y: 215, w: 230, h: 100, t: ['Container App', 'Node.js server + web app', 'Python report tools'], k: 'blue' },
      { id: 'acr', x: 270, y: 50, w: 200, h: 60, t: ['Container Registry', 'App image'] },
      { id: 'stor', x: 510, y: 50, w: 195, h: 60, t: ['Blob Storage', 'Customer data, job records'], k: 'lime' },
      { id: 'kv', x: 560, y: 150, w: 145, h: 55, t: ['Key Vault', 'Secrets, collector cert'], k: 'lime' },
      { id: 'logs', x: 560, y: 335, w: 145, h: 60, t: ['Log Analytics', 'App Insights'], k: 'lime' },
      { id: 'ps', x: 290, y: 400, w: 250, h: 70, t: ['Container Apps Job', 'PowerShell 7, app-only, read-only'], k: 'teal' },
      { id: 'graph', x: 770, y: 80, w: 195, h: 70, t: ['Microsoft Graph', 'GET only'], k: 'teal' },
      { id: 'exo', x: 770, y: 215, w: 195, h: 70, t: ['Exchange Online', 'Get-* only'], k: 'teal' },
      { id: 'scc', x: 770, y: 350, w: 195, h: 70, t: ['Security and Compliance', 'Get-*, audit search'], k: 'teal' },
    ],
    edges: [
      { a: 'cons', b: 'app', l: 'HTTPS', both: true }, { a: 'entra', b: 'app', l: 'sign-in' }, { a: 'acr', b: 'app', l: 'image pull' },
      { a: 'app', b: 'stor', l: 'blobs' }, { a: 'app', b: 'kv' }, { a: 'app', b: 'logs', d: true },
      { a: 'app', b: 'ps', l: 'starts job' }, { a: 'ps', b: 'graph' }, { a: 'ps', b: 'exo' }, { a: 'ps', b: 'scc' },
      { a: 'eng', b: 'cons', l: 'zip', d: true, both: true },
    ],
  });

  const pipeline = diagram({
    w: 1010, h: 320, label: 'Data pipeline',
    nodes: [
      { id: 'c', x: 10, y: 60, w: 150, h: 140, t: ['1 Collect', 'Live run', 'Access-scoped run', 'Request pack', 'Zip import'], k: 'white' },
      { id: 'p', x: 185, y: 60, w: 150, h: 140, t: ['2 Package', 'purview-collection-', 'package/1', 'validate tenant', 'reject secrets'], k: 'mauve' },
      { id: 's', x: 360, y: 60, w: 150, h: 140, t: ['3 Snapshot', 'newest good data', 'per data set', 'status per area'], k: 'lime' },
      { id: 'a', x: 535, y: 60, w: 150, h: 140, t: ['4 Assessment', '~50 checks by tier', 'Aligned / Partly /', 'Gap, maturity'], k: 'teal' },
      { id: 'f', x: 710, y: 60, w: 150, h: 140, t: ['5 Findings', 'stable ids', 'High / Medium / Low', 'plain-language title'], k: 'blue' },
      { id: 'r', x: 885, y: 60, w: 120, h: 140, t: ['6 Reports', 'Executive', 'Environment', 'Catalogue', 'HTML + Word'], k: 'white' },
      { id: 'h', x: 535, y: 235, w: 325, h: 60, t: ['Assessment history and trend', 'new / fixed / unchanged vs last point and baseline'], k: 'lime' },
    ],
    edges: [{ a: 'c', b: 'p' }, { a: 'p', b: 's' }, { a: 's', b: 'a' }, { a: 'a', b: 'f' }, { a: 'f', b: 'r' }, { a: 'f', b: 'h', l: 'saved', d: true }],
  });

  const layers = diagram({
    w: 1010, h: 500, label: 'Software layers',
    groups: [{ x: 5, y: 195, w: 1000, h: 110, t: 'platform/lib modules' }],
    nodes: [
      { id: 'spa', x: 300, y: 10, w: 410, h: 60, t: ['Single-page app', 'public/app.js, style.css (no framework)'], k: 'white' },
      { id: 'api', x: 300, y: 100, w: 410, h: 70, t: ['server.js REST API', 'routing, auth gate, host allow-list, token'], k: 'blue' },
      { id: 'ing', x: 15, y: 225, w: 235, h: 70, t: ['Ingest', 'package, areas, snapshot, unzip'], k: 'mauve' },
      { id: 'ass', x: 265, y: 225, w: 235, h: 70, t: ['Assess', 'checks, findings, requirements, history'], k: 'teal' },
      { id: 'rep', x: 515, y: 225, w: 235, h: 70, t: ['Report', 'catalog, licensing, dlprules, brand'], k: 'lime' },
      { id: 'run', x: 765, y: 225, w: 235, h: 70, t: ['Run', 'runner, requestpack, pyrun, materialise'], k: 'white' },
      { id: 'sto', x: 15, y: 345, w: 235, h: 70, t: ['store.js', 'business rules over 4 primitives'], k: 'mauve' },
      { id: 'loc', x: 15, y: 440, w: 110, h: 50, t: ['Local files'], k: 'white' },
      { id: 'blob', x: 140, y: 440, w: 125, h: 50, t: ['Azure Blob'], k: 'lime' },
      { id: 'ps', x: 515, y: 345, w: 235, h: 70, t: ['PowerShell toolkit', 'scripts/, read-only'], k: 'teal' },
      { id: 'py', x: 765, y: 345, w: 235, h: 70, t: ['Python tools', 'tools/*.py, Word + exec report'], k: 'white' },
    ],
    edges: [
      { a: 'spa', b: 'api', l: 'JSON / HTTPS' }, { a: 'api', b: 'ing' }, { a: 'api', b: 'ass' }, { a: 'api', b: 'rep' }, { a: 'api', b: 'run' },
      { a: 'ing', b: 'sto' }, { a: 'sto', b: 'loc' }, { a: 'sto', b: 'blob' }, { a: 'run', b: 'ps' }, { a: 'run', b: 'py' }, { a: 'rep', b: 'py' },
    ],
  });

  const seq = sequence({
    label: 'Request pack sequence',
    actors: [{ t: 'ECI consultant' }, { t: 'Platform', k: 'teal' }, { t: 'Customer engineer', k: 'mauve' }, { t: 'Customer tenant', k: 'lime' }],
    msgs: [
      [0, 1, 'Choose role, checks or gaps; optional UPN and SharePoint admin URL'],
      [1, 0, 'Request zip with copy-paste README', true],
      [0, 2, 'Send zip', true],
      [2, 3, 'Run read-only script (Get-* only)'],
      [3, 2, 'Configuration data', true],
      [2, 0, 'Return results zip (pseudonymised; lookup stays local)', true],
      [0, 1, 'Import on the collection page'],
      [1, 1, 'Validate, merge, assess, save assessment point'],
    ],
  });

  const snapshot = diagram({
    w: 1000, h: 260, label: 'Snapshot status',
    nodes: [
      { id: 'i', x: 10, y: 95, w: 170, h: 70, t: ['Import', 'one package per area'], k: 'mauve' },
      { id: 'm', x: 225, y: 95, w: 210, h: 70, t: ['Merge per data set', 'newest Success wins'], k: 'blue' },
      { id: 'cu', x: 520, y: 5, w: 200, h: 44, t: ['Current'], k: 'lime' },
      { id: 'pa', x: 520, y: 58, w: 200, h: 44, t: ['Partial', 'some data sets missing'], k: 'teal' },
      { id: 'st', x: 520, y: 111, w: 200, h: 44, t: ['Stale', 'older than 30 days'], k: 'white' },
      { id: 'fa', x: 520, y: 164, w: 200, h: 44, t: ['Failed', 'older good data kept'], k: 'white' },
      { id: 'mi', x: 520, y: 217, w: 200, h: 40, t: ['Missing = not assessed'], k: 'white' },
      { id: 'al', x: 790, y: 95, w: 200, h: 70, t: ['Assessment', 'never treats missing as pass'], k: 'teal' },
    ],
    edges: [{ a: 'i', b: 'm' }, ...['cu', 'pa', 'st', 'fa', 'mi'].map((x) => ({ a: 'm', b: x })), ...['cu', 'pa', 'st', 'fa', 'mi'].map((x) => ({ a: x, b: 'al' }))],
  });

  const engine = diagram({
    w: 1000, h: 330, label: 'Findings engine',
    nodes: [
      { id: 'ck', x: 10, y: 20, w: 210, h: 70, t: ['Baseline checks', 'lib/checks.js'], k: 'white' },
      { id: 'cl', x: 10, y: 130, w: 210, h: 70, t: ['Label capabilities', 'CAP-LBL-*'], k: 'white' },
      { id: 'cp', x: 10, y: 240, w: 210, h: 70, t: ['Protections', 'CAP-PRT-*'], k: 'white' },
      { id: 'fe', x: 330, y: 115, w: 250, h: 100, t: ['lib/findings.js', 'stable id, severity,', 'problem-statement title'], k: 'blue' },
      { id: 'fj', x: 330, y: 10, w: 250, h: 55, t: ['findings.json', 'highImpact, why, where'], k: 'lime' },
      { id: 'gt', x: 330, y: 265, w: 250, h: 55, t: ['gap-titles.json', 'fail and warn wording'], k: 'lime' },
      { id: 'rj', x: 640, y: 10, w: 160, h: 55, t: ['references.json', 'Microsoft Learn'], k: 'lime' },
      { id: 'er', x: 700, y: 120, w: 290, h: 80, t: ['Environment Review', 'High / Medium / Low', 'every finding'], k: 'teal' },
      { id: 'ex', x: 700, y: 235, w: 290, h: 80, t: ['Executive report', '_reprioritise(): same counts', 'High each, Medium/Low grouped'], k: 'teal' },
    ],
    edges: [
      { a: 'ck', b: 'fe' }, { a: 'cl', b: 'fe' }, { a: 'cp', b: 'fe' }, { a: 'fj', b: 'fe' }, { a: 'gt', b: 'fe' }, { a: 'rj', b: 'fe' },
      { a: 'fe', b: 'er' }, { a: 'fe', b: 'ex' },
    ],
  });

  const guard = diagram({
    w: 1000, h: 200, label: 'Read-only guard',
    nodes: [
      { id: 'cl', x: 10, y: 60, w: 190, h: 80, t: ['Collector call', 'every tenant call'], k: 'white' },
      { id: 'g1', x: 270, y: 10, w: 330, h: 80, t: ['Invoke-ReadOnlyCommand', 'allow list: Get-*, Search-UnifiedAuditLog,', 'Export-ActivityExplorerData'], k: 'blue' },
      { id: 'g2', x: 270, y: 110, w: 330, h: 80, t: ['Get-ReviewGraphData', 'HTTP GET only'], k: 'blue' },
      { id: 'tn', x: 690, y: 60, w: 160, h: 80, t: ['Customer tenant', 'reads only'], k: 'teal' },
      { id: 'bl', x: 890, y: 60, w: 100, h: 80, t: ['Set-*, New-*,', 'Remove-*, POST', 'blocked'], k: 'mauve' },
    ],
    edges: [{ a: 'cl', b: 'g1' }, { a: 'cl', b: 'g2' }, { a: 'g1', b: 'tn', l: 'allowed' }, { a: 'g2', b: 'tn', l: 'allowed' }, { a: 'tn', b: 'bl', d: true, l: 'never' }],
  });

  const deploy = diagram({
    w: 1000, h: 150, label: 'Build and deploy',
    nodes: [
      { id: 'g', x: 10, y: 35, w: 160, h: 80, t: ['Git main', 'source of truth'], k: 'white' },
      { id: 'b', x: 215, y: 35, w: 170, h: 80, t: ['az acr build', 'Dockerfile, tag n.nn'], k: 'mauve' },
      { id: 'r', x: 430, y: 35, w: 170, h: 80, t: ['Container Registry', 'image'], k: 'lime' },
      { id: 'd', x: 645, y: 35, w: 170, h: 80, t: ['Bicep deployment', 'main.bicepparam appImage'], k: 'teal' },
      { id: 'a', x: 855, y: 35, w: 140, h: 80, t: ['Container App', 'new revision'], k: 'blue' },
    ],
    edges: [{ a: 'g', b: 'b' }, { a: 'b', b: 'r' }, { a: 'r', b: 'd' }, { a: 'd', b: 'a' }],
  });

  const S = {};
  S.purpose = `<p class="lead">The platform is a zero-runtime-dependency Node.js web application that holds customer projects, stores tenant configuration snapshots, assesses them against the ECI tiered baseline and produces customer reports. It supersedes the earlier single-tenant <code>ui/</code> app and is built on the read-only PowerShell review toolkit in <code>scripts/</code> and the offline Python report tools in <code>tools/</code>.</p>
<div class="grid"><div class="card rule"><h3>Design goals</h3><ul><li>Read-only against every customer tenant</li><li>One consistent set of findings across all outputs</li><li>Missing data is \u201cnot assessed\u201d, never a pass</li><li>Same business rules on local files and Azure</li></ul></div>
<div class="card rule lime"><h3>Out of scope</h3><ul><li>Writing or deploying configuration to a tenant</li><li>Per-customer access control (all consultants see all customers)</li><li>Tenant-specific classifiers</li></ul></div></div>`;
  S.context = `<p>The consultant and the account team use a browser. The Container App runs the web app and the Python report tools; collections run as separate Container Apps Job executions of the same image. Customer data and job records sit in Blob Storage; secrets and the collector certificate in Key Vault. The only things that reach a customer tenant are the read-only calls shown on the right, made by the <b>ECI Purview Collector</b> multi-tenant Entra app using certificate sign-in (no user, so Conditional Access policies that target users do not apply).</p>${context}
<div class="note">The collector app must be approved once per customer (admin consent link) and given Global Reader, Compliance Administrator and Security Reader by a script that pins the customer tenant ID. In the POC the app lives in the Brownbear tenant; it moves to ECI\u2019s tenant, with publisher verification, before wider use (see <code>docs/MIGRATION-ECI-TENANT.md</code>). A customer can instead create their own app registration; the app generates the email and script and records the customer\u2019s client ID, which the runner then uses in place of the shared app. Request packs remain the path for roles the collector cannot hold.</div>`;
  S.pipeline = `<p>Every output is derived from the stored snapshot, so a re-import re-runs the whole chain.</p>${pipeline}`;
  S.layers = `<p>The browser app talks to a single REST server. Business logic lives in <code>platform/lib</code>; storage is behind four primitives (<code>_get</code>, <code>_put</code>, <code>_names</code>, <code>_del</code>) so the same rules run on local files or Azure Blob, selected by <code>PLATFORM_BACKEND=local|azure</code>.</p>${layers}`;
  S.collection = `<p>Four ways to get data in, all producing the same package format (<code>purview-collection-package/1</code>: schema, area, tenant ID, collected time, collector, data sets with Success, Failed or Skipped status).</p>
${table(['Method', 'When', 'Notes'], [
  ['Hosted app-only collection (default)', 'Customer has approved the collector and the role script has run', '<code>POST …/run</code> with <code>appOnly</code> writes a job record to <code>jobs/&lt;id&gt;.json</code> and starts a Container Apps Job execution (<code>PRV_JOB</code> env override). <code>platform/jobrunner.js</code> runs <code>Start-PurviewReview.ps1</code> with certificate sign-in for Graph, Exchange, SharePoint (REST, JWT client assertion) and Purview, imports the result and rewrites the record every few seconds. The web app reads status and log from storage, cancels via the job <code>stop</code> API and marks a silent job failed after 5 minutes. Takes about 15 minutes. Extras (mailbox and site inventory, Activity Explorer, security filters) are on by default.'],
  ['Run status', 'Every run', 'Succeeded, failed, cancelled, or <b>partial</b> (exit 0 but the manifest shows Failed or Skipped items, or an area failed to import; shown amber as completed with gaps).'],
  ['Local collection', 'Developer or consultant machine', 'Same scripts run as a child process with the consultant\u2019s own sign-in (browser, device code) or a certificate in the local store. Access checks, scoped runs and request packs still run in-process.'],
  ['Request pack', 'Another administrator holds the role', 'Built by role, checks, gaps or everything; optional UPN and SharePoint admin URL are written into a copy-paste README; combined packs return one zip.'],
  ['Zip import', 'Results returned by an engineer', 'Validated for tenant match; pseudonym lookup stays local.'],
])}<h3>Onboarding a customer tenant</h3><p><code>lib/onboard.js</code> builds the consent link and the role script. The script starts with <code>Disconnect-MgGraph</code>, sets the customer\u2019s tenant ID, signs in with <code>-TenantId</code>, reads <code>/organization</code> and stops if the connected tenant differs, then assigns the three directory roles through <code>roleManagement/directory/roleAssignments</code>. The consent callback records the consent on the customer. Not covered by consent: membership of the Purview eDiscovery Administrator and Exchange Organization Management role groups, which compliance security filters need.</p><h3>Request pack sequence</h3>${seq}`;
  S.snapshot = `<p>Imports are kept as history. The snapshot merges per data set: the newest successful data set wins, and a newer failed one never erases older good data.</p>${snapshot}
<pre>customers/&lt;id&gt;/customer.json
customers/&lt;id&gt;/packages/&lt;area&gt;/&lt;stamp&gt;-&lt;rand&gt;.json   (every import kept)
customers/&lt;id&gt;/assessments/&lt;stamp&gt;-&lt;rand&gt;.json    (latest 200 kept)</pre>`;
  S.findings = `<p>Each check declares the data it needs and the minimum tier it applies to. Severity is High for failures on checks listed as <code>highImpact</code>, otherwise Medium; warnings are Medium for high-impact checks, otherwise Low. Unmet findings are titled as the problem (for example \u201cNo labels are published to users\u201d) while the original goal wording is kept as the requirement.</p>${engine}${guard}`;
  S.reports = `<p>Two reports share one stored snapshot and one findings engine. The Node server assembles a <b>report model</b> (<code>envModel</code>): the Baseline Catalog model for the customer, plus findings compared with the previous saved assessment and the agreed baseline. The Environment Review is rendered from that model (the Baseline catalog is one of its tabs); the Executive report is built by Python from a temporary export folder and is then aligned to the same findings.</p>
${diagram({
    w: 1010, h: 380, label: 'Report generation',
    nodes: [
      { id: 'sn', x: 10, y: 150, w: 150, h: 80, t: ['Stored snapshot', 'packages + assessments'], k: 'lime' },
      { id: 'em', x: 215, y: 150, w: 190, h: 80, t: ['envModel()', 'catalog model + findings', 'trend + baseline deltas'], k: 'blue' },
      { id: 'bc', x: 470, y: 15, w: 250, h: 70, t: ['Baseline catalog tabs', 'catalog.js + report.client.js'], k: 'teal' },
      { id: 'eh', x: 470, y: 110, w: 250, h: 80, t: ['Environment Review HTML', 'envreport.js: same page, plus', 'Summary, Findings, Changes, Plan'], k: 'teal' },
      { id: 'ed', x: 470, y: 215, w: 250, h: 70, t: ['Environment Review Word', 'build_catalog_docx.py (model.json)'], k: 'white' },
      { id: 'wx', x: 215, y: 300, w: 190, h: 70, t: ['withExport()', 'temporary export folder', 'deleted after use'], k: 'mauve' },
      { id: 'ex', x: 470, y: 300, w: 250, h: 70, t: ['build_exec_report.py', 'aligned to envModel findings', '(assessment.json): same counts'], k: 'white' },
      { id: 'xo', x: 790, y: 300, w: 210, h: 70, t: ['Executive report', 'HTML and Word'], k: 'teal' },
      { id: 'ou', x: 790, y: 110, w: 210, h: 80, t: ['Self-contained HTML', 'tabs, level selector,', 'print to PDF'], k: 'lime' },
    ],
    edges: [
      { a: 'sn', b: 'em' }, { a: 'em', b: 'bc' }, { a: 'em', b: 'eh' }, { a: 'em', b: 'ed' }, { a: 'sn', b: 'wx' }, { a: 'wx', b: 'ex' },
      { a: 'ex', b: 'xo' }, { a: 'eh', b: 'ou' },
    ],
  })}
${table(['Output', 'Built by', 'Contents and format'], [
    ['Environment Review', '<code>envModel</code>, <code>envreport.js</code>; Word by <code>build_catalog_docx.py</code>', 'Tabs: Summary, Findings (each with why, recommendation and Microsoft Learn reference), Changes and trend, Remediation plan, then the Baseline catalog, Requirement coverage, Label posture, DLP controls, Copilot and detection, Lifecycle and oversight, Rollout and decisions, Licensing and Microsoft charges, Evidence. Interactive HTML with a baseline-level selector, or Word.'],
    ['Executive report', '<code>build_exec_report.py</code>, <code>_exec_model.py</code>', 'Areas at risk, High-priority findings and recommendations. <code>align()</code> reprioritises so High, Medium and Low counts equal the Environment Review: each High is its own recommendation, Medium and Low are grouped by topic. HTML or Word.'],
    ['Analysis and baseline check', '<code>analyze_export.py</code>, <code>check_baseline.py</code>', 'Offline text output from the same temporary export.'],
  ])}
<ul><li>HTML downloads are served with a sandboxing Content Security Policy; the embedded data is escaped and rendered with <code>textContent</code> only.</li><li>Logo and fonts are embedded as data URIs so each file stands alone; Word uses Arial.</li><li>Word output needs Python 3 on the server; if it is missing the HTML is still available.</li><li>An assessment point is saved automatically after each import or run, so Changes and trend always has a comparison.</li></ul>`;
  S.azure = `<p>Bicep creates its own resource group and touches nothing else in the subscription.</p>${deploy}${table(['Resource', 'Purpose'], [
    ['Container Apps environment + app', 'Runs <code>server.js</code>, 1 vCPU, 2 GiB, a single replica. Entra authentication via Container Apps auth.'],
    ['Container Apps Job (<code>caj-purview-collect-dev</code>)', 'Same image, entrypoint <code>platform/jobrunner.js</code>; one execution per collection. The web identity holds Container Apps Jobs Operator on it.'],
    ['Storage account + container', 'Customer data and job records. Shared-key access off; versioning and soft delete on. Reads retry because the job rewrites its record while the app polls it.'],
    ['Key Vault (RBAC, purge protection)', 'Auth client secret and the collector certificate (<code>collector-pfx</code>, <code>collector-pfx-password</code>).'],
    ['Container Registry (Basic)', 'App image, pulled with managed identity.'],
    ['Log Analytics + Application Insights', 'Logs and telemetry.'],
    ['User-assigned managed identity', 'Blob Data Contributor, Key Vault Secrets User, AcrPull.'],
  ])}<p>The image bundles Node 22, Python 3, PowerShell 7 and the ExchangeOnlineManagement and Microsoft.Graph.Authentication modules.</p>`;
  S.security = `<div class="grid"><div class="card rule"><h3>Tenant access</h3><p>Read-only allow list and GET-only Graph, enforced in the toolkit. The collector holds read roles only (Global Reader, Compliance Administrator, Security Reader) plus read application permissions; SharePoint tenant settings need a write-capable SharePoint application role that the toolkit never uses. Dataset packages containing secret-like keys are rejected.</p></div>
<div class="card rule lime"><h3>User access</h3><p>Entra sign-in restricted to the consultants group. A second group, Account Team (Read-only), gets a <b>viewer</b> role: the server allows only an allow-list of GET routes plus <code>POST /api/customer-requests</code>; collection, imports, settings, requests, jobs, consent and removal return 403. The consultant role wins if a user is in both. Hosted mode enforces a host allow-list; local mode binds to 127.0.0.1 with a per-launch token and always acts as consultant.</p></div>
<div class="card rule mauve"><h3>Data handling</h3><p>Tenant exports never enter source control. Request packs pseudonymise users; the lookup folder is never offered for download.</p></div>
<div class="card rule blue"><h3>Identity of the app</h3><p>Managed identity with least-privilege roles; no admin user on the registry; secrets in Key Vault.</p></div></div>`;
  S.stack = table(['Layer', 'Technology'], [
    ['Web app', 'Vanilla JavaScript single-page app, hand-written CSS, inline SVG charts (gauge, donut, line, bars; no chart library), ECI brand fonts and logo'],
    ['Server', 'Node.js 18+ (22 in the image), built-in <code>http</code>, no framework; optional <code>@azure/identity</code> and <code>@azure/storage-blob</code>'],
    ['Collection', 'PowerShell 7.2+, ExchangeOnlineManagement 3.4+, Microsoft Graph (GET)'],
    ['Reports', 'Python 3 standard library only; Word documents written directly'],
    ['Hosting', 'Azure Container Apps, Blob Storage, Key Vault, Container Registry, Log Analytics, Entra ID'],
    ['Infrastructure', 'Bicep at subscription scope'],
    ['Tests', 'Node built-in test runner (<code>node --test</code>), Azurite for storage contract tests, PowerShell offline suite'],
  ]);
  S.api = table(['Route', 'Purpose'], [
    ['<code>GET/POST /api/customers</code>, <code>GET/PATCH /api/customers/:id</code>', 'Customer projects and settings'],
    ['<code>POST …/import</code>, <code>GET …/imports</code>', 'Import packages and zips; import history'],
    ['<code>GET …/licensing</code>, <code>…/assessment</code>, <code>…/labels</code>', 'Licensing review, baseline assessment, tenant labels'],
    ['<code>GET …/findings</code>', 'Findings and trend (assessment points are saved automatically after each import or run)'],
    ['<code>GET …/(catalog|env-review).(html|docx)</code>, <code>…/exec-report.(html|docx)</code>', 'Report downloads'],
    ['<code>GET …/tool/(analysis|baseline)</code>', 'Offline Python tools'],
    ['<code>GET …/access</code>, <code>…/requests</code>, <code>…/requests/RR-*.zip</code>', 'Access check results and request packs'],
    ['<code>POST …/run</code>, <code>GET /api/jobs/:id</code>, <code>POST /api/jobs/:id/cancel</code>', 'Collection runs (hosted app-only runs are Container Apps Job executions)'],
    ['<code>GET …/onboarding</code>, <code>GET /onboard/consented</code>', 'Consent link, tenant-pinned role script, consent callback'],
    ['<code>POST /api/customer-requests</code>, <code>GET/PUT /api/request-recipients</code>', 'Account team customer request (viewer-allowed); notification recipients (PUT admin only)'],
    ['<code>GET /api/portfolio</code>, <code>GET /api/customers?brief=1</code>', 'Portfolio overview and the sidebar customer list'],
    ['<code>POST …/findings/accept</code>, <code>…/findings/reopen</code>', 'Accept a risk (body: finding id, reason and accepted by, both required) or reopen it. Accepted findings are removed from the roadmap and score and listed in their own report section; history keeps the original status'],
    ['<code>POST …/collector-app</code>', 'Connect or disconnect a customer-owned app registration (client ID); the onboarding response carries the generated email and script'],
    ['<code>GET …/ai-review.json[?full=1]</code>', 'Consultant-only AI review export: guide, findings, collection gaps, licensing, trend and the newest good rows of each data set (200-row cap unless full=1). Contains tenant data'],
    ['<code>DELETE /api/customers/:id</code>', 'Remove a customer (body <code>{confirm:"REMOVE"}</code>)'],
    ['<code>GET …/label-help.html</code>', 'Employee-facing label finder built from the customer\u2019s label set'],
    ['<code>POST …/baseline</code>, <code>GET /api/tiers</code>, <code>/api/areas</code>', 'Baseline and reference data (tiers includes the level comparison table)'],
  ]);
  S.config = table(['File (platform/config)', 'Content'], [
    ['<code>tiers.json</code>', 'Tiers, maturity stages and customer input definitions'],
    ['<code>catalog.json</code>', 'Baseline Catalog label set and DLP controls'],
    ['<code>findings.json</code>', 'High-impact check ids, why and where text per topic'],
    ['<code>gap-titles.json</code>', 'Problem-statement titles per check'],
    ['<code>references.json</code>', 'Microsoft Learn links per check'],
    ['<code>license-map.json</code>', 'Licence plans mapped to capabilities'],
    ['<code>requirement-profiles.json</code>, <code>dlp-detection.json</code>', 'Requirement coverage and DLP detection rules'],
  ]);
  S.quality = `<ul><li>The platform tests cover the store contract (local and Azure), package import, checks, findings, report alignment, request packs, onboarding, branding, hosted mode and the viewer role. The customer Overview is a chart landing page built from the findings, portfolio and assessment-point APIs.</li><li>The PowerShell toolkit (version 2.18, adds SharePoint permission inheritance reporting and an optional full folder and file scan) has an offline suite and a version stamp checked by both runners.</li><li>Performance: per-customer snapshot and model caching, so switching customers and page loads are served from memory after the first build.</li><li>Delivery is manual today: stage a clean context, <code>az acr build</code>, update the image tag in Bicep, deploy, commit to main.</li></ul>`;
  S.limits = table(['Item', 'State'], [
    ['Access checks, scoped runs, request packs', 'Still run in-process on the single web replica; only app-only collections use Container Apps Jobs'],
    ['Collector app', 'POC app lives in the Brownbear tenant; move to ECI\u2019s tenant with publisher verification before real customers. Certificate expires Nov 2027. Migration plan, IT requirements and cost estimate: <code>docs/MIGRATION-ECI-TENANT.md</code>'],
    ['Role group members and security filters', 'Role group members are read from the group listing; security filters need role-group memberships that consent cannot grant'],
    ['Audit trail and CI', 'Not yet built'],
    ['Client secret', 'One-year lifetime; rotation needed'],
    ['Licence-dependent cmdlets', 'PAM approval policies and Information Barriers are skipped where not licensed or not readable; the run shows as completed with gaps'],
  ]);

  const body = SECTIONS.map(([id, t], i) => `<div class="panel" id="${id}"${i ? ' hidden' : ''}><section><h2>${i + 1}. ${t}</h2>${S[id]}</section></div>`).join('');
  const script = `
var IDS=${JSON.stringify(SECTIONS.map((s) => s[0]))};
function show(id){document.querySelectorAll('.panel').forEach(function(p){p.hidden=p.id!==id});document.querySelectorAll('[data-tab]').forEach(function(b){b.setAttribute('aria-selected',b.dataset.tab===id)});window.scrollTo(0,0);history.replaceState(null,'','#'+id)}
document.querySelectorAll('[data-tab]').forEach(function(b){b.onclick=function(){show(b.dataset.tab)}});
if(IDS.indexOf(location.hash.slice(1))>-1)show(location.hash.slice(1));`;
  return page({
    title: 'ECI Purview Review: technical design',
    subtitle: 'Architecture, data flow, hosting and technology stack.',
    meta: 'ECI Confidential. Kevin McKinnerney, Microsoft Purview Principal Consultant.',
    bar, body, script,
  });
}

module.exports = { build };
