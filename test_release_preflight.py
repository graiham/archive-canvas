import contextlib
from datetime import date,datetime,timezone
import hashlib
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import archive_canvas as a


class ReleasePreflightTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.drive=Path(self.tmp.name)
        self.root=self.drive/"iCloud Archive"
        self.when=datetime(2024,1,1,tzinfo=timezone.utc)
        self.cutoff=date(2025,1,1)

    def receipt(self, ident, data=b"example", **kwargs):
        file=self.root/"Media"/(ident+".mov")
        file.parent.mkdir(parents=True,exist_ok=True)
        file.write_bytes(data)
        digest=hashlib.sha256(data).hexdigest()
        rec={"asset_id":ident,"bytes":len(data),"sha256":digest,"source_sha256":digest,
             "apple_resource_checksum":"checksum-"+ident,"capture_date":self.when.isoformat(),
             "original_filename":file.name,"relative_path":str(file.relative_to(self.root))}
        rec.update(kwargs)
        a.write_json(self.root/"Catalogue"/"Receipts"/(ident+".json"),rec)
        return rec

    def asset(self, rec, **kwargs):
        fields={"id":rec["asset_id"],"item_type":"movie","has_asset_date":True,"created":self.when,
                "filename":rec["original_filename"],"versions":{"original":SimpleNamespace(size=rec["bytes"],checksum=rec["apple_resource_checksum"])}}
        fields.update(kwargs)
        return SimpleNamespace(**fields)

    def run_preview(self, assets, count):
        out=io.StringIO()
        with patch.object(a,"check_drive"),patch.object(a,"connect",return_value=(None,assets,"movie","original")) as connect,contextlib.redirect_stdout(out):
            result=a.cloud_release_preflight(self.root,self.drive,"fixture",self.drive,count,self.cutoff)
        return result,out.getvalue(),connect.call_count

    def test_exact_id_checksum_and_no_mutation(self):
        rec=self.receipt("selected")
        legacy=self.receipt("legacy",data=b"longer data",source_sha256=None)
        protected=self.receipt("recent",data=b"longer data still",capture_date="2025-12-24T00:00:00+00:00")
        before={str(p.relative_to(self.root)):p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        # An asset with matching name but wrong ID never counts.
        other=self.asset(rec,id="different-id")
        code,log,calls=self.run_preview([other,self.asset(rec),self.asset(legacy),self.asset(protected)],1)
        self.assertEqual(code,0);self.assertEqual(calls,1)
        self.assertIn("1/1 original identities matched",log)
        self.assertNotIn("legacy.mov",log)
        self.assertNotIn("recent.mov",log)
        self.assertEqual(before,{str(p.relative_to(self.root)):p.read_bytes() for p in self.root.rglob("*") if p.is_file()})

    def test_missing_duplicate_changed_checksum_filename_date_or_local(self):
        a1=self.receipt("missing")
        a2=self.receipt("duplicate")
        a3=self.receipt("checksum")
        a4=self.receipt("name")
        a5=self.receipt("date")
        a6=self.receipt("local")
        a7=self.receipt("size")
        (self.root/a6["relative_path"]).write_bytes(b"changed")
        assets=[self.asset(a2),self.asset(a2),self.asset(a3,versions={"original":SimpleNamespace(size=a3["bytes"],checksum="wrong")}),
                self.asset(a4,filename="different.mov"),self.asset(a5,created=datetime(2025,1,1,tzinfo=timezone.utc)),self.asset(a6),
                self.asset(a7,versions={"original":SimpleNamespace(size=1,checksum=a7["apple_resource_checksum"])})]
        code,log,_=self.run_preview(assets,7)
        self.assertEqual(code,1)
        for reason in ("not seen in current listing","duplicate cloud ID","original resource size or checksum changed","filename changed","capture date changed or protected","local verification failed"):
            self.assertIn(reason,log)
        self.assertIn("0/7 original identities matched",log)

    def test_no_silent_substitution_or_incomplete_batch(self):
        large=self.receipt("large",data=b"larger file")
        small=self.receipt("small",data=b"tiny")
        code,log,_=self.run_preview([self.asset(small)],1)
        self.assertEqual(code,1)
        self.assertIn("0/1 original identities matched",log)
        self.assertNotIn("small.mov",log)
        code,log,_=self.run_preview([self.asset(large),self.asset(small)],3)
        self.assertEqual(code,1)
        self.assertIn("2 of 3 requested",log)

    def test_local_change_after_hash(self):
        rec=self.receipt("changed")
        def listing():
            (self.root/rec["relative_path"]).write_bytes(b"changed")
            yield self.asset(rec)
        code,log,_=self.run_preview(listing(),1)
        self.assertEqual(code,1)
        self.assertIn("local file disappeared or changed metadata",log)


if __name__=="__main__":
    unittest.main()
