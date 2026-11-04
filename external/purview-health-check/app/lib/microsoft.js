// Calls to Microsoft identity, Graph and Partner Center: GDAP client list, consent, and standalone onboarding.
const cfg = require('./config');
const { getSecret, setSecret } = require('./secrets');

const LOGIN = 'https://login.microsoftonline.com';

async function postForm(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error_description || j.error || `HTTP ${r.status}`); e.code = j.error; e.status = r.status; throw e; }
  return j;
}

async function call(method, url, token, body, extraHeaders = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders }, body: body ? JSON.stringify(body) : undefined });
    if ((r.status === 429 || r.status >= 502) && attempt < 4) { await new Promise((s) => setTimeout(s, (Number(r.headers.get('retry-after')) || 2 ** (attempt + 1)) * 1000)); continue; }
    const text = await r.text();
    const j = text ? (() => { try { return JSON.parse(text); } catch { return { raw: text }; } })() : {};
    if (!r.ok) { const e = new Error((j.error && (j.error.message || j.error.code)) || j.description || j.raw || `HTTP ${r.status}`); e.status = r.status; e.body = j; throw e; }
    return j;
  }
}
async function graphAll(url, token) {
  const out = [];
  let next = url.startsWith('http') ? url : `https://graph.microsoft.com/v1.0${url}`;
  while (next) { const j = await call('GET', next, token); out.push(...(j.value || [])); next = j['@odata.nextLink']; }
  return out;
}

// ---------- Partner (GDAP) side ----------

// Partner app + scan service account sign-in (authorization code flow, run once from the Setup page).
function partnerAuthorizeUrl(state) {
  const q = new URLSearchParams({
    client_id: cfg.partnerAppId, response_type: 'code', redirect_uri: `${cfg.publicBaseUrl}/auth/partner/callback`,
    scope: 'https://api.partnercenter.microsoft.com/user_impersonation offline_access openid profile', state, prompt: 'login',
  });
  return `${LOGIN}/${cfg.partnerTenantId}/oauth2/v2.0/authorize?${q}`;
}
async function partnerRedeemCode(code) {
  const secret = await getSecret(cfg.secretNames.partnerAppSecret);
  const t = await postForm(`${LOGIN}/${cfg.partnerTenantId}/oauth2/v2.0/token`, {
    client_id: cfg.partnerAppId, client_secret: secret, grant_type: 'authorization_code', code,
    redirect_uri: `${cfg.publicBaseUrl}/auth/partner/callback`, scope: 'https://api.partnercenter.microsoft.com/user_impersonation offline_access',
  });
  await setSecret(cfg.secretNames.partnerRefreshToken, t.refresh_token);
  const claims = JSON.parse(Buffer.from((t.id_token || t.access_token).split('.')[1], 'base64url').toString());
  return { account: claims.upn || claims.preferred_username || claims.unique_name || '' };
}

// Access token for the partner service account, scoped to a tenant and resource. Rotated refresh tokens are saved back.
async function partnerToken(tenantId, scope) {
  const [secret, rt] = await Promise.all([getSecret(cfg.secretNames.partnerAppSecret), getSecret(cfg.secretNames.partnerRefreshToken)]);
  if (!rt) { const e = new Error('The scan service account is not connected yet. Open Setup and connect it.'); e.code = 'not_connected'; throw e; }
  const t = await postForm(`${LOGIN}/${tenantId}/oauth2/v2.0/token`, { client_id: cfg.partnerAppId, client_secret: secret, grant_type: 'refresh_token', refresh_token: rt, scope });
  if (t.refresh_token && t.refresh_token !== rt) await setSecret(cfg.secretNames.partnerRefreshToken, t.refresh_token);
  return t.access_token;
}

// Active GDAP relationships, one entry per customer with the union of granted roles.
async function listGdapCustomers() {
  const token = await partnerToken(cfg.partnerTenantId, 'https://graph.microsoft.com/.default');
  const rels = await graphAll("/tenantRelationships/delegatedAdminRelationships?$filter=status eq 'active'", token);
  const by = new Map();
  for (const r of rels) {
    const id = r.customer && r.customer.tenantId; if (!id) continue;
    const cur = by.get(id) || { tenantId: id, name: r.customer.displayName, roles: new Set(), endDate: null };
    for (const u of (r.accessDetails && r.accessDetails.unifiedRoles) || []) cur.roles.add(u.roleDefinitionId);
    if (!cur.endDate || r.endDateTime > cur.endDate) cur.endDate = r.endDateTime;
    by.set(id, cur);
  }
  return [...by.values()].map((c) => ({ ...c, roles: [...c.roles], rolesOk: c.roles.has(cfg.roles.globalReader) && c.roles.has(cfg.roles.securityReader) }));
}

