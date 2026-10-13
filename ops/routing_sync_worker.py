#!/usr/bin/env python3
import json
import logging
import os
import re
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_SECRET_KEY = os.environ["SUPABASE_SECRET_KEY"]
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "5"))
MANAGE = "/home/ubuntu-tel/ELT-Telephony-Management/server/manage-asterisk.sh"
LOCK_PATH = "/run/lock/elt-routing-sync.lock"
WEBRTC_CONFIG = "/etc/asterisk/elt/pjsip-webrtc.conf"

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("elt-routing-sync")


def supabase(method, path, body=None):
    payload = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(f"{SUPABASE_URL}{path}", data=payload, method=method)
    request.add_header("apikey", SUPABASE_SECRET_KEY)
    request.add_header("Authorization", f"Bearer {SUPABASE_SECRET_KEY}")
    request.add_header("Content-Type", "application/json")
    if method in {"POST", "PATCH"}:
        request.add_header("Prefer", "return=representation")
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[-1600:]
        raise RuntimeError(f"Supabase HTTP {exc.code}: {detail}") from exc


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def digits(did):
    return re.sub(r"^\+?91", "", did or "")


def normalized_mobile(value):
    return re.sub(r"^\+?91", "", str(value or ""))


def update_request(request_id, fields):
    path = "/rest/v1/routing_change_requests?id=eq." + urllib.parse.quote(request_id, safe="")
    supabase("PATCH", path, {**fields, "updated_at": now_iso()})


def get_route(route_id):
    route_id = urllib.parse.quote(route_id, safe="")
    rows = supabase("GET", f"/rest/v1/telephony_routes?id=eq.{route_id}&select=id,did_e164,source_name,agent_id,agent_name,agent_mobile,record_call,enabled,delivery_mode,web_username&limit=1")
    if not rows:
        raise RuntimeError("route no longer exists")
    return rows[0]


def get_priority_targets(route_id):
    route_id = urllib.parse.quote(route_id, safe="")
    rows = supabase("GET", f"/rest/v1/telephony_route_priority_targets?route_id=eq.{route_id}&enabled=eq.true&select=priority,agent_id,agent_name,agent_mobile,ring_seconds,delivery_mode,web_username&order=priority.asc&limit=10")
    return rows


def active_delivery_for_agent(agent_name):
    name = urllib.parse.quote(agent_name, safe="")
    rows = supabase("GET", f"/rest/v1/agent_call_preferences?agent_name=eq.{name}&select=agent_name,web_only&limit=1")
    return "web" if rows and rows[0].get("web_only") else "mobile"


def web_username_for_agent(agent_id, fallback=""):
    agent = urllib.parse.quote(agent_id, safe="")
    rows = supabase("GET", f"/rest/v1/telephony_routes?agent_id=eq.{agent}&enabled=eq.true&delivery_mode=eq.web&web_username=not.is.null&select=web_username&order=updated_at.desc&limit=1")
    if rows and rows[0].get("web_username"):
        return rows[0]["web_username"]
    periods = supabase("GET", f"/rest/v1/telephony_route_history?agent_id=eq.{agent}&delivery_mode=eq.web&web_username=not.is.null&select=web_username&order=effective_from.desc&limit=10")
    for period in periods:
        username = period.get("web_username")
        if not username:
            continue
        encoded = urllib.parse.quote(username, safe="")
        owners = supabase("GET", f"/rest/v1/telephony_routes?web_username=eq.{encoded}&enabled=eq.true&delivery_mode=eq.web&select=agent_id&limit=20")
        if not any(row.get("agent_id") != agent_id for row in owners):
            return username
    raise RuntimeError("No unique browser endpoint is provisioned for this sales agent. Administrator assignment is required.")


def validate_requested_agent(request):
    agent_id = urllib.parse.quote(request["requested_agent_id"], safe="")
    rows = supabase("GET", f"/rest/v1/sales_agents?id=eq.{agent_id}&select=id,full_name,mobile,active&limit=1")
    if not rows or not rows[0].get("active"):
        raise RuntimeError("requested agent is not active in Supabase")
    agent = rows[0]
    if agent["full_name"] != request["requested_agent_name"] or normalized_mobile(agent["mobile"]) != normalized_mobile(request["requested_agent_mobile"]):
        raise RuntimeError("requested agent name/mobile does not match the active Supabase agent")


