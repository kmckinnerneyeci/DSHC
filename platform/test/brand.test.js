'use strict';
const test = require('node:test');
const assert = require('node:assert');
const brand = require('../lib/brand');

test('brand assets are served by allow-list only', () => {
  assert.equal(brand.asset('eci-logo.png').type, 'image/png');
  assert.equal(brand.asset('eci-logo-white.png').type, 'image/png');
  assert.equal(brand.asset('eci-icon.png').type, 'image/png');
  assert.equal(brand.asset('source/ECI_Logo_White.png'), null);
  assert.equal(brand.asset('fonts/poppins-400.woff2').type, 'font/woff2');
  for (const bad of ['brand.json', 'BRAND.md', '../server.js', 'fonts/../brand.json', 'fonts/OFL-Poppins.txt']) assert.equal(brand.asset(bad), null, bad);
});

test('exports inline the official palette, logo and fonts', () => {
  assert.equal(brand.BRAND.colors.blue, '#2B2867');
  assert.match(brand.logoDataUri(), /^data:image\/png;base64,/);
  assert.notEqual(brand.logoDataUri({ onDark: true }), brand.logoDataUri());
  const css = brand.fontFaceCss();
  assert.match(css, /font-family:"Poppins";font-weight:600/);
  assert.match(css, /font-family:"Darker Grotesque";font-weight:500/);
  assert.match(css, /url\(data:font\/woff2;base64,/);
  assert.match(brand.fontFaceCss({ inline: false }), /url\(\/brand\/fonts\/poppins-400\.woff2\)/);
});
