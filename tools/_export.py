"""Shared helpers for reading a PurviewReview export folder or zip (stdlib only)."""
import json, os, zipfile, tempfile, re

def open_export(path):
    """Return the export folder that contains manifest.csv / json/. Accepts a folder or a .zip."""
    if path.lower().endswith('.zip'):
        tmp = tempfile.mkdtemp(prefix='pvreview_')
        zipfile.ZipFile(path).extractall(tmp)
        path = tmp
    for root, dirs, files in os.walk(path):
        if 'json' in dirs:
            return root
    raise SystemExit(f'No json/ folder found under {path}')

def load(folder, name):
    """Load json/<name>.json. Returns None if the data set was not collected."""
    f = os.path.join(folder, 'json', name + '.json')
    if not os.path.exists(f):
        return None
    with open(f, encoding='utf-8-sig') as fh:
        txt = fh.read().strip()
    if not txt:
        return []
    data = json.loads(txt)
    return data if isinstance(data, list) else [data]

def names(locs):
    """Location arrays come back as dicts (DisplayName/Name) or strings."""
    out = []
    for x in locs or []:
        out.append((x.get('DisplayName') or x.get('Name')) if isinstance(x, dict) else str(x))
    return out

GUID = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', re.I)
TESTLIKE = re.compile(r'\b(test|demo|dummy|poc|sample|asdf|qwer|temp)\b|^(.)\2{3,}$|ETEST|archived', re.I)
