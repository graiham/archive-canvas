#!/usr/bin/env python3
"""Read-only iCloud Photos original-video inventory for icloudpd 1.36.2.
No media downloads or photo modifications; writes a local CSV on the mounted drive.
"""
import argparse
import csv
import getpass
import itertools
import logging
import os
from datetime import datetime
from pathlib import Path

GB = 1_000_000_000
DRONE_ALBUMS = ("Drone", "DJI Album")


def args_parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--username", required=True)
    p.add_argument("--drive", required=True)
    p.add_argument("--limit", type=int, default=0, help="Test: scan only this many records per album")
    p.add_argument("--drone-only", action="store_true", help="Scan the named drone albums instead of Videos")
    p.add_argument("--cookie-directory", default=str(Path.home() / ".pyicloud"))
    return p


def cell(value):
    # Neutralize spreadsheet formula prefixes in names and IDs.
    value = str(value)
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value


def write_report(folder, rows, partial):
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    path = folder / f"video-inventory-{stamp}{'-PARTIAL' if partial else ''}.csv"
    ordered = sorted(rows.values(), key=lambda v: (-v["bytes"], v["name"], v["id"]))
    cumulative = 0
    with path.open("x", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(["Rank", "Original filename", "Capture date", "Bytes", "GB",
                         "Cumulative GB", "Album", "Drone clue", "Asset ID"])
        for i, row in enumerate(ordered, 1):
            cumulative += row["bytes"]
            writer.writerow([i, cell(row["name"]), row["date"], row["bytes"],
                             f'{row["bytes"]/GB:.6f}', f'{cumulative/GB:.6f}',
                             cell("; ".join(sorted(row["albums"]))), row["drone"],
                             cell(row["id"])])
    return path, ordered, cumulative


def local_password():
    if os.environ.get('ICLOUD_ARCHIVE_NONINTERACTIVE') == '1':
        raise RuntimeError('Sign in using the local Terminal authentication step first.')
    return getpass.getpass('Apple Account password (local, if required): ')


def main():
    p = args_parser()
    a = p.parse_args()
    if a.limit < 0:
        p.error("--limit must be nonnegative")
    drive = Path(a.drive).expanduser().resolve()
    if not drive.is_dir() or not os.path.ismount(drive):
        p.error(f"Drive is not mounted: {drive}. Reconnect it before running.")
    folder = drive / "iCloud Archive" / "Inventory"
    folder.mkdir(parents=True, exist_ok=True)
    try:
        from pyicloud_ipd.base import PyiCloudService
        from pyicloud_ipd.item_type import AssetItemType
        from pyicloud_ipd.version_size import AssetVersionSize
    except ModuleNotFoundError:
        p.error("The pure-Python icloudpd package is missing from this Python environment.")
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s: %(message)s")
    print("Connecting to iCloud using the existing session...", flush=True)
    api = PyiCloudService(
        "com", a.username,
        lambda: local_password(),
        cookie_directory=a.cookie_directory,
        ignore_indexing_state=True,
    )
    if api.requires_2fa or api.requires_2sa:
        p.error("Session requires verification. Sign in again with your working icloudpd CLI.")
    library = api.photos.private_libraries.get("PrimarySync")
    if library is None:
        p.error("PrimarySync library unavailable.")
    print("Checking library indexing (this may take about a minute)...", flush=True)
    library.ensure_indexing_checked()
    albums = library.albums
    names = DRONE_ALBUMS if a.drone_only else ("Videos",)
    rows = {}
    missing_sizes = 0
    interrupted = False
    failed = False
    # Apple reported RUNNING; even exhausted listings cannot prove completeness.
    print("Reading metadata only; no video content will be downloaded.", flush=True)
    try:
        for name in names:
            if name not in albums:
                print(f"Album missing: {name}", flush=True)
                failed = True
                continue
            print(f"Scanning {name}...", flush=True)
            album = albums[name]
            records = iter(album)
            if a.limit:
                records = itertools.islice(records, a.limit)
            for count, asset in enumerate(records, 1):
                try:
                    if asset.item_type != AssetItemType.MOVIE:
                        continue
                    ident = str(asset.id)
                    if ident in rows:
                        rows[ident]["albums"].add(name)
                        continue
                    try:
                        original = asset.versions.get(AssetVersionSize.ORIGINAL)
                        size = int(original.size if original else asset.size)
                    except (KeyError, TypeError, ValueError, AttributeError):
                        size = int(asset.size)
                    if size <= 0:
                        raise ValueError("Original size unavailable")
                    filename = str(asset.filename)
                    date = asset.created.isoformat() if asset.has_asset_date else ""
                    drone = ("named drone album" if a.drone_only else
                             "filename suggests DJI" if "dji" in filename.lower() else "")
                    rows[ident] = {"id": ident, "name": filename, "date": date,
                                   "bytes": size, "albums": {name}, "drone": drone}
                except (KeyError, TypeError, ValueError, AttributeError, OSError):
                    missing_sizes += 1
                finally:
                    if count % 100 == 0:
                        print(f"  {count:,} records checked; {len(rows):,} unique videos", flush=True)
    except KeyboardInterrupt:
        interrupted = True
        print("\nInterrupted; saving the partial inventory.", flush=True)
    except Exception as exc:
        failed = True
        print(f"Scan stopped ({type(exc).__name__}); saving the partial inventory.", flush=True)
    partial = bool(a.limit or interrupted or failed or missing_sizes)
    path, ordered, total = write_report(folder, rows, partial)
    print(f"\nFound {len(ordered):,} unique video originals; {total/GB:,.2f} GB in scanned results.")
    print(f"Missing/unreadable metadata: {missing_sizes}")
    print("Largest videos:")
    for i, row in enumerate(ordered[:20], 1):
        print(f'{i:3}. {row["bytes"]/GB:8.3f} GB  {row["date"][:10]:10}  {row["name"]}')
    for target in (10, 50, 100, 250, 500):
        total_at_target = 0
        for i, row in enumerate(ordered, 1):
            total_at_target += row["bytes"]
            if total_at_target >= target * GB:
                print(f"Largest {i:,} videos total approximately {total_at_target/GB:.2f} GB (target {target} GB).")
                break
    print(f"\nCSV saved: {path}")
    print("Indexing is bypassed: these results may not represent the entire library.")
    print("No media downloaded or deleted.")
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(130)
    except Exception as exc:
        print(f"Inventory stopped ({type(exc).__name__}). Check your authentication and drive connection.")
        raise SystemExit(1)
