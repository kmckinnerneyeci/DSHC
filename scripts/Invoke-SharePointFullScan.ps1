# ToolkitVersion: 2.18
<#
.SYNOPSIS
    SharePoint full collection: folders and files with unique (broken-inheritance) permissions, and who has access.
.DESCRIPTION
    Standalone and READ-ONLY. Downloaded from the ECI Purview Review app (Access check and collection > SharePoint full
    collection) and run by an administrator. It only issues GET requests (site list, document libraries, items, role
    assignments) and writes two files to the output folder:
      * SharePoint-FullCollection-<date>.json  collection package: import it on "Collection and imports"
      * SharePoint-ItemUniquePermissions-<date>.csv  same rows for tools/build_sharepoint_report.py --item-csv
    It needs PnP.PowerShell 2.x (Install-Module PnP.PowerShell -Scope CurrentUser) and an Entra app registration that has
    SharePoint Sites.Read.All (Sites.FullControl.All is needed to read item permissions), either:
      * app-only:  -ClientId <app id> -Tenant <tenant>.onmicrosoft.com -CertificateThumbprint <thumbprint>  (or -CertificatePath/-CertificatePassword)
      * delegated: -ClientId <app id> -Interactive    (the signed-in account must be a SharePoint administrator)
    The customer-owned app registration script in the ECI Purview Review app already creates a suitable app.
    Large tenants take hours: use -SiteUrl to scan chosen sites first, -MaxSites to cap a run, and -IncludeOneDrive only when needed.
.EXAMPLE
    .\Invoke-SharePointFullScan.ps1 -TenantAdminUrl https://contoso-admin.sharepoint.com -TenantId <tenant GUID> -ClientId 00000000-0000-0000-0000-000000000000 -Tenant contoso.onmicrosoft.com -CertificateThumbprint ABC123...
#>
[CmdletBinding()]
param(
    # The app fills in these three tokens when it serves the download for a customer.
    [string]$TenantAdminUrl = '__TENANT_ADMIN_URL__',
    [string]$TenantId = '__TENANT_ID__',
    [string]$ClientId = '__CLIENT_ID__',
    [string]$Tenant,
    [string]$CertificateThumbprint,
    [string]$CertificatePath,
    [securestring]$CertificatePassword,
    [switch]$Interactive,
    [string[]]$SiteUrl,
    [ValidateRange(0, 1000000)][int]$MaxSites = 0,
    [switch]$IncludeOneDrive,
    [string]$OutputPath = (Join-Path (Get-Location) 'SharePointFullScan')
)

$ErrorActionPreference = 'Continue'
$toolkitVersion = '2.18'
if (-not (Get-Module -ListAvailable PnP.PowerShell)) { throw 'Install PnP.PowerShell first: Install-Module PnP.PowerShell -Scope CurrentUser' }
Import-Module PnP.PowerShell -ErrorAction Stop
if (-not ($Interactive -or $CertificateThumbprint -or $CertificatePath)) { throw 'Choose a sign-in: -Interactive, -CertificateThumbprint or -CertificatePath (with -Tenant).' }
if (-not $Interactive -and -not $Tenant) { throw '-Tenant (for example contoso.onmicrosoft.com) is required for certificate sign-in.' }
New-Item -ItemType Directory -Path $OutputPath -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
if ($TenantAdminUrl -notmatch '^https://[a-z0-9-]+-admin\.sharepoint\.(com|us|cn)/?$') { throw 'Give -TenantAdminUrl, for example https://contoso-admin.sharepoint.com.' }
if ($ClientId -notmatch '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') { throw 'Give -ClientId (the Entra app registration to sign in with).' }

function Connect-Scan([string]$Url) {
    $p = @{ Url = $Url; ClientId = $ClientId; ReturnConnection = $true; ErrorAction = 'Stop' }
    if ($Interactive) { $p.Interactive = $true }
    else {
        $p.Tenant = $Tenant
        if ($CertificateThumbprint) { $p.Thumbprint = $CertificateThumbprint }
        else { $p.CertificatePath = $CertificatePath; if ($CertificatePassword) { $p.CertificatePassword = $CertificatePassword } }
    }
    Connect-PnPOnline @p
}

# GET only; follows OData paging.
function Get-RestPages($Conn, [string]$Url) {
    while ($Url) {
        $r = Invoke-PnPSPRestMethod -Method Get -Url $Url -Connection $Conn -ErrorAction Stop
        $v = if ($null -ne $r.value) { $r.value } elseif ($r.d -and $r.d.results) { $r.d.results } else { @() }
        $v
        $next = if ($r.'odata.nextLink') { $r.'odata.nextLink' } elseif ($r.d -and $r.d.__next) { $r.d.__next } else { $null }
        $Url = if ($next) { $next -replace '^https://[^/]+', '' } else { $null }
    }
}

$principalTypes = @{ 1 = 'User'; 2 = 'DistributionList'; 4 = 'SecurityGroup'; 8 = 'SharePointGroup' }
$rows = [System.Collections.Generic.List[object]]::new()
$failures = 0

