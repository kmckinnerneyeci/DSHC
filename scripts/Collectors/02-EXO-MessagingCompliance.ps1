# ToolkitVersion: 2.12
<#
  Phase: Exchange  -  audit config, encryption (IRM/OME/Customer Key), mail flow rules, journaling,
  MRM, Privileged Access, audit ingestion sample, optional mailbox hold/archive inventory.
  READ-ONLY. Dot-sourced by Start-PurviewReview.ps1 after Connect-ExchangeOnline.
#>
$area = 'Exchange'

# ---- Org-level settings (AuditDisabled, AutoExpandingArchiveEnabled, CustomerLockBoxEnabled, etc.)
Invoke-ReviewCollection -Area $area -Name 'OrganizationConfig'   -Command 'Get-OrganizationConfig'
Invoke-ReviewCollection -Area $area -Name 'AdminAuditLogConfig'  -Command 'Get-AdminAuditLogConfig'
Invoke-ReviewCollection -Area $area -Name 'AcceptedDomains'      -Command 'Get-AcceptedDomain'

# ---- Encryption / rights management
Invoke-ReviewCollection -Area $area -Name 'IRMConfiguration'     -Command 'Get-IRMConfiguration'
Invoke-ReviewCollection -Area $area -Name 'OMEConfiguration'     -Command 'Get-OMEConfiguration'
Invoke-ReviewCollection -Area $area -Name 'RMSTemplates'         -Command 'Get-RMSTemplate'
Invoke-ReviewCollection -Area $area -Name 'CustomerKeyMailboxPolicies'      -Command 'Get-DataEncryptionPolicy'
Invoke-ReviewCollection -Area $area -Name 'CustomerKeyMultiWorkloadPolicies' -Command 'Get-M365DataAtRestEncryptionPolicy'

# ---- Mail flow (rules applying encryption, labels, disclaimers, or bypassing DLP) and journaling
Invoke-ReviewCollection -Area $area -Name 'TransportRules'       -Command 'Get-TransportRule' -Parameters @{ ResultSize = 'Unlimited' }
Invoke-ReviewCollection -Area $area -Name 'JournalRules'         -Command 'Get-JournalRule'

# ---- Messaging records management (legacy MRM retention policies and tags)
Invoke-ReviewCollection -Area $area -Name 'MRMRetentionPolicies' -Command 'Get-RetentionPolicy'
Invoke-ReviewCollection -Area $area -Name 'MRMRetentionTags'     -Command 'Get-RetentionPolicyTag'

# ---- Privileged access management (approval policies only)
Invoke-ReviewCollection -Area $area -Name 'PAMApprovalPolicies'  -Command 'Get-ElevatedAccessApprovalPolicy'

# ---- Confirm audit records are flowing (last 48h; operation metadata only, no user detail exported)
Invoke-ReviewCollection -Area $area -Name 'UALIngestionSample' -Command 'Search-UnifiedAuditLog' -NoParameterFallback `
    -Parameters @{ StartDate = (Get-Date).AddDays(-2); EndDate = (Get-Date); ResultSize = 25 } `
    -IncludeProperty CreationDate, RecordType, Operations

# ---- Copilot interaction audit sample: counts and field names only (no prompt text, users or files exported)
if (-not $SkipCopilotAuditSample) {
    $cpDays = if ($CopilotAuditDays) { $CopilotAuditDays } else { 7 }
    $cpSize = if ($CopilotAuditSampleSize) { $CopilotAuditSampleSize } else { 50 }
    try {
        $cp = @(Invoke-ReadOnlyCommand -Command 'Search-UnifiedAuditLog' -Parameters @{
                StartDate = (Get-Date).AddDays(-$cpDays); EndDate = (Get-Date); RecordType = 'CopilotInteraction'; ResultSize = $cpSize })
        Export-ReviewData -Area 'Audit' -Name 'CopilotInteractionSample' -Data @(ConvertTo-CopilotAuditSummary -Records $cp -Days $cpDays) `
            -Source "Search-UnifiedAuditLog -RecordType CopilotInteraction, last $cpDays day(s), up to $cpSize records; counts and field names only"
    }
    catch {
        Write-ReviewLog "Copilot audit sample not collected: $($_.Exception.Message)" -Level Warning
        Add-ReviewManifestEntry -Area 'Audit' -Name 'CopilotInteractionSample' -Status 'Failed' -Note $_.Exception.Message
    }
}

# ---- Optional: per-mailbox holds, archive, retention and audit state
if ($IncludeMailboxInventory) {
    $mbxProps = @('LitigationHoldEnabled', 'LitigationHoldDuration', 'LitigationHoldDate', 'InPlaceHolds',
                  'ArchiveStatus', 'ArchiveGuid', 'AutoExpandingArchiveEnabled', 'RetentionPolicy',
                  'RetentionHoldEnabled', 'ElcProcessingDisabled', 'ComplianceTagHoldApplied',
                  'DelayHoldApplied', 'DelayReleaseHoldApplied', 'AuditEnabled', 'WhenCreated')
    $select   = @('DisplayName', 'UserPrincipalName', 'PrimarySmtpAddress', 'RecipientTypeDetails') + $mbxProps

    Invoke-ReviewCollection -Area $area -Name 'MailboxComplianceInventory' -Command 'Get-EXOMailbox' -NoParameterFallback -JsonDepth 3 `
        -Parameters @{ ResultSize = 'Unlimited'; Properties = $mbxProps } -IncludeProperty $select

    Invoke-ReviewCollection -Area $area -Name 'InactiveMailboxes' -Command 'Get-EXOMailbox' -NoParameterFallback -JsonDepth 3 `
        -Parameters @{ InactiveMailboxOnly = $true; ResultSize = 'Unlimited'; Properties = ($mbxProps + 'WhenSoftDeleted') } `
        -IncludeProperty ($select + 'WhenSoftDeleted')
}
else {
    Write-ReviewLog 'Mailbox inventory skipped (use -IncludeMailboxInventory to collect per-mailbox hold/archive/audit state).'
}
