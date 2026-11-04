# Microsoft 365 Data Security Health Check

Automated discovery and reporting for an MSP: inventories every Purview policy, privileged role and group
membership, and SharePoint and OneDrive sharing setting in a client tenant, records who changed each item and
when, scores it, and writes a branded Word report. Runs over GDAP; clients are scanned a few at a time
(default 3), never all at once.

## Web app (recommended for production)

Everything below can run from a PC, but the web app removes the command line entirely: staff onboard clients with
one click, scans run on their own (a queue keeps them to 2 or 3 at a time), and reports download from the browser.

Deploy it once, from this folder, in PowerShell 7 with the Azure CLI signed in to your MSP tenant
(as a subscription Owner who is also a Global Administrator or Privileged Role Administrator):

```powershell
az login
./deploy/Deploy-HealthCheck.ps1 -ResourceGroup rg-healthcheck -Location eastus -MaxParallelScans 3
# no GDAP clients yet? add -NoPartnerApp
```

Only members of the Entra group **Health Check Staff** can sign in to the web app (the script creates it and adds you; add other staff in Entra > Groups; `-StaffGroup` picks another group). It creates the app registrations, storage, Key Vault, container registry, and (all on Azure Container Apps, so no App Service quota is needed) the web app, the scan job and the
nightly job, builds the worker image and prints the web app address. Then open `<address>/setup`:

1. **Connect** the scan service account (GDAP only): sign in as the dedicated account in your GDAP security group.
2. **Clients**: GDAP clients appear automatically; click **Onboard** on each. For tenants without GDAP, use
   **Add standalone client** and either sign in as that tenant's Global Admin or send the link to its admin.

| Path | What it is |
| --- | --- |
| `app/web/` | Staff web app (Node, Express): Clients, Client detail, Activity, Setup, Settings, onboarding |
| `app/worker/worker.js` | Scan job: takes one client from the queue, runs the engine, builds the report, saves to storage |
| `app/worker/rotate.js` | Nightly job: refreshes the GDAP list, queues the clients whose last scan is oldest |
| `app/lib/` | Storage, Key Vault, Microsoft sign-in and onboarding code shared by both |
| `infra/main.bicep` | All Azure resources |
| `deploy/Deploy-HealthCheck.ps1` | One-command deployment; safe to re-run (`-RotateSecrets` renews secrets and certificate) |
| `Dockerfile` | Worker image: PowerShell 7, Exchange Online and PnP modules, Node 20, the engine |
| `Dockerfile.web` | Web app image |

Standalone clients use the app's own read-only access (certificate, application permissions) granted once by
their admin, who also gives the app Global Reader and Security Reader in their tenant. In standalone tenants the
SharePoint default link type, Anyone link expiry and per-site sharing settings need a SharePoint permission that
read-only access does not include, so those findings show as not evaluated. SharePoint DAG reports need a
Windows-only module and are not run by the worker.

Local testing of the web app and worker (no Azure): start the Azurite storage emulator, then run
`app/web/server.js` and `app/worker/worker.js` with `STORAGE_CONNECTION_STRING=UseDevelopmentStorage=true`,
`DEV_USER=you@yourmsp.com` and `PHC_SCAN_COMMAND=tests/Fake-TenantScan.ps1` (after `tests/New-SampleData.ps1`).

## DLP deep scan

A separate, on-demand scan. On a client's page, pick a baseline (general US privacy, healthcare (HIPAA) or
financial (PCI, GLBA)) and click **Run DLP scan**; results open in **Open DLP view** with six tabs:

- **Overview**: score, coverage, noisy rules, chain of custody, what to fix first
- **Coverage**: baseline data types by location: enforced, audit only, missing or not licensed
- **Policies**: one flowchart per policy (click a rule or outcome for its card: conditions, exceptions,
  actions, 30-day matches, overrides with justifications, false positives, alerts and how they were handled)
- **Noise**: rules ranked by override rate, false positives, alert load and overlap, each with a fix
- **Chain of custody**: detection, user decision, triage, evidence, retention, escalation
- **Recommendations**: everything, highest impact first