$admin = Connect-Scan $TenantAdminUrl
$sites = @(Get-PnPTenantSite -Connection $admin -IncludeOneDriveSites:$IncludeOneDrive | Where-Object { $_.Url -notmatch '/(search|portals/hub|sites/appcatalog)$' -and $_.Template -notmatch '^(SRCHCEN|SPSMSITEHOST|REDIRECTSITE|APPCATALOG)' })
if ($SiteUrl) { $sites = @($sites | Where-Object { $SiteUrl -contains $_.Url.TrimEnd('/') -or $SiteUrl -contains $_.Url }) }
if ($MaxSites -gt 0) { $sites = @($sites | Select-Object -First $MaxSites) }
$tenantId = if ($TenantId -match '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') { $TenantId } else { "$(Get-PnPTenantId -TenantUrl $TenantAdminUrl -ErrorAction SilentlyContinue)" }
Write-Host ("Scanning {0} sites (read-only)." -f $sites.Count)

$n = 0
foreach ($s in $sites) {
    $n++
    Write-Host ("[{0}/{1}] {2}" -f $n, $sites.Count, $s.Url)
    try {
        $c = Connect-Scan $s.Url
        $webPath = ([uri]$s.Url).AbsolutePath.TrimEnd('/')
        $libs = @(Get-RestPages $c "$webPath/_api/web/lists?`$select=Id,Title,RootFolder/ServerRelativeUrl&`$expand=RootFolder&`$filter=BaseTemplate eq 101 and Hidden eq false")
        foreach ($l in $libs) {
            try {
                $items = Get-RestPages $c "$webPath/_api/web/lists(guid'$($l.Id)')/items?`$select=Id,FileRef,FileLeafRef,FileSystemObjectType,HasUniqueRoleAssignments&`$top=2000"
                foreach ($i in $items) {
                    if (-not $i.HasUniqueRoleAssignments) { continue }
                    $path = "$($i.FileRef)"
                    $base = [ordered]@{
                        SiteTitle = $s.Title; SiteUrl = $s.Url; Library = $l.Title
                        ObjectType = $(if ($i.FileSystemObjectType -eq 1) { 'Folder' } else { 'File' })
                        ObjectName = "$($i.FileLeafRef)"; ObjectPath = $path; ParentPath = ($path -replace '/[^/]+$', '')
                    }
                    try {
                        $ra = @(Get-RestPages $c "$webPath/_api/web/lists(guid'$($l.Id)')/items($($i.Id))/roleassignments?`$expand=Member,RoleDefinitionBindings")
                        if (-not $ra) { $rows.Add([pscustomobject]($base + [ordered]@{ PrincipalName = ''; PrincipalLoginName = ''; PrincipalType = ''; PermissionLevels = ''; Status = 'Success'; Error = '' })) }
                        foreach ($a in $ra) {
                            $levels = @($a.RoleDefinitionBindings | ForEach-Object { $_.Name } | Where-Object { $_ -and $_ -ne 'Limited Access' }) -join '; '
                            $pt = $principalTypes[[int]$a.Member.PrincipalType]
                            $rows.Add([pscustomobject]($base + [ordered]@{ PrincipalName = "$($a.Member.Title)"; PrincipalLoginName = "$($a.Member.LoginName)"; PrincipalType = $(if ($pt) { $pt } else { "$($a.Member.PrincipalType)" }); PermissionLevels = $levels; Status = 'Success'; Error = '' }))
                        }
                    }
                    catch { $failures++; $rows.Add([pscustomobject]($base + [ordered]@{ PrincipalName = ''; PrincipalLoginName = ''; PrincipalType = ''; PermissionLevels = ''; Status = 'Failed'; Error = $_.Exception.Message })) }
                }
            }
            catch { $failures++; Write-Warning "  Library '$($l.Title)' failed: $($_.Exception.Message)" }
        }
    }
    catch { $failures++; Write-Warning "  Site failed: $($_.Exception.Message)" }
}

$csv = Join-Path $OutputPath "SharePoint-ItemUniquePermissions-$stamp.csv"
$rows | Export-Csv -LiteralPath $csv -NoTypeInformation -Encoding UTF8
$account = if ($Interactive) { "$((Get-PnPConnection -ErrorAction SilentlyContinue).PSCredential.UserName)" } else { '' }
if (-not $account) { $account = "SharePoint full scan (app $ClientId)" }
$pkg = [ordered]@{
    schema = 'purview-collection-package/1'; area = 'SharePoint'; tenantId = $tenantId.ToLower()
    collectedAt = (Get-Date).ToUniversalTime().ToString('o'); collector = [ordered]@{ account = $account; machine = $env:COMPUTERNAME }
    toolkitVersion = $toolkitVersion
    datasets = @([ordered]@{ name = 'ItemUniquePermissions'; status = 'Success'; itemCount = $rows.Count; source = "Invoke-SharePointFullScan.ps1 ($($sites.Count) sites)"
            note = $(if ($failures) { "$failures site, library or item reads failed; see Status/Error columns and the console." } else { $null }); data = @($rows) })
}
$json = Join-Path $OutputPath "SharePoint-FullCollection-$stamp.json"
$pkg | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $json -Encoding UTF8
Write-Host ("Done: {0} permission rows from {1} sites, {2} failures." -f $rows.Count, $sites.Count, $failures)
Write-Host "Import this file on the customer's 'Collection and imports' page: $json"
