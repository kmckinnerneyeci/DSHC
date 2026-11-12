using 'main.bicep'

param environmentName = 'dev'
param location = 'eastus'
param publicIngress = true
param appImage = 'acrpurviewdevuralr4ayww2fo.azurecr.io/purview-platform:0.39'
param authClientId = 'e27b1d1f-7c98-4c6a-a44b-0a5ddf91912b'

param allowedGroupId = '893b09fc-f69e-46f1-923d-6c9f09a431fa'
