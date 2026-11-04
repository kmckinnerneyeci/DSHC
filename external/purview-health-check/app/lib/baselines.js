// DLP baselines (config/dlp-baselines.json), shared with the engine.
const fs = require('fs');
const path = require('path');
let cache;
function baselines() {
  if (cache) return cache;
  for (const p of [path.join(__dirname, '../config/dlp-baselines.json'), path.join(__dirname, '../../config/dlp-baselines.json')]) {
    if (fs.existsSync(p)) { cache = JSON.parse(fs.readFileSync(p, 'utf8')); return cache; }
  }
  cache = { baselines: { 'general-us': { name: 'General US privacy' } }, dataTypes: {} };
  return cache;
}
module.exports = { baselines };
