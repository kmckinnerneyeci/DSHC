'use strict';
// Azure Blob Storage backend for Store. Same keys and business rules as the local store; only the four primitives differ.
// Configuration (environment):
//   AZURE_STORAGE_CONNECTION_STRING   use for Azurite or a key-based connection (local testing)
//   AZURE_STORAGE_ACCOUNT             account name; signs in with DefaultAzureCredential (managed identity when hosted)
//   AZURE_STORAGE_CONTAINER           container name (default "platform")
// Needs the optional packages @azure/storage-blob and @azure/identity (npm install in platform/).
const { Store } = require('./store');

class AzureStore extends Store {
  constructor(root, env = process.env, container = null) {
    super(root);
    this.containerName = env.AZURE_STORAGE_CONTAINER || 'platform';
    this._container = container;
    this._env = env;
  }

  async container() {
    if (this._ready) return this._ready;
    this._ready = (async () => {
      if (this._container) return this._container;
      let blob;
      try { blob = require('@azure/storage-blob'); } catch { throw new Error('PLATFORM_BACKEND=azure needs the @azure/storage-blob package. Run npm install in platform/.'); }
      const e = this._env;
      let service;
      if (e.AZURE_STORAGE_CONNECTION_STRING) service = blob.BlobServiceClient.fromConnectionString(e.AZURE_STORAGE_CONNECTION_STRING);
      else if (e.AZURE_STORAGE_ACCOUNT) {
        let identity; try { identity = require('@azure/identity'); } catch { throw new Error('Sign-in to Azure Storage needs the @azure/identity package. Run npm install in platform/.'); }
        service = new blob.BlobServiceClient(`https://${e.AZURE_STORAGE_ACCOUNT}.blob.core.windows.net`, new identity.DefaultAzureCredential());
      } else throw new Error('Set AZURE_STORAGE_ACCOUNT (hosted) or AZURE_STORAGE_CONNECTION_STRING (Azurite) for PLATFORM_BACKEND=azure.');
      const c = service.getContainerClient(this.containerName);
      await c.createIfNotExists();
      return c;
    })();
    this._ready.catch(() => { this._ready = null; });
    return this._ready;
  }

  async _get(key) {
    const c = await this.container();
    // The collection job rewrites its record while the app reads it; a read that races a write fails transiently.
    for (let attempt = 1; ; attempt++) {
      try {
        const buf = await c.getBlockBlobClient(key).downloadToBuffer();
        return JSON.parse(buf.toString('utf8'));
      } catch (e) {
        if (e.statusCode === 404) return null;
        if (attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 250 * attempt));
      }
    }
  }
  async _put(key, obj) {
    const c = await this.container();
    const body = Buffer.from(JSON.stringify(obj, null, 2), 'utf8');
    await c.getBlockBlobClient(key).uploadData(body, { blobHTTPHeaders: { blobContentType: 'application/json' } });
  }
  async _names(prefix) {
    const c = await this.container();
    const p = prefix.endsWith('/') ? prefix : `${prefix}/`;
    const out = [];
    for await (const item of c.listBlobsByHierarchy('/', { prefix: p })) out.push(item.name.slice(p.length).replace(/\/$/, ''));
    return out.sort();
  }
  async _delTree(prefix) {
    const c = await this.container();
    for await (const item of c.listBlobsFlat({ prefix: `${prefix}/` })) await c.getBlockBlobClient(item.name).deleteIfExists();
  }
  async _del(key) {
    const c = await this.container();
    await c.getBlockBlobClient(key).deleteIfExists();
  }
}

module.exports = { AzureStore };
