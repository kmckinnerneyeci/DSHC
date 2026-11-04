// Storage: blobs (scans, history, reports, settings), the scan queue, and two tables (clients, runs).
// Uses the app's managed identity in Azure, or a connection string locally.
const { BlobServiceClient } = require('@azure/storage-blob');
const { QueueServiceClient } = require('@azure/storage-queue');
const { TableClient, TableServiceClient } = require('@azure/data-tables');
const { DefaultAzureCredential } = require('@azure/identity');
const cfg = require('./config');

let credential;
const cred = () => credential || (credential = new DefaultAzureCredential(cfg.managedIdentityClientId ? { managedIdentityClientId: cfg.managedIdentityClientId } : {}));

const blobService = () => cfg.storageConnectionString ? BlobServiceClient.fromConnectionString(cfg.storageConnectionString) : new BlobServiceClient(`https://${cfg.storageAccount}.blob.core.windows.net`, cred());
const queueService = () => cfg.storageConnectionString ? QueueServiceClient.fromConnectionString(cfg.storageConnectionString) : new QueueServiceClient(`https://${cfg.storageAccount}.queue.core.windows.net`, cred());
const table = (name) => cfg.storageConnectionString ? TableClient.fromConnectionString(cfg.storageConnectionString, name, { allowInsecureConnection: true }) : new TableClient(`https://${cfg.storageAccount}.table.core.windows.net`, name, cred());

const container = () => blobService().getContainerClient(cfg.dataContainer);
const queue = () => queueService().getQueueClient(cfg.scanQueue);

async function ensure() {
  // Azure resources are created by the template; this only matters for local testing.
  await container().createIfNotExists();
  await queue().createIfNotExists();
  if (cfg.storageConnectionString) {
    const ts = TableServiceClient.fromConnectionString(cfg.storageConnectionString, { allowInsecureConnection: true });
    for (const t of [cfg.clientsTable, cfg.runsTable]) { try { await ts.createTable(t); } catch (e) { if (e.statusCode !== 409) throw e; } }
  }
}

// ---------- blobs ----------
async function getBlob(name) {
  try { return await container().getBlobClient(name).downloadToBuffer(); } catch (e) { if (e.statusCode === 404) return null; throw e; }
}
async function getJson(name) { const b = await getBlob(name); return b ? JSON.parse(b.toString('utf8').replace(/^﻿/, '')) : null; }
async function putBlob(name, data, contentType = 'application/octet-stream') {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : JSON.stringify(data, null, 2));
  await container().getBlockBlobClient(name).uploadData(buf, { blobHTTPHeaders: { blobContentType: contentType } });
}
async function listBlobs(prefix) {
  const out = [];
  for await (const b of container().listBlobsFlat({ prefix })) out.push({ name: b.name, size: b.properties.contentLength, modified: b.properties.lastModified });
  return out;
}
function blobStream(name) { return container().getBlobClient(name).download().then((r) => r.readableStreamBody); }

// ---------- queue ----------
// Messages are plain JSON. A delay keeps a message invisible (and so ignored by the scan job) until it is due.
async function enqueueScan(msg, delaySeconds = 0) {
  await queue().sendMessage(JSON.stringify(msg), { visibilityTimeout: delaySeconds || undefined, messageTimeToLive: 7 * 24 * 3600 });
}
async function receiveOne(visibilitySeconds) {
  const r = await queue().receiveMessages({ numberOfMessages: 1, visibilityTimeout: visibilitySeconds });
  const m = r.receivedMessageItems[0];
  if (!m) return null;
  return { id: m.messageId, popReceipt: m.popReceipt, dequeueCount: m.dequeueCount, body: JSON.parse(m.messageText) };
}
async function deleteMessage(m) { await queue().deleteMessage(m.id, m.popReceipt); }
async function retryLater(m, seconds) { await queue().updateMessage(m.id, m.popReceipt, undefined, seconds); }
async function queueDepth() { const p = await queue().getProperties(); return p.approximateMessagesCount || 0; }

// ---------- clients table ----------
const PK = 'client';
async function getClient(tenantId) {
  try { return await table(cfg.clientsTable).getEntity(PK, tenantId); } catch (e) { if (e.statusCode === 404) return null; throw e; }
}
async function upsertClient(tenantId, fields) {
  const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  await table(cfg.clientsTable).upsertEntity({ partitionKey: PK, rowKey: tenantId, tenantId, ...clean }, 'Merge');
  return getClient(tenantId);
}
async function listClients() {
  const out = [];
  for await (const e of table(cfg.clientsTable).listEntities({ queryOptions: { filter: `PartitionKey eq '${PK}'` } })) out.push(e);
  return out;
}

// ---------- runs table (one row per scan) ----------
const invTicks = () => String(9999999999999 - Date.now()).padStart(13, '0'); // newest first
async function addRun(run) {
  const rowKey = `${invTicks()}-${run.tenantId.slice(0, 8)}`;
  await table(cfg.runsTable).upsertEntity({ partitionKey: 'run', rowKey, ...run }, 'Replace');
  return rowKey;
}
async function updateRun(rowKey, fields) { await table(cfg.runsTable).upsertEntity({ partitionKey: 'run', rowKey, ...fields }, 'Merge'); }
async function listRuns(limit = 100) {
  const out = [];
  for await (const e of table(cfg.runsTable).listEntities({ queryOptions: { filter: "PartitionKey eq 'run'" } })) { out.push(e); if (out.length >= limit) break; }
  return out;
}

module.exports = { ensure, getBlob, getJson, putBlob, listBlobs, blobStream, enqueueScan, receiveOne, deleteMessage, retryLater, queueDepth, getClient, upsertClient, listClients, addRun, updateRun, listRuns };
