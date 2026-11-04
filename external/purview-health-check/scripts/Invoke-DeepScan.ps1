<#
.SYNOPSIS
  Client-approved deep scan: file-level permissions (who can open what, through which link or grant),
  and optionally SharePoint data access governance (DAG) reports.

.DESCRIPTION
  GDAP cannot grant this access. It uses a separate app that the CLIENT's Global Administrator consents
  in their own tenant (admin consent link), authenticating with a certificate:
    - Microsoft Graph application permission Sites.Read.All  (file-level permissions)
    - SharePoint application permission Sites.FullControl.All (only if -DagReports; SharePoint admin
      PowerShell needs it for app-only use)
  Get the client's written approval before running it. Run it for one client at a time, off-hours.
  A standard scan must exist first (it supplies the site list).

.EXAMPLE
  ./Invoke-DeepScan.ps1 -TenantId 11111111-2222-3333-4444-555555555555
.EXAMPLE
  ./Invoke-DeepScan.ps1 -TenantId $id -SiteUrl 'https://contoso.sharepoint.com/sites/Finance' -DagReports
#>
param(
    [Parameter(Mandatory)][string]$TenantId,
    [string[]]$SiteUrl,
    [switch]$IncludeOneDrive,
    [switch]$DagReports,
    [string]$SettingsPath = (Join-Path $PSScriptRoot '../config/settings.json')
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'src/PurviewHealthCheck.psm1') -Force
$settings = Get-PhcSettings -Path $SettingsPath
$cfg = $settings.deepScan

