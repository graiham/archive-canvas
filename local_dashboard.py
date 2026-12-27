#!/usr/bin/env python3
"""Local-only discovery and read-only inventory dashboard. No upload or transfer."""
import argparse
import hashlib
import json
import mimetypes
import os
import secrets
import re
import stat
from contextlib import contextmanager
from datetime import datetime, timezone
import shutil
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from connect_storage import local_snapshot, ScanCancelled

BASE = Path(__file__).resolve().parent / "prototypes"
STATIC = {"optimise_v2.html", "manual_storage.html", "manual_scenario.js",
          "archive_canvas_v2.html", "storage_plan.html", "cloud_inventory.html",
          "real_archive_plan.js", "local_dashboard.js"}
PROVIDERS = {"Dropbox": "https://www.dropbox.com/login",
             "Google Drive": "https://drive.google.com/",
             "OneDrive": "https://onedrive.live.com/",
             "iCloud Drive": "https://www.icloud.com/iclouddrive/"}


def mounted_sources(home=None, volumes=None, internal=None):
    """Metadata only. Never enumerate file contents or follow symlinked mounts."""
    home = Path.home() if home is None else Path(home)
    volumes = Path("/Volumes") if volumes is None else Path(volumes)
    internal = Path("/System/Volumes/Data" if sys.platform == "darwin" else "/") if internal is None else Path(internal)
    candidates = [(internal, "This Mac" if sys.platform == "darwin" else "This device")]
    try:
        candidates += [(p, p.name) for p in sorted(volumes.iterdir())
                       if not p.is_symlink() and p.is_mount()]
    except OSError:
        pass
    found, identities = {}, set()
    for path, label in candidates:
        try:
            if path.is_symlink() or not path.is_dir():
                continue
            st = path.stat()
            ident = (st.st_dev, st.st_ino)
            if ident in identities:
                continue
            usage = shutil.disk_usage(path)
            ident_key = hashlib.sha256(repr((str(path), ident)).encode()).hexdigest()[:24]
            identities.add(ident)
            found[ident_key] = {"id": ident_key, "name": label, "path": str(path),
                                "quota": usage._asdict(), "identity": ident}
        except OSError:
            continue
    # Cloud availability clues only, not proof of authenticated access.
    clues = set()
    for p in (home / "Dropbox", home / "Google Drive", home / "OneDrive"):
        if p.is_dir():
            clues.add(p.name)
    try:
        for p in (home / "Library/CloudStorage").iterdir():
            for provider, prefix in (("Dropbox", "dropbox"), ("Google Drive", "googledrive"), ("OneDrive", "onedrive")):
                if p.name.lower().startswith(prefix) and p.is_dir():
                    clues.add(provider)
    except OSError:
        pass
    if (home / "Library/Mobile Documents/com~apple~CloudDocs").is_dir():
        clues.add("iCloud Drive")
    return found, [{"name": p, "detected": p in clues, "url": url} for p, url in PROVIDERS.items()]


# Only the known archive layout is eligible. No arbitrary file browsing endpoint.
MAX_INVENTORY_BYTES = 64 * 1024 * 1024
INVENTORY_READ_CHUNK = 1024 * 1024


class ScanOwnerRevoked(Exception):
    """A scoped read lost consent before its result was released."""


def no_checkpoint():
    """Compatibility for legacy local callers, not a scoped consent check."""


@contextmanager
def inventory_directory(device, parts=("iCloud Archive", "Inventory")):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    descriptors = []
    try:
        root = os.open(device["path"], flags)
        descriptors.append(root)
        st = os.fstat(root)
        if (st.st_dev, st.st_ino) != tuple(device["identity"]):
            raise OSError("Device changed")
        fd = root
        for part in parts:
            fd = os.open(part, flags, dir_fd=fd)
            descriptors.append(fd)
            if os.fstat(fd).st_dev != st.st_dev:
                raise OSError("Inventory is on another volume")
        yield fd
    finally:
        for fd in reversed(descriptors):
            os.close(fd)


def file_signature(st):
    return (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)


