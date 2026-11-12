'use strict';
// Sample employee-facing "Which label do I use?" help page, built from the customer's label set
// (baseline labels, less any removed, plus customer-specific labels from Settings). Self-contained HTML.
const { BRAND, logoDataUri, fontFaceCss, cssVars } = require('./brand');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GROUP_INTRO = {
  public: 'Content that has been approved for anyone to see.',
  general: 'Normal day-to-day work. If you are unsure and the content is not sensitive, this is your label.',
  confidential: 'Sensitive business content. Who may receive it depends on the type of information.',
  'highly confidential': 'Content that would cause serious harm if it reached the wrong people. Sharing is tightly limited.',
};

function html(model) {
  const customer = model.customer;
  const rows = model.labels.rows.map((l) => ({ ...l, display: String(l.name).replace(/<company>/gi, customer) }));
  const groups = [];
  for (const l of rows) {
    const top = l.display.split(' - ')[0];
    let g = groups.find((x) => x.name === top);
    if (!g) groups.push(g = { name: top, items: [] });
    g.items.push({ ...l, sub: l.display.includes(' - ') ? l.display.split(' - ').slice(1).join(' - ') : '' });
  }
  const line = (k, v) => (v ? `<div><dt>${esc(k)}</dt><dd>${esc(String(v).replace(/<company>/gi, customer))}</dd></div>` : '');
  const card = (l) => `<article class="label" data-text="${esc((l.display + ' ' + l.use).toLowerCase())}"><h4>${esc(l.sub || l.display)}${l.custom ? ' <span class="tag">Customer-specific</span>' : ''}</h4>
<p class="use">${esc(String(l.use || '').replace(/<company>/gi, customer))}</p>
<details><summary>What happens when you apply it</summary><dl>${line('Marking', l.marking)}${line('Protection', l.encryption)}${line('Sharing', l.sharing)}${line('Data loss prevention', l.dlp)}${line('Devices and browsers', l.devices)}</dl></details></article>`;
  const sections = groups.map((g) => `<section class="grp"><h3>${esc(g.name)}</h3><p class="intro">${esc(GROUP_INTRO[g.name.toLowerCase()] || '')}</p>${g.items.map(card).join('')}</section>`).join('');
  const has = (n) => groups.some((g) => g.name.toLowerCase() === n);
  const steps = [
    has('public') && 'Is it approved for anyone to see? Use <em>Public</em>.',
    has('general') && 'Is it ordinary day-to-day work? Use <em>General</em>.',
    has('confidential') && 'Does it contain sensitive business, client, financial or people information? Use the matching <em>Confidential</em> label.',
    has('highly confidential') && 'Would it cause serious harm if it got out? Use the matching <em>Highly Confidential</em> label.',
    'Still not sure? Choose the more protective label and ask your manager or the service desk.',
  ].filter(Boolean).map((s) => `<li>${s}</li>`).join('');
  const css = `${fontFaceCss()}${cssVars()}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 var(--body,"Poppins",Arial,sans-serif);color:#1d1d28;background:var(--eci-mauve-05)}
h1,h2,h3,h4{font-family:var(--display,"Darker Grotesque",Arial,sans-serif);font-weight:500;line-height:1.1;margin:0}
header{background:var(--eci-blue);color:#fff;padding:22px 32px}header img{height:34px;display:block;margin-bottom:14px}header h1{font-size:2.4rem}header p{margin:6px 0 0;opacity:.9}
.ribbon{background:var(--eci-lime-25);border-left:6px solid var(--eci-lime);padding:10px 32px;font-size:.9rem}
main{max-width:980px;margin:0 auto;padding:24px 32px 48px}
.lead{font-size:1.05rem;max-width:760px}.steps{background:#fff;border:1px solid var(--eci-mauve-25);border-radius:10px;padding:14px 22px;margin:18px 0}.steps ol{margin:8px 0 0;padding-left:22px}
.find{display:block;width:100%;max-width:520px;padding:10px 14px;border:1px solid var(--eci-blue-50);border-radius:8px;font:inherit;margin:8px 0 22px}
.grp{margin:26px 0}.grp>h3{font-size:1.8rem;color:var(--eci-blue);border-bottom:3px solid var(--eci-teal);padding-bottom:4px}.intro{margin:8px 0 12px;color:#55556a}
.label{background:#fff;border:1px solid var(--eci-mauve-25);border-left:5px solid var(--eci-blue);border-radius:10px;padding:14px 18px;margin:10px 0}.label h4{font-size:1.4rem;color:var(--eci-blue)}
.tag{font:600 .7rem var(--body,Arial);background:var(--eci-teal-05);border:1px solid var(--eci-teal);padding:1px 8px;border-radius:99px;vertical-align:middle;color:#1d1d28}
.use{margin:6px 0}summary{cursor:pointer;color:var(--eci-blue);font-weight:600;font-size:.9rem}dl{margin:8px 0 0}dl div{display:grid;grid-template-columns:190px 1fr;gap:10px;padding:5px 0;border-top:1px solid var(--eci-mauve-25)}dt{font-weight:600;font-size:.88rem}dd{margin:0;font-size:.92rem}
.help{background:#fff;border:1px solid var(--eci-mauve-25);border-radius:10px;padding:14px 22px;margin-top:30px}footer{padding:18px 32px;text-align:center;font-size:.8rem;color:#55556a}
.hide{display:none}@media print{.find,.ribbon{display:none}details{display:block}details>summary{display:none}}@media (max-width:640px){dl div{grid-template-columns:1fr}}`;
  const script = `var f=document.getElementById('find');f.addEventListener('input',function(){var q=f.value.toLowerCase().trim();document.querySelectorAll('.label').forEach(function(a){a.classList.toggle('hide',q&&a.getAttribute('data-text').indexOf(q)<0)});document.querySelectorAll('.grp').forEach(function(g){g.classList.toggle('hide',!g.querySelector('.label:not(.hide)'))})});`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(customer)} - Which sensitivity label do I use?</title><style>${css}</style></head><body>
<header><img src="${logoDataUri({ onDark: true })}" alt="${esc(BRAND.company)}"><h1>Which sensitivity label do I use?</h1><p>${esc(customer)} &middot; Label guide for employees</p></header>
<div class="ribbon"><strong>Sample.</strong> Built from the label set agreed for ${esc(customer)}. Review the wording with the customer, then host it on their intranet or wherever staff look for guidance.</div>
<main><p class="lead">Labels tell ${esc(customer)} how sensitive a file or email is, and Microsoft Purview uses them to protect it automatically. Pick the label that matches the most sensitive thing in the content.</p>
<div class="steps"><strong>Quick guide</strong><ol>${steps}</ol></div>
<label for="find"><strong>Search the labels</strong></label><input id="find" class="find" type="search" placeholder="For example: payroll, board, client, public" autocomplete="off">
${sections}
<div class="help"><h3>Need help?</h3><p>Contact your service desk or compliance team. You can change a label at any time from the Sensitivity button in Word, Excel, PowerPoint and Outlook. Some labels ask for a reason when you lower them.</p></div></main>
<footer>${esc(BRAND.confidentiality)} &middot; Prepared by ${esc(model.author)} &middot; ${esc(model.generated)}</footer><script>${script}</script></body></html>`;
}

module.exports = { html };
