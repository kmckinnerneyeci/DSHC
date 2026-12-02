"""Offline tests for build_sharepoint_report.py (stdlib unittest). Run: python -m unittest tools/test_build_sharepoint_report.py"""
import json, os, re, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_sharepoint_report as b  # noqa: E402

SAMPLE = os.path.join(HERE, '..', 'samples', 'PurviewReview-Synthetic')


class BuildTests(unittest.TestCase):
    def test_builds_from_synthetic_export(self):
        out = os.path.join(tempfile.mkdtemp(), 'r.html')
        b.main([SAMPLE, '--out', out, '--customer', 'Contoso'])
        html = open(out, encoding='utf-8').read()
        data = json.loads(re.search(r'id="reportData">(.*?)</script>', html, re.S).group(1))
        self.assertTrue(data['sites']); self.assertTrue(data['rows'])
        self.assertNotIn('__REPORT_DATA__', html)

    def test_script_tag_cannot_be_closed_by_data(self):
        html = b.build([{b.UNIQUE: '1', 'Site name': '</script><b>x'}], [])
        self.assertEqual(html.count('</script>'), html.count('<script'))

    def test_findings(self):
        dag = [{b.UNIQUE: '10', 'Site name': 'A', 'Anyone link count': '2'}, {b.UNIQUE: '0', 'Site name': 'B'}]
        f = b.sharepoint_findings(dag)
        self.assertTrue(any(s == 'High' and 'Anyone' in m for s, m in f))
        self.assertTrue(any('1 of 2 sites' in m for _, m in f))


if __name__ == '__main__':
    unittest.main()
