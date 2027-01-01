"""Cooperative scan ownership and cancellation; synthetic fixtures only."""
import threading
import time
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from connect_storage import ScanCancelled, local_snapshot
from local_dashboard import State


class ScanJobTests(unittest.TestCase):
    def setup_state(self, scanner):
        self.root = tempfile.TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        root = Path(self.root.name)
        (root / "fixture.mov").write_bytes(b"fixture")
        st = root.stat()
        self.device = {"id":"fixture", "name":"Fixture disk", "path":str(root),
                       "identity":(st.st_dev, st.st_ino), "quota":{"total":10,"used":7,"free":3}}
        self.found = {"fixture":self.device}
        self.discover_calls = 0
        def discover():
            self.discover_calls += 1
            return dict(self.found), []
        state = State(discover=discover, scan=scanner)
        return state

    def wait_status(self, state, owner, job_id, status):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            item = state.job_status(owner, job_id)
            if item and item["status"] == status:
                return
            time.sleep(.005)
        self.fail(f"Expected {status}, got {state.job_status(owner, job_id)}")

    def test_cancelled_worker_keeps_slot_until_exit_and_never_publishes(self):
        entered, release, exited = threading.Event(), threading.Event(), threading.Event()
        saw_cancel = []
        def scan(path, *, cancel):
            entered.set()
            try:
                # Simulate blocking OS operation, one which ignores cancellation.
                if not release.wait(3):
                    raise RuntimeError("fixture timeout")
                saw_cancel.append(cancel.is_set())
                return {"files":[{"path":"fixture.mov"}]}
            finally:
                exited.set()
        state = self.setup_state(scan)
        self.addCleanup(release.set)
        a, b = state.open_scan_owner(), state.open_scan_owner()
        job = state.start_job(a, "fixture")
        self.assertTrue(entered.wait(2))
        self.assertEqual(state.job_status(a, job)["status"], "scanning")
        self.assertIsNone(state.job_status(b, job))
        self.assertIsNone(state.cancel_job(b, job))
        calls_before = self.discover_calls
        self.assertIsNone(state.job_snapshot(b, job))
        self.assertEqual(calls_before, self.discover_calls)
        self.assertEqual(state.cancel_job(a, job), "cancelling")
        self.assertEqual(state.cancel_job(a, job), "cancelling")
        self.assertIsNone(state.start_job(b, "fixture"))
        self.assertFalse(state.start("fixture"))
        self.assertIsNone(state.job_snapshot(a, job))
        release.set()
        self.assertTrue(exited.wait(2))
        self.assertEqual(saw_cancel, [True])
        self.wait_status(state, a, job, "cancelled")
        self.assertIsNone(state.job_snapshot(a, job))
        self.assertNotIn("snapshot", state.jobs["fixture"])
        self.assertEqual(Path(self.device["path"], "fixture.mov").read_bytes(), b"fixture")

    def test_scoped_success_is_not_legacy_readable_and_old_id_not_reused(self):
        state = self.setup_state(local_snapshot)
        a, b = state.open_scan_owner(), state.open_scan_owner()
        first = state.start_job(a, "fixture")
        self.wait_status(state, a, first, "complete")
        self.assertEqual(state.job_snapshot(a, first)["files"][0]["sizeBytes"], 7)
        self.assertIsNone(state.job_snapshot(b, first))
        self.assertIsNone(state.snapshot("fixture"))
        self.assertEqual(state.devices()["devices"][0]["status"], "ready")
        second = state.start_job(b, "fixture")
        self.assertNotEqual(first, second)
        self.wait_status(state, b, second, "complete")
        self.assertIsNone(state.job_status(a, first))
        self.assertIsNone(state.cancel_job(a, first))
        self.assertIsNone(state.cancel_job(a, second))
        self.assertEqual(state.job_snapshot(b, second)["localDeviceId"], "fixture")
        self.assertEqual(state.cancel_job(b, second), "cancelled")
        self.assertIsNone(state.job_snapshot(b, second))
        self.assertTrue(state.start("fixture"))
        deadline = time.monotonic()+3
        while state.snapshot("fixture") is None and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertIsNotNone(state.snapshot("fixture"))

    def test_close_owner_revokes_accepted_worker_even_without_id(self):
        entered, release = threading.Event(), threading.Event()
        def scan(path, *, cancel):
            entered.set()
            if not release.wait(3):
                raise RuntimeError("fixture timeout")
            if cancel.is_set():
                raise ScanCancelled()
            return {"files":[]}
        state = self.setup_state(scan)
        self.addCleanup(release.set)
        a, b = state.open_scan_owner(), state.open_scan_owner()
        job = state.start_job(a, "fixture")
        self.assertTrue(entered.wait(2))
        # Owner can revoke even if it has not received the job ID.
        self.assertTrue(state.close_scan_owner(a))
        self.assertFalse(state.close_scan_owner(a))
        self.assertIsNone(state.job_status(a, job))
        self.assertIsNone(state.job_snapshot(a, job))
        self.assertIsNone(state.start_job(a, "fixture"))
        self.assertIsNone(state.start_job(b, "fixture"))
        release.set()
        deadline = time.monotonic()+3
        while state.jobs["fixture"]["status"] == "cancelling" and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertEqual(state.jobs["fixture"]["status"], "cancelled")
        self.assertNotIn("snapshot", state.jobs["fixture"])
        second = state.start_job(b, "fixture")
        self.assertNotEqual(job, second)
        self.wait_status(state, b, second, "complete")
        self.assertTrue(state.close_scan_owner(b))
        self.assertIsNone(state.job_snapshot(b, second))
        self.assertNotIn("snapshot", state.jobs["fixture"])

    def test_revocation_during_discovery_cannot_start_a_late_worker(self):
        entered, release = threading.Event(), threading.Event()
        state = self.setup_state(lambda *a, **k: self.fail("scan must not run"))
        self.addCleanup(release.set)
        def discover():
            entered.set()
            if not release.wait(3):
                raise RuntimeError("fixture timeout")
            return dict(self.found), []
        state.discover = discover
        owner = state.open_scan_owner()
        result = []
        t = threading.Thread(target=lambda: result.append(state.start_job(owner, "fixture")), daemon=True)
        t.start()
        self.assertTrue(entered.wait(2))
        self.assertTrue(state.close_scan_owner(owner))
        release.set()
        t.join(2)
        self.assertFalse(t.is_alive())
        self.assertEqual(result, [None])
        self.assertEqual(state.jobs, {})

    def test_close_during_result_lookup_invalidates_late_result(self):
        state = self.setup_state(local_snapshot)
        owner = state.open_scan_owner()
        job = state.start_job(owner, "fixture")
        self.wait_status(state, owner, job, "complete")
        entered, release = threading.Event(), threading.Event()
        def discover():
            entered.set()
            if not release.wait(3):
                raise RuntimeError("fixture timeout")
            return dict(self.found), []
        state.discover = discover
        self.addCleanup(release.set)
        results = []
        worker = threading.Thread(target=lambda: results.append(state.job_snapshot(owner, job)), daemon=True)
        worker.start()
        self.assertTrue(entered.wait(2))
        self.assertTrue(state.close_scan_owner(owner))
        release.set()
        worker.join(2)
        self.assertFalse(worker.is_alive())
        self.assertEqual(results, [None])
        self.assertNotIn("snapshot", state.jobs["fixture"])

    def test_changed_mount_and_owner_limit(self):
        state = self.setup_state(local_snapshot)
        owners = [state.open_scan_owner() for _ in range(state.MAX_SCAN_OWNERS)]
        self.assertEqual(len(set(owners)), len(owners))
        self.assertIsNone(state.open_scan_owner())
        self.assertTrue(state.close_scan_owner(owners[-1]))
        self.assertIsNotNone(state.open_scan_owner())
        a = owners[0]
        job = state.start_job(a, "fixture")
        self.wait_status(state, a, job, "complete")
        self.found["fixture"] = {**self.device, "identity":(1,2)}
        self.assertIsNone(state.job_snapshot(a, job))
        self.assertEqual(state.job_status(a, job)["status"], "failed")
        self.found["fixture"] = self.device
        self.assertIsNone(state.job_snapshot(a, job))

    def test_filesystem_checkpoint_discards_partial_listing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("a", "b", "c"):
                (root / name).write_bytes(b"x")
            cancel = threading.Event()
            original = Path.lstat
            reads = []
            def counted(path):
                result = original(path)
                if path.parent == root and path.name in ("a", "b", "c"):
                    reads.append(path.name)
                    cancel.set()
                return result
            with patch.object(Path, "lstat", counted):
                with self.assertRaises(ScanCancelled):
                    local_snapshot(root, cancel=cancel)
            self.assertEqual(len(reads), 1)
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["a","b","c"])
            with self.assertRaises(ScanCancelled):
                local_snapshot(root, cancel=cancel)
            cancel.clear()
            self.assertEqual(len(local_snapshot(root, cancel=cancel)["files"]), 3)


if __name__ == "__main__":
    unittest.main()
