// DLP deep scan views: overview, coverage, policies (with flowcharts), noise, chain of custody, recommendations.
const { esc, fmtDate, fmtDateTime } = require('./views');
const { normalize, flowchart, LOC_LABEL, alignment: alignModel, alignmentSvg } = require('../lib/dlpshared');

const CELL = { Enforced: ['cov-ok', 'Enforced'], AuditOnly: ['cov-mid', 'Audit only'], Missing: ['cov-bad', 'Missing'], NotLicensed: ['cov-na', 'Not licensed'] };
const STATUS_DOT = { Complete: 'ok', Gap: 'no', Unknown: 'mid', Partial: 'mid' };
const conf = (n) => ['', 'low', 'medium', 'high'][n] || 'medium';
const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const n = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US'));


// ---------- views ----------
function header(model, latest, client, tab, reportUrl) {
  const s = model.summary;
  const tabs = [['overview', 'Overview'], ['coverage', 'Coverage'], ['policies', 'Policies'], ['alignment', 'Expected vs actual'], ['noise', 'Noise'], ['custody', 'Chain of custody'], ['recommendations', `Recommendations (${s.recommendations})`]]
    .map(([k, l]) => `<a class="btn small ${tab === k ? 'primary' : ''}" href="?view=${k}">${l}</a>`).join(' ');
  const src = model.activity.source === 'ActivityExplorer' ? 'Activity Explorer' : model.activity.source === 'AuditLog' ? 'the unified audit log' : null;
  return `<p class="small"><a href="/clients/${esc(client.rowKey)}">← ${esc(client.name)}</a></p>
  <div class="row spread"><div><h1>DLP deep scan</h1><p class="sub">${esc(client.name)} · ${fmtDateTime(model.scannedAt)} · baseline: ${esc(model.baseline.name)} · activity ${src ? `from ${src}, ${fmtDate(model.activity.from)} to ${fmtDate(model.activity.to)}` : '<b>not available</b>'}</p></div>
    <div class="row">${reportUrl ? `<a class="btn primary" href="${esc(reportUrl)}">Download DLP report</a>` : '<span class="small muted">The Word report appears here once it is built.</span>'}</div></div>
  <div class="stats">
    <div class="stat"><b>${s.score}</b><span>DLP score</span></div>
    <div class="stat"><b>${s.coveragePct}%</b><span>baseline coverage enforced</span></div>
    <div class="stat"><b>${s.gaps}</b><span>coverage gaps</span></div>
    <div class="stat"><b>${s.noisyRules}</b><span>noisy rules of ${s.rules}</span></div>
    <div class="stat"><b>${s.custodyComplete}/6</b><span>chain of custody links complete</span></div>
    <div class="stat"><b>${n(s.matches)}</b><span>matches in ${model.activity.source ? 'the period' : '—'}</span></div>
  </div>
  ${(model.errors || []).length ? `<div class="flash err">Some data could not be collected: ${model.errors.map((e) => esc(`${e.section}: ${e.message}`)).join('; ')}</div>` : ''}
  <div class="row" style="margin-bottom:16px">${tabs}</div>`;
}

function overview(model) {
  const s = model.summary;
  const top = model.recommendations.filter((r) => r.severity === 'High').slice(0, 6);
  return `<div class="grid2"><div class="panel"><h3 style="margin-top:0">What this client has</h3>
    <p>${s.policies} DLP policies (${s.enforcedPolicies} enforced) with ${s.rules} rules. In the period they matched ${n(s.matches)} times; users overrode ${n(s.overrides)} and reported ${n(s.falsePositives)} as false positives. ${n(s.alerts)} DLP alerts were raised.</p>
    <p>${s.coveragePct}% of the ${esc(model.baseline.name)} baseline is enforced, with ${s.gaps} data type and location combinations not covered at all.</p></div>
    <div class="panel"><h3 style="margin-top:0">Fix first</h3>${top.length ? `<ol>${top.map((r) => `<li>${esc(r.title)}</li>`).join('')}</ol>` : '<p class="muted">No high-severity findings.</p>'}<p><a href="?view=recommendations">All recommendations →</a></p></div></div>
    <h2>Chain of custody</h2>${custodyCards(model)}`;
}

