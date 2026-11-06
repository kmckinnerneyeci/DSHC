'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  };
  const when = (iso) => iso ? new Date(iso).toLocaleString() : 'never';
  const pill = (state, text) => h('span', { class: `pill ${state}` }, text || state);

  const m = location.hash.match(/token=([a-f0-9]+)/);
  if (m) { sessionStorage.setItem('tok', m[1]); history.replaceState(null, '', location.hash.replace(/[?&#]?token=[a-f0-9]+/, '') || '#/'); }
  const token = () => sessionStorage.getItem('tok') || '';

  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: { 'x-platform-token': token(), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && !j.results) throw new Error(j.error || `Request failed (${r.status})`);
    return j;
  }

  function nav(items, active, cust) {
    const n = $('#nav'); n.replaceChildren();
    $('#cust').textContent = cust || 'Customers';
    for (const [href, label, key] of items) {
      if (!href) { n.append(h('div', { class: 'sep' }, label)); continue; }
      n.append(h('a', { href, class: key === active ? 'active' : '' }, label));
    }
  }
  const setView = (...kids) => { const v = $('#view'); v.replaceChildren(...kids); v.focus(); window.scrollTo(0, 0); };
  const fail = (e) => setView(h('h2', null, 'Something went wrong'), h('div', { class: 'msg bad' }, e.message), h('p', { class: 'muted' }, 'If you opened this page without the start-up link, restart the server and use the link it prints.'));

  async function customers() {
    nav([['#/', 'Customers', 'home']], 'home');
    const list = await api('GET', '/api/customers');
    const form = h('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      try { const c = await api('POST', '/api/customers', f); location.hash = `#/c/${c.id}`; } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } },
      h('h3', null, 'New customer'),
      h('label', { for: 'f-name' }, 'Customer name'), h('input', { id: 'f-name', name: 'name', type: 'text', required: '' }),
      h('label', { for: 'f-tid' }, 'Tenant ID (GUID)'), h('input', { id: 'f-tid', name: 'tenantId', type: 'text', required: '', pattern: '[0-9a-fA-F-]{36}' }),
      h('label', { for: 'f-spo' }, 'SharePoint admin URL (optional)'), h('input', { id: 'f-spo', name: 'spoAdminUrl', type: 'url', placeholder: 'https://contoso-admin.sharepoint.com' }),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Create customer')));
    const msg = h('div');
    setView(h('h2', null, 'Customers'),
      list.length ? h('div', { class: 'grid' }, list.map((c) => h('a', { href: `#/c/${c.id}`, style: 'text-decoration:none;color:inherit' }, h('div', { class: 'card' },
        h('h3', null, c.name), h('div', { class: 'muted small' }, c.tenantId),
        h('div', { class: 'row' }, pill('current', `${c.coverage.current} current`), pill('partial', `${c.coverage.partial} partial`), pill('missing', `${c.coverage.missing} missing`)),
        c.baseline ? h('div', { class: 'small muted' }, `Baseline set ${when(c.baseline.setAt)}`) : h('div', { class: 'small muted' }, 'No baseline yet'))))) : h('p', { class: 'muted' }, 'No customers yet. Create the first one below.'),
      form, msg);
  }

  const custNav = (id, active, name) => nav([['#/', 'All customers', 'home'], [null, 'Customer'], [`#/c/${id}`, 'Overview', 'overview'], [`#/c/${id}/assessment`, 'Baseline assessment', 'assessment'], [`#/c/${id}/licensing`, 'Licensing', 'licensing'], [`#/c/${id}/imports`, 'Collection and imports', 'imports'], [`#/c/${id}/settings`, 'Settings', 'settings']], active, name);

  async function overview(id) {
    const { customer: c, snapshot: s } = await api('GET', `/api/customers/${id}`);
    custNav(id, 'overview', c.name);
    const areas = Object.values(s.areas);
    const out = h('div');
    const cards = areas.map((a) => h('div', { class: `card area ${a.state}` },
      h('h3', null, a.label), h('div', null, pill(a.state), ' ', a.lastCollected ? h('span', { class: 'muted small' }, `collected ${when(a.lastCollected)}`) : null),
      a.state === 'missing' ? h('div', { class: 'small muted' }, `Not collected. Needs: ${a.needs}.`) : h('div', { class: 'small muted' }, `${a.ok} of ${a.total} data sets`),
      a.gaps && a.gaps.length ? h('ul', null, a.gaps.map((g) => h('li', null, `${g.name}: ${g.reason || g.status}`))) : null));
    const bl = h('button', { class: 'alt', onclick: async () => {
      try { await api('POST', `/api/customers/${id}/baseline`); overview(id); } catch (e) { out.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } }, c.baseline ? 'Reset baseline to current snapshot' : 'Set current snapshot as baseline');
    setView(h('h2', null, c.name),
      h('div', { class: 'kv' }, h('div', null, h('span', null, 'Tenant ID'), c.tenantId), h('div', null, h('span', null, 'SharePoint admin URL'), c.spoAdminUrl || 'not set'), h('div', null, h('span', null, 'Baseline'), c.baseline ? when(c.baseline.setAt) : 'not set')),
      h('div', { class: 'row' }, bl, h('a', { href: `#/c/${id}/imports` }, 'Import a collection package')), out,
      h('h3', null, 'Snapshot by area'), h('p', { class: 'muted small' }, 'Each area is collected separately and can be imported from a different engineer. A missing area means those findings are not assessed, not that they passed.'),
      h('div', { class: 'grid' }, cards));
  }

  async function licensingView(id) {
    const [{ customer: c }, r] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/licensing`)]);
    custNav(id, 'licensing', c.name);
    if (!r.assessed) return setView(h('h2', null, 'Licensing'), h('div', { class: 'card' }, h('div', null, pill('missing', 'Not assessed')), h('p', null, r.reason), h('a', { href: `#/c/${id}/imports` }, 'Go to collection and imports')));
    const tbl = (head, rows) => h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, rows)));
    setView(h('h2', null, 'Licensing'),
      h('p', { class: 'muted' }, 'Microsoft charges apply to licensed capabilities, per user. This view shows entitlement and use; it contains no pricing.'),
      h('p', { class: 'small muted' }, r.perUserNote),
      h('h3', null, 'Purview-related capabilities'),
      tbl(['Capability', 'Licensed', 'Licence source', ...(r.perUser ? ['Users covered'] : [])], r.features.map((f) => h('tr', null, h('td', null, f.label), h('td', null, pill(f.licensed ? 'ok' : 'missing', f.licensed ? 'Yes' : 'No')), h('td', null, f.skus.join(', ') || '-'), r.perUser ? h('td', null, f.users == null ? '-' : `${f.users} (${f.coverage}%)`) : null))),
      h('h3', null, 'Configuration compared with licensing'),
      h('div', null, r.alignment.map((a) => h('div', { class: 'card' }, pill(a.state, { ok: 'Aligned', gap: 'Licence gap', unused: 'Unused licence', unknown: 'Not assessed', none: 'None' }[a.state]), ' ', h('b', null, a.feature), h('div', { class: 'small muted' }, a.text)))),
      h('h3', null, 'Subscriptions'),
      tbl(['SKU', 'Status', 'Purchased', 'Assigned', 'Available', 'Notes'], r.skus.map((s) => h('tr', null, h('td', null, s.part), h('td', null, s.status), h('td', null, s.purchased), h('td', null, s.assigned), h('td', null, s.available), h('td', null, s.flags.join('; ') || '-')))));
  }

  async function imports(id) {
    const [{ customer: c }, list] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/imports`)]);
    custNav(id, 'imports', c.name);
    const out = h('div');
    const input = h('input', { type: 'file', accept: '.json,application/json', multiple: '', hidden: '' });
    const run = async (files) => {
      out.replaceChildren(h('div', { class: 'msg' }, 'Importing...'));
      const pkgs = [];
      for (const f of files) { try { pkgs.push(JSON.parse(await f.text())); } catch { out.replaceChildren(h('div', { class: 'msg bad' }, `${f.name} is not valid JSON.`)); return; } }
      try {
        const r = await api('POST', `/api/customers/${id}/import`, pkgs);
        out.replaceChildren(...r.results.map((x) => h('div', { class: `msg ${x.ok ? 'ok' : 'bad'}` }, x.ok ? `${x.area}: imported ${x.datasets} data sets.` : `${x.area || 'Package'}: ${x.errors.join(' ')}`)));
        if (r.results.some((x) => x.ok)) setTimeout(() => imports(id), 1500);
      } catch (e) { out.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    };
    input.addEventListener('change', () => run([...input.files]));
    const drop = h('div', { class: 'drop' }, 'Drop collection package files here, or ', h('button', { type: 'button', class: 'alt', onclick: () => input.click() }, 'choose files'), input);
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); run([...e.dataTransfer.files]); });
    setView(h('h2', null, 'Collection and imports'),
      h('p', { class: 'muted' }, `Packages must be for tenant ${c.tenantId}. A newer package updates its area; data sets that failed in a newer package never replace good data already held.`),
      drop, out,
      h('h3', null, 'Who can collect what'),
      h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Area', 'Role needed to collect'].map((x) => h('th', null, x)))), h('tbody', null, (await api('GET', '/api/areas')).map((a) => h('tr', null, h('td', null, a.label), h('td', null, a.needs)))))),
      h('h3', null, 'Import history'),
      list.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Area', 'Collected', 'By', 'Toolkit', 'Data sets', 'Failed', 'Imported'].map((x) => h('th', null, x)))), h('tbody', null, list.map((p) => h('tr', null, h('td', null, p.area), h('td', null, when(p.collectedAt)), h('td', null, p.collector), h('td', null, p.toolkitVersion), h('td', null, p.datasets), h('td', null, p.failed), h('td', null, when(p.importedAt))))))) : h('p', { class: 'muted' }, 'Nothing imported yet.'));
  }

  const ST = { pass: ['ok', 'Meets baseline'], warn: ['partial', 'Needs attention'], fail: ['gap', 'Gap'], unknown: ['', 'Not assessed'], beyond: ['', 'Higher tier'] };
  const RT = { Aligned: 'ok', Partly: 'partial', Gap: 'gap' };

  async function assessment(id) {
    const [{ customer: c }, a] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/assessment`)]);
    custNav(id, 'assessment', c.name);
    const list = h('div');
    let filter = 'action';
    const draw = () => {
      const rows = a.checks.filter((k) => filter === 'all' ? true : filter === 'action' ? k.status === 'warn' || k.status === 'fail' : k.status === filter);
      list.replaceChildren(...(rows.length ? rows.map((k) => h('div', { class: 'card' },
        pill(ST[k.status][0], ST[k.status][1]), ' ', h('b', null, k.title), h('span', { class: 'muted small' }, `  ${k.topic}`),
        h('div', { class: 'small' }, k.detail),
        k.status === 'warn' || k.status === 'fail' ? h('div', { class: 'small muted' }, k.recommendation) : null,
        k.learn && k.learn.length ? h('div', { class: 'small' }, k.learn.map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, `${l.title} `))) : null)) : [h('p', { class: 'muted' }, 'Nothing in this view.')]));
    };
    const sel = h('select', { onchange: (e) => { filter = e.target.value; draw(); } },
      [['action', 'Needs attention and gaps'], ['all', 'All checks'], ['pass', 'Meets baseline'], ['unknown', 'Not assessed'], ['beyond', 'Higher tier']].map(([v, t]) => h('option', { value: v }, t)));
    draw();
    setView(h('h2', null, 'Baseline assessment'),
      h('p', { class: 'muted' }, `Target: ${a.tierLabel}. Maturity stage ${a.stage.n} of ${a.stages.length}: ${a.stage.label}. ${a.stage.meaning}.`),
      h('div', { class: 'row' }, a.stages.map((s) => pill(s.n <= a.stage.n ? 'ok' : '', `${s.n}. ${s.label}`))),
      h('h3', null, 'By area'),
      h('div', { class: 'grid' }, a.topics.map((t) => h('div', { class: 'card' }, h('h3', null, t.topic), pill(RT[t.rating] || '', t.rating), h('div', { class: 'small muted' }, t.total ? `${t.pass} of ${t.total} checks meet the baseline${t.unknown ? `; ${t.unknown} not assessed` : ''}` : 'No checks assessed')))),
      h('h3', null, 'Checks'), h('p', { class: 'small muted' }, 'A check that needs data that has not been collected is shown as not assessed; it is never counted as passed. Change the target tier or customer inputs in Settings.'),
      h('div', { class: 'row' }, sel), list);
  }

  async function settings(id) {
    const [{ customer: c }, t] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', '/api/tiers')]);
    custNav(id, 'settings', c.name);
    const msg = h('div');
    const inp = c.inputs || {};
    const form = h('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const inputs = {}; for (const d of t.inputs) inputs[d.key] = f['i-' + d.key];
      try { await api('PATCH', `/api/customers/${id}`, { tier: f.tier, inputs }); msg.replaceChildren(h('div', { class: 'msg ok' }, 'Saved.')); } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } },
      h('label', { for: 's-tier' }, 'Baseline tier'),
      h('select', { id: 's-tier', name: 'tier' }, t.tiers.map((x) => h('option', { value: x.id, selected: x.id === (c.tier || 'standard') ? '' : false }, x.label))),
      h('p', { class: 'small muted' }, t.tiers.map((x) => `${x.label}: ${x.bestFor}`).join(' ')),
      h('h3', null, 'Customer inputs'),
      t.inputs.map((d) => [h('label', { for: 'i-' + d.key }, d.label), d.type === 'list'
        ? h('textarea', { id: 'i-' + d.key, name: 'i-' + d.key, rows: '3' }, (inp[d.key] || []).join('\n'))
        : h('input', { id: 'i-' + d.key, name: 'i-' + d.key, type: d.type === 'number' ? 'number' : 'text', value: inp[d.key] != null ? inp[d.key] : '' })]),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save settings')));
    setView(h('h2', null, 'Settings'), form, msg);
  }

  async function route() {
    const p = location.hash.replace(/^#\/?/, '').split('/');
    try {
      if (p[0] === 'c' && p[1]) {
        if (p[2] === 'assessment') return await assessment(p[1]);
        if (p[2] === 'settings') return await settings(p[1]);
        if (p[2] === 'licensing') return await licensingView(p[1]);
        if (p[2] === 'imports') return await imports(p[1]);
        return await overview(p[1]);
      }
      await customers();
    } catch (e) { fail(e); }
  }
  addEventListener('hashchange', route);
  route();
})();
