# Known issues and lessons learned (toolkit)

| Symptom | Cause | Fix (in v1.5) |
|---|---|---|
| `The parameter name "SelectProperty" is reserved for future use` | PowerShell reserves that name | Renamed to `-IncludeProperty` |
| Graph: `InteractiveBrowserCredential ... User canceled` | WAM sign-in window hidden behind terminal | Auto-fallback to device code; `-UseDeviceCode` switch |
| Most Exchange cmdlets "not available" | EXO only loads cmdlets your RBAC allows | Needs Global Reader or View-Only Org Mgmt + View-Only Audit Logs; scoped runner skips them |
| `Get-SPOTenant` unauthorized | Needs SharePoint Administrator | Graph `/admin/sharepoint/settings` fallback (needs `SharePointTenantSettings.Read.All`) |
| `Hashtable is not supported for serialization ... Keys must be strings` (Get-DlpSensitiveInformationType) | Non-string dictionary keys | `ConvertTo-SafeValue` normalises everything before JSON |
| Summary: `keys with different casing ('value' / 'Value')` | Deserialized enums emit both | `ConvertTo-SafeValue` renames dupes; `Get-Data` falls back to `-AsHashtable` |
| "Distribution status may not be accurate" warnings | List call with `-DistributionDetail` | `Invoke-ReviewDistributionCollection` re-reads per Identity |
| Same errors after an update | User replaced only some files | `# ToolkitVersion` stamp + runner check refuses mixed versions |
| `Get-ComplianceSecurityFilter` unauthorized | Needs Org Mgmt + eDiscovery Admin + `Connect-IPPSSession -EnableSearchOnlySession` (EXO module 3.9+) | Skipped in scoped run |
| `Get-InformationBarrierPoliciesApplicationStatus` fails `IBNotEnabledForTenant` | IB not enabled | Summary reports "Not enabled" as a finding |
| Cannot test PowerShell in authoring sandbox | No pwsh available there | Validate on first run; keep changes small |
