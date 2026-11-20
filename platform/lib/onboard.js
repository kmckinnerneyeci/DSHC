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

// ---- Customer-owned app registration -------------------------------------------------------------------------
// Alternative to the shared multi-tenant app: the customer Global Administrator creates the app registration in
// their own tenant, uploads ECI's PUBLIC certificate (the private key stays in ECI's Key Vault, no secret is
// exchanged) and sends back the application (client) ID. All values are resolved by name at run time.
const GRAPH_PERMS = [
  ['Organization.Read.All', 'Tenant name, domains and licence plans (licensing and the starting point of every check).'],
  ['Directory.Read.All', 'Users, groups and role membership, so licence coverage and standing administrators can be assessed.'],
  ['RoleManagement.Read.Directory', 'Which accounts hold privileged roles such as Global Administrator and the Purview roles.'],
  ['User.Read.All', 'User licence assignments, to check Purview licensing per user.'],
  ['SharePointTenantSettings.Read.All', 'SharePoint and OneDrive tenant sharing settings.'],
];
const SPO_PERMS = [
  ['Sites.Read.All', 'Site inventory: which sites carry a sensitivity label (labels only, no file content).'],
  ['Sites.FullControl.All', 'Required by SharePoint to read tenant settings through its tenant API (a read-only application role does not exist for it). The review only issues read requests.'],
];
const EXO_PERMS = [['Exchange.ManageAsApp', 'Lets the app sign in to Exchange Online and Purview (Security and Compliance) PowerShell. It gives no access on its own; it is limited by the Entra roles below.']];
const ROLE_WHY = {
  'Global Reader': 'Read-only view of Microsoft 365 configuration across Exchange, SharePoint and Purview.',
  'Compliance Administrator': 'Needed to read Purview settings (DLP, retention, auto-labeling, sensitivity labels, audit configuration). Exchange and Purview PowerShell only expose those to compliance roles; Global Reader alone is not enough. The review only runs Get commands.',
  'Security Reader': 'Read-only access to security alerts and settings that relate to DLP and insider risk.',
};
const APP_NAME = 'ECI Purview Review Collector';

function certB64() {
  if (process.env.PLATFORM_COLLECTOR_CERT_CER_B64) return process.env.PLATFORM_COLLECTOR_CERT_CER_B64.trim();
  try { return require('fs').readFileSync(require('path').join(__dirname, '..', 'config', 'collector-cert.b64'), 'utf8').trim(); } catch { return ''; }
}

