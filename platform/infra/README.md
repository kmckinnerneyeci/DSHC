# Hosting the platform on Azure

Bicep for the hosted environment. It creates its own resource group (`rg-purview-platform-<env>`) and touches nothing else in the subscription.

| Resource | Purpose |
|---|---|
| Storage account + `platform` container | Customer data (blobs). Shared-key access off, versioning and soft delete on. |
| Key Vault (RBAC, purge protection) | Secrets. The app identity can read secrets only. |
| Container registry (Basic) | App image. Pulled with the managed identity, no admin user. |
| Container Apps environment + app | Runs `platform/server.js` with one replica. Ingress is **internal only** until `publicIngress` is set. |
| Log Analytics + Application Insights | Logs and telemetry. |
| User-assigned managed identity | Blob Data Contributor on the storage account, Secrets User on the vault, AcrPull on the registry. |

## Deploy
```
az login --tenant <tenant-id>
az account set --subscription <subscription-id>
az deployment sub what-if --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
az deployment sub create  --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
```
Build and push the image (from the repo root), then update `appImage`:
```
az acr build --registry <registry> --image purview-platform:<tag> --file platform/Dockerfile .
```

## Not ready for users yet
- The server still binds to 127.0.0.1 and trusts a start-up token. Hosted mode (bind 0.0.0.0, Host allow-list, Entra sign-in for the ECI consultants group) must be added before `publicIngress` is turned on.
- Job state and the collection runner are still in the app process (single replica). Collection moves to Container Apps Jobs in a later phase.
