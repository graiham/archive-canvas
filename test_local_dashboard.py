import http.client
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from local_dashboard import State, make_server, mounted_sources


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

    def test_http_discovery_scan_and_disconnect(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "synthetic.bin").write_bytes(b"12345")
            st = root.stat()
            device = {"id":"fixture", "name":"Test disk", "path":str(root), "quota":{"total":100,"used":5,"free":95}, "identity":(st.st_dev, st.st_ino)}
            discovered = {"fixture":device}
            state = State(discover=lambda: (dict(discovered), []))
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
                self.assertEqual(request("GET","/")[0],200)
                self.assertEqual(request("GET","/local_dashboard.js")[0],200)
                self.assertEqual(request("GET","/../connect_storage.py")[0],404)
                self.assertEqual(request("GET","/api/devices",headers={"Host":"evil.example"})[0],403)
                self.assertEqual(request("GET","/api/inventory/fixture")[0],404)
                _, data = request("GET","/api/devices")
                self.assertEqual(json.loads(data)["devices"][0]["status"],"ready")
                _, data = request("GET","/api/session")
                auth = {"Origin":origin,"X-Archive-Token":json.loads(data)["token"],"Content-Type":"application/json"}
                self.assertEqual(request("POST","/api/scan",'{"id":"fixture"}',dict(auth,Origin="https://evil.example"))[0],403)
                self.assertEqual(request("POST","/api/scan",'{"id":"fixture"}',dict(auth,**{"X-Archive-Token":"wrong"}))[0],403)
                self.assertEqual(request("POST","/api/scan",'{"id":"/"}',auth)[0],409)
                self.assertEqual(request("POST","/api/scan",'{"id":"fixture"}',auth)[0],202)
                for _ in range(100):
                    status, raw = request("GET","/api/inventory/fixture")
                    if status==200: break
                    time.sleep(.02)
                self.assertEqual(status,200)
                snap=json.loads(raw)
                self.assertEqual(snap["files"][0]["sizeBytes"],5)
                self.assertEqual(snap["localDeviceId"],"fixture")
                self.assertEqual((root / "synthetic.bin").read_bytes(),b"12345")
                discovered.clear()
                _, data=request("GET","/api/devices")
                self.assertEqual(json.loads(data)["devices"][0]["status"],"offline")
                self.assertEqual(request("GET","/api/inventory/fixture")[0],404)
                discovered["fixture"]=device
                self.assertEqual(request("GET","/api/inventory/fixture")[0],404)
            finally:
                server.shutdown();server.server_close();thread.join()


if __name__ == "__main__":
    unittest.main()
