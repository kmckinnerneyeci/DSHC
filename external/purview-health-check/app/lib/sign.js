// Signed, expiring tokens for onboarding links and OAuth state, and per-user form tokens (CSRF).
const crypto = require('crypto');
const cfg = require('./config');
const { getSecret } = require('./secrets');

let devKey;
async function key() {
  const k = await getSecret(cfg.secretNames.signingKey);
  if (k) return k;
  if (cfg.keyVaultUrl) throw new Error('Signing key missing from Key Vault (link-signing-key).');
  return (devKey ||= crypto.randomBytes(32).toString('hex')); // local testing only
}

async function sign(payload, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  const mac = crypto.createHmac('sha256', await key()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

async function verify(token) {
  if (!token || !token.includes('.')) throw new Error('Missing or malformed link.');
  const [body, mac] = token.split('.');
  const expect = crypto.createHmac('sha256', await key()).update(body).digest('base64url');
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) throw new Error('This link is not valid.');
  const p = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (p.exp < Date.now() / 1000) throw new Error('This link has expired. Ask for a new one.');
  return p;
}

async function formToken(user) { return crypto.createHmac('sha256', await key()).update(`form|${user}`).digest('base64url'); }

module.exports = { sign, verify, formToken };