Each DLP scan also produces a separate Word report, the **DLP Review** (flowchart per policy, coverage grid,
rule tables, noise, chain of custody, recommendations), downloadable from the client page and the DLP view. The
health check report gains a section 6 with the DLP summary, coverage and top fixes from the latest DLP scan;
it is rebuilt automatically after each DLP scan. **Rebuild reports** rebuilds both.

Data sources: DLP policies and rules (Security & Compliance), Activity Explorer (falls back to the unified
audit log), Microsoft Defender DLP alerts (Graph, needs SecurityAlert.Read.All, added by the deploy script),
Entra managers (for approval rules). Settings in `config/dlp.json`; baselines in `config/dlp-baselines.json`
(add your own). From a PC: `./scripts/Invoke-DlpScan.ps1 -TenantId <id> -Baseline healthcare`.
Offline test: `pwsh tests/Test-Dlp.ps1`.

Confirm in the pilot: the Activity Explorer read role in your tenants, the activity names in
`config/dlp.json` (the scan keeps 25 raw records in `dlp-raw.json` for checking), and whether device evidence
storage is readable (shown as Unknown otherwise).

## What's here

| Path | What it does |
| --- | --- |
| `scripts/Initialize-PartnerConsent.ps1` | Pushes consent for the scan app into chosen clients (Partner Center consent API). Run once per client. |
| `scripts/Invoke-HealthCheckScan.ps1` | Scans the clients you pick (`-Client`, `-TenantId`), the next N due (`-Next`), or a nightly rolling window (`-Rolling`), 1 to 5 at a time (default 3). `-ListClients` shows last scan and score per client. `-WhatIf` shows what would run. `-Report` builds reports afterwards. |
| `scripts/Invoke-TenantScan.ps1` | Scans one client in its own process (used by the batch runner; can run by hand). |
| `scripts/New-ClientReport.ps1` | Builds the Word report from the latest stored scan. No tenant access needed. |
| `scripts/Invoke-DeepScan.ps1` | Client-approved deep scan: file-level permissions and, optionally, SharePoint DAG reports. Needs the client's own admin consent. |
| `src/` | Engine: auth (SAM over GDAP), collectors (Purview, Exchange, Entra, SharePoint, audit log), scan comparison, findings. |
| `config/findings.json` | The 48 findings: area, severity, license needed, why it matters, recommended fix. Edit wording freely. |
| `config/license-map.json` | Which service plans unlock which features. Verify plan names against your pilot tenants. |
| `config/settings.example.json` | Copy to `config/settings.json` and fill in. Thresholds, MSP branding, technician domains, batch size. |
| `report/generate-report.js` | Word report generator (Node + `docx`). |
| `tests/` | Offline sample client and test suite. `pwsh tests/Test-Offline.ps1` runs everything without a tenant. |

## How a scan works

1. **Collect** (`Invoke-TenantScan`): tenant and licensing, privileged access (Graph), Exchange settings, Purview
   policies (Security & Compliance PowerShell), SharePoint tenant settings and site inventory (PnP), and an audit
   log query (Graph). Each section that fails is recorded as a data gap, never as a failed finding.
2. **Compare** with the client's previous scan: field-level before/after for every item, including deletions.
3. **History**: audit events and scan comparisons are merged into `data/<tenantId>/history.json`.
4. **Evaluate** the 48 findings, licensed features only, and compute the score and grade.
5. **Report** on demand from the stored data.

Data layout: `data/<tenantId>/<scanId>/scan.json` (full inventory), `results.json` (findings and score),
`scan.log`; `data/<tenantId>/history.json`, `state.json`, `reports/`; `data/runs/<runId>.csv` (batch summaries).
This data is client-confidential: keep it on encrypted storage with access limited to the delivery team.

## Setup

1. **Scan host**: Windows or Linux with PowerShell 7.4+, Node 18+, and modules
   `ExchangeOnlineManagement` (3.8.0 or later), `PnP.PowerShell`, `Az.Accounts`, `Az.KeyVault`.
   For deep scans with DAG reports, also `Microsoft.Online.SharePoint.PowerShell` (Windows).
   Then `cd report && npm install`.
2. **Partner app** (partner tenant): multi-tenant app registration with the delegated permissions listed in
   `settings.example.json` -> `auth.consentGrants`, plus Microsoft Partner Center `user_impersonation`.
   Create a client secret.
