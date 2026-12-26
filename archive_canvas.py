#!/usr/bin/env python3
"""Archive selected iCloud video originals to a mounted drive. No cloud writes."""
import argparse
import builtins
import csv
import getpass
import hashlib
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

GB = 10**9
CHUNK = 4 * 1024**2
LISTING_MAX_AGE = 20 * 60  # Refresh cached asset URLs during long transfers.


class ArchiveError(RuntimeError):
    """A safe, locally authored error message."""


import threading
import time
from datetime import date
phase = "Starting"
active_progress = None
class TerminalOutput:
    """One-line live status for a TTY; ordinary logs never overwrite history."""
    def __init__(self):
        self.lock = threading.RLock()
        self.live_stream = None
        self.enabled = True
        self.prompting = False

    def interactive(self):
        return (self.enabled and not self.prompting and
                sys.stdout.isatty() and os.environ.get("TERM") != "dumb")

    def clear(self):
        if self.live_stream is not None:
            self.live_stream.write("\r\x1b[2K")
            self.live_stream.flush()
            self.live_stream = None

    def live(self, line):
        with self.lock:
            if self.prompting:
                return
            if not self.interactive():
                builtins.print(line,flush=True)
                return
            self.clear()
            sys.stdout.write("\r\x1b[2K"+line)
            sys.stdout.flush()
            self.live_stream = sys.stdout

    def log(self, *args, **kwargs):
        with self.lock:
            self.clear()
            builtins.print(*args, **kwargs)

    def prompt(self, fn, *args):
        with self.lock:
            self.clear()
            self.prompting = True
        try:
            return fn(*args)
        finally:
            with self.lock:
                self.prompting = False


terminal = TerminalOutput()
print = terminal.log


def heartbeat():
    last = None
    while True:
        time.sleep(15)
        if terminal.prompting:
            continue
        now = phase
        tracker = active_progress
        if tracker is not None:
            tracker.report()
        elif terminal.interactive():
            terminal.live(now)
        elif now != last:
            print(f"  {now}", flush=True)
        last = now


