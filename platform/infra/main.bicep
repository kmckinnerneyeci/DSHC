// Purview platform, hosted environment. Deploy at subscription scope; creates its own resource group only.
//   az deployment sub what-if --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
targetScope = 'subscription'

@description('Short environment name used in resource names, for example "prod" or "dev".')
@minLength(2)
@maxLength(8)
param environmentName string = 'dev'

param location string = 'eastus'

@description('Container image for the app. The default is a placeholder until the first image is pushed to the registry.')
param appImage string = 'mcr.microsoft.com/k8se/quickstart:latest'

@description('False keeps the app reachable only inside the Container Apps environment. Set true only after Entra sign-in is in front of the app.')
param publicIngress bool = false

@description('Entra group object ID allowed to use the app (empty = any signed-in user of the tenant).')
param allowedGroupId string = ''
@description('Entra group object ID for the read-only account team view (assessment, findings, reports, licensing). Empty disables it.')
param viewerGroupId string = ''
param collectorAppId string = ''
@description('Deploy the demo instance (seeded fictitious data, account team view, no sign-in, no collection).')
param demo bool = false

@description('Entra app registration (client) ID for sign-in. Empty leaves authentication off.')
param authClientId string = ''

param tags object = {
  app: 'purview-platform'
  owner: 'ECI Purview consulting'
  environment: environmentName
}

var rgName = 'rg-purview-platform-${environmentName}'

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: rgName
  location: location
  tags: tags
}

module platform 'resources.bicep' = {
  name: 'purview-platform-${environmentName}'
  scope: rg
  params: {
    environmentName: environmentName
    location: location
    appImage: appImage
    publicIngress: publicIngress
    allowedGroupId: allowedGroupId
    viewerGroupId: viewerGroupId
    collectorAppId: collectorAppId
    demo: demo
    authClientId: authClientId
    tags: tags
  }
}

output resourceGroup string = rg.name
output storageAccount string = platform.outputs.storageAccount
output keyVault string = platform.outputs.keyVault
output registry string = platform.outputs.registryLoginServer
output appUrl string = platform.outputs.appFqdn
