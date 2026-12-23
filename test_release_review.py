import contextlib,hashlib,io,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import archive_canvas as a

class ReleaseTests(unittest.TestCase):
    def test_status_and_release_selection(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            for k,data,matched in [('large',b'abcdefgh',True),('legacy',b'1234567890',False),('smaller',b'1234',True),('bad',b'xxxxx',True)]:
                file=root/'Media'/f'{k}.mov'
                file.parent.mkdir(exist_ok=True)
                file.write_bytes(data if k!='bad' else b'yyyyy')
                h=hashlib.sha256(data).hexdigest()
                rec={'asset_id':k,'bytes':len(data),'sha256':h,'capture_date':'2024-01-01','original_filename':file.name,'relative_path':str(file.relative_to(root))}
                if matched:rec['source_sha256']=h
                a.write_json(root/'Catalogue'/'Receipts'/f'{k}.json',rec)
            staging=root/'Catalogue'/'In Progress'
            staging.mkdir()
            (staging/'pending.part').write_bytes(b'partial')
            out=io.StringIO()
            with patch.object(a,'sha256_file',side_effect=AssertionError("Status must not hash")),contextlib.redirect_stdout(out):
                self.assertEqual(a.archive_status(root),0)
            self.assertIn('4 |',out.getvalue())
            self.assertIn('Partials: 1',out.getvalue())
            out=io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(a.release_review(root,2),1)
            log=out.getvalue()
            self.assertIn('PASS',log)
            self.assertIn('large.mov',log)
            self.assertIn('smaller.mov',log)
            self.assertNotIn('legacy.mov',log)
            self.assertIn('FAILED',log)
            self.assertIn('2 freshly rehashed',log)
            self.assertTrue((root/'Media'/'large.mov').exists())
if __name__=='__main__': unittest.main()