def icloud_inventories(devices, *, checkpoint=no_checkpoint):
    """Find newest matching inventory per mounted device; list metadata only."""
    found = {}
    for ident, device in devices.items():
        checkpoint()
        try:
            with inventory_directory(device) as fd:
                latest = None
                checkpoint()
                for name in os.listdir(fd):
                    checkpoint()
                    if not (name.startswith("video-inventory-") and name.endswith(".csv")):
                        continue
                    try:
                        st = os.stat(name, dir_fd=fd, follow_symlinks=False)
                    except OSError:
                        continue
                    if not stat.S_ISREG(st.st_mode) or st.st_dev != device["identity"][0] or not 0 < st.st_size <= MAX_INVENTORY_BYTES:
                        continue
                    if latest is None or (st.st_mtime_ns, name) > (latest[1].st_mtime_ns, latest[0]):
                        latest = name, st
                if latest is None:
                    continue
                name, st = latest
                key = hashlib.sha256(repr((ident, name, file_signature(st))).encode()).hexdigest()[:32]
                found[key] = {"id": key, "deviceId": ident, "deviceName": device["name"],
                              "name": name, "bytes": st.st_size,
                              "modified": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(),
                              "signature": file_signature(st)}
        except (OSError, OverflowError, ValueError):
            continue
    checkpoint()
    return found


