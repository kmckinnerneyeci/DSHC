# Environment and access inventory

No secret values are recorded here or in the repo. IDs below already appear in `platform/infra/*.bicepparam`.

## Azure (Brownbear POC subscription, East US)
| Item | Name / ID | Notes |
|---|---|---|
| Resource group (main) | `rg-purview-platform-dev` | Storage, Key Vault, ACR, Container App `ca-purview-platform-dev`, Job `caj-purview-collect-dev`, Log Analytics, App Insights, managed identity |
| Main URL | `https://ca-purview-platform-dev.delightfulmoss-feb5860d.eastus.azurecontainerapps.io` | Entra sign-in required |
| Resource group (demo) | `rg-purview-platform-demo` | Synthetic data only |
| Demo URL | `https://ca-purview-platform-demo.salmoncliff-2292f693.eastus.azurecontainerapps.io` | Image 0.69 at last record; bring to current image |
| Container registry | `acrpurviewdevuralr4ayww2fo.azurecr.io` | Image `purview-platform:0.82` |

## Entra (Brownbear tenant; all must be recreated in ECI's tenant)
| Item | ID | Purpose |
|---|---|---|
| Sign-in app `ECI Purview Platform (POC)` | `e27b1d1f-7c98-4c6a-a44b-0a5ddf91912b` | Container Apps authentication |
| Collector app `ECI Purview Collector (POC)` | `d642a046-13b7-4408-9585-953e957db764` | Multi-tenant, certificate sign-in; Graph read, SharePoint `Sites.Read.All` + `Sites.FullControl.All`, `Exchange.ManageAsApp`. Connected customers hold a consent for this ID and must re-consent after migration; remove it afterwards (`docs/MIGRATION-ECI-TENANT.md` section 9) |
| Group `ECI Purview Platform Users (POC)` | `893b09fc-f69e-46f1-923d-6c9f09a431fa` | Consultants (full access) |
| Group `ECI Purview Platform - Account Team (Read-only)` | `614ab5d7-ff7e-4f65-ac7c-9ad8b1516c2e` | Read-only viewers |

## Secrets and where they live
| Secret | Location |
|---|---|
| Sign-in client secret | Key Vault `auth-client-secret` |
| Collector PFX and password | Key Vault `collector-pfx`, `collector-pfx-password` |
| Collector public certificate | Repo `platform/config/collector-cert.b64` |
| Local copy of certificate (non-exportable) | Kevin's CurrentUser\My store (thumbprint is not secret); **disappears with his laptop, which is fine because the hosted PFX is the working copy** |

## Needs a new owner (not in the repo)
1. Azure subscription owner / Entra Application Administrator on the Brownbear tenant, or the decision to retire it after migration.
2. Membership of both Entra groups (add the successor and account team).
3. Source documents in OneDrive/SharePoint: ELLA IQ Data Protect Onboarding Playbook v2.1 and Operating Model v1.2; `Purview and AI.docx` original (SharePoint: MicrosoftModernWorkplace / Shared Documents / General / Purview). Copy to a shared location the successor owns.
4. Customer tenants already consented to the Brownbear collector (list is in the platform's customer records, not in git).
5. GitHub repository `kmckinnerneyeci/DSHC` (private): transfer ownership or add the successor as admin; check Actions and branch settings.
6. Microsoft Partner (MPN) ID and domain verification for publisher verification (ECI IT / partner admin).
7. The reviewer account used for the Oct 2026 review and its Purview role groups.
