# Runbook

## Prerequisites
Windows, Git, Node.js 18+, Python 3.9+, PowerShell 7.2+ (toolkit; modules install via `scripts\Install-Prerequisites.ps1`), Azure CLI (deployment only).

## 1. Get the code and prove it works
```powershell
git clone https://github.com/kmckinnerneyeci/DSHC.git; cd DSHC
cd platform; node --test test/; cd ..          # expect 74 pass
cd ui; node --test test/; cd ..                # expect 10 pass
python tools/test_build_sharepoint_report.py   # expect 3 OK
pwsh -NoProfile -File scripts/Tests/Test-ReviewAccess.Offline.ps1   # expect 59 passed
```
Offline analysis demo: `python tools/analyze_export.py samples/PurviewReview-Synthetic`.

## 2. Run the platform locally
```powershell
node platform/server.js            # open the printed http://127.0.0.1:8780/#token=... link
```
Data: `%USERPROFILE%\PurviewPlatformData` (never commit). Demo mode: `$env:PLATFORM_DEMO=1; $env:PLATFORM_HOSTED=1; node platform/server.js --data <folder>`. Reseed an existing demo: set `PLATFORM_DEMO_RESEED=1`, restart, then unset.

## 3. Collect a tenant
- Preferred (hosted, app-only): in the app, Access check and collection > Connect tenant: send the consent link and the role script to the customer Global Administrator, then Run collection (about 15 minutes).
- Engineer with their own access: `scripts\Test-ReviewAccess.ps1`, then `scripts\Start-PurviewReview-AccessScoped.ps1` or `Start-PurviewReview.ps1`; import the output folder or zip.
- Administrator with other roles: generate a request pack in the app (or `scripts\New-ReadOnlyReviewRequest.ps1`), send, import the returned `RR-*.zip`.
- SharePoint folder/file detail: download the full-scan script from the app (untested live).

## 4. Reports and documents
```powershell
python tools/build_exec_report.py <export folder> --out <folder>   # Executive HTML + Word
python tools/build_sharepoint_report.py <export folder> --customer "Name"
node tools/app-docs/build.js       # rebuilds Overview, Technical Design, IT Briefing, Demo Guide into docs/deliverables
```
Edit content in `tools/app-docs/executive.js`, `technical.js`, `demo.js`; migration plan renders from `docs/MIGRATION-ECI-TENANT.md`.

## 5. Deploy to Azure (see `platform/infra/README.md`)
```powershell
az login --tenant <tenant-id>; az account set --subscription <id>
az deployment sub what-if --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
# build image from a CLEAN staging folder (platform without node_modules/infra/test, plus branding, tools, scripts)
az acr build --registry <acr> --image purview-platform:<tag> --file platform/Dockerfile <staging>
# update appImage in main.bicepparam, then
az deployment sub create --location eastus --template-file platform/infra/main.bicep --parameters platform/infra/main.bicepparam
```
Demo environment: same with `platform/infra/demo.bicepparam`. Next image tag after 0.82 carries toolkit 2.18.

## 6. Rotations and expiries
| Item | Expires | How |
|---|---|---|
| Collector certificate (`CN=ECI Purview Collector`) | Nov 2027 | New PFX to Key Vault `collector-pfx` / `collector-pfx-password`, replace `platform/config/collector-cert.b64` (public part), update the app registration, restart revision; customer-owned apps need the new public cert |
| Sign-in app client secret | 1 year from creation | `az ad app credential reset`, `az keyvault secret set auth-client-secret`, restart revision |
| Demo data | 30 days | Reseed (section 2) |

## 7. Working rules when changing code
Change any `.ps1`/`.psm1`: bump `# ToolkitVersion` in every script and both runners (`$expectedVersion`) in the same commit. New tenant calls only through `Invoke-ReadOnlyCommand` / `Get-ReviewGraphData`. Update `docs/CONTEXT.md` (Current state and handoff), `docs/BACKLOG.md` and `docs/PLAN-PLATFORM.md` in the same commit.

## 8. Troubleshooting
`docs/KNOWN-ISSUES.md`. Error 53003 in hosted collection = customer Conditional Access; use a request pack. Role group member lookup is slow (about 5 minutes) by design of the cmdlets.
