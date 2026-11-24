# Moving the platform from the Brownbear POC to ECI's tenant

Status: plan, not yet executed (written 23 Nov 2026, platform image 0.82, toolkit 2.17).
Audience: ECI IT (sections 1 to 4), the platform owner (sections 5 to 8).
Cost figures are internal planning estimates from published Azure list prices (East US, Nov 2026). They are not for customer-facing material. Confirm with the Azure pricing calculator and ECI's agreement before budgeting.

## 1. What this is, in two paragraphs

An internal web app for ECI consultants. It stores Microsoft Purview configuration snapshots for customers, assesses them against the ECI baseline and produces reports. It runs as a Container App in one resource group, with a Container Apps Job that runs the read-only collections. Consultants sign in with their ECI Entra account; the account team gets a read-only role through a second group.

The app reads customer tenants through one multi-tenant Entra app registration (the "collector") that signs in with a certificate. Today both that app and the sign-in app live in the Brownbear tenant. For real customers they must live in ECI's tenant (with publisher verification) so customer admins see ECI as the publisher when they approve it.

## 2. What ECI IT needs to provide

| # | Item | Detail |
|---|---|---|
| 1 | Azure subscription | One subscription (or an empty resource group scope) in ECI's tenant. The deployment creates its own resource group `rg-purview-platform-<env>` and touches nothing else. |
| 2 | Deployment rights | The deploying engineer needs **Owner** on the subscription for the first deployment (it creates role assignments), or Contributor plus User Access Administrator. Rights can be reduced after go-live. |
| 3 | Resource providers registered | Microsoft.App, Microsoft.ContainerRegistry, Microsoft.KeyVault, Microsoft.Storage, Microsoft.OperationalInsights, Microsoft.Insights, Microsoft.ManagedIdentity. |
| 4 | Region | East US today. Choose the region ECI prefers for data residency; Container Apps Jobs and the other services are available in all main regions. |
| 5 | Entra rights | An account with **Application Administrator** or Cloud Application Administrator to create two app registrations (section 5), and a Global Administrator once to grant admin consent on the sign-in app if ECI blocks user consent. |
| 6 | Two security groups | Consultants (full access) and Account Team (read-only). Send the object IDs. |
| 7 | Publisher verification | ECI's verified Cloud Partner Program (MPN) ID, the domain `eci.com` verified on the tenant (confirm it shows as Verified under Entra, Custom domain names, and that the collector app's publisher domain is `eci.com`), and an MPN account admin who is also Application Administrator to complete verification on the collector app. This is the longest lead item, so start it first. |
| 8 | Network and policy | Outbound internet from the Container Apps environment to: login.microsoftonline.com, graph.microsoft.com, outlook.office365.com and ps.compliance.protection.outlook.com (Exchange and Purview), *.sharepoint.com, and for image builds mcr.microsoft.com, github.com, powershellgallery.com and registry.npmjs.org. Confirm Azure Policy does not block public ingress on Container Apps, or agree the alternative (section 3). |
| 9 | Name / URL | Either accept the generated `*.azurecontainerapps.io` address or provide a custom domain (recommended: `purviewreview.eci.com`, a CNAME to the Container App plus a managed or uploaded certificate) and certificate. A custom domain avoids changing the redirect URIs and the customer consent link if the app is ever rebuilt. |
| 10 | Data approval | The app stores customer tenant configuration (user principal names, site names, policy settings; no mail or file content). IT or security sign-off on storage, retention (blob versioning, 14-day soft delete) and who can read it. |
| 11 | Operations | Cost centre and tags, a budget alert, who owns certificate rotation (collector certificate expires Nov 2027) and who gets alerts. |
| 12 | Demo environment (required) | A second environment that shows the account team (read-only) experience, for showing the product to customers without exposing any customer data. It has no collector, no collection job, no collector secrets: separate resource group, its own storage, synthetic data only, no connection to any tenant, no collector certificate. Same subscription is fine. **Locked down in production:** Entra sign-in is required, limited to the same two groups as the main app, the consultants (admin) group and the account team (viewer) group, using the same sign-in app registration (add the demo URL as a second redirect). Nobody outside those groups can open it. |

## 3. Resources to be created and estimated monthly cost

Everything is defined in `platform/infra` (Bicep). Estimates assume one production environment, East US, a handful of consultants, a few hundred collections a year.

| Resource | Size / SKU | Estimated per month | Notes |
|---|---|---|---|
| Container App (web) | 1 vCPU, 2 GiB, one replica always on, consumption plan | $20 to $75 | Billed per second; idle rate applies when it is not handling work. The first 180,000 vCPU-seconds and 360,000 GiB-seconds each month are free per subscription. Worst case (always active) about $72. |
| Container Apps Job (collections) | 1 vCPU, 2 GiB, about 15 minutes per run | $1 to $3 | About $0.03 per run; no idle charge. |
| Container Apps environment | Consumption | $0 | No charge for the environment itself. |
| Container Registry | Basic | $5 | About $0.17 per day. |
| Storage account | Standard LRS, blob, versioning on | $1 to $3 | A few GB of JSON snapshots. |
| Key Vault | Standard | under $1 | Pay per operation; a few secrets. |
| Log Analytics + Application Insights | Pay-as-you-go, 30-day retention | $0 to $5 | First 5 GB per month free; then about $2.30 per GB. |
| Managed identity, Entra app registrations, groups | n/a | $0 | |
| **Production total** | | **about $30 to $90 (planning figure $60)** | About $360 to $1,100 per year. |
| Demo environment (required) | Same app in demo mode, no job, no secrets | $20 to $50 | Share the production registry to save about $5. Holds synthetic data only. |

