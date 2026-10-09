#!/usr/bin/env python3
import csv
import json
import logging
import mimetypes
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

RECORDING_ROOT = Path(os.environ.get("RECORDING_ROOT", "/var/spool/asterisk/monitor"))
CDR_FILE = Path(os.environ.get("CDR_FILE", "/var/log/asterisk/elt-cdr.csv"))
SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_SECRET_KEY = os.environ["SUPABASE_SECRET_KEY"]
BUCKET = os.environ.get("SUPABASE_BUCKET", "call-recordings")
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "10"))
STABLE_CHECKS = int(os.environ.get("STABLE_CHECKS", "2"))
STABLE_SECONDS = int(os.environ.get("STABLE_SECONDS", "5"))
UPLOADED_CACHE = {}
SERVER_TZ = timezone(timedelta(hours=5, minutes=30))

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("recording-uploader")

INBOUND_FILENAME = re.compile(
    r"^inbound_(?P<stamp>\d{8}-\d{6})_(?P<caller>[^_]+)_(?P<did>[^_]+)_"
    r"(?P<agent>[^_]+)_(?P<destination>[^_]+)_(?P<uniqueid>.+)\.(?P<ext>wav)$",
    re.IGNORECASE,
)
OUTBOUND_FILENAME = re.compile(
    r"^outbound_(?P<stamp>\d{8}-\d{6})_(?P<did>[^_]+)_(?P<destination>[^_]+)_"
    r"(?P<extension>[^_]+)_(?P<uniqueid>.+)\.(?P<ext>wav)$",
    re.IGNORECASE,
)


def request_json(method, url, payload=None, query=None):
    if query:
        url += "?" + urllib.parse.urlencode(query)
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {SUPABASE_SECRET_KEY}")
    req.add_header("apikey", SUPABASE_SECRET_KEY)
    if payload is not None:
        req.add_header("Content-Type", "application/json")
        if query and "on_conflict" in query:
            req.add_header("Prefer", "resolution=merge-duplicates,return=minimal")
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[-1600:]
        raise RuntimeError(f"Supabase HTTP {exc.code}: {detail}") from exc


def upload_file(path, object_path):
    url = f"{SUPABASE_URL}/storage/v1/object/{urllib.parse.quote(BUCKET, safe='')}/{urllib.parse.quote(object_path, safe='/')}"
    req = urllib.request.Request(url, data=path.read_bytes(), method="POST")
    req.add_header("Authorization", f"Bearer {SUPABASE_SECRET_KEY}")
    req.add_header("apikey", SUPABASE_SECRET_KEY)
    req.add_header("Content-Type", mimetypes.guess_type(path.name)[0] or "audio/wav")
    req.add_header("x-upsert", "true")
    with urllib.request.urlopen(req, timeout=180) as response:
        response.read()


