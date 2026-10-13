# Mobile pickup fix (2026-10-12)

Mobile pickup = an inbound call to a DID is forwarded by Asterisk to the agent's mobile over the Airtel trunk
(the alternative is browser pickup, `PJSIP/ETL_Corb_N`). It stopped working after 2026-10-08. Two separate problems were found.

## Problem 1 — switching an agent to mobile pickup failed (app → worker)

**Symptom:** choosing mobile pickup, or making a mobile-mode agent the owner of a DID, showed "Failed" on Numbers & routing.
The DID kept its old routing.

**Cause:** the routing worker (`ops/routing_sync_worker.py`, unit `elt-routing-sync`) passed `--web-username ""` to
`manage-asterisk.sh` for mobile primaries. The script splits that into zero values and rejects it:
`E_ARGUMENT_COUNT_MISMATCH: --web-username must contain one value`. It exits before touching Asterisk
(`deployment: not_run`). Before the 2026-10-09 worker change, mobile requests carried a browser username and succeeded
(46 applied); after it, all 9 mobile requests failed.

**Fix:** omit `--web-username` when the primary has no browser username. The script treats the flag as optional and leaves the
stored value alone. Regression test: `test_mobile_primary_omits_web_username` in `ops/test_routing.py`.

**Verified:** after deploying the worker, a mobile request for `+911144454641` applied with no error and the route showed `mobile`.

## Problem 2 — Airtel refused the forwarded call (Asterisk → Airtel)

**Symptom:** the DID was routed correctly and Asterisk dialled the agent's mobile, but the call ended with NO ANSWER after
0 seconds. The customer's call was then dropped (`403`, Q.850 cause 21). The agent's phone never rang.

**Cause:** the forwarded leg carried the **customer's number** as caller (SIP `From` and `P-Asserted-Identity`).
Airtel answered `407 Proxy Authentication Required` with `Warning: 399 … "IP association no match, user not registered"`.
Airtel only accepts calls that present the registered pilot number `+911144454647`. Browser-to-customer outbound calls
already set the pilot, which is why they kept working. (Why Airtel accepted customer numbers until 2026-10-08 is not known.)

**Evidence:** an Asterisk test call with caller ID set to the pilot rang the agent's phone and connected; with the customer
number it was rejected.

**What did not work (and why):**
- Defining the `b(elt-inbound-airtel-predial^s^1)` hook with `Set(CALLERID(num)=pilot)`: it runs on the outgoing channel and the
  INVITE still carried the customer number.
- Using `B(...)` (runs on the calling channel): Airtel accepted it, but it changes the call's caller ID, so the call log
  recorded the pilot as the caller for answered and unanswered calls. Restoring it afterwards did not fix the main record.

**Fix (live on the server):**
1. New endpoint `airtel-forward-endpoint` in `/etc/asterisk/elt/pjsip-airtel-forward.conf` (included from `pjsip.conf`).
   Same trunk, auth, proxy and media settings as `airtel-endpoint`, plus `from_user=+911144454647` and `send_pai=no`.
2. `[elt-inbound-airtel-predial]` in `/etc/asterisk/elt/extensions-airtel-predial.conf` (included from `extensions.conf`):
   `Set(PJSIP_HEADER(add,P-Asserted-Identity)=<sip:+911144454647@dl.ims.airtel.in>)`, then `Return()`.
3. The 20 mobile `Dial` lines in `extensions-inbound.conf` (10 per bridge context) dial
   `PJSIP/<number>@airtel-forward-endpoint` and keep the `b()` hook.

The call itself keeps the customer's caller ID, so the call log, recordings and Zoho sync still see the real number.
Only the leg to the agent's mobile presents the pilot.

**Verified:** calls to `+911144454642` rang the agent's mobile, and the call records show the real customer number as caller
with destination channel `PJSIP/airtel-forward-endpoint-…`. An unanswered call rang the full 15 seconds, then ended.

**Not yet verified:** an *answered* call on the final setup (status, billable seconds), and that the dialplan edit survives
later routing changes made in the app.

## Behaviour to know about
- The agent's phone shows the **pilot number**, not the customer's. The customer's number is in the call log and recording name.
- Priority chain: each agent is tried once; a non-answer moves to the next; at the end of the list the call hangs up.
  There is no wrap-around. A tested patch for that exists but was not applied (`docs/fixes/chain-patch.sed`, local only).
- Declined or unanswered calls end within the ring time; the calling side may keep ringing briefly until its carrier releases it.

## Files and where they live
| Where | What |
|---|---|
| repo `ops/routing_sync_worker.py`, `ops/test_routing.py` | Problem 1 fix (deployed by copying to `/opt/elt-routing-sync/` and restarting `elt-routing-sync`) |
| server `/etc/asterisk/elt/pjsip-airtel-forward.conf`, include in `/etc/asterisk/pjsip.conf` | new trunk endpoint |
| server `/etc/asterisk/elt/extensions-airtel-predial.conf`, include in `/etc/asterisk/extensions.conf` | PAI hook |
| server `/etc/asterisk/elt/extensions-inbound.conf` | 20 patched `Dial` lines |
| installer `/home/ubuntu-tel/Telephony-v0.4/templates/…` | **not patched yet** — a fresh install or full redeploy would undo Problem 2's fix |

Backups with timestamps sit next to each server file (`.bak-*`).

## Rollback
Restore the timestamped `.bak-*` copies of `extensions-inbound.conf`, `extensions-airtel-predial.conf` and `pjsip.conf`, run
`asterisk -rx "dialplan reload"` and `asterisk -rx "module reload res_pjsip.so"`. For the worker, restore
`routing_sync_worker.py.bak-<date>` and `systemctl restart elt-routing-sync`.

## Follow-ups
- Patch the `Telephony-v0.4` installer templates (and `extensions.conf`/`pjsip.conf` templates for the two includes).
- Confirm an answered call and persistence after a routing re-save.
- Failed routing requests leave the priority rows changed in Supabase and the UI shows only "Failed" (not the error text).
- Ask Airtel whether forwarding with the original caller ID can be allowed; it would remove the pilot-number limitation.
