// Nightly job: refresh the GDAP client list, then queue the clients whose last scan is oldest.
// The scan job still takes them at most 3 (max executions) at a time.
const store = require('../lib/store');
const clients = require('../lib/clients');
const cfg = require('../lib/config');

(async () => {
  await store.ensure();
  try { const s = await clients.syncGdapClients(); console.log(`GDAP sync: ${s.total} clients, ${s.added} new, ${s.ended} ended`); }
  catch (e) { console.log(`GDAP sync skipped: ${e.message}`); }
  const n = await clients.queueNightly(cfg.nightlyCount);
  console.log(`Queued ${n} client(s) for tonight`);
})().catch((e) => { console.error(e); process.exit(1); });
