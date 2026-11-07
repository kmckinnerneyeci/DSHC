"""ECI branding shared by the report generators. Source of truth: branding/brand.json and branding/BRAND.md."""
import os, json, base64

DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'branding')
with open(os.path.join(DIR, 'brand.json'), encoding='utf-8') as _f:
    BRAND = json.load(_f)
COLORS = BRAND['colors']
FONTS = BRAND['fonts']


def hexc(name):
    """Colour without '#', as Word expects."""
    return COLORS[name].lstrip('#').upper()


def _read(rel):
    with open(os.path.join(DIR, rel), 'rb') as f:
        return f.read()


def logo_bytes(on_dark=False):
    """Official logo: colour on white, white on ECI Blue. Never recolour (branding/source has originals)."""
    return _read(BRAND['logoOnDark'] if on_dark else BRAND['logo'])


def logo_data_uri(on_dark=False):
    return 'data:image/png;base64,' + base64.b64encode(logo_bytes(on_dark)).decode('ascii')


def font_face_css():
    """@font-face rules with the brand fonts inlined, so exported HTML stays self-contained."""
    out = []
    for f, (family, weight, style) in BRAND.get('fontFiles', {}).items():
        data = base64.b64encode(_read(os.path.join('fonts', f))).decode('ascii')
        out.append(f'@font-face{{font-family:"{family}";font-weight:{weight};font-style:{style};font-display:swap;'
                   f'src:url(data:font/woff2;base64,{data}) format("woff2")}}')
    return '\n'.join(out)


def png_size(data):
    """Width and height in pixels from the PNG IHDR chunk."""
    return int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
