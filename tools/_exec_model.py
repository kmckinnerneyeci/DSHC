"""Executive assessment model built from a PurviewReview export (stdlib only, read-only).

assess(folder, customer=None) -> dict with areas, strengths, recommendations, KPIs and scope.
Both the HTML and Word renderers in build_exec_report.py consume this model.

Writing rules (see .github/copilot-instructions.md): plain business language, outcome first,
Microsoft guidance with Microsoft Learn links, licensing model without prices, and no
personal names or mailbox addresses (people are referred to by role).
"""
import os, json, re, collections, datetime
from _export import load, names, TESTLIKE
from build_sharepoint_report import sharepoint_findings

AUTHOR = 'Kevin McKinnerney'
AUTHOR_TITLE = 'Microsoft Purview Principal Consultant'

LEARN = {
    'dlp': ('Learn about data loss prevention', 'https://learn.microsoft.com/en-us/purview/dlp-learn-about-dlp'),
    'dlpdesign': ('Design a data loss prevention policy', 'https://learn.microsoft.com/en-us/purview/dlp-policy-design'),
    'dlpsim': ('Learn about DLP simulation mode', 'https://learn.microsoft.com/en-us/purview/dlp-simulation-mode-learn'),
    'dlpsimstart': ('Get started with DLP simulation mode', 'https://learn.microsoft.com/en-us/purview/dlp-simulation-mode-get-started'),
    'dlpalerts': ('Get started with DLP alerts', 'https://learn.microsoft.com/en-us/purview/dlp-alerts-get-started'),
    'autolabel': ('Automatically apply a sensitivity label', 'https://learn.microsoft.com/en-us/purview/apply-sensitivity-label-automatically'),
    'createlabels': ('Create and publish sensitivity labels', 'https://learn.microsoft.com/en-us/purview/create-sensitivity-labels'),
    'defaultlabels': ('Default sensitivity labels and policies', 'https://learn.microsoft.com/en-us/purview/default-sensitivity-labels-policies'),
    'spolabels': ('Enable sensitivity labels for files in SharePoint and OneDrive', 'https://learn.microsoft.com/en-us/purview/sensitivity-labels-sharepoint-onedrive-files'),
    'sitelabels': ('Use sensitivity labels to protect Teams, groups and sites', 'https://learn.microsoft.com/en-us/purview/sensitivity-labels-teams-groups-sites'),
    'coauth': ('Enable co-authoring for encrypted documents', 'https://learn.microsoft.com/en-us/purview/sensitivity-labels-coauthoring'),
    'retention': ('Learn about retention policies and labels', 'https://learn.microsoft.com/en-us/purview/retention'),
    'retspo': ('Learn about retention for SharePoint and OneDrive', 'https://learn.microsoft.com/en-us/purview/retention-policies-sharepoint'),
    'createret': ('Create and configure retention policies', 'https://learn.microsoft.com/en-us/purview/create-retention-policies'),
    'retcopilot': ('Learn about retention for Copilot and AI apps', 'https://learn.microsoft.com/en-us/purview/retention-policies-copilot'),
    'records': ('Learn about records management', 'https://learn.microsoft.com/en-us/purview/records-management'),
    'auditon': ('Turn auditing on or off', 'https://learn.microsoft.com/en-us/purview/audit-log-enable-disable'),
    'auditret': ('Manage audit log retention policies', 'https://learn.microsoft.com/en-us/purview/audit-log-retention-policies'),
    'auditsol': ('Learn about auditing solutions', 'https://learn.microsoft.com/en-us/purview/audit-solutions-overview'),
    'alerts': ('Alert policies in the Microsoft Defender portal', 'https://learn.microsoft.com/en-us/defender-xdr/alert-policies'),
    'irm': ('Learn about Insider Risk Management', 'https://learn.microsoft.com/en-us/purview/insider-risk-management'),
    'cc': ('Learn about Communication Compliance', 'https://learn.microsoft.com/en-us/purview/communication-compliance'),
    'ediscovery': ('Learn about eDiscovery solutions', 'https://learn.microsoft.com/en-us/purview/edisc'),
    'dspmai': ('Learn about DSPM for AI', 'https://learn.microsoft.com/en-us/purview/dspm-for-ai'),
    'aiprotect': ('Microsoft Purview data security and compliance protections for generative AI apps', 'https://learn.microsoft.com/en-us/purview/ai-microsoft-purview'),
    'gabest': ('Best practices for Microsoft Entra roles', 'https://learn.microsoft.com/en-us/entra/identity/role-based-access-control/best-practices'),
    'pim': ('What is Microsoft Entra Privileged Identity Management?', 'https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure'),
    'sharing': ('Manage sharing settings for SharePoint and OneDrive', 'https://learn.microsoft.com/en-us/sharepoint/turn-external-sharing-on-or-off'),
    'defaultlink': ('Change the default link type for sharing', 'https://learn.microsoft.com/en-us/sharepoint/change-default-sharing-link'),
    'unmanaged': ('Control access from unmanaged devices', 'https://learn.microsoft.com/en-us/sharepoint/control-access-from-unmanaged-devices'),
    'licensing': ('Microsoft Purview service description (licensing)', 'https://learn.microsoft.com/en-us/office365/servicedescriptions/microsoft-365-service-descriptions/microsoft-365-tenantlevel-services-licensing-guidance/microsoft-purview-service-description'),
    'payg': ('Microsoft Purview billing models', 'https://learn.microsoft.com/en-us/purview/purview-billing-models'),
}

LIC = {
    'none': 'No additional Microsoft licensing. This is a configuration change.',
    'e3': 'Included in Microsoft 365 E3 and above, licensed per user. Advanced options (for example adaptive scopes) need E5-level per-user licensing.',
    'e5': 'Microsoft charges apply per user. This needs Microsoft 365 E5, E5 Compliance or the matching E5 add-on for every user in scope.',
    'irm': 'Microsoft charges apply per user. Insider Risk Management and Communication Compliance are included in Microsoft 365 E5, E5 Compliance and the E5 Insider Risk Management add-on.',
    'audit': 'Microsoft charges apply per user. Audit (Premium) is included in Microsoft 365 E5 and E5 Compliance. Retention up to 10 years needs the 10-Year Audit Log Retention add-on.',
    'pim': 'Microsoft charges apply per user. Privileged Identity Management needs Microsoft Entra ID P2, which is included in Microsoft 365 E5.',
    'ai': 'Microsoft 365 Copilot protections use existing per-user Purview licensing. Some AI scenarios beyond Microsoft 365 Copilot use pay-as-you-go billing through an Azure subscription; the Purview portal shows when this applies.',
    'payg': 'Microsoft charges apply on a pay-as-you-go basis through an Azure subscription linked to Microsoft Purview.',
}

