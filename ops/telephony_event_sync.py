#!/usr/bin/env python3
import csv
import json
import logging
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_SECRET_KEY = os.environ["SUPABASE_SECRET_KEY"]
CDR_FILE = Path(os.environ.get("CDR_FILE", "/var/log/asterisk/elt-cdr.csv"))
CEL_FILE = Path(os.environ.get("CEL_FILE", "/var/log/asterisk/cel-custom/Master.csv"))
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "10"))
SERVER_TZ = timezone(timedelta(hours=5, minutes=30))
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("telephony-event-sync")


def request_json(method, path, payload, conflict):
    url = f"{SUPABASE_URL}/rest/v1/{path}?on_conflict={urllib.parse.quote(conflict)}"
    request = urllib.request.Request(url, data=json.dumps(payload).encode(), method=method)
    request.add_header("Authorization", f"Bearer {SUPABASE_SECRET_KEY}")
    request.add_header("apikey", SUPABASE_SECRET_KEY)
    request.add_header("Content-Type", "application/json")
    request.add_header("Prefer", "resolution=merge-duplicates,return=minimal")
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[-1200:]
        raise RuntimeError(f"Supabase HTTP {exc.code}: {detail}") from exc


def parse_time(value):
    if not value:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M:%S.%f"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=SERVER_TZ).astimezone(timezone.utc).isoformat()
        except ValueError:
            pass
    return None


def integer(value):
    try:
        return int(float(value)) if value else None
    except ValueError:
        return None


def parse_cdr():
    if not CDR_FILE.exists():
        return []
    rows = []
    with CDR_FILE.open(newline="", encoding="utf-8", errors="replace") as handle:
        for fields in csv.reader(handle):
            if len(fields) < 28 or not fields[14].strip():
                continue
            unique_id = fields[14].strip()
            record_key = f"{unique_id}:{fields[0]}:{fields[5]}"
            rows.append({
                "record_key": record_key,
                "started_at": parse_time(fields[0]), "answered_at": parse_time(fields[1]), "ended_at": parse_time(fields[2]),
                "duration_seconds": integer(fields[3]), "billable_seconds": integer(fields[4]), "disposition": fields[5] or None,
                "caller_name": fields[6] or None, "caller_number": fields[7] or None, "called_number": fields[8] or None,
                "context": fields[9] or None, "channel": fields[10] or None, "destination_channel": fields[11] or None,
                "last_app": fields[12] or None, "last_data": fields[13] or None, "unique_id": unique_id,
                "linked_id": fields[15] or None, "sequence_number": fields[16] or None, "account_code": fields[17] or None,
                "direction": fields[19] or None, "did_e164": fields[20] or None, "source_name": fields[21] or None,
                "agent_name": fields[22] or None, "agent_number": fields[23] or None, "extension": fields[24] or None,
                "outbound_did": fields[25] or None, "destination": fields[26] or None, "recording_file": fields[27] or None,
                "raw_fields": {"field_count": len(fields)},
            })
    return rows


def parse_cel():
    if not CEL_FILE.exists():
        return []
    rows = []
    with CEL_FILE.open(newline="", encoding="utf-8", errors="replace") as handle:
        for fields in csv.reader(handle):
            if len(fields) < 20 or not fields[1].strip():
                continue
            event_type, event_time, unique_id = fields[0].strip(), fields[1].strip(), fields[14].strip()
            event_key = "|".join((event_type, event_time, unique_id, fields[9].strip(), fields[16].strip()))
            rows.append({
                "event_key": event_key, "event_type": event_type, "event_time": parse_time(event_time),
                "caller_name": fields[2] or None, "caller_number": fields[3] or None, "ani": fields[4] or None,
                "rdnis": fields[5] or None, "dnid": fields[6] or None, "extension": fields[7] or None,
                "context": fields[8] or None, "channel": fields[9] or None, "app_name": fields[10] or None,
                "app_data": fields[11] or None, "ama_flags": fields[12] or None, "account_code": fields[13] or None,
                "unique_id": unique_id or None, "linked_id": fields[15] or None, "bridge_peer": fields[16] or None,
                "user_field": fields[17] or None, "user_defined_type": fields[18] or None, "event_extra": fields[19] or None,
            })
    return rows


def deduplicate(rows, key):
    # Asterisk may emit multiple CDR snapshots with the same stable key.
    # PostgreSQL rejects an upsert batch containing the same conflict key twice.
    result = {}
    for row in rows:
        previous = result.get(row[key])
        if previous is None:
            result[row[key]] = row
        elif key != "record_key":
            result[row[key]] = row
        else:
            score = lambda value: (value.get("disposition") == "ANSWERED", value.get("billable_seconds") or 0, value.get("duration_seconds") or 0, bool(value.get("destination_channel")))
            if score(row) > score(previous): result[row[key]] = row
    return list(result.values())


LAST_SENT = {}


def fingerprint(row):
    return json.dumps(row, sort_keys=True, default=str)


def unchanged_filtered(rows, key):
    # The CSV files are re-read in full every poll; re-upserting identical rows (millions of no-op
    # UPDATEs) wakes every DB trigger and realtime subscriber. Send only new or changed rows.
    return [row for row in rows if LAST_SENT.get(row[key]) != fingerprint(row)]


def remember_sent(rows, key):
    for row in rows:
        LAST_SENT[row[key]] = fingerprint(row)


def sync_once():
    cdr_rows = unchanged_filtered(deduplicate(parse_cdr(), "record_key"), "record_key")
    cel_rows = unchanged_filtered(deduplicate(parse_cel(), "event_key"), "event_key")
    if cdr_rows:
        for offset in range(0, len(cdr_rows), 100):
            request_json("POST", "telephony_cdr_records", cdr_rows[offset:offset + 100], "record_key")
            remember_sent(cdr_rows[offset:offset + 100], "record_key")
    if cel_rows:
        for offset in range(0, len(cel_rows), 100):
            request_json("POST", "telephony_call_events", cel_rows[offset:offset + 100], "event_key")
            remember_sent(cel_rows[offset:offset + 100], "event_key")
    log.info("synced CDR=%d CEL=%d", len(cdr_rows), len(cel_rows))


def main():
    log.info("starting; CDR=%s; CEL=%s", CDR_FILE, CEL_FILE)
    while True:
        try:
            sync_once()
        except Exception:
            log.exception("sync failed; will retry")
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
