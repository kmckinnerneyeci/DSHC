// Secrets from Key Vault (managed identity), or env SECRET_<NAME> when testing locally.
const { SecretClient } = require('@azure/keyvault-secrets');
const { DefaultAzureCredential } = require('@azure/identity');
const cfg = require('./config');

const cache = new Map();
let client;
const kv = () => client || (client = new SecretClient(cfg.keyVaultUrl, new DefaultAzureCredential(cfg.managedIdentityClientId ? { managedIdentityClientId: cfg.managedIdentityClientId } : {})));
const envName = (n) => 'SECRET_' + n.toUpperCase().replace(/-/g, '_');

async function getSecret(name, { fresh = false } = {}) {
  if (!fresh && cache.has(name)) return cache.get(name);
  let v = null;
  if (!cfg.keyVaultUrl) v = process.env[envName(name)] || null;
  else { try { v = (await kv().getSecret(name)).value; } catch (e) { if (e.statusCode !== 404) throw e; } }
  cache.set(name, v);
  return v;
}

async function setSecret(name, value) {
  if (!cfg.keyVaultUrl) process.env[envName(name)] = value;
  else await kv().setSecret(name, value);
  cache.set(name, value);
}

module.exports = { getSecret, setSecret };