def duration(seconds):
    if seconds is None:
        return "calculating"
    minutes = max(0, int(seconds + 59) // 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours}h {minutes:02d}m" if hours else f"{minutes}m"


def bar(done, total, width=24):
    fraction = min(1, max(0, done / total)) if total else 1
    filled = int(fraction * width)
    return "[" + "█"*filled + "░"*(width-filled) + f"] {fraction:.0%}"


def live_progress_line(x, columns):
    """Fit the dashboard on one physical terminal row, even in a narrow window."""
    width=max(1,columns-1)
    if x["stage"]=="preflight":
        total=x["checking_files_total"]
        if total is None:
            line="Checking existing copies — locating receipts"
        elif total==0:
            line="No existing copies to check"
        elif x["checking_mode"]=="metadata":
            kind="Checking metadata" if not x["phase"].startswith("Local SHA-256") else "Checking changed copy"
            line=f'{kind} {bar(x["checked_files"],total,10)} | {x["checked_files"]}/{total} files'
        else:
            a,b=x["checked_bytes"],x["checking_bytes_total"]
            line=f'Checking existing copies {bar(a,b,10)} | {a/GB:.2f}/{b/GB:.2f} GB | {x["checked_files"]}/{total} files'
        return line[:width]
    a,b=x["archived_bytes"],x["selected_bytes"]
    n=x["current_selection_rank"]
    item_a,item_b=x["current_item_progress_bytes"],x["current_item_bytes"]
    speed=f'{x["effective_bytes_per_second"]*8/1e6:.1f}Mb/s' if x["effective_bytes_per_second"] else "speed —"
    eta="done" if a==b else ("verifying" if not x["estimated_payload_remaining_bytes"] else duration(x["estimated_seconds_remaining"]))
    label="recorded" if x["quick_reused_files"] else "verified"
    new=x["newly_verified_bytes"]/GB
    item=(f' | #{n} {bar(item_a,item_b,10)} {item_a/GB:.2f}/{item_b/GB:.2f}GB' if n is not None else "")
    base=f'Archive {bar(a,b,10)} {a/GB:.2f}/{b/GB:.2f}GB {label}{item} | +{new:.2f}GB | {speed} | ETA {eta}'
    short_item=(f' | #{n} {bar(item_a,item_b,5)}' if n is not None else "")
    compact=f'{bar(a,b,6)} {a/GB:.1f}/{b/GB:.1f}GB{short_item} | +{new:.1f}GB | {speed} | ETA {eta}'
    tiny_item=(f' | #{n} {item_a/item_b:.0%}' if n is not None and item_b else "")
    tiny=f'{bar(a,b,5)} {a/GB:.1f}/{b/GB:.0f}GB{tiny_item} | {speed} | ETA {eta}'
    line=next((v for v in (base,compact,tiny) if len(v)<=width),tiny)
    # Show the phase when there is room; for a retry/check prioritize that over ETA.
    phase_text=x["phase"]
    if phase_text.startswith(("Checking","Local SHA-256","Waiting","Connecting","Locating","Scanning","Comparing")):
        state=phase_text.split(" ",1)[0]
        if len(line)+len(state)+3>width:
            line=f'{bar(a,b,5)} {a/GB:.1f}/{b/GB:.0f}GB{tiny_item} | {state}'
    if len(line)+3 < width:
        line += " | "+phase_text
    return line[:width]


class SessionProgress:
    """In-memory counters. Receipts remain the authoritative persistent record."""
    def __init__(self, selected, clock=time.monotonic, json_progress=False):
        self.sizes = {r["Asset ID"]: r["Bytes"] for r in selected}
        self.total = sum(self.sizes.values())
        self.clock = clock
        self.started = clock()
        self.first_network = None
        self.received = 0
        self.written = 0
        self.verified = {}
        self.quick_reused = set()
        self.baseline = None
        self.check_total = None
        self.quick_check = False
        self.check_bytes = 0
        self.checked_bytes = 0
        self.checked_files = 0
        self.check_offset = 0
        self.partial = {}
        self.initial_partial = 0
        self.current = None
        self.rank = None
        self.offset = 0
        self.status = "Checking archive"
        self.json_progress = json_progress
        self.lock = threading.RLock()

    def start_check(self, rows, quick=False):
        with self.lock:
            self.quick_check = quick
            self.check_total = len(rows)
            self.check_bytes = sum(row["Bytes"] for row in rows)

    def check_position(self, offset):
        with self.lock:
            self.check_offset = offset

    def checked(self, size):
        with self.lock:
            self.checked_files += 1
            self.checked_bytes += size
            self.check_offset = 0

    def accept(self, key, source_matched, metadata_only=False):
        with self.lock:
            self.verified[key] = bool(source_matched)
            if metadata_only:
                self.quick_reused.add(key)
            else:
                self.quick_reused.discard(key)
            self.partial.pop(key, None)

    def prepare(self, partial):
        with self.lock:
            self.partial = {k: min(self.sizes[k], max(0, n)) for k,n in partial.items()
                            if k in self.sizes and k not in self.verified}
            if self.baseline is None:
                self.baseline = set(self.verified)
                self.initial_partial = sum(self.partial.values())
            self.current = self.rank = None
            self.offset = 0
            self.status = "Locating next original"

    def begin(self, key, rank):
        with self.lock:
            self.current = key
            self.rank = rank
            self.offset = self.partial.get(key, 0)
            self.status = "Transferring"

    def position(self, offset):
        with self.lock:
            if self.current is not None:
                self.offset = min(self.sizes[self.current], max(0, offset))
                if self.current not in self.verified:
                    self.partial[self.current] = self.offset

    def network(self, count, *, written=False):
        with self.lock:
            if self.first_network is None:
                self.first_network = self.clock()
            self.received += count
            if written:
                self.written += count

    def finish_item(self):
        with self.lock:
            self.current = None
            self.rank = None
            self.offset = 0
            self.status = "Locating next original"

    def snapshot(self):
        with self.lock:
            now = self.clock()
            elapsed = max(0, now - self.started)
            if self.baseline is None:
                # Until all existing copies are checked, archive totals are unknown.
                return dict(stage="preflight", status=self.status, phase=phase, elapsed_seconds=elapsed,
                            checking_files_total=self.check_total, checking_mode="metadata" if self.quick_check else "sha256",
                            checked_files=self.checked_files, checking_bytes_total=self.check_bytes,
                            checked_bytes=self.checked_bytes+self.check_offset)
            completed = sum(self.sizes[k] for k in self.verified)
            quick_bytes = sum(self.sizes[k] for k in self.quick_reused)
            matched = sum(self.sizes[k] for k,v in self.verified.items() if v and k not in self.quick_reused)
            historical_matched = sum(self.sizes[k] for k,v in self.verified.items() if v)
            baseline = self.baseline if self.baseline is not None else set(self.verified)
            reused = sum(self.sizes[k] for k in baseline)
            staged = sum(v for k,v in self.partial.items() if k not in self.verified)
            remaining = max(0, self.total-completed-staged)
            network_seconds = 0 if self.first_network is None else now-self.first_network
            rate = self.received/network_seconds if network_seconds >= 5 and self.received else None
            eta = remaining/rate if rate and remaining else None
            # A full staged item still needs read-back and a receipt.
            return dict(stage="transfer", status=self.status, phase=phase, elapsed_seconds=elapsed, selected_bytes=self.total,
                        selected_files=len(self.sizes), archived_bytes=completed, archived_files=len(self.verified),
                        verified_bytes=completed-quick_bytes,
                        verified_files=len(self.verified)-len(self.quick_reused), source_matched_bytes=matched,
                        historical_source_matched_bytes=historical_matched,
                        quick_reused_bytes=quick_bytes, quick_reused_files=len(self.quick_reused),
                        reused_verified_bytes=reused-quick_bytes, newly_verified_bytes=completed-reused,
                        staged_bytes=staged, initial_partial_bytes=self.initial_partial,
                        session_received_bytes=self.received, session_written_bytes=self.written,
                        estimated_payload_remaining_bytes=remaining,
                        effective_bytes_per_second=rate, estimated_seconds_remaining=eta,
                        current_selection_rank=self.rank, current_item_bytes=self.sizes.get(self.current,0),
                        current_item_progress_bytes=self.offset,
                        cloud_bytes_removed_by_tool=0,
                        potential_reclaim_bytes=completed-quick_bytes, potential_reclaim_after_full_verify_bytes=completed)

    def report(self):
        x = self.snapshot()
        if terminal.prompting:
            return
        if not self.json_progress and terminal.interactive() and x["status"] not in ("Complete","Stopped"):
            terminal.live(live_progress_line(x,shutil.get_terminal_size((100,24)).columns))
            return
        if x["stage"] == "preflight":
            label = "Existing-copy check stopped" if x["status"] == "Stopped" else "Checking existing copies on drive"
            total = x["checking_files_total"]
            if total is None:
                print(f"  {label} — locating receipts…", flush=True)
            elif total == 0:
                print("  No existing copies to check.",flush=True)
            elif x["checking_mode"] == "metadata":
                print(f'  Quick receipt check {bar(x["checked_files"],total)} | {x["checked_files"]}/{total} files; changed metadata triggers full verification.',flush=True)
            else:
                a,b = x["checked_bytes"],x["checking_bytes_total"]
                print(f'  {label} {bar(a,b)} | {a/GB:.2f}/{b/GB:.2f} GB | {x["checked_files"]}/{total} files', flush=True)
        else:
            done,total = x["archived_bytes"],x["selected_bytes"]
            speed = (f'{x["effective_bytes_per_second"]*8/1e6:.1f} Mbps'
                     if x["effective_bytes_per_second"] else "measuring speed")
            eta = ("complete" if done==total else
                   "verifying" if not x["estimated_payload_remaining_bytes"] else
                   duration(x["estimated_seconds_remaining"]))
            label = "recorded" if x["quick_reused_files"] else "verified"
            print(f'  Archive {bar(done,total)} | {done/GB:.2f}/{total/GB:.2f} GB {label} | {x["archived_files"]}/{x["selected_files"]} files',flush=True)
            if x["quick_reused_files"]:
                print(f'  Previously archived, metadata only: {x["quick_reused_bytes"]/GB:.2f} GB | Fully checked this run: {x["verified_bytes"]/GB:.2f} GB',flush=True)
            if x["current_selection_rank"] is not None:
                a,b=x["current_item_progress_bytes"],x["current_item_bytes"]
                print(f'  Current #{x["current_selection_rank"]} {bar(a,b)} | {a/GB:.3f}/{b/GB:.3f} GB | {x["phase"]}',flush=True)
            elif done!=total:
                print(f'  {x["phase"]}',flush=True)
            print(f'  Session +{x["newly_verified_bytes"]/GB:.2f} GB verified | {speed} | ETA ~{eta}', flush=True)
            if x["status"] in ("Complete","Stopped"):
                print(f'  Reused {x["reused_verified_bytes"]/GB:.2f} GB | Source matched {x["source_matched_bytes"]/GB:.2f} GB | Potential recovery after full verification {done/GB:.2f} GB (conditional); iCloud unchanged.',flush=True)
        if self.json_progress:
            print("PROGRESS_JSON "+json.dumps(x,separators=(",",":")),flush=True)


def sha256_file(path, on_progress=None):
    global phase
    length = path.stat().st_size
    phase = "Checking local SHA-256"
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            h.update(block)
            phase = f"Local SHA-256 {f.tell()/GB:.3f}/{length/GB:.3f} GB"
            if on_progress is not None:
                on_progress(f.tell())
    return h.hexdigest()


def safe_name(name):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")
    return name or "unnamed"


def spreadsheet_cell(value):
    value = str(value)
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value


def unescape_cell(value):
    return value[1:] if value[:1] == "'" and value[1:].lstrip().startswith(("=", "+", "-", "@")) else value


def previous_year(day):
    try: return day.replace(year=day.year-1)
    except ValueError: return day.replace(year=day.year-1,day=28)

def read_inventory(path, count, category=None, before=None, target=None):
    rows = {}
    with path.open(newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            ident = unescape_cell(row["Asset ID"])
            size = int(row["Bytes"])
            if not ident or size <= 0 or ident in rows:
                continue
            row["Asset ID"] = ident
            row["Original filename"] = unescape_cell(row["Original filename"])
            row["Bytes"] = size
            row["Category"] = classify(row)
            rows[ident] = row
    ordered = sorted(rows.values(), key=lambda r: (-r["Bytes"], r["Original filename"], r["Asset ID"]))
    if category:
        ordered = [r for r in ordered if r["Category"].casefold() == category.casefold()]
    if before:
        eligible=[]
        unknown=0
        for row in ordered:
            try: day=datetime.fromisoformat(row["Capture date"].strip()).date()
            except (KeyError,ValueError,AttributeError):
                unknown+=1
                continue
            if day < before: eligible.append(row)
        print(f"Capture date before {before} | {len(eligible):,} eligible | {len(ordered)-len(eligible)-unknown:,} recent | {unknown:,} undated excluded",flush=True)
        ordered=eligible
    if target is not None:
        amount=0
        for n,row in enumerate(ordered,1):
            amount+=row["Bytes"]
            if amount>=target*GB: return ordered[:n]
        raise ArchiveError(f"Only {amount/GB:.2f} GB eligible. Choose a smaller target or --count {len(ordered)}.")
    if len(ordered)<count:
        raise ArchiveError(f"Only {len(ordered)} eligible. Reduce --count.")
    return ordered[:count]


def classify(row):
    name = row["Original filename"].lower()
    tags = (row.get("Drone clue", "") + " " + row.get("Album", "")).lower()
    if "dji" in name or "drone" in tags or "dji album" in tags:
        return "Drone"
    if "insta360" in name or "insta360" in tags:
        return "360 Camera"
    if "gopro" in name or "gopro" in tags:
        return "Action Camera"
    if "screen recording" in name or "screen recording" in tags:
        return "Screen Recording"
    return "Video"


def key_for(row):
    return hashlib.sha256(row["Asset ID"].encode()).hexdigest()


def relative_path(row):
    capture = row.get("Capture date", "")
    try:
        dt = datetime.fromisoformat(capture)
        parts = [f"{dt.year:04}", f"{dt.month:02}", f"{dt.day:02}"]
    except ValueError:
        parts = ["Unknown Date"]
    name = safe_name(row["Original filename"])
    stem, suffix = os.path.splitext(name)
    stem = stem.encode("utf-8")[:150].decode("utf-8", errors="ignore").rstrip(" .") or "unnamed"
    suffix = suffix[:15]
    unique = key_for(row)[:16]
    return Path("Media", *parts, row["Category"], f"{stem}__{unique}{suffix}")


def check_drive(drive):
    if not drive.is_dir() or not os.path.ismount(drive):
        raise ArchiveError(f"Drive is not mounted: {drive}")


def within(root, relative):
    path = root / relative
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError("Archive path escapes the archive folder.")
    return path


def write_json(path, obj):
    # Used only for the tool's own metadata files. Publish via atomic rename.
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def receipt_path(root, row):
    return root / "Catalogue" / "Receipts" / (key_for(row) + ".json")


def verify_receipt(root, rec, rehash=True, on_progress=None):
    path = within(root, Path(rec["relative_path"]))
    if not path.is_file() or path.stat().st_size != rec["bytes"]:
        raise ValueError("Archived file missing or size differs.")
    if rehash and sha256_file(path,on_progress) != rec["sha256"]:
        raise ValueError("SHA-256 differs from archive receipt.")
    return path


def connect(username, cookies):
    from pyicloud_ipd.base import PyiCloudService
    from pyicloud_ipd.item_type import AssetItemType
    from pyicloud_ipd.version_size import AssetVersionSize
    print("Connecting using your saved iCloud session...", flush=True)
    api = PyiCloudService("com", username,
        lambda: terminal.prompt(getpass.getpass,"Apple Account password (local only, if needed): "),
        cookie_directory=str(cookies), ignore_indexing_state=True)
    if api.requires_2fa or api.requires_2sa:
        raise ArchiveError("Session requires verification. Reauthenticate with icloudpd first.")
    library = api.photos.private_libraries.get("PrimarySync")
    if library is None:
        raise ArchiveError("PrimarySync library is unavailable.")
    print("Checking indexing. This can take around a minute.", flush=True)
    library.ensure_indexing_checked()
    return api, library.albums["Videos"], AssetItemType.MOVIE, AssetVersionSize.ORIGINAL


def response_end(response, offset, total):
    if response.status_code in (403,410): raise Retryable("Refresh original URL")
    if response.status_code in (408, 429, 500, 502, 503, 504):
        raise Retryable("Temporary server error")
    if response.status_code == 200 and offset == 0:
        return total - 1
    if response.status_code != 206:
        raise ArchiveError(f"Unexpected HTTP status {response.status_code}; partial kept.")
    value = response.headers.get("Content-Range", "")
    match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", value)
    if not match:
        raise ArchiveError("Missing or invalid Content-Range; partial kept.")
    start, end, reported_total = map(int, match.groups())
    if start != offset or reported_total != total or not start <= end < total:
        raise ArchiveError("Response range does not match requested original; partial kept.")
    return end


import tempfile
try:
    import requests
except ImportError:
    requests = None

class Retryable(Exception):
    pass

def transient_errors():
    if requests is None: return (Retryable, TimeoutError, ConnectionError)
    e = requests.exceptions
    return (Retryable, TimeoutError, ConnectionError, e.Timeout, e.ConnectionError, e.ChunkedEncodingError)

def cloud_exception_is(exc, *names):
    # No dependency import needed for preview, local verify or offline tests.
    return any(c.__name__ in names
               and c.__module__.split(".")[0] in ("pyicloud_ipd", "pyicloud")
               for c in type(exc).__mro__)


def network_error(exc):
    return ((isinstance(exc, transient_errors()) and not isinstance(exc, Retryable)) or
            cloud_exception_is(exc, "PyiCloudConnectionErrorException", "PyiCloudConnectionException"))


def retryable_error(exc):
    # Never retry a TLS verification failure, including an explicitly chained error.
    seen = set()
    pending = [exc]
    while pending:
        cause = pending.pop()
        if cause is None or id(cause) in seen:
            continue
        seen.add(id(cause))
        if requests and isinstance(cause, requests.exceptions.SSLError):
            return False
        pending.extend((cause.__cause__, cause.__context__))
    return isinstance(exc, Retryable) or network_error(exc) or cloud_exception_is(exc, "PyiCloudAPIResponseException")


def retry(operation, drive, completed_count=lambda:0, network_retry_hours=0):
    """Recover transient failures; optionally wait longer for network-only outages."""
    global phase
    device = drive.stat().st_dev
    attempts = 0
    last_completed = completed_count()
    first_failure = None
    while True:
        check_drive(drive)
        if drive.stat().st_dev != device:
            raise ArchiveError("Drive changed. Check the mount before restarting.")
        try:
            return operation()
        except Exception as exc:
            if not retryable_error(exc):
                raise
            # A successful file resets the retry budget for the next file.
            current_completed = completed_count()
            if current_completed > last_completed:
                attempts = 0
                first_failure = None
                last_completed = current_completed
            now = time.monotonic()
            if first_failure is None:
                first_failure = now
            label = type(exc).__name__
            # Explicit opt-in extends network recovery, not arbitrary API refusals.
            extended = bool(network_retry_hours and network_error(exc))
            remaining_wait = network_retry_hours * 3600 - (now-first_failure)
            if (extended and remaining_wait <= 0) or (not extended and attempts >= 6):
                raise ArchiveError(f"Repeated cloud/network failure ({label}). Check connection or iCloud session and rerun.") from None
            wait = min(300,10*2**min(attempts,5))
            if extended:
                wait = min(wait,remaining_wait)
            attempts += 1
            limit = f" (up to {network_retry_hours:g}h network recovery)" if extended else "/6"
            print(f"{label}: refreshing iCloud connection and asset URLs. Retry {attempts}{limit} in {wait:.0f}s; completed files and partials kept.",flush=True)
            phase=f"Waiting {wait:.0f}s before retry"
            time.sleep(wait)


def compare_cloud(asset,api,original,size,digest,progress=None):
    global phase
    print("Checking previously saved bytes against a fresh iCloud original stream.",flush=True)
    phase="Comparing original with saved bytes"
    h = hashlib.sha256()
    offset = 0
    while offset < size:
        with asset.download(api.session,original.url,start=offset) as response:
            end = response_end(response,offset,size)
            for block in response.iter_content(chunk_size=CHUNK):
                offset += len(block)
                if progress: progress.network(len(block))
                phase=f"Source comparison {offset/GB:.3f}/{size/GB:.3f} GB"
                if offset > end+1:
                    raise ArchiveError("Excess source bytes.")
                h.update(block)
            if offset != end+1:
                raise Retryable("Incomplete source check")
    if h.hexdigest() != digest:
        raise ArchiveError("Original and backup differ. Files preserved for inspection.")

def offer(root,drive,rows):
    print("Third copy? 1 Separate physical drive (recommended offline) | 2 Dropbox or Google Drive synced folder (off-site) | Enter Skip")
    choice=terminal.prompt(input,"> ").strip()
    if choice not in ("1","2"):
        return
    if choice=="2":
        print("Check provider quota, local space and upload allowance. This checks local files only. Confirm remote sync separately.")
    raw=terminal.prompt(input,"Existing destination folder path (blank cancels): ").strip()
    if not raw: return
    folder=Path(raw).expanduser().resolve(strict=True)
    if not folder.is_dir() or folder.stat().st_dev==drive.stat().st_dev:
        raise ArchiveError("Choose a folder on a different volume.")
    records=[read_json(receipt_path(root,r)) for r in rows]
    if shutil.disk_usage(folder).free < sum(r["bytes"] for r in records)+100*1024**2:
        raise ArchiveError("Insufficient local space for this extra copy.")
    dest=Path(tempfile.mkdtemp(prefix="Archive-copy-",dir=folder))
    print(f"New backup folder: {dest}",flush=True)
    for i,(row,rec) in enumerate(zip(rows,records),1):
        check_drive(drive)
        if not dest.is_dir(): raise ArchiveError("Backup folder disconnected.")
        src=verify_receipt(root,rec,rehash=False)
        out=within(dest,Path(rec["relative_path"]))
        out.parent.mkdir(parents=True,exist_ok=True)
        with src.open("rb") as f,out.open("xb") as g:
            shutil.copyfileobj(f,g,CHUNK)
            g.flush()
            os.fsync(g.fileno())
        verify_receipt(dest,rec)
        write_json(receipt_path(dest,row),rec)
        print(f"Extra local copy verified {i}/{len(rows)}",flush=True)
    catalogue(dest)
    print("Extra local copy complete. Confirm any cloud upload independently.")

def archive_one(root, drive, row, asset, api, original_key, progress=None):
    check_drive(drive)
    global phase
    original = asset.versions.get(original_key)
    size = row["Bytes"]
    if original is None or not original.url or int(original.size) != size:
        raise ArchiveError("Original version is unavailable or changed since scan.")
    checksum = str(original.checksum or "")
    if not checksum:
        raise ArchiveError("Original identity checksum unavailable.")
    relative = relative_path(row)
    final = within(root, relative)
    receipt = receipt_path(root, row)
    key = key_for(row)
    staging = root / "Catalogue" / "In Progress"
    staging.mkdir(parents=True, exist_ok=True)
    part = staging / (key + ".part")
    state_file = staging / (key + ".json")
    identity = {"asset_id": row["Asset ID"], "bytes": size,
                "apple_resource_checksum": checksum, "relative_path": relative.as_posix()}
    if not receipt.exists() and state_file.exists():
        state = read_json(state_file)
        if any(state.get(k) != v for k, v in identity.items()):
            raise ArchiveError("Previously saved partial has different identity; left untouched.")
    elif not receipt.exists():
        if part.exists() or final.exists():
            raise ArchiveError("Existing untracked file; refusing to overwrite.")
        state = identity.copy()
        write_json(state_file, state)
    if receipt.exists():
        old = read_json(receipt)
        if any(old.get(k) != v for k,v in identity.items()):
            raise ArchiveError("Original identity changed.")
        verify_receipt(root,old)
        compare_cloud(asset,api,original,size,old["sha256"],progress)
        old["source_sha256"] = old["sha256"]
        old["local_mtime_ns"] = final.stat().st_mtime_ns
        write_json(receipt,old)
        return old
    if final.exists():
        if part.exists() or "sha256" not in state:
            raise ArchiveError("Existing final file has no completed staging record; refusing overwrite.")
        if final.stat().st_size != size or sha256_file(final) != state["sha256"]:
            raise ArchiveError("Existing final file fails staging verification.")
        digest = state["sha256"]
        compare_cloud(asset,api,original,size,digest,progress)
    else:
        if not part.exists():
            with part.open("xb"):
                pass
        offset = part.stat().st_size
        if progress: progress.position(offset)
        if offset > size:
            raise ArchiveError("Partial exceeds the original size; left untouched.")
        if shutil.disk_usage(drive).free < size - offset + 100 * 1024**2:
            raise ArchiveError("Not enough free space on the archive drive.")
        # If resuming, keep the known original and calculate the prefix hash.
        h = hashlib.sha256()
        phase="Checking partial file before resume"
        with part.open("rb") as f:
            for block in iter(lambda: f.read(CHUNK), b""):
                h.update(block)
        if offset and (state.get("checkpoint") != [offset,h.hexdigest()]):
            state["prefix_recheck"] = True
            write_json(state_file,state)
        if offset:
            print(f"  Resuming at {offset/GB:.3f} / {size/GB:.3f} GB", flush=True)
        phase=f"Downloading from {offset/GB:.3f} GB"
        last_report = offset
        while offset < size:
            check_drive(drive)
            with asset.download(api.session, original.url, start=offset) as response:
                end = response_end(response, offset, size)
                with part.open("ab") as f:
                    try:
                        for block in response.iter_content(chunk_size=CHUNK):
                            if not block:
                                continue
                            if offset + len(block) > end + 1:
                                raise ArchiveError("Server returned excess bytes; partial kept.")
                            if f.write(block) != len(block):
                                raise ArchiveError("Short disk write")
                            h.update(block)
                            offset += len(block)
                            if progress:
                                progress.network(len(block),written=True)
                                progress.position(offset)
                            phase=f"Downloading {offset/GB:.3f}/{size/GB:.3f} GB"
                            if offset - last_report >= 64 * 1024**2 or offset == size:
                                if progress is None:
                                    print(f"  {offset/GB:.3f} / {size/GB:.3f} GB ({100*offset/size:.0f}%)", flush=True)
                                last_report = offset
                                f.flush()
                                os.fsync(f.fileno())
                                state["checkpoint"] = [offset,h.hexdigest()]
                                write_json(state_file,state)
                        f.flush()
                        os.fsync(f.fileno())
                    except Exception as exc:
                        if not retryable_error(exc):
                            raise
                        f.flush()
                        os.fsync(f.fileno())
                        state["checkpoint"] = [offset,h.hexdigest()]
                        write_json(state_file,state)
                        raise
                if offset != end + 1:
                    raise Retryable("Short response")
        digest = h.hexdigest()
        if part.stat().st_size != size or sha256_file(part) != digest:
            raise ArchiveError("Local read-back verification failed; partial kept.")
        if state.get("prefix_recheck"):
            compare_cloud(asset,api,original,size,digest,progress)
        state["sha256"] = digest
        write_json(state_file, state)
        check_drive(drive)
        final.parent.mkdir(parents=True, exist_ok=True)
        if final.exists():
            raise ArchiveError("Destination already exists; refusing overwrite.")
        part.rename(final)
    # Changing file-system mtime does not alter the original media bytes.
    try:
        capture = datetime.fromisoformat(row.get("Capture date", ""))
        t = capture.timestamp()
        os.utime(final, (t, t))
    except (ValueError, OSError, OverflowError):
        pass
    rec = {**identity, "source_sha256": digest, "sha256": digest, "original_filename": row["Original filename"],
           "capture_date": row.get("Capture date", ""), "category": row["Category"],
           "albums": row.get("Album", ""), "archived_utc": datetime.now(timezone.utc).isoformat(),
           "local_mtime_ns": final.stat().st_mtime_ns, "schema_version": 1}
    if receipt.exists():
        raise ArchiveError("Receipt already exists; refusing overwrite.")
    write_json(receipt, rec)
    # Only remove this tool's temporary state, never an archived original.
    state_file.unlink(missing_ok=True)
    return rec


def receipts(root):
    return [read_json(p) for p in sorted((root / "Catalogue" / "Receipts").glob("*.json"))]


def archive_status(root, selected=None):
    """Read only completed receipts and file metadata; safe alongside a download."""
    items=receipts(root)
    selected_ids={r["Asset ID"]:r["Bytes"] for r in selected} if selected is not None else None
    checked,partial_bytes,partial_count,invalid=0,0,0,0
    historical_match=0
    keys=set()
    details=[]
    for rec in items:
        if selected_ids is not None and rec["asset_id"] not in selected_ids:
            continue
        if rec["asset_id"] in keys or (selected_ids is not None and selected_ids[rec["asset_id"]]!=rec["bytes"]):
            invalid+=1
            continue
        keys.add(rec["asset_id"])
        try:
            verify_receipt(root,rec,rehash=False)
        except (ValueError,OSError,KeyError):
            invalid+=1
            continue
        checked+=rec["bytes"]
        historical_match+=rec["bytes"] if rec.get("source_sha256")==rec.get("sha256") and rec.get("sha256") else 0
        details.append(rec)
    selected_keys={key_for(r) for r in selected} if selected is not None else None
    for path in (root/"Catalogue"/"In Progress").glob("*.part"):
        if selected_keys is not None and path.stem not in selected_keys:
            continue
        try: partial_bytes+=path.stat().st_size;partial_count+=1
        except FileNotFoundError: pass
    goal=sum(r["Bytes"] for r in selected) if selected is not None else None
    print(f"Recorded completed originals: {len(details):,} | {checked/GB:.2f} GB (metadata/size check only).")
    if goal:
        print(f"Selection progress: {checked/GB:.2f}/{goal/GB:.2f} GB ({100*checked/goal:.1f}%) | {len(details)}/{len(selected)} files.")
    print(f"Historical matching source receipts: {historical_match/GB:.2f} GB.")
    print(f"Partials: {partial_count} | {partial_bytes/GB:.2f} GB; excluded from completed total. Invalid/duplicate receipts: {invalid}.")
    print("Largest recorded originals (not yet rehashed for removal):")
    for rec in sorted(details,key=lambda r:-r["bytes"])[:5]:
        print(f'{rec["bytes"]/GB:.3f} GB | {rec.get("capture_date","")[:10]} | {rec.get("original_filename","")}')
    print("Source deletion not measured or performed. Run release-review before considering removal.")
    return int(bool(invalid))


def release_review(root, count, before=None):
    """Read back a small, largest-first batch of source-matched originals."""
    items=[]
    for rec in receipts(root):
        if not rec.get("sha256") or rec.get("source_sha256")!=rec["sha256"]:
            continue
        if before is not None:
            try:
                if datetime.fromisoformat(rec["capture_date"]).date()>=before: continue
            except (KeyError,ValueError,TypeError): continue
        items.append(rec)
    items.sort(key=lambda r:(-r["bytes"],r["asset_id"]))
    total=errors=0
    successes=[]
    seen=set()
    for rec in items:
        if len(successes)>=count: break
        if rec["asset_id"] in seen: continue
        seen.add(rec["asset_id"])
        print(f'Checking {rec["bytes"]/GB:.3f} GB | {rec.get("original_filename","")}',flush=True)
        try:
            path=verify_receipt(root,rec)
        except (ValueError,OSError,KeyError):
            errors+=1
            print("FAILED — not a deletion candidate.",flush=True)
            continue
        total+=rec["bytes"]
        successes.append(rec)
        print(f'PASS | {rec["bytes"]/GB:.3f} GB | {rec.get("capture_date","")} | {rec["original_filename"]}',flush=True)
        print(f'  Local file: {path}',flush=True)
    print(f"Review batch: {len(successes)} freshly rehashed, previously source-matched originals | {total/GB:.2f} GB potential recovery | {errors} failures.")
    print("Only one local copy checked. No current cloud identity check or deletion performed.")
    print("Confirm exact source filename, capture date, and content in Personal Library before manual removal. Do not remove partials, unmatched files, or unrelated Recently Deleted items.")
    return int(bool(errors or not successes))


def cloud_release_preflight(root, drive, username, cookies, count, before):
    """Read-only reconciliation of the exact archived original IDs in Personal Library.

    A successful result is not permission to remove the asset. In particular,
    receipts cover an original video resource, not all Photos edits/metadata.
    No provider mutation methods are called.
    """
    global phase
    check_drive(drive)
    mount_stat = drive.stat()
    device = (mount_stat.st_dev, mount_stat.st_ino)
    def check_mount():
        check_drive(drive)
        current = drive.stat()
        if (current.st_dev, current.st_ino) != device:
            raise ArchiveError("Archive drive changed during preflight.")
    candidates = []
    all_ids = set()
    for rec in receipts(root):
        ident = rec.get("asset_id")
        if not isinstance(ident, str) or not ident:
            continue
        if ident in all_ids:
            raise ArchiveError("Duplicate archive receipt ID; resolve before preflight.")
        all_ids.add(ident)
        digest = rec.get("sha256")
        checksum = rec.get("apple_resource_checksum")
        size = rec.get("bytes")
        if (not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                or rec.get("source_sha256") != digest or not isinstance(checksum, str) or not checksum
                or type(size) is not int or size <= 0):
            continue
        try:
            captured = datetime.fromisoformat(rec["capture_date"])
            if captured.tzinfo is None or captured.date() >= before:
                continue
        except (ValueError, KeyError, TypeError):
            continue
        candidates.append(rec)
    candidates.sort(key=lambda r: (-r["bytes"], r["asset_id"]))
    chosen = candidates[:count]
    if not chosen:
        print("No eligible original receipts. No cloud changes.")
        return 1
    print(f"Frozen preview: {len(chosen)} of {count} requested videos; {sum(r['bytes'] for r in chosen)/GB:.2f} GB.")
    locally_ok = {}
    local_signatures = {}
    def signature(path):
        st = path.stat()
        return (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
    for rec in chosen:
        check_mount()
        phase = "Rehashing archived original"
        try:
            path = verify_receipt(root, rec, rehash=False)
            saved = signature(path)
            verify_receipt(root, rec)
            if signature(path) != saved:
                raise ValueError("Original changed during rehash.")
            local_signatures[rec["asset_id"]] = saved
        except (OSError, ValueError, KeyError):
            print(f"BLOCKED | local hash/size mismatch | {rec.get('original_filename', '')!r}")
            continue
        locally_ok[rec["asset_id"]] = rec
    if not locally_ok:
        print("No local originals passed. No cloud changes.")
        return 1
    phase = "Matching IDs in iCloud Personal Library"
    _, videos, movie, original_key = connect(username, cookies)
    matches = {}
    for n, asset in enumerate(videos, 1):
        if n % 500 == 0:
            check_mount()
            print(f"Scanned {n:,} cloud records; matching original identities only.", flush=True)
        ident = str(asset.id)
        rec = locally_ok.get(ident)
        if rec is None:
            continue
        if ident in matches:
            matches[ident] = "duplicate cloud ID"
            continue
        try:
            original = asset.versions.get(original_key)
            captured = datetime.fromisoformat(rec["capture_date"])
            current = asset.created
            if asset.item_type != movie:
                reason = "not a video"
            elif not asset.has_asset_date or current.tzinfo is None or current.date() >= before or current != captured:
                reason = "capture date changed or protected"
            elif str(asset.filename) != rec.get("original_filename"):
                reason = "filename changed"
            elif (original is None or int(original.size) != rec["bytes"]
                  or str(original.checksum or "") != rec["apple_resource_checksum"]):
                reason = "original resource size or checksum changed"
            else:
                reason = ""
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
            reason = "cloud original metadata unavailable"
        matches[ident] = reason
    check_mount()
    total = matched = 0
    for rec in chosen:
        ident = rec["asset_id"]
        reason = "local verification failed" if ident not in locally_ok else matches.get(ident, "not seen in current listing")
        if reason:
            print(f"BLOCKED | {reason} | {rec.get('original_filename', '')!r}")
            continue
        # Recheck the local file metadata and mount after network activity.
        try:
            check_mount()
            path = verify_receipt(root, rec, rehash=False)
            if signature(path) != local_signatures[ident]:
                raise ValueError("Original changed after rehash.")
        except (OSError, ValueError, KeyError):
            print(f"BLOCKED | local file disappeared or changed metadata | {rec.get('original_filename', '')!r}")
            continue
        matched += 1
        total += rec["bytes"]
        print(f"MATCH | {rec['bytes']/GB:.3f} GB | {rec['original_filename']!r}")
    print(f"Cloud preflight: {matched}/{len(chosen)} original identities matched; {total/GB:.2f} GB potential recovery; {len(chosen)-matched} blocked.")
    print("Read-only: original resource metadata matched, not a new cloud content hash. Indexing can be incomplete.")
    print("Only one local copy checked; Photos edits, additional resources, and library metadata are not verified. No removal authorised or performed.")
    return int(matched != count)


def catalogue(root):
    items = sorted(receipts(root), key=lambda r: (r["capture_date"], r["category"], r["original_filename"]))
    target = root / "Catalogue" / "Archive Catalogue.csv"
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    fields = ["capture_date", "category", "original_filename", "relative_path", "bytes",
              "sha256", "source_sha256", "asset_id", "albums", "archived_utc", "apple_resource_checksum"]
    with tmp.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for rec in items:
            writer.writerow({k: spreadsheet_cell(rec.get(k, "")) for k in fields})
    os.replace(tmp, target)
    # Standalone search page, no network access or dependencies.
    data = json.dumps(items, ensure_ascii=True).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    page = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Media Archive</title><style>
body{max-width:1200px;margin:32px auto;padding:0 18px;font:15px system-ui;color:#222;background:#fafafa}
h1{font-size:28px}input,select{padding:10px;border:1px solid #aaa;border-radius:6px;background:white}
.controls{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0}table{width:100%;border-collapse:collapse;table-layout:fixed}
th,td{text-align:left;border-bottom:1px solid #ddd;padding:10px;overflow-wrap:anywhere}th:first-child{width:16%}th:nth-child(2){width:15%}th:last-child{width:14%}
a{color:#1259a5}small{color:#666}button{padding:8px 14px;margin:12px} @media(max-width:650px){body{font-size:12px}th,td{padding:6px}}
</style><h1>Media Archive</h1><small>Offline catalogue · Original files on this drive</small>
<div class="controls"><input id="q" placeholder="Search filename, album or date" size="30">
<select id="year"><option value="">All years</option></select><select id="category"><option value="">All categories</option></select></div>
<p id="archive-total"></p><p id="summary"></p><table><thead><tr><th>Date</th><th>Category</th><th>Original filename</th><th>Size</th></tr></thead><tbody id="rows"></tbody></table>
<button id="prev">Previous</button><span id="page"></span><button id="next">Next</button>
<script>const data=DATA_PLACEHOLDER;const el=id=>document.getElementById(id);
el("archive-total").textContent="Recorded archive: "+(data.reduce((s,r)=>s+r.bytes,0)/1e9).toFixed(2)+" GB · "+data.length.toLocaleString()+" originals · possible recovery after independent backup and source removal; this tool never removes iCloud files.";
const add=(id,values)=>{for(const value of [...new Set(values)].sort()){const o=document.createElement('option');o.value=value;o.textContent=value;el(id).append(o)}};
add('year',data.map(x=>x.capture_date.slice(0,4)||'Unknown'));add('category',data.map(x=>x.category));
let pg=0,filtered=[];const limit=100;
function render(){const term=el('q').value.toLowerCase();filtered=data.filter(x=>(!el('year').value||(x.capture_date.slice(0,4)||'Unknown')===el('year').value)&&(!el('category').value||x.category===el('category').value)&&[x.original_filename,x.albums,x.capture_date,x.category].join(' ').toLowerCase().includes(term));pg=Math.min(pg,Math.max(0,Math.ceil(filtered.length/limit)-1));el('summary').textContent=filtered.length.toLocaleString()+' results · '+(filtered.reduce((s,r)=>s+r.bytes,0)/1e9).toFixed(2)+' GB';
const tbody=el('rows');tbody.replaceChildren();for(const x of filtered.slice(pg*limit,(pg+1)*limit)){const tr=document.createElement('tr');for(const field of [x.capture_date.slice(0,10)||'Unknown',x.category]){const td=document.createElement('td');td.textContent=field;tr.append(td)}const td=document.createElement('td');const a=document.createElement('a');a.textContent=x.original_filename;a.href=x.relative_path.split('/').map(encodeURIComponent).join('/');td.append(a);tr.append(td);const sz=document.createElement('td');sz.textContent=(x.bytes/1e9).toFixed(3)+' GB';tr.append(sz);tbody.append(tr)}
el('page').textContent='Page '+(pg+1)+' of '+Math.max(1,Math.ceil(filtered.length/limit));el('prev').disabled=pg===0;el('next').disabled=(pg+1)*limit>=filtered.length;}
for(const id of ['q','year','category'])el(id).addEventListener('input',()=>{pg=0;render()});el('prev').onclick=()=>{pg--;render()};el('next').onclick=()=>{pg++;render()};render();</script></html>"""
    browser = root / "Browse Archive.html"
    temp = browser.with_suffix(".tmp")
    temp.write_text(page.replace("DATA_PLACEHOLDER", data), encoding="utf-8")
    os.replace(temp, browser)
    return len(items)


def transfer_queue(args,remaining):
    global phase
    if args.size_order:
        yield from largest_first(args,remaining)
        return
    phase="Connecting to iCloud"
    api,videos,movie,original_key=connect(args.username,Path(args.cookie_directory))
    ranks={r["Asset ID"]:i for i,r in enumerate(args.selected,1)}
    for n,asset in enumerate(videos,1):
        phase=f"Scanning iCloud: {n:,} records"
        if n%500==0: print(phase,flush=True)
        key=str(asset.id)
        if key in remaining:
            yield ranks[key],asset,api,movie,original_key
            if not remaining: return

def rolling_review(root,rec):
    global phase
    if not rec.get("source_sha256") or rec["source_sha256"]!=rec["sha256"]:
        raise ArchiveError("Source match required for review.")
    path=verify_receipt(root,rec)
    phase="Waiting for manual review in Photos"
    print(f"Review only | {rec['original_filename']!r} | {rec['capture_date']} | {rec['bytes']} bytes")
    print(f"Backup: {path}")
    print("Only this drive checked. Deleting in Photos affects synced devices and may be permanent. Confirm identity and an independent copy first. This tool cannot delete.")
    return terminal.prompt(input,"Enter to continue copying, s to stop, c to continue without prompts: ").strip().lower()

def largest_first(args,remaining):
    """Buffer metadata only. Never fetch a smaller original ahead of a larger one."""
    global phase
    queue=list(remaining)
    position=0
    ranks={r["Asset ID"]:i for i,r in enumerate(args.selected,1)}
    while position<len(queue):
        phase="Connecting to iCloud / indexing"
        api,videos,movie,original_key=connect(args.username,Path(args.cookie_directory))
        stream=iter(videos)
        cache={}
        scanned=0
        started=time.monotonic()
        while position<len(queue):
            if time.monotonic()-started>LISTING_MAX_AGE and scanned:
                print("Refreshing iCloud listing for remaining files.",flush=True)
                break
            key=queue[position]
            rank=ranks[key]
            print(f"Next largest: selection #{rank} | {remaining[key]['Bytes']/GB:.3f} GB",flush=True)
            while key not in cache:
                phase=f"Locating selection #{rank} | {scanned:,} records scanned"
                if scanned and scanned%500==0: print(phase,flush=True)
                try: asset=next(stream)
                except StopIteration:
                    raise ArchiveError(f"Selection #{rank} missing from iCloud listing. Stopped to preserve order. Check sync and rerun.") from None
                scanned+=1
                ident=str(asset.id)
                if ident in remaining: cache[ident]=asset
            yield rank,cache.pop(key),api,movie,original_key
            position+=1


def do_archive(args, root, drive):
    global phase
    phase="Checking receipts on drive"
    selected = args.selected
    progress = args.progress
    total = sum(r["Bytes"] for r in selected)
    print(f"Selected {len(selected):,} original videos, {total/GB:,.2f} GB total.")
    remaining = {}
    completed = local_only = 0
    candidates = [row for row in selected if receipt_path(root,row).exists()]
    quick = getattr(args,"quick_resume",False)
    progress.start_check(candidates, quick=quick)
    if quick:
        print("Quick resume: existing accepted receipts are checked using metadata, not a new content hash. Run verify before any source removal.",flush=True)
    progress.report()
    for row in selected:
        rec_path = receipt_path(root, row)
        if rec_path.exists():
            rec = read_json(rec_path)
            if rec["bytes"] != row["Bytes"] or rec["asset_id"] != row["Asset ID"]:
                raise ArchiveError("Existing receipt does not match selected asset.")
            source_matched = rec.get("source_sha256") == rec["sha256"]
            legacy_accepted = args.reuse_verified and "source_sha256" not in rec
            eligible = source_matched or legacy_accepted
            metadata_only = False
            path = verify_receipt(root, rec, rehash=False)
            if not re.fullmatch(r"[0-9a-fA-F]{64}",str(rec.get("sha256",""))):
                raise ArchiveError("Malformed archive receipt hash.")
            # Old receipts may lack mtime. Accept size-only in explicit quick mode;
            # for newer receipts a changed mtime triggers a full rehash instead.
            recorded_mtime = rec.get("local_mtime_ns")
            if quick and eligible and (recorded_mtime is None or recorded_mtime == path.stat().st_mtime_ns):
                metadata_only = True
            else:
                verify_receipt(root,rec,on_progress=progress.check_position)
                # Only cache metadata after a full content check.
                rec["local_mtime_ns"] = path.stat().st_mtime_ns
                write_json(rec_path,rec)
            progress.checked(row["Bytes"])
            if eligible:
                completed += 1
                local_only += int(not source_matched)
                progress.accept(row["Asset ID"],source_matched,metadata_only=metadata_only)
            else:
                remaining[row["Asset ID"]] = row
        else:
            remaining[row["Asset ID"]] = row
    print(f"Already archived: {completed:,} ({local_only:,} local receipt only; {len(progress.quick_reused):,} metadata-only this run). Remaining: {len(remaining):,}.", flush=True)
    # Check free capacity accounting for tracked partial files.
    required = 0
    partial = {}
    for row in remaining.values():
        part = root / "Catalogue" / "In Progress" / (key_for(row) + ".part")
        if receipt_path(root,row).exists(): continue
        partial[row["Asset ID"]]=part.stat().st_size if part.exists() else 0
        required += max(0, row["Bytes"] - partial[row["Asset ID"]])
    if required and shutil.disk_usage(drive).free < required + 100 * 1024**2:
        raise ArchiveError("Insufficient space to complete this selection.")
    progress.prepare(partial)
    progress.report()
    if not remaining:
        return 0
    phase="Connecting to iCloud / checking indexing"
    done_bytes=total-sum(r["Bytes"] for r in remaining.values())
    def transfer_pass():
        nonlocal completed, done_bytes
        global phase
        for rank,asset,api,movie,original_key in transfer_queue(args,remaining):
            key=str(asset.id)
            row=remaining[key]
            print(f"Selection #{rank} of {len(selected)} | inventory rank {row['Rank']} | {row['Bytes']/GB:.3f} GB | {row['Original filename']}",flush=True)
            if asset.item_type != movie:
                raise ArchiveError("Selected asset is not a movie.")
            if args.before and (not asset.has_asset_date or asset.created.date() >= args.before):
                raise ArchiveError("Live date missing or protected. Refresh inventory before continuing.")
            phase=f"Downloading rank {row['Rank']}"
            progress.begin(key,rank)
            progress.report()
            rec=archive_one(root, drive, row, asset, api, original_key, progress)
            remaining.pop(key)
            progress.accept(key,rec.get("source_sha256")==rec["sha256"])
            progress.finish_item()
            progress.report()
            completed += 1
            done_bytes+=row["Bytes"]
            print(f"Completed selection #{rank} | {completed:,}/{len(selected):,} files recorded | {done_bytes/GB:.2f}/{total/GB:.2f} GB",flush=True)
            if args.rolling_review:
                action=rolling_review(root,rec)
                if action=="c": args.rolling_review=False
                elif action: return 1
            if not remaining:
                break
        return 1 if remaining else 0

    try:
        # Rebuild the listing on a retry, preserving verified receipts and the
        # in-memory remaining set. Do not rehash every completed file again.
        return retry(transfer_pass,drive,lambda:completed,network_retry_hours=getattr(args,"network_retry_hours",0))
    except KeyboardInterrupt:
        print("\nStopped by user. Completed files and partial data are retained.")
    except ArchiveError as exc:
        print(f"Transfer stopped: {exc}", flush=True)
    except Exception as exc:
        print(f"Transfer stopped ({type(exc).__name__}); partial retained.", flush=True)
    finally:
        print(f"\nSelected: {len(selected):,}; recorded: {completed:,}; remaining: {len(remaining):,}")
        if remaining:
            print("Rerun the same command to resume. No iCloud files were deleted.")

    return 1 if remaining else 0


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--drive", required=True, help="Mounted drive root, e.g. /Volumes/My Drive")
    sub = p.add_subparsers(dest="command", required=True)
    a = sub.add_parser("archive", help="Copy the largest selected videos, resumably")
    a.add_argument("--inventory", required=True, help="CSV created by the video inventory tool")
    a.add_argument("--username", required=True)
    size=a.add_mutually_exclusive_group(required=True)
    size.add_argument("--count", type=int)
    size.add_argument("--target-gb",type=int)
    dates=a.add_mutually_exclusive_group()
    dates.add_argument("--before",type=date.fromisoformat)
    dates.add_argument("--exclude-last-year",action="store_true")
    a.add_argument("--size-order",action="store_true",help="Download largest selected originals first. Default follows iCloud listing.")
    a.add_argument("--rolling-review",action="store_true",help="Pause after each newly verified original for manual Photos review. Never deletes.")
    a.add_argument("--network-retry-hours",type=int,default=0,choices=range(1,25),metavar="HOURS",help="Wait up to HOURS (1–24) during network outages. Default: six retries.")
    a.add_argument("--plain-progress",action="store_true",help="Use scrolling progress logs instead of the live terminal line.")
    a.add_argument("--json-progress",action="store_true",help="Emit structured progress records for a GUI")
    a.add_argument("--preview",action="store_true")
    a.add_argument("--quick-resume",action="store_true",help="Skip full rehash of eligible existing receipts after identity, file size and recorded mtime checks. Verify before deleting any source.")
    a.add_argument("--reuse-verified", action="store_true", help="Skip legacy originals matching ID, size and local SHA-256 receipt without re-streaming from iCloud")
    a.add_argument("--category", help="Optional category filter (e.g. Drone)")
    a.add_argument("--cookie-directory", default=str(Path.home() / ".pyicloud"))
    status=sub.add_parser("status",help="Read receipts and file sizes without reading media or accessing iCloud")
    status.add_argument("--inventory",help="Optional selection inventory")
    status.add_argument("--target-gb",type=int,default=500)
    status.add_argument("--before",type=date.fromisoformat)
    release=sub.add_parser("release-review",help="Full SHA-256 check of largest source-matched receipts; never deletes")
    release.add_argument("--count",type=int,default=3)
    release.add_argument("--before",type=date.fromisoformat)
    preflight=sub.add_parser("release-preflight",help="Match rehashed local original receipts against current iCloud IDs; read-only")
    preflight.add_argument("--username",required=True)
    preflight.add_argument("--cookie-directory",default=str(Path.home()/".pyicloud"))
    preflight.add_argument("--count",type=int,default=10)
    preflight.add_argument("--before",required=True,type=date.fromisoformat)
    sub.add_parser("review",help="Rehash completed files in descending size order and list them for review")
    sub.add_parser("verify", help="Read back all original files and compare recorded SHA-256 values")
    sub.add_parser("index", help="Regenerate the offline CSV and HTML search catalogue")
    args = p.parse_args()
    global phase, active_progress
    print("Starting archive tool. Checking mount…",flush=True)
    threading.Thread(target=heartbeat,daemon=True).start()
    drive = Path(args.drive).expanduser().resolve()
    check_drive(drive)
    root = within(drive, Path("iCloud Archive"))
    if args.command=="archive":
        terminal.enabled = not (args.plain_progress or args.json_progress)
        if args.rolling_review and not args.preview and not sys.stdin.isatty(): p.error("Rolling review requires a terminal")
        print("Transfer order:", "largest first" if args.size_order else "iCloud listing", "| rolling review:",args.rolling_review,"| source deletion: disabled")
        if (args.count if args.count is not None else args.target_gb)<=0: p.error("Choose a positive count or target.")
        if args.exclude_last_year: args.before=previous_year(date.today())
        phase="Reading local inventory"
        print(phase,flush=True)
        args.selected=read_inventory(Path(args.inventory),args.count,args.category,args.before,args.target_gb)
        if args.preview:
            existing=[r for r in args.selected if receipt_path(root,r).is_file()]
            print(f"Selected {len(args.selected):,} videos, {sum(r['Bytes'] for r in args.selected)/GB:.2f} GB. {len(existing)} existing receipts (unchecked).")
            for n,r in enumerate(args.selected[:10],1):
                print(n,r.get("Capture date","")[:10],f"{r['Bytes']/GB:.3f} GB",r["Original filename"])
            print("Preview only. No iCloud connection or writes.")
            return 0
    if args.command == "status":
        if args.target_gb<=0: p.error("Choose a positive target.")
        selected=read_inventory(Path(args.inventory),None,before=args.before,target=args.target_gb) if args.inventory else None
        return archive_status(root,selected)
    if args.command == "release-review":
        if args.count<=0: p.error("Choose a positive count.")
        return release_review(root,args.count,args.before)
    if args.command == "release-preflight":
        if args.count<=0: p.error("Choose a positive count.")
        return cloud_release_preflight(root,drive,args.username,Path(args.cookie_directory),args.count,args.before)
    root.mkdir(exist_ok=True)
    if args.command == "review":
        items=sorted(receipts(root),key=lambda r:-r["bytes"])
        total=errors=0
        for rec in items:
            try: verify_receipt(root,rec)
            except (OSError,ValueError):
                print("FAILED",rec["relative_path"])
                errors+=1
                continue
            total+=rec["bytes"]
            label="stream matched" if rec.get("source_sha256")==rec["sha256"] else "local receipt only"
            print(f"OK | {rec['bytes']/GB:.3f} GB | {rec['capture_date'][:10]} | {label} | {rec['original_filename']}",flush=True)
        print(f"All archive dates: {len(items)-errors} checked OK, {total/GB:.2f} GB, {errors} failures. Partials excluded. No cloud check or deletion.")
        return int(bool(errors or not items))
    if args.command == "verify":
        items = receipts(root)
        errors = 0
        for i, rec in enumerate(items, 1):
            try:
                verify_receipt(root, rec)
                print(f"OK {i}/{len(items)} {rec['original_filename']}", flush=True)
            except Exception:
                errors += 1
                print(f"FAIL {rec['relative_path']}", flush=True)
        partials = len(list((root / "Catalogue" / "In Progress").glob("*.part")))
        print(f"Verified {len(items)-errors}/{len(items)} receipts; {errors} failures; {partials} partials.")
        if not items:
            print("No completed originals found.")
        return int(bool(errors or not items))
    # Single-writer guard; never overwrite files from another running instance.
    lock = root / ".archive-lock"
    try:
        lock.mkdir()
    except FileExistsError:
        p.error(f"Archive lock exists: {lock}. Close any running archive tool; only remove a stale empty lock after checking.")
    try:
        if args.command == "index":
            print(f"Indexed {catalogue(root)} completed files.")
            return 0
        print("Read-only iCloud access. Originals written only to the specified archive drive.")
        try:
            args.progress=active_progress=SessionProgress(args.selected,json_progress=args.json_progress)
            result = do_archive(args,root,drive)
            active_progress.status="Complete" if result==0 else "Stopped"
            active_progress.report()
            active_progress=None
            if result == 0 and sys.stdin.isatty():
                phase="Extra backup prompt or copy"
                offer(root,drive,args.selected)
            return result
        finally:
            if active_progress is not None:
                active_progress.status="Stopped"
                active_progress.report()
                active_progress=None
            check_drive(drive)
            phase="Building catalogue"
            print(f"Catalogue contains {catalogue(root):,} completed originals.")
            print(f"Open: {root / 'Browse Archive.html'}")
    finally:
        if os.path.ismount(drive):
            lock.rmdir()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ArchiveError as exc:
        print(f"Stopped: {exc}. No iCloud files were deleted.", file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        # Generic top-level output avoids exposing signed iCloud URLs or secrets.
        print(f"Stopped ({type(exc).__name__}). No iCloud files were deleted.", file=sys.stderr)
        sys.exit(1)
