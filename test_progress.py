"""Deterministic progress tests; no account or media required."""
import io
import json
import unittest
from contextlib import redirect_stdout
from archive_canvas import SessionProgress, GB

class ProgressTests(unittest.TestCase):
    def test_resumed_job(self):
        now=[0]
        p=SessionProgress([{"Asset ID":k,"Bytes":v*GB} for k,v in (("a",20),("b",30),("c",50))], clock=lambda:now[0])
        p.accept("a",False)
        p.prepare({"b":10*GB})
        x=p.snapshot()
        self.assertEqual(x["reused_verified_bytes"],20*GB)
        self.assertEqual(x["estimated_payload_remaining_bytes"],70*GB)
        self.assertIsNone(x["estimated_seconds_remaining"])
        p.begin("b",2)
        p.network(GB,written=True)
        p.position(11*GB)
        now[0]=10
        x=p.snapshot()
        self.assertEqual(x["current_item_progress_bytes"],11*GB)
        self.assertEqual(x["session_received_bytes"],GB)
        self.assertEqual(x["estimated_seconds_remaining"],690)
        p.network(19*GB,written=True)
        p.position(30*GB)
        p.accept("b",True)
        p.finish_item()
        p.prepare({"c":0})
        p.accept("a",False)
        x=p.snapshot()
        self.assertEqual(x["newly_verified_bytes"],30*GB)
        self.assertEqual(x["verified_bytes"],50*GB)
        self.assertEqual(x["source_matched_bytes"],30*GB)
        self.assertEqual(x["cloud_bytes_removed_by_tool"],0)
        self.assertEqual(x["potential_reclaim_bytes"],50*GB)
        p.accept("c",True)
        self.assertEqual(p.snapshot()["verified_bytes"],100*GB)

    def test_preflight_does_not_publish_incomplete_archive_totals(self):
        rows=[{"Asset ID":"a","Bytes":3*GB},{"Asset ID":"b","Bytes":5*GB}]
        p=SessionProgress(rows,json_progress=True)
        p.start_check(rows)
        p.check_position(3*GB)
        p.checked(3*GB)
        p.accept("a",True)
        p.check_position(GB)
        f=io.StringIO()
        with redirect_stdout(f): p.report()
        self.assertIn("Checking existing copies on drive",f.getvalue())
        self.assertIn("4.00/8.00 GB",f.getvalue())
        self.assertNotIn("ETA",f.getvalue())
        x=json.loads(f.getvalue().split("PROGRESS_JSON ",1)[1])
        self.assertEqual(x["stage"],"preflight")
        self.assertEqual(x["checked_files"],1)
        self.assertNotIn("verified_bytes",x)
        self.assertNotIn("potential_reclaim_bytes",x)
        p.checked(5*GB)
        p.accept("b",False)
        p.prepare({})
        self.assertEqual(p.snapshot()["stage"],"transfer")
        self.assertEqual(p.snapshot()["verified_bytes"],8*GB)
        self.assertEqual(p.snapshot()["reused_verified_bytes"],8*GB)

    def test_json_and_fully_staged(self):
        p=SessionProgress([{"Asset ID":"a","Bytes":GB}],json_progress=True)
        p.prepare({"a":GB})
        p.begin("a",1)
        f=io.StringIO()
        with redirect_stdout(f): p.report()
        self.assertIn("ETA ~verifying",f.getvalue())
        x=json.loads(f.getvalue().split("PROGRESS_JSON ",1)[1])
        self.assertEqual(x["verified_bytes"],0)
        self.assertEqual(x["staged_bytes"],GB)
        self.assertEqual(x["session_received_bytes"],0)
        self.assertEqual(x["cloud_bytes_removed_by_tool"],0)

if __name__=="__main__":
    unittest.main()
