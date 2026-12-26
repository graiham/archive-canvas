#!/usr/bin/env python3
"""Explicit, original-only iCloud video release pilot. Dry run unless --execute.
Never use the broad icloudpd sync/move flags with this archive."""
import argparse
import hashlib
import importlib.metadata
import json
import logging
import os
import re
import sys
import time
from datetime import date, datetime, timezone
from pathlib import Path

import archive_canvas as a

PINNED = "1.36.2"
MAX_BATCH = 10
MAX_LISTING_AGE = 20 * 60


def identity(path):
    st = path.stat()
    return (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)


def mount_identity(drive):
    a.check_drive(drive)
    st = drive.stat()
    return (st.st_dev, st.st_ino)


def checked_path(root, rec):
    path = a.verify_receipt(root, rec, rehash=False)
    rel = Path(rec["relative_path"])
    if rel.is_absolute() or not rel.parts or rel.parts[0] != "Media" or ".." in rel.parts:
        raise a.ArchiveError("Unexpected archived media path.")
    if path.is_symlink() or any((root / p).is_symlink() for p in path.relative_to(root).parents):
        # Full resolved path must also be on the same mounted volume.
        raise a.ArchiveError("Symlinked media path is not eligible.")
    if path.stat().st_dev != root.stat().st_dev or path.stat().st_nlink != 1:
        raise a.ArchiveError("Media is on another volume or hard-linked.")
    saved = identity(path)
    a.verify_receipt(root, rec)
    if identity(path) != saved:
        raise a.ArchiveError("Media changed while verifying.")
    return path, saved


def audit_key(ident):
    return hashlib.sha256(ident.encode()).hexdigest()


def select_receipts(root, audit, count, before):
    if audit.exists():
        for attempted in audit.glob("*.attempt.json"):
            result = attempted.with_name(attempted.name.replace(".attempt.json", ".result.json"))
            if not result.is_file() or a.read_json(result).get("request_accepted") is not True:
                raise a.ArchiveError("An earlier removal outcome is unknown or refused. Review the audit before any further release.")
    seen = set()
    candidates = []
    for rec in a.receipts(root):
        ident = rec.get("asset_id")
        if not isinstance(ident, str) or not ident:
            continue
        if ident in seen:
            raise a.ArchiveError("Duplicate receipt ID.")
        seen.add(ident)
        if (audit / (audit_key(ident) + ".attempt.json")).exists():
            continue  # Never reissue a prior attempted operation, even if its result is unknown.
        digest = rec.get("sha256")
        checksum = rec.get("apple_resource_checksum")
        if (not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                or rec.get("source_sha256") != digest or not isinstance(checksum, str) or not checksum
                or type(rec.get("bytes")) is not int or rec["bytes"] <= 0):
            continue
        try:
            capture = datetime.fromisoformat(rec["capture_date"])
            if capture.tzinfo is None or capture.date() >= before:
                continue
        except (KeyError, ValueError, TypeError):
            continue
        candidates.append(rec)
    chosen = sorted(candidates, key=lambda r: (-r["bytes"], r["asset_id"]))[:count]
    if len(chosen) != count:
        raise a.ArchiveError("Not enough eligible, never-attempted receipts for the requested count.")
    return chosen


def verify_asset(asset, rec, movie, original_key, before):
    """Conservative original-only gate; never infer preservation of library metadata."""
    if (str(asset.id) != rec["asset_id"] or asset.item_type != movie
            or not asset.has_asset_date or asset.created.tzinfo is None
            or asset.created != datetime.fromisoformat(rec["capture_date"])
            or asset.created.date() >= before or str(asset.filename) != rec["original_filename"]):
        raise a.ArchiveError("Asset ID, kind, date or filename mismatch.")
    original = asset.versions.get(original_key)
    if original is None or int(original.size) != rec["bytes"] or str(original.checksum or "") != rec["apple_resource_checksum"]:
        raise a.ArchiveError("Original checksum or size mismatch.")
    record, master = asset._asset_record, asset._master_record
    fields = record["fields"]
    master_fields = master["fields"]
    if (record.get("recordType") != "CPLAsset" or master.get("recordName") != rec["asset_id"]
            or not record.get("recordName") or not record.get("recordChangeTag")
            or fields["masterRef"]["value"]["recordName"] != rec["asset_id"]):
        raise a.ArchiveError("Cloud mutation record is not linked to the verified original.")
    for f in (fields, master_fields):
        for k in ("isDeleted", "isExpunged", "isHidden", "isFavorite", "adjustmentSimpleDataEnc",
                  "adjustmentType", "adjustmentRenderType", "customRenderedValue",
                  "resSidecarRes", "resOriginalAltRes", "resOriginalVidComplRes", "resJPEGFullRes"):
            if f.get(k, {}).get("value"):
                raise a.ArchiveError("Protected, edited, or additional-resource asset; original-only backup is insufficient.")
        rendered = f.get("resVidFullRes", {}).get("value")
        if rendered and rendered.get("fileChecksum") != rec["apple_resource_checksum"]:
            raise a.ArchiveError("Rendered video differs from archived original.")
    return (record["recordName"], record["recordChangeTag"])