def validate_delivery(request):
    mode = request.get("requested_delivery_mode") or "mobile"
    username = request.get("requested_web_username") or ""
    if mode not in {"mobile", "web"}:
        raise RuntimeError("requested delivery mode must be mobile or web")
    if mode == "web" and not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", username):
        raise RuntimeError("requested WebRTC username is invalid")
    if mode == "web":
        try:
            with open(WEBRTC_CONFIG, encoding="utf-8") as handle:
                configured = re.findall(r"^\[([A-Za-z0-9_.-]{1,80})\]$", handle.read(), re.MULTILINE)
        except OSError as exc:
            raise RuntimeError("deployed WebRTC endpoint configuration is not readable") from exc
        if username not in configured:
            raise RuntimeError("requested WebRTC username is not a deployed endpoint")


def resolve_priority_targets(request, route):
    raw_targets = request.get("requested_priority_targets")
    if not isinstance(raw_targets, list) or not raw_targets:
        raw_targets = get_priority_targets(route["id"])
        # A primary-agent reassignment must replace the old primary, not silently keep it.
        if raw_targets and raw_targets[0].get("agent_id") != request["requested_agent_id"]:
            ring_seconds = raw_targets[0].get("ring_seconds") or 15
            raw_targets = [{"agent_id": request["requested_agent_id"], "ring_seconds": ring_seconds, "enabled": True}] + [item for item in raw_targets[1:] if item.get("agent_id") != request["requested_agent_id"]]
    if not raw_targets:
        raw_targets = [{
            "priority": 1,
            "agent_id": request["requested_agent_id"],
            "agent_name": request["requested_agent_name"],
            "agent_mobile": request["requested_agent_mobile"],
            "ring_seconds": 15,
            "delivery_mode": request.get("requested_delivery_mode") or "mobile",
            "web_username": request.get("requested_web_username") or route.get("web_username") or "",
            "enabled": True,
        }]
    if len(raw_targets) > 10:
        raise RuntimeError("priority routing supports at most ten targets")
    resolved = []
    seen = set()
    for index, item in enumerate(raw_targets, start=1):
        agent_id = item.get("agent_id")
        if not agent_id or agent_id in seen:
            raise RuntimeError("priority routing contains a duplicate or missing agent")
        seen.add(agent_id)
        agent_id_q = urllib.parse.quote(agent_id, safe="")
        rows = supabase("GET", f"/rest/v1/sales_agents?id=eq.{agent_id_q}&select=id,full_name,mobile,active&limit=1")
        if not rows or not rows[0].get("active"):
            raise RuntimeError(f"priority target {index} is not an active sales agent")
        agent = rows[0]
        mode = active_delivery_for_agent(agent["full_name"])
        web_username = web_username_for_agent(agent["id"], request.get("requested_web_username") if index == 1 else "") if mode == "web" else ""
        ring_seconds = int(item.get("ring_seconds") or 15)
        if ring_seconds < 5 or ring_seconds > 120:
            raise RuntimeError(f"priority target {index} has invalid ring_seconds")
        if mode not in {"mobile", "web"}:
            raise RuntimeError(f"priority target {index} has invalid delivery_mode")
        if mode == "web":
            validate_delivery({"requested_delivery_mode": "web", "requested_web_username": web_username})
        resolved.append({
            "priority": index,
            "agent_id": agent["id"],
            "agent_name": agent["full_name"],
            "agent_mobile": normalized_mobile(agent["mobile"]),
            "ring_seconds": ring_seconds,
            "delivery_mode": mode,
            "web_username": web_username,
            "enabled": bool(item.get("enabled", True)),
        })
    return resolved


def claim_one():
    # The worker is single-instance under systemd. Recover an expired claim after crash/reboot
    # by verifying the complete live route before committing, never applying blindly.
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    stale_query = urllib.parse.urlencode({"select": "*", "status": "eq.applying", "updated_at": "lt." + cutoff, "order": "requested_at.asc", "limit": "1"})
    stale = supabase("GET", f"/rest/v1/routing_change_requests?{stale_query}")
    if stale:
        request = stale[0]
        update_request(request["id"], {"attempts": int(request.get("attempts") or 0) + 1, "error_message": None})
        log.info("Recovering expired routing claim %s", request["id"])
        return request
    query = urllib.parse.urlencode({
        "select": "*",
        "status": "eq.pending",
        "order": "requested_at.asc",
        "limit": "1",
    })
    rows = supabase("GET", f"/rest/v1/routing_change_requests?{query}")
    if not rows:
        return None
    request = rows[0]
    update_request(request["id"], {"status": "applying", "attempts": int(request.get("attempts") or 0) + 1, "error_message": None})
    return request