function appRegScript(customer = {}) {
  const tid = customer.tenantId || '<customer tenant ID>';
  const roles = ROLES.map((r) => `@{ Name = '${r.name}'; Id = '${r.templateId}' }`).join(', ');
  const q = (a) => a.map((p) => `'${p[0]}'`).join(', ');
  return String.raw`# Run once as a Global Administrator of this tenant, in Azure Cloud Shell (PowerShell) or PowerShell 7.
# Creates the "${APP_NAME}" app registration with read-only permissions and the ECI certificate (public part only).
# Needs only the Microsoft.Graph.Authentication module (already present in Cloud Shell).
$ErrorActionPreference = 'Stop'
$tenantId = '${tid}'
$appName  = '${APP_NAME}'
$certB64  = '${certB64() || '<ECI public certificate - base64>'}'
Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null
Connect-MgGraph -TenantId $tenantId -Scopes 'Application.ReadWrite.All','AppRoleAssignment.ReadWrite.All','RoleManagement.ReadWrite.Directory','Organization.Read.All' -NoWelcome
$org = (Invoke-MgGraphRequest -Method GET -Uri 'https://graph.microsoft.com/v1.0/organization').value | Select-Object -First 1
if ($org.id -ne $tenantId) { throw "Connected to $($org.displayName) ($($org.id)), not the expected tenant $tenantId. Sign in again." }
"Connected to: $($org.displayName) ($($org.id))"
function Get-Sp($appId) { (Invoke-MgGraphRequest -Method GET -Uri ('https://graph.microsoft.com/v1.0/servicePrincipals?$filter=appId eq ''' + $appId + '''')).value | Select-Object -First 1 }
$resources = @(
  @{ Name = 'Microsoft Graph';   AppId = '00000003-0000-0000-c000-000000000000'; Roles = @(${q(GRAPH_PERMS)}) },
  @{ Name = 'SharePoint';        AppId = '00000003-0000-0ff1-ce00-000000000000'; Roles = @(${q(SPO_PERMS)}) },
  @{ Name = 'Exchange Online';   AppId = '00000002-0000-0ff1-ce00-000000000000'; Roles = @(${q(EXO_PERMS)}) }
)
# 1. Resolve the permission IDs by name in this tenant.
$access = @(); $grants = @()
foreach ($r in $resources) {
  $rsp = Get-Sp $r.AppId
  if (-not $rsp) { throw "$($r.Name) service principal not found in this tenant." }
  $ids = @()
  foreach ($n in $r.Roles) {
    $role = $rsp.appRoles | Where-Object { $_.value -eq $n -and $_.allowedMemberTypes -contains 'Application' } | Select-Object -First 1
    if (-not $role) { throw "Permission $n not found on $($r.Name)." }
    $ids += @{ id = $role.id; type = 'Role' }; $grants += @{ Resource = $rsp; RoleId = $role.id; Name = $n }
  }
  $access += @{ resourceAppId = $r.AppId; resourceAccess = $ids }
}
# 2. Create the app registration (single tenant) with the ECI certificate. No client secret is created.
$app = (Invoke-MgGraphRequest -Method GET -Uri ('https://graph.microsoft.com/v1.0/applications?$filter=displayName eq ''' + $appName + '''')).value | Select-Object -First 1
if ($app) { "App registration already exists: $($app.appId)" }
else {
  $body = @{ displayName = $appName; signInAudience = 'AzureADMyOrg'; requiredResourceAccess = $access
             keyCredentials = @(@{ type = 'AsymmetricX509Cert'; usage = 'Verify'; key = $certB64; displayName = 'ECI collector certificate' }) } | ConvertTo-Json -Depth 8
  $app = Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/applications' -Body $body -ContentType 'application/json'
  "Created app registration: $($app.appId)"
}
$sp = Get-Sp $app.appId
if (-not $sp) { $sp = Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/servicePrincipals' -Body (@{ appId = $app.appId } | ConvertTo-Json) -ContentType 'application/json'; Start-Sleep 10 }
# 3. Grant admin consent for the application permissions.
foreach ($g in $grants) {
  $b = @{ principalId = $sp.id; resourceId = $g.Resource.id; appRoleId = $g.RoleId } | ConvertTo-Json
  try { Invoke-MgGraphRequest -Method POST -Uri "https://graph.microsoft.com/v1.0/servicePrincipals/$($sp.id)/appRoleAssignments" -Body $b -ContentType 'application/json' | Out-Null; "Granted $($g.Name)" }
  catch { $m = "$($_.Exception.Message) $($_.ErrorDetails.Message)"; if ($m -match 'already exists|Permission being assigned already exists') { "Already granted: $($g.Name)" } else { Write-Warning "$($g.Name): $m" } }
}
# 4. Give the app the read roles that Exchange Online and Purview PowerShell check.
foreach ($role in @(${roles})) {
  $b = @{ principalId = $sp.id; roleDefinitionId = $role.Id; directoryScopeId = '/' } | ConvertTo-Json
  try { Invoke-MgGraphRequest -Method POST -Uri 'https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments' -Body $b -ContentType 'application/json' | Out-Null; "Assigned role: $($role.Name)" }
  catch { $m = "$($_.Exception.Message) $($_.ErrorDetails.Message)"; if ($m -match 'already exists|conflicting object') { "Already assigned: $($role.Name)" } else { Write-Warning "$($role.Name): $m" } }
}
# 5. Values to send back to ECI (no secrets).
$initial = ($org.verifiedDomains | Where-Object { $_.isInitial } | Select-Object -First 1).name
$default = ($org.verifiedDomains | Where-Object { $_.isDefault } | Select-Object -First 1).name
''
'Send these values to ECI:'
"  Tenant ID:                 $($org.id)"
"  Application (client) ID:   $($app.appId)"
"  Primary domain:            $default"
"  SharePoint admin URL:      https://$($initial -replace '\.onmicrosoft\.com$','')-admin.sharepoint.com"`.replace(/\r/g, '');
}

