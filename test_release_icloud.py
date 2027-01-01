from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch
import contextlib
import hashlib
import io
import tempfile
import unittest
import archive_canvas as a
import release_icloud as r

class ReleaseExecutorTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.drive=Path(self.tmp.name)/"drive";self.drive.mkdir()
        self.root=self.drive/"iCloud Archive"
        self.when=datetime(2024,1,1,tzinfo=timezone.utc)
        self.args=NS(drive=str(self.drive),username="fixture",cookie_directory=str(self.drive),
                     second_drive=None,allow_single_offline_copy=True,execute=False,count=1,before=date(2025,1,1))
        self.requests=[]
        self.assets=[]
        self.library=NS(zone_id={"zoneName":"PrimarySync"},indexing_state_ignored=False)
    def receipt(self, ident, data=b"video"):
        p=self.root/"Media"/(ident+".mov");p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
        h=hashlib.sha256(data).hexdigest()
        rec={"asset_id":ident,"bytes":len(data),"sha256":h,"source_sha256":h,
             "apple_resource_checksum":"ck-"+ident,"capture_date":self.when.isoformat(),
             "original_filename":p.name,"relative_path":str(p.relative_to(self.root))}
        a.write_json(self.root/"Catalogue"/"Receipts"/(ident+".json"),rec)
        asset=NS(id=ident,item_type="movie",has_asset_date=True,created=self.when,filename=p.name,
                 versions={"original":NS(size=len(data),checksum="ck-"+ident)},
                 _asset_record={"recordType":"CPLAsset","recordName":"record-"+ident,"recordChangeTag":"tag",
                                "fields":{"masterRef":{"value":{"recordName":ident}}}},
                 _master_record={"recordName":ident,"fields":{}})
        self.assets.append(asset)
        return asset,p
    def connect(self,*_):
        return NS(photos=NS(private_libraries={"PrimarySync":self.library})),iter(self.assets),"movie","original"
    def run_release(self, response=True, confirm=None):
        def mutate(asset):
            self.requests.append(asset.id)
            if isinstance(response,Exception):raise response
            return response
        with patch.object(a,"check_drive"),contextlib.redirect_stdout(io.StringIO()):
            return r.release(self.args,connect=self.connect,request_delete=mutate,confirm=confirm or (lambda _: "REMOVE 1 ORIGINALS SINGLE COPY"))
    def test_preview_and_explicit_confirmation(self):
        asset, p=self.receipt("a")
        self.assertEqual(self.run_release(),0)
        self.assertEqual(self.requests,[])
        self.args.execute=True
        self.assertEqual(self.run_release(confirm=lambda _: ""),1)
        self.assertEqual(self.requests,[])
        self.assertEqual(self.run_release(),0)
        self.assertEqual(self.requests,["a"])
        self.assertEqual(p.read_bytes(),b"video")
        audit=self.root/"Catalogue"/"Release Audit"
        self.assertTrue(a.read_json(audit/(r.audit_key("a")+".result.json"))["request_accepted"])
        with self.assertRaises(a.ArchiveError):self.run_release()
        self.assertEqual(self.requests,["a"])
    def test_abort_all_on_wrong_checksum_or_edited(self):
        asset,p=self.receipt("a")
        self.args.execute=True
        asset.versions["original"].checksum="wrong"
        with self.assertRaises(a.ArchiveError):self.run_release()
        asset.versions["original"].checksum="ck-a"
        asset._asset_record["fields"]["adjustmentType"]={"value":1}
        with self.assertRaises(a.ArchiveError):self.run_release()
        self.assertEqual(self.requests,[])
    def test_unknown_result_no_retry(self):
        self.receipt("a")
        self.args.execute=True
        self.assertEqual(self.run_release(response=TimeoutError()),1)
        self.assertEqual(self.requests,["a"])
        self.receipt("b")
        with self.assertRaises(a.ArchiveError):self.run_release()
        self.assertEqual(self.requests,["a"])
    def test_indexing_and_single_copy_gate(self):
        self.receipt("a")
        self.args.execute=True
        self.args.allow_single_offline_copy=False
        with self.assertRaises(a.ArchiveError):self.run_release()
        self.args.allow_single_offline_copy=True
        self.library.indexing_state_ignored=True
        with self.assertRaises(a.ArchiveError):self.run_release()
        self.assertEqual(self.requests,[])
    def test_second_copy_verification(self):
        asset,p=self.receipt("a")
        secondary=Path(self.tmp.name)/"second";secondary.mkdir()
        second_file=secondary/"iCloud Archive"/"Media"/p.name
        second_file.parent.mkdir(parents=True);second_file.write_bytes(b"wrong")
        self.args.second_drive=str(secondary);self.args.allow_single_offline_copy=False;self.args.execute=True
        # Distinct mount identities simulated; actual fixture files are independent paths.
        with patch.object(r,"mount_identity",side_effect=lambda d:(1,1) if d==self.drive else (2,2)):
            with self.assertRaises(ValueError):self.run_release()
            self.assertEqual(self.requests,[])
            second_file.write_bytes(p.read_bytes())
            self.assertEqual(self.run_release(confirm=lambda _: "REMOVE 1 ORIGINALS TWO COPIES"),0)
        self.assertEqual(self.requests,["a"])
        self.assertEqual(second_file.read_bytes(),p.read_bytes())
    def test_no_substitution_and_missing(self):
        self.receipt("a",b"larger")
        self.receipt("b",b"x")
        self.assets.pop(0)
        self.args.execute=True
        with self.assertRaises(a.ArchiveError):self.run_release()
        self.assertEqual(self.requests,[])
    def test_change_after_confirmation_blocks_mutation(self):
        asset,p=self.receipt("a")
        self.args.execute=True
        def confirm(_):
            p.write_bytes(b"other")
            return "REMOVE 1 ORIGINALS SINGLE COPY"
        with self.assertRaises(a.ArchiveError):self.run_release(confirm=confirm)
        self.assertEqual(self.requests,[])

if __name__=="__main__":unittest.main()
