# CallFlow ⇄ Zoho CRM integration

CallFlow logs its own calls into Zoho CRM **alongside SmartDial**. Nothing in
SmartDial, Zoho PhoneBridge (Setup → Channels → Telephony) or the `SMART`
connection is changed, so both systems can be used and compared on the
same Lead or Contact.

## How SmartDial works today (for comparison)

| | SmartDial | CallFlow (this integration) |
|---|---|---|
| Connection to Zoho | Zoho Marketplace extension “SMART DIAL for ZOHO” on **PhoneBridge**, plus a Zoho *Connection* called `SMART` (custom service, API key) for Deluge calls | Its own **Zoho OAuth client** (Self Client, refresh token) used by CallFlow’s server. It does not use PhoneBridge. |
| Click-to-call | PhoneBridge phone icon on every number | “Call via CallFlow” custom button → CallFlow agent dashboard → browser phone (Asterisk) |
| Inbound pop-up | PhoneBridge pop-up in Zoho | CallFlow browser phone rings (no Zoho pop-up) |
| Call log in Zoho | `Calls` record: Subject “Outgoing call to …”, `Call_Type`, `From_Number__s`/`To_Number__s`, `Who_Id` (Contact) or `What_Id` (Lead/Account) | Same fields, Subject prefixed **`[CallFlow]`**, plus `CallFlow_Call_ID`, `CallFlow_Disposition`, `CallFlow_Recording`, `CallFlow_Summary` |
| Recording | `Voice_Recording__s` → `phonebridge.zoho.in/…` | `CallFlow_Recording` → `…/api/zoho/recording?id=…&sig=…` (a signed link to the private Supabase file) |
| Unknown numbers | Agents create “NA”/“unknown” Leads from the pop-up | Call is kept in CallFlow as **No CRM match** until someone links it. You can switch on auto-creating a Lead in Settings. |
| AI notes | Zia fields (if enabled) | CallFlow transcript analysis summary + agent notes |

## Architecture

```
Asterisk ─▶ telephony_cdr_records ─┐   (DB triggers, never block the insert)
            call_recordings ───────┼─▶ callflow_zoho_calls  (queue + normalised call log)
            telephony_call_analyses┘            │
                                                ▼  Vercel Cron, every minute
                                   /api/zoho/sync-pending
                                   ├─ combine CDR legs + recording + AI summary
                                   ├─ agent → Zoho owner  (callflow_zoho_user_map)
                                   ├─ find the record: click-to-call → Contacts → Leads → Accounts (last 10 digits)
                                   ├─ create / update Zoho Calls record (tagged CallFlow_Call_ID)
                                   └─ fetch same-number Zoho calls ±24 h → SmartDial comparison
```

Everything new is prefixed `callflow_zoho_` (database) or lives in `api/zoho/`
and `src/**/Zoho*` (code). To remove the integration, turn off the switch on
the **Zoho CRM** page, or drop the three `callflow_zoho_*_enqueue` triggers.

### Database (Supabase project “Docflow”, already applied)

The SQL is in `docs/callflow_zoho_integration.sql`.

| Table | Purpose |
|---|---|
| `callflow_zoho_calls` | One row per call (Asterisk `linked_id`). Stores direction, status, caller/receiver/customer numbers, DID, agent, start/answer/end times, duration, talk time, recording id and link, notes, AI summary, the Zoho record (module, id, name), the Zoho call id, sync status, errors, and the SmartDial comparison. |
| `callflow_zoho_user_map` | CallFlow agent → Zoho user (call owner). Pre-filled by name/email. **Please confirm it.** |
| `callflow_zoho_users` | Cache of Zoho users. The worker refreshes it every 12 h. |
| `callflow_zoho_dial_intents` | Clicks on “Call via CallFlow”, so the next call to that number is linked to that exact record. |
| `callflow_zoho_sync_log` | Audit log of every lookup, create, update and error. |
| `callflow_zoho_settings` | On/off switch, whether to include missed calls, auto-create Lead, lookup order, debounce, `sync_since`. |
| `callflow_zoho_oauth_cache` | Cached access token. Readable by the service role only. |

`sync_since` was set when the migration ran, so **older calls are not pushed**.
Use **Zoho CRM → Settings → Queue today’s calls** to push today’s test calls.

### Zoho CRM fields (already created on Calls)

`CallFlow_Call_ID` (text), `CallFlow_Disposition` (text), `CallFlow_Recording`
(text: link), `CallFlow_Summary` (text area). They stay empty on SmartDial
calls. Add them to the Calls layout or a list view if you want to see them in
the UI (Setup → Modules and Fields → Calls).

