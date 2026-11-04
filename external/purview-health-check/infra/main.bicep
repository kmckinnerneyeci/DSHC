// Microsoft 365 Data Security Health Check: all Azure resources.
// Deployed by deploy/Deploy-HealthCheck.ps1 in two phases:
//   phase 1 (deployApps=false): storage, Key Vault, registry, identity, logs, Container Apps environment
//   phase 2 (deployApps=true):  web app, scan job and nightly job, once the app registrations, secrets and images exist
// Everything runs on Azure Container Apps (consumption), so no App Service quota is needed.

@description('Short lowercase prefix for resource names, for example "phc".')
@minLength(2)
@maxLength(10)
param prefix string = 'phc'

param location string = resourceGroup().location

@description('Web app name (Container App name); part of its address.')
param webAppName string

@description('Your (MSP) Entra tenant ID. Staff sign in from this tenant only.')
param mspTenantId string = subscription().tenantId

@description('Built-in role definition IDs, looked up by name by the deploy script.')
param roleIds object

@description('Object ID of the person running the deployment; gets rights to write secrets into Key Vault.')
param deployerObjectId string

@description('Deploy the web app and the jobs (phase 2).')
param deployApps bool = false

@description('App registration used for staff sign-in to the web app.')
param signInAppId string = ''

@description('Multi-tenant partner scan app (GDAP clients). Empty if you have no GDAP clients yet.')
param partnerAppId string = ''

@description('Multi-tenant standalone scan app (clients without GDAP).')
param standaloneAppId string = ''

@description('Most scans that may run at the same time.')
@minValue(1)
@maxValue(5)
param maxParallelScans int = 3

@description('Clients queued by the nightly rotation.')
param nightlyCount int = 30

@description('When the nightly rotation runs, in UTC (06:00 UTC = 1-2 AM US Eastern).')
param nightlyCron string = '0 6 * * *'

@description('Image tag for the worker and web images.')
param imageTag string = 'latest'

@description('Web app instances kept running. 0 = scale to zero when idle (a few seconds to wake up).')
@minValue(0)
@maxValue(2)
param minWebReplicas int = 0

var uniq = uniqueString(resourceGroup().id)
var storageName = take('st${prefix}${uniq}', 24)
var kvName = take('kv-${prefix}-${uniq}', 24)
var acrName = take('acr${prefix}${uniq}', 50)

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${prefix}-logs-${uniq}'
  location: location
  properties: { sku: { name: 'PerGB2018' }, retentionInDays: 30 }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    supportsHttpsTrafficOnly: true
    encryption: { services: { blob: { enabled: true }, queue: { enabled: true, keyType: 'Account' }, table: { enabled: true, keyType: 'Account' } }, keySource: 'Microsoft.Storage' }
  }
}
resource blobSvc 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: { deleteRetentionPolicy: { enabled: true, days: 14 } }
}
resource dataContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobSvc
  name: 'data'
  properties: { publicAccess: 'None' }
}
resource queueSvc 'Microsoft.Storage/storageAccounts/queueServices@2023-05-01' = { parent: storage, name: 'default' }
resource scanQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' = { parent: queueSvc, name: 'scan-requests' }
resource tableSvc 'Microsoft.Storage/storageAccounts/tableServices@2023-05-01' = { parent: storage, name: 'default' }
resource clientsTable 'Microsoft.Storage/storageAccounts/tableServices/tables@2023-05-01' = { parent: tableSvc, name: 'clients' }
resource runsTable 'Microsoft.Storage/storageAccounts/tableServices/tables@2023-05-01' = { parent: tableSvc, name: 'runs' }

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: kvName
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: acrName
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

// One identity for the web app and both jobs.
resource appId 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-app-id'
  location: location
}

resource cae 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${prefix}-env-${uniq}'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: { customerId: logs.properties.customerId, sharedKey: logs.listKeys().primarySharedKey }
    }
  }
}

// ---------- role assignments ----------
var principal = appId.properties.principalId
resource rBlob 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, appId.id, roleIds.blobContributor)
  properties: { principalId: principal, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleIds.blobContributor) }
}
resource rQueue 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, appId.id, roleIds.queueContributor)
  properties: { principalId: principal, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleIds.queueContributor) }
}
resource rTable 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, appId.id, roleIds.tableContributor)
  properties: { principalId: principal, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleIds.tableContributor) }
}
// Writes the partner sign-in back when Microsoft rotates it, and stores the onboarding sign-in from Setup.
resource rKv 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, appId.id, roleIds.kvSecretsOfficer)
  properties: { principalId: principal, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleIds.kvSecretsOfficer) }
}
resource rAcr 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, appId.id, roleIds.acrPull)
  properties: { principalId: principal, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleIds.acrPull) }
}
resource rDeployerKv 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, deployerObjectId, roleIds.kvSecretsOfficer)
  properties: { principalId: deployerObjectId, roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleIds.kvSecretsOfficer) }
}

