"""Build the SharePoint permission inheritance report (interactive HTML, prints to PDF).

Usage:
  python tools/build_sharepoint_report.py <export folder or .zip> [--customer NAME] [--prepared-by TEXT] [--out FILE]
  python tools/build_sharepoint_report.py --dag-csv FILE [--item-csv FILE] --out FILE [--customer NAME]

Inputs (from the export, or given directly):
  json/SharePoint-SitePermissionsDAG.json     Data access governance Site permissions report (site level)
  json/SharePoint-ItemUniquePermissions.json  Get-SPOBrokenInheritanceFolders-v5 output (folder/file level, optional)
  --dag-csv / --item-csv override or replace them.

Output: SharePointInheritanceReport.html in the export folder (or --out). Self-contained, no network access.
Contains customer site names and, with item data, user names: handle like the export, never commit.
Read-only; never touches a tenant. Python 3.9+, standard library only.
"""
import argparse, csv, datetime, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _export import open_export, load  # noqa: E402
from _brand import logo_data_uri, font_face_css  # noqa: E402

TEMPLATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'templates', 'sharepoint_inheritance.html')
UNIQUE = 'Items with unique permissions count'
ITEM_COLS = ['SiteTitle', 'SiteUrl', 'Library', 'ObjectType', 'ObjectName', 'ObjectPath', 'ParentPath',
             'PrincipalName', 'PrincipalLoginName', 'PrincipalType', 'PermissionLevels', 'Status', 'Error']


def read_csv(path):
    with open(path, encoding='utf-8-sig', newline='') as fh:
        return list(csv.DictReader(fh))


def num(row, key):
    try:
        return float(str(row.get(key) or '0').replace(',', '').strip() or 0)
    except ValueError:
        return 0.0


def site_name(r):
    return (r.get('Site name') or '').strip() or r.get('Site URL') or '(unnamed site)'


def sharepoint_findings(dag):
    """Site-level findings as (severity, message), severities High/Medium/Low/Info (analyze_export.py scale)."""
    out = []
    if not dag:
        return out
    withu = sorted([r for r in dag if num(r, UNIQUE) > 0], key=lambda r: -num(r, UNIQUE))
    total = sum(num(r, UNIQUE) for r in dag)
    pct = round(len(withu) / len(dag) * 100)
    out.append(('Medium' if pct >= 25 else 'Low',
                f'{len(withu)} of {len(dag)} sites ({pct}%) have broken permission inheritance ({int(total)} items with unique permissions)'))
    top = withu[:3]
    if total and top:
        share = round(sum(num(r, UNIQUE) for r in top) / total * 100)
        if share >= 50:
            out.append(('Info', f'Top 3 sites hold {share}% of unique-permission items: ' +
                        ', '.join(f'{site_name(r)} ({int(num(r, UNIQUE))})' for r in top)))
    for col, sev, label in [('Anyone link count', 'High', '"Anyone" links'),
                            ('Everyone permission count', 'High', 'permissions granted to "Everyone"'),
                            ('EEEU permission count', 'Medium', 'permissions granted to "Everyone except external users"'),
                            ('Guest user permissions', 'Medium', 'guest permissions'),
                            ('PeopleInYourOrg link count', 'Low', 'organization-wide sharing links')]:
        hit = [r for r in dag if num(r, col) > 0]
        if hit:
            out.append((sev, f'{len(hit)} site{"s" if len(hit) != 1 else ""} {"have" if len(hit) != 1 else "has"} {label} ({int(sum(num(r, col) for r in hit))} in total)'))
    return out


def build(dag, items, customer='', prepared_by='ECI'):
    with open(TEMPLATE, encoding='utf-8') as fh:
        tpl = fh.read()
    rows = [{k: r.get(k, '') for k in ITEM_COLS} for r in (items or [])]
    data = {'meta': {'customer': customer, 'preparedBy': prepared_by,
                     'generated': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
                     'totalSites': len(dag or [])},
            'rows': rows, 'sites': dag or []}
    payload = json.dumps(data, ensure_ascii=False).replace('</', '<\\/')
    return tpl.replace('__FONTS__', font_face_css()).replace('__LOGO__', logo_data_uri(on_dark=True)).replace('__REPORT_DATA__', payload)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('export', nargs='?', help='PurviewReview export folder or .zip')
    ap.add_argument('--dag-csv'); ap.add_argument('--item-csv'); ap.add_argument('--out')
    ap.add_argument('--customer', default=''); ap.add_argument('--prepared-by', default='ECI')
    a = ap.parse_args(argv)
    if not a.export and not a.dag_csv and not a.item_csv:
        ap.error('give an export folder, --dag-csv or --item-csv')

    folder = open_export(a.export) if a.export else None
    dag = read_csv(a.dag_csv) if a.dag_csv else (load(folder, 'SharePoint-SitePermissionsDAG') if folder else None) or []
    items = read_csv(a.item_csv) if a.item_csv else (load(folder, 'SharePoint-ItemUniquePermissions') if folder else None) or []
    if dag and UNIQUE not in dag[0]:
        raise SystemExit(f'Site-level data has no "{UNIQUE}" column; is it a Data access governance Site permissions report?')
    if not dag and not items:
        raise SystemExit('No SharePoint inheritance data found. ')
    out = a.out or (os.path.join(folder, 'SharePointInheritanceReport.html') if folder and a.export and not a.export.lower().endswith('.zip')
                    else None)
    if not out:
        raise SystemExit('Use --out to say where to write the report.')
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write(build(dag, items, a.customer, a.prepared_by))
    print(f'Written {out}  ({len(dag)} sites, {len(items)} item-level rows)')
    for sev, msg in sharepoint_findings(dag):
        print(f'[{sev:<6}] SharePoint: {msg}')


if __name__ == '__main__':
    main()