$cert = if ($cfg.certificateThumbprint) { Get-Item "Cert:\CurrentUser\My\$($cfg.certificateThumbprint)" }
        else { [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($cfg.certificatePath, $env:PHC_DEEPSCAN_CERT_PASSWORD) }

$state = Get-PhcTenantState -Settings $settings -TenantId $TenantId
if (-not $state.lastScanId) { throw 'Run a standard scan for this client first.' }
$tenantDir = Join-Path $settings.run.dataRoot $TenantId
$scan = ConvertFrom-PhcJsonFile (Join-Path $tenantDir "$($state.lastScanId)/scan.json")
$script:PhcLogFile = Join-Path $tenantDir 'deepscan.log'

$sites = @(Get-PhcPath $scan 'inventory.sharing.sites')
if ($SiteUrl) { $sites = @($sites | Where-Object { $SiteUrl -contains $_.settings.url }) }
elseif (-not ($IncludeOneDrive -or $cfg.includeOneDrive)) { $sites = @($sites | Where-Object { -not $_.settings.isOneDrive }) }
Write-PhcLog "Deep scan of $($sites.Count) sites for $($scan.tenant.name)"

$token = Get-PhcAppOnlyToken -TenantId $TenantId -ClientId $cfg.appId -Certificate $cert -Scope 'https://graph.microsoft.com/.default'
$tenantDomains = @($scan.tenant.defaultDomain, $scan.tenant.initialDomain) | Where-Object { $_ }

$items = [System.Collections.Generic.List[object]]::new()
$siteSummaries = [System.Collections.Generic.List[object]]::new()

foreach ($s in $sites) {
    $u = [uri]$s.settings.url
    $sum = [ordered]@{ site = $s.settings.url; itemsChecked = 0; sharedItems = 0; anyoneLinks = 0; orgLinks = 0; everyoneGrants = 0; guestGrants = 0; truncated = $false; error = $null }
    try {
        $site = Invoke-PhcGraph -Token $token -Uri "/sites/$($u.Host):$($u.AbsolutePath.TrimEnd('/'))"
        $drives = Invoke-PhcGraph -Token $token -Uri "/sites/$($site.id)/drives?`$select=id,name" -All
        foreach ($d in $drives) {
            $next = "https://graph.microsoft.com/v1.0/drives/$($d.id)/root/delta?`$select=id,name,webUrl,shared,file,folder,parentReference"
            while ($next) {
                $page = Invoke-PhcGraph -Token $token -Uri $next
                foreach ($it in @($page.value)) {
                    $sum.itemsChecked++
                    if (-not $it.shared) { continue }
                    $perms = Invoke-PhcGraph -Token $token -Uri "/drives/$($d.id)/items/$($it.id)/permissions" -All
                    $rows = foreach ($p in $perms) {
                        if (@($p.roles) -contains 'owner' -and -not $p.link) { continue }   # inherited site owners
                        $grantees = @($p.grantedToV2, @($p.grantedToIdentitiesV2)) | Where-Object { $_ }
                        $names = @($grantees | ForEach-Object { $_.user.email; $_.user.displayName; $_.siteUser.loginName; $_.siteUser.displayName; $_.group.displayName; $_.siteGroup.displayName } | Where-Object { $_ })
                        $kind = if ($p.link) { "link:$($p.link.scope)" } else { 'grant' }
                        $everyone = [bool]($names | Where-Object { $_ -match '^Everyone|spo-grid-all-users|c:0\(\.s\|true' })
                        $guest = [bool]($names | Where-Object { $_ -match '#ext#' -or ($_ -match '@' -and -not ($tenantDomains | Where-Object { $names -match [regex]::Escape($_) })) })
                        if ($p.link.scope -eq 'anonymous') { $sum.anyoneLinks++ }
                        if ($p.link.scope -eq 'organization') { $sum.orgLinks++ }
                        if ($everyone) { $sum.everyoneGrants++ }
                        if ($guest) { $sum.guestGrants++ }
                        [ordered]@{ kind = $kind; roles = (@($p.roles) -join ','); grantees = ($names | Select-Object -Unique) -join '; '; expires = $p.expirationDateTime; everyone = $everyone; guest = $guest }
                    }
                    if ($rows) {
                        $sum.sharedItems++
                        $items.Add([ordered]@{ site = $s.settings.url; path = $it.webUrl; name = $it.name; isFolder = [bool]$it.folder; permissions = @($rows) })
                    }
                    if ($sum.itemsChecked -ge [int]$cfg.maxItemsPerSite) { $sum.truncated = $true; $next = $null; break }
                }
                if ($next) { $next = $page.'@odata.nextLink' }
            }
        }
    }
    catch { $sum.error = $_.Exception.Message; Write-PhcLog "  $($s.settings.url): $($sum.error)" 'WARN' }
    $siteSummaries.Add($sum)
    Write-PhcLog ("  {0}: {1} items, {2} shared, {3} Anyone links, {4} Everyone grants" -f $sum.site, $sum.itemsChecked, $sum.sharedItems, $sum.anyoneLinks, $sum.everyoneGrants)
}

$deep = [ordered]@{
    scannedAt      = (Get-Date).ToUniversalTime().ToString('o')
    sites          = $siteSummaries.ToArray()
    everyoneGrants = @($siteSummaries | Where-Object { $_.everyoneGrants -gt 0 } | ForEach-Object { [ordered]@{ site = $_.site; principal = 'Everyone or Everyone except external users'; count = $_.everyoneGrants } })
    dagReports     = @()
}

if ($DagReports -or $cfg.dagReports) {
    try {
        Import-Module Microsoft.Online.SharePoint.PowerShell -ErrorAction Stop
        Connect-SPOService -Url $scan.tenant.sharePointAdminUrl -ClientId $cfg.appId -TenantId $TenantId -Certificate $cert
        $dagDir = Join-Path $tenantDir 'dag'; New-Item -ItemType Directory $dagDir -Force | Out-Null
        # Download reports finished since the last run, then start fresh snapshots for next time.
        foreach ($r in @(Get-SPODataAccessGovernanceInsight)) {
            $rid = $r.ReportId; if (-not $rid) { $rid = $r.Id }
            if ("$($r.Status)" -match 'Completed' -and $rid) {
                Export-SPODataAccessGovernanceInsight -ReportID $rid -DownloadPath $dagDir
                $deep.dagReports += [ordered]@{ name = $r.Name; reportId = "$rid"; createdUtc = "$($r.CreatedDateTime)"; path = $dagDir }
            }
        }
        $stamp = (Get-Date).ToString('yyyyMMdd')
        Start-SPODataAccessGovernanceInsight -ReportEntity EveryoneExceptExternalUsers -ReportType Snapshot -Name "PHC-EEEU-$stamp" | Out-Null
        foreach ($w in 'SharePoint', 'OneDriveForBusiness') {
            Start-SPODataAccessGovernanceInsight -ReportEntity PermissionedUsers -Workload $w -ReportType Snapshot -Name "PHC-Permissioned-$w-$stamp" -CountOfUsersMoreThan ([int]$settings.thresholds.oversharedSiteUsers) | Out-Null
            Start-SPODataAccessGovernanceInsight -ReportEntity SharingLinks_Anyone -Workload $w -ReportType RecentActivity -Name "PHC-Anyone-$w-$stamp" | Out-Null
        }
        Disconnect-SPOService
    }
    catch { Write-PhcLog "DAG reports: $($_.Exception.Message)" 'WARN'; $deep.dagError = $_.Exception.Message }
}

Save-PhcJson -Object $deep -Path (Join-Path $tenantDir 'deepscan.json')
Save-PhcJson -Object $items.ToArray() -Path (Join-Path $tenantDir 'deepscan-items.json')
$items | ForEach-Object { $i = $_; foreach ($p in $i.permissions) { [pscustomobject]@{ Site = $i.site; Item = $i.path; Access = $p.kind; Roles = $p.roles; Grantees = $p.grantees; Expires = $p.expires; Everyone = $p.everyone; Guest = $p.guest } } } |
    Export-Csv -Path (Join-Path $tenantDir 'deepscan-permissions.csv') -NoTypeInformation

$r = Invoke-PhcReevaluate -Settings $settings -TenantId $TenantId
Write-Host "Deep scan saved. Re-scored: $($r.score) ($($r.grade))."
