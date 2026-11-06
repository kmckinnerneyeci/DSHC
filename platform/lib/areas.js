'use strict';
// Collection areas. Each can be collected on its own (by an engineer holding the role it needs)
// and imported into a customer as a self-contained package.
const AREAS = [
  { id: 'Tenant', label: 'Tenant and Entra', needs: 'Microsoft Graph (Global Reader)' },
  { id: 'Licensing', label: 'Licensing', needs: 'Microsoft Graph (Organization.Read.All, User.Read.All)' },
  { id: 'Exchange', label: 'Exchange Online', needs: 'Exchange Online (View-Only Organization Management)' },
  { id: 'SharePoint', label: 'SharePoint and OneDrive', needs: 'SharePoint admin or Graph SharePointTenantSettings.Read.All' },
  { id: 'InfoProtection', label: 'Information protection', needs: 'Security and Compliance (Compliance Administrator, read only)' },
  { id: 'DLP', label: 'Data loss prevention', needs: 'Security and Compliance (Compliance Administrator, read only)' },
  { id: 'Lifecycle', label: 'Retention and records', needs: 'Security and Compliance (Compliance Administrator, read only)' },
  { id: 'eDiscovery', label: 'eDiscovery', needs: 'Security and Compliance (eDiscovery Manager, read only)' },
  { id: 'Audit', label: 'Audit and alerts', needs: 'Security and Compliance (Audit Reader)' },
  { id: 'Risk', label: 'Insider Risk and Communication Compliance', needs: 'Security and Compliance (Insider Risk / Communication Compliance Analyst)' },
  { id: 'RBAC', label: 'Roles and permissions', needs: 'Security and Compliance (Role Management, read only)' },
];

const ids = new Set(AREAS.map((a) => a.id));
const isArea = (id) => ids.has(id);
const label = (id) => (AREAS.find((a) => a.id === id) || { label: id }).label;

module.exports = { AREAS, isArea, label };