def sync_directory(path):
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)

def write_once(path, value):
    """Durable exclusive event creation; a partial event also prevents reattempt."""
    with path.open("x", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    # Flush directory entry before any source mutation (failure aborts).
    sync_directory(path.parent)


def release(args, connect=a.connect, request_delete=None, confirm=input):
    drive = Path(args.drive).expanduser().resolve()
    mount = mount_identity(drive)
    root = a.within(drive, Path("iCloud Archive"))
    audit = a.within(root, Path("Catalogue/Release Audit"))
    second = Path(args.second_drive).expanduser().resolve() if args.second_drive else None
    second_mount = mount_identity(second) if second else None
    if root.is_symlink() or (root / "Catalogue").is_symlink() or audit.is_symlink():
        raise a.ArchiveError("Unexpected symlink in archive metadata path.")
    if second and (second == drive or second_mount[0] == mount[0]):
        raise a.ArchiveError("Choose a separately mounted backup volume.")
    if args.execute and second is None and not args.allow_single_offline_copy:
        raise a.ArchiveError("Execution requires --second-drive or explicit --allow-single-offline-copy.")
    secondary_root = a.within(second, Path("iCloud Archive")) if second else None
    if secondary_root and secondary_root.is_symlink():
        raise a.ArchiveError("Unexpected symlink in secondary archive path.")
    lock = root / ".archive-lock"
    lock.mkdir()  # same single-writer lock as archive_canvas; fails if the transfer is running.
    try:
        chosen = select_receipts(root, audit, args.count, args.before)
        print(f"Frozen batch: {len(chosen)} originals | {sum(r['bytes'] for r in chosen)/a.GB:.2f} GB potential recovery.", flush=True)
        local = {}
        def check_mounts():
            if mount_identity(drive) != mount or (second and mount_identity(second) != second_mount):
                raise a.ArchiveError("Backup volume disconnected or changed.")
        for rec in chosen:
            check_mounts()
            print(f"Rehashing offline original: {rec['original_filename']!r}", flush=True)
            copies = [checked_path(root, rec)]
            if secondary_root:
                copies.append(checked_path(secondary_root, rec))
                if copies[0][1][:2] == copies[1][1][:2]:
                    raise a.ArchiveError("The second copy is not independent.")
            local[rec["asset_id"]] = copies
        api, videos, movie, original_key = connect(args.username, Path(args.cookie_directory))
        library = api.photos.private_libraries.get("PrimarySync")
        if library is None or library.zone_id.get("zoneName") != "PrimarySync":
            raise a.ArchiveError("Personal Library zone not confirmed.")
        if args.execute and getattr(library, "indexing_state_ignored", True):
            raise a.ArchiveError("Cloud indexing was bypassed; execution is blocked. Retry when indexing completes.")
        start=time.monotonic()
        wanted={r["asset_id"]:r for r in chosen}
        matches={}
        for n, asset in enumerate(videos, 1):
            if n % 500 == 0:
                check_mounts()
                print(f"Scanned {n:,} cloud records", flush=True)
            ident=str(asset.id)
            if ident not in wanted:
                continue
            if ident in matches:
                raise a.ArchiveError("Duplicate selected cloud ID.")
            mutation=verify_asset(asset,wanted[ident],movie,original_key,args.before)
            matches[ident]=(asset,mutation)
        if set(matches) != set(wanted):
            raise a.ArchiveError("Selected IDs missing from current Personal Library listing. Nothing released.")
        if len({record for _, (record, _) in matches.values()}) != len(matches):
            raise a.ArchiveError("Duplicate cloud mutation record.")
        check_mounts()
        for rec in chosen:
            print(f"MATCH | {rec['bytes']/a.GB:.3f} GB | {rec['original_filename']!r}", flush=True)
        def check_saved(rec):
            check_mounts()
            for path, saved in local[rec["asset_id"]]:
                if identity(path) != saved:
                    raise a.ArchiveError("An offline copy changed after rehashing.")
            asset, mutation=matches[rec["asset_id"]]
            if verify_asset(asset,rec,movie,original_key,args.before)!=mutation:
                raise a.ArchiveError("Cloud record changed.")
            if time.monotonic()-start > MAX_LISTING_AGE:
                raise a.ArchiveError("Cloud listing is stale. Rerun the preview.")
        for rec in chosen:
            check_saved(rec)
        # Local display evidence only; never used as permission for a later request.
        audit.mkdir(mode=0o700, exist_ok=True)
        sync_directory(audit.parent)
        report={"schema":"archive-canvas-release-review/v1","count":len(chosen),
                "bytes":sum(r["bytes"] for r in chosen),"copies":2 if second else 1,
                "time":datetime.now(timezone.utc).isoformat(),
                "indexing_bypassed":bool(getattr(library,"indexing_state_ignored",True))}
        a.write_json(audit/"last-review.json",report)
        sync_directory(audit)
        if not args.execute:
            print(f"PREVIEW: {len(chosen)} exact original identities matched; {len(local[chosen[0]['asset_id']])} offline copy/copies rehashed. No deletion.")
            return 0
        if request_delete is None:
            if importlib.metadata.version("icloudpd") != PINNED:
                raise a.ArchiveError("Unsupported icloudpd version; no mutation attempted.")
            from icloudpd.base import delete_photo
            request_delete=lambda asset: delete_photo(logging.getLogger("archive-release"), library, asset, lambda p: str(p.filename))
        print("WARNING: This removes whole Photos assets from this account and synced devices. It may be permanent immediately.")
        print("Only original video bytes verified, not all Photos metadata, albums or edits.")
        if second:
            print("Confirm the two mounted volumes are on independent physical devices, not merely partitions.")
        else:
            print("SINGLE-COPY RISK: the LaCie may be the only remaining copy.")
        phrase=f"REMOVE {len(chosen)} ORIGINALS " + ("TWO COPIES" if second else "SINGLE COPY")
        if confirm(f"Type exactly {phrase} to proceed, or Enter to cancel: ") != phrase:
            print("Cancelled; no cloud changes.")
            return 1
        # All identities and both mounted media copies are checked again before any mutation.
        for rec in chosen:
            check_saved(rec)
        requested=0
        for rec in chosen:
            check_saved(rec)
            key=audit_key(rec["asset_id"])
            record={"schema":"archive-canvas-release/v1","asset_id":rec["asset_id"],"original_filename":rec["original_filename"],
                    "bytes":rec["bytes"],"sha256":rec["sha256"],"apple_resource_checksum":rec["apple_resource_checksum"],
                    "capture_date":rec["capture_date"],"relative_path":rec["relative_path"],
                    "copies_verified":2 if second else 1,"time":datetime.now(timezone.utc).isoformat()}
            write_once(audit/(key+".attempt.json"),record)
            # No retries. A timeout can mean an operation was applied.
            try:
                check_saved(rec)
                accepted=request_delete(matches[rec["asset_id"]][0])
            except Exception:
                print("Release request outcome unknown. Stopped; inspect iCloud and audit before further removal.")
                return 1
            write_once(audit/(key+".result.json"),{"schema":"archive-canvas-release/v1","asset_id":rec["asset_id"],
                       "request_accepted":accepted is True,"time":datetime.now(timezone.utc).isoformat()})
            if accepted is not True:
                print("Provider did not accept removal. Stopped.")
                return 1
            requested += 1
            print(f"Provider accepted removal request {requested}/{len(chosen)}; quota not measured.",flush=True)
        print(f"{requested} exact removal requests accepted. Verify actual library and iCloud storage in Apple Settings.")
        return 0
    finally:
        try:
            if mount_identity(drive)==mount:
                lock.rmdir()
        except (OSError,a.ArchiveError):
            pass


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--drive",required=True)
    p.add_argument("--username",required=True)
    p.add_argument("--cookie-directory",default=str(Path.home()/".pyicloud"))
    p.add_argument("--count",type=int,default=1,choices=range(1,MAX_BATCH+1))
    p.add_argument("--before",type=date.fromisoformat,required=True)
    copies=p.add_mutually_exclusive_group()
    copies.add_argument("--second-drive")
    copies.add_argument("--allow-single-offline-copy",action="store_true")
    p.add_argument("--execute",action="store_true",help="Explicitly enable removal after rehash, exact ID match and typed confirmation")
    args=p.parse_args()
    if args.execute and not sys.stdin.isatty():
        p.error("Execution requires an interactive terminal.")
    try:
        return release(args)
    except (a.ArchiveError, OSError, ValueError, KeyError, TypeError) as exc:
        print("Stopped:",str(exc) if isinstance(exc,a.ArchiveError) else type(exc).__name__,". Check audit for any prior requests.")
        return 1
    except Exception as exc:
        print("Stopped:",type(exc).__name__,". Check audit for any prior requests.")
        return 1


if __name__=="__main__":
    raise SystemExit(main())