3. **Service account**: dedicated partner-tenant user, MFA enforced, in the GDAP security group that holds
   Global Reader, Security Reader and (if the pilot shows it is needed) SharePoint Administrator.
4. **Refresh token**: sign in once as the service account through the app's authorization code flow
   (Microsoft's Secure Application Model sample) and store the refresh token and app secret in Key Vault.
   The scan host reads them with its managed identity.
5. Copy `config/settings.example.json` to `config/settings.json` and fill in IDs, Key Vault names,
   your company name, colors, logo and technician domains.
6. `./scripts/Initialize-PartnerConsent.ps1 -Client 'Pilot Client'` then
   `./scripts/Invoke-HealthCheckScan.ps1 -Client 'Pilot Client' -Report`.

## Standalone tenants (test tenants, clients without GDAP)

1. Register a second multi-tenant app ("direct" app) with the same delegated Graph, Exchange and SharePoint
   permissions as the partner app, without the Partner Center permission. Set "Allow public client flows" to Yes
   and create a secret. Put its ID in `auth.directAppId`, and its secret in `$env:PHC_DIRECT_APP_SECRET` (or Key Vault).
2. For each tenant: `./scripts/Connect-TestTenant.ps1 -Tenant contosotest.onmicrosoft.com`. Open the link, enter
   the code, sign in as that tenant's Global Administrator and consent for the organization.
3. Scan: `./scripts/Invoke-HealthCheckScan.ps1 -Direct -ListClients`, then
   `./scripts/Invoke-HealthCheckScan.ps1 -Direct -Client '*' -ThrottleLimit 2 -Report`.

The stored sign-in refreshes itself on each scan. Redo step 2 if the admin's password or MFA is reset.

## Pilot checklist (10 varied clients before going wide)

- [ ] Security & Compliance and Exchange connect with `-AccessToken` and `-DelegatedOrganization` in each.
- [ ] PnP connects to the SharePoint admin site with the delegated token; confirm the SharePoint scope in
      `auth.consentGrants` and whether Global Reader alone can list sites.
- [ ] Note any cmdlets returning access denied (eDiscovery cases, insider risk) and decide role vs. drop.
- [ ] Graph audit log queries succeed and complete within `history.waitMinutes` for typical tenants.
- [ ] Compare `licensing.servicePlans` in the scans with `license-map.json`; fix plan names.
- [ ] Check that the Copilot DLP detection (AI-01) recognizes a Copilot DLP policy in a tenant that has one.
- [ ] Time per client, to size `run.throttleLimit` and the nightly window.

## Running

```powershell
./scripts/Invoke-HealthCheckScan.ps1 -ListClients
./scripts/Invoke-HealthCheckScan.ps1 -Client 'Contoso*','Fabrikam Law' -ThrottleLimit 2 -Report
./scripts/Invoke-HealthCheckScan.ps1 -Next 3
./scripts/Invoke-HealthCheckScan.ps1 -Rolling -WindowMinutes 120     # nightly scheduled task
./scripts/New-ClientReport.ps1 -Client 'Contoso Dental*'
```

Change a threshold or a finding's wording, then re-score without rescanning:
`Import-Module ./src/PurviewHealthCheck.psm1; Invoke-PhcReevaluate -Settings (Get-PhcSettings ./config/settings.json) -TenantId <id>`.

## Deep scan (add-on)

GDAP allows delegated access only, and no delegated admin role can read every file's permissions. The deep scan
uses a second app that the client's Global Administrator consents in their own tenant, with a certificate:
Graph `Sites.Read.All` (application) and, only for DAG reports, SharePoint `Sites.FullControl.All`. Get the
client's written approval, run it for one client at a time, off-hours. Output: `deepscan.json`,
`deepscan-permissions.csv`, and the client is re-scored (finding SHR-11).

## Known limits

- Audit history reaches back 180 days on Audit Standard; the scan comparison history grows from the first scan.
- Site collection admin lists and per-site guest access come only from the deep scan.
- AI-01 detects Copilot DLP policies by looking for "Copilot" in the policy's settings; verify in the pilot.
- Service plan names in `license-map.json` change over time; review them quarterly.
