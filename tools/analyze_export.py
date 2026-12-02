"""Deeper offline analysis of a PurviewReview export (the checks we did by hand for ECI).

Usage: python tools/analyze_export.py <export folder or zip> [--json out.json]

Prints findings as: [SEVERITY] Area: message. Read-only; never touches a tenant.
"""
import sys, json, collections
from _export import open_export, load, names, GUID, TESTLIKE
from build_sharepoint_report import sharepoint_findings

F = []
def add(sev, area, msg): F.append({'severity': sev, 'area': area, 'finding': msg})

def labels(d):
    L = load(d, 'InfoProtection-SensitivityLabels'); P = load(d, 'InfoProtection-LabelPolicies')
    if L is None: return add('Info', 'Labels', 'Not collected')
    by = {l.get('Guid'): l for l in L}
    disp = lambda l: l.get('DisplayName') or l.get('Name')
    enc = [disp(l) for l in L if l.get('EncryptionEnabled') is True]
    add('Info', 'Labels', f'{len(L)} labels, {sum(1 for l in L if not l.get("ParentId"))} top-level, {len(enc)} apply encryption: {", ".join(enc) or "none"}')
    # priority sanity: a top-level label whose name suggests low sensitivity should not outrank a high one
    rank = {'public': 1, 'general': 2, 'personal': 1, 'internal': 3, 'confidential': 4, 'highly confidential': 5, 'strictly confidential': 5, 'restricted': 5}
    tops = sorted([l for l in L if not l.get('ParentId')], key=lambda l: l.get('Priority', 0))
    seen = []
    for l in tops:
        n = disp(l).lower(); r = next((v for k, v in sorted(rank.items(), key=lambda kv: -len(kv[0])) if k in n), None)
        if r is None: continue
        for pn, pr in seen:
            if pr > r: add('High', 'Labels', f'Label order inverted: "{disp(l)}" (priority {l.get("Priority")}) ranks as MORE sensitive than "{pn}"')
        seen.append((disp(l), r))
    dup = [k for k, v in collections.Counter(disp(l) for l in L).items() if v > 1]
    if dup: add('Medium', 'Labels', f'Duplicate label display names: {", ".join(dup)}')
    t = [disp(l) for l in L if TESTLIKE.search(disp(l) or '')]
    if t: add('Medium', 'Labels', f'Test-looking labels: {", ".join(t)}')
    if P is not None:
        pub = set()
        for p in P:
            for x in (p.get('Labels') or []) + (p.get('ScopedLabels') or []): pub.add(str(x))
        un = [disp(l) for l in L if not l.get('Disabled') and l.get('Name') not in pub and l.get('Guid') not in pub and disp(l) not in pub]
        if un: add('Medium', 'Labels', f'{len(un)} enabled labels not in any label policy: {", ".join(un)}')
        for p in P:
            s = ' '.join(map(str, p.get('Settings') or [])).lower()
            if 'defaultlabelid' not in s: add('Low', 'Labels', f'Label policy "{p["Name"]}" has no default label')
            if TESTLIKE.search(p['Name']): add('Medium', 'Labels', f'Test-looking label policy "{p["Name"]}" - retire rather than tune')

def autolabel(d):
    P = load(d, 'InfoProtection-AutoLabelPolicies')
    if P is None: return add('Info', 'Auto-labeling', 'Not collected')
    sites = collections.defaultdict(list); disp = {}
    for p in P:
        if str(p.get('Mode', '')).startswith('Test'): add('Medium', 'Auto-labeling', f'"{p["Name"]}" still in simulation ({p.get("Mode")}), last changed {p.get("WhenChangedUTC")}')
        locs = p.get('SharePointLocation') or []
        if len(locs) >= 90: add('Info', 'Auto-labeling', f'"{p["Name"]}" lists {len(locs)} sites (limit is 100 per policy) - consider an adaptive scope')
        for s in locs:
            if isinstance(s, dict): sites[s.get('Name')].append(p['Name']); disp[s.get('Name')] = s.get('DisplayName')
    dups = {k: v for k, v in sites.items() if len(v) > 1}
    if dups: add('Medium', 'Auto-labeling', f'{len(dups)} sites appear in more than one auto-labeling policy')
    t = [disp[k] for k in sites if TESTLIKE.search(disp.get(k) or '')]
    if t: add('Medium', 'Auto-labeling', f'{len(t)} test/demo/archived sites in auto-labeling scope')

def dlp(d):
    P = load(d, 'DLP-Policies'); R = load(d, 'DLP-Rules')
    if P is None: return add('Info', 'DLP', 'Not collected')
    modes = collections.Counter(p.get('Mode') for p in P)
    add('Info', 'DLP', f'{len(P)} policies by mode: {dict(modes)}')
    for p in P:
        if str(p.get('Mode', '')).startswith('Test'):
            add('High' if not TESTLIKE.search(p['Name']) else 'Medium', 'DLP',
                f'"{p["Name"]}" in simulation - its alerts do NOT reach the alert console/Defender' + (' (test-named: retire)' if TESTLIKE.search(p['Name']) else ''))
        elif p.get('Mode') == 'Enable' and TESTLIKE.search(p['Name']):
            add('Medium', 'DLP', f'Test-named policy is ENFORCED: "{p["Name"]}"')
        if p.get('DistributionStatus') not in (None, 'Success'):
            add('Medium', 'DLP', f'"{p["Name"]}" distribution status {p.get("DistributionStatus")}')
    for r in R or []:
        acts = [k for k in ('BlockAccess', 'NotifyUser', 'GenerateAlert', 'GenerateIncidentReport', 'EncryptRMSTemplate', 'RestrictAccess', 'EndpointDlpRestrictions') if r.get(k) not in (None, False, [], '')]
        nm = (r.get('Name') or '') + ' ' + (r.get('ParentPolicyName') or '')
        if 'block' in nm.lower() and not r.get('BlockAccess') and not r.get('RestrictAccess') and not r.get('EndpointDlpRestrictions'):
            add('High', 'DLP', f'Rule "{r.get("Name")}" is named "block" but has no block action')
        if not acts: add('Low', 'DLP', f'Rule "{r.get("Name")}" has no actions or notifications')
        for u in r.get('GenerateAlert') or []:
            if '@' in str(u) and not any(x in str(u).lower() for x in ('soc', 'alert', 'security', 'admin')):
                add('Medium', 'DLP', f'Rule "{r.get("Name")}" alerts an individual mailbox ({u})')