def run_management(request, route, targets):
    did_digits = digits(route["did_e164"])
    primary = targets[0]
    management_targets = [{key: value for key, value in target.items() if key != "agent_id"} for target in targets]
    command = [
        "bash", MANAGE, "--json", "inbound", "set",
        "--dids", did_digits,
        "--sources", route["source_name"],
        "--agents", primary["agent_name"],
        "--mobiles", normalized_mobile(primary["agent_mobile"]),
        "--record-calls", "yes" if route.get("record_call", True) else "no",
        "--delivery-mode", primary["delivery_mode"],
        "--priority-json", json.dumps(management_targets, separators=(",", ":")),
        "--enabled", "yes" if route.get("enabled", True) else "no",
    ]
    # manage-asterisk.sh rejects an empty --web-username (E_ARGUMENT_COUNT_MISMATCH); omitting it leaves the stored endpoint unchanged.
    if primary.get("web_username"):
        command += ["--web-username", primary["web_username"]]
    completed = subprocess.run(command, capture_output=True, text=True, timeout=90, check=False)
    output = (completed.stdout or "").strip()
    if completed.returncode != 0:
        raise RuntimeError(f"management command exited {completed.returncode}: {(completed.stderr or output)[-1200:]}")
    try:
        result = json.loads(output.splitlines()[-1])
    except (ValueError, IndexError) as exc:
        raise RuntimeError(f"management command returned non-JSON output: {output[-1200:]}") from exc
    if not result.get("success") or result.get("failed_records", 0):
        raise RuntimeError(f"management command failed: {json.dumps(result, separators=(',', ':'))[-1600:]}")
    return result


def show_management(route):
    completed = subprocess.run(["bash", MANAGE, "--json", "inbound", "show", "--dids", digits(route["did_e164"])], capture_output=True, text=True, timeout=45, check=False)
    output = (completed.stdout or "").strip()
    if completed.returncode != 0:
        raise RuntimeError(f"route preflight exited {completed.returncode}: {(completed.stderr or output)[-1200:]}")
    result = json.loads(output.splitlines()[-1])
    if not result.get("success") or not result.get("records"):
        raise RuntimeError("route preflight did not return a live route")
    return result["records"][0]


def endpoint_extension(username):
    completed = subprocess.run(["bash", MANAGE, "--json", "user-mode", "show", "--all"], capture_output=True, text=True, timeout=45, check=False)
    output = (completed.stdout or "").strip()
    if completed.returncode != 0:
        raise RuntimeError(f"user-mode preflight exited {completed.returncode}: {(completed.stderr or output)[-1200:]}")
    try:
        result = json.loads(output.splitlines()[-1])
    except (ValueError, IndexError) as exc:
        raise RuntimeError(f"user-mode preflight returned non-JSON output: {output[-1200:]}") from exc
    for record in result.get("records", []):
        if record.get("username") == username:
            return str(record["extension"]), record.get("mode")
    raise RuntimeError(f"WebRTC username {username} is not a deployed Asterisk endpoint")


def ensure_endpoint_mode(request, route):
    username = request.get("requested_web_username") or route.get("web_username") or ""
    if not username:
        raise RuntimeError("requested WebRTC username is missing")
    extension, current_mode = endpoint_extension(username)
    target_mode = "webrtc" if (request.get("requested_delivery_mode") or "mobile") == "web" else "sip"
    if current_mode == target_mode:
        return
    completed = subprocess.run(["bash", MANAGE, "--json", "user-mode", "set", "--extensions", extension, "--mode", target_mode], capture_output=True, text=True, timeout=90, check=False)
    output = (completed.stdout or "").strip()
    if completed.returncode != 0:
        raise RuntimeError(f"user-mode change exited {completed.returncode}: {(completed.stderr or output)[-1200:]}")
    try:
        result = json.loads(output.splitlines()[-1])
    except (ValueError, IndexError) as exc:
        raise RuntimeError(f"user-mode change returned non-JSON output: {output[-1200:]}") from exc
    if not result.get("success") or result.get("failed_records", 0):
        raise RuntimeError(f"user-mode change failed: {json.dumps(result, separators=(',', ':'))[-1600:]}")
    log.info("Synchronized endpoint %s (%s) to %s", username, extension, target_mode)


def route_matches(record, agent_name, agent_mobile, delivery_mode, web_username):
    if record.get("agent_name") != agent_name:
        return False
    if normalized_mobile(record.get("agent_mobile")) != normalized_mobile(agent_mobile):
        return False
    if (record.get("delivery_mode") or "mobile") != (delivery_mode or "mobile"):
        return False
    if (delivery_mode or "mobile") == "web":
        return (record.get("web_username") or "") == (web_username or "")
    return True


