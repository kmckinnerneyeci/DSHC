"""Minimal Word (.docx) writer using only the standard library.

Supports headings, paragraphs with styled runs, hyperlinks, bullets, page breaks,
tables with shaded cells, and a footer with page numbers. Enough for a clean,
editable report without python-docx.

Run specs accepted wherever text is expected:
    "plain text"
    ("text", {"b": True, "i": True, "color": "B42318", "size": 9})
    ("link", "display text", "https://...")
"""
import zipfile, datetime
from xml.sax.saxutils import escape

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'


def _x(s):
    return escape(str(s), {'"': '&quot;'})


class Docx:
    def __init__(self, font='Segoe UI', accent='0F5EA8'):
        self.font, self.accent = font, accent
        self.body, self.links = [], []

    # ---------------------------------------------------------------- runs
    def _run(self, spec):
        if isinstance(spec, str):
            spec = (spec, {})
        if spec[0] == 'link':
            _, text, url = spec
            self.links.append(url)
            rid = f'rIdL{len(self.links)}'
            return f'<w:hyperlink r:id="{rid}" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t xml:space="preserve">{_x(text)}</w:t></w:r></w:hyperlink>'
        text, f = spec
        rpr = ''
        if f.get('b'): rpr += '<w:b/>'
        if f.get('i'): rpr += '<w:i/>'
        if f.get('color'): rpr += f'<w:color w:val="{f["color"]}"/>'
        if f.get('size'): rpr += f'<w:sz w:val="{int(f["size"] * 2)}"/><w:szCs w:val="{int(f["size"] * 2)}"/>'
        parts = str(text).split('\n')
        out = ''
        for n, part in enumerate(parts):
            if n: out += f'<w:r><w:rPr>{rpr}</w:rPr><w:br/></w:r>'
            out += f'<w:r><w:rPr>{rpr}</w:rPr><w:t xml:space="preserve">{_x(part)}</w:t></w:r>'
        return out

    def _runs(self, content):
        if content is None:
            return ''
        if isinstance(content, (str, tuple)):
            content = [content]
        return ''.join(self._run(c) for c in content)

    def _para(self, content, style=None, align=None, keep_next=False, page_break=False, after=None, shade=None):
        ppr = ''
        if style: ppr += f'<w:pStyle w:val="{style}"/>'
        if keep_next: ppr += '<w:keepNext/>'
        if page_break: ppr += '<w:pageBreakBefore/>'
        if shade: ppr += f'<w:shd w:val="clear" w:color="auto" w:fill="{shade}"/>'
        if after is not None: ppr += f'<w:spacing w:after="{after}"/>'
        if align: ppr += f'<w:jc w:val="{align}"/>'
        return f'<w:p><w:pPr>{ppr}</w:pPr>{self._runs(content)}</w:p>'

    # ---------------------------------------------------------------- blocks
    def title(self, text, subtitle=None):
        self.body.append(self._para(text, 'Title'))
        if subtitle: self.body.append(self._para(subtitle, 'Subtitle'))

    def heading(self, text, level=1, page_break=False):
        self.body.append(self._para(text, f'Heading{level}', keep_next=True, page_break=page_break))

    def para(self, content, style=None, **kw):
        self.body.append(self._para(content, style, **kw))

    def bullet(self, content):
        self.body.append(self._para(content, 'ListBullet'))

    def page_break(self):
        self.body.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')

    def table(self, rows, widths=None, header=True, fills=None, font_size=9):
        """rows: list of rows; each cell is run content or {'c': content, 'fill': 'RRGGBB'}.
        widths: column widths in inches. fills: optional per-row fill colour."""
        ncol = max(len(r) for r in rows)
        widths = widths or [6.5 / ncol] * ncol
        tw = [int(w * 1440) for w in widths]
        grid = ''.join(f'<w:gridCol w:w="{w}"/>' for w in tw)
        out = [f'<w:tbl><w:tblPr><w:tblStyle w:val="ReportTable"/><w:tblW w:w="{sum(tw)}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>{grid}</w:tblGrid>']
        for ri, row in enumerate(rows):
            is_head = header and ri == 0
            trpr = '<w:trPr><w:cantSplit/>' + ('<w:tblHeader/>' if is_head else '') + '</w:trPr>'
            cells = ''
            for ci, cell in enumerate(row):
                fill = None
                if isinstance(cell, dict):
                    fill, cell = cell.get('fill'), cell.get('c')
                if is_head: fill = self.accent
                elif fill is None and fills and fills[ri]: fill = fills[ri]
                tcpr = f'<w:tcW w:w="{tw[ci]}" w:type="dxa"/>' + (f'<w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>' if fill else '')
                if is_head:
                    cell = [(c if isinstance(c, str) else c[0], {'b': True, 'color': 'FFFFFF', 'size': font_size}) for c in (cell if isinstance(cell, list) else [cell])]
                else:
                    cell = [(c, {'size': font_size}) if isinstance(c, str) else (c if c[0] == 'link' else (c[0], {'size': font_size, **c[1]})) for c in (cell if isinstance(cell, list) else [cell])]
                cells += f'<w:tc><w:tcPr>{tcpr}</w:tcPr>{self._para(cell, "TableText")}</w:tc>'
            out.append(f'<w:tr>{trpr}{cells}</w:tr>')
        out.append('</w:tbl>')
        self.body.append(''.join(out))
        self.body.append(self._para('', after=60))

    # ---------------------------------------------------------------- package
    def _styles(self):
        f, a = self.font, self.accent
        def st(sid, name, ppr='', rpr='', based='Normal', typ='paragraph', nxt='Normal'):
            return (f'<w:style w:type="{typ}" w:styleId="{sid}"><w:name w:val="{name}"/>'
                    + (f'<w:basedOn w:val="{based}"/>' if based else '') + (f'<w:next w:val="{nxt}"/>' if nxt and typ == 'paragraph' else '')
                    + '<w:qFormat/>' + (f'<w:pPr>{ppr}</w:pPr>' if ppr else '') + (f'<w:rPr>{rpr}</w:rPr>' if rpr else '') + '</w:style>')
        return (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {W}>'
                f'<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="{f}" w:hAnsi="{f}" w:cs="{f}" w:eastAsia="{f}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>'
                '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
                + st('Normal', 'Normal', based=None)
                + st('Title', 'Title', '<w:spacing w:after="60"/>', f'<w:b/><w:color w:val="{a}"/><w:sz w:val="52"/>')
                + st('Subtitle', 'Subtitle', '<w:spacing w:after="240"/>', '<w:color w:val="5B6470"/><w:sz w:val="26"/>')
                + st('Heading1', 'heading 1', f'<w:keepNext/><w:spacing w:before="360" w:after="120"/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="{a}"/></w:pBdr><w:outlineLvl w:val="0"/>', f'<w:b/><w:color w:val="{a}"/><w:sz w:val="32"/>')
                + st('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>', '<w:b/><w:color w:val="1B1F24"/><w:sz w:val="26"/>')
                + st('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="2"/>', f'<w:b/><w:color w:val="{a}"/><w:sz w:val="22"/>')
                + st('ListBullet', 'List Bullet', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="60"/><w:ind w:left="360" w:hanging="360"/>')
                + st('TableText', 'Table Text', '<w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/>')
                + st('Small', 'Small', '', '<w:color w:val="5B6470"/><w:sz w:val="16"/>')
                + st('Callout', 'Callout', f'<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="{a}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="E7F0FA"/><w:spacing w:before="120" w:after="120"/><w:ind w:left="200"/>')
                + f'<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="{a}"/><w:u w:val="single"/></w:rPr></w:style>'
                + '<w:style w:type="table" w:styleId="ReportTable"><w:name w:val="Report Table"/><w:tblPr><w:tblBorders>'
                + ''.join(f'<w:{s} w:val="single" w:sz="4" w:space="0" w:color="D0D5DB"/>' for s in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'))
                + '</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
                '</w:styles>')

    def save(self, path, title='', author='', footer=''):
        now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        link_rels = ''.join(f'<Relationship Id="rIdL{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="{_x(u)}" TargetMode="External"/>'
                            for i, u in enumerate(self.links, 1))
        sect = ('<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="12240" w:h="15840"/>'
                '<w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="540" w:footer="540" w:gutter="0"/></w:sectPr>')
        doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{"".join(self.body)}{sect}</w:body></w:document>'
        foot = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr {W}><w:p><w:pPr><w:pStyle w:val="Small"/><w:tabs><w:tab w:val="right" w:pos="10080"/></w:tabs></w:pPr>'
                f'<w:r><w:rPr><w:color w:val="5B6470"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">{_x(footer)}</w:t></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:tab/><w:t xml:space="preserve">Page </w:t></w:r>'
                '<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
                '<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>')
        numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>'
                     '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="\u2022"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>'
                     '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')
        files = {
            '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
                '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
                '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
                '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
            '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
                '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
            'word/_rels/document.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                '<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
                f'<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>{link_rels}</Relationships>',
            'docProps/core.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
                'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
                f'<dc:title>{_x(title)}</dc:title><dc:creator>{_x(author)}</dc:creator>'
                f'<dcterms:created xsi:type="dcterms:W3CDTF">{now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">{now}</dcterms:modified></cp:coreProperties>',
            'word/document.xml': doc,
            'word/styles.xml': self._styles(),
            'word/numbering.xml': numbering,
            'word/footer1.xml': foot,
        }
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            for name in ['[Content_Types].xml', '_rels/.rels'] + [k for k in files if k not in ('[Content_Types].xml', '_rels/.rels')]:
                z.writestr(name, files[name])
