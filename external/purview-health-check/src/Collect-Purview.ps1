# Purview and Exchange inventory. Every policy, label and rule is captured with all of its settings.
# Requires ExchangeOnlineManagement 3.8.0 or later (Connect-* with -AccessToken), or certificate app-only for standalone tenants.

function Get-PhcExchangeConnection {
    <#
      Parameters for Connect-ExchangeOnline / Connect-IPPSSession, by how the tenant is reached:
        GDAP:       partner token + -DelegatedOrganization <customer>
        Direct:     the tenant admin's token + -UserPrincipalName <admin>
        Standalone: the app's own certificate + -Organization <tenant>.onmicrosoft.com (app-only)
    #>
    param($Settings, $Scan)
    $sa = Get-PhcStandaloneTenant -TenantId $Scan.tenant.id
    if ($sa) {
        if (-not $Scan.tenant.initialDomain) { throw 'Initial domain unknown; tenant collection must run first.' }
        return @{ AppId = $sa.AppId; Certificate = $sa.Certificate; Organization = $Scan.tenant.initialDomain }
    }
    $token = Get-PhcToken -Settings $Settings -TenantId $Scan.tenant.id -Scope 'https://outlook.office365.com/.default'
    if ($Scan.tenant.directUpn) { return @{ AccessToken = $token; UserPrincipalName = $Scan.tenant.directUpn } }
    return @{ AccessToken = $token; DelegatedOrganization = $Scan.tenant.id }
}

function Invoke-PhcCollectExchange {
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][System.Collections.IDictionary]$Scan)
    $conn = Get-PhcExchangeConnection -Settings $Settings -Scan $Scan
    Connect-ExchangeOnline @conn -ShowBanner:$false -ErrorAction Stop
    try {
        Invoke-PhcSection $Scan 'inventory.audit.config' {
            $a = Get-AdminAuditLogConfig
            $o = Get-OrganizationConfig
            [ordered]@{
                unifiedAuditLogIngestionEnabled = [bool]$a.UnifiedAuditLogIngestionEnabled
                mailboxAuditDisabled            = [bool]$o.AuditDisabled
                customerLockBoxEnabled          = [bool]$o.CustomerLockBoxEnabled
            }
        }
        Invoke-PhcSection $Scan 'inventory.audit.bypassMailboxes' {
            Get-MailboxAuditBypassAssociation -ResultSize Unlimited |
                Where-Object AuditBypassEnabled |
                ConvertTo-PhcItem -Type 'AuditBypassMailbox'
        }
        Invoke-PhcSection $Scan 'inventory.exchange.transportRules' {
            Get-TransportRule -ResultSize Unlimited | ConvertTo-PhcItem -Type 'TransportRule'
        }
        Invoke-PhcSection $Scan 'inventory.exchange.irmConfiguration' {
            Get-IRMConfiguration | ConvertTo-PhcItem -Type 'IrmConfiguration'
        }
        Invoke-PhcSection $Scan 'inventory.exchange.omeConfigurations' {
            Get-OMEConfiguration | ConvertTo-PhcItem -Type 'OmeConfiguration'
        }
        Invoke-PhcSection $Scan 'inventory.access.exchangeRoleGroups' {
            foreach ($g in Get-RoleGroup -ResultSize Unlimited) {
                $members = @(Get-RoleGroupMember -Identity $g.Identity -ResultSize Unlimited | ForEach-Object { "$($_.PrimarySmtpAddress)" ; if (-not $_.PrimarySmtpAddress) { "$($_.Name)" } } | Where-Object { $_ })
                ConvertTo-PhcItem -InputObject $g -Type 'ExchangeRoleGroup' -Extra @{ Members = $members; MemberCount = $members.Count }
            }
        }
    }
    finally { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue }
}