// ---------- apps (phase 2) ----------
var publicUrl = 'https://${webAppName}.${cae.properties.defaultDomain}'
var registry = [ { server: acr.properties.loginServer, identity: appId.id } ]
var appEnv = [
  { name: 'STORAGE_ACCOUNT', value: storage.name }
  { name: 'KEY_VAULT_URL', value: kv.properties.vaultUri }
  { name: 'AZURE_CLIENT_ID', value: appId.properties.clientId }
  { name: 'PARTNER_TENANT_ID', value: mspTenantId }
  { name: 'PARTNER_APP_ID', value: partnerAppId }
  { name: 'STANDALONE_APP_ID', value: standaloneAppId }
  { name: 'PUBLIC_BASE_URL', value: publicUrl }
  { name: 'NIGHTLY_COUNT', value: string(nightlyCount) }
]

resource web 'Microsoft.App/containerApps@2024-03-01' = if (deployApps) {
  name: webAppName
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${appId.id}': {} } }
  properties: {
    environmentId: cae.id
    configuration: {
      ingress: { external: true, targetPort: 8080, transport: 'auto', allowInsecure: false }
      registries: registry
      secrets: [
        { name: 'microsoft-provider-authentication-secret', keyVaultUrl: '${kv.properties.vaultUri}secrets/signin-app-secret', identity: appId.id }
      ]
    }
    template: {
      containers: [
        {
          name: 'web'
          image: '${acr.properties.loginServer}/phc-web:${imageTag}'
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: concat(appEnv, [ { name: 'PORT', value: '8080' }, { name: 'REQUIRE_PLATFORM_AUTH', value: 'true' } ])
          probes: [ { type: 'Liveness', httpGet: { path: '/healthz', port: 8080 }, periodSeconds: 30 } ]
        }
      ]
      scale: { minReplicas: minWebReplicas, maxReplicas: 2 }
    }
  }
  dependsOn: [ rAcr, rKv, rBlob, rQueue, rTable ]
}

// Staff sign-in: every page requires a Microsoft sign-in from your tenant, except the client-facing onboarding steps.
resource webAuth 'Microsoft.App/containerApps/authConfigs@2024-03-01' = if (deployApps) {
  parent: web
  name: 'current'
  properties: {
    platform: { enabled: true }
    globalValidation: {
      unauthenticatedClientAction: 'RedirectToLoginPage'
      redirectToProvider: 'azureactivedirectory'
      excludedPaths: [ '/healthz', '/standalone/start', '/standalone/consented', '/standalone/callback', '/static/style.css' ]
    }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          openIdIssuer: '${environment().authentication.loginEndpoint}${mspTenantId}/v2.0'
          clientId: signInAppId
          clientSecretSettingName: 'microsoft-provider-authentication-secret'
        }
        validation: { allowedAudiences: [ 'api://${signInAppId}', signInAppId ] }
      }
    }
    login: { preserveUrlFragmentsForLogins: false }
  }
}

var storageConn = 'DefaultEndpointsProtocol=https;AccountName=${storage.name};AccountKey=${storage.listKeys().keys[0].value};EndpointSuffix=${environment().suffixes.storage}'

// Starts one execution per waiting request, never more than maxParallelScans at once.
resource scanJob 'Microsoft.App/jobs@2024-03-01' = if (deployApps) {
  name: '${prefix}-scan'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${appId.id}': {} } }
  properties: {
    environmentId: cae.id
    configuration: {
      triggerType: 'Event'
      replicaTimeout: 7200
      replicaRetryLimit: 0
      eventTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
        scale: {
          minExecutions: 0
          maxExecutions: maxParallelScans
          pollingInterval: 30
          rules: [
            {
              name: 'scan-queue'
              type: 'azure-queue'
              metadata: { accountName: storage.name, queueName: 'scan-requests', queueLength: '1', queueLengthStrategy: 'visibleonly' }
              auth: [ { secretRef: 'queue-connection', triggerParameter: 'connection' } ]
            }
          ]
        }
      }
      secrets: [ { name: 'queue-connection', value: storageConn } ]
      registries: registry
    }
    template: {
      containers: [
        {
          name: 'worker'
          image: '${acr.properties.loginServer}/phc-worker:${imageTag}'
          resources: { cpu: json('1.0'), memory: '2Gi' }
          env: appEnv
        }
      ]
    }
  }
  dependsOn: [ rAcr, rBlob, rQueue, rTable, rKv ]
}

resource nightlyJob 'Microsoft.App/jobs@2024-03-01' = if (deployApps) {
  name: '${prefix}-nightly'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${appId.id}': {} } }
  properties: {
    environmentId: cae.id
    configuration: {
      triggerType: 'Schedule'
      replicaTimeout: 1800
      replicaRetryLimit: 1
      scheduleTriggerConfig: { cronExpression: nightlyCron, parallelism: 1, replicaCompletionCount: 1 }
      registries: registry
    }
    template: {
      containers: [
        {
          name: 'nightly'
          image: '${acr.properties.loginServer}/phc-worker:${imageTag}'
          command: [ 'node', 'app/worker/rotate.js' ]
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: appEnv
        }
      ]
    }
  }
  dependsOn: [ rAcr, rQueue, rTable, rKv ]
}

output webUrl string = publicUrl
output storageName string = storage.name
output keyVaultName string = kv.name
output acrName string = acr.name