def read_icloud_inventory(devices, ident, *, checkpoint=no_checkpoint):
    checkpoint()
    inventory = icloud_inventories(devices, checkpoint=checkpoint).get(ident)
    if inventory is None:
        return None
    device = devices[inventory["deviceId"]]
    try:
        checkpoint()
        with inventory_directory(device) as directory:
            checkpoint()
            fd = os.open(inventory["name"], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            with os.fdopen(fd, "rb") as handle:
                before = os.fstat(handle.fileno())
                if not stat.S_ISREG(before.st_mode) or file_signature(before) != inventory["signature"]:
                    return None
                data = bytearray()
                # Check consent between bounded reads, rather than reading
                # the entire eligible CSV after a stop or idle expiry.
                remaining = before.st_size + 1
                while remaining:
                    checkpoint()
                    chunk = handle.read(min(INVENTORY_READ_CHUNK, remaining))
                    if not chunk:
                        break
                    data.extend(chunk)
                    remaining -= len(chunk)
                checkpoint()
                if len(data) != before.st_size or file_signature(os.fstat(handle.fileno())) != inventory["signature"]:
                    return None
        checkpoint()
        return {"id": ident, "deviceId": inventory["deviceId"], "deviceName": inventory["deviceName"],
                "name": inventory["name"], "modified": inventory["modified"], "csv": data.decode("utf-8-sig")}
    except (OSError, UnicodeError, ValueError):
        return None


def release_audit_summaries(devices, *, checkpoint=no_checkpoint):
    """Historical CLI evidence only: local metadata, no source or media reads."""
    summaries = []
    for ident, device in devices.items():
        checkpoint()
        try:
            with inventory_directory(device, ("iCloud Archive", "Catalogue", "Release Audit")) as fd:
                def read(name):
                    checkpoint()
                    handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
                    with os.fdopen(handle,"rb") as f:
                        st=os.fstat(f.fileno())
                        if not stat.S_ISREG(st.st_mode) or st.st_dev != device["identity"][0] or not 0 < st.st_size <= 65536:
                            raise ValueError("Invalid release entry")
                        return json.loads(f.read(65537))
                try:
                    last=read("last-review.json")
                    if last.get("schema")!="archive-canvas-release-review/v1" or any(type(last.get(k)) is not int or last[k]<0 for k in ("count","bytes","copies")):
                        last=None
                    else:
                        last={k:last.get(k) for k in ("count","bytes","copies","time","indexing_bypassed")}
                except (OSError, ValueError, TypeError, AttributeError):
                    last=None
                accepted=unknown=attempted=accepted_bytes=0
                checkpoint()
                for name in os.listdir(fd):
                    checkpoint()
                    if not re.fullmatch(r"[0-9a-f]{64}\.attempt\.json",name):
                        continue
                    attempted+=1
                    try:
                        entry=read(name)
                        result=read(name.replace(".attempt.json",".result.json"))
                        if (entry.get("schema")=="archive-canvas-release/v1" and result.get("schema")=="archive-canvas-release/v1"
                                and result.get("asset_id")==entry.get("asset_id") and result.get("request_accepted") is True
                                and type(entry.get("bytes")) is int and entry["bytes"]>0):
                            accepted+=1;accepted_bytes+=entry["bytes"]
                        else: unknown+=1
                    except (OSError, ValueError, TypeError, AttributeError):
                        unknown+=1
                summaries.append({"deviceId":ident,"deviceName":device["name"],"lastReview":last,
                                  "attempted":attempted,"accepted":accepted,"acceptedBytes":accepted_bytes,"unknown":unknown})
        except OSError:
            continue
    checkpoint()
    return summaries


class State:
    # One scan can run at a time, including while waiting for cancellation.
    # Retain at most the latest job per device, as in the legacy adapter.
    ACTIVE = {"scanning", "cancelling"}
    MAX_SCAN_OWNERS = 32
    SCAN_OWNER_IDLE_SECONDS = 120

    def __init__(self, discover=mounted_sources, scan=local_snapshot, *,
                 clock=time.monotonic, owner_idle_seconds=SCAN_OWNER_IDLE_SECONDS):
        self.discover, self.scan = discover, scan
        self.token = secrets.token_urlsafe(32)
        self.lock = threading.Lock()
        self.jobs = {}
        self._legacy_owner = object()
        self._scan_owners = {}  # capability -> monotonic idle deadline
        self._clock = clock
        self.owner_idle_seconds = owner_idle_seconds

    def open_scan_owner(self):
        """Capability for one explicit discovery opt-in, with a renewable idle lease."""
        with self.lock:
            self._expire_locked()
            if len(self._scan_owners) >= self.MAX_SCAN_OWNERS:
                return None
            owner = secrets.token_urlsafe(32)
            self._scan_owners[owner] = self._clock() + self.owner_idle_seconds
            return owner

    def _revoke_locked(self, owner):
        del self._scan_owners[owner]
        for job in self.jobs.values():
            if job["owner"] == owner:
                self._cancel_locked(job)

    def _expire_locked(self):
        now = self._clock()
        for owner, deadline in list(self._scan_owners.items()):
            if now >= deadline:
                self._revoke_locked(owner)

    def expire_scan_owners(self):
        """Periodic server maintenance, even when no clients are polling."""
        with self.lock:
            self._expire_locked()

    def _owner_active(self, owner):
        if owner is self._legacy_owner:
            return True
        self._expire_locked()
        return isinstance(owner, str) and owner in self._scan_owners

    def touch_scan_owner(self, owner):
        """Renew only a currently valid scoped capability, never resurrect one."""
        with self.lock:
            if not isinstance(owner, str) or not self._owner_active(owner):
                return False
            self._scan_owners[owner] = self._clock() + self.owner_idle_seconds
            return True

    def close_scan_owner(self, owner):
        """Revoke future starts and results, even for an accepted start whose ID was lost."""
        with self.lock:
            if not isinstance(owner, str) or not self._owner_active(owner):
                return False
            self._revoke_locked(owner)
            return True

    def _find_job_locked(self, owner, job_id):
        if not self._owner_active(owner):
            return None
        return next((j for j in self.jobs.values()
                     if j["owner"] == owner and j["id"] == job_id), None)

    @staticmethod
    def _matches(found, job):
        device = found.get(job["deviceId"])
        return device is not None and tuple(device["identity"]) == job["identity"]

    def _cancel_locked(self, job):
        job["cancel"].set()
        job.pop("snapshot", None)
        if job["status"] in self.ACTIVE:
            job["status"] = "cancelling"
        else:
            job["status"] = "cancelled"
        return job["status"]

    def require_scan_owner(self, owner):
        """Recheck an existing lease without renewing it or holding a filesystem lock."""
        with self.lock:
            if not isinstance(owner, str) or not self._owner_active(owner):
                raise ScanOwnerRevoked()

    def devices(self):
        # Legacy clients remain available until the browser migration is reviewed.
        return self._devices(self._legacy_owner)

    def scoped_devices(self, owner):
        self.require_scan_owner(owner)
        return self._devices(owner)

    def _devices(self, owner):
        legacy = owner is self._legacy_owner
        def checkpoint():
            if not legacy:
                self.require_scan_owner(owner)
        checkpoint()
        found, clouds = self.discover()
        with self.lock:
            if not self._owner_active(owner):
                raise ScanOwnerRevoked()
            for job in self.jobs.values():
                if not self._matches(found, job) and job["status"] == "complete":
                    job["status"] = "failed"
                    job.pop("snapshot", None)
            def device_status(ident):
                job = self.jobs.get(ident)
                if not job:
                    return "ready"
                if job["status"] in self.ACTIVE:
                    return "scanning"  # shared worker busy; no result disclosed
                return job["status"] if legacy and job["owner"] is self._legacy_owner else "ready"
            devices = [{**{k:v for k,v in d.items() if k != "identity"},
                        "status": device_status(i)} for i,d in found.items()]
            # Scoped tabs remember their own disconnected devices; don't
            # expose offline legacy job names through scoped discovery.
            if legacy:
                for i, job in self.jobs.items():
                    if i not in found and job["owner"] is self._legacy_owner:
                        devices.append({"id": i, "name": job["name"], "status": "offline"})
        checkpoint()
        inventories = icloud_inventories(found, checkpoint=checkpoint)
        checkpoint()
        audits = release_audit_summaries(found, checkpoint=checkpoint)
        checkpoint()
        return {"devices": devices, "clouds": clouds, "icloudInventories": [
            {k: v for k, v in info.items() if k != "signature"}
            for info in inventories.values()], "releaseAudits": audits}

    def scoped_icloud_inventory(self, owner, ident):
        def checkpoint():
            self.require_scan_owner(owner)
        checkpoint()
        found, _ = self.discover()
        checkpoint()
        result = read_icloud_inventory(found, ident, checkpoint=checkpoint)
        checkpoint()
        return result

    def start(self, ident):
        # Compatibility for the current browser/HTTP API. New scoped jobs are
        # not readable through its device-keyed snapshot endpoint.
        return self.start_job(self._legacy_owner, ident) is not None

    def start_job(self, owner, ident):
        """Return an exact job ID only for a live owner and discovered device."""
        with self.lock:
            if not self._owner_active(owner) or any(j["status"] in self.ACTIVE for j in self.jobs.values()):
                return None
        found, _ = self.discover()
        if ident not in found:
            return None
        device = found[ident]
        with self.lock:
            # Discovery may have blocked while an opt-in was revoked or a
            # competing request acquired the single worker.
            if not self._owner_active(owner) or any(j["status"] in self.ACTIVE for j in self.jobs.values()):
                return None
            job = {"id": secrets.token_urlsafe(24), "owner": owner, "deviceId": ident,
                   "identity": tuple(device["identity"]), "name": device["name"],
                   "status": "scanning", "cancel": threading.Event()}
            self.jobs[ident] = job
        try:
            threading.Thread(target=self._scan, args=(job, device), daemon=True).start()
        except RuntimeError:
            with self.lock:
                job["status"] = "cancelled" if job["cancel"].is_set() else "failed"
        return job["id"]

    def _scan(self, job, device):
        snapshot = None
        try:
            if job["cancel"].is_set():
                raise ScanCancelled()
            snapshot = self.scan(device["path"], cancel=job["cancel"])
            if job["cancel"].is_set():
                raise ScanCancelled()
            found, _ = self.discover()
            if not self._matches(found, job):
                raise OSError("Device disconnected or replaced")
            snapshot["localDeviceId"] = job["deviceId"]
            snapshot["remote"] = job["name"]
            status = "complete"
        except Exception:
            status = "failed"
        with self.lock:
            # Cancellation wins even if the scan returned just before the
            # final lock. No partial or cancelled result enters the catalogue.
            if not self._owner_active(job["owner"]) or job["cancel"].is_set():
                status = "cancelled"
            job["status"] = status
            if status == "complete":
                job["snapshot"] = snapshot

    def job_status(self, owner, job_id):
        with self.lock:
            job = self._find_job_locked(owner, job_id)
            return {k: job[k] for k in ("id", "deviceId", "status")} if job else None

    def cancel_job(self, owner, job_id):
        with self.lock:
            job = self._find_job_locked(owner, job_id)
            return self._cancel_locked(job) if job else None

    def job_snapshot(self, owner, job_id):
        # Avoid filesystem discovery for an unauthorized or non-complete job.
        with self.lock:
            job = self._find_job_locked(owner, job_id)
            if job is None or job["status"] != "complete":
                return None
        found, _ = self.discover()
        with self.lock:
            job = self._find_job_locked(owner, job_id)
            if job is None or job["status"] != "complete":
                return None
            if not self._matches(found, job):
                job["status"] = "failed"
                job.pop("snapshot", None)
                return None
            return job["snapshot"]

    def snapshot(self, ident):
        with self.lock:
            job = self.jobs.get(ident)
            if not job or job["owner"] is not self._legacy_owner:
                return None
            job_id = job["id"]
        return self.job_snapshot(self._legacy_owner, job_id)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # No filenames or local inventory in server logs.

    def send_data(self, status, payload, kind):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(payload)

    def json(self, status, obj):
        self.send_data(status, json.dumps(obj).encode(), "application/json; charset=utf-8")

    def scoped_read_result(self, owner, result):
        self.server.state.require_scan_owner(owner)
        status = 200 if result is not None else 404
        obj = result if result is not None else {"error": "Inventory unavailable or changed"}
        payload = json.dumps(obj).encode()
        # A large inventory can take time to serialize. Never hold the owner
        # lock across writes: an already-started response cannot be withdrawn,
        # and the browser still discards responses after Stop discovery.
        self.server.state.require_scan_owner(owner)
        self.send_data(status, payload, "application/json; charset=utf-8")

    def valid_host(self):
        return self.headers.get_all("Host") == ["127.0.0.1:" + str(self.server.server_port)]

    def valid_origin(self, *, required):
        origins = self.headers.get_all("Origin")
        return (origins is None and not required) or origins == [
            f"http://127.0.0.1:{self.server.server_port}"]

    def valid_token(self):
        values = self.headers.get_all("X-Archive-Token") or []
        return (len(values) == 1 and values[0].isascii()
                and secrets.compare_digest(values[0], self.server.state.token))

    def scan_owner(self):
        values = self.headers.get_all("X-Archive-Owner") or []
        owner = values[0] if len(values) == 1 else None
        if owner is not None and self.server.state.touch_scan_owner(owner):
            return owner
        return None

    @staticmethod
    def scoped_path(path):
        return path.startswith(("/api/scan-owners", "/api/scan-jobs"))

    def scoped_body(self):
        lengths = self.headers.get_all("Content-Length") or []
        if (self.headers.get_all("Content-Type") != ["application/json"]
                or self.headers.get("Transfer-Encoding") is not None
                or len(lengths) != 1 or not lengths[0].isascii()
                or not lengths[0].isdigit()):
            raise ValueError()
        length = int(lengths[0])
        if not 0 < length <= 1024:
            raise ValueError()
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise ValueError()
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise ValueError()
        return body

    def scoped_get(self, path):
        if not self.valid_origin(required=False) or not self.valid_token():
            return self.json(403, {"error": "Local session required"})
        if self.path != path:
            return self.json(404, {"error": "Not found"})
        owner = self.scan_owner()
        if owner is None:
            return self.json(403, {"error": "Scan owner required or expired"})
        state = self.server.state
        if path == "/api/scan-owners/status":
            return self.json(200, {"status": "active", "idleSeconds": state.owner_idle_seconds})
        try:
            if path == "/api/scan-owners/devices":
                return self.scoped_read_result(owner, state.scoped_devices(owner))
            inventory = re.fullmatch(r"/api/scan-owners/icloud-inventory/([0-9a-f]{32})", path)
            if inventory:
                return self.scoped_read_result(owner, state.scoped_icloud_inventory(owner, inventory.group(1)))
        except ScanOwnerRevoked:
            return self.json(403, {"error": "Scan owner required or expired"})
        match = re.fullmatch(r"/api/scan-jobs/([A-Za-z0-9_-]{32})(/snapshot)?", path)
        if match:
            job_id, snapshot = match.groups()
            result = state.job_snapshot(owner, job_id) if snapshot else state.job_status(owner, job_id)
            if result is not None:
                return self.json(200, result)
        return self.json(404, {"error": "Scan job or result unavailable"})

    def scoped_post(self, path):
        if self.path != path:
            return self.json(404, {"error": "Not found"})
        try:
            body = self.scoped_body()
            if path == "/api/scan-jobs":
                if set(body) != {"id"} or not isinstance(body["id"], str) or not body["id"]:
                    raise ValueError()
            elif body:
                raise ValueError()
        except (ValueError, TypeError, RecursionError):
            return self.json(400, {"error": "Invalid scan request"})
        state = self.server.state
        if path == "/api/scan-owners":
            owner = state.open_scan_owner()
            if owner is None:
                return self.json(409, {"error": "Too many active scan owners"})
            return self.json(201, {"owner": owner, "idleSeconds": state.owner_idle_seconds})
        owner = self.scan_owner()
        if owner is None:
            return self.json(403, {"error": "Scan owner required or expired"})
        if path == "/api/scan-owners/close":
            if state.close_scan_owner(owner):
                return self.json(200, {"status": "closed"})
            return self.json(403, {"error": "Scan owner required or expired"})
        if path == "/api/scan-jobs":
            job_id = state.start_job(owner, body["id"])
            if job_id is not None:
                return self.json(202, {"jobId": job_id})
            return self.json(409, {"error": "Device unavailable, owner expired or another scan in progress"})
        match = re.fullmatch(r"/api/scan-jobs/([A-Za-z0-9_-]{32})/cancel", path)
        if match:
            result = state.cancel_job(owner, match.group(1))
            if result is not None:
                return self.json(200, {"status": result})
        return self.json(404, {"error": "Scan job unavailable"})

    def do_GET(self):
        if not self.valid_host():
            return self.json(403, {"error": "Local host only"})
        path = urlsplit(self.path).path
        if self.scoped_path(path):
            return self.scoped_get(path)
        if path == "/api/session":
            if not self.valid_origin(required=False):
                return self.json(403, {"error": "Local session required"})
            return self.json(200, {"token": self.server.state.token})
        if (path == "/api/devices" or path.startswith(("/api/inventory/", "/api/icloud-inventory/"))) and not self.valid_token():
            return self.json(403, {"error": "Local session required"})
        if path == "/api/devices":
            return self.json(200, self.server.state.devices())
        if path.startswith("/api/icloud-inventory/"):
            devices, _ = self.server.state.discover()
            result = read_icloud_inventory(devices, path.split("/")[-1])
            return self.json(200, result) if result else self.json(404, {"error": "Inventory unavailable or changed"})
        if path.startswith("/api/inventory/"):
            snapshot = self.server.state.snapshot(path.split("/")[-1])
            return self.json(200, snapshot) if snapshot else self.json(404, {"error": "Inventory unavailable"})
        name = path.lstrip("/") or "optimise_v2.html"
        if name not in STATIC:
            return self.json(404, {"error": "Not found"})
        return self.send_data(200, (BASE / name).read_bytes(), mimetypes.guess_type(name)[0] or "text/plain")

    def do_POST(self):
        if not self.valid_host() or not self.valid_origin(required=True) or not self.valid_token():
            return self.json(403, {"error": "Local session required"})
        path = urlsplit(self.path).path
        if self.scoped_path(path):
            return self.scoped_post(path)
        if self.path != "/api/scan" or self.headers.get("Content-Type") != "application/json":
            return self.json(404, {"error": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 1024:
                raise ValueError()
            ident = json.loads(self.rfile.read(length))["id"]
            if not isinstance(ident, str):
                raise ValueError()
        except (ValueError, KeyError, TypeError):
            return self.json(400, {"error": "Invalid device"})
        if self.server.state.start(ident):
            return self.json(202, {"status": "scanning"})
        return self.json(409, {"error": "Device unavailable or another scan in progress"})


class LocalServer(ThreadingHTTPServer):
    def service_actions(self):
        self.state.expire_scan_owners()


def make_server(state=None):
    server = LocalServer(("127.0.0.1", 0), Handler)
    server.state = state or State()
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    with make_server() as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print("Archive Canvas local dashboard:", url, flush=True)
        print("Demo and manual estimates need no permissions. Choose Connected audit to opt in to local discovery. Ctrl+C to close.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
