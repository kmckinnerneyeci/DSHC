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

GREEN, AMBER, RED, GREY = ('1E7A46', 'E3F3EA'), ('8A5A00', 'FFF1D6'), ('A4262C', 'FDE7E9'), ('5B6470', 'EEF0F3')
STATUS = {'In place': GREEN, 'Active': GREEN, 'pass': GREEN, 'Aligned': GREEN, 'Missing': RED, 'Not found': RED, 'fail': RED,
          'Gap': RED, 'Disabled': RED, 'Simulation only': AMBER, 'warn': AMBER, 'Partly': AMBER}
LABEL = {'pass': 'Aligned', 'fail': 'Gap', 'warn': 'Improve', 'unknown': 'Not assessed', 'beyond': 'Higher level'}


def chip(s):
    fg, bg = STATUS.get(s, GREY)
    return {'c': [(LABEL.get(s, s), {'b': True, 'color': fg})], 'fill': bg}


def render(m, path):
    d = Docx()
    d.title('Purview Baseline Catalog', f'{m["customer"]}: Label Posture and DLP Controls')
    d.para([('Prepared by ', {'color': '5B6470'}), (m['author'], {'b': True}), ('   Report date ', {'color': '5B6470'}), (m['generated'], {})], after=40)
    d.para([('Baseline level: ', {'b': True}), (m['tier'], {'b': True, 'color': '0F5EA8'}),
            ('\nThis report compares the collected Microsoft Purview configuration with the ECI Purview Baseline Catalog. '
             'Anything that could not be checked from the collected data is shown as Not assessed rather than assumed.', {})], 'Callout')

    d.heading('Overview')
    k = m['kpis']
    d.table([[[(x['value'], {'b': True, 'size': 14, 'color': '0F5EA8'}), ('\n' + x['label'], {'b': True}), ('\n' + x['sub'], {'color': '5B6470', 'size': 8})] for x in k]],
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
    if m['labels']['extra']:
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
        d.table([['Capability', 'Licence found', 'User coverage']] + [[f['label'], 'Found' if f['licensed'] else 'Not found', 'Not assessed' if f['coverage'] is None else f'{f["coverage"]}%'] for f in lic['features']], widths=[3.5, 1.5, 1.5])
    else:
        d.para('Licensing has not been collected for this customer.')

    d.heading('Evidence', page_break=True)
    rows = [['Check', 'Area', 'Status', 'Finding', 'Recommendation']]
    for c in m['checks']:
        if c['status'] != 'beyond':
            rows.append([[(c['id'], {'b': True}), '\n' + c['title']], c['topic'], chip(c['status']), c['detail'], c['recommendation']])
    d.table(rows, widths=[1.3, 0.9, 0.7, 1.8, 1.8], font_size=7.5)
    d.save(path, title=f'Purview Baseline Catalog: {m["customer"]}', author=m['author'], footer=f'{m["customer"]} - Purview Baseline Catalog')


if __name__ == '__main__':
    with open(sys.argv[1], encoding='utf-8') as f:
        render(json.load(f), sys.argv[2])
