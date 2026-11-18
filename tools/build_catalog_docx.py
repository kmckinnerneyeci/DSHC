#!/usr/bin/env python3
"""Render the per-customer Baseline Catalog report to Word.

Usage: build_catalog_docx.py <model.json> <out.docx>
The model is produced by platform/lib/catalog.js (build). Standard library only.
"""
import json
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _docx import Docx  # noqa: E402
from _brand import hexc  # noqa: E402

GREEN, AMBER, RED, GREY = ('1E7A46', 'E3F3EA'), ('8A5A00', 'FFF1D6'), ('A4262C', 'FDE7E9'), ('5B6470', 'EEF0F3')
ECI_BLUE = hexc('blue')
SEV = {'High': RED, 'Medium': AMBER, 'Low': GREY}
CHG = {'resolved': GREEN, 'improved': GREEN, 'regressed': RED, 'new': AMBER, 'open': GREY, 'stable': GREY, 'unassessed': GREY}
CHG_LABEL = {'resolved': 'Resolved', 'improved': 'Improved', 'regressed': 'Regressed', 'new': 'New', 'open': 'Still open', 'stable': 'No change', 'unassessed': 'Not assessed'}
STATUS = {'In place': GREEN, 'Active': GREEN, 'pass': GREEN, 'Aligned': GREEN, 'Missing': RED, 'Not found': RED, 'fail': RED,
          'Gap': RED, 'Disabled': RED, 'Simulation only': AMBER, 'warn': AMBER, 'Partly': AMBER}
LABEL = {'pass': 'Aligned', 'fail': 'Gap', 'warn': 'Improve', 'unknown': 'Not assessed', 'beyond': 'Higher level'}


def chip(s):
    fg, bg = STATUS.get(s) or SEV.get(s) or CHG.get(s) or GREY
    return {'c': [(LABEL.get(s) or CHG_LABEL.get(s) or s, {'b': True, 'color': fg})], 'fill': bg}


