const h = require('fs').readFileSync(process.argv[2], 'utf8');
const s = h.match(/<script>([\s\S]*)<\/script>/)[1];
new Function(s);
console.log('js ok;', (h.match(/class="finding"/g) || []).length, 'cards');