def iso_server_time(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d %H:%M:%S").replace(tzinfo=SERVER_TZ).astimezone(timezone.utc).isoformat()
    except ValueError:
        return None


def parse_clid(value):
    value = (value or "").strip()
    match = re.match(r'^"?([^"<]*)"?\s*<[^>]*>$', value)
    if not match:
        return None
    name = match.group(1).strip().strip('"')
    return name if name and name.lower() not in {"unavailable", "unknown", "anonymous"} else None


def load_cdr_index():
    if not CDR_FILE.exists():
        return {}
    result = {}
    try:
        with CDR_FILE.open(newline="", encoding="utf-8", errors="replace") as handle:
            for fields in csv.reader(handle):
                if len(fields) < 28:
                    continue
                recording_file = fields[27].strip()
                unique_id = fields[14].strip()
                row = {
                    "started_at": iso_server_time(fields[0]),
                    "answered_at": iso_server_time(fields[1]),
                    "ended_at": iso_server_time(fields[2]),
                    "duration_seconds": int(float(fields[3])) if fields[3].strip() else None,
                    "billable_seconds": int(float(fields[4])) if fields[4].strip() else None,
                    "disposition": fields[5].strip() or None,
                    "caller_name": parse_clid(fields[6]),
                    "caller_number": (fields[26].strip() if fields[19].strip() == "outbound" and fields[26].strip() else fields[7].strip()) or None,
                    "direction": fields[19].strip() or None,
                    "called_did": fields[20].strip() or fields[25].strip() or None,
                    "source_name": fields[21].strip() or None,
                    "agent_name": fields[22].strip() or None,
                    "agent_number": fields[23].strip() or None,
                    "unique_id": unique_id or None,
                    "linked_id": fields[15].strip() or None,
                }
                if recording_file:
                    result[Path(recording_file).name] = row
                if unique_id:
                    result[f"unique:{unique_id}"] = row
    except (OSError, ValueError) as exc:
        log.warning("could not read CDR file %s: %s", CDR_FILE, exc)
    return result


def parse_metadata(path):
    match = INBOUND_FILENAME.match(path.name)
    direction = "inbound"
    if not match:
        match = OUTBOUND_FILENAME.match(path.name)
        direction = "outbound"
    if not match:
        return {"filename": path.name, "caller_number": None, "called_did": None, "agent_name": None, "agent_number": None, "started_at": None, "linked_id": None}
    m = match.groupdict()
    try:
        started = datetime.strptime(m["stamp"], "%Y%m%d-%H%M%S").replace(tzinfo=SERVER_TZ).astimezone(timezone.utc).isoformat()
    except ValueError:
        started = None
    if direction == "outbound":
        return {
            "filename": path.name,
            "caller_number": f"+91{m['destination'].removeprefix('91')}",
            "called_did": f"+91{m['did'].removeprefix('91')}",
            "agent_name": None,
            "agent_number": None,
            "started_at": started,
            "linked_id": None,
        }
    return {
        "filename": path.name,
        "caller_number": m["caller"],
        "called_did": f"+91{m['did'].removeprefix('91')}",
        "agent_name": m["agent"],
        "agent_number": f"+91{m['destination'].removeprefix('91')}",
        "started_at": started,
        "linked_id": None,
    }


def enrich_metadata(path, metadata, cdr_index=None):
    if cdr_index is None: cdr_index = load_cdr_index()
    match = INBOUND_FILENAME.match(path.name) or OUTBOUND_FILENAME.match(path.name)
    cdr = cdr_index.get(path.name)
    if not cdr and match:
        cdr = cdr_index.get(f"unique:{match.group('uniqueid')}")
    if cdr:
        metadata.update({key: value for key, value in cdr.items() if value not in (None, "")})
        metadata["call_status"] = "answered" if cdr.get("answered_at") else (cdr.get("disposition") or "unknown").lower().replace(" ", "_")
    else:
        metadata["call_status"] = None
    return metadata


def upsert_record(path, cdr_index=None):
    metadata = enrich_metadata(path, parse_metadata(path), cdr_index)
    object_path = f"{datetime.now(timezone.utc):%Y/%m/%d}/{path.name}"
    row = {
        **metadata,
        "storage_bucket": BUCKET,
        "storage_path": object_path,
        "size_bytes": path.stat().st_size,
        "content_type": "audio/wav",
        "upload_status": "uploading",
    }
    request_json("POST", f"{SUPABASE_URL}/rest/v1/call_recordings", row, {"on_conflict": "filename"})
    upload_file(path, object_path)
    row.update({"upload_status": "uploaded", "uploaded_at": datetime.now(timezone.utc).isoformat()})
    request_json("POST", f"{SUPABASE_URL}/rest/v1/call_recordings", row, {"on_conflict": "filename"})
    log.info("uploaded %s (%d bytes, caller=%s, disposition=%s, duration=%s)", path.name, path.stat().st_size, metadata.get("caller_number"), metadata.get("disposition"), metadata.get("duration_seconds"))


def already_uploaded(filename):
    rows = request_json("GET", f"{SUPABASE_URL}/rest/v1/call_recordings", query={"filename": f"eq.{filename}", "select": "upload_status", "limit": "1"})
    return bool(rows and rows[0].get("upload_status") == "uploaded")


def stable(path):
    previous = None
    for _ in range(STABLE_CHECKS):
        try:
            size = path.stat().st_size
        except FileNotFoundError:
            return False
        if previous is not None and size != previous:
            return False
        previous = size
        time.sleep(STABLE_SECONDS)
    return True


def process_once():
    cdr_index = load_cdr_index()
    # Latest completed calls come first; avoid hundreds of REST checks per scan.
    for path in sorted(RECORDING_ROOT.glob("*.wav"), key=lambda value: value.name, reverse=True):
        try:
            stat = path.stat()
            signature = (stat.st_size, stat.st_mtime_ns)
            if UPLOADED_CACHE.get(path.name) == signature:
                continue
            cdr = cdr_index.get(path.name)
            if cdr and not cdr.get("ended_at"):
                continue  # Never upload a recording while its call is still active.
            if already_uploaded(path.name):
                UPLOADED_CACHE[path.name] = signature
                continue
            if not stable(path):
                continue
            upsert_record(path, cdr_index)
            final_stat = path.stat()
            UPLOADED_CACHE[path.name] = (final_stat.st_size, final_stat.st_mtime_ns)
        except FileNotFoundError:
            continue
        except Exception:
            log.exception("failed processing %s; will retry", path.name)


def main():
    log.info("starting; watching %s; CDR=%s; bucket=%s", RECORDING_ROOT, CDR_FILE, BUCKET)
    while True:
        process_once()
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
