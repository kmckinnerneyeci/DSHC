// Runtime configuration from environment variables (App Service app settings / Container Apps env).
const path = require('path');

const env = (name, fallback) => (process.env[name] !== undefined && process.env[name] !== '' ? process.env[name] : fallback);

module.exports = {
  // Storage: account name in Azure (managed identity), or a connection string for local testing (Azurite).
  storageAccount: env('STORAGE_ACCOUNT'),
  storageConnectionString: env('STORAGE_CONNECTION_STRING'),
  dataContainer: env('DATA_CONTAINER', 'data'),
  scanQueue: env('SCAN_QUEUE', 'scan-requests'),
  clientsTable: env('CLIENTS_TABLE', 'clients'),
  runsTable: env('RUNS_TABLE', 'runs'),

  // Key Vault URL in Azure; for local testing, secrets come from env SECRET_<NAME_WITH_UNDERSCORES>.
  keyVaultUrl: env('KEY_VAULT_URL'),
  managedIdentityClientId: env('AZURE_CLIENT_ID'),

  partnerTenantId: env('PARTNER_TENANT_ID'),
  partnerAppId: env('PARTNER_APP_ID'),
  standaloneAppId: env('STANDALONE_APP_ID'),
  publicBaseUrl: (env('PUBLIC_BASE_URL', 'http://localhost:8080')).replace(/\/$/, ''),

  // Engine location inside the worker image (repo root that holds src/, scripts/, config/, report/).
  engineRoot: env('PHC_ENGINE_ROOT', path.resolve(__dirname, '../..')),
  pwsh: env('PWSH', 'pwsh'),
  scanCommand: env('PHC_SCAN_COMMAND'), // test override: a script with the same parameters as Invoke-TenantScan.ps1
  dlpCommand: env('PHC_DLP_COMMAND'),   // test override: a script with the same parameters as Invoke-DlpScan.ps1

  nightlyCount: parseInt(env('NIGHTLY_COUNT', '30'), 10),
  firstScanDelaySeconds: parseInt(env('FIRST_SCAN_DELAY_SECONDS', '600'), 10),
  devUser: env('DEV_USER'), // local testing only: skip App Service sign-in and act as this user
  port: parseInt(env('PORT', '8080'), 10),

  secretNames: {
    partnerAppSecret: 'partner-app-secret',
    partnerRefreshToken: 'partner-refresh-token',
    standaloneAppSecret: 'standalone-app-secret',
    standaloneCert: 'standalone-cert-pfx',
    signingKey: 'link-signing-key',
  },

  // Well-known IDs
  roles: {
    globalReader: 'f2ef992c-3afb-46b9-b7cf-a126ee74c451',
    securityReader: '5d6b6bb7-de71-4623-b4af-96380a352509',
    sharePointAdmin: 'f28a1f50-f6e7-4571-818b-6a12f2af6b6c',
  },
  // Delegated scopes pushed to GDAP clients with the Partner Center consents API.
  partnerConsentGrants: [
    { enterpriseApplicationId: '00000003-0000-0000-c000-000000000000', scope: 'Organization.Read.All,RoleManagement.Read.Directory,Group.Read.All,User.Read.All,AuditLog.Read.All,AuditLogsQuery.Read.All,SharePointTenantSettings.Read.All,InformationProtectionPolicy.Read,SecurityAlert.Read.All' },
    { enterpriseApplicationId: '00000002-0000-0ff1-ce00-000000000000', scope: 'Exchange.Manage' },
    { enterpriseApplicationId: '00000003-0000-0ff1-ce00-000000000000', scope: 'AllSites.Read' },
  ],
};
