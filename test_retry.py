"""Simulate rejected/expired cloud requests and resumed original bytes."""
import contextlib
import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch
import archive_canvas as m

PyiCloudAPIResponseException = type("PyiCloudAPIResponseException", (Exception,), {"__module__":"pyicloud_ipd.exceptions"})

PyiCloudConnectionErrorException = type("PyiCloudConnectionErrorException", (Exception,), {"__module__":"pyicloud_ipd.exceptions"})

class Response:
    def __init__(self, data, start, interrupt=False):
        self.data, self.start, self.interrupt = data,start,interrupt
        self.status_code = 206 if start else 200
        self.headers = {"Content-Range":f"bytes {start}-{len(data)-1}/{len(data)}"}
    def __enter__(self): return self
    def __exit__(self,*args): pass
    def iter_content(self,chunk_size):
        if self.interrupt:
            yield self.data[self.start:self.start+2]
            raise PyiCloudAPIResponseException("private signed URL")
        yield self.data[self.start:]

class RetryTests(unittest.TestCase):
    def test_archive_retries_without_recopy_or_rehash(self):
        with tempfile.TemporaryDirectory() as td:
            drive=Path(td); root=drive/"iCloud Archive"
            rows=[{"Asset ID":k,"Bytes":len(data),"Rank":i,"Original filename":k+".mp4","Category":"Video","Capture date":"2024-01-01"}
                  for i,(k,data) in enumerate((("a",b"abcdef"),("b",b"12345")),1)]
            originals={"a":b"abcdef","b":b"12345"}
            attempts=[]; sessions=[]; sleeps=[]
            def connect(*args):
                generation=len(sessions)+1
                sessions.append(generation)
                if generation==2:
                    raise PyiCloudConnectionErrorException("private connection URL")
                assets=[]
                for row in rows:
                    k=row["Asset ID"]; data=originals[k]
                    def download(session,url,start,k=k,data=data,generation=generation):
                        attempts.append((k,generation,start))
                        if k=="b" and generation==1:
                            raise PyiCloudAPIResponseException("private signed URL")
                        return Response(data,start,interrupt=(k=="b" and generation==3))
                    assets.append(NS(id=k,item_type="movie",versions={"original":NS(url="fresh",size=len(data),checksum=k)},download=download))
                return NS(session=None),assets,"movie","original"
            args=NS(selected=rows,progress=m.SessionProgress(rows),username="test",cookie_directory="",size_order=True,before=None,rolling_review=False,reuse_verified=True)
            output=io.StringIO()
            with patch.object(m,"connect",side_effect=connect),patch.object(m,"check_drive"),patch.object(m.time,"sleep",side_effect=sleeps.append),contextlib.redirect_stdout(output):
                self.assertEqual(m.do_archive(args,root,drive),0)
            self.assertEqual(attempts,[("a",1,0),("b",1,0),("b",3,0),("b",4,2)])
            self.assertEqual(sleeps,[10,20,40])
            self.assertEqual(args.progress.snapshot()["verified_files"],2)
            self.assertNotIn("private signed URL",output.getvalue())
            for row in rows:
                rec=m.read_json(m.receipt_path(root,row))
                self.assertEqual(rec["sha256"],hashlib.sha256(originals[row["Asset ID"]]).hexdigest())
                self.assertEqual(m.verify_receipt(root,rec).read_bytes(),originals[row["Asset ID"]])

    def test_extended_network_window(self):
        now=[0]
        def sleep(seconds): now[0]+=seconds
        calls=[0]
        def operation():
            calls[0]+=1
            if calls[0]<9: raise PyiCloudConnectionErrorException("private")
            return "success"
        with tempfile.TemporaryDirectory() as td,patch.object(m,"check_drive"),patch.object(m.time,"sleep",side_effect=sleep),patch.object(m.time,"monotonic",side_effect=lambda:now[0]),contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(m.retry(operation,Path(td),network_retry_hours=12),"success")
            self.assertEqual(calls[0],9)
            now[0]=0
            with self.assertRaises(m.ArchiveError):
                m.retry(lambda: (_ for _ in ()).throw(PyiCloudConnectionErrorException("private")),Path(td),network_retry_hours=1)
            self.assertEqual(now[0],3600)
            now[0]=0
            with self.assertRaises(m.ArchiveError):
                m.retry(lambda: (_ for _ in ()).throw(PyiCloudAPIResponseException("private")),Path(td),network_retry_hours=12)
            self.assertEqual(now[0],610)

    def test_retry_budget_and_integrity(self):
        with tempfile.TemporaryDirectory() as td,patch.object(m,"check_drive"),patch.object(m.time,"sleep") as sleep,contextlib.redirect_stdout(io.StringIO()):
            drive=Path(td)
            with self.assertRaises(m.ArchiveError):
                m.retry(lambda: (_ for _ in ()).throw(PyiCloudAPIResponseException("private")), drive)
            self.assertEqual(sleep.call_count,6)
            sleep.reset_mock()
            with self.assertRaisesRegex(m.ArchiveError,"hash mismatch"):
                m.retry(lambda: (_ for _ in ()).throw(m.ArchiveError("hash mismatch")), drive)
            sleep.assert_not_called()
            completed=[0]; failure_count=[0]
            def operation():
                failure_count[0]+=1
                if failure_count[0] in (4,8): completed[0]+=1
                if failure_count[0]<10: raise PyiCloudAPIResponseException("private")
                return "done"
            self.assertEqual(m.retry(operation,drive,lambda:completed[0]),"done")
            self.assertEqual(sleep.call_count,9)
if __name__=="__main__":
    unittest.main()
