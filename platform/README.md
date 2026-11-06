# Purview review platform (first slice)

Customer projects, modular collection packages, a stored tenant snapshot and a licensing review. Local, zero dependencies, Node 18+. See `docs/PLAN-PLATFORM.md` for the roadmap.

## Run

```
node platform/server.js [--port 8780] [--data <folder>]
```

Default data folder is `%USERPROFILE%\PurviewPlatformData` (outside the repo; never commit it). The server binds to 127.0.0.1 only and prints a one-time URL with an API token, for example `http://127.0.0.1:8780/#token=...`.

## Workflow

1. Create a customer (name, tenant ID, optional SharePoint admin URL). Re-scans attach to the same customer.
2. Import collection packages, one per area. Any engineer with the right role can produce a package for their area; packages for a different tenant are rejected.
3. The snapshot merges per data set: the newest successful data set wins, and a newer failed one never erases older good data. Areas show current, partial, stale (over 30 days), failed or missing. Missing means not assessed.
4. The Licensing page compares purchased and assigned licences and the configuration found against licensed capabilities. It contains no pricing.
5. "Set current snapshot as baseline" records the package references for later comparison.

## Package format (`purview-collection-package/1`)

```json
{
  "schema": "purview-collection-package/1",
  "area": "Licensing",
  "tenantId": "<guid>",
  "collectedAt": "2026-11-04T12:00:00Z",
  "collector": { "account": "engineer@example.com" },
  "toolkitVersion": "1.9",
  "datasets": [ { "name": "SubscribedSkus", "status": "Success", "data": [] } ]
}
```

Dataset status is Success, Failed or Skipped. Success requires data. Packages containing secret-like keys are rejected.

Licensing data sets: `SubscribedSkus` (Graph `/subscribedSkus` value) and optional `UserLicenses` (`[{UserPrincipalName, AccountEnabled, SkuIds}]`) for per-user coverage.

## Convert an existing export

```
node platform/tools/pack-export.js <export folder> --tenant-id <guid> --out <folder> [--toolkit-version 1.9]
```

## Safety

Read-only with respect to tenants: the platform never connects to a tenant. Tenant data is stored only in the data folder. `config/license-map.json` plan names should be checked against Microsoft Learn before relying on them.

## Tests

```
cd platform; node --test test/
```
