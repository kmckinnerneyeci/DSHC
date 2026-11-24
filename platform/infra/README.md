# Hosting the platform on Azure

Bicep for the hosted environment. It creates its own resource group (`rg-purview-platform-<env>`) and touches nothing else in the subscription.

| Resource | Purpose |
|---|---|
| Storage account + `platform` container | Customer data (blobs). Shared-key access off, versioning and soft delete on. |
| Key Vault (RBAC, purge protection) | Secrets. The app identity can read secrets only. |
| Container registry (Basic) | App image. Pulled with the managed identity, no admin user. |
| Container Apps environment + app | Runs `platform/server.js` with one replica. Public ingress with Container Apps Entra sign-in (consultants group; optional read-only account team group). |
| Container Apps Job | Same image, entrypoint `platform/jobrunner.js`; one execution per hosted collection. The web identity is Container Apps Jobs Operator on it. |
| Log Analytics + Application Insights | Logs and telemetry. |
| User-assigned managed identity | Blob Data Contributor on the storage account, Secrets User on the vault, AcrPull on the registry. |

Key Vault holds the auth client secret and the collector certificate (`collector-pfx`, `collector-pfx-password`). Parameters in `main.bicepparam`: `appImage`, `allowedGroupId`, `viewerGroupId`, `collectorAppId`, auth client ID.

## Deploy
```
az login --tenant <tenant-id>
az account set --subscription <subscription-id>
az deployment sub what-if --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
az deployment sub create  --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
```
Build the image from a clean staging folder (`platform` without `node_modules`, `infra` and `test`, plus `branding`, `tools`, `scripts`; building from the repo root fails on long paths), then update `appImage` and redeploy:
```
az acr build --registry <registry> --image purview-platform:<tag> --file platform/Dockerfile <staging folder>
```

## Open items
- The collector Entra app lives in the Brownbear tenant for the POC; move it to ECI's tenant (with publisher verification) before real customers. Plan, IT requirements, steps and cost estimate: `docs/MIGRATION-ECI-TENANT.md`. Its certificate expires Nov 2027; rotate the Key Vault secrets before then.
- Access checks, scoped runs and request packs still run inside the web app process (single replica); only app-only collections run as Jobs.