Optional, only if ECI policy requires them (all add cost):
- **Front Door Standard + WAF** in front of the app: about $35 per month base plus usage.
- **Private endpoints** (storage, Key Vault, registry) and a VNet-integrated environment: about $7.30 per month per endpoint plus the VNet environment work. Removes public network access to the data stores; the app itself still needs inbound access for consultants.
- **Defender for Cloud** plans on the subscription, per ECI standard.

Not required: any Microsoft 365 or Purview licence for the app itself. The tenants being assessed carry their own licences. No SQL, no VM, no Premium SKU.

**Production plus demo: about $50 to $140 per month (planning figure $90).**

Costs not included: engineering time for the migration and ongoing patching of the container image (Node, PowerShell and Python base layers).

## 4. How the environment is protected (for the IT review)

- Read-only against customer tenants: the toolkit allow-lists `Get-*` cmdlets and HTTP GET. The collector holds read roles (Global Reader, Compliance Administrator, Security Reader) and read application permissions. One SharePoint application role (Sites.FullControl.All) is needed to read SharePoint tenant settings; the toolkit never writes.
- Sign-in through Container Apps authentication (Entra, single tenant), restricted to the consultants group; account team group is read-only and cannot download raw tenant data.
- No stored shared keys: storage shared-key access is off; the app reaches storage, Key Vault and the registry through a user-assigned managed identity with least-privilege roles.
- Secrets (sign-in client secret, collector certificate and password) live in Key Vault with purge protection and 30-day soft delete.
- Customer data stays in the storage account; the AI review and report downloads are consultant-only.

## 5. Moving it: what changes and what does not

| Moves as-is | Is recreated in ECI's tenant | Is rebuilt |
|---|---|---|
| Source code and Bicep (repo) | Resource group and all Azure resources (new names, new FQDN) | Container image (new registry) |
| Report templates, baseline, branding | Sign-in app registration (new client ID) | Collector certificate and secrets in Key Vault |
| Customer data, if wanted (blob copy) | Collector app registration (**new app ID**) | `platform/config/collector-cert.b64` (public certificate) |
| | Consultant and account team groups (new object IDs) | |

**Important consequence of the new collector app ID:** any customer already connected through the Brownbear collector has approved a different application. Each of them must approve the new app (consent link) and rerun the role script so the new service principal holds the read roles. Customers who use their own app registration (customer-owned app option) only need the new certificate uploaded, or can keep working if you reuse the certificate. If the POC only holds test tenants, start clean and skip this.

## 6. Migration steps

Commands are the intended path and have not been run end to end in ECI's tenant; run `what-if` first.

**A. Prepare (ECI IT plus platform owner)**
1. IT supplies the items in section 2; register the resource providers.
2. Start publisher verification (MPN ID, `eci.com` verified) in parallel; it can take days.
3. Create the two security groups; note their object IDs.