// Pushes the partner app's delegated consent into one GDAP customer. Safe to repeat.
async function consentGdapCustomer(tenantId) {
  const token = await partnerToken(cfg.partnerTenantId, 'https://api.partnercenter.microsoft.com/.default');
  const base = `https://api.partnercenter.microsoft.com/v1/customers/${tenantId}/applicationconsents`;
  try { await call('DELETE', `${base}/${cfg.partnerAppId}`, token); } catch (e) { if (e.status !== 404) { /* first consent: nothing to delete */ } }
  await call('POST', base, token, { applicationId: cfg.partnerAppId, applicationGrants: cfg.partnerConsentGrants });
}

// ---------- Standalone side ----------

// Step 1: the tenant's Global Admin approves the standalone app (application permissions, read-only).
function standaloneAdminConsentUrl(state, tenantHint) {
  const q = new URLSearchParams({ client_id: cfg.standaloneAppId, scope: 'https://graph.microsoft.com/.default', redirect_uri: `${cfg.publicBaseUrl}/standalone/consented`, state });
  return `${LOGIN}/${tenantHint || 'organizations'}/v2.0/adminconsent?${q}`;
}
// Step 2: the same admin signs in once more so the app can give its own service principal read roles.
function standaloneAuthorizeUrl(tenantId, state) {
  const q = new URLSearchParams({
    client_id: cfg.standaloneAppId, response_type: 'code', redirect_uri: `${cfg.publicBaseUrl}/standalone/callback`,
    scope: 'https://graph.microsoft.com/RoleManagement.ReadWrite.Directory https://graph.microsoft.com/Organization.Read.All openid profile', state,
  });
  return `${LOGIN}/${tenantId}/oauth2/v2.0/authorize?${q}`;
}
async function standaloneFinish(tenantId, code) {
  const secret = await getSecret(cfg.secretNames.standaloneAppSecret);
  const t = await postForm(`${LOGIN}/${tenantId}/oauth2/v2.0/token`, {
    client_id: cfg.standaloneAppId, client_secret: secret, grant_type: 'authorization_code', code,
    redirect_uri: `${cfg.publicBaseUrl}/standalone/callback`, scope: 'https://graph.microsoft.com/RoleManagement.ReadWrite.Directory https://graph.microsoft.com/Organization.Read.All',
  });
  const token = t.access_token;
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const org = (await call('GET', 'https://graph.microsoft.com/v1.0/organization?$select=id,displayName,verifiedDomains', token)).value[0];
  // The service principal appears when the admin consents; it can take a few seconds to replicate.
  let sp = null;
  for (let i = 0; i < 10 && !sp; i++) {
    try { sp = await call('GET', `https://graph.microsoft.com/v1.0/servicePrincipals(appId='${cfg.standaloneAppId}')?$select=id`, token); }
    catch (e) { if (e.status !== 404) throw e; await new Promise((s) => setTimeout(s, 3000)); }
  }
  if (!sp) throw new Error('The app was not found in this tenant. Make sure the admin approved it in the previous step.');
  const assigned = [];
  // Skip roles the app already holds (re-onboarding after a redeploy or a new permission).
  let have = new Set();
  try {
    const cur = await call('GET', `https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments?$filter=principalId eq '${sp.id}'`, token);
    have = new Set((cur.value || []).map((a) => a.roleDefinitionId));
  } catch { /* fall through: the POST below reports conflicts as already assigned */ }
  for (const [name, roleId] of [['Global Reader', cfg.roles.globalReader], ['Security Reader', cfg.roles.securityReader]]) {
    if (have.has(roleId)) { assigned.push(`${name} (already)`); continue; }
    try {
      await call('POST', 'https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments', token, { principalId: sp.id, roleDefinitionId: roleId, directoryScopeId: '/' });
      assigned.push(name);
    } catch (e) {
      if ((e.status === 400 || e.status === 409) && /exist|conflicting object/i.test(e.message)) assigned.push(`${name} (already)`); else throw new Error(`Could not assign ${name}: ${e.message}. The signed-in account must be a Global Administrator or Privileged Role Administrator.`);
    }
  }
  const initial = (org.verifiedDomains || []).find((d) => d.isInitial);
  return { tenantId: org.id, name: org.displayName, initialDomain: initial && initial.name, admin: claims.upn || claims.preferred_username || '', assigned };
}

module.exports = { partnerAuthorizeUrl, partnerRedeemCode, partnerToken, listGdapCustomers, consentGdapCustomer, standaloneAdminConsentUrl, standaloneAuthorizeUrl, standaloneFinish };
