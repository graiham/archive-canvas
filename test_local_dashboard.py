import http.client
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from local_dashboard import State, make_server, mounted_sources, icloud_inventories, read_icloud_inventory, release_audit_summaries


class LocalDashboardTests(unittest.TestCase):
    def test_discovery_and_cloud_clues(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home, volumes, disk = [root / n for n in ("home", "volumes", "disk")]
            for p in (home, volumes, disk): p.mkdir()
            (home / "Dropbox").mkdir()
            ext = volumes / "Test external"; ext.mkdir()
            (volumes / "not-a-mount").mkdir()
            (volumes / "symlink").symlink_to(disk, target_is_directory=True)
            with patch.object(Path, "is_mount", lambda p: p == ext):
                found, cloud = mounted_sources(home, volumes, disk)
            self.assertEqual({d["path"] for d in found.values()}, {str(disk), str(ext)})
            self.assertTrue(next(c for c in cloud if c["name"] == "Dropbox")["detected"])
            self.assertFalse(next(c for c in cloud if c["name"] == "Google Drive")["detected"])

    def test_icloud_inventory_discovery_and_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "iCloud Archive" / "Inventory"
            archive.mkdir(parents=True)
            older = archive / "video-inventory-old.csv"
            newer = archive / "video-inventory-new.csv"
            older.write_text("old")
            newer.write_text("Original filename,Capture date,Bytes,Asset ID\nfixture.mov,2014-01-01,42,asset1\n")
            os.utime(older, (1, 1))
            (archive / "unrelated.csv").write_text("unrelated")
            (archive / "video-inventory-symlink.csv").symlink_to(newer)
            st = root.stat()
            device = {"id":"fixture", "name":"Test disk", "path":str(root), "identity":(st.st_dev, st.st_ino)}
            found = {"fixture":device}
            entries = icloud_inventories(found)
            self.assertEqual(len(entries),1)
            ident, entry = next(iter(entries.items()))
            self.assertEqual(entry["name"],newer.name)
            self.assertNotIn("csv",entry)
            self.assertEqual(read_icloud_inventory(found,ident)["csv"],newer.read_text())
            self.assertIsNone(read_icloud_inventory({},ident))
            self.assertIsNone(read_icloud_inventory(found,"../../unrelated.csv"))
            newer.write_text("changed")
            self.assertIsNone(read_icloud_inventory(found,ident))
            archive.rename(root / "other-directory")
            archive.symlink_to(root / "other-directory",target_is_directory=True)
            self.assertEqual(icloud_inventories(found),{})

    def test_release_audit_aggregates_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); audit=root/"iCloud Archive"/"Catalogue"/"Release Audit"
            audit.mkdir(parents=True)
            key="a"*64
            (audit/"last-review.json").write_text(json.dumps({"schema":"archive-canvas-release-review/v1","count":1,"bytes":42,"copies":1,"time":"2026-01-01T00:00:00Z"}))
            (audit/(key+".attempt.json")).write_text(json.dumps({"schema":"archive-canvas-release/v1","asset_id":"private-id","bytes":42,"original_filename":"private.mov"}))
            (audit/(key+".result.json")).write_text(json.dumps({"schema":"archive-canvas-release/v1","asset_id":"private-id","request_accepted":True}))
            (audit/("b"*64+".attempt.json")).write_text("{}")
            st=root.stat(); devices={"fixture":{"name":"fixture","path":str(root),"identity":(st.st_dev,st.st_ino)}}
            result=release_audit_summaries(devices)[0]
            self.assertEqual(result["accepted"],1)
            self.assertEqual(result["acceptedBytes"],42)
            self.assertEqual(result["unknown"],1)
            self.assertNotIn("private-id",json.dumps(result))
            self.assertNotIn("private.mov",json.dumps(result))
            self.assertEqual(result["lastReview"]["count"],1)

    def test_http_discovery_scan_and_disconnect(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "synthetic.bin").write_bytes(b"12345")
            st = root.stat()
            device = {"id":"fixture", "name":"Test disk", "path":str(root), "quota":{"total":100,"used":5,"free":95}, "identity":(st.st_dev, st.st_ino)}
            discovered = {"fixture":device}
            calls = []
            def discover():
                calls.append("discover")
                return dict(discovered), []
            state = State(discover=discover)
            server = make_server(state)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            origin = f"http://127.0.0.1:{server.server_port}"
            def request(method, path, data=None, headers=None):
                conn = http.client.HTTPConnection("127.0.0.1",server.server_port,timeout=5)
                conn.request(method,path,body=data,headers=headers or {})
                r=conn.getresponse(); body=r.read(); status=r.status
                self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))
                conn.close()
                return status, body
            try:
                status, body = request("GET","/")
                self.assertEqual(status,200)
                self.assertIn(b"Start with my storage",body)
                self.assertEqual(body,request("GET","/optimise_v2.html")[1])
                for page in ("manual_storage.html","manual_scenario.js","cloud_inventory.html",
                             "local_dashboard.js","real_archive_plan.js","storage_plan.html","archive_canvas_v2.html"):
                    status, body = request("GET","/"+page)
                    self.assertEqual(status,200,page)
                    self.assertNotIn(state.token.encode(),body)
                self.assertEqual(request("GET","/../connect_storage.py")[0],404)
                self.assertEqual(request("GET","/README.md")[0],404)
                self.assertEqual(request("GET","/api/devices",headers={"Host":"evil.example"})[0],403)
                self.assertEqual(request("GET","/api/devices")[0],403)
                self.assertEqual(request("GET","/api/inventory/fixture")[0],403)
                self.assertEqual(request("GET","/api/icloud-inventory/fixture")[0],403)
                self.assertEqual(calls,[])
                _, data = request("GET","/api/session")
                auth = {"Origin":origin,"X-Archive-Token":json.loads(data)["token"],"Content-Type":"application/json"}
                self.assertEqual(calls,[])
                self.assertEqual(request("GET","/api/inventory/fixture",headers=auth)[0],404)
                _, data = request("GET","/api/devices",headers=auth)
                self.assertEqual(json.loads(data)["devices"][0]["status"],"ready")
                self.assertEqual(request("POST","/api/scan",'{"id":"fixture"}',dict(auth,Origin="https://evil.example"))[0],403)
                self.assertEqual(request("POST","/api/scan",'{"id":"fixture"}',dict(auth,**{"X-Archive-Token":"wrong"}))[0],403)
                self.assertEqual(request("POST","/api/scan",'{"id":"/"}',auth)[0],409)
                self.assertEqual(request("POST","/api/scan",'{"id":"fixture"}',auth)[0],202)
                for _ in range(100):
                    status, raw = request("GET","/api/inventory/fixture",headers=auth)
                    if status==200: break
                    time.sleep(.02)
                self.assertEqual(status,200)
                snap=json.loads(raw)
                self.assertEqual(snap["files"][0]["sizeBytes"],5)
                self.assertEqual(snap["localDeviceId"],"fixture")
                self.assertEqual((root / "synthetic.bin").read_bytes(),b"12345")
                inventory_dir=root/"iCloud Archive"/"Inventory";inventory_dir.mkdir(parents=True)
                (inventory_dir/"video-inventory-fixture.csv").write_text("Original filename,Capture date,Bytes,Asset ID\nfixture.mov,2014-01-01,42,asset1\n")
                _, data=request("GET","/api/devices",headers=auth)
                entry=json.loads(data)["icloudInventories"][0]
                self.assertNotIn("csv",entry)
                endpoint="/api/icloud-inventory/"+entry["id"]
                self.assertEqual(request("GET",endpoint)[0],403)
                status, raw=request("GET",endpoint,headers=auth)
                self.assertEqual(status,200)
                self.assertIn("fixture.mov",json.loads(raw)["csv"])
                self.assertEqual(request("GET","/api/icloud-inventory/unknown",headers=auth)[0],404)
                discovered.clear()
                self.assertEqual(request("GET",endpoint,headers=auth)[0],404)
                _, data=request("GET","/api/devices",headers=auth)
                self.assertEqual(json.loads(data)["devices"][0]["status"],"offline")
                self.assertEqual(request("GET","/api/inventory/fixture",headers=auth)[0],404)
                discovered["fixture"]=device
                self.assertEqual(request("GET","/api/inventory/fixture",headers=auth)[0],404)
            finally:
                server.shutdown();server.server_close();thread.join()


if __name__ == "__main__":
    unittest.main()