**B. Entra app registrations (in ECI's tenant)**
1. Sign-in app, single tenant, ID token issuance on, `groupMembershipClaims = SecurityGroup`, web redirect added after step C2:
   `az login --tenant <eci-tenant-id>`
   `az ad app create --display-name "ECI Purview Platform" --sign-in-audience AzureADMyOrg --enable-id-token-issuance true`
   `az ad app update --id <appId> --set groupMembershipClaims=SecurityGroup`
   Create a client secret (1 year) and keep it for step C3: `az ad app credential reset --id <appId> --years 1`.
2. Collector app, multi-tenant (`AzureADMultipleOrgs`), no client secret, certificate only. Application permissions to add: Microsoft Graph Organization.Read.All, Directory.Read.All, RoleManagement.Read.Directory, User.Read.All, SharePointTenantSettings.Read.All; Office 365 SharePoint Online Sites.Read.All and Sites.FullControl.All; Office 365 Exchange Online Exchange.ManageAsApp. Redirect URIs: `https://<app fqdn>/onboard/consented` (add after step C2).
3. Generate a new self-signed collector certificate (2 years) and keep the PFX and its password for Key Vault. Upload only the public key to the app.
4. Complete publisher verification on the collector app.

**C. Deploy**
1. Copy `platform/infra/main.bicepparam`, set `environmentName` (for example `prod`), `location`, the two group IDs and the new sign-in app client ID (`authClientId`) and collector app ID (`collectorAppId`); leave `appImage` as the quickstart placeholder for the first pass.
2. `az deployment sub create --location <region> --template-file platform/infra/main.bicep --parameters <param file>`. Read the app FQDN from the output (or `az containerapp show`), then add `https://<fqdn>/.auth/login/aad/callback` to the sign-in app and the `/onboard/consented` URI to the collector app.
3. Put the secrets in the new Key Vault (the deploying user needs Key Vault Secrets Officer; the app identity already has Secrets User): `auth-client-secret`, `collector-pfx` (base64 of the PFX), `collector-pfx-password`.
4. Build the image in the new registry from a clean staging folder (see `platform/infra/README.md`): `az acr build --registry <acr> --image purview-platform:<tag> --file platform/Dockerfile <staging>`.
5. Set `appImage` to the new tag and redeploy the Bicep. Check `/healthz` returns 200 and that sign-in works for a consultant and for an account team member.
6. Deploy the demo environment: `platform/infra/demo.bicepparam` (set `demo = true`, the image tag and region, plus `authClientId`, `allowedGroupId` and `viewerGroupId` so sign-in is on; add the demo callback URL to the sign-in app and its client secret to the demo Key Vault as `auth-client-secret`). It seeds synthetic customers on first start and forces the read-only account team role, so it has no collector app, job or certificate and never touches a customer tenant. Confirm it loads and that no download offers real data.
7. Replace `platform/config/collector-cert.b64` with the new public certificate (base64 DER), rebuild and redeploy (this is what the customer-owned app script uploads).

**D. Data (only if real data exists in the POC)**
1. Give the migrating engineer Storage Blob Data Contributor on both storage accounts.
2. `azcopy login`, then `azcopy copy "https://<old>.blob.core.windows.net/platform" "https://<new>.blob.core.windows.net/platform" --recursive`. Shared keys are off, so use Entra sign-in.
3. Customer records carry a consent record for the old collector. Reconnect each tenant (section 5).

**E. Validate**
1. Add a test customer, approve the new collector, run the role script, and complete one hosted collection; confirm the run shows Succeeded or completed with gaps with expected gaps only.
2. Download the Executive report, Environment Review and AI review data.
3. Confirm viewer restrictions with an account team test user.
4. Confirm the monthly budget alert is attached to the resource group.

**F. Cut over and decommission**
1. Tell consultants the new address; keep the Brownbear environment read-only for two weeks as a fallback.
2. Disable the Brownbear collector app, then delete the Brownbear resource group, both Entra apps and the Brownbear Key Vault (purge protection: remember its 30-day retention).
3. Update the repo: `platform/infra/*.bicepparam`, `platform/config/collector-cert.b64`, `docs/CONTEXT.md`, the Technical Design and Executive Overview (rebuild with `node tools/app-docs/build.js`).

**Rollback:** until step F2, the Brownbear environment is untouched and remains the working system.

## 7. Follow-up items worth deciding with ECI IT

- Certificate lifecycle: 2-year collector certificate with a calendar reminder 60 days before expiry; sign-in client secret 1 year (or move to a federated credential later).
- Run the Bicep from a pipeline (GitHub Actions with OIDC) instead of by hand; the delivery process is manual today.
- Demo access: in production the demo requires sign-in and is limited to the consultants and account team groups. It holds synthetic data only, so the lock is about keeping the product walkthrough internal, not protecting customer data.
- `groupMembershipClaims = SecurityGroup` is limited to about 200 groups per token; if consultants are in more, switch to "groups assigned to the application".
- Add budget and availability alerts (Container App restarts, failed job executions).

## 8. Information to send back to the platform owner

Tenant ID, subscription ID, region, resource group naming, the two group object IDs, sign-in app client ID, collector app ID, final URL, and confirmation that publisher verification is complete.

## 9. Removing the Brownbear collector from customer tenants

Every customer that approved the POC collector has an enterprise application (service principal) in their tenant whose **Application (client) ID is `d642a046-13b7-4408-9585-953e957db764`**. That ID is the same in every tenant, so it is the identifier to look for. Which customers are affected: each customer in the app whose Access check and collection page shows a connected tenant (consent recorded, not "customer app"). Customers that use their own app registration are not affected.

Do this after the new collector is approved and a collection has succeeded, so there is no gap. A Global Administrator or Application Administrator in the customer tenant (or ECI's delegated admin) runs it:

```powershell
Connect-MgGraph -TenantId <customer tenant ID> -Scopes 'Application.ReadWrite.All','RoleManagement.ReadWrite.Directory'
$sp = Get-MgServicePrincipal -Filter "appId eq 'd642a046-13b7-4408-9585-953e957db764'"
$sp | Select-Object DisplayName, Id, AppId
Get-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $sp.Id | Select-Object ResourceDisplayName, AppRoleId   # what it held
Remove-MgServicePrincipal -ServicePrincipalId $sp.Id
```

Deleting the service principal also removes its application permissions and its Global Reader, Compliance Administrator and Security Reader role assignments. Portal alternative: Entra admin centre, Enterprise applications, filter on the application ID, Properties, Delete. Check Purview and Exchange role groups afterward in case the principal was added there by hand. Deleted service principals can be restored for 30 days, so wait that long before treating the clean-up as final.

Last step on the ECI side: delete the Brownbear "ECI Purview Collector (POC)" app registration (step F2); until then the tenant-side removal is the only thing that cuts off access.
