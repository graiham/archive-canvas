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

    def test_json_and_fully_staged(self):
        p=SessionProgress([{"Asset ID":"a","Bytes":GB}],json_progress=True)
        p.prepare({"a":GB})
        p.begin("a",1)
        f=io.StringIO()
        with redirect_stdout(f): p.report()
        self.assertIn("verification pending",f.getvalue())
        x=json.loads(f.getvalue().split("PROGRESS_JSON ",1)[1])
        self.assertEqual(x["verified_bytes"],0)
        self.assertEqual(x["staged_bytes"],GB)
        self.assertEqual(x["session_received_bytes"],0)
        self.assertEqual(x["cloud_bytes_removed_by_tool"],0)

if __name__=="__main__":
    unittest.main()
