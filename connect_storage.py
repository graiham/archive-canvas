#!/usr/bin/env python3
"""Local Archive Canvas account and folder inventory helper. Never transfers content."""
import json
import os
import shutil
import stat
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from cloud_inventory import build_snapshot

ROOT = Path.home() / ".archive-canvas"
CONFIG = ROOT / "rclone.conf"
PROVIDERS = {
    "1": ("Google Drive", "drive", ["scope", "drive.readonly"]),
    "2": ("Dropbox", "dropbox", []),
    "3": ("OneDrive", "onedrive", ["access_scopes", "Files.Read Files.Read.All offline_access User.Read"]),
}

class ScanCancelled(RuntimeError):
    """Cooperative cancellation; never return a partial inventory."""


def local_snapshot(folder, *, cancel=None):
    def checkpoint():
        if cancel is not None and cancel.is_set():
            raise ScanCancelled("Local metadata scan cancelled.")

    checkpoint()
    if not str(folder).strip():
        raise ValueError("Enter a folder path; an empty path is not a drive.")
    folder = Path(folder).expanduser().resolve(strict=True)
    if not folder.is_dir():
        raise ValueError("Choose a directory.")
    files, errors = [], []
    root_stat = folder.stat()
    checkpoint()
    if not folder.is_dir():
        raise ValueError("Choose a directory.")
    def onerror(error):
        errors.append(str(type(error).__name__))
    for parent, dirs, names in os.walk(folder, followlinks=False, onerror=onerror):
        checkpoint()
        safe_dirs = []
        for d in dirs:
            checkpoint()
            try:
                child = (Path(parent)/d).lstat()
                if stat.S_ISDIR(child.st_mode) and child.st_dev == root_stat.st_dev:
                    safe_dirs.append(d)
            except OSError:
                errors.append("stat")
        dirs[:] = safe_dirs
        for name in names:
            checkpoint()
            path = Path(parent)/name
            try:
                st = path.lstat()
                if not stat.S_ISREG(st.st_mode) or st.st_dev != root_stat.st_dev:
                    continue
                files.append({"path": str(path.relative_to(folder)), "sizeBytes": st.st_size,
                              "modified": datetime.fromtimestamp(st.st_mtime,timezone.utc).isoformat(),
                              "duplicateId": False})
            except (OSError, ValueError, OverflowError):
                errors.append("stat")
    checkpoint()
    final_stat = folder.stat()
    if (final_stat.st_dev, final_stat.st_ino) != (root_stat.st_dev, root_stat.st_ino):
        raise OSError("Folder or mounted volume changed during scan.")
    checkpoint()
    usage=shutil.disk_usage(folder)
    checkpoint()
    return {"schema":"archive-canvas-cloud-inventory/v1","provider":"Local folder / drive",
            "remote":folder.name or str(folder),"folder":str(folder),
            "scannedAt":datetime.now(timezone.utc).isoformat(),
            "quota":{"total":usage.total,"used":usage.used,"free":usage.free},
            "files":files,"scanErrors":len(errors),"notes":"Volume quota is for the whole volume; listing is for this folder. Logical byte count, not allocated blocks. No last meaningful access evidence."}

def save(snapshot, dest):
    with dest.open("x", encoding="utf-8") as handle:
        json.dump(snapshot,handle,ensure_ascii=False)
    return dest

def connect(choice):
    provider, backend, options=PROVIDERS[choice]
    if not shutil.which("rclone"):
        print("Install rclone from https://rclone.org/install/ (Mac with Homebrew: brew install rclone), then rerun.")
        return
    if choice=="2":
        print("Dropbox's standard rclone OAuth application may request write permissions. This helper invokes only metadata listing and quota reads. For least privilege, decline and scan a locally synced Dropbox folder instead.")
        if input("Continue with Dropbox consent? [y/N] ").strip().lower()!="y": return
    remote=input("New connection name (e.g. work-dropbox): ").strip()
    if not remote or not all(c.isascii() and (c.isalnum() or c in "_-") for c in remote) or remote.startswith("-"):
        raise ValueError("Use letters, digits, underscores or hyphens.")
    result=subprocess.run(["rclone","--config",str(CONFIG),"listremotes"],capture_output=True,text=True,check=True)
    if remote+":" not in result.stdout.splitlines():
        print("Opening provider sign-in. Review the consent screen. Never paste passwords or tokens into this chat.")
        # rclone may print sensitive token material; do not echo its output into a log.
        # Let OAuth happen via browser; config create uses defaults and browser auth.
        subprocess.run(["rclone","--config",str(CONFIG),"config","create",remote,backend,*options,"config_is_local","true"],stdout=subprocess.DEVNULL,check=True)
    else:
        # A configured remote is reused only after the user confirms the provider label.
        if input("Reuse this existing connection? [y/N] ").strip().lower()!="y": return
    if CONFIG.exists(): CONFIG.chmod(0o600)
    print("Listing metadata and quota (can take minutes for large accounts).")
    snapshot=build_snapshot(provider,remote,"",config=CONFIG)
    output(snapshot)

def output(snapshot):
    name="archive-inventory-"+datetime.now().strftime("%Y%m%d-%H%M%S-%f")+".json"
    folder=Path.home()/"Downloads"
    folder.mkdir(exist_ok=True)
    dest=save(snapshot,folder/name)
    print(f"Saved {len(snapshot['files']):,} file paths to {dest}")
    print("Import it in Archive Canvas > Your real inventory. Only metadata was read. Keep the JSON private.")

def main():
    os.umask(0o077)
    ROOT.mkdir(mode=0o700,exist_ok=True)
    while True:
        print("\nARCHIVE CANVAS — local connection helper\n1 Google Drive (read-only scope)\n2 Dropbox (review broader consent)\n3 OneDrive (read scopes)\n4 Local folder / external drive / mounted NAS\nQ Quit")
        choice=input("Choose storage: ").strip().lower()
        try:
            if choice=="q": break
            if choice in PROVIDERS: connect(choice)
            elif choice=="4": output(local_snapshot(input("Folder path (e.g. /Volumes/GB Drive 2): ").strip()))
            else: print("Choose 1–4 or Q.")
        except (ValueError,OSError,subprocess.SubprocessError) as e:
            print("Connection or scan failed:",type(e).__name__,". Check access, installed rclone, and name.")
        except KeyboardInterrupt:
            print("\nScan stopped. No cloud content changed.")
if __name__=="__main__": main()
