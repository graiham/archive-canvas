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
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from connect_storage import local_snapshot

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


def icloud_inventories(devices):
    """Find newest matching inventory per mounted device; list metadata only."""
    found = {}
    for ident, device in devices.items():
        try:
            with inventory_directory(device) as fd:
                latest = None
                for name in os.listdir(fd):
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
    return found


def read_icloud_inventory(devices, ident):
    inventory = icloud_inventories(devices).get(ident)
    if inventory is None:
        return None
    device = devices[inventory["deviceId"]]
    try:
        with inventory_directory(device) as directory:
            fd = os.open(inventory["name"], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            with os.fdopen(fd, "rb") as handle:
                before = os.fstat(handle.fileno())
                if not stat.S_ISREG(before.st_mode) or file_signature(before) != inventory["signature"]:
                    return None
                data = handle.read(MAX_INVENTORY_BYTES + 1)
                if len(data) != before.st_size or file_signature(os.fstat(handle.fileno())) != inventory["signature"]:
                    return None
        return {"id": ident, "deviceId": inventory["deviceId"], "deviceName": inventory["deviceName"],
                "name": inventory["name"], "modified": inventory["modified"], "csv": data.decode("utf-8-sig")}
    except (OSError, UnicodeError, ValueError):
        return None


def release_audit_summaries(devices):
    """Historical CLI evidence only: local metadata, no source or media reads."""
    summaries = []
    for ident, device in devices.items():
        try:
            with inventory_directory(device, ("iCloud Archive", "Catalogue", "Release Audit")) as fd:
                def read(name):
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
                for name in os.listdir(fd):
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
    return summaries


class State:
    def __init__(self, discover=mounted_sources, scan=local_snapshot):
        self.discover, self.scan = discover, scan
        self.token = secrets.token_urlsafe(32)
        self.lock = threading.Lock()
        self.jobs = {}

    def devices(self):
        found, clouds = self.discover()
        with self.lock:
            for i, job in self.jobs.items():
                if i not in found and job["status"] == "complete":
                    job["status"] = "failed"
                    job.pop("snapshot", None)
            devices = [{**{k:v for k,v in d.items() if k != "identity"},
                        "status": self.jobs.get(i, {}).get("status", "ready")}
                       for i,d in found.items()]
            for i, job in self.jobs.items():
                if i not in found:
                    devices.append({"id": i, "name": job["name"], "status": "offline"})
        return {"devices": devices, "clouds": clouds, "icloudInventories": [
            {k: v for k, v in info.items() if k != "signature"}
            for info in icloud_inventories(found).values()], "releaseAudits":release_audit_summaries(found)}

    def start(self, ident):
        found, _ = self.discover()
        if ident not in found:
            return False
        device = found[ident]
        with self.lock:
            if any(j["status"] == "scanning" for j in self.jobs.values()):
                return False
            self.jobs[ident] = {"status": "scanning", "name": device["name"]}
        threading.Thread(target=self._scan, args=(ident, device), daemon=True).start()
        return True

    def _scan(self, ident, device):
        try:
            snapshot = self.scan(device["path"])
            found, _ = self.discover()
            if ident not in found or found[ident]["identity"] != device["identity"]:
                raise OSError("Device disconnected or replaced")
            snapshot["localDeviceId"] = ident
            snapshot["remote"] = device["name"]
            job = {"status": "complete", "snapshot": snapshot, "name": device["name"]}
        except Exception:
            job = {"status": "failed", "name": device["name"]}
        with self.lock:
            self.jobs[ident] = job

    def snapshot(self, ident):
        found, _ = self.discover()
        with self.lock:
            job = self.jobs.get(ident, {})
            if ident in found and job.get("status") == "complete":
                return job["snapshot"]
        return None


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

    def valid_host(self):
        return self.headers.get("Host") == "127.0.0.1:" + str(self.server.server_port)

    def do_GET(self):
        if not self.valid_host():
            return self.json(403, {"error": "Local host only"})
        path = urlsplit(self.path).path
        if path == "/api/session":
            return self.json(200, {"token": self.server.state.token})
        if (path == "/api/devices" or path.startswith(("/api/inventory/", "/api/icloud-inventory/"))) and not secrets.compare_digest(
                self.headers.get("X-Archive-Token", ""), self.server.state.token):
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
        if (not self.valid_host() or self.headers.get("Origin") != "http://" + self.headers.get("Host", "")
                or not secrets.compare_digest(self.headers.get("X-Archive-Token", ""), self.server.state.token)):
            return self.json(403, {"error": "Local session required"})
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


def make_server(state=None):
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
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
