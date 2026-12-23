"""Quick resume checks metadata without claiming a new byte verification."""
import contextlib
import hashlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch
import archive_canvas as m

class QuickResumeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.drive=Path(self.tmp.name)
        self.root=self.drive/"iCloud Archive"
        self.data=b"original"
        self.row={"Asset ID":"a","Bytes":len(self.data),"Rank":1,"Original filename":"a.mp4","Category":"Video","Capture date":"2024-01-01"}
        self.path=self.root/m.relative_path(self.row)
        self.path.parent.mkdir(parents=True)
        self.path.write_bytes(self.data)
        digest=hashlib.sha256(self.data).hexdigest()
        self.rec={"asset_id":"a","bytes":len(self.data),"sha256":digest,"source_sha256":digest,"relative_path":m.relative_path(self.row).as_posix()}
        self.receipt=m.receipt_path(self.root,self.row)
        m.write_json(self.receipt,self.rec)
    def run_archive(self,quick=True):
        progress=m.SessionProgress([self.row])
        args=NS(selected=[self.row],progress=progress,reuse_verified=True,quick_resume=quick)
        with patch.object(m,"connect",side_effect=AssertionError("unexpected cloud request")),contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(m.do_archive(args,self.root,self.drive),0)
        return progress.snapshot()
    def test_legacy_receipt_is_metadata_only(self):
        with patch.object(m,"sha256_file",side_effect=AssertionError("unexpected full hash")):
            x=self.run_archive()
        self.assertEqual(x["archived_bytes"],len(self.data))
        self.assertEqual(x["verified_bytes"],0)
        self.assertEqual(x["quick_reused_bytes"],len(self.data))
        self.assertEqual(x["potential_reclaim_bytes"],0)
        self.assertEqual(x["source_matched_bytes"],0)
    def test_size_mismatch_stops(self):
        self.path.write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError,"size differs"):
            self.run_archive()
    def test_mtime_change_rehashes_and_detects_corruption(self):
        self.rec["local_mtime_ns"]=self.path.stat().st_mtime_ns
        m.write_json(self.receipt,self.rec)
        self.path.write_bytes(b"modified")
        stamp=self.rec["local_mtime_ns"]+5_000_000_000
        os.utime(self.path,ns=(stamp,stamp))
        with self.assertRaisesRegex(ValueError,"SHA-256 differs"):
            self.run_archive()
    def test_default_hashes_and_caches_mtime(self):
        x=self.run_archive(quick=False)
        self.assertEqual(x["verified_bytes"],len(self.data))
        self.assertEqual(m.read_json(self.receipt)["local_mtime_ns"],self.path.stat().st_mtime_ns)
        with patch.object(m,"sha256_file",side_effect=AssertionError("unexpected full hash")):
            self.assertEqual(self.run_archive()["quick_reused_bytes"],len(self.data))
if __name__=="__main__":
    unittest.main()
