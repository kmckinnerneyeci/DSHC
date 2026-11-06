'use strict';
// Environment Review report: the interactive Baseline Catalog report with the findings, changes and
// remediation plan pages in front. The page content is rendered in report.client.js from m.findings.
const catalogLib = require('./catalog');

function html(m) {
  return catalogLib.html(m, { title: 'Environment Review', subtitle: 'Findings, changes and recommendations' });
}

module.exports = { html };