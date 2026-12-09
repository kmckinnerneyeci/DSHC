'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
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
    if (!r.ok && !j.results) { const e = new Error(j.error || `Request failed (${r.status})`); e.data = j; throw e; }
    return j;
  }

  let CUSTS = [];
  function nav(items, active, cust, custHref) {
    const n = $('#nav'); n.replaceChildren();
    const curId = custHref ? custHref.replace('#/c/', '') : null;
    n.append(h('a', { href: '#/', class: active === 'home' ? 'active' : '' }, ROLE === 'viewer' ? 'Welcome' : 'Overview'));
    n.append(h('div', { class: 'sep' }, 'Customers'));
    if (!DEMO) n.append(h('a', { href: ROLE === 'viewer' ? '#/request' : '#/new', class: 'addcust' + (active === 'new' || active === 'request' ? ' active' : '') }, ROLE === 'viewer' ? '+ Customer request' : '+ Customer'));
    const list = CUSTS.slice();
    if (curId && !list.some((c) => c.id === curId)) list.push({ id: curId, name: cust });
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const c of list) {
      const on = c.id === curId;
      n.append(h('a', { href: `#/c/${c.id}`, class: 'ctile' + (on && active === 'overview' ? ' active' : on ? ' current' : '') }, c.name));
      if (on) for (const [href, label, key] of items) if (key !== 'overview') n.append(h('a', { href, class: 'sub' + (key === active ? ' active' : '') }, label));
    }
    if (REAL_ROLE === 'consultant' && ROLE !== 'viewer') n.append(h('a', { href: '#/recipients', class: 'addcust' + (active === 'recipients' ? ' active' : '') }, 'Request recipients'));
    if (REAL_ROLE === 'consultant') n.append(h('button', { type: 'button', class: 'alt', onclick: switchView }, ROLE === 'viewer' ? 'Switch to admin view' : 'Switch to account team view'));
  }
  const setView = (...kids) => { const v = $('#view'); v.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false)); v.focus(); window.scrollTo(0, 0); };
  const fail = (e) => setView(h('h2', null, 'Something went wrong'), h('div', { class: 'msg bad' }, e.message), h('p', { class: 'muted' }, 'If you opened this page without the start-up link, restart the server and use the link it prints.'));

  async function newCustomer() {
    nav([], 'new');
    const msg = h('div');
    const t = await api('GET', '/api/tiers');
    const form = h('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      try { const c = await api('POST', '/api/customers', f); location.hash = `#/c/${c.id}/collect`; } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } },
      h('label', { for: 'f-name' }, 'Customer name'), h('input', { id: 'f-name', name: 'name', type: 'text', required: '' }),
      h('label', { for: 'f-tid' }, 'Tenant ID (GUID)'), h('input', { id: 'f-tid', name: 'tenantId', type: 'text', required: '', pattern: '[0-9a-fA-F-]{36}' }),
      h('label', { for: 'f-dom' }, 'Primary domain (for example contoso.com)'), h('input', { id: 'f-dom', name: 'primaryDomain', type: 'text', required: '', placeholder: 'contoso.com' }),
      h('label', { for: 'f-spo' }, 'SharePoint admin URL (optional; defaults to the first part of the domain)'), h('input', { id: 'f-spo', name: 'spoAdminUrl', type: 'url', placeholder: 'https://contoso-admin.sharepoint.com' }),
      h('label', { for: 'f-tier' }, 'Baseline tier'),
      h('select', { id: 'f-tier', name: 'tier' }, t.tiers.map((x) => h('option', { value: x.id, selected: x.id === 'standard' ? '' : false }, x.label))),
      h('p', { class: 'small muted' }, t.tiers.map((x) => `${x.label}: ${x.bestFor}`).join(' ')),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Create customer')));
    setView(h('h2', null, 'New customer'), form, msg);
    document.getElementById('f-name').focus();
  }

  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, ...kids) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  };
  const avg = (xs) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  const sum = (xs, k) => xs.reduce((a, x) => a + (x[k] || 0), 0);
  const delta = (a, b, goodWhenDown) => {
    if (a == null || b == null) return null;
    const d = b - a; if (!d) return h('span', { class: 'muted small' }, 'no change');
    const good = goodWhenDown ? d < 0 : d > 0;
    return h('span', { class: 'delta ' + (good ? 'up' : 'down') }, `${d > 0 ? '+' : ''}${d}`);
  };
  const kpiBox = (label, from, to, unit, goodWhenDown) => h('div', { class: 'card kpibox' },
    h('div', { class: 'small muted' }, label),
    h('div', { class: 'kpibig' }, to == null ? 'n/a' : `${to}${unit || ''}`, ' ', delta(from, to, goodWhenDown)),
    h('div', { class: 'small muted' }, from == null ? '' : `Baseline ${from}${unit || ''}`));

  function barsChart(groups, series, w, hgt) {
    const pad = { l: 40, r: 10, t: 14, b: 32 };
    const max = Math.max(1, ...groups.flatMap((g) => g.values));
    const s = svg('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'chart', role: 'img' });
    const iw = w - pad.l - pad.r, ih = hgt - pad.t - pad.b, gw = iw / groups.length, bw = Math.min(46, gw / (series.length + 1));
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + ih - (ih * i) / 4;
      s.append(svg('line', { x1: pad.l, x2: w - pad.r, y1: y, y2: y, class: 'grid' }), svg('text', { x: pad.l - 6, y: y + 4, class: 'axis', 'text-anchor': 'end' }, Math.round((max * i) / 4)));
    }
    groups.forEach((g, gi) => {
      const x0 = pad.l + gi * gw + gw / 2 - (bw * series.length) / 2;
      g.values.forEach((v, si) => {
        const bh = (ih * v) / max;
        s.append(svg('rect', { x: x0 + si * bw, y: pad.t + ih - bh, width: bw - 3, height: bh, rx: 3, class: 's' + si }, svg('title', null, `${g.label}: ${series[si]} ${v}`)));
        s.append(svg('text', { x: x0 + si * bw + (bw - 3) / 2, y: pad.t + ih - bh - 4, class: 'axis', 'text-anchor': 'middle' }, v));
      });
      s.append(svg('text', { x: pad.l + gi * gw + gw / 2, y: hgt - 10, class: 'axis', 'text-anchor': 'middle' }, g.label));
    });
    return s;
  }
  function lineChart(pts, w, hgt) {
    const pad = { l: 40, r: 14, t: 14, b: 28 };
    const s = svg('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'chart', role: 'img' });
    const iw = w - pad.l - pad.r, ih = hgt - pad.t - pad.b;
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + ih - (ih * i) / 4;
      s.append(svg('line', { x1: pad.l, x2: w - pad.r, y1: y, y2: y, class: 'grid' }), svg('text', { x: pad.l - 6, y: y + 4, class: 'axis', 'text-anchor': 'end' }, `${i * 25}%`));
    }
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const X = (t) => pad.l + (t1 === t0 ? iw / 2 : (iw * (t - t0)) / (t1 - t0)), Y = (v) => pad.t + ih - (ih * v) / 100;
    s.append(svg('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' '), class: 'line' }));
    pts.forEach((p) => s.append(svg('circle', { cx: X(p.t), cy: Y(p.v), r: 4, class: 'dot' }, svg('title', null, `${new Date(p.t).toLocaleDateString()}: ${p.v}%`))));
    s.append(svg('text', { x: pad.l, y: hgt - 8, class: 'axis' }, new Date(t0).toLocaleDateString()), svg('text', { x: w - pad.r, y: hgt - 8, class: 'axis', 'text-anchor': 'end' }, new Date(t1).toLocaleDateString()));
    return s;
  }
  const legend = (items) => h('div', { class: 'legend' }, items.map(([cls, t]) => h('span', null, h('i', { class: cls }), t)));

  async function customerRequestPage() {
    nav([], 'request');
    const { recipients } = await api('GET', '/api/request-recipients');
    const tiers = await api('GET', '/api/tiers');
    const msg = h('div');
    const form = h('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      msg.replaceChildren(h('div', { class: 'msg' }, 'Submitting...'));
      try {
        const c = await api('POST', '/api/customer-requests', f);
        if (recipients.length) {
          const body = `Customer: ${c.name}\r\nDomain: ${c.primaryDomain}\r\n\r\n${f.details ? f.details.trim() + '\r\n\r\n' : ''}The customer has been added to the platform and is waiting for a collection.\r\n`;
          const a = h('a', { href: `mailto:${recipients.join(',')}?subject=${encodeURIComponent('Purview customer request: ' + c.name)}&body=${encodeURIComponent(body)}` });
          document.body.append(a); a.click(); a.remove();
        }
        location.hash = `#/c/${c.id}`;
      } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } },
      h('label', { for: 'r-name' }, 'Customer name'), h('input', { id: 'r-name', name: 'name', type: 'text', required: '' }),
      h('label', { for: 'r-tid' }, 'Tenant ID (GUID)'), h('input', { id: 'r-tid', name: 'tenantId', type: 'text', required: '', pattern: '[0-9a-fA-F-]{36}' }),
      h('label', { for: 'r-dom' }, 'Primary domain (for example contoso.com)'), h('input', { id: 'r-dom', name: 'primaryDomain', type: 'text', required: '', placeholder: 'contoso.com' }),
      h('label', { for: 'r-spo' }, 'SharePoint admin URL (optional; defaults to the first part of the domain)'), h('input', { id: 'r-spo', name: 'spoAdminUrl', type: 'url', placeholder: 'https://contoso-admin.sharepoint.com' }),
      h('label', { for: 'r-tier' }, 'Baseline tier'),
      h('select', { id: 'r-tier', name: 'tier' }, tiers.tiers.map((x) => h('option', { value: x.id, selected: x.id === 'standard' ? '' : false }, x.label))),
      h('p', { class: 'small muted' }, tiers.tiers.map((x) => `${x.label}: ${x.bestFor}`).join(' ')),
      h('label', { for: 'r-det' }, 'What does the customer need? (optional)'), h('textarea', { id: 'r-det', name: 'details', rows: '5' }),
      h('p', { class: 'small muted' }, 'This adds the customer in a pending state and opens an email to the ECI Purview team. The customer\'s results appear here once ECI has run the first collection.' + (recipients.length ? '' : ' No email recipients are set up yet, so no email will open.')),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Submit request')));
    setView(h('h2', null, 'Customer request'), form, msg);
    document.getElementById('r-name').focus();
  }

  async function pendingPage(c) {
    custNav(c.id, 'pending', c.name);
    setView(h('h2', null, c.name),
      h('div', { class: 'card' }, h('h3', null, 'Approval pending'),
        h('p', null, `The request to add ${c.name} was submitted ${when(c.requested.at)}. The ECI Purview team will review it and connect the customer's tenant.`),
        h('p', { class: 'small muted' }, 'Findings, reports and licensing appear here after the first collection is complete. There is nothing more you need to do.')));
  }

  async function recipientsPage() {
    nav([], 'recipients');
    let list = (await api('GET', '/api/request-recipients')).recipients;
    const box = h('div'); const msg = h('div');
    const input = h('input', { type: 'email', placeholder: 'name@eci.com', 'aria-label': 'Email address' });
    const save = async () => { try { list = (await api('PUT', '/api/request-recipients', { recipients: list })).recipients; msg.replaceChildren(h('div', { class: 'msg ok' }, 'Saved.')); } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); } draw(); };
    const draw = () => box.replaceChildren(...(list.length ? list.map((e) => h('div', { class: 'row' }, h('span', null, e), h('button', { type: 'button', class: 'alt', onclick: () => { list = list.filter((x) => x !== e); save(); } }, 'Remove'))) : [h('p', { class: 'muted' }, 'No recipients yet.')]));
    draw();
    setView(h('h2', null, 'Request recipients'),
      h('p', { class: 'muted' }, 'Account team members use the Customer request button to email these people. Add or remove addresses here.'),
      h('div', { class: 'card' }, box, h('div', { class: 'row' }, input, h('button', { type: 'button', onclick: () => { if (input.value.trim()) { list = [...list, input.value.trim()]; input.value = ''; save(); } } }, 'Add'))), msg);
  }

  async function welcome() {
    nav([], 'home');
    const t = await api('GET', '/api/tiers').catch(() => ({ tiers: [] }));
    const item = (t, d) => h('div', { class: 'card' }, h('h3', null, t), h('p', null, d));
    setView(h('h2', null, 'Welcome'),
      h('p', null, 'This is the ECI Purview review for your customers: an independent view of how each customer\'s Microsoft Purview data protection compares with the ECI baseline. It is read-only, so you can explore freely.'),
      h('h3', null, 'What you will find for each customer'),
      h('div', { class: 'grid' },
        item('Baseline assessment', 'How the customer\'s current configuration lines up with the baseline, check by check, with the evidence behind each result.'),
        item('Findings and trend', 'The gaps that matter, in priority order, with recommendations and how the alignment score has moved over time.'),
        item('Reports', 'Ready-to-share executive and detailed reports (web and Word), plus the sensitivity label catalog.'),
        item('Licensing', 'Which Purview capabilities the customer\'s licenses cover, and where a gap is a licensing question rather than a configuration one.'),
        ...(DEMO ? [] : [item('Customer request', 'Add a new customer with the + Customer request button at the top of the menu. The customer shows as approval pending until ECI has run the first collection, and an email opens to the ECI Purview team.')])),
      h('h3', null, 'What you can do'),
      h('ul', null,
        h('li', null, 'Open a customer from the list on the left and start with its baseline assessment.'),
        h('li', null, 'Download the executive report to share in a customer conversation.'),
        h('li', null, 'Use the licensing view to spot where an upgrade or add-on would close a gap.'),
        h('li', null, DEMO ? 'Every customer here is fictitious and the data is sample data, so explore freely.' : 'Ask your ECI Purview consultant to refresh data, run a new collection or change settings.')),
      h('h3', null, 'Baseline levels'),
      h('p', null, 'Each customer is assessed against one baseline level. Choose the level that fits the customer when you request them; ECI can change it later. Microsoft licensing charges apply per user, and some capabilities are billed through Azure pay-as-you-go.'),
      h('div', { class: 'tw' }, h('table', null,
        h('thead', null, h('tr', null, [''].concat(t.tiers.map((x) => x.label)).map((x) => h('th', null, x)))),
        h('tbody', null, (t.tierRows || []).concat([['Licensing model'].concat(t.tiers.map((x) => x.licensing))]).map((r) => h('tr', null, r.map((cell, i) => h(i ? 'td' : 'th', null, cell))))))),
      h('h3', null, 'Requesting a new customer'),
      h('ol', null,
        h('li', null, 'Select + Customer request at the top of the menu.'),
        h('li', null, 'Enter the customer name, tenant ID, primary domain, optional SharePoint admin URL and the baseline level, plus anything the customer needs.'),
        h('li', null, 'Submit. The customer is added and shows Approval pending, and an email opens to the ECI Purview team so you can send it.'),
        h('li', null, 'ECI connects the customer\'s tenant and runs the first collection. When it completes, the findings, reports and licensing appear here.')),
      h('h3', null, 'Customers'),
      h('ul', null, CUSTS.map((c) => h('li', null, h('a', { href: `#/c/${c.id}` }, c.name)))));
  }

  async function portfolio() {
    nav([], 'home');
    const P = await api('GET', '/api/portfolio');
    if (!P.length) {
      return setView(h('h2', null, 'Overview'), h('div', { class: 'card' }, h('p', null, 'No customer has a baseline yet.'),
        h('p', { class: 'muted' }, 'This page tracks progress for customers with an agreed baseline. Open a customer, import its collection and use Baseline assessment > Set current snapshot as baseline.')));
    }
    const bScore = avg(P.map((c) => c.baseline.score).filter((x) => x != null)), cScore = avg(P.map((c) => c.current.score).filter((x) => x != null));
    const B = (k) => sum(P.map((c) => c.baseline), k), C = (k) => sum(P.map((c) => c.current), k);
    const kpis = h('div', { class: 'grid kpis' },
      kpiBox('Average alignment score', bScore, cScore, '%'),
      kpiBox('High priority findings open', B('High'), C('High'), '', true),
      kpiBox('All open findings', B('open'), C('open'), '', true),
      h('div', { class: 'card kpibox' }, h('div', { class: 'small muted' }, 'Findings resolved since baseline'), h('div', { class: 'kpibig' }, sum(P, 'resolved')), h('div', { class: 'small muted' }, `${P.length} customer${P.length === 1 ? '' : 's'} with a baseline`)));

    const bySev = barsChart([{ label: 'High', values: [B('High'), C('High')] }, { label: 'Medium', values: [B('Medium'), C('Medium')] }, { label: 'Low', values: [B('Low'), C('Low')] }], ['Baseline', 'Current'], 460, 240);
    const perCust = h('div', { class: 'custbars' }, P.map((c) => {
      const row = (cls, v) => h('div', { class: 'bar' }, h('i', { class: cls, style: `width:${v == null ? 0 : v}%` }), h('span', null, v == null ? 'n/a' : `${v}%`));
      return h('a', { class: 'crow', href: `#/c/${c.id}/findings` }, h('b', null, c.name), row('s0', c.baseline.score), row('s1', c.current.score));
    }));

    const times = [...new Set(P.flatMap((c) => c.trend.map((t) => t.at)))].sort();
    const series = times.map((at) => {
      const vals = P.map((c) => { const last = c.trend.filter((t) => t.at <= at).pop(); return last ? last.score : c.baseline.score; }).filter((x) => x != null);
      return { t: new Date(at).getTime(), v: avg(vals) };
    }).filter((p) => p.v != null);
    const first = { t: new Date(P.map((c) => c.baselineAt).sort()[0]).getTime(), v: bScore };
    const line = [first, ...series.filter((p) => p.t > first.t)];

    const tbl = h('div', { class: 'tw' }, h('table', null,
      h('thead', null, h('tr', null, ['Customer', 'Baseline set', 'Score: baseline', 'Score: current', 'High', 'Medium', 'Low', 'Resolved'].map((t) => h('th', null, t)))),
      h('tbody', null, P.map((c) => h('tr', null,
        h('td', null, h('a', { href: `#/c/${c.id}/findings` }, c.name)), h('td', null, new Date(c.baselineAt).toLocaleDateString()),
        h('td', null, c.baseline.score == null ? 'n/a' : `${c.baseline.score}%`), h('td', null, c.current.score == null ? 'n/a' : `${c.current.score}%`, ' ', delta(c.baseline.score, c.current.score)),
        ...['High', 'Medium', 'Low'].map((k) => h('td', null, `${c.baseline[k]} > ${c.current[k]}`)), h('td', null, c.resolved))))));

    setView(h('h2', null, 'Overview'), h('p', { class: 'muted' }, 'Progress for customers with an agreed baseline. Baseline is the snapshot set on each customer; current is the latest imported data. Remediation shows as a higher score and fewer open findings.'),
      kpis,
      h('div', { class: 'two' },
        h('div', { class: 'card' }, h('h3', null, 'Open findings by priority'), legend([['s0', 'Baseline'], ['s1', 'Current']]), bySev),
        h('div', { class: 'card' }, h('h3', null, 'Alignment score by customer'), legend([['s0', 'Baseline'], ['s1', 'Current']]), perCust)),
      line.length > 1 ? h('div', { class: 'card' }, h('h3', null, 'Average alignment over time'), lineChart(line, 940, 220)) : h('div', { class: 'card muted small' }, 'The over-time chart appears once a customer has an assessment saved after its baseline (points are saved after each import).'),
      h('h3', null, 'Customers'), tbl);
  }

  let ROLE = 'consultant';
  let REAL_ROLE = 'consultant';
  let DEMO = false;
  const switchView = () => { const team = ROLE !== 'viewer'; localStorage.setItem('viewAs', team ? 'team' : 'admin'); ROLE = team ? 'viewer' : REAL_ROLE; const m = document.getElementById('meta'); if (m && m.textContent) m.textContent = team ? 'Account team view: read-only.' : 'Shared with signed-in ECI consultants.'; location.hash = '#/'; route(); };
  const custNav = (id, active, name) => nav([[`#/c/${id}`, 'Overview', 'overview'], [`#/c/${id}/assessment`, 'Baseline assessment', 'assessment'], [`#/c/${id}/findings`, 'Findings and trend', 'findings'], [`#/c/${id}/reports`, 'Reports', 'reports'], ...(ROLE === 'viewer' ? [] : [[`#/c/${id}/collect`, 'Access check and collection', 'collect'], [`#/c/${id}/imports`, 'Collection and imports', 'imports']]), [`#/c/${id}/licensing`, 'Licensing', 'licensing'], ...(ROLE === 'viewer' ? [] : [[`#/c/${id}/settings`, 'Settings', 'settings']])], active, name, `#/c/${id}`);

  const gauge = (score, size) => {
    const r = 54, c = 2 * Math.PI * r, v = score == null ? 0 : Math.max(0, Math.min(100, score));
    const s = svg('svg', { viewBox: '0 0 140 140', class: 'gauge', role: 'img', 'aria-label': `Alignment score ${score == null ? 'not available' : score + '%'}` });
    s.append(svg('circle', { cx: 70, cy: 70, r, class: 'g-track' }), svg('circle', { cx: 70, cy: 70, r, class: 'g-val ' + (v >= 80 ? 'hi' : v >= 55 ? 'mid' : 'lo'), 'stroke-dasharray': `${(c * v) / 100} ${c}`, transform: 'rotate(-90 70 70)' }),
      svg('text', { x: 70, y: 78, 'text-anchor': 'middle', class: 'g-num' }, score == null ? 'n/a' : `${score}%`));
    return s;
  };
  const donut = (parts, centre) => {
    const r = 46, c = 2 * Math.PI * r, tot = parts.reduce((a, p) => a + p.n, 0) || 1;
    const s = svg('svg', { viewBox: '0 0 120 120', class: 'gauge', role: 'img' });
    s.append(svg('circle', { cx: 60, cy: 60, r, class: 'g-track' }));
    let off = 0;
    for (const p of parts) { if (!p.n) continue; const len = (c * p.n) / tot; s.append(svg('circle', { cx: 60, cy: 60, r, class: 'd-seg ' + p.cls, 'stroke-dasharray': `${len} ${c - len}`, 'stroke-dashoffset': -off, transform: 'rotate(-90 60 60)' }, svg('title', null, `${p.label}: ${p.n}`))); off += len; }
    s.append(svg('text', { x: 60, y: 66, 'text-anchor': 'middle', class: 'g-num sm' }, centre));
    return s;
  };
  const SEG = [['pass', 'ok', 'In place'], ['warn', 'partial', 'To improve'], ['fail', 'gap', 'Gaps'], ['unknown', 'na', 'Not assessed']];

  async function overview(id) {
    const [{ customer: c, snapshot: s }, F, P] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/findings`).catch(() => null), api('GET', `/api/portfolio?customer=${encodeURIComponent(id)}`).catch(() => [])]);
    custNav(id, 'overview', c.name);
    const areas = Object.values(s.areas);
    const mine = (P || []).find((x) => x.id === id);
    const cards = areas.map((a) => h('details', { class: `card area ${a.state}`, open: a.state === 'missing' || a.state === 'failed' ? '' : null },
      h('summary', null, h('b', null, a.label), ' ', pill(a.state), a.state === 'missing' ? null : h('span', { class: 'muted small' }, ` ${a.ok} of ${a.total} data sets`)),
      h('div', { class: 'small muted' }, a.lastCollected ? `Data from ${when(a.lastCollected)}` : null),
      a.state === 'missing' ? h('div', { class: 'small muted' }, `Not assessed. Needs: ${a.needs}.`, ROLE === 'viewer' ? null : h('a', { href: `#/c/${id}/collect/requests` }, ' Create the package for this role')) : null,
      a.gaps && a.gaps.length ? h('ul', null, a.gaps.map((g) => h('li', null, `${g.name}: ${g.reason || g.status}`))) : null));
    const header = h('div', { class: 'kv' }, h('div', null, h('span', null, 'Tenant ID'), c.tenantId), h('div', null, h('span', null, 'Primary domain'), c.primaryDomain || '-'), h('div', null, h('span', null, 'Target level'), (F && F.tier) || c.tier || '-'), h('div', null, h('span', null, 'Baseline set'), c.baseline ? new Date(c.baseline.setAt).toLocaleDateString() : 'not set'));
    const tail = [
      h('h3', null, 'Data by area'), h('p', { class: 'muted small' }, 'How complete the evidence is for each area. A missing or stale area means those findings are not assessed, not that they passed.'),
      h('div', { class: 'grid' }, cards)];
    if (!F || F.summary.score == null) {
      return setView(h('h2', null, c.name), header, h('div', { class: 'card muted' }, 'No assessment yet. Charts appear once data has been assessed.'), ...tail);
    }
    const sm = F.summary, cur = F.summary.score, base = mine ? mine.baseline.score : null;
    const pts = F.trend.filter((t) => t.score != null).map((t) => ({ t: new Date(t.at).getTime(), v: t.score }));
    const trendCard = pts.length > 1 ? lineChart(pts, 560, 220) : h('p', { class: 'muted small' }, 'The trend appears once a second assessment point is saved.');
    const byTopic = {};
    for (const f of F.findings) { const k = f.topic || 'Other'; (byTopic[k] = byTopic[k] || { pass: 0, warn: 0, fail: 0, unknown: 0 })[['pass', 'warn', 'fail'].includes(f.status) ? f.status : 'unknown']++; }
    const topicRows = Object.entries(byTopic).sort((a, b) => (b[1].fail * 2 + b[1].warn) - (a[1].fail * 2 + a[1].warn)).map(([k, v]) => {
      const n = v.pass + v.warn + v.fail + v.unknown, assessed = v.pass + v.warn + v.fail;
      return h('div', { class: 'trow' }, h('span', { class: 'tname' }, k),
        h('div', { class: 'stack', title: `${v.pass} in place, ${v.warn} to improve, ${v.fail} gaps, ${v.unknown} not assessed` }, SEG.map(([key, cls]) => v[key] ? h('i', { class: cls, style: `width:${(v[key] * 100) / n}%` }) : null)),
        h('span', { class: 'small muted tpct' }, assessed ? `${Math.round(((v.pass + v.warn / 2) * 100) / assessed)}%` : 'n/a'));
    });
    const sevOrder = { High: 0, Medium: 1, Low: 2 };
    const top = F.findings.filter((f) => f.status === 'fail' || f.status === 'warn').sort((a, b) => (sevOrder[a.severity] ?? 3) - (sevOrder[b.severity] ?? 3) || (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1)).slice(0, 6);
    const ch = F.changes || {};
    const chips = F.previous ? h('div', { class: 'chips' },
      h('span', { class: 'chip ok' }, `${(ch.resolved || 0) + (ch.improved || 0)} better`), h('span', { class: 'chip gap' }, `${ch.regressed || 0} worse`), h('span', { class: 'chip partial' }, `${ch.new || 0} new`),
      h('span', { class: 'muted small' }, `since ${new Date(F.previous.at).toLocaleDateString()}`)) : null;
    const sevBars = mine ? barsChart(['High', 'Medium', 'Low'].map((k) => ({ label: k, values: [mine.baseline[k], mine.current[k]] })), ['Baseline', 'Current'], 460, 220) : null;
    setView(h('h2', null, c.name), header,
      h('div', { class: 'grid kpis' },
        h('div', { class: 'card gcard' }, gauge(cur), h('div', null, h('div', { class: 'small muted' }, 'Alignment score now'), h('div', { class: 'kpibig' }, `${cur}%`), base != null ? h('div', { class: 'small' }, delta(base, cur), h('span', { class: 'muted' }, ` since baseline (${base}%)`)) : h('div', { class: 'small muted' }, 'No baseline set'))),
        h('div', { class: 'card gcard' }, donut(SEG.map(([key, cls, label]) => ({ n: sm[key], cls, label })), `${sm.pass + sm.warn + sm.fail + sm.unknown}`),
          h('div', null, h('div', { class: 'small muted' }, 'Checks by result'), h('ul', { class: 'key' }, SEG.map(([key, cls, label]) => h('li', null, h('i', { class: cls }), `${sm[key]} ${label.toLowerCase()}`))))),
        kpiBox('High priority findings', mine ? mine.baseline.High : null, F.bySeverity.High, '', true),
        h('div', { class: 'card kpibox' }, h('div', { class: 'small muted' }, 'Resolved since baseline'), h('div', { class: 'kpibig' }, mine ? mine.resolved : 0), chips || h('div', { class: 'small muted' }, 'Compared with the baseline'))),
      h('div', { class: 'two' },
        h('div', { class: 'card' }, h('h3', null, 'Alignment over time'), trendCard, mine ? h('div', { class: 'small muted' }, `${pts.length} assessment point${pts.length === 1 ? '' : 's'} since ${new Date(pts[0] ? pts[0].t : Date.now()).toLocaleDateString()}`) : null),
        sevBars ? h('div', { class: 'card' }, h('h3', null, 'Open findings: baseline vs now'), legend([['s0', 'Baseline'], ['s1', 'Current']]), sevBars) : h('div', { class: 'card muted' }, 'Set a baseline to compare open findings.')),
      h('div', { class: 'two' },
        h('div', { class: 'card' }, h('h3', null, 'Where the gaps are'), h('p', { class: 'muted small' }, 'Share of checks in place, to improve, gaps and not assessed, by topic. Percentage is the alignment score for that topic.'),
          h('div', { class: 'stackkey legend' }, SEG.map(([, cls, label]) => h('span', null, h('i', { class: cls }), label))), h('div', null, topicRows)),
        h('div', { class: 'card' }, h('h3', null, 'Top priorities'), top.length ? h('div', null, top.map((f) => h('div', { class: 'prio' }, pill(SEVP[f.severity] || '', f.severity), ' ', h('b', null, f.title), h('div', { class: 'small muted' }, f.recommendation || f.detail)))) : h('p', { class: 'muted' }, 'No open gaps.'),
          h('a', { href: `#/c/${id}/findings` }, 'See all findings and recommendations'))),
      ...tail);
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
      tbl(['Capability', 'Licensed', 'Licence source', ...(r.perUser ? ['Users covered'] : [])], r.features.map((f) => h('tr', null, h('td', null, f.label), h('td', null, (f.licensed == null ? pill('unknown', 'Not confirmed') : pill(f.licensed ? 'ok' : 'missing', f.licensed ? 'Yes' : 'No'))), h('td', null, f.skus.join(', ') || '-'), r.perUser ? h('td', null, f.users == null ? '-' : `${f.users} (${f.coverage}%)`) : null))),
      h('h3', null, 'Configuration compared with licensing'),
      h('div', null, r.alignment.map((a) => h('div', { class: 'card' }, pill(a.state, { ok: 'Aligned', gap: 'Licence gap', unused: 'Unused licence', unknown: 'Not assessed', none: 'None' }[a.state]), ' ', h('b', null, a.feature), h('div', { class: 'small muted' }, a.text)))),
      h('h3', null, 'Subscriptions'),
      tbl(['SKU', 'Status', 'Purchased', 'Assigned', 'Available', 'Notes'], r.skus.map((s) => h('tr', null, h('td', null, s.part), h('td', null, s.status), h('td', null, s.purchased), h('td', null, s.assigned), h('td', null, s.available), h('td', null, s.flags.join('; ') || '-')))));
  }

  async function imports(id) {
    const [{ customer: c }, list] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/imports`)]);
    custNav(id, 'imports', c.name);
    const out = h('div');
    const input = h('input', { type: 'file', accept: '.json,.zip,application/json,application/zip', multiple: '', hidden: '' });
    const run = async (files) => {
      out.replaceChildren(h('div', { class: 'msg' }, 'Importing...'));
      const pkgs = [], pre = [];
      for (const f of files) {
        if (/\.zip$/i.test(f.name)) {
          const zr = await fetch(`/api/customers/${id}/import`, { method: 'POST', headers: { 'x-platform-token': token(), 'content-type': 'application/zip' }, body: await f.arrayBuffer() });
          const zj = await zr.json().catch(() => ({}));
          pre.push(...(zj.results || [{ ok: false, area: f.name, errors: [zj.error || `Request failed (${zr.status})`] }]));
          continue;
        }
        try { pkgs.push(JSON.parse(await f.text())); } catch { out.replaceChildren(h('div', { class: 'msg bad' }, `${f.name} is not valid JSON.`)); return; }
      }
      try {
        const r = pkgs.length ? await api('POST', `/api/customers/${id}/import`, pkgs) : { results: [] };
        r.results.unshift(...pre);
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

  const ST = { pass: ['ok', 'Meets recommendation'], warn: ['partial', 'Needs attention'], fail: ['gap', 'Gap'], unknown: ['', 'Not assessed'], accepted: ['', 'Risk accepted'], beyond: ['', 'Higher tier'] };
  const RT = { Aligned: 'ok', Partly: 'partial', Gap: 'gap' };
  const RC = { Covered: 'ok', Partly: 'partial', Gap: 'gap' };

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
    const blOut = h('div');
    const bl = h('button', { class: 'alt', onclick: async () => {
      try { await api('POST', `/api/customers/${id}/baseline`); assessment(id); } catch (e) { blOut.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } }, c.baseline ? 'Reset baseline to current snapshot' : 'Set current snapshot as baseline');
    const sel = h('select', { onchange: (e) => { filter = e.target.value; draw(); } },
      [['action', 'Needs attention and gaps'], ['all', 'All checks'], ['pass', 'Meets recommendation'], ['unknown', 'Not assessed'], ['beyond', 'Higher tier']].map(([v, t]) => h('option', { value: v }, t)));
    draw();
    setView(h('h2', null, 'Baseline assessment'),
      h('p', { class: 'muted' }, `Target: ${a.tierLabel}. Maturity stage ${a.stage.n} of ${a.stages.length}: ${a.stage.label}. ${a.stage.meaning}.`),
      h('div', { class: 'row' }, a.stages.map((s) => pill(s.n <= a.stage.n ? 'ok' : '', `${s.n}. ${s.label}`))),
      h('div', { class: 'row' }, ROLE === 'viewer' ? null : bl, h('span', { class: 'muted small' }, c.baseline ? `Baseline set ${when(c.baseline.setAt)}` : ROLE === 'viewer' ? 'No baseline set yet.' : 'No baseline set yet. The baseline is the agreed starting point that later runs are compared with.')), blOut,
      h('h3', null, 'By area'),
      h('div', { class: 'grid' }, a.topics.map((t) => {
        const ks = a.checks.filter((k) => k.topic === t.topic && k.status !== 'beyond');
        return h('details', { class: `card area ${{ Aligned: 'current', Partly: 'partial', Gap: 'failed' }[t.rating] || ''}` }, h('summary', null, h('h3', null, t.topic), pill(RT[t.rating] || '', t.rating), h('div', { class: 'small muted' }, t.total ? `${t.pass} of ${t.total} checks meet the recommendation${t.unknown ? `; ${t.unknown} not assessed` : ''}` : 'No checks assessed')),
          ...ks.map((k) => h('div', { class: 'achk' }, pill(ST[k.status][0], ST[k.status][1]), ' ', h('b', null, k.title),
            h('div', { class: 'small' }, k.detail),
            k.status === 'warn' || k.status === 'fail' ? h('div', { class: 'small muted' }, k.recommendation) : null)));
      })),
      ...(a.coverage || []).flatMap((pr) => [h('h3', null, `Requirement coverage: ${pr.name}`),
        h('p', { class: 'small muted' }, 'Rated from the checks at every tier, so a requirement above the target tier is still judged.'),
        ...pr.requirements.map((r) => {
          return h('details', { class: 'card req' },
            h('summary', null, pill(RC[r.rating] || '', r.rating), ' ', h('b', null, r.text), r.optional ? h('span', { class: 'muted small' }, '  Optional') : null),
            ...(r.evidence.length ? r.evidence.map((e) => h('div', { class: 'achk' },
              pill(ST[e.status] ? ST[e.status][0] : '', ST[e.status] ? ST[e.status][1] : e.status), ' ', h('b', null, e.title),
              h('div', { class: 'small' }, e.detail),
              e.status === 'warn' || e.status === 'fail' ? h('div', { class: 'small' }, h('b', null, 'What is missing: '), e.problem || e.title) : null,
              e.status === 'warn' || e.status === 'fail' ? h('div', { class: 'small' }, h('b', null, 'Why it matters: '), e.why || 'This control is part of the requirement.') : null,
              (e.status === 'warn' || e.status === 'fail') && e.recommendation ? h('div', { class: 'small muted' }, h('b', null, 'Recommendation: '), e.recommendation) : null))
              : [h('div', { class: 'achk small muted' }, 'No automated evidence. Confirm in the portal.')]));
        })]),
      h('h3', null, 'Checks'), h('p', { class: 'small muted' }, 'A check that needs data that has not been collected is shown as not assessed; it is never counted as passed. Change the target tier or customer inputs in Settings.'),
      h('div', { class: 'row' }, sel), list);
  }

  const SEVP = { High: 'gap', Medium: 'partial', Low: '' };
  const CHG = { resolved: ['ok', 'Resolved'], improved: ['ok', 'Improved'], regressed: ['gap', 'Regressed'], new: ['partial', 'New'], open: ['', 'Still open'], stable: ['', 'No change'], unassessed: ['', 'Not assessed'] };

  async function findingsView(id) {
    const [{ customer: c }, F] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/findings`)]);
    custNav(id, 'findings', c.name);
    const list = h('div');
    let status = 'open'; let sev = 'all';
    const act = async (path, body) => { try { await api('POST', `/api/customers/${id}/findings/${path}`, body); } catch (e) { alert(e.message); return; } route(); };
    const acceptBtn = (f) => h('button', { type: 'button', class: 'alt', onclick: () => {
      const reason = prompt(`Accept the risk for "${f.title}"?\nIt leaves the roadmap and is reported as an accepted risk.\n\nWhy is the customer accepting it? (required)`);
      if (!reason || !reason.trim()) return;
      const by = prompt('Who accepted the risk? (name and role, required)');
      if (by && by.trim()) act('accept', { id: f.id, reason: reason.trim(), by: by.trim() });
    } }, 'Accept risk');
    const reopenBtn = (f) => h('button', { type: 'button', class: 'alt', onclick: () => { if (confirm('Return this finding to the open list and the roadmap?')) act('reopen', { id: f.id }); } }, 'Reopen');
    const draw = () => {
      const rows = F.findings.filter((f) => (status === 'open' ? f.status === 'fail' || f.status === 'warn' : status === 'all' ? true : f.status === status) && (sev === 'all' || f.severity === sev));
      list.replaceChildren(...(rows.length ? rows.map((f) => h('div', { class: 'card' },
        pill(SEVP[f.severity] || '', f.severity === 'None' ? 'OK' : f.severity), ' ', pill(ST[f.status][0], ST[f.status][1]), ' ', f.change ? pill(CHG[f.change][0], CHG[f.change][1]) : null, ' ', h('b', null, f.title), h('span', { class: 'muted small' }, `  ${f.id} - ${f.topic}`),
        h('div', { class: 'small' }, f.detail),
        f.recommendation && f.status !== 'pass' ? h('div', { class: 'small muted' }, f.recommendation) : null,
        f.acceptedRisk ? h('div', { class: 'small' }, h('b', null, 'Risk accepted: '), `${f.acceptedRisk.reason} (${when(f.acceptedRisk.at)})`) : null,
        ROLE === 'viewer' ? null : (f.status === 'accepted' ? reopenBtn(f) : (f.status === 'fail' || f.status === 'warn') ? acceptBtn(f) : null),
        f.learn && f.learn.length ? h('div', { class: 'small' }, f.learn.map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, `${l.title} `))) : null)) : [h('p', { class: 'muted' }, 'Nothing in this view.')]));
    };
    const opts = (pairs) => pairs.map(([v, t]) => h('option', { value: v }, t));
    const selStatus = h('select', { onchange: (e) => { status = e.target.value; draw(); } }, opts([['open', 'Gaps and improvements'], ['all', 'Everything'], ['pass', 'In place'], ['accepted', 'Risk accepted'], ['unknown', 'Not assessed']]));
    const selSev = h('select', { onchange: (e) => { sev = e.target.value; draw(); } }, opts([['all', 'Any priority'], ['High', 'High'], ['Medium', 'Medium'], ['Low', 'Low']]));
    const pts = F.trend.filter((t) => t.score != null);
    const spark = pts.length > 1 ? h('div', { class: 'small muted' }, 'Score history: ', pts.map((t) => `${t.score}%`).join(' > ')) : h('div', { class: 'small muted' }, 'A trend appears once two assessment points are saved. Points are saved automatically after each import.');
    draw();
    setView(h('h2', null, 'Findings and trend'),
      h('p', { class: 'muted' }, `Target: ${F.tier}. Findings combine the baseline checks with the Baseline Catalog capabilities (labels and label-independent protections).`),
      h('div', { class: 'grid' },
        h('div', { class: 'card' }, h('h3', null, F.summary.score == null ? 'n/a' : `${F.summary.score}%`), h('div', { class: 'small muted' }, `Alignment score. ${F.summary.pass} in place, ${F.summary.warn} to improve, ${F.summary.fail} gaps, ${F.summary.unknown} not assessed.`)),
        h('div', { class: 'card' }, h('h3', null, `${F.bySeverity.High} high`), h('div', { class: 'small muted' }, `${F.bySeverity.Medium} medium, ${F.bySeverity.Low} low priority`)),
        h('div', { class: 'card' }, h('h3', null, F.previous ? `${F.changes.resolved + F.changes.improved} better, ${F.changes.regressed} worse` : 'No earlier point'), h('div', { class: 'small muted' }, F.previous ? `Since the assessment saved ${when(F.previous.at)}. ${F.changes.new} new.` : 'Nothing to compare with yet.'), spark)),
      h('div', { class: 'row' }, selStatus, selSev), list);
  }

  async function reports(id) {
    const { customer: c } = await api('GET', `/api/customers/${id}`);
    custNav(id, 'reports', c.name);
    const dlMsg = h('div', { role: 'status' });
    const link = (file, text) => h('a', { class: 'btn', href: `/api/customers/${id}/${file}`, onclick: async (ev) => {
      ev.preventDefault();
      dlMsg.replaceChildren(h('div', { class: 'msg' }, `Preparing ${file}...`));
      try {
        const r = await fetch(`/api/customers/${id}/${file}`, { headers: { 'x-platform-token': token() } });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `The report could not be built (${r.status}).`); }
        const name = (/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '') || [])[1] || file;
        const url = URL.createObjectURL(await r.blob());
        const a = h('a', { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        dlMsg.replaceChildren();
      } catch (e) { dlMsg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } }, text);
    setView(h('h2', null, 'Reports'), dlMsg,
      h('div', { class: 'card' }, h('h3', null, 'Executive report'),
        h('p', { class: 'small' }, 'A short, business-language summary for leadership: overall alignment to the agreed baseline, strengths, the main gaps and priorities. Two pages or fewer.'),
        h('div', { class: 'row' }, link('exec-report.html', 'Download HTML (interactive)'), ' ', link('exec-report.docx', 'Download Word'))),
      h('div', { class: 'card' }, h('h3', null, 'Environment Review'),
        h('p', { class: 'small' }, 'The full review for the technical team, as an interactive report with a tab for each area: findings and priorities, change since the last assessment, the Baseline catalog, label and DLP detail, rollout and licensing. It expands on the Executive report.'),
        h('div', { class: 'row' }, link('env-review.html', 'Download HTML (interactive)'), ' ', link('env-review.docx', 'Download Word'))),
      ROLE === 'viewer' ? null : h('div', { class: 'card' }, h('h3', null, 'AI review data'),
        h('p', { class: 'small' }, 'One JSON file with the findings, collection status, licensing, trend and the collected data for this customer, laid out for Copilot to reason over when you need context or are troubleshooting. Large datasets are limited to the first 200 rows; the full version includes every row. Contains customer tenant data: keep it internal and do not commit it.'),
        h('div', { class: 'row' }, link('ai-review.json', 'Download JSON'), ' ', link('ai-review.json?full=1', 'Download JSON (all rows)'))),
      ROLE === 'viewer' ? null : h('div', { class: 'card' }, h('h3', null, 'Label help page (sample)'),
        h('p', { class: 'small' }, 'A sample employee guide, "Find the right sensitivity label", with a question-by-question wizard and a list of all labels, built from this customer\'s label set in Settings (recommended labels less any removed, plus customer-specific labels). Review the wording with the customer before publishing it on their intranet.'),
        h('div', { class: 'row' }, link('label-help.html', 'Download HTML'))));
  }

  async function settings(id) {
    const [{ customer: c }, t, tl] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', '/api/tiers'), api('GET', `/api/customers/${id}/labels`)]);
    custNav(id, 'settings', c.name);
    const msg = h('div');
    const inp = c.inputs || {};
    const plan = c.labelPlan || { removed: [], added: [] };
    const LF = [['name', 'Label name'], ['use', 'Use'], ['marking', 'Marking'], ['encryption', 'Encryption'], ['sharing', 'External sharing'], ['dlp', 'DLP response'], ['devices', 'Devices and browsers']];
    const addedBox = h('div');
    const addRow = (a = {}) => {
      const row = h('div', { class: 'card lrow' }, LF.map(([k, t]) => [h('label', null, t), h('input', { type: 'text', 'data-k': k, maxlength: '300', value: a[k] || '' })]),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'alt', onclick: () => row.remove() }, 'Remove this label')));
      addedBox.append(row);
    };
    (plan.added || []).forEach(addRow);
    const labelBox = h('div', { class: 'card' }, t.labels.map((l) => h('label', { class: 'chk' },
      h('input', { type: 'checkbox', 'data-base': l.name, checked: (plan.removed || []).includes(l.name) ? false : '' }), ` ${l.name} `, h('span', { class: 'muted small' }, `(${l.tiers})`))));
    // Labels found in the tenant (from imported data) and what to do with each.
    const ACT = [['keep', 'Keep'], ['rename', 'Rename'], ['merge', 'Merge into a recommended label'], ['retire', 'Retire'], ['review', 'To review']];
    const tenantBox = h('div', { class: 'card' });
    if (!tl.assessed) tenantBox.append(h('p', { class: 'muted' }, 'No sensitivity label data has been imported yet. Import an Information protection collection to list the labels this tenant holds.'));
    else if (!tl.tenant.length) tenantBox.append(h('p', { class: 'muted' }, 'This tenant has no sensitivity labels: the collection ran successfully and returned none. Nothing to map yet; the recommended set above is what to create. If you expected labels, check that the sign-in account can see them and collect again.'));
    else {
      tenantBox.append(h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Label in the tenant', 'Matches', 'Action', 'Target label', 'Note'].map((x) => h('th', null, x)))),
        h('tbody', null, tl.tenant.map((x) => h('tr', { 'data-label': x.name },
          h('td', null, x.name, x.standard ? h('span', { class: 'muted small' }, ' (Microsoft default)') : null), h('td', null, x.recommended || h('span', { class: 'muted' }, 'Not in the recommended set')),
          h('td', null, h('select', { 'data-e': 'action', 'aria-label': 'Action for ' + x.name }, ACT.map(([v, l]) => h('option', { value: v, selected: v === x.action ? '' : false }, l)))),
          h('td', null, h('input', { type: 'text', 'data-e': 'target', maxlength: '100', value: x.target, list: 'rec-labels', 'aria-label': 'Target for ' + x.name })),
          h('td', null, h('input', { type: 'text', 'data-e': 'note', maxlength: '300', value: x.note, 'aria-label': 'Note for ' + x.name }))))))),
        h('datalist', { id: 'rec-labels' }, tl.recommended.map((n) => h('option', { value: n }))));
    }
    const form = h('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const inputs = {}; for (const d of t.inputs) inputs[d.key] = f['i-' + d.key];
      const labelPlan = {
        removed: [...labelBox.querySelectorAll('input[data-base]')].filter((x) => !x.checked).map((x) => x.dataset.base),
        added: [...addedBox.children].map((r) => Object.fromEntries([...r.querySelectorAll('input[data-k]')].map((x) => [x.dataset.k, x.value]))),
        existing: Object.fromEntries([...tenantBox.querySelectorAll('tr[data-label]')].map((r) => [r.dataset.label, Object.fromEntries([...r.querySelectorAll('[data-e]')].map((x) => [x.dataset.e, x.value]))])),
      };
      try { await api('PATCH', `/api/customers/${id}`, { name: f.name, tier: f.tier, primaryDomain: f.primaryDomain, spoAdminUrl: f.spoAdminUrl, inputs, labelPlan }); custNav(id, 'settings', f.name.trim()); msg.replaceChildren(h('div', { class: 'msg ok' }, 'Saved.')); } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } },
      h('h3', null, 'Tenant'),
      h('label', { for: 's-name' }, 'Customer display name'), h('input', { id: 's-name', name: 'name', type: 'text', required: '', maxlength: '120', value: c.name || '' }),
      h('label', { for: 's-dom' }, 'Primary domain'), h('input', { id: 's-dom', name: 'primaryDomain', type: 'text', value: c.primaryDomain || '', placeholder: 'contoso.com' }),
      h('label', { for: 's-spo' }, 'SharePoint admin URL (filled from the domain when blank)'), h('input', { id: 's-spo', name: 'spoAdminUrl', type: 'url', value: c.spoAdminUrl || '', placeholder: 'https://contoso-admin.sharepoint.com' }),
      h('label', { for: 's-tier' }, 'Baseline tier'),
      h('select', { id: 's-tier', name: 'tier' }, t.tiers.map((x) => h('option', { value: x.id, selected: x.id === (c.tier || 'standard') ? '' : false }, x.label))),
      h('p', { class: 'small muted' }, t.tiers.map((x) => `${x.label}: ${x.bestFor}`).join(' ')),
      h('h3', null, 'Label set for this customer'),
      h('p', { class: 'small muted' }, 'The baseline label set is the starting point. Untick a label to leave it out of this customer\'s recommendation, and add customer-specific labels below. The Baseline Catalog report reflects these choices.'),
      labelBox, addedBox,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'alt', onclick: () => addRow() }, 'Add a label')),
      h('h3', null, 'Labels found in this tenant'),
      h('p', { class: 'small muted' }, 'Listed from the imported collection. Choose what happens to each existing label so the Environment Review shows what exists against what is recommended. Unset labels appear as To review.'),
      tenantBox,
      h('h3', null, 'Customer inputs'),
      t.inputs.map((d) => [h('label', { for: 'i-' + d.key }, d.label), d.type === 'list'
        ? h('textarea', { id: 'i-' + d.key, name: 'i-' + d.key, rows: '3' }, (inp[d.key] || []).join('\n'))
        : h('input', { id: 'i-' + d.key, name: 'i-' + d.key, type: d.type === 'number' ? 'number' : 'text', value: inp[d.key] != null ? inp[d.key] : '' })]),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save settings')));
    const rmMsg = h('div');
    const rmIn = h('input', { type: 'text', id: 'rm-confirm', autocomplete: 'off', placeholder: 'REMOVE' });
    const rmBtn = h('button', { type: 'button', class: 'danger', disabled: '', onclick: async () => {
      try { await api('DELETE', `/api/customers/${id}`, { confirm: rmIn.value }); location.hash = '#/'; } catch (e) { rmMsg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    } }, 'Remove customer and all data');
    rmIn.addEventListener('input', () => { rmBtn.disabled = rmIn.value !== 'REMOVE'; });
    const danger = h('div', { class: 'card danger-zone' }, h('h3', null, 'Remove customer'),
      h('p', null, `This permanently deletes ${c.name} from the application: the customer record, every imported package, the baseline and the assessment history. It cannot be undone. Reports you already downloaded are not affected.`),
      h('label', { for: 'rm-confirm' }, 'Type REMOVE to confirm'), rmIn, h('div', { class: 'row' }, rmBtn), rmMsg);
    setView(h('h2', null, 'Settings'), form, msg, danger);
  }

  let poll = null;
  async function connectCard(id) {
    const o = await api('GET', `/api/customers/${id}/onboarding`);
    const err = new URLSearchParams((location.hash.split('?')[1] || '')).get('error');
    const body = [];
    if (err) body.push(h('div', { class: 'msg bad' }, err));
    if (!o.configured) body.push(h('p', { class: 'muted' }, 'Tenant connection is not set up on this server yet (collector app ID and public URL are not configured).'));
    else {
      body.push(h('p', null, 'Connect the customer tenant once so collection runs without repeated sign-ins. The customer Global Administrator approves read-only access, then runs a short script that gives the ECI collector app read-only roles. Nothing in the customer tenant is changed except that role assignment, and the customer can revoke it at any time.'));
      if (!o.consent) body.push(h('div', { class: 'card' }, h('h3', null, 'Before the first collection: get the customer\'s consent'),
        h('p', null, 'This customer has no data yet and has not approved access. Agree the following with the customer before sending the link:'),
        h('ul', null,
          h('li', null, 'Who: the customer Global Administrator (or Privileged Role Administrator) must approve and run the script. Confirm who that is and book a time with them.'),
          h('li', null, 'What is read: configuration only - labels, DLP, retention, sharing and access settings, and audit and activity summaries. No file or mail content is read, and no setting is changed.'),
          h('li', null, 'What is granted: the read-only roles listed below, assigned to the ECI collector app. Access can be removed at any time by deleting the role assignments or the enterprise application.'),
          h('li', null, 'What is stored: the exports are kept in the ECI platform for this customer only, are visible to the ECI account team, and are deleted when the customer is removed.'),
          h('li', null, 'Get written confirmation (email is enough) that the customer agrees to the review before you send the consent link.'),
          h('li', null, 'Also collect the customer SharePoint admin URL (Settings) so SharePoint settings can be collected.'))));
      body.push(h('ol', null,
        h('li', null, 'Send or open this consent link as the customer Global Administrator: ', h('a', { href: o.consentUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Approve read-only access'), o.consent ? h('b', null, ` Approved ${when(o.consent.consentedAt)}.`) : null),
        h('li', null, `Run this once as the customer Global Administrator (grants: ${o.roles.join(', ')}):`,
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'alt', onclick: async (ev) => {
            const b = ev.target;
            try { await navigator.clipboard.writeText(o.roleScript); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed: select the text instead'; }
            setTimeout(() => { b.textContent = 'Copy script'; }, 2500);
          } }, 'Copy script')),
          h('pre', { class: 'log', tabindex: '0' }, o.roleScript))));
      const copy = (txt, label) => h('button', { type: 'button', class: 'alt', onclick: async (ev) => {
        const b = ev.target;
        try { await navigator.clipboard.writeText(txt); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed: select the text instead'; }
        setTimeout(() => { b.textContent = label; }, 2500);
      } }, label);
      const idIn = h('input', { type: 'text', placeholder: 'Application (client) ID from the customer', value: o.ownApp.appId || '', size: 40 });
      const save = async (appId) => { try { await api('POST', `/api/customers/${id}/collector-app`, { appId }); } catch (e) { alert(e.message); return; } route(); };
      body.push(h('details', { class: 'card', open: o.ownApp.appId ? '' : null }, h('summary', null, h('b', null, 'Alternative: the customer creates their own app registration'), o.ownApp.appId ? ' - connected' : ''),
        h('p', null, 'Use this when the customer prefers to own the app registration instead of approving the shared ECI app. Their Global Administrator runs a script that creates the app with the same read-only permissions and uploads the ECI public certificate (no secret is exchanged). They send back the tenant ID, application (client) ID, primary domain and SharePoint admin URL. Enter the client ID below and set the domain and SharePoint admin URL in Settings.'),
        o.ownApp.available ? h('div', { class: 'row' }, copy(o.ownApp.email, 'Copy email to customer'), copy(o.ownApp.script, 'Copy script only')) : h('p', { class: 'muted' }, 'The ECI public certificate is not available on this server, so the script cannot be generated.'),
        h('div', { class: 'row' }, idIn, h('button', { type: 'button', onclick: () => save(idIn.value.trim()) }, o.ownApp.appId ? 'Update client ID' : 'Connect customer app'),
          o.ownApp.appId ? h('button', { type: 'button', class: 'alt', onclick: () => { if (confirm('Go back to the shared ECI app for this customer?')) save(null); } }, 'Disconnect') : null),
        o.ownApp.appId ? h('p', { class: 'small' }, `Collections for this customer sign in with the customer's own app (${o.ownApp.appId}), connected ${when(o.ownApp.connectedAt)}.`) : null));
    }
    return h('details', { class: 'card', open: (err || !o.consent) ? '' : null }, h('summary', null, h('b', null, 'Connect tenant (no repeated sign-ins)'), o.consent ? ' - consent recorded' : ''), ...body);
  }
  async function collect(id, openRequests) {
    clearInterval(poll);
    const [{ customer: c }, past] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', `/api/customers/${id}/jobs`)]);
    custNav(id, 'collect', c.name);
    const log = h('pre', { class: 'log', tabindex: '0', 'aria-label': 'Run output' });
    const status = h('div'); const sign = h('div'); const out = h('div');
    const WL = ['Graph', 'Exchange', 'SharePoint', 'Purview'];
    const { hosted } = await api('GET', '/api/config');
    const onb = await api('GET', `/api/customers/${id}/onboarding`);
    const form = h('form', { class: 'card' },
      onb.appOnlyReady ? (hosted ? h('p', { class: 'small' }, 'Collection uses the connected tenant: no sign-in is needed. SharePoint tenant settings are collected the same way.') : h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'appOnly', checked: '' }), ' Use the connected tenant (no sign-in)')) : h('p', { class: 'small muted' }, 'Collection needs the tenant connected first. Missing: ' + (onb.missing.length ? onb.missing.join(', ') : 'a collector certificate on the server') + '.'),
      hosted ? null : h('label', { for: 'r-mode' }, 'Sign-in method'),
      hosted ? null : h('select', { id: 'r-mode', name: 'signIn' }, [['browser', 'Browser window'], ['wam', 'Windows account prompt']].map(([v, t]) => h('option', { value: v }, t))),
      hosted ? null : h('label', { for: 'r-upn' }, 'Account to sign in with (optional)'), hosted ? null : h('input', { id: 'r-upn', name: 'upn', type: 'text', placeholder: 'admin@customer.com' }),
      h('label', { for: 'r-spo' }, 'SharePoint admin URL'), h('input', { id: 'r-spo', name: 'spoUrl', type: 'url', value: c.spoAdminUrl || '', placeholder: 'https://contoso-admin.sharepoint.com' }),
      h('fieldset', null, h('legend', null, 'Areas to include'), WL.map((w) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'w-' + w, checked: '' }), ` ${w}`))),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'probe' }), ' Access check: also probe each command (slower, more accurate)'),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'activityExplorer', checked: '' }), ' Collection: include Activity Explorer (last 7 days)'),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: (e) => go('access') }, 'Run access check'),
        h('button', { type: 'button', class: 'alt', onclick: (e) => go('collect') }, 'Run collection and import'),
        h('button', { type: 'button', class: 'alt', title: 'Collects only what this account can read; skips Graph, SharePoint admin and restricted Exchange areas', onclick: (e) => go('scoped') }, 'Run access-scoped collection')),
      h('p', { class: 'small muted' }, 'Runs the read-only toolkit scripts ' + (hosted ? 'on the platform server using the connected tenant.' : 'on this computer, signed in as you.') + ' Nothing is changed in the tenant. Collected data is imported into this customer automatically.'));
    const fd = () => { const f = Object.fromEntries(new FormData(form)); const w = WL.filter((x) => f['w-' + x]); return { signIn: hosted ? 'devicecode' : f.signIn, upn: f.upn || undefined, spoUrl: f.spoUrl || undefined, workloads: w, appOnly: hosted ? true : !!f.appOnly, probe: !!f.probe, activityExplorer: !!f.activityExplorer }; };
    let jobId = null, seen = 0;
    const tick = async () => {
      let j; try { j = await api('GET', `/api/jobs/${jobId}?since=${seen}`); } catch (e) { clearInterval(poll); status.replaceChildren(h('div', { class: 'msg bad' }, e.message)); return; }
      const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
      for (const l of j.lines) log.append(h('div', { class: l.s }, l.text));
      seen = j.total; if (stick) log.scrollTop = log.scrollHeight;
      status.replaceChildren(h('div', { class: `msg ${j.status === 'succeeded' ? 'ok' : j.status === 'running' ? '' : j.status === 'partial' ? 'warn' : 'bad'}` }, `${j.title}: ${j.status === 'partial' ? 'completed with gaps' : j.status}`, j.status === 'running' ? h('button', { type: 'button', class: 'alt', onclick: () => cancelRun(jobId) }, 'Cancel') : null));
      sign.replaceChildren(...(j.signIn ? [h('div', { class: 'msg' }, 'Sign in at ', h('a', { href: j.signIn.url, target: '_blank', rel: 'noopener noreferrer' }, j.signIn.url), ' and enter code ', h('b', null, j.signIn.code))] : []));
      if (j.status !== 'running') {
        clearInterval(poll);
        if (j.kind === 'access') showAccess();
        if (j.imported) out.replaceChildren(...j.imported.map((x) => h('div', { class: `msg ${x.ok ? 'ok' : 'bad'}` }, x.ok ? `${x.area}: imported ${x.datasets} data sets.` : `${x.area}: ${x.errors.join(' ')}`)), h('a', { href: `#/c/${id}/assessment` }, 'View baseline assessment'));
      }
    };
    const accessBox = h('div');
    const showAccess = async () => {
      const a = await api('GET', `/api/customers/${id}/access`);
      if (!a) return accessBox.replaceChildren(h('p', { class: 'muted' }, 'No access check has been run for this customer yet.'));
      const s = a.summary || {};
      accessBox.replaceChildren(
        h('p', { class: 'small muted' }, `Last run ${when(a.runAt)} as ${a.account || 'unknown account'}. ${a.ready} of ${a.total} checks are ready${s.Partial ? `, ${s.Partial} partial` : ''}${s.NotAvailable ? `, ${s.NotAvailable} not available` : ''}.${a.directoryRoles.length ? ` Directory roles: ${a.directoryRoles.join(', ')}.` : ''}`),
        a.gaps.length ? h('div', null, a.gaps.map((g) => h('details', { class: 'card', open: '' }, h('summary', null, h('b', null, `Request from: ${g.role}`), ` (${g.checks.length} checks)`),
          h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Check', 'Service', 'Status', 'Reason'].map((x) => h('th', null, x)))), h('tbody', null, g.checks.map((k) => h('tr', null, h('td', null, k.title), h('td', null, k.workload), h('td', null, k.status), h('td', null, k.reason)))))))),
          h('a', { class: 'btn', href: `#/c/${id}/collect/requests` }, 'Create request packages for these gaps')) : h('div', { class: 'msg ok' }, 'This account can collect everything checked.'));
    };
    showAccess();
    // Re-attaches the log, sign-in code and Cancel button to a run, e.g. after navigating away and back.
    const attach = async (jid) => {
      log.replaceChildren(); out.replaceChildren(); sign.replaceChildren(); seen = 0; clearInterval(poll);
      jobId = jid; await tick(); poll = setInterval(tick, 1500);
    };
    const cancelRun = async (jid) => {
      try { await api('POST', `/api/jobs/${jid}/cancel`); } catch (e) { status.replaceChildren(h('div', { class: 'msg bad' }, e.message)); return; }
      status.replaceChildren(h('div', { class: 'msg' }, 'Cancelling...'));
      setTimeout(() => collect(id), 1500);
    };
    const go = async (kind) => {
      try { const j = await api('POST', `/api/customers/${id}/run`, { kind, ...fd() }); await attach(j.id); }
      catch (e) {
        const b = e.data && e.data.job;
        status.replaceChildren(h('div', { class: 'msg bad' }, e.message, b ? h('div', { class: 'row' },
          b.customerId === id ? h('button', { type: 'button', class: 'alt', onclick: () => attach(b.id) }, 'Show that run') : h('a', { class: 'btn alt', href: `#/c/${b.customerId}/collect` }, `Open ${b.customerName}`),
          h('button', { type: 'button', class: 'alt', onclick: () => cancelRun(b.id) }, 'Cancel that run')) : null));
      }
    };
    setView(h('h2', null, 'Access check and collection'),
      h('p', { class: 'muted' }, 'Run the access check first to see which areas this account can collect, then run the collection. Each run is imported into this customer so later runs can be compared. To collect from a different engineer, use Collection and imports.'),
      await connectCard(id),
      h('div', { class: 'card' }, h('h3', null, 'SharePoint full collection'),
        h('p', null, 'The main SharePoint collection reads the tenant\'s Data access governance Site permissions report. For folder and file level detail on broken permission inheritance, download this script and run it from a computer with PnP.PowerShell. It is read-only and uses an app registration with SharePoint read access (the customer-owned app script above grants it).'),
        h('p', { class: 'muted' }, 'Run: .\\Invoke-SharePointFullScan.ps1 -Interactive (or -Tenant with -CertificateThumbprint). Then upload the JSON it writes under Collection and imports. Use -SiteUrl or -MaxSites to limit large tenants.'),
        h('a', { class: 'btn', href: `/api/customers/${id}/sharepoint-full-scan.ps1?token=${encodeURIComponent(token())}` }, 'Download SharePoint full collection script')),
      form, status, sign, log, out,
      h('h3', null, 'Access check results'), accessBox,
      h('details', { id: 'request-packages', class: 'card', open: openRequests ? '' : null }, h('summary', null, h('b', null, 'Request packages for an engineer with the right access')), await requestsPanel(id)),
      h('h3', null, 'Runs since the server started'),
      past.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Run', 'Started', 'Result'].map((x) => h('th', null, x)))), h('tbody', null, past.map((p) => h('tr', null, h('td', null, p.title), h('td', null, when(p.startedAt)),
        h('td', null, p.status, ' ', h('button', { type: 'button', class: 'alt', onclick: () => attach(p.id) }, p.status === 'running' ? 'Show' : 'Show log'),
          p.status === 'running' ? h('button', { type: 'button', class: 'alt', onclick: () => cancelRun(p.id) }, 'Cancel') : null)))))) : h('p', { class: 'muted' }, 'None yet.'));
    if (openRequests) document.getElementById('request-packages').scrollIntoView();
    const live = past.find((p) => p.status === 'running');
    if (live) attach(live.id);
  }

  // Request packages: another way to run the collection, shown on the collection page.
  async function requestsPanel(id) {
    const [{ customer: c, snapshot: snap }, cat, list] = await Promise.all([api('GET', `/api/customers/${id}`), api('GET', '/api/access-catalog'), api('GET', `/api/customers/${id}/requests`)]);
    const msg = h('div'); const listBox = h('div');
    const src = h('select', { id: 'q-src' }, [['bundles', 'By role (recommended)'], ['preflight', 'Roles with gaps from the latest access check'], ['all', 'Everything requestable'], ['checks', 'Specific checks']].map(([v, t]) => h('option', { value: v }, t)));
    const bundles = h('fieldset', null, h('legend', null, 'Roles'), cat.roleBundles.map((b) => h('label', { class: 'chk', title: b.explanation }, h('input', { type: 'checkbox', name: 'b-' + b.id }), ` ${b.title}`)));
    const checks = h('fieldset', null, h('legend', null, 'Checks'), h('div', { class: 'scroll' }, cat.checks.map((k) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'k-' + k.id }), ` ${k.area}: ${k.title}`))));
    const form = h('form', { class: 'card' },
      h('label', { for: 'q-src' }, 'What to request'), src, bundles, checks,
      h('label', { for: 'q-by' }, 'Requested by'), h('input', { id: 'q-by', name: 'requestedBy', type: 'text', placeholder: 'Kevin McKinnerney, Microsoft Purview Principal Consultant, ECI' }),
      h('label', { for: 'q-ret' }, 'Return instructions'), h('input', { id: 'q-ret', name: 'returnInstructions', type: 'text', placeholder: 'How the customer should send the zip back' }),
      h('label', { for: 'q-upn' }, 'Administrator sign-in name (optional, shown in the README run command)'), h('input', { id: 'q-upn', name: 'adminUpn', type: 'email', placeholder: 'admin@customer.com' }),
      h('label', { for: 'q-spo' }, 'SharePoint admin URL (from the customer record; edit if needed)'), h('input', { id: 'q-spo', name: 'spoUrl', type: 'url', value: c.spoAdminUrl || '', placeholder: 'https://contoso-admin.sharepoint.com' }),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'combined', checked: '' }), ' One combined package (a single script covering every selected role, for an administrator who holds several roles)'),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'includeOptional' }), ' Include optional checks'),
      h('button', { type: 'button', onclick: () => go() }, 'Create request package'));
    // Areas with no good data, each mapped to the role package that collects it.
    const bundleTitle = new Map(cat.roleBundles.map((b) => [b.id, b.title]));
    const missing = Object.values(snap.areas).filter((a) => a.state === 'missing' || a.state === 'failed' || a.state === 'partial').map((a) => {
      const ck = cat.checks.filter((k) => k.area === a.id && k.requestable);
      return { a, ck, roles: [...new Set(ck.map((k) => bundleTitle.get(k.bundle)))] };
    }).filter((m) => m.ck.length);
    const STATE = { missing: 'Not collected', failed: 'Collection failed', partial: 'Partly collected' };
    const missBox = missing.length ? h('div', { class: 'card' }, h('h3', null, 'Missing data, by area'),
      h('p', { class: 'small muted' }, 'Each area below has no complete data yet. Create the package for the role shown, send it to an administrator who holds that role, then import the zip they return. The package collects only that area.'),
      h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Area', 'Status', 'Role that can collect it', ''].map((x) => h('th', null, x)))),
        h('tbody', null, missing.map((m) => h('tr', null, h('td', null, m.a.label), h('td', null, STATE[m.a.state]), h('td', null, m.roles.join(', ')),
          h('td', null, h('button', { type: 'button', class: 'alt', onclick: () => go({ source: 'checks', checks: m.ck.map((k) => k.id), combined: false }) }, 'Create package'))))))),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => go({ source: 'checks', checks: missing.flatMap((m) => m.ck.map((k) => k.id)), combined: true }) }, 'One combined package for all missing areas')))
      : h('div', { class: 'msg ok' }, 'Every area has data. Request packages are only needed to refresh it.');
    const sync = () => { bundles.hidden = src.value !== 'bundles'; checks.hidden = src.value !== 'checks'; };
    src.addEventListener('change', sync); sync();
    const dl = (n) => `/api/customers/${id}/requests/${encodeURIComponent(n)}.zip?token=${encodeURIComponent(token())}`;
    const render = (rows) => listBox.replaceChildren(rows.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Package', 'Role', 'Script SHA-256', 'Created', ''].map((x) => h('th', null, x)))),
      h('tbody', null, rows.map((q) => h('tr', null, h('td', null, q.name), h('td', null, q.role), h('td', null, h('code', { class: 'small' }, q.sha256.slice(0, 16))), h('td', null, when(q.createdAt)), h('td', null, h('a', { class: 'btn', href: dl(q.name), download: '' }, 'Download zip'))))))) : h('p', { class: 'muted' }, 'No request packages yet.'));
    render(list);
    const go = async (override) => {
      const f = Object.fromEntries(new FormData(form));
      const body = { kind: 'requests', source: src.value, requestedBy: f.requestedBy || undefined, returnInstructions: f.returnInstructions || undefined, includeOptional: !!f.includeOptional, combined: !!f.combined, adminUpn: f.adminUpn || undefined, spoUrl: f.spoUrl || undefined,
        bundles: cat.roleBundles.filter((b) => f['b-' + b.id]).map((b) => b.id), checks: cat.checks.filter((k) => f['k-' + k.id]).map((k) => k.id), ...override };
      try {
        const j = await api('POST', `/api/customers/${id}/run`, body);
        msg.replaceChildren(h('div', { class: 'msg' }, 'Creating the request package...'));
        const wait = async () => {
          const s = await api('GET', `/api/jobs/${j.id}?since=0`);
          if (s.status === 'running') return setTimeout(wait, 800);
          if (s.status === 'succeeded') msg.replaceChildren(h('div', { class: 'msg ok' }, 'Request package created.'));
          else msg.replaceChildren(h('div', { class: 'msg bad' }, 'The request package could not be created.'), h('pre', { class: 'log' }, s.lines.map((l) => l.text).join('\n')));
          render(await api('GET', `/api/customers/${id}/requests`));
        };
        wait();
      } catch (e) { msg.replaceChildren(h('div', { class: 'msg bad' }, e.message)); }
    };
    return h('div', null,
      h('p', { class: 'muted' }, 'Build a read-only request package for an engineer who has the access this computer does not. The package contains a script that only reads settings and writes the results to a zip file. Send them the zip, then import what they return on Collection and imports.'),
      missBox, h('h4', null, 'Create a package'), form, msg, h('h4', null, 'Request packages for this customer'), listBox);
  }

  async function route() {
    clearInterval(poll);
    try { CUSTS = await api('GET', '/api/customers?brief=1'); } catch { /* keep the last list */ }
    const p = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
    try {
      if (p[0] === 'c' && p[1]) {
        if (ROLE === 'viewer') {
          const v = await api('GET', `/api/customers/${p[1]}`);
          if (v.customer.requested && Object.values(v.snapshot.areas).every((a) => a.state === 'missing')) return await pendingPage(v.customer);
        }
        if (ROLE === 'viewer' && ['collect', 'imports', 'settings', 'requests'].includes(p[2])) { location.hash = `#/c/${p[1]}/assessment`; return; }
        if (p[2] === 'collect') return await collect(p[1], p[3] === 'requests');
        if (p[2] === 'assessment') return await assessment(p[1]);
    if (p[2] === 'findings') return await findingsView(p[1]);
        if (p[2] === 'reports') return await reports(p[1]);
        if (p[2] === 'requests') { location.hash = `#/c/${p[1]}/collect/requests`; return; }
        if (p[2] === 'settings') return await settings(p[1]);
        if (p[2] === 'licensing') return await licensingView(p[1]);
        if (p[2] === 'imports') return await imports(p[1]);
        return await overview(p[1]);
      }
      if (p[0] === 'request' && ROLE === 'viewer') return await customerRequestPage();
      if (p[0] === 'recipients' && ROLE !== 'viewer') return await recipientsPage();
      if (p[0] === 'new' && ROLE !== 'viewer') return await newCustomer();
      if (ROLE === 'viewer') return await welcome();
      await portfolio();
    } catch (e) { fail(e); }
  }
  addEventListener('hashchange', route);
  api('GET', '/api/config').then(({ hosted, role, demo, version }) => {
    DEMO = Boolean(demo);
    const ver = document.getElementById('ver');
    if (ver && version) ver.textContent = 'v' + version;
    if (DEMO) document.title = 'ECI Purview review (demo)';
    if (role) { REAL_ROLE = role; ROLE = role === 'consultant' && localStorage.getItem('viewAs') === 'team' ? 'viewer' : role; }
    const m = document.getElementById('meta');
    if (m && DEMO) m.textContent = 'Demo: fictitious customers and sample data. Read-only.';
    else if (m && hosted) m.textContent = ROLE === 'viewer' ? 'Account team view: read-only.' : 'Shared with signed-in ECI consultants.';
  }).catch(() => {}).then(route);
})();