def retention(d):
    P = load(d, 'Lifecycle-RetentionPolicies'); R = load(d, 'Lifecycle-RetentionRules'); A = load(d, 'Lifecycle-AppRetentionPolicies')
    if P is None: return add('Info', 'Retention', 'Not collected')
    real = [p for p in P if p.get('Enabled') is not False and 'Publish' not in str(p.get('RetentionRuleTypes')) and 'AutoApply' not in str(p.get('RetentionRuleTypes'))]
    for key, label in [('ExchangeLocation', 'Exchange'), ('SharePointLocation', 'SharePoint'), ('OneDriveLocation', 'OneDrive'), ('ModernGroupLocation', 'Microsoft 365 Groups'), ('TeamsChatLocation', 'Teams chats'), ('TeamsChannelLocation', 'Teams channels')]:
        if not any(p.get(key) for p in real): add('High' if label in ('SharePoint', 'OneDrive') else 'Medium', 'Retention', f'No retention policy covers {label} (label-publishing policies do not count)')
    for p in P:
        if p.get('RestrictiveRetention') is True: add('High', 'Retention', f'Preservation Lock ON for "{p["Name"]}" - irreversible; confirm intended' + (' (test-named!)' if TESTLIKE.search(p['Name']) else ''))
    for r in R or []:
        if r.get('PublishComplianceTag') or r.get('ApplyComplianceTag'):
            continue  # label publishing rule - duration lives on the label
        if str(r.get('RetentionDuration')).lower() in ('unlimited', 'none') and r.get('RetentionComplianceAction') == 'Keep':
            add('Medium', 'Retention', f'Rule "{r.get("Name")}" keeps content forever with no deletion')
    if A is not None and not any('copilot' in json.dumps(a).lower() for a in A):
        add('Medium', 'Retention', 'No retention policy for Copilot interactions (separate location from Teams chats)')

def alerts(d):
    A = load(d, 'Audit-AlertPolicies')
    if A is None: return add('Info', 'Alerts', 'Not collected')
    off = [a['Name'] for a in A if a.get('Disabled')]
    if off: add('Medium', 'Alerts', f'{len(off)} of {len(A)} alert policies are off: {", ".join(off[:12])}{"..." if len(off) > 12 else ""}')
    if any('forwarding/redirect' in a['Name'].lower() and a.get('Disabled') for a in A):
        add('High', 'Alerts', 'Built-in "Creation of forwarding/redirect rule" alert is OFF')
    ind = collections.Counter(u for a in A if not a.get('Disabled') for u in (a.get('NotifyUser') or []) if '@' in str(u))
    if ind: add('Info', 'Alerts', f'Alert recipients that are mailboxes (confirm shared, not personal): {dict(ind)}')
    if not load(d, 'Audit-AuditRetentionPolicies'): add('Low', 'Audit', 'No custom audit log retention policies (license default applies)')

def risk(d):
    I = load(d, 'Risk-InsiderRiskPolicies'); C = load(d, 'Risk-CommComplianceRules'); S = load(d, 'eDiscovery-ComplianceSearches')
    for p in I or []:
        loc = names(p.get('ExchangeLocation'))
        if loc and loc != ['All'] and len(loc) < 3: add('Low', 'Insider Risk', f'"{p["Name"]}" scoped to {len(loc)} user(s)')
    for r in C or []:
        if str(r.get('SamplingRate')) == '100' and 'AllUsers' in str(r.get('Condition')): add('Low', 'Comm Compliance', f'"{r.get("Name")}" reviews 100% of messages for all users - confirm reviewer capacity')
    if S:
        orphan = [s for s in S if not (s.get('CaseName') or s.get('CaseId'))]
        if orphan: add('Low', 'eDiscovery', f'{len(orphan)} content searches outside cases; {sum(1 for s in S if s.get("Status") == "NotStarted")} never run')

def sharepoint(d):
    for sev, msg in sharepoint_findings(load(d, 'SharePoint-SitePermissionsDAG')): add(sev, 'SharePoint', msg)

def main():
    if len(sys.argv) < 2: raise SystemExit(__doc__)
    d = open_export(sys.argv[1])
    for fn in (labels, autolabel, dlp, retention, alerts, risk, sharepoint): fn(d)
    order = {'High': 0, 'Medium': 1, 'Low': 2, 'Info': 3}
    for f in sorted(F, key=lambda f: (order[f['severity']], f['area'])):
        print(f"[{f['severity']:<6}] {f['area']}: {f['finding']}")
    if '--json' in sys.argv:
        out = sys.argv[sys.argv.index('--json') + 1]
        json.dump(F, open(out, 'w'), indent=2); print(f'\nWritten {out}')

if __name__ == '__main__': main()