function coverage(model) {
  const locs = model.baseline.locations;
  const rows = model.baseline.dataTypes.map((dt) => `<tr><th style="background:none;color:var(--ink)">${esc(dt.label)}</th>${locs.map((l) => {
    const c = model.coverage[`${dt.key}|${l}`] || { state: 'Missing', policies: [] };
    const [cls, label] = CELL[c.state] || ['', c.state];
    return `<td class="${cls}" title="${esc(c.policies.join(', ') || 'No policy')}">${label}${c.partial ? ' *' : ''}</td>`;
  }).join('')}</tr>`).join('');
  return `<p class="sub">Each cell shows whether an active rule protects that data type in that location. Hover a cell for the policies. * means the policy excludes part of the location.</p>
    <div class="wrap"><table class="cov"><thead><tr><th>Data type</th>${locs.map((l) => `<th>${esc(LOC_LABEL[l] || l)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small muted">Enforced: blocks, encrypts, holds for approval or restricts on devices, in an enforced policy. Audit only: matches but only notifies, or the policy is in test mode. Not licensed: the tenant lacks the license for that location.</p>`;
}

function ruleCard(r, p) {
  const a = r.activity, al = r.alerts, ac = r.actions;
  const yes = (v) => (v ? 'Yes' : 'No');
  const actions = [
    ['Block', ac.block ? `Yes, for ${esc(ac.blockScope)}` : 'No'],
    ['Override', ac.override.allowed ? [ac.override.withJustification && 'with justification', ac.override.withoutJustification && '<b class="bad">without justification</b>', ac.override.falsePositive && 'false-positive report'].filter(Boolean).join(', ') : 'Not allowed'],
    ['Encryption', yes(ac.encrypt)], ['Approval', ac.approval ? 'Forwarded for approval' : 'No'],
    ['Device restrictions', ac.endpoint.length ? esc(ac.endpoint.join('; ')) : 'None'],
    ['User notification', `${yes(ac.notifyUser)}${ac.policyTip ? ' (custom policy tip)' : ''}`],
    ['Alert', ac.alert.on ? `${ac.alert.aggregated ? 'Aggregated' : '<b class="warn">One per match</b>'}${ac.alert.severity ? `, ${esc(ac.alert.severity)} severity` : ''}` : '<b class="bad">None</b>'],
    ['Incident report', ac.incidentReport.on ? `${esc(ac.incidentReport.recipients.join(', '))}${ac.incidentReport.includesContent ? '' : ' (<b class="warn">without matched content</b>)'}` : 'None'],
  ];
  return `<div class="panel rule-card" id="${esc(r.id)}" style="margin-bottom:12px">
    <div class="row spread"><h3 style="margin:0">${esc(r.name)}${r.disabled ? ' <span class="chip">disabled</span>' : ''}${r.noise.noisy ? ' <span class="chip warn">noisy</span>' : ''}${r.shadowedBy ? ' <span class="chip warn">redundant</span>' : ''}</h3><span class="small muted">priority ${r.priority} · ${esc(p.name)}${r.modifiedUtc ? ` · changed ${fmtDate(r.modifiedUtc)}${r.modifiedBy ? ` by ${esc(r.modifiedBy)}` : ''}` : ''}</span></div>
    <div class="grid2"><div>
      <h4>When</h4><ul class="tight">${r.conditions.sits.map((s) => `<li>${s.minCount} or more ${esc(s.name)} at ${conf(s.confidence)} confidence</li>`).join('')}${r.conditions.labels.map((l) => `<li>Sensitivity label ${esc(l)}</li>`).join('')}${r.conditions.other.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>
      ${r.exceptions.length ? `<h4>Except</h4><ul class="tight">${r.exceptions.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      <h4>Then</h4><table class="kv"><tbody>${actions.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</tbody></table>
    </div><div>
      <h4>What happened</h4><table class="kv"><tbody>
        <tr><td>Matches</td><td>${n(a.matches)}${Object.keys(a.byWorkload || {}).length ? ` <span class="muted small">(${Object.entries(a.byWorkload).map(([k, v]) => `${esc(k)} ${v}`).join(', ')})</span>` : ''}</td></tr>
        <tr><td>Overrides</td><td>${n(a.overrides)} (${pct(a.overrideRate)})</td></tr><tr><td>False-positive reports</td><td>${n(a.falsePositives)} (${pct(a.falsePositiveRate)})</td></tr>
        <tr><td>Alerts</td><td>${al.available ? `${al.total}: ${al.open} open, ${al.unassigned} unassigned, ${al.truePositive} true / ${al.falsePositive} false / ${al.benign} benign` : 'Not available'}</td></tr></tbody></table>
      ${a.topUsers.length ? `<h4>Top users</h4><ul class="tight">${a.topUsers.map((u) => `<li>${esc(u.user)}: ${u.count}</li>`).join('')}</ul>` : ''}
      ${a.justifications.length ? `<h4>Override justifications</h4><ul class="tight">${a.justifications.map((j) => `<li>${esc(j.text)} <span class="muted small">${esc(j.user)}</span></li>`).join('')}</ul>` : ''}
    </div></div>
    ${r.noise.flags.length ? `<h4>Noise</h4><ul class="tight">${r.noise.flags.map((f) => `<li><b>${esc(f.flag)}.</b> ${esc(f.fix)}</li>`).join('')}</ul>` : ''}</div>`;
}

function policies(model) {
  return model.policies.map((p) => {
    const mode = p.enforced ? '<span class="chip good">Enforced</span>' : p.mode && p.mode.startsWith('Test') ? `<span class="chip warn">Test mode${p.testDays != null ? `, ${p.testDays} days` : ''}</span>` : `<span class="chip">${esc(p.mode || 'Off')}</span>`;
    return `<h2 style="margin-top:32px">${esc(p.name)} ${mode}</h2>
      <p class="small muted">Created ${fmtDate(p.createdUtc)}${p.createdBy ? ` by ${esc(p.createdBy)}` : ''} · last changed ${fmtDate(p.modifiedUtc)}${p.modifiedBy ? ` by ${esc(p.modifiedBy)}` : ''}${p.distribution && p.distribution !== 'Success' ? ` · <b class="bad">distribution: ${esc(p.distribution)}</b>` : ''}</p>
      <div class="panel flow-wrap">${flowchart(p, model.baseline.locations)}
      <p class="small muted" style="margin:8px 0 0">Click a rule or outcome for its details. Green: enforced with a complete trail. Amber: noisy, audit only or test mode. Red: no one is told, or overrides need no reason.</p></div>
      ${p.rules.map((r) => ruleCard(r, p)).join('')}`;
  }).join('') || '<p class="muted">No DLP policies.</p>';
}

function noise(model) {
  const rules = model.policies.flatMap((p) => p.rules.map((r) => ({ p, r }))).filter((x) => x.r.noise.noisy);
  rules.sort((a, b) => b.r.noise.flags.length - a.r.noise.flags.length || b.r.activity.matches - a.r.activity.matches);
  return `<p class="sub">Rules that create work without matching value, most flags first. Each flag comes with the change that usually fixes it.</p>
    ${rules.length ? `<div class="wrap"><table><thead><tr><th>Rule</th><th>Matches</th><th>Overrides</th><th>False positives</th><th>Alerts</th><th>Flags and fixes</th></tr></thead><tbody>${rules.map(({ p, r }) => `<tr>
      <td><a href="?view=policies#${esc(r.id)}">${esc(r.name)}</a><div class="small muted">${esc(p.name)}</div></td><td class="num">${n(r.activity.matches)}</td>
      <td class="num">${pct(r.activity.overrideRate)}</td><td class="num">${pct(r.activity.falsePositiveRate)}</td><td class="num">${r.alerts.available ? r.alerts.total : '—'}</td>
      <td><ul class="tight">${r.noise.flags.map((f) => `<li><b>${esc(f.flag)}.</b> ${esc(f.fix)}</li>`).join('')}</ul></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No noisy rules found.</p>'}`;
}

function custodyCards(model) {
  return `<div class="panel">${model.custody.map((c, i) => `<div class="check"><span class="dot ${STATUS_DOT[c.status] || 'mid'}"></span><div style="flex:1">
    <b>${i + 1}. ${esc(c.link)}</b> <span class="chip ${c.status === 'Complete' ? 'good' : c.status === 'Gap' ? 'bad' : 'warn'}">${esc(c.status)}</span>
    <div class="small">${esc(c.detail)}</div>${(c.items || []).length && c.link !== 'Escalation' ? `<ul class="tight small">${c.items.slice(0, 10).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div></div>`).join('')}</div>`;
}

function custody(model) {
  return `<p class="sub">Each link must hold for an incident to be provable, from the moment a rule matches to a legal hold.</p>${custodyCards(model)}`;
}

function recommendations(model) {
  const sevCls = { High: 'High', Medium: 'Medium', Low: 'Low' };
  return `<p class="sub">Everything the scan found, highest impact first. Use it as the scope for a remediation statement of work.</p>
    <div class="wrap"><table><thead><tr><th>Severity</th><th>Area</th><th>Finding</th><th>Fix or detail</th></tr></thead><tbody>${model.recommendations.map((r) => `<tr>
      <td><span class="sev ${sevCls[r.severity] || 'Low'}">${esc(r.severity.toUpperCase())}</span></td><td>${esc(r.area)}</td><td>${esc(r.title)}</td><td class="small">${esc(r.detail || '')}</td></tr>`).join('')}</tbody></table></div>`;
}


const alTone = (sc) => (sc >= 80 ? 'good' : sc >= 50 ? 'warn' : 'bad');

// Interactive what-if builder: start from a deployed policy and change each step; the path and score move.
function builder(al) {
  const r = al.raw;
  const seed = {
    scope: r.covered,
    conf: r.maxConf || 1,
    count: r.minCount == null ? 10 : (r.minCount <= 1 ? 1 : r.minCount <= 5 ? 5 : 10),
    share: r.hasExternal && r.hasAnyone ? 'both' : r.hasExternal ? 'ext' : 'off',
    action: r.anyBlock ? 'block' : 'audit',
    enc: r.anyEncrypt ? 'on' : 'off',
    alert: r.anyAlert ? 'on' : 'off',
    state: r.enforced ? 'on' : 'test',
  };
  const cfg = { weights: al.practice.weights, practice: { confidence: al.practice.confidence, maxCount: al.practice.maxCount, encrypt: al.practice.encrypt }, locs: al.locs, seed };
  const chip = (l) => `<span class="al-chip" role="button" tabindex="0" data-loc="${esc(l)}" aria-pressed="${seed.scope.includes(l) ? 'true' : 'false'}">${esc(LOC_LABEL[l] || l)}</span>`;
  const opt = (v, cur, label) => `<option value="${v}"${v == cur ? ' selected' : ''}>${esc(label)}</option>`;
  const seg = (id, cur, a, b) => `<div class="al-seg" id="al-${id}">${[a, b].map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === cur ? 'true' : 'false'}">${esc(l)}</button>`).join('')}</div>`;
  return `<div class="panel" style="margin-top:28px"><h2 style="margin-top:0">Build it step by step</h2>
  <p class="small muted">Starts from <b>${esc(al.policy)}</b> as deployed. Change any step; the decision path and the alignment score update live. Risky-share is inferred from rule conditions.</p>
  <style>
    .al-wrap{display:grid;grid-template-columns:1fr 320px;gap:18px;align-items:start}
    @media (max-width:820px){.al-wrap{grid-template-columns:1fr}}
    .al-ctl{display:flex;flex-direction:column;gap:6px;margin-bottom:12px}
    .al-ctl .al-lab{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:600;font-size:13px}
    .al-bp{font-size:10px;font-family:monospace;padding:2px 7px;border-radius:5px}
    .al-bp.good{background:#eaf3ea;color:#2f7d32}.al-bp.warn{background:#f8f1df;color:#b7860b}.al-bp.crit{background:#f8e6e4;color:#c0392b}
    .al-chips{display:flex;flex-wrap:wrap;gap:6px}
    .al-chip{font-size:12px;padding:5px 10px;border-radius:7px;border:1px solid #cdd3da;background:#f4f6f8;color:#5b6470;cursor:pointer;user-select:none}
    .al-chip[aria-pressed=true]{border-color:#2f7d32;background:#eaf3ea;color:#1b1f24;font-weight:600}
    .al-seg{display:inline-flex;border:1px solid #cdd3da;border-radius:7px;overflow:hidden}
    .al-seg button{font-size:12px;padding:6px 11px;border:0;background:#f4f6f8;color:#5b6470;cursor:pointer}
    .al-seg button[aria-pressed=true]{background:#2f6f8a;color:#fff;font-weight:600}
    .al-in{font-size:13px;padding:7px 9px;border-radius:7px;border:1px solid #cdd3da;background:#fff;width:100%}
    .al-live{border:1px solid #d7dee6;border-radius:12px;padding:14px;position:sticky;top:12px;background:#fff}
    .al-head{display:flex;align-items:center;gap:12px;margin-bottom:12px}
    .al-head b{font-size:26px}.al-head .al-sub{font-size:12px;color:#5b6470}
    .al-node{border:1.5px solid #8d96a1;border-radius:9px;padding:7px 11px;position:relative;margin-top:18px}
    .al-node:first-child{margin-top:0}
    .al-node+.al-node::before{content:"";position:absolute;left:50%;top:-18px;height:18px;width:1.5px;background:#8d96a1}
    .al-node.good{border-color:#2f7d32;background:#eaf3ea}.al-node.warn{border-color:#b7860b;background:#f8f1df}.al-node.crit{border-color:#c0392b;background:#f8e6e4}
    .al-node .al-s{font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:#5b6470;font-family:monospace}
    .al-node .al-v{font-size:13px;font-weight:600}
  </style>
  <div class="al-wrap">
    <div>
      <div class="al-ctl"><div class="al-lab"><span>Where it watches</span><span class="al-bp" id="bp-scope">—</span></div><div class="al-chips" id="al-scope">${al.locs.map(chip).join('')}</div></div>
      <div class="al-ctl"><div class="al-lab"><span>Match confidence</span><span class="al-bp" id="bp-conf">—</span></div><select class="al-in" id="al-conf">${opt(3, seed.conf, 'High confidence')}${opt(2, seed.conf, 'Medium')}${opt(1, seed.conf, 'Low')}</select></div>
      <div class="al-ctl"><div class="al-lab"><span>Instance count to trigger</span><span class="al-bp" id="bp-count">—</span></div><select class="al-in" id="al-count">${opt(1, seed.count, 'Count ≥ 1')}${opt(5, seed.count, 'Count ≥ 5')}${opt(10, seed.count, 'Count ≥ 10')}</select></div>
      <div class="al-ctl"><div class="al-lab"><span>Risky-share check</span><span class="al-bp" id="bp-share">—</span></div><select class="al-in" id="al-share">${opt('both', seed.share, 'External + anyone-link')}${opt('ext', seed.share, 'External only')}${opt('off', seed.share, 'Not checked')}</select></div>
      <div class="al-ctl"><div class="al-lab"><span>Enforcement action</span><span class="al-bp" id="bp-action">—</span></div><select class="al-in" id="al-action">${opt('block', seed.action, 'Block — override needs justification')}${opt('audit', seed.action, 'Audit only — allow and log')}</select></div>
      <div class="al-ctl"><div class="al-lab"><span>Encryption / label</span><span class="al-bp" id="bp-enc">—</span></div><select class="al-in" id="al-enc">${opt('on', seed.enc, 'Apply encryption / sensitivity label')}${opt('off', seed.enc, 'None')}</select></div>
      <div class="al-ctl"><div class="al-lab"><span>Notify &amp; alert</span><span class="al-bp" id="bp-alert">—</span></div>${seg('alert', seed.alert, ['on', 'Tip + admin alert'], ['off', 'Policy tip only'])}</div>
      <div class="al-ctl"><div class="al-lab"><span>Policy state</span><span class="al-bp" id="bp-state">—</span></div>${seg('state', seed.state, ['on', 'Enforced'], ['test', 'Test mode'])}</div>
    </div>
    <div class="al-live">
      <div class="al-head"><b id="al-score">—</b><div><div class="al-sub" id="al-verdict">—</div><div class="al-sub" id="al-gaps">—</div></div></div>
      <div id="al-flow">
        <div class="al-node" id="n-scope"><div class="al-s">Scope</div><div class="al-v"></div></div>
        <div class="al-node" id="n-conf"><div class="al-s">Detect</div><div class="al-v"></div></div>
        <div class="al-node" id="n-count"><div class="al-s">Threshold</div><div class="al-v"></div></div>
        <div class="al-node" id="n-share"><div class="al-s">Risky share</div><div class="al-v"></div></div>
        <div class="al-node" id="n-action"><div class="al-s">Action</div><div class="al-v"></div></div>
        <div class="al-node" id="n-enc" hidden><div class="al-s">Protect</div><div class="al-v"></div></div>
        <div class="al-node" id="n-alert"><div class="al-s">Notify</div><div class="al-v"></div></div>
        <div class="al-node" id="n-state"><div class="al-s">State</div><div class="al-v"></div></div>
      </div>
    </div>
  </div>
  <script type="application/json" id="al-cfg">${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>
  <script>(function(){
    var C=JSON.parse(document.getElementById('al-cfg').textContent);
    var W=C.weights,P=C.practice,locs=C.locs,g=function(id){return document.getElementById(id)};
    var S={conf:C.seed.conf,count:C.seed.count,share:C.seed.share,action:C.seed.action,enc:C.seed.enc,alert:C.seed.alert,state:C.seed.state};
    var chips=[].slice.call(document.querySelectorAll('#al-scope .al-chip'));
    function flip(c){c.setAttribute('aria-pressed',c.getAttribute('aria-pressed')==='true'?'false':'true');draw();}
    chips.forEach(function(c){c.addEventListener('click',function(){flip(c)});c.addEventListener('keydown',function(e){if(e.key===' '||e.key==='Enter'){e.preventDefault();flip(c)}});});
    function seg(id,k){var el=g('al-'+id);[].slice.call(el.querySelectorAll('button')).forEach(function(b){b.addEventListener('click',function(){[].slice.call(el.querySelectorAll('button')).forEach(function(x){x.setAttribute('aria-pressed','false')});b.setAttribute('aria-pressed','true');S[k]=b.getAttribute('data-v');draw();});});}
    seg('alert','alert');seg('state','state');
    ['conf','count','share','action','enc'].forEach(function(k){g('al-'+k).addEventListener('change',function(){S[k]=g('al-'+k).value;draw();});});
    function on(){return chips.filter(function(c){return c.getAttribute('aria-pressed')==='true'}).length;}
    function grade(f){return f>=1?'good':f>0?'warn':'crit';}
    function node(id,st,v){var el=g(id);el.className='al-node '+st;el.querySelector('.al-v').textContent=v;}
    function bp(id,st){var el=g(id);el.className='al-bp '+st;el.textContent=st==='good'?'best practice':st==='warn'?'partial':'gap';}
    function draw(){
      var nloc=on(),conf=+S.conf,count=+S.count;
      var f={scope:nloc===locs.length?1:nloc>=Math.ceil(locs.length/2)?0.5:0,
        confidence:conf>=P.confidence?1:conf===P.confidence-1?0.5:0,
        count:count<=P.maxCount?1:count<=5?0.5:0,
        share:S.share==='both'?1:S.share==='ext'?0.5:0,
        action:S.action==='block'?1:0,
        encrypt:S.enc==='on'?1:(P.encrypt?0:1),
        alert:S.alert==='on'?1:0,
        state:S.state==='on'?1:0};
      var t=0,ws=0;for(var k in W){t+=W[k]*f[k];ws+=W[k];}
      var sc=ws?Math.round(t/ws*100):0;
      node('n-scope',grade(f.scope),nloc+' of '+locs.length+' locations');bp('bp-scope',grade(f.scope));
      node('n-conf',grade(f.confidence),(conf===3?'High':conf===2?'Medium':'Low')+' confidence');bp('bp-conf',grade(f.confidence));
      node('n-count',grade(f.count),'Count ≥ '+count);bp('bp-count',grade(f.count));
      node('n-share',grade(f.share),S.share==='both'?'External + anyone-link':S.share==='ext'?'External only':'Not checked');bp('bp-share',grade(f.share));
      node('n-action',grade(f.action),S.action==='block'?'Block — override':'Audit only');bp('bp-action',grade(f.action));
      var en=g('n-enc');if(S.enc==='on'){en.hidden=false;node('n-enc','good','Encrypt / label');}else{en.hidden=true;}bp('bp-enc',grade(f.encrypt));
      node('n-alert',grade(f.alert),S.alert==='on'?'Tip + admin alert':'Policy tip only');bp('bp-alert',grade(f.alert));
      node('n-state',grade(f.state),S.state==='on'?'Enforced':'Test mode — not live');bp('bp-state',grade(f.state));
      var col=sc>=80?'#2f7d32':sc>=50?'#b7860b':'#c0392b';
      g('al-score').textContent=sc;g('al-score').style.color=col;
      var gaps=0;for(var j in f){if(f[j]<1)gaps++;}
      g('al-verdict').textContent=sc>=80?'Aligned with best practice':sc>=50?'Partial — gaps remain':'Below baseline';
      g('al-gaps').textContent=gaps===0?'Every step matches best practice':(gaps+' step'+(gaps>1?'s':'')+' from best practice');
    }
    draw();
  })();</script></div>`;
}

function alignmentView(model) {
  if (!model.policies.length) return '<p class="muted">No DLP policies to compare.</p>';
  const first = alignModel(model.policies[0], model.baseline);
  const perPolicy = model.policies.map((p) => {
    const al = alignModel(p, model.baseline);
    const chips = al.locs.map((k) => `<span class="chip ${al.covered.includes(k) ? 'good' : 'bad'}">${esc(LOC_LABEL[k] || k)}</span>`).join(' ');
    const gaps = al.steps.filter((s) => s.frac < 1);
    const findings = gaps.map((s) => `<tr><td><span class="sev ${s.state === 'crit' ? 'High' : 'Medium'}">${s.state === 'crit' ? 'GAP' : 'PARTIAL'}</span></td><td>${esc(s.label)}</td><td class="small">${esc(s.expected)}</td><td class="small">${esc(s.actual)}</td><td class="small">${esc(s.fix)}</td></tr>`).join('');
    return `<h2 style="margin-top:28px">${esc(p.name)} <span class="chip ${alTone(al.score)}">${al.score}/100 aligned</span></h2>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0 10px">${chips}</div>
      <div class="panel flow-wrap">${alignmentSvg(al)}
      <p class="small muted" style="margin:8px 0 0">Left: the ${esc(model.baseline.name)} baseline's best practice. Right: this policy as deployed. Green matches, amber is partial, red is a gap.</p></div>
      ${findings ? `<div class="wrap"><table><thead><tr><th>Severity</th><th>Step</th><th>Expected</th><th>Actual</th><th>One change that fixes it</th></tr></thead><tbody>${findings}</tbody></table></div>` : '<p class="muted">Every step matches best practice.</p>'}`;
  }).join('');
  return `<p class="sub">The decision path the baseline expects, next to each policy as deployed, with the one change that closes each gap. Risky-share detection is inferred from rule conditions and may read as partial.</p>
    ${perPolicy}${builder(first)}`;
}

function render(rawModel, latest, client, tab, reportUrl) {
  const model = normalize(rawModel);
  const views = { overview, coverage, policies, alignment: alignmentView, noise, custody, recommendations };
  return header(model, latest, client, tab, reportUrl) + (views[tab] || overview)(model);
}

module.exports = { render, flowchart };