AREAS = [
    ('access', 'Administrative access & licensing', 'Who can administer the tenant and Purview, and which Purview capabilities are licensed.',
     ['Tenant-DirectoryRoleMembers', 'Tenant-PurviewServicePlans', 'RBAC-PurviewRoleGroupMembers']),
    ('ip', 'Information protection', 'Sensitivity labels, label publishing, defaults and automatic labeling.',
     ['InfoProtection-SensitivityLabels', 'InfoProtection-LabelPolicies', 'InfoProtection-AutoLabelPolicies']),
    ('dlp', 'Data loss prevention', 'Policies that detect and stop sensitive data leaving through email, sharing, Teams, devices and AI apps.',
     ['DLP-Policies', 'DLP-Rules']),
    ('ret', 'Retention & records', 'How long content is kept and how it is deleted, across email, files, Teams and Copilot.',
     ['Lifecycle-RetentionPolicies', 'Lifecycle-RetentionRules', 'Lifecycle-RetentionLabels']),
    ('audit', 'Audit & alerting', 'Whether activity is recorded, how long records are kept, and who is alerted.',
     ['Exchange-AdminAuditLogConfig', 'Audit-AuditRetentionPolicies', 'Audit-AlertPolicies']),
    ('risk', 'Insider risk & communication compliance', 'Detection of risky user activity and inappropriate communications.',
     ['Risk-InsiderRiskPolicies', 'Risk-CommCompliancePolicies']),
    ('ediscovery', 'eDiscovery', 'Readiness to find, hold and export content for legal and investigation requests.',
     ['eDiscovery-PremiumCases', 'eDiscovery-StandardCases', 'eDiscovery-ComplianceSearches']),
    ('sharing', 'Sharing & oversharing', 'SharePoint and OneDrive sharing settings that determine who can reach content, including through Copilot.',
     ['SharePoint-TenantSettings', 'SharePoint-SiteInventory']),
    ('ai', 'Copilot & AI readiness', 'Visibility and protection of sensitive data used with Microsoft 365 Copilot and other AI apps.',
     ['Risk-DSPMforAICollectionPolicies', 'DLP-Policies']),
]
AREA_NAME = {a[0]: a[1] for a in AREAS}
PRIORITY_ORDER = {'High': 0, 'Medium': 1, 'Low': 2}
HORIZON = {'High': 'Now (0-30 days)', 'Medium': 'Next (30-90 days)', 'Low': 'Later (90+ days)'}
EFFORT_TEXT = {'Low': 'Low: hours to a few days', 'Medium': 'Medium: one to three weeks with stakeholder sign-off', 'High': 'High: a project with business stakeholders'}


def _date(s):
    if not s: return None
    m = re.match(r'(\d{4})-(\d{2})-(\d{2})', str(s))
    if m: return datetime.date(*map(int, m.groups()))
    m = re.search(r'/Date\((\d+)', str(s))
    return datetime.datetime.fromtimestamp(int(m.group(1)) / 1000, datetime.timezone.utc).date() if m else None


def _plural(n, word, many=None):
    return f'{n} {word if n == 1 else (many or word + "s")}'


def _list(items, limit=6):
    items = [str(i) for i in items if i]
    if len(items) <= limit: return ', '.join(items)
    return ', '.join(items[:limit]) + f' and {len(items) - limit} more'


def _sim(p): return str(p.get('Mode', '')).startswith('Test')
def _on(p): return p.get('Enabled') is not False and str(p.get('Mode', '')) not in ('Disable', 'Disabled')


