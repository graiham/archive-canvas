#!/usr/bin/env python3
"""Export a local, metadata-only cloud inventory from an existing rclone remote."""
import argparse
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path


def normalize(items):
    """Bytes are listed logical sizes, not a guarantee of billed quota."""
    result=[]
    seen=set()
    for obj in items:
        if obj.get("IsDir") or not isinstance(obj.get("Path"),str):
            continue
        path=obj["Path"]
        identity=str(obj.get("ID") or "")
        duplicate=bool(identity and identity in seen)
        if identity: seen.add(identity)
        size=obj.get("Size")
        known=isinstance(size,int) and not isinstance(size,bool) and size>=0
        modified=obj.get("ModTime")
        try:
            date=datetime.fromisoformat(modified.replace("Z","+00:00"))
            if date.year<1900: modified=None
        except (AttributeError,ValueError,TypeError): modified=None
        result.append({"path":path,"id":identity or None,"sizeBytes":size if known else None,
                       "modified":modified,"mimeType":obj.get("MimeType") or None,
                       "duplicateId":duplicate})
    return result


def command_json(args, timeout=None, config=None):
    # No shell, no credentials in arguments, never display potentially sensitive stderr.
    result=subprocess.run(["rclone",*(["--config",str(config)] if config else []),*args],capture_output=True,text=True,check=True,timeout=timeout)
    return json.loads(result.stdout)


def build_snapshot(provider,remote,folder,config=None):
    target=remote+":"+folder
    print("Scanning file metadata only; large accounts may take several minutes.",flush=True)
    options={"config":config} if config else {}
    items=command_json(["lsjson",target,"--recursive","--files-only"],**options)
    if not isinstance(items,list):raise ValueError("Unexpected listing")
    quota=None
    try:
        raw=command_json(["about",remote+":","--json"],timeout=60,**options)
        quota={k:v for k,v in raw.items() if k in ("total","used","free","trashed","other","objects") and isinstance(v,int) and not isinstance(v,bool) and v>=0}
    except (subprocess.SubprocessError,ValueError,AttributeError):
        print("Provider quota unavailable; file inventory will still be exported.",flush=True)
    rows=normalize(items)
    return {"schema":"archive-canvas-cloud-inventory/v1","provider":provider,
            "remote":remote,"folder":folder,"scannedAt":datetime.now(timezone.utc).isoformat(),
            "quota":quota,"files":rows}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--provider",choices=["Dropbox","Google Drive","OneDrive"],required=True)
    p.add_argument("--remote",required=True,help="Name of a previously configured rclone remote (no colon)")
    p.add_argument("--folder",default="",help="Optional folder within that remote")
    p.add_argument("--output",type=Path,required=True,help="New local JSON file; never overwritten")
    args=p.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_. -]+",args.remote) or args.remote.startswith("-"):
        p.error("Enter a configured remote name, not an inline remote or URL.")
    output=args.output.expanduser()
    if output.exists():p.error("Output already exists; choose a new filename.")
    try:
        snapshot=build_snapshot(args.provider,args.remote,args.folder)
        with output.open("x",encoding="utf-8") as f:json.dump(snapshot,f,ensure_ascii=False)
    except (OSError,subprocess.SubprocessError,ValueError) as exc:
        print(f"Inventory failed ({type(exc).__name__}). Check your rclone installation, remote name and output location.")
        return 1
    rows=snapshot["files"]
    known=sum(x["sizeBytes"] or 0 for x in rows if not x["duplicateId"])
    print(f"Listed {len(rows):,} file paths, {known/1e9:.2f} GB of known logical bytes (deduplicated by available provider ID).")
    print(f"Saved private inventory: {output}. No media content copied or cloud files changed.")
    return 0
if __name__=="__main__":raise SystemExit(main())
