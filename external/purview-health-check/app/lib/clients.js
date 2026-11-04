// Client registry operations shared by the web app and the nightly job.
const cfg = require('./config');
const store = require('./store');
const ms = require('./microsoft');

const ACTIVE = ['Queued', 'Scanning'];
const SCANNABLE = ['Onboarded', 'Ready', 'Partial', 'Failed'];

// Brings the GDAP client list in line with Partner Center. New clients appear as Not onboarded.
async function syncGdapClients() {
  const gdap = await ms.listGdapCustomers();
  const existing = new Map((await store.listClients()).map((c) => [c.rowKey, c]));
  let added = 0;
  for (const g of gdap) {
    const cur = existing.get(g.tenantId);
    const fields = { name: g.name, mode: 'GDAP', gdapRolesOk: g.rolesOk, gdapRoles: g.roles.join(','), gdapEndUtc: g.endDate || undefined };
    if (!cur) { fields.status = 'Not onboarded'; added++; }
    else if (cur.status === 'GDAP ended') fields.status = cur.onboardedUtc ? 'Onboarded' : 'Not onboarded';
    await store.upsertClient(g.tenantId, fields);
  }
  const live = new Set(gdap.map((g) => g.tenantId));
  let ended = 0;
  for (const c of existing.values()) if (c.mode === 'GDAP' && !live.has(c.rowKey) && c.status !== 'GDAP ended') { await store.upsertClient(c.rowKey, { status: 'GDAP ended' }); ended++; }
  return { total: gdap.length, added, ended };
}

async function queueScan(client, trigger, requestedBy, delaySeconds = 0) {
  await store.enqueueScan({ type: 'scan', tenantId: client.rowKey, trigger, requestedBy }, delaySeconds);
  await store.upsertClient(client.rowKey, { status: 'Queued', queuedUtc: new Date().toISOString(), queuedBy: requestedBy });
}

// DLP deep scan, on demand only (not part of the nightly rotation).
async function queueDlp(client, baseline, requestedBy) {
  await store.enqueueScan({ type: 'dlp', tenantId: client.rowKey, trigger: 'manual', requestedBy, baseline });
  await store.upsertClient(client.rowKey, { dlpState: 'Queued', dlpQueuedUtc: new Date().toISOString(), dlpBaseline: baseline });
}

async function queueReport(client, requestedBy) {
  await store.enqueueScan({ type: 'report', tenantId: client.rowKey, trigger: 'report', requestedBy });
}

// Nightly rotation: the clients whose last scan is oldest, up to the nightly count.
async function queueNightly(count = cfg.nightlyCount) {
  const all = (await store.listClients()).filter((c) => SCANNABLE.includes(c.status));
  all.sort((a, b) => String(a.lastScanUtc || '').localeCompare(String(b.lastScanUtc || '')));
  const pick = all.slice(0, count);
  for (const c of pick) await queueScan(c, 'nightly', 'nightly rotation');
  return pick.length;
}

module.exports = { syncGdapClients, queueScan, queueDlp, queueReport, queueNightly, ACTIVE, SCANNABLE };