def findings_sections(d, m):
    F = m['findings']
    openf = [f for f in F['findings'] if f['status'] in ('fail', 'warn')]
    s = F['summary']
    sev = F['bySeverity']
    score = 'n/a' if s['score'] is None else str(s['score']) + '%'
    d.heading('Summary')
    kp = [(score, 'Alignment score', 'Share of assessed findings aligned'), (str(sev['High']), 'High priority', f'{sev["Medium"]} medium, {sev["Low"]} low'), (str(s['pass']), 'In place', f'{s["warn"]} to improve, {s["fail"]} gaps'), (str(s['unknown']), 'Not assessed', 'Needs data not collected')]
    d.table([[[(v, {'b': True, 'size': 14, 'color': ECI_BLUE}), ('\n' + l, {'b': True}), ('\n' + sub, {'color': '5B6470', 'size': 8})] for v, l, sub in kp]], widths=[7.0 / 4] * 4, header=False, fills=['F6F7F9'])
    if F.get('previous'):
        d.para('Compared with the assessment saved on ' + F['previous']['at'][:10] + '.')
    top = [f for f in openf if f['severity'] == 'High'][:8]
    if top:
        d.heading('Where to start', 2)
        d.table([['Finding', 'Why it matters', 'Recommended action']] + [[[(f['id'], {'b': True}), ('\n' + f['title'], {})], f['why'], f['recommendation']] for f in top], widths=[2.0, 2.5, 2.5], font_size=8)
    d.heading('Findings', page_break=True)
    d.para('Gaps and items to improve, highest priority first.')
    for name in ('High', 'Medium', 'Low'):
        rows = [f for f in openf if f['severity'] == name]
        if not rows:
            continue
        d.heading(f'{name} priority ({len(rows)})', 2)
        d.table([['Finding', 'Status', 'Change', 'What was found', 'Recommendation']] + [[[(f['id'], {'b': True}), ('\n' + f['title'], {})], chip(f['status']), chip(f['change']) if f.get('change') else 'First assessment', f['detail'], f['recommendation']] for f in rows], widths=[1.6, 0.7, 0.8, 1.9, 2.0], font_size=8)
    unk = [f for f in F['findings'] if f['status'] == 'unknown']
    if unk:
        d.heading(f'Not assessed ({len(unk)})', 2)
        d.table([['Finding', 'Area', 'Reason']] + [[f['id'] + '\n' + f['title'], f['topic'], f['detail']] for f in unk], widths=[2.4, 1.6, 3.0], font_size=8)
    d.heading('Changes and trend', page_break=True)
    if F.get('previous'):
        for key, label in (('resolved', 'Resolved'), ('improved', 'Improved'), ('regressed', 'Regressed'), ('new', 'New')):
            rows = [f for f in F['findings'] if f.get('change') == key]
            if rows:
                d.heading(f'{label} ({len(rows)})', 2)
                d.table([['Finding', 'Area', 'Status now']] + [[f['id'] + '\n' + f['title'], f['topic'], chip(f['status'])] for f in rows], widths=[3.4, 2.0, 1.6], font_size=8)
    else:
        d.para('No earlier assessment has been saved, so there is nothing to compare with yet.')
    if F.get('baselineCompared'):
        d.heading('Since the agreed baseline', 2)
        d.table([['Finding', 'Status now', 'Since baseline']] + [[f['id'] + '\n' + f['title'], chip(f['status']), chip(f['sinceBaseline'])] for f in F['findings'] if f.get('sinceBaseline') and f['sinceBaseline'] not in ('stable', 'unassessed')], widths=[4.0, 1.5, 1.5], font_size=8)
    if F['trend']:
        d.heading('Saved assessment points', 2)
        d.table([['Date', 'Level', 'Score', 'In place', 'Improve', 'Gaps']] + [[t['at'][:10], t['tier'], 'n/a' if t['score'] is None else str(t['score']) + '%', str(t['pass']), str(t['warn']), str(t['fail'])] for t in reversed(F['trend'])], widths=[1.4, 1.2, 1.0, 1.2, 1.1, 1.1], font_size=8)
    d.heading('Remediation plan', page_break=True)
    d.para('A suggested order of work. Each policy change follows the rollout stages in this report, with customer approval at each move. Microsoft licensing or usage charges apply to the capabilities involved.')
    for when, name in (('Now', 'High'), ('Next', 'Medium'), ('Later', 'Low')):
        rows = [f for f in openf if f['severity'] == name]
        if rows:
            d.heading(f'{when}: {name} priority ({len(rows)})', 2)
            d.table([['Action', 'Where', 'Finding']] + [[f['recommendation'], f['where'], f['id'] + '\n' + f['title']] for f in rows], widths=[3.4, 2.0, 1.6], font_size=8)


def accepted_section(d, F):
    acc = [f for f in F['findings'] if f['status'] == 'accepted']
    if not acc:
        return
    d.heading(f'Accepted risks ({len(acc)})', 2)
    d.para('The customer has reviewed these findings and decided to accept the risk. They are not part of the remediation plan above and should be revisited at the next review.')
    d.table([['Finding', 'Area', 'Reason for accepting', 'Accepted']] + [[f['id'] + '\n' + f['title'], f['topic'], f['acceptedRisk']['reason'], f['acceptedRisk']['at'][:10] + (', ' + f['acceptedRisk']['by'] if f['acceptedRisk'].get('by') else '')] for f in acc], widths=[2.4, 1.3, 2.4, 0.9], font_size=8)


