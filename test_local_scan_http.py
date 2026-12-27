"""Loopback scan capability and abandoned-owner tests, synthetic fixture only."""
import http.client
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from contextlib import contextmanager
import local_dashboard

from connect_storage import local_snapshot
from local_dashboard import State, make_server


class ScopedScanHTTPTests(unittest.TestCase):
    def setup_server(self, scan=local_snapshot, **kwargs):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.fixture = root / "synthetic.bin"
        self.fixture.write_bytes(b"12345")
        st = root.stat()
        device = {"id": "fixture", "name": "Fixture disk", "path": str(root),
                  "identity": (st.st_dev, st.st_ino), "quota": {"total": 100, "used": 5, "free": 95}}
        self.discover_calls = []
        def discover():
            self.discover_calls.append(True)
            return {"fixture": device}, []
        self.state = State(discover=discover, scan=scan, **kwargs)
        self.server = make_server(self.state)
        thread = threading.Thread(target=lambda: self.server.serve_forever(poll_interval=.01), daemon=True)
        thread.start()
        def stop():
            self.server.shutdown()
            self.server.server_close()
            thread.join(2)
        self.addCleanup(stop)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.auth = {"X-Archive-Token": self.state.token, "Origin": self.origin,
                     "Content-Type": "application/json"}

    def request(self, method, path, *, owner=None, body=None, headers=None):
        h = dict(self.auth if headers is None else headers)
        if owner is not None:
            h["X-Archive-Owner"] = owner
        if method == "POST" and body is None:
            body = "{}"
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            conn.request(method, path, body=body, headers=h)
            response = conn.getresponse()
            self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def open_owner(self):
        status, data = self.request("POST", "/api/scan-owners")
        self.assertEqual(status, 201)
        return data["owner"]

    def start(self, owner):
        status, data = self.request("POST", "/api/scan-jobs", owner=owner, body='{"id":"fixture"}')
        self.assertEqual(status, 202)
        self.assertNotIn("owner", data)
        return "/api/scan-jobs/" + data["jobId"]

    def wait_until(self, condition):
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            if condition():
                return
            time.sleep(.005)
        self.fail("Timed out waiting for fixture state")

    def test_auth_and_request_validation_no_scan_side_effects(self):
        self.setup_server()
        self.assertEqual(self.request("GET", "/api/session", headers={"Origin":"https://evil.example"})[0], 403)
        for h in ({}, {**self.auth, "Origin":"https://evil.example"},
                  {**self.auth, "Host":"evil.example"}, {**self.auth, "X-Archive-Token":"\xe9"},
                  {k:v for k,v in self.auth.items() if k != "Origin"}):
            self.assertEqual(self.request("POST", "/api/scan-owners", headers=h)[0], 403)
        self.assertEqual(self.request("POST", "/api/scan-owners", body='{"unexpected":true}')[0], 400)
        self.assertEqual(self.request("POST", "/api/scan-owners", body='[]')[0], 400)
        self.assertEqual(self.request("POST", "/api/scan-owners", body=' '*1025)[0], 400)
        owner = self.open_owner()
        for body in ('{"id":1}', '{"id":"fixture","extra":1}', '{"id":""}', 'null', '{'):
            self.assertEqual(self.request("POST", "/api/scan-jobs", owner=owner, body=body)[0], 400)
        for invalid in (None, "wrong", "\xe9"):
            self.assertEqual(self.request("POST", "/api/scan-jobs", owner=invalid, body='{"id":"fixture"}')[0], 403)
        self.assertEqual(self.request("GET", "/api/scan-owners/status", owner=owner,
                                      headers={**self.auth, "Origin":"null"})[0], 403)
        self.assertEqual(self.request("GET", "/api/scan-owners/status?owner=x", owner=owner)[0], 404)
        # Same-origin GET is allowed without Origin; POST requires it.
        no_origin = {k:v for k,v in self.auth.items() if k != "Origin"}
        self.assertEqual(self.request("GET", "/api/scan-owners/status", owner=owner, headers=no_origin)[0], 200)
        self.assertEqual(self.request("POST", "/api/scan-owners/close", owner=owner, headers=no_origin)[0], 403)
        self.assertEqual(self.discover_calls, [])
        self.assertEqual(self.state.jobs, {})

    def setup_inventory(self):
        archive = self.fixture.parent / "iCloud Archive" / "Inventory"
        archive.mkdir(parents=True)
        csv = archive / "video-inventory-fixture.csv"
        csv.write_text("original_filename,size_bytes\nsynthetic.mov,5\n", encoding="utf-8")
        return csv

    def discovered_inventory(self, owner):
        status, data = self.request("GET", "/api/scan-owners/devices", owner=owner)
        self.assertEqual(status, 200)
        self.assertEqual(len(data["icloudInventories"]), 1)
        self.assertNotIn("csv", data["icloudInventories"][0])
        return "/api/scan-owners/icloud-inventory/" + data["icloudInventories"][0]["id"]

    def test_scoped_discovery_and_csv_guards(self):
        self.setup_server()
        csv = self.setup_inventory()
        owner = self.open_owner()
        paths = ("/api/scan-owners/devices", "/api/scan-owners/icloud-inventory/"+"0"*32)
        for path in paths:
            for invalid in (None, "wrong"):
                self.assertEqual(self.request("GET", path, owner=invalid)[0], 403)
            for h in ({**self.auth, "Origin":"https://evil.example"},
                      {**self.auth, "Host":"evil.example"},
                      {**self.auth, "X-Archive-Token":"wrong"}):
                self.assertEqual(self.request("GET", path, owner=owner, headers=h)[0], 403)
        self.assertEqual(self.request("GET", "/api/scan-owners/icloud-inventory/not-a-hash", owner=owner)[0], 404)
        self.assertEqual(self.discover_calls, [])
        path = self.discovered_inventory(owner)
        status, result = self.request("GET", path, owner=owner)
        self.assertEqual(status, 200)
        self.assertEqual(result["csv"], csv.read_text())
        self.assertNotIn("signature", result)
        other = self.open_owner()
        self.assertEqual(self.request("POST","/api/scan-owners/close",owner=owner)[0],200)
        calls = len(self.discover_calls)
        for p in (paths[0],path):
            self.assertEqual(self.request("GET",p,owner=owner)[0],403)
        self.assertEqual(len(self.discover_calls),calls)
        self.assertEqual(self.request("GET",path,owner=other)[0],200)
        self.assertEqual(self.request("GET","/api/devices")[0],200) # legacy compatibility
        self.assertEqual(self.request("GET",path.replace("/scan-owners",""))[0],200)
        self.assertEqual(csv.read_text(),"original_filename,size_bytes\nsynthetic.mov,5\n")

    def test_scoped_discovery_hides_legacy_offline_job_names(self):
        self.setup_server()
        owner = self.open_owner()
        self.assertTrue(self.state.start("fixture"))
        self.wait_until(lambda:self.state.jobs["fixture"]["status"]=="complete")
        self.state.discover = lambda: ({}, [])
        status, scoped = self.request("GET","/api/scan-owners/devices",owner=owner)
        self.assertEqual(status,200)
        self.assertEqual(scoped["devices"],[])
        status, legacy = self.request("GET","/api/devices")
        self.assertEqual(status,200)
        self.assertEqual(legacy["devices"],[{"id":"fixture","name":"Fixture disk","status":"offline"}])

    def test_close_during_blocked_discovery_discards_without_further_reads(self):
        self.setup_server()
        self.setup_inventory()
        owner = self.open_owner()
        original = self.state.discover
        entered, release = threading.Event(), threading.Event()
        def discover():
            entered.set()
            if not release.wait(3):
                raise RuntimeError("fixture timeout")
            return original()
        self.state.discover = discover
        self.addCleanup(release.set)
        result = []
        with patch("local_dashboard.icloud_inventories", wraps=local_dashboard.icloud_inventories) as reader:
            thread = threading.Thread(target=lambda: result.append(self.request("GET",
                "/api/scan-owners/devices",owner=owner)),daemon=True)
            thread.start()
            self.assertTrue(entered.wait(2))
            try:
                self.assertEqual(self.request("POST","/api/scan-owners/close",owner=owner)[0],200)
            finally:
                release.set()
            thread.join(2)
            self.assertFalse(thread.is_alive())
            self.assertEqual(result,[(403,{"error":"Scan owner required or expired"})])
            reader.assert_not_called()

    def test_expiry_during_audit_collection_discards_listing(self):
        now = [0]
        self.setup_server(clock=lambda: now[0], owner_idle_seconds=10)
        self.setup_inventory()
        owner = self.open_owner()
        entered, release = threading.Event(), threading.Event()
        def audits(devices, *, checkpoint):
            entered.set()
            if not release.wait(3):
                raise RuntimeError("fixture timeout")
            return [{"deviceName":"synthetic sensitive fixture"}]
        self.addCleanup(release.set)
        result = []
        with patch("local_dashboard.release_audit_summaries",side_effect=audits):
            thread = threading.Thread(target=lambda: result.append(self.request("GET",
                "/api/scan-owners/devices",owner=owner)),daemon=True)
            thread.start()
            self.assertTrue(entered.wait(2))
            now[0] = 10
            try:
                self.assertEqual(self.request("GET","/api/scan-owners/status",owner=owner)[0],403)
            finally:
                release.set()
            thread.join(2)
            self.assertFalse(thread.is_alive())
            self.assertEqual(result,[(403,{"error":"Scan owner required or expired"})])

    def test_close_during_chunked_csv_read_stops_before_next_chunk(self):
        self.setup_server()
        csv = self.setup_inventory()
        owner, other = self.open_owner(), self.open_owner()
        path = self.discovered_inventory(owner)
        entered, release = threading.Event(), threading.Event()
        real_fdopen = local_dashboard.os.fdopen
        reads = []
        @contextmanager
        def slow_fdopen(*args, **kwargs):
            with real_fdopen(*args, **kwargs) as handle:
                class Reader:
                    def fileno(self):
                        return handle.fileno()
                    def read(self, n):
                        data = handle.read(n)
                        reads.append(n)
                        entered.set()
                        if not release.wait(3):
                            raise RuntimeError("fixture timeout")
                        return data
                yield Reader()
        self.addCleanup(release.set)
        result = []
        with patch("local_dashboard.INVENTORY_READ_CHUNK",4), patch("local_dashboard.os.fdopen",slow_fdopen):
            thread = threading.Thread(target=lambda: result.append(self.request("GET",path,owner=owner)),daemon=True)
            thread.start()
            self.assertTrue(entered.wait(2))
            try:
                self.assertEqual(self.request("POST","/api/scan-owners/close",owner=owner)[0],200)
            finally:
                release.set()
            thread.join(2)
            self.assertFalse(thread.is_alive())
            self.assertEqual(result,[(403,{"error":"Scan owner required or expired"})])
            self.assertEqual(reads,[4])
        self.assertEqual(self.request("GET",path,owner=other)[1]["csv"],csv.read_text())

    def test_close_during_json_serialization_suppresses_prepared_csv(self):
        self.setup_server()
        self.setup_inventory()
        owner = self.open_owner()
        path = self.discovered_inventory(owner)
        entered, release = threading.Event(), threading.Event()
        real_dumps = json.dumps
        def slow_dumps(obj, *args, **kwargs):
            value = real_dumps(obj,*args,**kwargs)
            if isinstance(obj,dict) and "csv" in obj:
                entered.set()
                if not release.wait(3):
                    raise RuntimeError("fixture timeout")
            return value
        self.addCleanup(release.set)
        result = []
        with patch("local_dashboard.json.dumps",side_effect=slow_dumps):
            thread = threading.Thread(target=lambda: result.append(self.request("GET",path,owner=owner)),daemon=True)
            thread.start()
            self.assertTrue(entered.wait(2))
            try:
                self.assertEqual(self.request("POST","/api/scan-owners/close",owner=owner)[0],200)
            finally:
                release.set()
            thread.join(2)
            self.assertFalse(thread.is_alive())
            self.assertEqual(result,[(403,{"error":"Scan owner required or expired"})])

    def test_exact_job_isolation_cancel_and_revoke(self):
        self.setup_server()
        a, b = self.open_owner(), self.open_owner()
        path = self.start(a)
        self.wait_until(lambda: self.request("GET", path, owner=a)[1].get("status") == "complete")
        self.assertEqual(self.request("GET", path)[0], 403)
        self.assertEqual(self.request("GET", path, owner=b)[0], 404)
        self.assertEqual(self.request("GET", path+"/snapshot", owner=b)[0], 404)
        self.assertEqual(self.request("POST", path+"/cancel", owner=b)[0], 404)
        self.assertEqual(self.request("GET", "/api/inventory/fixture")[0], 404)
        status, snapshot = self.request("GET", path+"/snapshot", owner=a)
        self.assertEqual(status, 200)
        self.assertEqual(snapshot["files"][0]["sizeBytes"], 5)
        self.assertEqual(self.request("POST", path+"/cancel", owner=a), (200, {"status":"cancelled"}))
        self.assertEqual(self.request("GET", path+"/snapshot", owner=a)[0], 404)
        next_path = self.start(b)
        self.assertNotEqual(path, next_path)
        self.wait_until(lambda: self.request("GET", next_path, owner=b)[1].get("status") == "complete")
        self.assertEqual(self.request("GET", path, owner=a)[0], 404)
        self.assertEqual(self.request("GET", next_path, owner=a)[0], 404)
        self.assertEqual(self.request("POST", "/api/scan-owners/close", owner=b), (200, {"status":"closed"}))
        self.assertEqual(self.request("GET", next_path+"/snapshot", owner=b)[0], 403)
        self.assertEqual(self.request("POST", "/api/scan-jobs", owner=b, body='{"id":"fixture"}')[0], 403)
        self.assertNotIn("snapshot", self.state.jobs["fixture"])
        self.assertEqual(self.fixture.read_bytes(), b"12345")

    def test_close_without_job_id_cancels_accepted_worker(self):
        entered, release = threading.Event(), threading.Event()
        def scan(path, *, cancel):
            entered.set()
            release.wait(3)
            return {"files": []}
        self.setup_server(scan)
        self.addCleanup(release.set)
        a, b = self.open_owner(), self.open_owner()
        path = self.start(a)
        self.assertTrue(entered.wait(2))
        self.assertEqual(self.request("POST", "/api/scan-owners/close", owner=a)[0], 200)
        self.assertEqual(self.request("GET", path, owner=a)[0], 403)
        self.assertEqual(self.request("POST", "/api/scan-jobs", owner=b, body='{"id":"fixture"}')[0], 409)
        self.assertTrue(self.state.jobs["fixture"]["cancel"].is_set())
        release.set()
        self.wait_until(lambda: self.state.jobs["fixture"]["status"] == "cancelled")
        self.assertNotIn("snapshot", self.state.jobs["fixture"])
        self.assertEqual(self.fixture.read_bytes(), b"12345")

    def test_revocation_during_http_start_prevents_late_worker(self):
        self.setup_server(scan=lambda *args, **kwargs: self.fail("Unexpected scan"))
        original = self.state.discover
        entered, release = threading.Event(), threading.Event()
        def discover():
            entered.set()
            if not release.wait(3):
                raise RuntimeError("fixture timeout")
            return original()
        self.state.discover = discover
        self.addCleanup(release.set)
        a = self.open_owner()
        result = []
        thread = threading.Thread(target=lambda: result.append(
            self.request("POST", "/api/scan-jobs", owner=a, body='{"id":"fixture"}')), daemon=True)
        thread.start()
        self.assertTrue(entered.wait(2))
        try:
            self.assertEqual(self.request("POST", "/api/scan-owners/close", owner=a)[0], 200)
        finally:
            release.set()
        thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(result[0][0], 409)
        self.assertEqual(self.state.jobs, {})

    def test_idle_expiry_discards_completed_snapshot(self):
        now = [0]
        self.setup_server(clock=lambda: now[0], owner_idle_seconds=10)
        a = self.open_owner()
        path = self.start(a)
        self.wait_until(lambda: self.request("GET", path, owner=a)[1].get("status") == "complete")
        self.assertEqual(self.request("GET", path+"/snapshot", owner=a)[0], 200)
        now[0] = 10
        self.wait_until(lambda: "snapshot" not in self.state.jobs["fixture"])
        self.assertEqual(self.request("GET", path+"/snapshot", owner=a)[0], 403)
        self.assertEqual(self.state.jobs["fixture"]["status"], "cancelled")

    def test_idle_lease_expires_without_requests_and_reclaims_cap(self):
        entered, release = threading.Event(), threading.Event()
        now = [100.0]
        def scan(path, *, cancel):
            entered.set()
            release.wait(3)
            return {"files": []}
        self.setup_server(scan, clock=lambda: now[0], owner_idle_seconds=10)
        self.addCleanup(release.set)
        owners = [self.open_owner() for _ in range(self.state.MAX_SCAN_OWNERS)]
        self.assertEqual(len(set(owners)), self.state.MAX_SCAN_OWNERS)
        self.assertEqual(self.request("POST", "/api/scan-owners")[0], 409)
        a = owners[0]
        path = self.start(a)
        self.assertTrue(entered.wait(2))
        now[0] = 109
        self.assertEqual(self.request("GET", "/api/scan-owners/status", owner=a)[0], 200)
        now[0] = 110
        # Other owners expire, but our valid heartbeat has renewed A.
        self.wait_until(lambda: len(self.state._scan_owners) == 1)
        self.assertFalse(self.state.jobs["fixture"]["cancel"].is_set())
        replacement = self.open_owner()
        self.assertNotIn(replacement, owners)
        now[0] = 119
        # No request to trigger this expiry: server maintenance must cancel A.
        self.wait_until(lambda: self.state.jobs["fixture"]["cancel"].is_set())
        self.assertEqual(self.request("GET", path, owner=a)[0], 403)
        self.assertEqual(self.request("GET", path+"/snapshot", owner=a)[0], 403)
        self.assertEqual(self.request("POST", "/api/scan-jobs", owner=replacement, body='{"id":"fixture"}')[0], 409)
        release.set()
        self.wait_until(lambda: self.state.jobs["fixture"]["status"] == "cancelled")
        self.assertNotIn("snapshot", self.state.jobs["fixture"])


if __name__ == "__main__":
    unittest.main()