class Assessment:
    def __init__(self, folder, customer=None):
        self.d = folder
        self.cache = {}
        self.recs, self.strengths = [], []
        self.facts = collections.defaultdict(list)
        self.metrics = {}
        info = self._json('run-info.json') or {}
        self.customer = customer or info.get('TenantLabel') or 'the organization'
        self.collected = _date(info.get('StartedAt')) or _date(datetime.date.today().isoformat())
        self.today = self.collected

    # ------------------------------------------------------------ data
    def _json(self, name):
        f = os.path.join(self.d, name)
        if not os.path.exists(f): return None
        try:
            with open(f, encoding='utf-8-sig') as fh: return json.load(fh)
        except (ValueError, OSError):
            return None

    def L(self, name):
        if name not in self.cache: self.cache[name] = load(self.d, name)
        return self.cache[name]

    def have(self, area):
        return any(self.L(n) is not None for n in next(a for a in AREAS if a[0] == area)[3])

    # ------------------------------------------------------------ output helpers
    def rec(self, area, priority, title, current, why, action, refs, lic='none', effort='Low', evidence=None, also=None):
        self.recs.append({'area': area, 'also': list(also or []), 'priority': priority, 'title': title, 'current': current, 'why': why,
                          'action': action, 'refs': [r for r in refs if r in LEARN], 'licensing': LIC.get(lic, lic),
                          'effort': effort, 'horizon': HORIZON[priority], 'evidence': [str(e) for e in (evidence or [])]})

    def good(self, area, text): self.strengths.append({'area': area, 'text': text})
    def fact(self, area, text): self.facts[area].append(text)

    def age(self, p, *keys):
        for k in keys or ('WhenChangedUTC', 'ModificationTimeUtc', 'CreationTimeUtc', 'WhenCreatedUTC'):
            dt = _date(p.get(k))
            if dt: return (self.today - dt).days
        return None

    # ------------------------------------------------------------ checks
    def access(self):
        R = self.L('Tenant-DirectoryRoleMembers')
        if R is not None:
            def role(r): return r.get('RoleName') or r.get('_Parent') or r.get('roleDisplayName') or ''
            def is_user(r): return str(r.get('MemberType') or r.get('@odata.type') or 'user').lower().split('.')[-1].lstrip('#') in ('user', '')
            ga = {r.get('ObjectId') or r.get('id') or r.get('userPrincipalName') for r in R if role(r) == 'Global Administrator' and is_user(r)
                  and str(r.get('AssignmentState', 'Active')) == 'Active' and r.get('AccountEnabled', r.get('accountEnabled')) is not False}
            pim = [r for r in (self.L('Tenant-PimEligibleRoleAssignments') or []) if role(r) == 'Global Administrator']
            self.metrics['globalAdmins'] = len(ga)
            self.fact('access', f'{_plural(len(ga), "account")} hold permanent (active) Global Administrator access'
                      + (f'; {_plural(len(pim), "further assignment")} are eligible through Privileged Identity Management.' if pim else '.'))
            if len(ga) >= 5:
                self.rec('access', 'High', 'Reduce standing Global Administrator access',
                         f'{len(ga)} accounts have permanent Global Administrator rights. Global Administrators can read and change every Purview setting and reach any content.',
                         'Each permanently privileged account is a route to all of the organization\'s data if it is phished or misused. Microsoft recommends fewer than five Global Administrators.',
                         'Move day-to-day administrators to least-privileged roles (for example Compliance Administrator or SharePoint Administrator). Make remaining Global Administrator access eligible and time-bound through Privileged Identity Management, and keep two monitored emergency access accounts.',
                         ['gabest', 'pim'], 'pim', 'Medium')
            elif ga:
                self.good('access', f'Global Administrator access is limited to {_plural(len(ga), "account")}, in line with Microsoft guidance of fewer than five.')
            if pim: self.good('access', 'Privileged Identity Management is in use for just-in-time administrator access.')
        G = self.L('RBAC-PurviewRoleGroupMembers')
        if G is not None:
            self.fact('access', f'{_plural(len({g.get("MemberIdentity") or g.get("MemberName") for g in G}), "member")} across {_plural(len({g.get("RoleGroupName") for g in G}), "Purview role group")}.')
        S = self.L('Tenant-PurviewServicePlans')
        if S is not None:
            cap = {'MIP_S_CLP2': 'Automatic sensitivity labeling', 'MICROSOFTENDPOINTDLP': 'Endpoint DLP',
                   'INSIDER_RISK': 'Insider Risk Management', 'COMMUNICATIONS_COMPLIANCE': 'Communication Compliance',
                   'M365_ADVANCED_AUDITING': 'Audit (Premium)', 'EQUIVIO_ANALYTICS': 'eDiscovery (Premium)', 'RECORDS_MANAGEMENT': 'Records management'}
            seats = {}
            for p in S:
                if 'AGENT' in str(p.get('SkuPartNumber', '')).upper(): continue
                c = cap.get(p.get('ServicePlanName'))
                if c and str(p.get('ProvisioningStatus', 'Success')) in ('Success', 'PendingActivation', 'PendingProvisioning'):
                    seats.setdefault(c, {})[p.get('SkuPartNumber')] = int(p.get('EnabledUnits') or 0)
            self.metrics['seats'] = {c: sum(v.values()) for c, v in seats.items()}
            if seats:
                self.fact('access', 'Licensed user seats that include advanced Purview capabilities: '
                          + '; '.join(f'{c} {n}' for c, n in sorted(self.metrics['seats'].items())) + '.')
                self.fact('access', 'Purview is licensed per user. Policies that apply to all users should only be relied on for licensed users.')

    def ip(self):
        L, P, A = self.L('InfoProtection-SensitivityLabels'), self.L('InfoProtection-LabelPolicies'), self.L('InfoProtection-AutoLabelPolicies')
        disp = lambda l: l.get('DisplayName') or l.get('Name')
        if L is not None:
            live = [l for l in L if not l.get('Disabled')]
            enc = [l for l in live if l.get('EncryptionEnabled') is True]
            parents = {l.get('Guid'): disp(l) for l in L}
            self.metrics['labels'] = len(live); self.metrics['encLabels'] = len(enc)
            self.fact('ip', f'{_plural(len(live), "sensitivity label")} in use ({sum(1 for l in live if not l.get("ParentId"))} top-level); {len(enc)} apply encryption.')
            if not live:
                self.rec('ip', 'High', 'Introduce a sensitivity label taxonomy',
                         'No sensitivity labels are configured.', 'Without labels, users cannot mark confidential information and DLP, Copilot and retention controls cannot act on it.',
                         'Agree a simple label set (for example Public, Internal, Confidential, Highly Confidential), publish it to all users with a default label, and add encryption to the most sensitive labels.',
                         ['createlabels', 'defaultlabels'], 'e3', 'Medium')
            elif enc:
                self.good('ip', f'{_plural(len(enc), "label")} apply encryption, so the most sensitive content stays protected wherever it travels.')
            rank = {'public': 1, 'general': 2, 'personal': 1, 'internal': 3, 'confidential': 4, 'highly confidential': 5, 'strictly confidential': 5, 'restricted': 5, 'secret': 5}
            tops = sorted([l for l in live if not l.get('ParentId')], key=lambda l: l.get('Priority', 0))
            seen, inverted = [], []
            for l in tops:
                n = (disp(l) or '').lower()
                r = next((v for k, v in sorted(rank.items(), key=lambda kv: -len(kv[0])) if k in n), None)
                if r is None: continue
                inverted += [f'"{disp(l)}" is ordered above "{pn}"' for pn, pr in seen if pr > r]
                seen.append((disp(l), r))
            if inverted:
                self.rec('ip', 'High', 'Fix the sensitivity label order',
                         'Label order does not match sensitivity: ' + _list(inverted, 3) + '.',
                         'Microsoft uses label order to decide which label is more sensitive. It drives downgrade justification, auto-labeling conflicts and DLP. A wrong order lets users move content to a less protective label without being asked why.',
                         'Reorder labels from least to most sensitive in the Purview portal, and check DLP and auto-labeling policies that reference them.',
                         ['createlabels'], 'none', 'Low', inverted)
            groups = collections.Counter((parents.get(l.get('ParentId')), disp(l)) for l in live)
            dup = [f'{p} / {n}' if p else n for (p, n), c in groups.items() if c > 1]
            if dup:
                self.rec('ip', 'Medium', 'Remove duplicate label names', f'Labels with the same name at the same level: {_list(dup)}.',
                         'Users cannot tell identical labels apart, so content gets inconsistent protection.', 'Rename or retire the duplicates and keep one label per purpose.',
                         ['createlabels'], 'none', 'Low', dup)
        if P is not None and L is not None:
            pub = {str(x) for p in P for x in (p.get('Labels') or []) + (p.get('ScopedLabels') or [])}
            unpub = [disp(l) for l in L if not l.get('Disabled') and not ({l.get('Name'), l.get('Guid'), disp(l)} & pub)]
            settings = lambda p: ' '.join(map(str, p.get('Settings') or [])).lower()
            has_default = any('defaultlabelid' in settings(p) for p in P)
            mandatory = any('[mandatory, true]' in settings(p) for p in P)
            self.fact('ip', f'{_plural(len(P), "label policy", "label policies")}; default label for documents {"is" if has_default else "is not"} set; mandatory labeling is {"on" if mandatory else "off"}.')
            if has_default: self.good('ip', 'A default sensitivity label is applied, so new content starts with a baseline classification.')
            else:
                self.rec('ip', 'Medium', 'Set a default sensitivity label', 'No label policy applies a default label to new documents and email.',
                         'Most content is never labeled by users. Without a default, unlabeled content gets no label-based protection from DLP or Copilot controls.',
                         'Set a default label (for example Internal / General) for documents and email in the main label policy. Decide on mandatory labeling after users are used to the defaults.',
                         ['defaultlabels'], 'e3', 'Low')
            if unpub:
                self.rec('ip', 'Low', 'Publish or retire unpublished labels', f'{_plural(len(unpub), "enabled label")} {"is" if len(unpub) == 1 else "are"} not in any label policy: {_list(unpub)}.',
                         'Users cannot apply labels that are not published, and policies that rely on them may not behave as designed.',
                         'Add the labels to a label policy if they are needed, otherwise remove them.', ['createlabels'], 'none', 'Low', unpub)
            tp = [p['Name'] for p in P if TESTLIKE.search(p.get('Name', ''))]
            if tp:
                self.rec('ip', 'Low', 'Retire test label policies', f'Test-named label policies are still active: {_list(tp)}.',
                         'Leftover test policies give some users a different experience and make it unclear which configuration is authoritative.',
                         'Confirm each owner and purpose, then remove or merge them into the production policy.', ['createlabels'], 'none', 'Low', tp)
        if A is not None:
            sim = [p for p in A if _sim(p)]
            stale = [p for p in sim if (self.age(p) or 0) > 90]
            self.fact('ip', f'{_plural(len(A), "auto-labeling policy", "auto-labeling policies")}; {len(A) - len(sim)} applying labels, {len(sim)} in simulation.')
            if not A:
                self.rec('ip', 'Medium', 'Start automatic labeling for sensitive information',
                         'No auto-labeling policies are configured, so labels depend entirely on users.',
                         'Most sensitive data is never labeled by hand. Auto-labeling finds financial, personal and client data at rest and labels it so DLP and Copilot controls apply.',
                         'Create auto-labeling policies in simulation for the most important sensitive information types, review matches, then turn them on.',
                         ['autolabel'], 'e5', 'Medium')
            elif len(sim) == len(A):
                self.rec('ip', 'Medium', 'Turn on automatic labeling', f'All {_plural(len(A), "auto-labeling policy", "auto-labeling policies")} are in simulation'
                         + (f'; {len(stale)} have been there for more than 90 days.' if stale else '.'),
                         'Policies in simulation report what they would label but apply nothing, so sensitive content stays unlabeled and unprotected.',
                         'Review simulation results, remove test policies, and turn on the policies that match the agreed label design.',
                         ['autolabel'], 'e5', 'Medium', [f'{p["Name"]} ({p.get("Mode")})' for p in sim])
            elif stale:
                self.rec('ip', 'Low', 'Decide on long-running auto-labeling simulations', f'{_plural(len(stale), "auto-labeling policy", "auto-labeling policies")} have been in simulation for more than 90 days.',
                         'Long simulations suggest the policy has been forgotten. It gives no protection until turned on.',
                         'Review results and either turn each policy on or remove it.', ['autolabel'], 'e5', 'Low', [p['Name'] for p in stale])
            if len(A) > len(sim): self.good('ip', 'Automatic labeling is active, so sensitive content is labeled without relying on users.')
        C = self._config()
        if C:
            if C.get('EnableLabelCoauth') is False:
                self.rec('ip', 'Low', 'Evaluate co-authoring for encrypted files', 'Co-authoring and AutoSave for files with encrypting labels are off.',
                         'Without it, people cannot edit encrypted files together in desktop Office apps, which discourages use of the most protective labels.',
                         'Evaluate turning on co-authoring. Microsoft documents that this changes where label metadata is stored, so first confirm no apps or scripts read the old location.',
                         ['coauth'], 'none', 'Low')
        T = (self.L('SharePoint-TenantSettings') or [{}])[0]
        if 'EnableAIPIntegration' in T:
            if T.get('EnableAIPIntegration') is False:
                self.rec('ip', 'High', 'Enable sensitivity labels for SharePoint and OneDrive files', 'SharePoint and OneDrive cannot read sensitivity labels on Office and PDF files.',
                         'Without this, labeled and encrypted files cannot be searched, co-authored, scanned by DLP or used safely by Copilot in SharePoint and OneDrive.',
                         'Turn on sensitivity labels for SharePoint and OneDrive. Microsoft recommends this for every tenant that uses sensitivity labels.',
                         ['spolabels'], 'none', 'Low')
            else:
                self.good('ip', 'SharePoint and OneDrive understand sensitivity labels, so labeled files stay searchable and protected in the cloud.')

    @staticmethod
    def _is_ai(p):
        return bool(re.search(r'copilot|\bAI\b', p.get('Name', ''), re.I)) or 'Applications' in str(p.get('Workload')) or str(p.get('PolicyCategory')) == 'ApplicableToAI'

    def _config(self):
        c = self.L('InfoProtection-PolicyConfig')
        return c[0] if c else None

    def dlp(self):
        P, R = self.L('DLP-Policies'), self.L('DLP-Rules')
        if P is None: return
        on = [p for p in P if p.get('Mode') == 'Enable' and p.get('Enabled') is not False]
        sim = [p for p in P if _sim(p) and p.get('Enabled') is not False]
        off = [p for p in P if p.get('Mode') in ('Disable',) or p.get('Enabled') is False]
        self.metrics.update(dlpTotal=len(P), dlpOn=len(on), dlpSim=len(sim))
        self.fact('dlp', f'{_plural(len(P), "DLP policy", "DLP policies")}: {len(on)} enforced, {len(sim)} in simulation, {len(off)} turned off.')
        if not P:
            self.rec('dlp', 'High', 'Deploy baseline data loss prevention policies', 'No DLP policies are configured.',
                     'Nothing detects or stops financial, personal or client data being emailed or shared externally.',
                     'Deploy DLP policies for the main sensitive information types and labels across Exchange, SharePoint, OneDrive and Teams. Start in simulation, review matches, then enforce.',
                     ['dlp', 'dlpdesign'], 'e3', 'Medium')
            return
        real_sim = [p for p in sim if not TESTLIKE.search(p.get('Name', ''))]
        if real_sim:
            self.rec('dlp', 'High', 'Move simulation-only DLP policies into enforcement',
                     f'{_plural(len(real_sim), "DLP policy", "DLP policies")} {"is" if len(real_sim) == 1 else "are"} only simulating: {_list([p["Name"] for p in real_sim], 4)}.',
                     'Policies in simulation do not block, warn or protect anything. Microsoft notes that their alerts appear only on the simulation alerts tab and do not reach the DLP alerts console or Microsoft Defender, so security teams will not see them.',
                     'Review the simulation matches for each policy, tune rules that produce false positives, and turn the policy on with agreed actions. Where enforcement is not yet agreed, turn the policy on with audit-only actions plus alerts so incidents are visible.',
                     ['dlpsim', 'dlpsimstart', 'dlpalerts'], 'e5', 'Medium', [f'{p["Name"]} ({p.get("Mode")})' for p in real_sim],
                     also=['ai'] if any(self._is_ai(p) for p in real_sim) else None)
        if off:
            self.rec('dlp', 'Low', 'Remove or re-enable DLP policies that are turned off', f'{_plural(len(off), "DLP policy", "DLP policies")} {"is" if len(off) == 1 else "are"} turned off: {_list([p["Name"] for p in off], 4)}.',
                     'Disabled policies make it hard to tell what is actually protected and may hide controls the organization thinks are in place.',
                     'Confirm each policy\'s purpose. Turn it on if still required, otherwise delete it.', ['dlpdesign'], 'none', 'Low', [p['Name'] for p in off])
        tst = [p['Name'] for p in P if TESTLIKE.search(p.get('Name', '')) and p not in off]
        if tst:
            self.rec('dlp', 'Medium', 'Retire test DLP policies', f'Test-named DLP policies are active: {_list(tst)}.',
                     'Test policies running against production content can block legitimate work or create alert noise, and blur what is authoritative.',
                     'Merge useful rules into production policies and remove the rest.', ['dlpdesign'], 'none', 'Low', tst)
        wl = {'Exchange': 'email', 'SharePoint': 'SharePoint', 'OneDriveForBusiness': 'OneDrive', 'Teams': 'Teams chats and channels', 'EndpointDevices': 'Windows and macOS devices'}
        covered = {w for p in on for w in re.split(r',\s*', str(p.get('Workload') or ''))}
        gaps = [v for k, v in wl.items() if k not in covered]
        if covered and gaps:
            self.rec('dlp', 'Medium', 'Close DLP coverage gaps', f'No enforced DLP policy covers {_list(gaps)}.',
                     'Sensitive data can leave through any channel without a policy. People tend to switch to the channel that is not monitored.',
                     'Extend the existing policies, or add new ones, so every channel in use is covered by at least one enforced policy.',
                     ['dlp', 'dlpdesign'], 'e5' if 'Windows and macOS devices' in gaps or 'Teams chats and channels' in gaps else 'e3', 'Medium', gaps)
        if on and not gaps:
            self.good('dlp', 'Enforced DLP policies cover email, SharePoint, OneDrive, Teams and devices.')
        elif on:
            self.good('dlp', f'{_plural(len(on), "DLP policy", "DLP policies")} {"is" if len(on) == 1 else "are"} actively enforced.')
        noblock = []
        ind = 0
        for r in R or []:
            nm = f'{r.get("Name", "")} {r.get("ParentPolicyName", "")}'.lower()
            if 'block' in nm and not (r.get('BlockAccess') or r.get('RestrictAccess') or r.get('EndpointDlpRestrictions')) and not r.get('Disabled'):
                noblock.append(r.get('Name'))
            ind += sum(1 for u in r.get('GenerateAlert') or [] if '@' in str(u))
        if noblock:
            self.rec('dlp', 'High', 'Make "block" policies actually block', f'{_plural(len(noblock), "rule")} named as blocking {"has" if len(noblock) == 1 else "have"} no block action: {_list(noblock, 4)}.',
                     'Leaders and administrators may believe data is being blocked when it is only being recorded.',
                     'Add the intended block or restrict-access action to each rule, or rename the rule so its behaviour is clear.', ['dlpdesign'], 'none', 'Low', noblock)
        if ind:
            self.rec('dlp', 'Low', 'Send DLP alerts to a monitored team, not individuals', f'{_plural(ind, "DLP alert recipient")} {"is a mailbox address" if ind == 1 else "are mailbox addresses"} set on individual rules.',
                     'Alerts sent to one person are missed during absence or when roles change.',
                     'Route DLP alerts to a monitored shared mailbox or the security operations team, and manage them in Microsoft Defender as Microsoft recommends.', ['dlpalerts'], 'none', 'Low')

    def ret(self):
        P, R, LB = self.L('Lifecycle-RetentionPolicies'), self.L('Lifecycle-RetentionRules'), self.L('Lifecycle-RetentionLabels')
        if P is None: return
        types = lambda p: str(p.get('RetentionRuleTypes') or '')
        real = [p for p in P if p.get('Enabled') is not False and not re.search(r'Publish|Apply', types(p))]
        locs = [('ExchangeLocation', 'Exchange email'), ('SharePointLocation', 'SharePoint sites'), ('OneDriveLocation', 'OneDrive accounts'),
                ('ModernGroupLocation', 'Microsoft 365 Groups'), ('TeamsChatLocation', 'Teams chats'), ('TeamsChannelLocation', 'Teams channel messages')]
        covered = [lbl for k, lbl in locs if any(p.get(k) for p in real)]
        gaps = [lbl for k, lbl in locs if lbl not in covered]
        self.metrics['retCovered'] = f'{len(covered)} / {len(locs)}'
        self.fact('ret', f'{_plural(len(real), "retention policy", "retention policies")} {"keeps or deletes" if len(real) == 1 else "keep or delete"} content by location; '
                  f'{_plural(len(P) - len(real), "further policy", "further policies")} only publish or auto-apply retention labels.')
        self.fact('ret', f'Locations covered: {_list(covered) or "none"}.')
        if gaps:
            core = [g for g in gaps if g in ('Exchange email', 'SharePoint sites', 'OneDrive accounts')]
            self.rec('ret', 'High' if core else 'Medium', 'Apply an organization-wide retention schedule',
                     f'No retention policy covers {_list(gaps)}. Label-publishing policies do not retain anything unless users apply the labels.',
                     'Content in these locations can be permanently deleted by users with no recoverable copy, and old content is never cleaned up. This creates legal, regulatory and investigation risk and leaves more stale data for Copilot to surface.',
                     'Agree a retention schedule with Legal and Compliance (how long to keep, and whether to delete afterwards), then apply it through retention policies for each location. Use retention labels only where specific content needs different handling.',
                     ['retention', 'retspo', 'createret'], 'e3', 'Medium', gaps)
        else:
            self.good('ret', 'Retention policies cover email, SharePoint, OneDrive, Microsoft 365 Groups and Teams.')
        if covered and len(covered) >= 2:
            self.good('ret', f'Retention is in place for {_list(covered)}.')
        lock = [p['Name'] for p in P if p.get('RestrictiveRetention') is True]
        if lock:
            self.rec('ret', 'Medium', 'Confirm Preservation Lock is intended', f'Preservation Lock is on for {_list(lock)}.',
                     'Preservation Lock is irreversible. No one, including Microsoft, can turn the policy off or shorten it, which is appropriate only where regulation requires it.',
                     'Confirm with Legal that each locked policy matches a regulatory requirement, and document the decision.', ['retention'], 'none', 'Low', lock)
        copilot = any(re.search('copilot', json.dumps(p), re.I) for p in (self.L('Lifecycle-AppRetentionPolicies') or []))
        named = [p['Name'] for p in real if re.search('copilot', p.get('Name', ''), re.I) and p.get('TeamsChatLocation')]
        if not copilot:
            if named:
                self.rec('ret', 'Low', 'Confirm retention for Copilot interactions', f'Copilot interactions appear to be retained through the Teams chats policy "{named[0]}".',
                         'Microsoft now provides a separate retention location for Microsoft 365 Copilot and other AI apps. Make sure prompts and responses are kept and deleted as the organization intends.',
                         'Check in the Purview portal which Copilot and AI app locations the policy includes, and add a dedicated policy if any are missing.', ['retcopilot'], 'e3', 'Low')
            else:
                self.rec('ret', 'Medium', 'Add retention for Copilot and AI interactions', 'No retention policy covers Microsoft 365 Copilot or other AI app interactions.',
                         'Prompts and responses can contain sensitive information and may be needed for investigations or legal holds.',
                         'Create a retention policy for the Copilot and AI app locations that matches the agreed retention schedule.', ['retcopilot'], 'e3', 'Low')
        if LB is not None:
            recl = [l for l in LB if l.get('IsRecordLabel')]
            self.fact('ret', f'{_plural(len(LB), "retention label")}; {len(recl)} declare items as records.')
            tl = [l['Name'] for l in LB if TESTLIKE.search(l.get('Name', ''))]
            if tl:
                self.rec('ret', 'Low', 'Remove test retention labels', f'Test-named retention labels exist: {_list(tl)}.',
                         'Users may apply a test label to real content and get the wrong retention outcome.', 'Remove the labels from label policies and delete them if unused.', ['retention'], 'none', 'Low', tl)
            if not recl and (self.metrics.get('seats', {}).get('Records management') or 0) > 0:
                self.rec('ret', 'Low', 'Decide whether records management is needed', 'Records management is licensed but no record labels are in use.',
                         'Regulated or contractual records may need to be locked against change and disposed of with a documented review.',
                         'Once the retention schedule is agreed, identify any record types that need record labels and disposition review.', ['records'], 'e5', 'Medium')

    def audit(self):
        C = (self.L('Exchange-AdminAuditLogConfig') or [None])[0]
        if C is not None:
            on = C.get('UnifiedAuditLogIngestionEnabled') is True
            self.metrics['auditOn'] = on
            self.fact('audit', f'Unified audit log is {"on" if on else "OFF"}.')
            if on: self.good('audit', 'The unified audit log is on, so user and administrator activity is recorded for investigations.')
            else:
                self.rec('audit', 'High', 'Turn on the unified audit log', 'Audit log ingestion is turned off.',
                         'Without auditing there is no record of who accessed, shared or deleted information, and DLP, Insider Risk and investigations cannot work.',
                         'Turn on auditing in the Purview portal. Microsoft turns it on by default for new tenants.', ['auditon'], 'none', 'Low')
        A = self.L('Audit-AuditRetentionPolicies')
        if A is not None:
            short = {'SevenDays': '7 days', 'OneMonth': '1 month', 'ThreeMonths': '3 months', 'SixMonths': '6 months'}
            sh = [f'{p.get("Name")} ({short[str(p.get("RetentionDuration"))]} for {_list(names(p.get("RecordTypes")) or p.get("Operations") or ["selected records"], 3)})'
                  for p in A if str(p.get('RetentionDuration')) in short]
            self.fact('audit', f'{_plural(len(A), "custom audit retention policy", "custom audit retention policies")}.')
            if sh:
                self.rec('audit', 'Medium', 'Lengthen short audit retention policies', f'Custom audit retention policies keep some records for less than a year: {_list(sh, 3)}.',
                         'Microsoft documents that custom audit retention policies take priority over the default policy, so these records may be deleted sooner than the default would allow. Investigations often start months after an event.',
                         'Agree audit retention periods with Legal and Security. Set at least one year for activity that investigations rely on, including Copilot interactions.',
                         ['auditret', 'auditsol'], 'audit', 'Low', sh)
            elif not A:
                self.rec('audit', 'Low', 'Confirm audit log retention meets requirements', 'No custom audit retention policies exist, so the license default applies.',
                         'Some audit records may age out before an investigation needs them.', 'Agree retention periods with Legal and Security and create audit retention policies where longer retention is needed.',
                         ['auditret', 'auditsol'], 'audit', 'Low')
        AP = self.L('Audit-AlertPolicies')
        if AP is not None:
            off = [a['Name'] for a in AP if a.get('Disabled')]
            self.metrics['alertsOn'] = f'{len(AP) - len(off)} / {len(AP)}'
            self.fact('audit', f'{_plural(len(AP), "alert policy", "alert policies")}; {len(off)} turned off.')
            fwd = [n for n in off if 'forwarding' in n.lower() or 'redirect' in n.lower()]
            if fwd:
                self.rec('audit', 'High', 'Turn the mail forwarding alert back on', 'The built-in alert for new forwarding or redirect rules is off.',
                         'Automatic forwarding is a common way data leaves the organization after an account is compromised. Without the alert, nobody is told.',
                         'Turn the alert back on and route it to the security operations team.', ['alerts'], 'none', 'Low', fwd)
            if off and len(off) > len(fwd):
                self.rec('audit', 'Low', 'Review alert policies that are turned off', f'{_plural(len(off), "alert policy", "alert policies")} {"is" if len(off) == 1 else "are"} off: {_list(off, 4)}.',
                         'Disabled alerts mean incidents in those areas are only found if someone looks for them.', 'Confirm each was turned off deliberately and record why; turn the rest back on.', ['alerts'], 'none', 'Low', off)
            if AP and not off: self.good('audit', f'All {len(AP)} alert policies are on.')
            rcpt = {u for a in AP if not a.get('Disabled') for u in (a.get('NotifyUser') or []) if '@' in str(u)}
            if rcpt:
                self.fact('audit', f'Alert e-mail goes to {_plural(len(rcpt), "mailbox", "mailboxes")}. Confirm these are monitored shared mailboxes, not individuals.')

    def risk(self):
        I, C, CR = self.L('Risk-InsiderRiskPolicies'), self.L('Risk-CommCompliancePolicies'), self.L('Risk-CommComplianceRules')
        if I is not None:
            real = [p for p in I if str(p.get('InsiderRiskScenario')) not in ('TenantSetting', 'SessionRecordingSetting')]
            self.fact('risk', f'{_plural(len(real), "Insider Risk policy", "Insider Risk policies")}: {_list(sorted({_scenario(p.get("InsiderRiskScenario")) for p in real})) or "none"}.')
            if real: self.good('risk', 'Insider Risk Management policies are active, giving early warning of data theft and leaks.')
            elif (self.metrics.get('seats', {}).get('Insider Risk Management') or 0) > 0:
                self.rec('risk', 'Medium', 'Use the licensed Insider Risk Management capability', 'Insider Risk Management is licensed but no policies are configured.',
                         'Departing employees and data leaks are among the most common causes of data loss, and the organization is already paying for detection.',
                         'Start with the Microsoft templates for data theft by departing users and data leaks, scoped to all users, with privacy settings agreed with HR and Legal.',
                         ['irm'], 'irm', 'Medium')
            dup = [k for k, v in collections.Counter(re.sub(r'\s*-\s*\d+/\d+/\d+$', '', p.get('Name', '')) for p in real).items() if v > 1]
            if dup:
                self.rec('risk', 'Low', 'Consolidate duplicate Insider Risk policies', f'Several policies were created from the same template: {_list(dup)}.',
                         'Overlapping policies create duplicate alerts and make triage slower.', 'Keep one policy per scenario and retire the copies.', ['irm'], 'none', 'Low', dup)
            narrow = [p['Name'] for p in real if (lambda l: l and l != ['All'] and len(l) < 3)(names(p.get('ExchangeLocation')))]
            if narrow:
                self.rec('risk', 'Low', 'Widen narrowly scoped Insider Risk policies', f'Policies scoped to only one or two users: {_list(narrow)}.',
                         'A policy scoped to a few users gives little protection for the rest of the organization.', 'Confirm the intent and widen the scope or retire the policy.', ['irm'], 'irm', 'Low', narrow)
        if C is not None:
            self.fact('risk', f'{_plural(len(C), "Communication Compliance policy", "Communication Compliance policies")}.')
            if C: self.good('risk', 'Communication Compliance is monitoring for inappropriate or risky messages, including in Copilot.' if any('copilot' in p.get('Name', '').lower() for p in C) else 'Communication Compliance policies are active.')
            full = [r.get('Name') for r in CR or [] if str(r.get('SamplingRate')) == '100' and 'AllUsers' in str(r.get('Condition'))]
            if full:
                self.rec('risk', 'Low', 'Right-size Communication Compliance review volume', f'{_plural(len(full), "policy", "policies")} review 100% of matching messages for all users: {_list(full, 3)}.',
                         'Full review across everyone may produce more items than reviewers can handle, and raises privacy questions that HR and Legal should agree.',
                         'Confirm reviewer capacity and privacy approval, and set the sampling rate and scope to a manageable level.', ['cc'], 'none', 'Low', full)

    def ediscovery(self):
        P, S, Q = self.L('eDiscovery-PremiumCases'), self.L('eDiscovery-StandardCases'), self.L('eDiscovery-ComplianceSearches')
        if P is None and S is None and Q is None: return
        cases = (P or []) + (S or [])
        active = [c for c in cases if str(c.get('Status')) == 'Active']
        old = [c for c in active if (self.age(c, 'CreatedDateTime', 'CreatedTime', 'CreatedDateTimeUtc') or 0) > 365]
        self.fact('ediscovery', f'{_plural(len(cases), "case")} visible to the reviewing account; {len(active)} active.')
        if cases: self.good('ediscovery', 'eDiscovery cases are used, keeping searches and holds tied to a matter with access control.')
        if old:
            self.rec('ediscovery', 'Low', 'Review long-running eDiscovery cases', f'{_plural(len(old), "active case")} {"is" if len(old) == 1 else "are"} more than a year old.',
                     'Old cases may keep content on hold longer than needed, increasing storage and the amount of data that must be reviewed or produced later.',
                     'Have Legal confirm each case is still needed; release holds and close the rest.', ['ediscovery'], 'none', 'Low')
        orphan = [s for s in Q or [] if not (s.get('CaseName') or s.get('CaseId'))]
        if orphan:
            self.rec('ediscovery', 'Low', 'Run eDiscovery searches inside cases', f'{_plural(len(orphan), "content search", "content searches")} {"sits" if len(orphan) == 1 else "sit"} outside any case.',
                     'Searches outside cases have no case-level access control or audit trail tying them to a matter.', 'Run new work inside cases and remove old searches under the agreed process.', ['ediscovery'], 'none', 'Low')

    def sharing(self):
        T = (self.L('SharePoint-TenantSettings') or [None])[0]
        if T is None: return
        cap = str(T.get('SharingCapability'))
        txt = {'ExternalUserAndGuestSharing': 'anyone links (no sign-in) are allowed', 'ExternalUserSharingOnly': 'sharing with signed-in guests only',
               'ExistingExternalUserSharingOnly': 'sharing with existing guests only', 'Disabled': 'external sharing is off'}.get(cap, cap)
        self.fact('sharing', f'SharePoint external sharing: {txt}.')
        exp = T.get('RequireAnonymousLinksExpireInDays')
        if cap == 'ExternalUserAndGuestSharing':
            self.rec('sharing', 'Medium' if not exp or int(exp) <= 0 else 'Low', 'Restrict "anyone" sharing links',
                     'Files and folders can be shared with links that work for anyone, without sign-in' + (f'. Links expire after {exp} days.' if exp and int(exp) > 0 else ', and links do not expire.'),
                     'Anyone links can be forwarded and opened by people outside the organization with no record of who they are. Microsoft recommends limiting them, especially before broad Copilot use.',
                     'Limit anyone links to sites that need them, or switch the tenant to guest sharing. Keep link expiry short and allow view-only where possible.',
                     ['sharing'], 'none', 'Low')
        if exp and int(exp) > 0: self.good('sharing', f'Anyone links expire automatically after {exp} days.')
        if T.get('ExternalUserExpirationRequired') is True: self.good('sharing', 'Guest access expires automatically.')
        if str(T.get('DefaultLinkPermission')) == 'Edit' or str(T.get('DefaultSharingLinkType')) in ('AnonymousAccess', 'Internal'):
            self.rec('sharing', 'Low', 'Make sharing links least-privileged by default',
                     f'The default sharing link is "{T.get("DefaultSharingLinkType")}" with "{T.get("DefaultLinkPermission")}" permission.',
                     'Defaults decide what most people share. Broad or edit-by-default links widen access well beyond what users intend.',
                     'Set the default link type to specific people and the default permission to view.', ['defaultlink'], 'none', 'Low')
        if str(T.get('ConditionalAccessPolicy')) == 'AllowFullAccess':
            self.fact('sharing', 'Unmanaged devices have full access (download and sync) to SharePoint and OneDrive.')
            self.rec('sharing', 'Low', 'Limit downloads on unmanaged devices', 'Personal and unmanaged devices can download and sync files from SharePoint and OneDrive.',
                     'Once files are on a device the organization does not manage, Purview controls and wipe options no longer apply.',
                     'Use web-only access for unmanaged devices, applied through Conditional Access.', ['unmanaged'], 'Microsoft charges apply per user. This needs Microsoft Entra ID P1 (included in Microsoft 365 E3 and E5) for Conditional Access.', 'Medium')
        DAG = self.L('SharePoint-SitePermissionsDAG')
        if DAG:
            for _sev, msg in sharepoint_findings(DAG)[:1]: self.fact('sharing', msg + '.')
        S = self.L('SharePoint-SiteInventory')
        if S:
            lab = [s for s in S if s.get('SensitivityLabel')]
            self.fact('sharing', f'{_plural(len(S), "site")} inventoried; {len(lab)} have a sensitivity label.')
            if not lab and self.metrics.get('labels'):
                self.rec('sharing', 'Low', 'Use sensitivity labels on sites and Teams', f'None of the {_plural(len(S), "site")} inventoried has a sensitivity label.',
                         'Site labels control privacy, guest access and sharing for a whole site or team, which is the most efficient way to prevent oversharing at scale.',
                         'Create container labels for the main site types (for example Internal, Confidential, Client) and apply them, starting with sites that hold sensitive content.',
                         ['sitelabels'], 'e3', 'Medium')

    def ai(self):
        D, P = self.L('Risk-DSPMforAICollectionPolicies'), self.L('DLP-Policies')
        if D is None and P is None: return
        AE = self.L('Audit-ActivityExplorerSummary') or []
        cop = sum(int(a.get('Events') or 0) for a in AE if a.get('Activity') == 'Copilot Interaction')
        if cop: self.fact('ai', f'{cop:,} Copilot interactions were recorded in the activity sample, so Copilot is in active use.')
        if D is not None:
            live = [p for p in D if _on(p)]
            self.fact('ai', f'{_plural(len(live), "DSPM for AI collection policy", "DSPM for AI collection policies")} active.')
            if live: self.good('ai', 'Data Security Posture Management for AI is collecting AI activity, giving visibility of sensitive data in prompts and responses.')
            else:
                self.rec('ai', 'Medium', 'Turn on Data Security Posture Management for AI', 'No DSPM for AI collection policies are active.',
                         'Without them, the organization cannot see what sensitive information is shared with Copilot and other AI apps.',
                         'Turn on DSPM for AI and its recommended one-click policies, then review the reports regularly.', ['dspmai', 'aiprotect'], 'ai', 'Low')
        if P is not None:
            aip = [p for p in P if self._is_ai(p)]
            on = [p for p in aip if p.get('Mode') == 'Enable' and p.get('Enabled') is not False]
            sim = [p for p in aip if _sim(p) and p.get('Enabled') is not False]
            self.fact('ai', f'{_plural(len(aip), "DLP policy", "DLP policies")} target Copilot or AI apps: {len(on)} enforced, {len(sim)} in simulation.')
            if on: self.good('ai', f'{_plural(len(on), "DLP policy", "DLP policies")} protect sensitive data in Copilot or AI apps.')
            if not aip:
                self.rec('ai', 'High' if (self.metrics.get('labels') or 0) else 'Medium', 'Protect sensitive content from Copilot and AI apps',
                         'No DLP policy targets Microsoft 365 Copilot or other AI apps.',
                         'Copilot can summarize any content a user can open. Without controls, highly confidential or regulated content can appear in Copilot responses and be pasted into consumer AI sites.',
                         'Create a DLP policy for the Microsoft 365 Copilot location that excludes the most sensitive labels, and an endpoint or browser policy that warns or blocks sensitive data going to unapproved AI sites.',
                         ['aiprotect', 'dspmai'], 'ai', 'Medium')

    # ------------------------------------------------------------ assemble
    def run(self):
        for fn in (self.access, self.ip, self.dlp, self.ret, self.audit, self.risk, self.ediscovery, self.sharing, self.ai):
            try:
                fn()
            except Exception as e:  # never fail the whole report on one area
                self.fact(fn.__name__, f'This area could not be fully assessed ({type(e).__name__}).')
        self.recs.sort(key=lambda r: (PRIORITY_ORDER[r['priority']], [a[0] for a in AREAS].index(r['area'])))
        for i, r in enumerate(self.recs, 1): r['id'] = f'R{i}'
        areas = []
        for aid, name, desc, _ in AREAS:
            rs = [r for r in self.recs if r['area'] == aid or aid in r['also']]
            if not self.have(aid):
                status = 'Not assessed'
            elif any(r['priority'] == 'High' for r in rs):
                status = 'At risk'
            elif any(r['priority'] == 'Medium' for r in rs) or len(rs) >= 3:
                status = 'Partially in place'
            else:
                status = 'In place'
            areas.append({'id': aid, 'name': name, 'description': desc, 'status': status, 'facts': self.facts.get(aid, []),
                          'strengths': [s['text'] for s in self.strengths if s['area'] == aid], 'recs': [r['id'] for r in rs]})
        return areas

    def scope(self):
        m = self._json('manifest.json')
        if m is None:
            m = []
        m = m if isinstance(m, list) else [m]
        def why(n):
            n = re.sub(r'\S+@\S+', '[account]', str(n or ''))
            if re.search('server side error|try again', n, re.I): return 'Temporary Microsoft service error. Re-run the collection to fill the gap.'
            if 'EnableSearchOnlySession' in n: return 'Needs a separate search-only Purview session; not collected in this run.'
            if re.search('denied|not authorized|permission|role', n, re.I): return 'The reviewing account lacks the required read-only role.'
            return n[:200]
        failed = [{'name': x.get('Name'), 'area': x.get('Area'), 'note': why(x.get('Note'))}
                  for x in m if str(x.get('Status')) not in ('Success', 'Skipped', 'Empty', 'NotApplicable')]
        info = self._json('run-info.json') or {}
        return {'total': len(m) or len(os.listdir(os.path.join(self.d, 'json'))), 'collected': sum(1 for x in m if str(x.get('Status')) == 'Success') or len(os.listdir(os.path.join(self.d, 'json'))),
                'failed': failed, 'phases': info.get('Phases') or [], 'started': info.get('StartedAt'), 'finished': info.get('FinishedAt'),
                'notAssessed': NOT_ASSESSED}