def priority_targets_match(record, targets):
    live_targets = record.get("priority_targets") or []
    if len(live_targets) != len(targets):
        return False
    for live, target in zip(live_targets, targets):
        if int(live.get("priority") or 0) != int(target.get("priority") or 0):
            return False
        if live.get("agent_name") != target.get("agent_name"):
            return False
        if normalized_mobile(live.get("agent_mobile")) != normalized_mobile(target.get("agent_mobile")):
            return False
        if (live.get("delivery_mode") or "mobile") != (target.get("delivery_mode") or "mobile"):
            return False
        if (live.get("web_username") or "") != (target.get("web_username") or ""):
            return False
        if int(live.get("ring_seconds") or 15) != int(target.get("ring_seconds") or 15):
            return False
        if bool(live.get("enabled", True)) != bool(target.get("enabled", True)):
            return False
    return True


def apply_db_state(request, transaction_id):
    result = supabase("POST", "/rest/v1/rpc/apply_routing_request", {"p_request_id": request["id"], "p_transaction_id": transaction_id})
    if not result or result.get("status") != "applied":
        raise RuntimeError(f"Supabase route-history transaction failed: {json.dumps(result, separators=(',', ':'))[-1200:]}")


def process(request):
    route = get_route(request["route_id"])
    if route["did_e164"] != request["did_e164"]:
        raise RuntimeError("request DID does not match the route record")
    if route["source_name"] != request["requested_source_name"]:
        raise RuntimeError("route source changed since the request was created")
    if route["agent_name"] != request["previous_agent_name"] or normalized_mobile(route["agent_mobile"]) != normalized_mobile(request["previous_agent_mobile"]):
        raise RuntimeError("route changed since the request was created")
    validate_requested_agent(request)
    targets = resolve_priority_targets(request, route)
    primary = targets[0]
    request.update({
        "requested_agent_id": primary["agent_id"],
        "requested_agent_name": primary["agent_name"],
        "requested_agent_mobile": primary["agent_mobile"],
        "requested_delivery_mode": primary["delivery_mode"],
        "requested_web_username": primary.get("web_username") or "",
    })
    update_request(request["id"], {
        "requested_agent_id": primary["agent_id"],
        "requested_agent_name": primary["agent_name"],
        "requested_agent_mobile": primary["agent_mobile"],
        "requested_delivery_mode": primary["delivery_mode"],
        "requested_web_username": primary.get("web_username") or "",
    })
    live = show_management(route)
    previous_mode = request.get("previous_delivery_mode") or "mobile"
    requested_mode = request.get("requested_delivery_mode") or "mobile"
    if (
        route_matches(live, request["requested_agent_name"], request["requested_agent_mobile"], requested_mode, request.get("requested_web_username"))
        and priority_targets_match(live, targets)
    ):
        result = {"transaction_id": f"RECONCILED-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"}
        log.info("Reconciled already-applied route %s -> %s (%s), delivery=%s", route["did_e164"], request["requested_agent_name"], request["requested_agent_mobile"], requested_mode)
    else:
        if not route_matches(live, request["previous_agent_name"], request["previous_agent_mobile"], previous_mode, request.get("previous_web_username")):
            raise RuntimeError("live Asterisk route differs from both the recorded previous route and the requested target")
        for target in targets:
            # Mobile routing does not consume a browser endpoint; never convert an
            # unrelated agent's WebRTC identity to SIP just because of a legacy snapshot.
            if target["delivery_mode"] == "web":
                ensure_endpoint_mode({"requested_delivery_mode": "web", "requested_web_username": target["web_username"]}, route)
        result = run_management(request, route, targets)
    apply_db_state(request, result.get("transaction_id"))
    primary = targets[0]
    log.info("Applied route %s -> %s (%s), delivery=%s, web=%s, targets=%s, tx=%s", route["did_e164"], primary["agent_name"], primary["agent_mobile"], primary["delivery_mode"], primary.get("web_username") or "-", len(targets), result.get("transaction_id"))


def main():
    os.makedirs(os.path.dirname(LOCK_PATH), exist_ok=True)
    while True:
        try:
            request = claim_one()
            if request:
                try:
                    process(request)
                except Exception as exc:
                    log.exception("Route request %s failed", request.get("id"))
                    try:
                        update_request(request["id"], {"status": "failed", "error_message": str(exc)[:2000]})
                    except Exception:
                        log.exception("Could not mark failed request %s", request.get("id"))
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            log.warning("Polling failed: %s", exc)
        except Exception:
            log.exception("Unexpected worker error")
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
