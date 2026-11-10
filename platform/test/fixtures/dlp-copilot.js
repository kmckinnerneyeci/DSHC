'use strict';
// Synthetic DLP, label and Copilot data covering the shapes Get-DlpComplianceRule returns.
const HC = 'aaaaaaaa-0000-0000-0000-000000000004';
const HC_ALL = 'aaaaaaaa-0000-0000-0000-000000000041';
const CONF = 'aaaaaaaa-0000-0000-0000-000000000003';

const labels = [
  { Guid: 'aaaaaaaa-0000-0000-0000-000000000001', DisplayName: 'Public', Priority: 0 },
  { Guid: 'aaaaaaaa-0000-0000-0000-000000000002', DisplayName: 'General', Priority: 1 },
  { Guid: CONF, DisplayName: 'Confidential', Priority: 2 },
  { Guid: HC, DisplayName: 'Highly Confidential', Priority: 4 },
  { Guid: HC_ALL, DisplayName: 'All Employees', ParentId: HC, Priority: 5 },
];

const policies = [
  { Name: 'BL-Email PII and Financial', Mode: 'Enable', Workload: 'Exchange' },
  { Name: 'BL-Teams External', Mode: 'TestWithNotifications', Workload: 'Teams' },
  { Name: 'BL-Copilot', Mode: 'Enable', Locations: '[{"Workload":"Applications","Location":"470f2276-e011-4e9d-a6ec-20768be3a4b0","Name":"Microsoft 365 Copilot and Copilot Chat"}]', EnforcementPlanes: ['CopilotExperiences'] },
];

const rules = [
  { Name: 'Email external financial', ParentPolicyName: 'BL-Email PII and Financial', AccessScope: 'NotInOrganization', BlockAccess: true, NotifyAllowOverride: 'WithJustification', GenerateAlert: ['SiteAdmin'], ReportSeverityLevel: 'High',
    ContentContainsSensitiveInformation: [{ operator: 'And', groups: [{ name: 'Default', operator: 'Or', sensitivetypes: [{ name: 'Credit Card Number', mincount: '1' }, { name: 'ABA Routing Number', mincount: '1' }] }] }] },
  { Name: 'Email external PII', ParentPolicyName: 'BL-Email PII and Financial', AccessScope: 'NotInOrganization', NotifyUser: ['LastModifier'],
    ContentContainsSensitiveInformation: [{ name: 'U.S. Social Security Number (SSN)', mincount: '1' }] },
  { Name: 'Email external labeled', ParentPolicyName: 'BL-Email PII and Financial', AccessScope: 'NotInOrganization', EncryptRMSTemplate: 'Encrypt', GenerateIncidentReport: ['SiteAdmin'],
    AdvancedRule: JSON.stringify({ Version: '1.0', Condition: { Operator: 'And', SubConditions: [{ ConditionName: 'ContentContainsSensitiveInformation', Value: [{ groups: [{ name: 'Default', labels: [{ name: CONF, type: 'Sensitivity' }] }] }] }] } }) },
  { Name: 'Teams external PII', ParentPolicyName: 'BL-Teams External', AccessScope: 'NotInOrganization', BlockAccess: true, GenerateAlert: ['SiteAdmin'],
    ContentContainsSensitiveInformation: [{ name: 'U.K. National Insurance Number (NINO)' }] },
  { Name: 'Copilot prompts', ParentPolicyName: 'BL-Copilot', GenerateAlert: ['SiteAdmin'], ReportSeverityLevel: 'Medium',
    ContentContainsSensitiveInformation: [{ name: 'Credit Card Number' }], RestrictAccess: [{ setting: 'ExcludeContentProcessing', value: 'Block' }] },
  { Name: 'Copilot labels', ParentPolicyName: 'BL-Copilot',
    AdvancedRule: JSON.stringify({ Condition: { Operator: 'And', SubConditions: [{ ConditionName: 'ContentContainsSensitiveInformation', Value: [{ groups: [{ labels: [{ name: HC_ALL, type: 'Sensitivity' }] }] }] }] } }),
    RestrictAccess: ['[ExcludeContentProcessing, Block]'] },
];

const sits = [
  { Name: 'Credit Card Number', Publisher: 'Microsoft Corporation', Id: '50842eb7-edc8-4019-85dd-5a5c1f2bb085' },
  { Name: 'Project Falcon codes', Publisher: 'Contoso', Id: 'cccccccc-0000-0000-0000-000000000001' },
];

const data = {
  'DLP/Policies': policies,
  'DLP/Rules': rules,
  'DLP/SensitiveInfoTypes': sits,
  'InfoProtection/SensitivityLabels': labels,
  'Audit/AuditRetentionPolicies': [{ Name: 'Copilot one year', RecordTypes: ['CopilotInteraction'], RetentionDuration: 'TwelveMonths' }],
  'Audit/CopilotInteractionSample': [{ DaysSearched: 7, Records: 12, AppHosts: [{ Name: 'Word', Count: 5 }, { Name: 'Teams', Count: 7 }], WithSensitivityLabel: 3, WithPolicyDetails: 1, JailbreakDetected: 0, XpiaDetected: 0, WebSearch: 2, FieldsPresent: ['AppHost', 'Messages', 'AccessedResources', 'AISystemPlugin'] }],
};

module.exports = { data, labels, policies, rules, sits, HC, HC_ALL, CONF };
