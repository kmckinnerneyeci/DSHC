'use strict';
// ECI branding shared by the app and every export. Source of truth: branding/brand.json at the repo root.
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(__dirname, '..', '..', 'branding');
const BRAND = JSON.parse(fs.readFileSync(path.join(DIR, 'brand.json'), 'utf8'));
const FILES = new Set([BRAND.logo, BRAND.logoOnDark]);

const cache = {};
// Logos are embedded as data URIs so the exported HTML stays a single self-contained file.
function logoDataUri(onDark = false) {
  const f = onDark ? BRAND.logoOnDark : BRAND.logo;
  if (!cache[f]) cache[f] = `data:image/png;base64,${fs.readFileSync(path.join(DIR, f)).toString('base64')}`;
  return cache[f];
}
// Path of a brand asset the server may serve, or null for anything else.
function assetPath(name) { return FILES.has(name) ? path.join(DIR, name) : null; }

module.exports = { BRAND, logoDataUri, assetPath };
