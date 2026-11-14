# Plan: Ignite demo instance

Goal: a separate, self-contained copy of the platform for demonstrations at Ignite. It shows the full customer story (portfolio, baseline assessment, findings, trend, reports) on fictitious tenants. It never touches a real tenant and holds no real data.

## Decisions (confirmed by the user)
- Access: Azure instance, open link without sign-in (no Entra auth on the demo). It is the admin (consultant) experience, and the existing preview switch flips it to the account team view. Safe because it holds only synthetic data and collection is disabled.
- Hosting: separate Azure resource group (`environmentName = demo`) in the Brownbear subscription, same image, own storage account, no collector or Key Vault certificate. Local run (`node platform/server.js --data <demo folder>`) stays as the conference Wi-Fi fallback.

## Design
1. **Demo mode** (`PLATFORM_DEMO=1`). On start, if the data store has no customers, the app seeds the demo data. Collection, tenant onboarding, request packs and customer removal are disabled and hidden, with a "Demo data" badge in the sidebar. The consultant role is always available; the account team view still works through the existing preview switch. A reset action (admin) clears and reseeds.
2. **Seeder** (`tools/demo/seed.js`, stdlib only, deterministic PRNG so every environment looks the same). It writes through the real store and the real assessment pipeline, so the demo exercises production code, not mocked screens.
3. **Ten fictitious tenants** using Microsoft's standard fictitious company names (for example Contoso, Fabrikam, Adatum, Northwind Traders, Tailwind Traders, Woodgrove Bank, Proseware, Litware, Wide World Importers, Margie's Travel), each with a GUID tenant ID, `onmicrosoft.com` primary domain and a Microsoft-style tenant label. No names of real customers.
4. **Alignment spread.** Each tenant has a target maturity and a story:

   | Level | Tenants | Story |
   |---|---|---|
   | Advanced (about 85-95%) | 2 | Mature, a few residual gaps |
   | Good (65-80%) | 3 | Labels and DLP in place, retention and insider risk lagging |
   | Developing (40-60%) | 3 | Labels published, DLP in test, little retention |
   | Early (15-35%) | 2 | Audit on, almost nothing else |

   Tenants also differ in baseline tier (tier 1 to 3) and licence mix (E3, E5, E5 Compliance add-on, Copilot).
5. **History.** Each tenant gets 3 to 6 runs with random but seeded, back-dated times over the previous 6 months: the first run becomes the baseline, later runs apply improvements (and occasionally a regression) so the trend chart, "resolved since baseline" and the portfolio overview all have content. Some tenants have a stale area (older than 30 days) and one has a partial run, to show those states. Back-dating sets `collectedAt` on packages and `at` on assessment points.
6. **Data generation.** Base content comes from the synthetic sample plus generated datasets for every area (Tenant, Licensing, Exchange, SharePoint, InfoProtection, DLP, Lifecycle, eDiscovery, Audit, Risk, RBAC). A maturity value 0 to 1 drives what exists (label count and encryption, publishing, auto-labelling, DLP mode from none to simulation to enforce, retention coverage, insider risk, audit). Per run, maturity steps up so findings flip from fail to warn to pass in a believable order. All names, users and sites are synthetic; nothing is derived from a real export.
7. **Account team story.** Seed two pending customer requests and the request recipients so the approval-pending flow can be shown.
8. **Safety.** Generated data passes the same package validator (no secrets, tenant ID matches); the seeder refuses to run when `PLATFORM_BACKEND=azure` without `PLATFORM_DEMO=1`. Tests: seed twice yields identical output, ten customers, every tenant has a baseline and 3+ assessment points, scores spread across the four levels, no collection endpoint is reachable in demo mode.

## Build order
1. Seeder with generated datasets and maturity model (local only), tests.
2. Demo mode switches in the server and UI (badge, hide collection and onboarding, reset).
3. Bicep parameterisation for a second environment (`demo`), its own Entra app registration redirect and group.
4. Deploy, rehearse the walkthrough, local fallback package (zip of the data folder plus a start script).
5. Short demo script: portfolio overview, open a mature and an early tenant, baseline assessment, findings and trend, Environment Review export, account team view and the request flow.

## Timeline
Ignite is next week: steps 1 and 2 first (usable locally), then 3 and 4.

## Demo guide

docs/DEMO-GUIDE.md is the presenter walkthrough (areas, AI readiness and data security value). Update it when the seeded tenants or demo mode change.

The guide is also built as interactive HTML (docs/deliverables/ECI-Purview-Review-Demo-Guide.html, source 	ools/app-docs/demo.js, rebuilt by 
ode tools/app-docs/build.js). Keep it and the markdown in step.