NOT_ASSESSED = [
    'Content itself: no mailbox, file, chat or Copilot content was read. The review covers configuration only.',
    'Portal-only settings: trainable classifiers, Content Explorer volumes, device onboarding, Adaptive Protection risk levels and Compliance Manager score.',
    'Whether every user in policy scope holds a license; licensed seat counts are shown, but per-user assignment was not checked.',
    'Business requirements such as retention periods and regulatory obligations; these need confirmation with Legal and Compliance.',
]


def _scenario(s):
    s = str(s or '')
    return {'LeakOfInformation': 'data leaks', 'IntellectualPropertyTheft': 'data theft by departing users', 'UnacceptableUsage': 'risky AI usage',
            'SecurityPolicyViolation': 'security policy violations', 'RiskyBrowserUsage': 'risky browser usage'}.get(s, re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', s).lower())


def align(m, asm):
    """Make the executive model agree with the baseline assessment (the Environment Review) so both reports give one answer."""
    f = asm.get('findings') or {}
    s = f.get('summary') or {}
    if not s.get('assessed'):
        return m
    tier = asm.get('tier') or 'the target'
    score = s.get('score') or 0
    rating = 'Aligned' if score >= 85 else 'Partially aligned' if score >= 60 else 'Significant gaps'
    gaps = [x for x in f.get('findings', []) if x['status'] == 'fail']
    top = [x for x in gaps if x['severity'] == 'High'] or gaps
    m['baseline'] = {
        'tier': tier, 'score': score, 'counts': {k: s.get(k, 0) for k in ('pass', 'warn', 'fail', 'unknown')},
        'assessed': s['assessed'], 'gaps': [{'topic': x['topic'], 'title': x['title'], 'detail': x['detail']} for x in top[:8]], 'gapTotal': len(gaps),
    }
    m['rating'] = rating
    m['summary'] = (f'{m["customer"]} meets {s.get("pass", 0)} of {s["assessed"]} baseline requirements for the {tier} level ({score}% alignment, counting partial matches at half). '
                    f'{len(gaps)} requirement{"s are" if len(gaps) != 1 else " is"} not met and {s.get("warn", 0)} need{"" if s.get("warn", 0) != 1 else "s"} improvement. '
                    'Many Microsoft Purview features are already configured; the gaps are where the configuration does not yet match the agreed design for this level. '
                    'The Environment Review lists every requirement with its evidence.')
    _reprioritise(m, f)
    m['accepted'] = [{'topic': x['topic'], 'title': x['title'], 'detail': x.get('detail') or '', 'reason': (x.get('acceptedRisk') or {}).get('reason', ''),
                      'at': ((x.get('acceptedRisk') or {}).get('at') or '')[:10], 'by': (x.get('acceptedRisk') or {}).get('by', '')}
                     for x in f.get('findings', []) if x['status'] == 'accepted']
    if m['accepted']:
        n_acc = len(m['accepted'])
        m['summary'] += f' {n_acc} further finding{"s have" if n_acc != 1 else " has"} been accepted by the customer and {"are" if n_acc != 1 else "is"} listed separately from the roadmap.'
    sev = f.get('bySeverity') or {}
    at_risk = sum(1 for a in m['areas'] if a['status'] == 'At risk')
    assessed_areas = sum(1 for a in m['areas'] if a['status'] != 'Not assessed')
    m['summary'] += f' Open findings by priority: {sev.get("High", 0)} high, {sev.get("Medium", 0)} medium, {sev.get("Low", 0)} low, the same counts as the Environment Review.'
    m['kpis'] = [{'value': f'{score}%', 'label': f'Alignment to {tier} baseline', 'sub': f'{s.get("pass", 0)} met, {s.get("warn", 0)} to improve, {len(gaps)} not met'},
                 {'value': f'{at_risk} / {assessed_areas}', 'label': 'Areas at risk', 'sub': 'of the areas assessed'},
                 {'value': str(sev.get('High', 0)), 'label': 'High-priority findings', 'sub': f'{sev.get("Medium", 0)} medium, {sev.get("Low", 0)} low'}] + m['kpis'][2:]
    return m


TOPIC_AREA = {'Sensitivity labels': 'ip', 'Automatic labeling': 'ip', 'Data loss prevention': 'dlp', 'Copilot and AI': 'ai', 'Retention and records': 'ret',
              'Audit and alerts': 'audit', 'Insider Risk': 'risk', 'Communication Compliance': 'risk', 'SharePoint sharing': 'sharing', 'Administrative access': 'access', 'eDiscovery': 'ediscovery'}


def _reprioritise(m, f):
    """Rebuild the recommendations from the baseline findings so priorities match the Environment Review.
    Every High finding stands alone; Medium and Low findings are grouped by topic so the executive report stays short."""
    open_ = [x for x in f.get('findings', []) if x['status'] in ('fail', 'warn') and x['severity'] in PRIORITY_ORDER]
    recs = []

    def add(area, pri, title, current, x):
        recs.append({'area': area, 'also': [], 'priority': pri, 'title': title, 'current': current, 'why': x.get('why') or '',
                     'action': x.get('recommendation') or 'See the Environment Review for the specific step.', 'refs': [],
                     'licensing': 'Licensing for each item is listed in the Environment Review. Microsoft charges apply where a capability needs a higher per-user license; no prices are included.',
                     'effort': 'Medium' if pri == 'High' else 'Low', 'horizon': HORIZON[pri], 'evidence': [x['detail']] if x.get('detail') else []})
    for x in open_:
        if x['severity'] == 'High':
            add(TOPIC_AREA.get(x['topic'], 'dlp'), 'High', x['title'], x.get('detail') or '', x)
    groups = collections.OrderedDict()
    for x in open_:
        if x['severity'] != 'High': groups.setdefault((x['severity'], x['topic']), []).append(x)
    for (pri, topic), xs in groups.items():
        if len(xs) == 1:
            add(TOPIC_AREA.get(topic, 'dlp'), pri, xs[0]['title'], xs[0].get('detail') or '', xs[0])
        else:
            add(TOPIC_AREA.get(topic, 'dlp'), pri, f'{topic}: {len(xs)} requirements to address', 'Includes: ' + _list([y['title'] for y in xs], 6) + '.', xs[0])
            recs[-1]['evidence'] = [y['title'] + (': ' + y['detail'] if y.get('detail') else '') for y in xs]
            recs[-1]['action'] = 'Work through the listed requirements; the Environment Review gives the finding, evidence and step for each.'
    order = [a[0] for a in AREAS]
    recs.sort(key=lambda r: (PRIORITY_ORDER[r['priority']], order.index(r['area'])))
    for i, r in enumerate(recs, 1): r['id'] = f'R{i}'
    m['recs'] = recs
    covered = {TOPIC_AREA[x['topic']] for x in f.get('findings', []) if x['topic'] in TOPIC_AREA and x['status'] != 'unknown'}
    for a in m['areas']:
        rs = [r for r in recs if r['area'] == a['id']]
        if a['id'] not in covered:
            a['status'] = 'Not assessed'
            a['facts'] = list(a.get('facts') or []) + ['Not part of the baseline checks. See the Environment Review for detail where data was collected.']
        elif any(r['priority'] == 'High' for r in rs): a['status'] = 'At risk'
        elif any(r['priority'] == 'Medium' for r in rs) or len(rs) >= 3: a['status'] = 'Partially in place'
        else: a['status'] = 'In place'
        a['recs'] = [r['id'] for r in rs]


def assess(folder, customer=None):
    a = Assessment(folder, customer)
    areas = a.run()
    assessed = [x for x in areas if x['status'] != 'Not assessed']
    score = {'In place': 3, 'Partially in place': 2, 'At risk': 1}
    avg = sum(score[x['status']] for x in assessed) / len(assessed) if assessed else 0
    rating = 'Established' if avg >= 2.5 else 'Developing' if avg >= 1.6 else 'Foundational'
    hi = [r for r in a.recs if r['priority'] == 'High']
    med = [r for r in a.recs if r['priority'] == 'Medium']
    at_risk = [x['name'] for x in areas if x['status'] == 'At risk']
    in_place = [x['name'] for x in areas if x['status'] == 'In place']
    summary = (f'{a.customer} has a {rating.lower()} Microsoft Purview posture. '
               + (f'Strongest areas: {_list(in_place, 4)}. ' if in_place else '')
               + (f'Areas that need attention first: {_list(at_risk, 4)}. ' if at_risk else '')
               + f'The review identified {len(hi)} high-priority and {len(med)} medium-priority improvements, each based on Microsoft guidance.')
    k = a.metrics
    kpis = [
        {'value': f'{len(at_risk)} / {len(assessed)}', 'label': 'Areas at risk', 'sub': 'of the areas assessed'},
        {'value': str(len(hi)), 'label': 'High-priority actions', 'sub': f'{len(med)} medium, {len(a.recs) - len(hi) - len(med)} low'},
    ]
    if 'labels' in k: kpis.append({'value': str(k['labels']), 'label': 'Sensitivity labels', 'sub': f'{k.get("encLabels", 0)} apply encryption'})
    if 'dlpTotal' in k: kpis.append({'value': f'{k["dlpOn"]} / {k["dlpTotal"]}', 'label': 'DLP policies enforced', 'sub': f'{k["dlpSim"]} in simulation'})
    if 'retCovered' in k: kpis.append({'value': k['retCovered'], 'label': 'Locations with retention', 'sub': 'email, files, groups, Teams'})
    if 'globalAdmins' in k: kpis.append({'value': str(k['globalAdmins']), 'label': 'Standing Global Admins', 'sub': 'Microsoft guidance: fewer than 5'})
    if 'auditOn' in k: kpis.append({'value': 'On' if k['auditOn'] else 'Off', 'label': 'Unified audit log', 'sub': f'{k.get("alertsOn", "")} alert policies on'.strip()})
    return {
        'customer': a.customer, 'collected': a.collected.isoformat() if a.collected else '', 'generated': datetime.date.today().isoformat(),
        'author': AUTHOR, 'authorTitle': AUTHOR_TITLE, 'rating': rating, 'summary': summary, 'kpis': kpis, 'areas': areas,
        'recs': a.recs, 'strengths': a.strengths, 'learn': {k: {'title': v[0], 'url': v[1]} for k, v in LEARN.items()},
        'scope': a.scope(), 'efforts': EFFORT_TEXT, 'horizons': list(dict.fromkeys(HORIZON.values())),
        'licensingNote': 'Microsoft Purview is licensed per user. Where a recommendation needs a capability beyond the current licenses, the licensing model is noted. Microsoft charges apply; no prices are included in this report. See the Microsoft Purview service description for the current licensing guidance.',
    }
