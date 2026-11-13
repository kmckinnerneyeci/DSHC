targetScope = 'resourceGroup'

param environmentName string
param location string
param appImage string
param publicIngress bool
@description('Entra group object ID allowed to use the app (empty = any signed-in user of the tenant).')
param allowedGroupId string = ''
param viewerGroupId string = ''
param collectorAppId string = ''

@description('Entra app registration (client) ID used for Container Apps sign-in. Empty leaves authentication off. The client secret is read from the Key Vault secret auth-client-secret, which must exist before deploying.')
param authClientId string = ''

var appName = 'ca-purview-platform-${environmentName}'
param tags object

var suffix = uniqueString(resourceGroup().id)
var storageName = take('stpurview${environmentName}${suffix}', 24)
var kvName = take('kv-pp-${environmentName}-${suffix}', 24)
var acrName = take('acrpurview${environmentName}${suffix}', 50)

// Built-in role definition IDs.
var roleBlobDataContributor = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
var roleKeyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'
var roleAcrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-purview-platform-${environmentName}'
  location: location
  tags: tags
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-purview-platform-${environmentName}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-purview-platform-${environmentName}'
  location: location
  kind: 'web'
  tags: tags
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
  }
}

// Customer data. Shared-key access is off: only Entra identities can read or write.
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  tags: tags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
    defaultToOAuthAuthentication: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    deleteRetentionPolicy: { enabled: true, days: 14 }
    containerDeleteRetentionPolicy: { enabled: true, days: 14 }
    isVersioningEnabled: true
  }
}

resource dataContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'platform'
  properties: { publicAccess: 'None' }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: kvName
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
    enablePurgeProtection: true
  }
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: acrName
  location: location
  tags: tags
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource blobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, identity.id, roleBlobDataContributor)
  scope: storage
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleBlobDataContributor)
  }
}

resource kvRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, identity.id, roleKeyVaultSecretsUser)
  scope: vault
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultSecretsUser)
  }
}

resource acrRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, identity.id, roleAcrPull)
  scope: registry
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleAcrPull)
  }
}

resource env 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-purview-platform-${environmentName}'
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

var roleJobsOperator = 'b9a307c4-5aa3-4b52-ba60-2b17c136cd7b'

var collectorSecrets = [
  { name: 'collector-pfx', keyVaultUrl: '${vault.properties.vaultUri}secrets/collector-pfx', identity: identity.id }
  { name: 'collector-pfx-password', keyVaultUrl: '${vault.properties.vaultUri}secrets/collector-pfx-password', identity: identity.id }
]
var jobName = 'caj-purview-collect-${environmentName}'

// One execution per collection run, so several customers can be collected at once. Started and stopped by the web app.
resource collectJob 'Microsoft.App/jobs@2024-03-01' = {
  name: jobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  dependsOn: [ acrRole, blobRole ]
  properties: {
    environmentId: env.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 7200
      replicaRetryLimit: 0
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      secrets: collectorSecrets
      registries: [
        { server: registry.properties.loginServer, identity: identity.id }
      ]
    }
    template: {
      containers: [
        {
          name: 'collect'
          image: appImage
          command: [ 'node', 'platform/jobrunner.js' ]
          resources: { cpu: json('1.0'), memory: '2Gi' }
          env: [
            { name: 'PLATFORM_BACKEND', value: 'azure' }
            { name: 'PLATFORM_HOSTED', value: '1' }
            { name: 'PLATFORM_COLLECTOR_APP_ID', value: collectorAppId }
            { name: 'PLATFORM_COLLECTOR_PFX_B64', secretRef: 'collector-pfx' }
            { name: 'PLATFORM_COLLECTOR_PFX_PASSWORD', secretRef: 'collector-pfx-password' }
            { name: 'AZURE_STORAGE_ACCOUNT', value: storage.name }
            { name: 'AZURE_STORAGE_CONTAINER', value: dataContainer.name }
            { name: 'AZURE_CLIENT_ID', value: identity.properties.clientId }
          ]
        }
      ]
    }
  }
}

resource jobsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(collectJob.id, identity.id, roleJobsOperator)
  scope: collectJob
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleJobsOperator)
  }
}

// One replica only: access checks and scoped runs still keep their job state in the app process.
resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  dependsOn: [ acrRole, blobRole, jobsRole ]
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: publicIngress
        targetPort: 8780
        transport: 'auto'
        allowInsecure: false
      }
      secrets: concat(empty(authClientId) ? [] : [ { name: 'auth-client-secret', keyVaultUrl: '${vault.properties.vaultUri}secrets/auth-client-secret', identity: identity.id } ], [
        { name: 'collector-pfx', keyVaultUrl: '${vault.properties.vaultUri}secrets/collector-pfx', identity: identity.id }
        { name: 'collector-pfx-password', keyVaultUrl: '${vault.properties.vaultUri}secrets/collector-pfx-password', identity: identity.id }
      ])
      registries: [
        { server: registry.properties.loginServer, identity: identity.id }
      ]
    }
    template: {
      containers: [
        {
          name: 'platform'
          image: appImage
          resources: { cpu: json('1.0'), memory: '2Gi' }
          env: [
            { name: 'PLATFORM_BACKEND', value: 'azure' }
            { name: 'PLATFORM_HOSTED', value: '1' }
            { name: 'PLATFORM_ALLOWED_HOSTS', value: '${appName}.${env.properties.defaultDomain},${appName}.internal.${env.properties.defaultDomain}' }
            { name: 'PLATFORM_ALLOWED_GROUP', value: allowedGroupId }
            { name: 'PLATFORM_VIEWER_GROUP', value: viewerGroupId }
            { name: 'PLATFORM_COLLECTOR_APP_ID', value: collectorAppId }
            { name: 'PLATFORM_COLLECTOR_PFX_B64', secretRef: 'collector-pfx' }
            { name: 'PLATFORM_COLLECTOR_PFX_PASSWORD', secretRef: 'collector-pfx-password' }
            { name: 'PLATFORM_PUBLIC_URL', value: 'https://${appName}.${env.properties.defaultDomain}' }
            { name: 'AZURE_STORAGE_ACCOUNT', value: storage.name }
            { name: 'AZURE_STORAGE_CONTAINER', value: dataContainer.name }
            { name: 'AZURE_CLIENT_ID', value: identity.properties.clientId }
            { name: 'AZURE_SUBSCRIPTION_ID', value: subscription().subscriptionId }
            { name: 'PLATFORM_JOB_RG', value: resourceGroup().name }
            { name: 'PLATFORM_JOB_NAME', value: collectJob.name }
            { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
          ]
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

resource auth 'Microsoft.App/containerApps/authConfigs@2024-03-01' = if (!empty(authClientId)) {
  parent: app
  name: 'current'
  properties: {
    platform: { enabled: true }
    globalValidation: {
      unauthenticatedClientAction: 'RedirectToLoginPage'
      redirectToProvider: 'azureactivedirectory'
      excludedPaths: [ '/healthz' ]
    }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: authClientId
          clientSecretSettingName: 'auth-client-secret'
          openIdIssuer: '${environment().authentication.loginEndpoint}${tenant().tenantId}/v2.0'
        }
      }
    }
  }
}

output storageAccount string = storage.name
output keyVault string = vault.name
output registryLoginServer string = registry.properties.loginServer
output appFqdn string = app.properties.configuration.ingress.fqdn
output identityClientId string = identity.properties.clientId