## Setup (about 15 minutes)

### 1. Zoho OAuth client for CallFlow

1. Go to https://api-console.zoho.in → **Add Client** → **Self Client**.
2. Open **Generate Code** and use these scopes:
   `ZohoCRM.modules.ALL,ZohoCRM.users.READ,ZohoCRM.coql.READ`
   Set the duration to 10 minutes.
3. Within 10 minutes, exchange the code for a refresh token:
   ```
   curl -X POST "https://accounts.zoho.in/oauth/v2/token" -d grant_type=authorization_code -d client_id=… -d client_secret=… -d code=…
   ```
   Keep the `refresh_token`.

Create the client while logged in as a Zoho **admin**, so CallFlow can set
any user as a call's owner and read every Lead and Contact.

### 2. Vercel → Project → Settings → Environment Variables

| Name | Value |
|---|---|
| `CALLFLOW_ZOHO_CLIENT_ID` | from step 1 |
| `CALLFLOW_ZOHO_CLIENT_SECRET` | from step 1 |
| `CALLFLOW_ZOHO_REFRESH_TOKEN` | from step 1 |
| `CALLFLOW_ZOHO_ACCOUNTS_URL` | `https://accounts.zoho.in` (default) |
| `CALLFLOW_ZOHO_API_DOMAIN` | `https://www.zohoapis.in` (default) |
| `CALLFLOW_ZOHO_DEFAULT_OWNER_ID` | optional: Zoho user id that owns calls from unmapped agents |
| `CALLFLOW_ZOHO_LINK_SECRET` | optional: random string used to sign recording links (defaults to `CALLINGFLOW_INTEGRATION_SECRET`) |
| `CALLFLOW_PUBLIC_URL` | optional (defaults to `https://grow-brow-calling-flow.vercel.app`) |

These already exist and are reused: `CALLINGFLOW_SUPABASE_URL`,
`CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` (Vercel Cron
authenticates with it). The names don't clash with DocFlow's `ZOHO_*` secrets.

### 3. Deploy

Push to `main`. `vercel.json` adds a cron job that calls `/api/zoho/sync-pending`
every minute. Then check that it's working:

```
curl https://grow-brow-calling-flow.vercel.app/api/zoho/health
curl -H "X-CallingFlow-Secret: <secret>" "https://grow-brow-calling-flow.vercel.app/api/zoho/health?check=1"
```

### 4. Zoho button (optional, for click-to-call)

Go to Zoho CRM → Setup → Customization → Modules and Fields → **Leads** →
**Links and Buttons** → New Button, and set:

- Name: **Call via CallFlow**
- Placement: Details page (and/or list view)
- Action: **Open a URL**
- URL: copy it from **CallFlow → Zoho CRM → Settings & setup**.

Repeat for **Contacts**. SmartDial's phone icons are unaffected.

## Testing side by side

1. Open **CallFlow → Zoho CRM → Agents ↔ Zoho users** and confirm the mappings.
2. On a test Lead in Zoho, click **Call via CallFlow**. In CallFlow, click **Call now** and talk for about 20 seconds.
3. From the same Lead, place a SmartDial call using the PhoneBridge icon.
4. After about 2 minutes, the Lead's **Activities → Calls** shows both calls:
   - `[CallFlow] Outgoing call to …`, with the CallFlow fields filled in
   - SmartDial's `Outgoing call to …`
5. In **CallFlow → Zoho CRM → Calls**, expand the call to see:
   - the Zoho record and the Zoho call
   - the recording link and notes
   - a table of every Zoho call for that number in the last ±24 h, labelled SmartDial or CallFlow

   Add notes there to see Zoho update within a minute.
6. Test an inbound call: call a CallFlow DID from a number that is on a Lead or Contact. Then call from a number that isn't in Zoho. It should show as **No CRM match**; paste a Lead URL to link it.

## Operational notes

- Calls are pushed about 90 s after the last CDR leg, so that Asterisk's multiple legs become one Zoho call. The recording and AI summary are added to the same Zoho call when they arrive.
- Missed inbound calls are logged as `Missed`. Unanswered outbound calls are logged as `Outbound` with 00:00, the same as SmartDial. You can turn this off in Settings.
- Failures retry with backoff, up to 8 attempts, and then show as **Failed** with the Zoho error. **Re-sync now** requeues a call.
- The CallFlow web app has no user authentication, the same as the existing telephony pages. The new browser actions (notes, link record, mapping, settings, queue) use narrowly-scoped `callflow_zoho_*` RPCs. Zoho secrets are only held on the server.