def render(m, path):
    d = Docx()
    env = bool(m.get('findings'))
    d.title('Purview Environment Review' if env else 'Purview Baseline Catalog', m['customer'] + (': Findings and Recommendations' if env else ': Label Posture and DLP Controls'))
    d.para([('Prepared by ', {'color': '5B6470'}), (m['author'], {'b': True}), ('   Report date ', {'color': '5B6470'}), (m['generated'], {})], after=40)
    d.para([('Baseline level: ', {'b': True}), (m['tier'], {'b': True, 'color': ECI_BLUE}),
            ('\nThis report compares the collected Microsoft Purview configuration with the ECI Purview Baseline Catalog. '
             'Anything that could not be checked from the collected data is shown as Not assessed rather than assumed.', {})], 'Callout')

    if env:
        findings_sections(d, m)
        accepted_section(d, m['findings'])
    d.heading('Baseline catalog overview' if env else 'Overview', page_break=env)
    k = m['kpis']
    d.table([[[(x['value'], {'b': True, 'size': 14, 'color': ECI_BLUE}), ('\n' + x['label'], {'b': True}), ('\n' + x['sub'], {'color': '5B6470', 'size': 8})] for x in k]],
            widths=[7.0 / len(k)] * len(k), header=False, fills=['F6F7F9'])
    if m.get('stage'):
        d.para([('Current stage: ', {'b': True}), (f'{m["stage"]["n"]}, {m["stage"]["label"]}. ', {'b': True}), m['stage']['meaning'] + '.'])
    d.heading('Baseline levels', 2)
    heads = [''] + [t['label'] + (' (this customer)' if t['id'] == m['tierId'] else '') for t in m['tiers']]
    n = len(heads)
    rows = [heads] + [[[(r[0], {'b': True})]] + r[1:] for r in m['tierRows']] + [[[('Licensing model', {'b': True})]] + [t['licensing'] for t in m['tiers']]]
    d.table(rows, widths=[1.0] + [6.0 / (n - 1)] * (n - 1), font_size=8)
    d.heading('Alignment by area', 2)
    d.table([['Area', 'Status', 'Checks aligned']] + [[t['topic'], chip(t['rating']), f'{t["pass"]} of {t["total"]}' if t['total'] else 'None'] for t in m['topics']], widths=[3.0, 1.5, 2.0])

    d.heading('Label posture', page_break=True)
    d.para('Four top-level labels, ordered from least to most sensitive. The same structure is used at every level; lower levels publish fewer sublabels.')
    rows = [['Recommended label', 'Use', 'Protection', 'Levels', 'Status', 'Found']]
    for r in m['labels']['rows']:
        found = (r.get('found') or 'None') + ('\nEncrypted' if r.get('encrypted') else '') + ('\n' + r['encNote'] if r.get('encNote') else '')
        rows.append([[(r['name'], {'b': True})] + ([('\nCustomer-specific', {'color': '5B6470', 'size': 7})] if r.get('custom') else []), r['use'], f'Marking: {r.get("marking") or "Not set"}\nEncryption: {r.get("encryption") or "Not set"}\nExternal sharing: {r.get("sharing") or "Not set"}', 'This customer' if r.get('custom') else r['tiers'], chip(r['status']), found])
    d.table(rows, widths=[1.2, 1.5, 1.7, 0.7, 0.7, 0.9], font_size=8)
    if m['labels'].get('removed'):
        d.heading('Baseline labels left out for this customer', 2)
        d.para('These baseline labels were removed when tailoring the recommendation: ' + '; '.join(m['labels']['removed']) + '.')
    if m['labels'].get('tenant'):
        AL = {'keep': 'Keep', 'rename': 'Rename', 'merge': 'Merge into a recommended label', 'retire': 'Retire', 'review': 'To review'}
        d.heading('Current labels mapped to recommended labels', 2)
        d.para('Every label found in this tenant, the recommended label it corresponds to and the agreed action. Labels not yet decided show To review.')
        d.table([['Current label', 'Matches recommended label', 'Encrypted', 'Action', 'Target and note']] + [[[(x['name'], {'b': True})], x.get('recommended') or 'Not in the recommended set', 'n/a (parent)' if x.get('parent') else ('Yes' if x.get('encrypted') else 'No'), AL.get(x['action'], x['action']) + ('' if x.get('decided') else ' (suggested)'), ' - '.join(v for v in (x.get('target'), x.get('note')) if v)] for x in m['labels']['tenant']], widths=[1.8, 1.6, 0.8, 1.0, 1.3], font_size=8)
    elif m['labels']['extra']:
        d.heading('Labels in the tenant that are not part of the catalog', 2)
        for x in m['labels']['extra']:
            d.bullet(x)
    d.heading('Label policy settings', 2)
    d.table([['Recommended setting', 'Status', 'What was found']] + [[s['text'], chip(s['status']), s['detail']] for s in m['labelSettings']], widths=[2.6, 0.9, 3.0])

    d.heading('DLP controls', page_break=True)
    d.para('DLP reads the label and the content, then allows and records, educates and captures a justification, or blocks and alerts. All alerts should go to a monitored shared mailbox, the SOC or the compliance team, never an individual.')
    d.heading('Controls by label', 2)
    d.table([['Label', 'Response when shared externally', 'Devices and browsers']] + [[[(r['name'], {'b': True})], r.get('dlp') or 'Not set', r.get('devices') or 'Not set'] for r in m['labels']['rows']], widths=[2.0, 2.5, 2.0], font_size=8)
    d.heading('Protections that do not depend on a label', 2)
    rows = [['Protection', 'Detects', 'Response', 'Status', 'Matching policies']]
    for p in m['protections']:
        rows.append([[(p['name'], {'b': True})], p['detects'], p['response'], chip(p['status']) if p['inTier'] else chip('Higher level'), '\n'.join(p['found']) or 'None'])
    d.table(rows, widths=[1.1, 1.6, 1.4, 0.8, 1.6], font_size=8)
    d.para([('Policies are matched by name and by the sensitive information types in their rules. A policy that protects the same content under a different name may appear as Not found; confirm against the policy list before acting.', {'i': True, 'color': '5B6470', 'size': 8})])
    dm = m.get('dlpMap') or {}
    if dm.get('assessed') and dm.get('rows'):
        d.heading('Current DLP policies mapped to the baseline', 2)
        d.table([['Policy', 'State', 'Baseline protection covered', 'Suggested next step']] + [[[(x['name'], {'b': True})], x['state'], '; '.join(x['covers']) or 'None matched', x['next']] for x in dm['rows']], widths=[1.8, 0.8, 1.7, 2.2], font_size=8)

    if m.get('coverage'):
        d.heading('Requirement coverage', page_break=True)
        d.para('Customer requirements mapped to what the tenant is configured to detect today, rated from the checks behind each one.')
        for pr in m['coverage']:
            d.heading(pr['name'], 2)
            rows = [['Requirement', 'Rating', 'Evidence']]
            for r in pr['requirements']:
                ev = '\n'.join(f'{e["id"]}: {e["detail"]}' for e in r['evidence']) or 'No automated evidence. Confirm in the portal.'
                rows.append([[(r['text'], {'b': True})] + ([('\nOptional', {'color': '5B6470', 'size': 7})] if r.get('optional') else []), r['rating'], ev])
            d.table(rows, widths=[2.2, 0.9, 3.4], font_size=8)

    d.heading('Copilot and detection', page_break=True)
    d.heading('DLP rules', 2)
    rules = m.get('dlpRules')
    if rules is None:
        d.para('DLP rules were not collected.')
    elif not rules:
        d.para('No DLP rules were found.')
    else:
        rows = [['Rule', 'Policy', 'Mode', 'Locations', 'Detects', 'Action', 'Alerts']]
        for r in rules:
            det = '; '.join(r['detects']) or 'Not identified'
            if r['copilot']:
                det += '\nCopilot: ' + '; '.join(r['copilot'])
            rows.append([[(r['name'], {'b': True})], r['policy'], r['state'], ', '.join(r['workloads']) + (' (external only)' if r['external'] else ''), det, r['action'], ('Yes' + (f' ({r["severity"]})' if r['severity'] else '')) if r['alerts'] else 'No'])
        d.table(rows, widths=[1.1, 1.0, 0.6, 0.9, 1.6, 0.8, 0.5], font_size=7.5)
    d.heading('Detection volume', 2)
    v = m.get('volume')
    if not v:
        d.para('Activity Explorer data was not collected.')
    else:
        if v['breakdown']:
            d.para(f'Matches from enforced policies: {v["enforced"]}. Matches from policies in simulation: {v["simulation"]}. Simulation matches do not reach the DLP alerts console or Microsoft Defender.')
            for title, key, head in (('Policies', 'policies', 'Policy'), ('Sensitive information types detected', 'sits', 'Type'), ('Labels on matched content', 'labels', 'Label')):
                if v[key]:
                    d.para([(title, {'b': True})])
                    extra = key == 'policies'
                    d.table([[head] + (['Mode'] if extra else []) + ['Location', 'Matches']] + [[x['name']] + ([x['state']] if extra else []) + [x['workload'], str(x['events'])] for x in v[key]], font_size=8)
        else:
            d.para('Only activity totals were collected. Re-run the toolkit at version 2.1 or later for a breakdown by policy, rule and sensitive information type.')
        if v['activities']:
            d.para([('Activity totals', {'b': True})])
            d.table([['Activity', 'Location', 'Events']] + [[x['activity'], x['workload'], str(x['events'])] for x in v['activities']], font_size=8)
    c = m['copilotAudit']
    d.heading('Copilot audit trail', 2)
    for x in c['shows']:
        d.bullet(x)
    d.para([(c['notShown'], {'i': True, 'color': '5B6470', 'size': 8})])
    s = c.get('sample')
    if not s:
        d.para('A Copilot audit sample was not collected.')
    elif not s['records']:
        d.para(f'No Copilot interaction records were found in the last {s["days"]} days.')
    else:
        d.table([['Measure', 'Value'],
                 [f'Records sampled (last {s["days"]} days)', str(s['records'])],
                 ['Copilot experiences', ', '.join(f'{h["name"]} ({h["count"]})' for h in s['hosts'])],
                 ['Records referencing labeled content', str(s['withLabel'])], ['Records with DLP policy details', str(s['withPolicy'])],
                 ['Jailbreak attempts detected', str(s['jailbreak'])], ['Prompt-injection attempts detected', str(s['xpia'])], ['Records using web search', str(s['web'])]], widths=[3.0, 3.5], font_size=8)

    d.heading('Lifecycle and oversight', page_break=True)
    rows = [['Control', 'Essentials', 'Standard', 'Advanced', 'Regulated', 'This tenant']]
    for l in m['lifecycle']:
        t = '\n'.join(f'{LABEL.get(c["status"], c["status"])}: {c["detail"]}' for c in l['assessed']) or 'No automated check; confirm in the portal.'
        rows.append([[(l['control'], {'b': True})], l['essentials'], l['standard'], l['advanced'], l['regulated'], t])
    d.table(rows, widths=[0.9, 1.1, 1.1, 1.2, 1.1, 1.1], font_size=7.5)

    d.heading('Rollout and decisions', page_break=True)
    d.table([['Stage', 'What happens', 'Important detail']] + [[[(r['stage'], {'b': True})], r['what'], r['detail']] for r in m['rollout']], widths=[1.0, 2.5, 3.0])
    d.heading('Decisions needed', 2)
    d.table([['Decision', 'Recorded']] + [[x['text'], chip('Active' if x['answered'] else 'Missing') if x['answered'] is not None else 'Workshop'] for x in m['decisions']], widths=[5.2, 1.3])

    d.heading('Licensing and Microsoft charges', page_break=True)
    d.para('The capabilities in this catalog are provided by Microsoft, and Microsoft licensing or usage charges apply, per user. Some scenarios are billed by Microsoft pay-as-you-go through a linked Azure subscription.')
    lic = m.get('licensing')
    if lic:
        d.para(lic['note'])
        d.table([['Capability', 'Licence found', 'User coverage']] + [[f['label'], 'Not confirmed' if f['licensed'] is None else 'Found' if f['licensed'] else 'Not found', 'Not assessed' if f['coverage'] is None else f'{f["coverage"]}%'] for f in lic['features']], widths=[3.5, 1.5, 1.5])
    else:
        d.para('Licensing has not been collected for this customer.')

    d.heading('Evidence', page_break=True)
    rows = [['Check', 'Area', 'Status', 'Finding', 'Recommendation']]
    for c in m['checks']:
        if c['status'] != 'beyond':
            rows.append([[(c['id'], {'b': True}), '\n' + c['title']], c['topic'], chip(c['status']), c['detail'], c['recommendation']])
    d.table(rows, widths=[1.3, 0.9, 0.7, 1.8, 1.8], font_size=7.5)
    kind = 'Environment Review' if env else 'Baseline Catalog'
    d.save(path, title=f'Purview {kind}: ' + m['customer'], author=m['author'], footer=m['customer'] + ' - Purview ' + kind)


if __name__ == '__main__':
    with open(sys.argv[1], encoding='utf-8') as f:
        render(json.load(f), sys.argv[2])