function Invoke-PhcCollectPurview {
    param([Parameter(Mandatory)]$Settings, [Parameter(Mandatory)][System.Collections.IDictionary]$Scan)
    $conn = Get-PhcExchangeConnection -Settings $Settings -Scan $Scan
    Connect-IPPSSession @conn -ShowBanner:$false -ErrorAction Stop
    try {
        # Information protection
        Invoke-PhcSection $Scan 'inventory.informationProtection.labels' {
            Get-Label | ConvertTo-PhcItem -Type 'SensitivityLabel'
        }
        Invoke-PhcSection $Scan 'inventory.informationProtection.labelPolicies' {
            Get-LabelPolicy | ConvertTo-PhcItem -Type 'LabelPolicy'
        }
        Invoke-PhcSection $Scan 'inventory.informationProtection.autoLabelPolicies' {
            $rules = @(Get-AutoSensitivityLabelRule)
            foreach ($p in Get-AutoSensitivityLabelPolicy) {
                $r = @($rules | Where-Object { "$($_.ParentPolicyName)" -eq $p.Name -or "$($_.Policy)" -eq "$($p.Guid)" } | ConvertTo-PhcItem -Type 'AutoLabelRule')
                $item = ConvertTo-PhcItem -InputObject $p -Type 'AutoLabelPolicy'
                $item.rules = $r
                $item
            }
        }

        # Data loss prevention
        Invoke-PhcSection $Scan 'inventory.dlp.policies' {
            $rules = @(Get-DlpComplianceRule)
            foreach ($p in Get-DlpCompliancePolicy -DistributionDetail) {
                $r = @($rules | Where-Object { "$($_.ParentPolicyName)" -eq $p.Name } | ConvertTo-PhcItem -Type 'DlpRule')
                $item = ConvertTo-PhcItem -InputObject $p -Type 'DlpPolicy'
                $item.rules = $r
                $item
            }
        }
        Invoke-PhcSection $Scan 'inventory.dlp.customSensitiveInfoTypes' {
            Get-DlpSensitiveInformationType | Where-Object { $_.Publisher -and $_.Publisher -notmatch '^Microsoft' } |
                ConvertTo-PhcItem -Type 'CustomSensitiveInfoType'
        }
        Invoke-PhcSection $Scan 'inventory.dlp.keywordDictionaries' {
            Get-DlpKeywordDictionary | ConvertTo-PhcItem -Type 'KeywordDictionary'
        }

        # Data lifecycle
        Invoke-PhcSection $Scan 'inventory.lifecycle.retentionPolicies' {
            $rules = @(Get-RetentionComplianceRule)
            foreach ($p in Get-RetentionCompliancePolicy -DistributionDetail) {
                $r = @($rules | Where-Object { "$($_.Policy)" -eq "$($p.Guid)" -or "$($_.Policy)" -eq $p.Name } | ConvertTo-PhcItem -Type 'RetentionRule')
                $item = ConvertTo-PhcItem -InputObject $p -Type 'RetentionPolicy'
                $item.rules = $r
                $item
            }
        }
        Invoke-PhcSection $Scan 'inventory.lifecycle.retentionLabels' {
            Get-ComplianceTag | ConvertTo-PhcItem -Type 'RetentionLabel'
        }
        Invoke-PhcSection $Scan 'inventory.lifecycle.adaptiveScopes' {
            Get-AdaptiveScope | ConvertTo-PhcItem -Type 'AdaptiveScope'
        }

        # Audit
        Invoke-PhcSection $Scan 'inventory.audit.retentionPolicies' {
            Get-UnifiedAuditLogRetentionPolicy | ConvertTo-PhcItem -Type 'AuditRetentionPolicy'
        }

        # eDiscovery, insider risk, communication compliance, alerts
        Invoke-PhcSection $Scan 'inventory.ediscovery.cases' {
            foreach ($c in Get-ComplianceCase) {
                $holds = @(Get-CaseHoldPolicy -Case $c.Identity -ErrorAction SilentlyContinue | ConvertTo-PhcItem -Type 'CaseHold')
                $item = ConvertTo-PhcItem -InputObject $c -Type 'EDiscoveryCase'
                $item.holds = $holds
                $item
            }
        }
        Invoke-PhcSection $Scan 'inventory.insiderRisk.policies' {
            Get-InsiderRiskPolicy | ConvertTo-PhcItem -Type 'InsiderRiskPolicy'
        }
        Invoke-PhcSection $Scan 'inventory.communicationCompliance.policies' {
            Get-SupervisoryReviewPolicyV2 | ConvertTo-PhcItem -Type 'CommunicationCompliancePolicy'
        }
        Invoke-PhcSection $Scan 'inventory.alerts.policies' {
            Get-ProtectionAlert | ConvertTo-PhcItem -Type 'AlertPolicy'
        }

        # Purview role groups and members
        Invoke-PhcSection $Scan 'inventory.access.purviewRoleGroups' {
            foreach ($g in Get-RoleGroup) {
                # The name can match more than one object (e.g. OrganizationManagement), so look members up by GUID.
                $gid = if ($g.Guid) { "$($g.Guid)" } elseif ($g.ExchangeObjectId) { "$($g.ExchangeObjectId)" } else { "$($g.Identity)" }
                $extra = @{}
                try {
                    $members = @(Get-RoleGroupMember -Identity $gid -ErrorAction Stop | ForEach-Object { if ($_.PrimarySmtpAddress) { "$($_.PrimarySmtpAddress)" } else { "$($_.Name)" } })
                    $extra = @{ Members = $members; MemberCount = $members.Count }
                } catch { $extra = @{ Members = @(); MemberCount = $null; MembersError = $_.Exception.Message.Split("`n")[0] } }
                ConvertTo-PhcItem -InputObject $g -Type 'PurviewRoleGroup' -Extra $extra
            }
        }
    }
    finally { Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue }
}
