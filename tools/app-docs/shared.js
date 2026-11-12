'use strict';
// Shared page shell and styling for the two application overview documents. Branding comes from
// platform/lib/brand.js (single source: branding/brand.json); nothing is hard-coded here.
const { BRAND, logoDataUri, fontFaceCss, cssVars } = require('../../platform/lib/brand');

const CSS = `
${cssVars()}
:root{--bg:#fff;--fg:#1d1c3a;--muted:#55547a;--card:var(--eci-blue-05);--line:var(--eci-blue-25);--accent:var(--eci-blue);--node-w:#fff;--radius:12px;--disp:"Darker Grotesque",Arial,sans-serif;--body:Poppins,Arial,sans-serif}
@media (prefers-color-scheme:dark){:root{--bg:#14141c;--fg:#ececf3;--muted:#b3b3c6;--card:#1e1e2a;--line:#34344a;--accent:#aaaeca;--node-w:#1e1e2a}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 var(--body)}
h1,h2,h3{font-family:var(--disp);font-weight:500;line-height:1.15;margin:0 0 .5em}
h1{font-size:3rem}h2{font-size:2.1rem;margin-top:0}h3{font-size:1.5rem}
a{color:var(--accent)}
.hdr{background:var(--eci-blue);color:#fff;padding:26px 6vw 30px}
.hdr img{height:38px;display:block;margin-bottom:22px}
.hdr h1{color:#fff;margin:0 0 .25em}.hdr p{margin:0;max-width:60em;color:var(--eci-blue-25);font-size:1.05rem}
.hdr .meta{margin-top:14px;font-size:.8rem;color:var(--eci-mauve-50)}
.bar{display:flex;gap:6px;flex-wrap:nowrap;overflow-x:auto;white-space:nowrap;padding:10px 6vw;background:var(--card);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5}
.bar button,.bar a{font:inherit;font-size:.86rem;background:none;border:1px solid transparent;border-radius:999px;padding:6px 14px;color:var(--fg);cursor:pointer;text-decoration:none}
.bar button:hover,.bar a:hover{border-color:var(--line)}
.bar button[aria-selected=true]{background:var(--eci-blue);color:#fff}
main{padding:28px 6vw 60px;max-width:1280px;margin:0 auto}
section{scroll-margin-top:60px;margin-bottom:44px}
.panel[hidden]{display:none}
.lead{font-size:1.1rem;max-width:56em;color:var(--muted)}
.grid{display:grid;align-items:start;gap:14px;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));margin:16px 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px}
.card h3{font-size:1.35rem;margin-bottom:.3em}.card p{margin:.2em 0;color:var(--muted)}
.card.rule{border-top:4px solid var(--eci-teal)}.card.rule.lime{border-top-color:var(--eci-lime)}.card.rule.mauve{border-top-color:var(--eci-mauve)}.card.rule.blue{border-top-color:var(--eci-blue)}
.kpi{font-family:var(--disp);font-size:2.8rem;line-height:1;color:var(--accent)}
details.card{padding:0}details.card summary{cursor:pointer;padding:14px 18px;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:10px;font-weight:600}
details.card summary::after{content:"+";font-size:1.3rem;color:var(--accent)}details.card[open] summary::after{content:"\\2212"}
details.card .body{padding:0 18px 16px;color:var(--muted)}details.card ul{margin:.3em 0 0;padding-left:1.1em}
.pill{display:inline-block;font-size:.72rem;font-weight:600;border-radius:999px;padding:2px 10px;background:var(--eci-teal-25);color:var(--eci-blue)}
.pill.lime{background:var(--eci-lime-25)}.pill.mauve{background:var(--eci-mauve-25)}
@media (prefers-color-scheme:dark){.pill{color:#fff;background:#2d4c52}.pill.lime{background:#43532a}.pill.mauve{background:#3b3d57}}
.steps{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));counter-reset:s;margin:18px 0}
.step{position:relative;background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px;cursor:pointer;text-align:left;font:inherit;color:inherit}
.step::before{counter-increment:s;content:counter(s);display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:var(--eci-blue);color:#fff;font-weight:600;margin-bottom:8px}
.step[aria-pressed=true]{outline:3px solid var(--eci-teal)}
.step h3{font-size:1.25rem;margin:0 0 .2em}.step p{margin:0;color:var(--muted);font-size:.88rem}
.stepdetail{border-left:4px solid var(--eci-teal);background:var(--card);padding:14px 18px;border-radius:0 var(--radius) var(--radius) 0;margin-bottom:18px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.chips button{font:inherit;font-size:.86rem;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:999px;padding:6px 16px;cursor:pointer}
.chips button[aria-pressed=true]{background:var(--eci-blue);color:#fff;border-color:var(--eci-blue)}
.ladder{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:14px 0}
.ladder div{background:var(--card);border:1px solid var(--line);border-top:4px solid var(--eci-lime);border-radius:8px;padding:10px;font-size:.82rem}
.ladder b{display:block;font-family:var(--disp);font-size:1.3rem;font-weight:500;color:var(--accent)}
@media(max-width:800px){.ladder{grid-template-columns:1fr}}
table{border-collapse:collapse;width:100%;font-size:.86rem;margin:10px 0}
th,td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
th{background:var(--card);font-weight:600}
code{font-family:Consolas,"Courier New",monospace;font-size:.84em;background:var(--card);border:1px solid var(--line);border-radius:4px;padding:0 4px}
pre{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px;overflow:auto;font-size:.8rem}
.note{border-left:4px solid var(--eci-lime);background:var(--card);padding:10px 14px;border-radius:0 8px 8px 0;margin:14px 0}
.diagram-wrap{overflow:auto;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg);padding:8px;margin:12px 0}
.diagram{width:100%;min-width:760px;height:auto;display:block;font-family:var(--body)}
.dg-node{stroke-width:1.5}
.dg-node.blue{fill:var(--eci-blue);stroke:var(--eci-blue)}.dg-node.teal{fill:var(--eci-teal-25);stroke:var(--eci-teal)}
.dg-node.lime{fill:var(--eci-lime-25);stroke:var(--eci-lime)}.dg-node.mauve{fill:var(--eci-mauve-25);stroke:var(--eci-mauve)}
.dg-node.white{fill:var(--node-w);stroke:var(--eci-blue-50)}
@media (prefers-color-scheme:dark){.dg-node.teal{fill:#1c3a3f}.dg-node.lime{fill:#2f3b1c}.dg-node.mauve{fill:#2c2d44}}
.dt-title{font-size:13.5px;font-weight:600;fill:var(--fg)}.dt-sub{font-size:11.5px;fill:var(--muted)}
text.blue{fill:#fff}text.blue.dt-sub{fill:var(--eci-blue-25)}
.dg-group{fill:none;stroke:var(--eci-blue-50);stroke-dasharray:6 5}.dg-group-label{font-size:12px;font-weight:600;fill:var(--muted)}
.dg-edge{stroke:var(--eci-blue-70);stroke-width:1.8;fill:none}.dg-edge.dashed{stroke-dasharray:6 4}
.arrowhead{fill:var(--eci-blue-70)}.dg-lbl{font-size:11px;fill:var(--fg)}.dg-lbl-bg{fill:var(--bg);stroke:var(--line)}
.dg-life{stroke:var(--eci-blue-50);stroke-dasharray:3 4}.dg-seq{font-size:12px;fill:var(--fg)}
.cols{display:grid;gap:18px;grid-template-columns:1fr 1fr}@media(max-width:900px){.cols{grid-template-columns:1fr}}
footer{padding:20px 6vw;border-top:1px solid var(--line);color:var(--muted);font-size:.8rem}
.layout{display:flex;align-items:flex-start}
.side{flex:0 0 280px;width:280px;position:sticky;top:0;height:100vh;overflow-y:auto;background:var(--eci-blue);color:#fff;display:flex;flex-direction:column}
.side .hdr{padding:24px 22px 14px}
.side .hdr img{height:32px;margin-bottom:16px}
.side .hdr h1{font-size:1.9rem}.side .hdr p{font-size:.9rem}.side .hdr .meta{font-size:.72rem}
.side .bar{position:static;flex-direction:column;overflow:visible;white-space:normal;padding:8px 12px 24px;background:transparent;border:0;gap:2px}
.side .bar a,.side .bar button{color:#fff;text-align:left;border-radius:var(--radius);padding:8px 12px;border:0;border-left:3px solid transparent}
.side .bar a:hover,.side .bar button:hover{background:rgba(255,255,255,.12)}
.side .bar button[aria-selected=true]{background:rgba(255,255,255,.16);color:#fff;border-left-color:var(--eci-lime)}
.content{flex:1;min-width:0}
.content main{margin:0}
@media(max-width:800px){.layout{display:block}.side{position:static;width:auto;height:auto}.side .bar{flex-direction:row;overflow-x:auto;white-space:nowrap}}
@media print{.side .bar{display:none}.side{position:static;height:auto;width:auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}.layout{display:block}.panel[hidden]{display:block}}
`;

function page({ title, subtitle, meta, bar, body, script = '' }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>${fontFaceCss({ inline: true })}${CSS}</style></head><body><div class="layout">
<aside class="side"><header class="hdr"><img src="${logoDataUri({ onDark: true })}" alt="${BRAND.company}"><h1>${title}</h1><p>${subtitle}</p><div class="meta">${meta}</div></header>${bar}</aside>
<div class="content"><main>${body}</main>
<footer>${BRAND.confidentiality}. ${BRAND.author}, ${BRAND.authorTitle}. Describes the ECI Purview Review application as built; Microsoft capabilities are described from Microsoft documentation.</footer></div></div>
<script>${script}</script></body></html>`;
}

module.exports = { page, BRAND };
