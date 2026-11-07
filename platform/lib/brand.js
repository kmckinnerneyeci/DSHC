'use strict';
// ECI branding shared by the app and every export. Source of truth: branding/brand.json and
// branding/BRAND.md (the ECI brand guide) at the repo root.
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(__dirname, '..', '..', 'branding');
const BRAND = JSON.parse(fs.readFileSync(path.join(DIR, 'brand.json'), 'utf8'));
const FONTS = BRAND.fontFiles || {};
const FILES = new Map([BRAND.logo, BRAND.logoOnDark, BRAND.icon].filter(Boolean).map((f) => [f, ['image/png', f]]));
for (const f of Object.keys(FONTS)) FILES.set(`fonts/${f}`, ['font/woff2', path.join('fonts', f)]);

const cache = {};
const b64 = (rel) => (cache[rel] ||= fs.readFileSync(path.join(DIR, rel)).toString('base64'));

// Official logo as a data URI so exported HTML stays a single self-contained file. Use the colour logo
// on white and the official white logo on ECI Blue; never recolour either (branding/source has originals).
const logoDataUri = ({ onDark = false } = {}) => `data:image/png;base64,${b64(onDark ? BRAND.logoOnDark : BRAND.logo)}`;

// @font-face rules for the brand fonts: inline data URIs for exports, /brand/fonts/ URLs for the app.
function fontFaceCss({ inline = true } = {}) {
  return Object.entries(FONTS).map(([f, [family, weight, style]]) => {
    const src = inline ? `data:font/woff2;base64,${b64(path.join('fonts', f))}` : `/brand/fonts/${f}`;
    return `@font-face{font-family:"${family}";font-weight:${weight};font-style:${style};font-display:swap;src:url(${src}) format("woff2")}`;
  }).join('\n');
}

// Brand colour tokens as CSS custom properties (--eci-blue, --eci-teal-25, ...).
function cssVars() {
  return `:root{${Object.entries(BRAND.colors).map(([k, v]) => `--eci-${k.replace(/(\d+)$/, '-$1')}:${v}`).join(';')}}`;
}

// Content type and path of a brand asset the server may serve, or null for anything else.
function asset(name) {
  const hit = FILES.get(name);
  return hit ? { type: hit[0], file: path.join(DIR, hit[1]) } : null;
}

module.exports = { BRAND, logoDataUri, fontFaceCss, cssVars, asset };
