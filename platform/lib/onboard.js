'use strict';
// Customer onboarding for the multi-tenant "ECI Purview Collector" app: builds the admin-consent link and
// validates the consent callback. This module never calls a customer tenant; the customer Global Administrator
// grants consent and the read roles themselves, so the app holds no write permission anywhere.
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const config = () => ({ appId: process.env.PLATFORM_COLLECTOR_APP_ID || '', publicUrl: (process.env.PLATFORM_PUBLIC_URL || (process.env.PLATFORM_HOSTED === '1' ? '' : `http://localhost:${process.env.PORT || 8780}`)).replace(/\/+$/, '') });

function consentUrl(customer, cfg = config()) {
  if (!cfg.appId || !cfg.publicUrl) return null;
  const q = new URLSearchParams({ client_id: cfg.appId, redirect_uri: `${cfg.publicUrl}/onboard/consented`, state: customer.id });
  return `https://login.microsoftonline.com/${customer.tenantId}/adminconsent?${q}`;
}

// Roles the collector's service principal needs in the customer tenant. Entra role template IDs are stable.
const ROLES = [
  { name: 'Global Reader', templateId: 'f2ef992c-3afb-46b9-b7cf-a126ee74c451' },
  { name: 'Compliance Administrator', templateId: '17315797-102d-40b4-93e0-432062caca18' },
  { name: 'Security Reader', templateId: '5d6b6bb7-de71-4623-b4af-96380a352509' },
];

// Customer Global Administrator runs this once in Cloud Shell or PowerShell with Microsoft.Graph.
function roleScript(cfg = config(), customer = {}) {
  const tid = customer.tenantId || '<customer tenant ID>';
  const lines = [
    '# Run once as the customer Global Administrator. Gives the ECI collector app read-only roles.',
    '# Needs only the Microsoft.Graph.Authentication module. Approve the consent link first.',
    'Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null',
    `$tenantId = '${tid}'`,
    'Connect-MgGraph -TenantId $tenantId -Scopes "RoleManagement.ReadWrite.Directory","Application.Read.All" -NoWelcome',
    '$org = (Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/organization").value | Select-Object -First 1',
    'if ($org.id -ne $tenantId) { throw "Connected to $($org.displayName) ($($org.id)), not the customer tenant $tenantId. Stop and sign in again." }',
    '"Connected to: $($org.displayName) ($($org.id))"',
    `$sp = (Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/v1.0/servicePrincipals?\`$filter=appId eq '${cfg.appId}'").value | Select-Object -First 1`,
    'if (-not $sp) { throw "The collector app is not in this tenant yet. Approve the consent link first." }',
    '"Collector service principal: $($sp.displayName) ($($sp.appId)) id $($sp.id)"',
    `foreach ($role in @(${ROLES.map((r) => `@{ Name = '${r.name}'; Id = '${r.templateId}' }`).join(', ')})) {`,
    '  $body = @{ principalId = $sp.id; roleDefinitionId = $role.Id; directoryScopeId = "/" } | ConvertTo-Json',
    '  try { Invoke-MgGraphRequest -Method POST -Uri "https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments" -Body $body -ContentType "application/json" | Out-Null; "Assigned $($role.Name)" }',
    '  catch { $m = "$($_.Exception.Message) $($_.ErrorDetails.Message)"; if ($m -match "already exists|conflicting object") { "Already assigned: $($role.Name)" } else { Write-Warning "$($role.Name): $m" } }',
    '}',
  ];
  return lines.join('\n');
}

// state must be an existing customer ID; tenant must match that customer's tenant.
function checkCallback(query, customer) {
  if (!customer) return { ok: false, error: 'Unknown customer.' };
  if (query.error) return { ok: false, error: String(query.error_description || query.error).slice(0, 300) };
  if (String(query.admin_consent).toLowerCase() !== 'true') return { ok: false, error: 'Consent was not granted.' };
  if (!GUID.test(String(query.tenant || '')) || String(query.tenant).toLowerCase() !== customer.tenantId) return { ok: false, error: 'Consent came from a different tenant than this customer.' };
  return { ok: true, consent: { tenant: customer.tenantId, consentedAt: new Date().toISOString() } };
}

module.exports = { config, consentUrl, roleScript, checkCallback, ROLES };
