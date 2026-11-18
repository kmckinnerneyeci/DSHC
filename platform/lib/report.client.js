(function () {
  var D = JSON.parse(document.getElementById('report-data').textContent);
  var M = D.m, F = D.f;
  var vt = M.tierId;
  var RANK = {};
  M.tiers.forEach(function (t) { RANK[t.id] = t.rank; });

  function el(t, a, txt) {
    var e = document.createElement(t);
    if (a) for (var k in a) e.setAttribute(k, a[k]);
    if (txt != null) e.textContent = txt;
    return e;
  }
  function byId(i) { return document.getElementById(i); }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function add(p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.appendChild(arguments[i]); return p; }
  function minRank(t) { return /all/i.test(t) ? 1 : /standard/i.test(t) ? 2 : /advanced/i.test(t) ? 3 : 4; }

  var LABEL = { pass: 'Aligned', fail: 'Gap', warn: 'Improve', unknown: 'Not assessed', accepted: 'Risk accepted', beyond: 'Higher level', resolved: 'Resolved', improved: 'Improved', regressed: 'Regressed', 'new': 'New', open: 'Still open', stable: 'No change', unassessed: 'Not assessed' };
  var TONE = { 'In place': 'ok', Active: 'ok', pass: 'ok', resolved: 'ok', improved: 'ok', Missing: 'bad', 'Not found': 'bad', fail: 'bad', Disabled: 'bad', regressed: 'bad', High: 'bad', 'Simulation only': 'warn', warn: 'warn', Medium: 'warn', 'new': 'warn' };
  function chip(s, text) { return el('span', { 'class': 'chip ' + (TONE[s] || '') }, text || LABEL[s] || s); }

  function table(head, rows, hlCol) {
    var t = el('table'), th = el('thead'), tr = el('tr');
    head.forEach(function (h, i) { var c = el('th', null, h); if (i === hlCol) c.className = 'hl'; tr.appendChild(c); });
    th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    rows.forEach(function (r) {
      var row = el('tr');
      r.forEach(function (c, i) {
        var td = el('td');
        if (c && c.nodeType) td.appendChild(c); else td.textContent = c == null ? '' : String(c);
        if (i === hlCol) td.className = 'hl';
        row.appendChild(td);
      });
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return add(el('div', { 'class': 'tablewrap' }), t);
  }

  // Expandable card: o = {cls, id, title, one, chips[], rows[[k, v]], links[], off}
  function xcard(o) {
    var c = el('div', { 'class': 'fcard ' + (o.cls || '') + (o.off ? ' off' : ''), 'data-open': 'false' });
    var h = el('button', { type: 'button', 'class': 'fhead', 'aria-expanded': 'false' });
    if (o.id) h.appendChild(el('div', { 'class': 'id' }, o.id));
    h.appendChild(el('div', { 'class': 'ttl' }, o.title));
    if (o.one) h.appendChild(el('div', { 'class': 'one' }, o.one));
    var cs = el('div'); (o.chips || []).forEach(function (x) { if (x) cs.appendChild(x); }); h.appendChild(cs);
    var b = el('div', { 'class': 'fbody' }), dl = el('dl');
    (o.rows || []).forEach(function (r) {
      if (r[1] == null || r[1] === '') return;
      dl.appendChild(el('dt', null, r[0]));
      var dd = el('dd'); if (r[1].nodeType) dd.appendChild(r[1]); else dd.textContent = r[1];
      dl.appendChild(dd);
    });
    var links = (o.links || []).filter(function (l) { return l && /^https:\/\//.test(l.url || ''); });
    if (links.length) {
      var dd2 = el('dd');
      links.forEach(function (l, i) { if (i) dd2.appendChild(document.createTextNode(' | ')); dd2.appendChild(el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.title || l.url)); });
      dl.appendChild(el('dt', null, 'Microsoft Learn')); dl.appendChild(dd2);
    }
    b.appendChild(dl); c.appendChild(h); c.appendChild(b);
    h.addEventListener('click', function () {
      var open = c.getAttribute('data-open') !== 'true';
      c.setAttribute('data-open', open ? 'true' : 'false'); h.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    return c;
  }
  function expandAll(root, open) {
    Array.prototype.forEach.call(root.querySelectorAll('.fcard'), function (c) {
      c.setAttribute('data-open', open ? 'true' : 'false');
      c.firstChild.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  function expandBar(root) {
    var d = el('div', { 'class': 'tools' });
    var a = el('button', { type: 'button', 'class': 'btn ghost' }, 'Expand all');
    var b = el('button', { type: 'button', 'class': 'btn ghost' }, 'Collapse all');
    a.addEventListener('click', function () { expandAll(root, true); });
    b.addEventListener('click', function () { expandAll(root, false); });
    return add(d, a, b);
  }
  function kpi(v, l, sub, tone) {
    var d = el('div', { 'class': 'kpi ' + (tone || '') });
    add(d, el('b', null, String(v)), el('div', null, l), el('small', null, sub || ''));
    return d;
  }
  function stc(s) { return 'st-' + String(s).replace(/ /g, '-'); }
  function p(text, cls) { return el('p', cls ? { 'class': cls } : null, text); }

  function findingCard(f, extra) {
    return xcard({
      cls: 'sev-' + f.severity, id: f.id, title: f.title,
      one: f.status === 'pass' ? f.detail : (f.recommendation || f.detail),
      chips: [chip(f.severity, f.severity + ' priority'), chip(f.status), f.change ? chip(f.change) : null, el('span', { 'class': 'chip' }, f.topic)],
      rows: [['What was found', f.detail], ['Why it matters', f.why], ['Recommendation', f.recommendation], ['Where to act', f.where],
        ['Risk accepted', f.acceptedRisk ? f.acceptedRisk.reason + ' (' + f.acceptedRisk.at.slice(0, 10) + (f.acceptedRisk.by ? ', ' + f.acceptedRisk.by : '') + ')' : null],
        ['Since the last assessment', f.change ? LABEL[f.change] : null], ['Since the agreed baseline', f.sinceBaseline && f.sinceBaseline !== 'unassessed' ? LABEL[f.sinceBaseline] : null],
        ['Baseline level', f.tier]].concat(extra || []),
      links: f.learn,
    });
  }

  // ---------- Summary ----------
  function trendSvg(trend) {
    var pts = trend.filter(function (t) { return t.score != null; });
    if (pts.length < 2) return p('A trend line appears once at least two assessment points have been saved. Points are saved automatically after each import.', 'sub');
    var w = 640, h = 110, pad = 14, ns = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('viewBox', '0 0 ' + w + ' ' + h); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Alignment score over time');
    s.style.cssText = 'width:100%;max-width:' + w + 'px;background:var(--card);border:1px solid var(--line);border-radius:10px';
    function X(i) { return pad + i * (w - 2 * pad) / (pts.length - 1); }
    function Y(v) { return h - pad - (h - 2 * pad) * v / 100; }
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', pts.map(function (q, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(q.score).toFixed(1); }).join(' '));
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'var(--muted)'); path.setAttribute('stroke-width', '2.5'); s.appendChild(path);
    pts.forEach(function (q, i) {
      var c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', X(i)); c.setAttribute('cy', Y(q.score)); c.setAttribute('r', 4); c.setAttribute('fill', 'var(--accent)');
      var t = document.createElementNS(ns, 'title'); t.textContent = q.at.slice(0, 10) + ': ' + q.score + '%'; c.appendChild(t); s.appendChild(c);
    });
    return s;
  }
  function postureTiles() {
    var g = el('div', { 'class': 'areas' }), sevRank = { High: 0, Medium: 1, Low: 2 };
    M.topics.forEach(function (t) {
      var rows = F.findings.filter(function (f) { return f.topic === t.topic; });
      var open = rows.filter(function (f) { return f.status === 'fail' || f.status === 'warn'; });
      var passed = rows.filter(function (f) { return f.status === 'pass'; }).length;
      var high = open.some(function (f) { return f.severity === 'High'; });
      var tone = !rows.length || (!open.length && !passed) ? 'na' : high ? 'risk' : open.length ? 'part' : 'ok';
      var label = { na: 'Not assessed', risk: 'At risk', part: 'Partially in place', ok: 'In place' }[tone];
      open.sort(function (x, y) { return sevRank[x.severity] - sevRank[y.severity]; });
      var fact = open.length ? (open[0].detail || open[0].title) : passed ? passed + ' of ' + rows.length + ' checks aligned.' : 'Needs data that was not collected.';
      var c = el('button', { type: 'button', 'class': 'area b-' + tone, 'aria-label': 'Show ' + t.topic + ' findings' });
      add(c, el('div', { 'class': 'an' }, t.topic), el('span', { 'class': 'st s-' + tone }, label), el('div', { 'class': 'ad' }, fact),
        el('div', { 'class': 'ad' }, open.length ? open.length + ' to address, ' + passed + ' of ' + rows.length + ' aligned' : 'No actions identified'));
      c.addEventListener('click', function () { fs.area = t.topic; fs.st = 'All'; fs.sev = 'All'; fs.q = ''; fs.chg = 'All'; renderFindings(); var tb = document.querySelector('[data-tab=findings]'); if (tb) tb.click(); });
      g.appendChild(c);
    });
    return g;
  }
  function areaBars() {
    var g = el('div', { 'class': 'grid' });
    M.topics.forEach(function (t) {
      var c = el('button', { type: 'button', 'class': 'card areatile', 'aria-label': 'Show ' + t.topic + ' findings' });
      if (F) c.addEventListener('click', function () { fs.area = t.topic; fs.st = 'All'; fs.sev = 'All'; fs.q = ''; fs.chg = 'All'; renderFindings(); var tb = document.querySelector('[data-tab=findings]'); if (tb) tb.click(); });
      var pct = t.total ? Math.round(100 * t.pass / t.total) : 0;
      add(c, el('b', null, t.topic), p(t.total ? t.pass + ' of ' + t.total + ' checks aligned' + (t.unknown ? ', ' + t.unknown + ' not assessed' : '') : 'No checks at this level', 'sub'));
      var b = el('div', { 'class': 'bar' }); var i = el('i'); i.style.width = pct + '%'; b.appendChild(i); c.appendChild(b);
      c.appendChild(chip(t.rating, { pass: 'Aligned', warn: 'Improve', fail: 'Gap', unknown: 'Not assessed' }[t.rating] || t.rating));
      g.appendChild(c);
    });
    return g;
  }
  function renderSummary() {
    var s = clear(byId('p-summary'));
    var delta = F.previous && F.previous.score != null && F.summary.score != null ? F.summary.score - F.previous.score : null;
    add(s, el('h2', null, 'Summary'));
    add(s, p('This review assesses ' + M.customer + "'s Microsoft Purview configuration at the " + M.tier + ' level of the ECI Purview Baseline Catalog. ' +
      (F.open ? F.open + ' findings need attention, ' + F.bySeverity.High + ' of them high priority.' : 'No gaps were found in the data collected.') + (F.acceptedCount ? ' ' + F.acceptedCount + ' further ' + (F.acceptedCount === 1 ? 'risk has' : 'risks have') + ' been accepted by the customer and ' + (F.acceptedCount === 1 ? 'is' : 'are') + ' listed separately under Remediation plan.' : '') +
      ' Findings cover the checks and the catalog capabilities (labels and the protections that do not depend on a label). Anything that could not be checked is shown as Not assessed rather than assumed.', 'lead'));
    var k = el('div', { 'class': 'kpis' });
    add(k, kpi(F.summary.score == null ? 'n/a' : F.summary.score + '%', 'Alignment score', delta == null ? 'No earlier assessment to compare' : (delta >= 0 ? '+' : '') + delta + ' points since ' + F.previous.at.slice(0, 10), delta != null && delta < 0 ? 'bad' : 'good'),
      kpi(F.bySeverity.High, 'High priority', F.bySeverity.Medium + ' medium, ' + F.bySeverity.Low + ' low', F.bySeverity.High ? 'bad' : 'good'),
      kpi(F.summary.pass, 'In place', F.summary.warn + ' to improve, ' + F.summary.fail + ' gaps', 'good'),
      kpi(F.summary.unknown, 'Not assessed', 'Needs data that was not collected', F.summary.unknown ? 'warn' : ''));
    s.appendChild(k);
    add(s, el('h3', null, 'Alignment over time'), trendSvg(F.trend));
    add(s, box('Posture by area', 'Select an area to see its findings.', postureTiles()));
    var top = F.findings.filter(function (f) { return f.severity === 'High' && (f.status === 'fail' || f.status === 'warn'); }).slice(0, 8);
    if (top.length) {
      var l = el('div', { 'class': 'flist' }); top.forEach(function (f) { l.appendChild(findingCard(f)); });
      add(s, box('Where to start', 'The highest priority items. Select a card for the reason, the recommendation and the Microsoft Learn reference.', l));
    }
    add(s, box('Alignment by area', 'Expand an area to see which checks are aligned and which are not.', areaDetail()));
  }
  function box(title, sub, content) {
    var c = el('div', { 'class': 'card sect' });
    add(c, el('h3', null, title), p(sub, 'sub'), content);
    return c;
  }
  function areaDetail() {
    var w = el('div', { 'class': 'adetail' });
    M.topics.forEach(function (t) {
      var rows = F.findings.filter(function (f) { return f.topic === t.topic && f.kind === 'check'; });
      var caps = F.findings.filter(function (f) { return f.topic === t.topic && f.kind !== 'check'; });
      var d = el('details', { 'class': 'arow' }), sm = el('summary');
      add(sm, el('b', null, t.topic), el('span', { 'class': 'sub' }, t.total ? t.pass + ' of ' + t.total + ' aligned' : 'No checks at this level'), chip(t.rating, { pass: 'Aligned', warn: 'Improve', fail: 'Gap', unknown: 'Not assessed' }[t.rating] || t.rating));
      d.appendChild(sm);
      var ul = el('ul', { 'class': 'alist' });
      var o = { fail: 0, warn: 1, unknown: 2, pass: 3 };
      rows.sort(function (x, y) { return (o[x.status] == null ? 4 : o[x.status]) - (o[y.status] == null ? 4 : o[y.status]); });
      rows.forEach(function (f) { var li = el('li'); add(li, chip(f.status), el('span', null, f.title)); ul.appendChild(li); });
      if (!rows.length) ul.appendChild(el('li', null, 'No checks at this level.'));
      if (caps.length) {
        var capPass = caps.filter(function (f) { return f.status === 'pass'; }).length;
        var cl = el('li'); add(cl, chip(capPass === caps.length ? 'pass' : 'warn', capPass + ' of ' + caps.length), el('span', null, 'Recommended labels and protections in place (see the Findings page for each)'));
        ul.appendChild(cl);
      }
      d.appendChild(ul); w.appendChild(d);
    });
    return w;
  }

  // ---------- Findings ----------
  var fs = { q: '', sev: 'All', st: 'All', area: 'All', chg: 'All' };
  function sel(label, key, opts, after) {
    var l = el('label', null, label + ' '), s = el('select');
    opts.forEach(function (o) { var op = el('option', { value: o[0] }, o[1]); if (o[0] === fs[key]) op.selected = true; s.appendChild(op); });
    s.addEventListener('change', function () { fs[key] = s.value; after(); });
    l.appendChild(s); return l;
  }
  function renderFindings() {
    var s = clear(byId('p-findings'));
    add(s, el('h2', null, 'Findings'), p('Select a finding to see why it matters, the recommended action and the Microsoft Learn reference. High priority means a core protection or evidence source is missing; Medium and Low improve a control that already exists.', 'lead'));
    var tools = el('div', { 'class': 'tools' });
    var q = el('input', { type: 'search', placeholder: 'Search findings', 'aria-label': 'Search findings', value: fs.q });
    q.addEventListener('input', function () { fs.q = q.value; draw(); });
    var areas = [['All', 'All areas']]; M.topics.forEach(function (t) { areas.push([t.topic, t.topic]); });
    var seg = el('div', { 'class': 'seg', role: 'group', 'aria-label': 'Priority' });
    ['All', 'High', 'Medium', 'Low'].forEach(function (v) {
      var b = el('button', { type: 'button', 'aria-pressed': String(fs.sev === v) }, v === 'All' ? 'All priorities' : v);
      b.addEventListener('click', function () { fs.sev = v; Array.prototype.forEach.call(seg.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); }); draw(); });
      seg.appendChild(b);
    });
    add(tools, q, seg,
      sel('Status', 'st', [['open', 'Open (gaps and improve)'], ['fail', 'Gaps'], ['warn', 'Improve'], ['pass', 'In place'], ['unknown', 'Not assessed'], ['accepted', 'Risk accepted'], ['All', 'Everything']], draw),
      sel('Area', 'area', areas, draw),
      sel('Change', 'chg', [['All', 'Any change'], ['new', 'New'], ['regressed', 'Regressed'], ['improved', 'Improved'], ['resolved', 'Resolved'], ['open', 'Still open']], draw));
    s.appendChild(tools);
    var bar = expandBar(s), count = el('span', { 'class': 'sub' }); bar.appendChild(count); s.appendChild(bar);
    var out = el('div'); s.appendChild(out);
    function draw() {
      clear(out);
      var rows = F.findings.filter(function (f) {
        if (fs.sev !== 'All' && f.severity !== fs.sev) return false;
        if (fs.st === 'open' ? !(f.status === 'fail' || f.status === 'warn') : (fs.st !== 'All' && f.status !== fs.st)) return false;
        if (fs.area !== 'All' && f.topic !== fs.area) return false;
        if (fs.chg !== 'All' && f.change !== fs.chg) return false;
        if (fs.q && (f.id + ' ' + f.title + ' ' + f.detail + ' ' + f.recommendation + ' ' + f.topic).toLowerCase().indexOf(fs.q.toLowerCase()) < 0) return false;
        return true;
      });
      count.textContent = rows.length + ' of ' + F.findings.length + ' findings shown';
      if (!rows.length) { out.appendChild(p('No findings match these filters.', 'empty')); return; }
      [['High', 'High priority'], ['Medium', 'Medium priority'], ['Low', 'Low priority'], ['None', 'In place or not assessed']].forEach(function (grp) {
        var sev = grp[0];
        var g = rows.filter(function (f) { return sev === 'None' ? ['High', 'Medium', 'Low'].indexOf(f.severity) < 0 : f.severity === sev; });
        if (!g.length) return;
        out.appendChild(el('div', { 'class': 'parent-group' }, grp[1] + ' (' + g.length + ')'));
        var l = el('div', { 'class': 'flist' }); g.forEach(function (f) { l.appendChild(findingCard(f)); }); out.appendChild(l);
      });
    }
    draw();
  }

  // ---------- Changes ----------
  function renderChanges() {
    var s = clear(byId('p-changes')); add(s, el('h2', null, 'Changes and trend'));
    if (!F.previous) {
      add(s, p('This is the first assessment, so there is nothing to compare with yet. Assessment points are saved automatically after each import, and later reports will show what was resolved, improved, regressed or is new.', 'lead'));
    } else {
      add(s, p('Compared with the assessment saved on ' + F.previous.at.slice(0, 10) + ' (' + F.previous.tier + ' level).', 'lead'));
      var k = el('div', { 'class': 'kpis' });
      add(k, kpi(F.changes.resolved, 'Resolved', 'Gaps now closed', 'good'), kpi(F.changes.improved, 'Improved', 'Moved in the right direction', 'good'),
        kpi(F.changes.regressed, 'Regressed', 'Moved the wrong way', F.changes.regressed ? 'bad' : ''), kpi(F.changes['new'], 'New', 'Not present before', F.changes['new'] ? 'warn' : ''));
      s.appendChild(k);
      [['resolved', 'Resolved'], ['improved', 'Improved'], ['regressed', 'Regressed'], ['new', 'New']].forEach(function (g) {
        var rows = F.findings.filter(function (f) { return f.change === g[0]; });
        if (!rows.length) return;
        add(s, el('h3', null, g[1] + ' (' + rows.length + ')'));
        var l = el('div', { 'class': 'flist' }); rows.forEach(function (f) { l.appendChild(findingCard(f)); }); s.appendChild(l);
      });
      if (F.changes.resolved + F.changes.improved + F.changes.regressed + F.changes['new'] === 0) s.appendChild(p('No findings changed since then.'));
    }
    add(s, el('h3', null, 'Alignment over time'), trendSvg(F.trend));
    if (F.baselineCompared) {
      var rows = F.findings.filter(function (f) { return f.sinceBaseline && f.sinceBaseline !== 'stable' && f.sinceBaseline !== 'unassessed'; });
      add(s, el('h3', null, 'Since the agreed baseline'));
      if (rows.length) { var l = el('div', { 'class': 'flist' }); rows.forEach(function (f) { l.appendChild(findingCard(f)); }); s.appendChild(l); } else s.appendChild(p('Nothing has changed since the baseline was marked.'));
    }
    if (F.trend.length) {
      add(s, el('h3', null, 'Saved assessment points'),
        table(['Date', 'Level', 'Score', 'In place', 'Improve', 'Gaps'], F.trend.slice().reverse().map(function (t) { return [t.at.slice(0, 10), t.tier, t.score == null ? 'n/a' : t.score + '%', t.pass, t.warn, t.fail]; })));
    }
  }

  // ---------- Remediation plan ----------
  function renderPlan() {
    var s = clear(byId('p-plan'));
    add(s, el('h2', null, 'Remediation plan'), p('A suggested order of work. Each policy change follows the rollout stages in this report, with customer approval at each move. Microsoft licensing or usage charges apply to the capabilities involved; see the Licensing page.', 'lead'));
    var open = F.findings.filter(function (f) { return f.status === 'fail' || f.status === 'warn'; });
    var accepted = F.findings.filter(function (f) { return f.status === 'accepted'; });
    if (!open.length) s.appendChild(p('No actions are needed from the collected data.'));
    s.appendChild(expandBar(s));
    var cols = el('div', { 'class': 'cols' });
    [['Now', 'High', 'Address first. These leave a core protection or evidence source missing.'], ['Next', 'Medium', 'Plan into the next phase of work.'], ['Later', 'Low', 'Refinements to controls that already exist.']].forEach(function (g) {
      var rows = open.filter(function (f) { return f.severity === g[1]; });
      var c = el('div'); add(c, el('h3', null, g[0] + ' (' + rows.length + ')'), p(g[2], 'sub'));
      var l = el('div', { 'class': 'flist' });
      rows.forEach(function (f) {
        l.appendChild(xcard({ cls: 'sev-' + f.severity, id: f.id, title: f.recommendation || f.title, chips: [chip(f.status), el('span', { 'class': 'chip' }, f.topic)],
          rows: [['Finding', f.title], ['What was found', f.detail], ['Why it matters', f.why], ['Where to act', f.where]], links: f.learn }));
      });
      if (!rows.length) l.appendChild(p('Nothing in this group.', 'empty'));
      c.appendChild(l); cols.appendChild(c);
    });
    if (open.length) s.appendChild(cols);
    if (accepted.length) {
      add(s, el('h3', null, 'Accepted risks (' + accepted.length + ')'), p('The customer has reviewed these findings and decided to accept the risk. They are not part of the roadmap above and should be revisited at the next review.', 'sub'));
      var al = el('div', { 'class': 'flist' }); accepted.forEach(function (f) { al.appendChild(findingCard(f)); }); s.appendChild(al);
    }
  }

  // ---------- Baseline levels ----------
  function renderLevels() {
    var s = clear(byId('p-levels'));
    add(s, el('h2', null, F ? 'Baseline catalog' : 'Overview'));
    add(s, p('This report compares ' + M.customer + "'s collected Microsoft Purview configuration with the ECI Purview Baseline Catalog. " + (M.stage ? 'The configuration is at stage ' + M.stage.n + ', ' + M.stage.label + ': ' + M.stage.meaning + '. ' : '') + 'Anything that could not be checked from the collected data is shown as Not assessed rather than assumed. Use the level selector in the header to see what each level adds.', 'lead'));
    var k = el('div', { 'class': 'kpis' }); M.kpis.forEach(function (x) { k.appendChild(kpi(x.value, x.label, x.sub)); }); s.appendChild(k);
    add(s, el('h3', null, 'Baseline levels at a glance'), p('Every level uses the same label structure, so a customer can move up a level without relabeling content.', 'lead'));
    var col = RANK[vt];
    var rows = M.tierRows.map(function (r) { return r.slice(); });
    rows.push(['Licensing model'].concat(M.tiers.map(function (t) { return t.licensing; })));
    s.appendChild(table([''].concat(M.tiers.map(function (t) { return t.label + (t.id === M.tierId ? ' (this customer)' : ''); })), rows, col));
    if (!F) { add(s, el('h3', null, 'Alignment by area'), areaBars()); }
  }

  // ---------- Labels ----------
  var showAll = false;
  function labelStatus(r) {
    var inView = minRank(r.tiers) <= RANK[vt];
    if (r.status === 'Not assessed') return { s: 'Not assessed', inView: inView };
    if (r.found) return { s: 'In place', inView: inView };
    return { s: inView ? 'Missing' : 'Not required at this level', inView: inView };
  }
  function renderLabels() {
    var s = clear(byId('p-labels'));
    add(s, el('h2', null, 'Label posture'), p('Four top-level labels, ordered from least to most sensitive. The same structure applies at every level; lower levels publish fewer sublabels. Each card shows the recommended settings and what was found in this tenant.', 'lead'));
    var t = el('div', { 'class': 'tools' });
    var lb = el('label'); var cb = el('input', { type: 'checkbox' }); cb.checked = showAll;
    cb.addEventListener('change', function () { showAll = cb.checked; renderLabels(); });
    add(lb, cb, document.createTextNode(' Show labels not published at this level'));
    add(t, lb); s.appendChild(t); s.appendChild(expandBar(s));
    var order = []; var groups = {};
    M.labels.rows.forEach(function (r) {
      var st = labelStatus(r); if (!st.inView && !showAll) return;
      var g = r.name.split(' - ')[0]; if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push([r, st]);
    });
    if (!M.labels.assessed) s.appendChild(p('Sensitivity labels were not collected for this customer, so the status of each label is Not assessed.', 'sub'));
    order.forEach(function (g) {
      s.appendChild(el('div', { 'class': 'parent-group' }, g));
      var l = el('div', { 'class': 'grid' });
      groups[g].forEach(function (x) {
        var r = x[0], st = x[1];
        l.appendChild(xcard({
          cls: stc(st.s), title: r.name, one: r.use, off: !st.inView,
          chips: [chip(st.s), el('span', { 'class': 'chip' }, r.custom ? 'Customer-specific' : r.tiers)],
          rows: [['Marking', r.marking], ['Encryption', r.encryption], ['External sharing', r.sharing], ['DLP response', r.dlp], ['Devices and browsers', r.devices],
            ['Found in this tenant', r.found ? r.found + (r.encrypted === true ? ' (encrypted)' : '') : (st.s === 'Missing' ? 'Not found' : null)], ['Note', r.encNote]],
        }));
      });
      s.appendChild(l);
    });
    if (M.labels.removed.length) add(s, el('h3', null, 'Baseline labels left out for this customer'), p('Removed when tailoring the recommendation: ' + M.labels.removed.join('; ') + '.'));
    if (M.labels.tenant && M.labels.tenant.length) {
      var AL = { keep: 'Keep', rename: 'Rename', merge: 'Merge into a recommended label', retire: 'Retire', review: 'To review' };
      add(s, el('h3', null, 'Current labels mapped to recommended labels'), p('Every label found in this tenant, the recommended label it corresponds to, and the agreed action. Actions are set on the customer Settings page; labels not yet decided show To review.', 'sub'));
      s.appendChild(table(['Current label', 'Matches recommended label', 'Encrypted', 'Action', 'Target and note'], M.labels.tenant.map(function (x) {
        return [x.name + (x.standard ? ' (Microsoft default)' : ''), x.recommended || 'Not in the recommended set', x.parent ? 'n/a (parent)' : (x.encrypted ? 'Yes' : 'No'), AL[x.action] + (x.decided ? '' : ' (suggested)'), [x.target, x.note].filter(Boolean).join(' - ')];
      })));
    } else if (M.labels.extra.length) {
      add(s, el('h3', null, 'Labels in the tenant that are not part of the catalog'), p('These can stay where they serve a real need. Review them for overlap with the recommended set.', 'sub'));
      var u = el('ul'); M.labels.extra.forEach(function (n) { u.appendChild(el('li', null, n)); }); s.appendChild(u);
    }
    add(s, el('h3', null, 'Label policy settings'));
    var sl = el('div', { 'class': 'flist' });
    M.labelSettings.forEach(function (x) { sl.appendChild(xcard({ cls: stc(x.status), title: x.text, chips: [chip(x.status)], rows: [['What was found', x.detail]] })); });
    s.appendChild(sl);
  }

  // ---------- DLP ----------
  function renderDlp() {
    var s = clear(byId('p-dlp'));
    add(s, el('h2', null, 'DLP controls'), p('DLP reads the label and the content, then allows and records, educates and captures a justification, or blocks and alerts. Controls escalate with the label. All alerts should go to a monitored shared mailbox, the SOC or the compliance team, never an individual.', 'lead'));
        if (M.dlpMap && M.dlpMap.assessed) {
          add(s, el('h3', null, 'Current DLP policies mapped to the baseline'), p('Every DLP policy in the tenant, the baseline protection it appears to cover and a suggested next step. Confirm each in the portal before acting.', 'sub'));
          s.appendChild(table(['Policy', 'State', 'Baseline protection covered', 'Suggested next step'], M.dlpMap.rows.map(function (x) { return [x.name, x.state, x.covers.length ? x.covers.join('; ') : 'None matched', x.next]; })));
        }
    add(s, el('h3', null, 'Recommended controls by label'), p('The recommended response for each label in the baseline. These are not the tenant\'s current settings.', 'sub'));
    var rows = M.labels.rows.filter(function (r) { return minRank(r.tiers) <= RANK[vt]; }).map(function (r) { return [r.name, r.dlp || 'Not set', r.devices || 'Not set']; });
    s.appendChild(table(['Label', 'Response when shared externally', 'Devices and browsers'], rows));
    add(s, el('h3', null, 'Recommended protections that do not depend on a label'), p('Most content in a new deployment is unlabeled, so the baseline also protects sensitive information wherever it appears. Policies are matched by name and by the sensitive information types in their rules; a policy that protects the same content under a different name may show as Not found, so confirm against the policy list before acting.', 'sub'), expandBar(s));
    var l = el('div', { 'class': 'flist' });
    M.protections.forEach(function (x) {
      var inView = minRank(x.tiers) <= RANK[vt];
      l.appendChild(xcard({ cls: stc(x.status), title: x.name, one: x.detects, off: !inView, chips: [inView ? chip(x.status) : el('span', { 'class': 'chip' }, 'Higher level'), el('span', { 'class': 'chip' }, x.tiers)],
        rows: [['Detects', x.detects], ['Recommended response', x.response], ['Matching policies', x.found.length ? x.found.join('; ') : 'None found']] }));
    });
    s.appendChild(l);
  }

  // ---------- Requirement coverage ----------
  var RTONE = { Covered: 'pass', Partly: 'warn', Gap: 'fail', 'Not assessed': 'unknown' };
  function renderReq() {
    var s = clear(byId('p-req'));
    add(s, el('h2', null, 'Requirement coverage'), p('Customer requirements mapped to what the tenant is configured to detect today. Each requirement is rated from the checks behind it, so the evidence can be opened and verified.', 'lead'));
    if (!M.coverage || !M.coverage.length) { s.appendChild(p('No requirement profiles are defined.')); return; }
    M.coverage.forEach(function (pr) {
      add(s, el('h3', null, pr.name), p(['Covered', 'Partly', 'Gap', 'Not assessed'].map(function (k) { return k + ': ' + (pr.counts[k] || 0); }).join(' | '), 'sub'), expandBar(s));
      var l = el('div', { 'class': 'flist' });
      pr.requirements.forEach(function (r) {
        l.appendChild(xcard({ cls: stc(RTONE[r.rating]), title: r.text, chips: [chip(RTONE[r.rating], r.rating), r.optional ? el('span', { 'class': 'chip' }, 'Optional') : null],
          rows: [['Evidence', r.evidence.length ? r.evidence.map(function (e) { return e.id + ' ' + (LABEL[e.status] || e.status) + ': ' + e.detail; }).join(' | ') : 'No automated evidence. Confirm in the portal.']] }));
      });
      s.appendChild(l);
    });
  }

  // ---------- Copilot and detection ----------
  function renderAi() {
    var s = clear(byId('p-ai'));
    add(s, el('h2', null, 'Copilot and detection'), p('What the DLP rules in this tenant actually detect, how often they match, and what the Copilot audit trail can show.', 'lead'));
    add(s, el('h3', null, 'DLP rules'));
    if (!M.dlpRules) s.appendChild(p('DLP rules were not collected.', 'sub'));
    else if (!M.dlpRules.length) s.appendChild(p('No DLP rules were found.', 'sub'));
    else s.appendChild(table(['Rule', 'Policy', 'Mode', 'Locations', 'Detects', 'Action', 'Alerts'], M.dlpRules.map(function (r) {
      return [r.name, r.policy, chip(r.state === 'On' ? 'pass' : r.state === 'Simulation' ? 'warn' : 'fail', r.state), r.workloads.join(', ') + (r.external ? ' (external only)' : ''),
        (r.detects.join('; ') || 'Not identified') + (r.copilot.length ? ' | Copilot: ' + r.copilot.join('; ') : ''), r.action || 'Audit only', r.alerts ? 'Yes' + (r.severity ? ' (' + r.severity + ')' : '') : 'No'];
    })));
    add(s, el('h3', null, 'Detection volume'));
    var v = M.volume;
    if (!v) s.appendChild(p('Activity Explorer data was not collected.', 'sub'));
    else {
      if (v.breakdown) {
        s.appendChild(p('Matches from enforced policies: ' + v.enforced + '. Matches from policies in simulation: ' + v.simulation + '. Simulation matches do not reach the DLP alerts console or Microsoft Defender.', 'sub'));
        if (v.policies.length) s.appendChild(table(['Policy', 'Mode', 'Location', 'Matches'], v.policies.map(function (x) { return [x.name, x.state, x.workload, x.events]; })));
        if (v.sits.length) add(s, el('h4', null, 'Sensitive information types detected'), table(['Type', 'Location', 'Matches'], v.sits.map(function (x) { return [x.name, x.workload, x.events]; })));
        if (v.labels.length) add(s, el('h4', null, 'Labels on matched content'), table(['Label', 'Location', 'Matches'], v.labels.map(function (x) { return [x.name, x.workload, x.events]; })));
      } else s.appendChild(p('Only activity totals were collected. Re-run the toolkit at version 2.1 or later for a breakdown by policy, rule and sensitive information type.', 'sub'));
      if (v.activities.length) add(s, el('h4', null, 'Activity totals'), table(['Activity', 'Location', 'Events'], v.activities.map(function (x) { return [x.activity, x.workload, x.events]; })));
    }
    var c = M.copilotAudit;
    add(s, el('h3', null, 'Copilot audit trail'));
    var u = el('ul'); c.shows.forEach(function (x) { u.appendChild(el('li', null, x)); }); s.appendChild(u);
    s.appendChild(el('div', { 'class': 'note' }, c.notShown));
    if (!c.sample) s.appendChild(p('A Copilot audit sample was not collected.', 'sub'));
    else if (!c.sample.records) s.appendChild(p('No Copilot interaction records were found in the last ' + c.sample.days + ' days.', 'sub'));
    else s.appendChild(table(['Measure', 'Value'], [['Records sampled (last ' + c.sample.days + ' days)', c.sample.records], ['Copilot experiences', c.sample.hosts.map(function (h) { return h.name + ' (' + h.count + ')'; }).join(', ')],
      ['Records referencing labeled content', c.sample.withLabel], ['Records with DLP policy details', c.sample.withPolicy], ['Jailbreak attempts detected', c.sample.jailbreak], ['Prompt-injection attempts detected', c.sample.xpia], ['Records using web search', c.sample.web]]));
  }

  // ---------- Lifecycle ----------
  function renderLife() {
    var s = clear(byId('p-life'));
    add(s, el('h2', null, 'Lifecycle and oversight'), p('Audit, alerting, retention and oversight, by baseline level, with what the checks found in this tenant.', 'lead'), expandBar(s));
    var l = el('div', { 'class': 'flist' });
    M.lifecycle.forEach(function (x) {
      var worst = x.assessed.some(function (c) { return c.status === 'fail'; }) ? 'fail' : x.assessed.some(function (c) { return c.status === 'warn'; }) ? 'warn' : x.assessed.length && x.assessed.every(function (c) { return c.status === 'pass'; }) ? 'pass' : '';
      var cur = x[vt];
      l.appendChild(xcard({
        cls: worst ? stc(worst) : '', title: x.control, one: M.tiers.filter(function (t) { return t.id === vt; })[0].label + ': ' + cur,
        chips: x.assessed.map(function (c) { return chip(c.status); }),
        rows: [['Essentials', x.essentials], ['Standard', x.standard], ['Advanced', x.advanced], ['Regulated', x.regulated],
          ['This tenant', x.assessed.length ? x.assessed.map(function (c) { return c.title + ': ' + c.detail; }).join(' | ') : 'No automated check. Confirm in the portal.']],
      }));
    });
    s.appendChild(l);
  }

  // ---------- Rollout ----------
  var stageSel = 0;
  function renderRollout() {
    var s = clear(byId('p-roll'));
    add(s, el('h2', null, 'Rollout and decisions'), p('Every protective policy moves through the same stages, and the customer approves each move. Select a stage to see what happens.', 'lead'));
    var g = el('div', { 'class': 'stages', role: 'group', 'aria-label': 'Rollout stages' });
    M.rollout.forEach(function (r, i) {
      var b = el('button', { type: 'button', 'class': 'stage', 'aria-pressed': String(i === stageSel) });
      var h = el('h4'); add(h, el('span', { 'class': 'n' }, String(i + 1)), document.createTextNode(r.stage));
      b.appendChild(h); if (r.tag) b.appendChild(el('div', { 'class': 'sub tag' }, r.tag)); b.appendChild(p(r.what)); b.addEventListener('click', function () { stageSel = i; renderRollout(); }); g.appendChild(b);
    });
    s.appendChild(g);
    var pg = el('div', { 'class': 'progress', 'aria-hidden': 'true' }); M.rollout.forEach(function (r, i) { pg.appendChild(el('span', { 'class': i <= stageSel ? 'on' : '' })); }); s.appendChild(pg);
    var r = M.rollout[stageSel], d = el('div', { 'class': 'card sdetail' });
    d.appendChild(el('h3', null, 'Stage ' + (stageSel + 1) + ': ' + r.stage));
    var sg = el('div', { 'class': 'sgrid' });
    function box(ttl, body) {
      if (!body || (Array.isArray(body) && !body.length)) return;
      var q = el('div'); q.appendChild(el('h5', null, ttl));
      if (Array.isArray(body)) { var u = el('ul'); body.forEach(function (i) { u.appendChild(el('li', null, i)); }); q.appendChild(u); } else q.appendChild(p(body));
      sg.appendChild(q);
    }
    box('What users experience', r.users); box('Where alerts go', r.alerts); box('What to review', r.review); box('Ready to move on when', r.exit); box('Who approves', r.owner);
    d.appendChild(sg); d.appendChild(el('div', { 'class': 'note' }, r.detail));
    var nav = el('p');
    if (stageSel > 0) { var pv = el('button', { type: 'button', 'class': 'btn' }, '\u2190 ' + M.rollout[stageSel - 1].stage); pv.addEventListener('click', function () { stageSel--; renderRollout(); }); nav.appendChild(pv); }
    if (stageSel < M.rollout.length - 1) { var nx = el('button', { type: 'button', 'class': 'btn' }, M.rollout[stageSel + 1].stage + ' \u2192'); nx.style.marginLeft = '8px'; nx.addEventListener('click', function () { stageSel++; renderRollout(); }); nav.appendChild(nx); }
    d.appendChild(nav); s.appendChild(d);
    if (M.rolloutRules && M.rolloutRules.length) { s.appendChild(el('h3', null, 'Working rules')); var ru = el('ul'); M.rolloutRules.forEach(function (x) { ru.appendChild(el('li', null, x)); }); s.appendChild(ru); }
    add(s, el('h3', null, 'Decisions needed'));
    var l = el('div', { 'class': 'flist' });
    M.decisions.forEach(function (x) { l.appendChild(xcard({ title: x.text, chips: [x.answered === null ? chip('Workshop', 'Workshop') : x.answered ? chip('pass', 'Recorded') : chip('warn', 'Open')],
        rows: [['Status', x.answered === null ? 'To be agreed with the customer in the taxonomy workshop. There is nothing to record in the platform.' : x.answered ? 'Recorded for this customer.' : 'Not yet recorded. Capture the answer on the customer Settings page.'], ['Recorded answer', x.value], ['Where it is recorded', x.inputLabel ? 'Customer input: ' + x.inputLabel : null], ['Decision owner', 'Customer compliance, legal and business owners, with the ECI consultant.']] })); });
    s.appendChild(l);
  }

  // ---------- Licensing ----------
  function renderLic() {
    var s = clear(byId('p-lic'));
    add(s, el('h2', null, 'Licensing and Microsoft charges'));
    if (!M.licensing) {
      add(s, p('Licensing has not been collected for this customer. Manual labeling and core DLP are available at the Microsoft 365 E3 or Business Premium level; automatic labeling, Teams and device DLP, Copilot content controls, Insider Risk and Communication Compliance generally require Microsoft 365 E5 or the E5 Compliance add-ons, licensed per user. Some scenarios are billed by Microsoft pay-as-you-go through a linked Azure subscription.', 'lead'));
      return;
    }
    add(s, p('The capabilities in this catalog are provided by Microsoft, and Microsoft licensing or usage charges apply. Licensing is per user. ' + (M.licensing.note || ''), 'lead'));
    s.appendChild(table(['Capability', 'Licence found', 'User coverage'], M.licensing.features.map(function (f) { return [f.label, (f.licensed == null ? chip('unknown', 'Not confirmed') : chip(f.licensed ? 'pass' : 'warn', f.licensed ? 'Found' : 'Not found')), f.coverage == null ? 'Not assessed' : f.coverage + '%']; })));
    if (M.licensing.alignment && M.licensing.alignment.length) add(s, el('h3', null, 'Licensing and configuration'), table(['Capability', 'Finding'], M.licensing.alignment.map(function (a) { return [a.feature, a.text]; })));
    add(s, el('h3', null, 'Licensing model by level'), table(['Level', 'Microsoft licensing model'], M.tiers.map(function (t) { return [t.label, t.licensing]; })));
  }

  // ---------- Evidence ----------
  function renderEvidence() {
    var s = clear(byId('p-ev'));
    add(s, el('h2', null, 'Evidence'), p('Every check behind this report, with what was found and the recommended action. References point to Microsoft Learn.', 'lead'));
    var t = el('div', { 'class': 'tools' }), q = el('input', { type: 'search', placeholder: 'Search checks', 'aria-label': 'Search checks' });
    t.appendChild(q); s.appendChild(t); s.appendChild(expandBar(s));
    var l = el('div', { 'class': 'flist' }); s.appendChild(l);
    var all = M.checks.filter(function (c) { return c.status !== 'beyond'; });
    function draw() {
      clear(l); var f = q.value.toLowerCase();
      all.filter(function (c) { return !f || (c.id + ' ' + c.title + ' ' + c.topic + ' ' + c.detail).toLowerCase().indexOf(f) >= 0; }).forEach(function (c) {
        l.appendChild(xcard({ cls: stc(c.status), id: c.id, title: c.title, one: c.detail, chips: [chip(c.status), el('span', { 'class': 'chip' }, c.topic)], rows: [['What was found', c.detail], ['Recommendation', c.recommendation]], links: c.learn }));
      });
    }
    q.addEventListener('input', draw); draw();
  }

  function renderTier() { renderLevels(); renderLabels(); renderDlp(); renderLife(); }
  function renderAll() {
    if (F) { renderSummary(); renderFindings(); renderChanges(); renderPlan(); }
    renderLevels(); renderReq(); renderLabels(); renderDlp(); renderAi(); renderLife(); renderRollout(); renderLic(); renderEvidence();
  }

  Array.prototype.forEach.call(document.querySelectorAll('.seg button[data-opt]'), function (b) {
    b.addEventListener('click', function () {
      vt = b.getAttribute('data-opt');
      Array.prototype.forEach.call(document.querySelectorAll('.seg button[data-opt]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      renderTier();
    });
  });
  var tabs = Array.prototype.slice.call(document.querySelectorAll('nav button'));
  function show(id) {
    tabs.forEach(function (x) { x.setAttribute('aria-selected', String(x.getAttribute('data-tab') === id)); });
    Array.prototype.forEach.call(document.querySelectorAll('main section'), function (x) { x.hidden = x.id !== 'p-' + id; });
    window.scrollTo(0, 0); var sc = document.getElementById('scroll'); if (sc) sc.scrollTop = 0;
  }
  tabs.forEach(function (b) { b.addEventListener('click', function () { var id = b.getAttribute('data-tab'); show(id); try { history.replaceState(null, '', '#' + id); } catch (e) { /* sandboxed */ } }); });
  byId('print').addEventListener('click', function () { window.print(); });
  renderAll();
  var start = (location.hash || '').slice(1);
  show(byId('p-' + start) ? start : tabs[0].getAttribute('data-tab'));
})();
