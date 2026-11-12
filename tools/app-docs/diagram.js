'use strict';
// Tiny SVG diagram helpers for the application overview documents. Boxes and arrows are declared with
// coordinates; arrows are clipped to the box borders. Colours come from CSS classes (see shared.js).
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function textBlock(cx, cy, lines, cls) {
  const ls = Array.isArray(lines) ? lines : String(lines).split('\n');
  const lh = 16;
  const y0 = cy - ((ls.length - 1) * lh) / 2;
  return ls.map((l, i) => `<text x="${cx}" y="${y0 + i * lh}" text-anchor="middle" dominant-baseline="middle" class="${i === 0 ? 'dt-title' : 'dt-sub'} ${cls || ''}">${esc(l)}</text>`).join('');
}

function clip(a, b) {
  const cx = a.x + a.w / 2, cy = a.y + a.h / 2, tx = b.x + b.w / 2, ty = b.y + b.h / 2;
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const sx = dx ? (a.w / 2) / Math.abs(dx) : Infinity, sy = dy ? (a.h / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
}

function diagram({ w, h, groups = [], nodes = [], edges = [], label = 'Diagram' }) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const out = [`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" class="diagram"><defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker></defs>`];
  for (const g of groups) {
    out.push(`<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="12" class="dg-group ${g.k || ''}"/><text x="${g.x + 14}" y="${g.y + 20}" class="dg-group-label">${esc(g.t)}</text>`);
  }
  for (const e of edges) {
    const a = byId[e.a], b = byId[e.b];
    const [x1, y1] = clip(a, b), [x2, y2] = clip(b, a);
    out.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="dg-edge${e.d ? ' dashed' : ''}" marker-end="url(#ar)"${e.both ? ' marker-start="url(#ar)"' : ''}/>`);
    if (e.l) {
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, tw = e.l.length * 6.2 + 10;
      out.push(`<rect x="${(mx - tw / 2).toFixed(1)}" y="${(my - 9).toFixed(1)}" width="${tw.toFixed(1)}" height="18" rx="4" class="dg-lbl-bg"/><text x="${mx.toFixed(1)}" y="${(my + 1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" class="dg-lbl">${esc(e.l)}</text>`);
    }
  }
  for (const n of nodes) {
    out.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" class="dg-node ${n.k || 'white'}"/>${textBlock(n.x + n.w / 2, n.y + n.h / 2, n.t, n.k || 'white')}`);
  }
  out.push('</svg>');
  return `<div class="diagram-wrap">${out.join('')}</div>`;
}

// Sequence diagram: actors across the top, messages down the page.
function sequence({ actors, msgs, width = 1000, label = 'Sequence' }) {
  const n = actors.length, step = width / n, top = 60, rowH = 52;
  const h = top + msgs.length * rowH + 30;
  const cx = (i) => step * i + step / 2;
  const out = [`<svg viewBox="0 0 ${width} ${h}" role="img" aria-label="${esc(label)}" class="diagram"><defs><marker id="ars" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker></defs>`];
  actors.forEach((a, i) => {
    out.push(`<line x1="${cx(i)}" y1="${top - 6}" x2="${cx(i)}" y2="${h - 10}" class="dg-life"/>`);
    out.push(`<rect x="${cx(i) - 90}" y="8" width="180" height="40" rx="10" class="dg-node ${a.k || 'blue'}"/>${textBlock(cx(i), 28, a.t, a.k || 'blue')}`);
  });
  msgs.forEach((m, r) => {
    const y = top + 22 + r * rowH, a = cx(m[0]), b = cx(m[1]);
    if (m[0] === m[1]) {
      out.push(`<path d="M${a},${y - 8} h60 v26 h-60" class="dg-edge" fill="none" marker-end="url(#ars)"/><text x="${a + 70}" y="${y + 5}" class="dg-seq">${r + 1}. ${esc(m[2])}</text>`);
    } else {
      out.push(`<line x1="${a}" y1="${y}" x2="${b}" y2="${y}" class="dg-edge${m[3] ? ' dashed' : ''}" marker-end="url(#ars)"/><text x="${(a + b) / 2}" y="${y - 7}" text-anchor="middle" class="dg-seq">${r + 1}. ${esc(m[2])}</text>`);
    }
  });
  out.push('</svg>');
  return `<div class="diagram-wrap">${out.join('')}</div>`;
}

module.exports = { diagram, sequence, esc };
