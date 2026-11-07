"""ECI branding shared by the report generators. Source of truth: branding/brand.json."""
import os, json, base64

DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'branding')
with open(os.path.join(DIR, 'brand.json'), encoding='utf-8') as _f:
    BRAND = json.load(_f)
COLORS = BRAND['colors']


def hexc(name):
    """Colour without '#', as Word expects."""
    return COLORS[name].lstrip('#').upper()


def logo_bytes(on_dark=False):
    with open(os.path.join(DIR, BRAND['logoOnDark' if on_dark else 'logo']), 'rb') as f:
        return f.read()


def logo_data_uri(on_dark=False):
    return 'data:image/png;base64,' + base64.b64encode(logo_bytes(on_dark)).decode('ascii')


def png_size(data):
    """Width and height in pixels from the PNG IHDR chunk."""
    return int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
