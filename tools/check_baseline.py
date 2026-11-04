"""Compare a PurviewReview export against baseline/baseline-definition.json (drift / gap check).

Usage: python tools/check_baseline.py <export folder or zip> [--baseline baseline/baseline-definition.json]

Status per baseline item: PRESENT (BL- named object found), EQUIVALENT? (non-BL object that may serve the purpose -
review manually), MISSING, NOT COLLECTED. Matching is intentionally simple; refine as the inforcer template matures.
"""
import sys, os, json
from _export import open_export, load

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = {'DLP': 'DLP-Policies', 'AutoLabel': 'InfoProtection-AutoLabelPolicies', 'Retention': 'Lifecycle-RetentionPolicies',
       'InsiderRisk': 'Risk-InsiderRiskPolicies', 'CommunicationCompliance': 'Risk-CommCompliancePolicies'}
HINT = {'BL-DLP-Copilot-Labeled': 'copilot', 'BL-DLP-Copilot-Prompts': 'copilot', 'BL-RET-Copilot': 'copilot', 'BL-RET-Teams': 'teams',
        'BL-RET-Exchange': 'exchange', 'BL-IRM-Departing-Users': 'depart', 'BL-IRM-Data-Leaks': 'leak', 'BL-IRM-Risky-AI': 'ai',
        'BL-DLP-Endpoint-AI-Sites': 'ai', 'BL-DLP-Personal-Information': 'pii', 'BL-DLP-Financial-Information': 'financ',
        'BL-DLP-Credentials': 'credential', 'BL-DLP-Anonymous-Links': 'anonymous', 'BL-DLP-Labeled-External': 'external'}

def main():
    if len(sys.argv) < 2: raise SystemExit(__doc__)
    bpath = sys.argv[sys.argv.index('--baseline') + 1] if '--baseline' in sys.argv else os.path.join(HERE, '..', 'baseline', 'baseline-definition.json')
    B = json.load(open(bpath, encoding='utf-8')); d = open_export(sys.argv[1])
    rows = []
    L = load(d, 'InfoProtection-SensitivityLabels')
    if L is None: rows.append(('Labels', 'label structure', 'NOT COLLECTED', ''))
    else:
        have = {(l.get('DisplayName') or '').lower().replace('–', '-') for l in L}
        for bl in B['labels']:
            leaf = bl['name'].split(' - ')[-1].lower()
            st = 'PRESENT' if bl['name'].lower() in have else ('EQUIVALENT?' if leaf in have else 'MISSING')
            rows.append(('Label', bl['name'], st, ''))
    for p in B['policies']:
        data = load(d, SRC[p['type']])
        if data is None: rows.append((p['type'], p['name'], 'NOT COLLECTED', '')); continue
        nm = [x.get('Name', '') for x in data]
        if p['name'] in nm:
            obj = next(x for x in data if x.get('Name') == p['name'])
            rows.append((p['type'], p['name'], 'PRESENT', str(obj.get('Mode', ''))))
        else:
            h = HINT.get(p['name'])
            cand = [n for n in nm if h and h in n.lower()]
            rows.append((p['type'], p['name'], 'EQUIVALENT?' if cand else 'MISSING', '; '.join(cand[:3])))
    w = max(len(r[1]) for r in rows)
    for r in rows: print(f'{r[0]:<24} {r[1]:<{w}}  {r[2]:<13} {r[3]}')
    c = {}
    for r in rows: c[r[2]] = c.get(r[2], 0) + 1
    print('\nSummary:', c)

if __name__ == '__main__': main()
