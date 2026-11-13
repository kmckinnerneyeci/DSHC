'use strict';
// Entry point of the Container Apps Job: runs one collection for one customer, imports it, and keeps the job record
// (status and log) in storage so the web app can show progress. Started by the web app with PRV_JOB = {id, customerId, kind, params}.
const os = require('os');
const path = require('path');
const { createStore, httpError } = require('./lib/store');
const { Runner } = require('./lib/runner');

async function main(env = process.env) {
  const spec = JSON.parse(env.PRV_JOB || '{}');
  if (!spec.id || !spec.customerId || spec.kind !== 'collect') throw new Error('PRV_JOB must name a job id, customer and a collect action.');
  const store = createStore(env.PURVIEW_PLATFORM_DATA || path.join(os.tmpdir(), 'purview-job'), env);
  const customer = await store.getCustomer(spec.customerId);
  if (!customer) throw httpError(404, 'Customer not found.');
  const runner = new Runner(store, { jobCfg: null });
  const started = await runner.start(customer, spec.kind, spec.params || {}, { id: spec.id, local: true });
  const job = runner.jobs.get(started.id);
  const save = () => store.putJob({
    id: job.id, customerId: job.customerId, customerName: job.customerName, kind: job.kind, title: job.title, startedAt: job.startedAt,
    status: job.finished ? job.status : 'running', endedAt: job.finished ? job.endedAt : null, exitCode: job.exitCode, signIn: job.signIn,
    imported: job.imported, remote: true, updatedAt: new Date().toISOString(), lines: job.lines,
  });
  process.on('SIGTERM', () => { runner.cancel(job.id).catch(() => {}); });
  let last = -1, savedAt = 0;
  while (!job.finished) {
    if (job.lines.length !== last || Date.now() - savedAt > 30000) { last = job.lines.length; savedAt = Date.now(); await save().catch(() => {}); }
    await new Promise((r) => setTimeout(r, 2000));
  }
  await save();
  return job;
}

module.exports = { main };

if (require.main === module) {
  main().then((j) => process.exit(j.status === 'failed' ? 1 : 0)).catch((e) => { console.error(e.message); process.exit(1); });
}
