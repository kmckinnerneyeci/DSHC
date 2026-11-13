using 'main.bicep'

param environmentName = 'dev'
param location = 'eastus'
param publicIngress = true
param appImage = 'acrpurviewdevuralr4ayww2fo.azurecr.io/purview-platform:0.56'
param authClientId = 'e27b1d1f-7c98-4c6a-a44b-0a5ddf91912b'

param allowedGroupId = '893b09fc-f69e-46f1-923d-6c9f09a431fa'
param collectorAppId = 'd642a046-13b7-4408-9585-953e957db764'
param viewerGroupId = '614ab5d7-ff7e-4f65-ac7c-9ad8b1516c2e'