function emailText(customer = {}) {
  const row = (p) => `  - ${p[0]}: ${p[1]}`;
  return `Subject: Microsoft Purview review: app registration for read-only collection${customer.name ? ` (${customer.name})` : ''}

Hello,

To complete the Microsoft Purview review we need read-only access to your Microsoft 365 configuration. Rather than signing in as an administrator for every collection, a Global Administrator creates one app registration in your tenant. You own it, you can see exactly what it can do, and you can remove it at any time. This email explains what it needs and why, gives you the script that creates it, and lists the four values we need back.

What the review reads
Configuration only: sensitivity labels, DLP, retention, auto-labeling, sharing and access settings, licensing, and audit and activity summaries. It does not read the content of mail or files, and it does not change any setting.

Who needs to do this
A Global Administrator of your tenant (about 10 minutes). The script asks them to sign in and consent to the creation of the app, the permission grants and the role assignments below.

What the script creates
1. An app registration named "${APP_NAME}" (single tenant). No client secret is created. It signs in with a certificate: the script uploads ECI's public certificate only; the private key stays in ECI's Azure Key Vault and is never sent to you.
2. These application permissions, with admin consent granted:
Microsoft Graph
${GRAPH_PERMS.map(row).join('\n')}
SharePoint
${SPO_PERMS.map(row).join('\n')}
Exchange Online
${EXO_PERMS.map(row).join('\n')}
3. These Microsoft Entra roles, assigned to the app:
${ROLES.map((r) => row([r.name, ROLE_WHY[r.name]])).join('\n')}

How to run it
1. Sign in to https://portal.azure.com as a Global Administrator of your tenant and open Azure Cloud Shell (PowerShell). Or use PowerShell 7 with the Microsoft.Graph.Authentication module.
2. Paste the script below and press Enter. Sign in when prompted and accept the permission request (the script itself needs Application.ReadWrite.All, AppRoleAssignment.ReadWrite.All and RoleManagement.ReadWrite.Directory for the sign-in only; they are not given to the new app).
3. The last lines print the values to send us.

What to send back to us (no secrets)
  - Tenant ID
  - Application (client) ID
  - Primary domain (for example contoso.com)
  - SharePoint admin URL (for example https://contoso-admin.sharepoint.com)
Please send these by email; none of them can be used to sign in without our certificate.

The script
----------------------------------------------------------------
${appRegScript(customer)}
----------------------------------------------------------------

Good to know
  - To remove access at any time, delete the app registration "${APP_NAME}" in Microsoft Entra ID (App registrations) and its enterprise application. The role assignments go with it.
  - The SharePoint permission "Sites.FullControl.All" is broader than the review needs because Microsoft offers no read-only application role for SharePoint tenant settings. The review only issues read requests, and you can see this in the SharePoint audit log. If you prefer not to grant it, tell us; SharePoint tenant settings will then be partly assessed through Microsoft Graph only.
  - Some organisations restrict app sign-ins with Conditional Access. If you apply policies to workload identities or restrict sign-ins by location, please allow the app (or ask us for our outbound IP address).
  - Collected exports are stored in ECI's Purview review platform for your tenant only, visible to the ECI account team, and deleted when the engagement ends.
  - Use of Microsoft Purview features is subject to your Microsoft licensing; the review does not create any Microsoft charges.

Please reply with the four values, or let me know if you would like to walk through it together.

Thank you,
Kevin McKinnerney
Microsoft Purview Principal Consultant
ECI
`;
}

if (require.main === module && process.argv.includes('--email')) process.stdout.write(emailText({}));

module.exports = { config, consentUrl, roleScript, checkCallback, ROLES, certB64, appRegScript, emailText };
