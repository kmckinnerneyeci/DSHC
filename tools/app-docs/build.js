'use strict';
// Builds the two application overview documents (self-contained HTML) into docs/deliverables.
//   node tools/app-docs/build.js
const fs = require('fs');
const path = require('path');

const out = path.resolve(__dirname, '..', '..', 'docs', 'deliverables');
fs.mkdirSync(out, { recursive: true });
for (const [name, mod] of [['ECI-Purview-Review-Executive-Overview.html', './executive'], ['ECI-Purview-Review-Technical-Design.html', './technical'], ['ECI-Purview-Review-Demo-Guide.html', './demo'], ['ECI-Purview-Review-IT-Briefing.html', './combined']]) {
  const file = path.join(out, name);
  fs.writeFileSync(file, require(mod).build());
  console.log(`${file} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
}
