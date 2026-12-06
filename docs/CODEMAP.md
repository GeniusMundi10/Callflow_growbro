# CODEMAP — Callflow

> Read this first. 10-minute orientation. Source of truth for *where things live*.
> Keep it current: run `npm run map:check` after any pull/merge/new file (see "Keeping this fresh").
> Ledger revamp steps 1-5 + mobile sync activity (per-call queue, counters, animations; `?only=sync&sim=1` in dev-shell.html) + admin Operations overview (tokens, primitives, shell, agent calling desk + incoming overlay, call logs + intelligence, `/admin` overview with hour chart, 7-day max range) 2026-10-19. WhatsApp recorder module (android/recorder) 2026-10-20. Sync rejection + recorder scope/naming 2026-10-20. Lead Journey (admin Clients / agent Contacts rebuilt, stored lead owner + reassignment history, Playwright e2e) 2026-10-22. Last full audit: 2026-10-17 (per-call Reanalyze on /api/analytics/retry; 5 s mobile sync, unified recording names, folder-driven import; username login added; HR/Ops teams + Minutes of Meeting analysis) @ `origin/main` (v1.8.0, Play release prep) merged with the performance pass (shared layout, query hooks, code splitting, day-wise call paging) + signup teams (marketing/admin/founders_office/accounts/technical, all on the MoM route) (2026-10-27) (branch `Rumman/fixes`).
> Last full audit: 2026-12-06 (shared-phone calls are assigned to the agent who named themselves: `assignSharedPhoneAgent`, migration `20261206120000`). Earlier: 2026-12-05 (merged main + Rumman/fixes; checked the live database: analysis queue not installed). Earlier: 2026-12-04 (ElevenLabs transcription webhook, whole-file requests, keyterms off by default). Earlier: 2026-10-27 (merged origin/main: ElevenLabs Scribe, skip filter, 3-try retries, pgmq worker, retry-failed, callerNameFor; Lead Journey replaces Clients/Contacts; Reanalyze = Retranscribe (admin) / Reanalyze / Cancel; skipped calls show Summary + Transcript only). Earlier: 2026-10-26 (WhatsApp call number/direction from notification listener, app 1.8.1; analytics: 3-try capped retries, skip-before-paying filters, ElevenLabs Scribe provider, gpt-6-luna for all OpenAI text calls, Reanalyze reuses transcript, call-log status UI; pgmq queue + worker, ffmpeg long-call split, ELT context in analysis prompt; earlier: 2026-10-17 (per-call Reanalyze on /api/analytics/retry; 5 s mobile sync, unified recording names, folder-driven import; username login added; HR/Ops teams + Minutes of Meeting analysis) @ `origin/main` (v1.8.0, Play release prep) merged with the performance pass (shared layout, query hooks, code splitting, day-wise call paging) (branch `Rumman/fixes`).)

## 1. What it is
A browser + Android softphone and call-ops console for ELT Corporate sales agents.
Agents place/receive calls in the browser (SIP.js → Asterisk over WSS) or on mobile; admins manage numbers, routing, agents,
call logs/recordings, AI call analytics and Zoho CRM sync. Brand (UI and Android app): "Callflow"; the Android package id stays `com.geniusmundi10.salesflow` so phones update in place.

## 2. Big picture

```mermaid
flowchart LR
  subgraph Client["Client (React + TS, Vite) — src/"]
    UI[Pages + Components]
    CTX[Contexts: Auth / Data / WebCall / Toast / Appearance]
    LIB[lib/*: telephony, auth, zohoSync, mobileBackground]
    UI --> CTX --> LIB
  end
  subgraph Android["Android shell (Capacitor 8) — android/"]
    PLUG[MobileCallSyncPlugin.java\ncall log + recording folder]
  end
  subgraph Vercel["Vercel serverless — api/ (+2 crons /min)"]
    A1[/api/webrtc/credentials/]
    A2[/api/auth/register/]
    A3[/api/mobile/import/]
    A4[/api/analytics/*/]
    A5[/api/zoho/*/]
    A6[/api/operations/health/]
  end
  SB[(Supabase: Postgres + Auth + Storage)]
  subgraph PBX["Asterisk PBX server — ops/ (Python daemons)"]
    UP[recording_uploader.py]
    EV[telephony_event_sync.py]
    RT[routing_sync_worker.py]
  end
  AST[Asterisk\ntelephone.eltcorporate.com]
  OAI[OpenAI gpt-6-luna]
  EL[ElevenLabs Scribe]
  ZOHO[Zoho CRM]

  LIB -- "REST/RPC with user JWT (RLS)" --> SB
  CTX -- "SIP over WSS :8089" --> AST
  LIB --> A1 & A2 & A3 & A6
  PLUG <--> LIB
  A1 & A2 & A3 & A4 & A5 & A6 -- "service-role key" --> SB
  A4 --> OAI
  A4 --> EL
  A5 --> ZOHO
  UP -- "CDR + WAV upload" --> SB
  EV -- "CDR/CEL events" --> SB
  RT -- "poll routing_change_requests,\nrewrite Asterisk config" --> AST
  RT <--> SB
  AST --- UP & EV
```

**Three runtimes, one database.** Supabase is the integration bus: the PBX daemons write call data in, serverless jobs enrich it
(transcribe → analyze → push to Zoho), the React app reads it out.

## 3. Pages (React Router, `src/App.tsx`)

| URL | Guard | Component | Data it pulls |
|---|---|---|---|
| `/` | public | `RootRedirect` → `HomePage` (anon) or → `/admin` / `/agent` | – |
| `/home` | public | `pages/HomePage.tsx` (landing) | – |
| `/login` | public | `pages/Login.tsx` (sign-in by email or username + self-registration → `/api/auth/register`) | auth |
| `/admin` | admin | `admin/AdminDashboard.tsx` | `useCalls` (`fetchCallDay`), `fetchRoutes`, `/api/operations/health` (60 s refresh) |
| `/admin/calls` | admin | `admin/CallLogsPage.tsx` (+`ZohoCallPanel`) | `useCalls` (`fetchCallDay`), `fetchZohoCallsByKeys` |
| `/admin/numbers` | admin | `admin/NumbersPage.tsx` (numbers, routing, priority targets) | routes, agents, routing requests, priority targets |
| `/admin/agents` | admin | `admin/AgentsPage.tsx` | agents, recordings, routes |
| `/admin/clients/:key?` | admin | `LeadJourneyPage.tsx` (`role="admin"`): lead list + lead journey (calls, intelligence, rail, Routing, Reassign). `:key` = last 10 digits of the number | `recordingSummariesQuery`, `leadSignalsQuery`, `leadAssignmentsQuery`, `leadCallsQuery(key)`, `leadHistoryQuery(key)`, agents, routes, priority targets |
| `/admin/zoho` | admin | `admin/ZohoSyncPage.tsx` | zoho calls/settings/log/user map |
| `/agent` | sales_agent | `agent/AgentDashboard.tsx` — **calling desk**: `DashboardPhone`, `MobileCallSyncPanel`, `ZohoDialBanner` | `useWebCall`, routes, call preference |
| `/agent/calls` | sales_agent | `admin/CallLogsPage.tsx` with `agentOnly` | `useCalls(agentName)` |
| `/agent/personal` | sales_agent | `agent/PersonalContactsPage.tsx` (Android only; opened from `PersonalContactsCard` in the sync panel): choose personal contacts that are never synced | plugin `getPersonalContacts` / `setPersonalContacts` / `listPhoneContacts` (phone only) |
| `/agent/contacts/:key?` | sales_agent | `LeadJourneyPage.tsx` (`role="agent"`): own leads only (owned, or unowned and called by them), reassignment history, no Routing/Reassign | same as Clients minus routing + `useWebCall` |
| `/agent/recordings` | sales_agent | redirect → `/agent/calls` | – |
| `*` | – | redirect → `/` | – |

Guard = `routes/ProtectedRoute.tsx` (role mismatch bounces to the user's own home). Nav lists live in `components/Sidebar.tsx` (+`MobileNav.tsx`).
Shell = `DashboardLayout`, a **layout route** (one per role, wrapped in `ProtectedRoute`): Sidebar + Topbar + MobileNav + CorporateFooter mount once and pages render into its `<Outlet/>`, so navigation never remounts the chrome. Topbar title comes from the path (`TITLES` map in DashboardLayout); scroll resets on page change. Every page is `React.lazy` (one chunk each; `PageFallback` while loading). Cold start renders from the saved user (`peekStoredUser`); `restoreSession` confirms in the background and `startSessionKeeper` keeps the token fresh.

Provider order (App.tsx): `QueryClient > BrowserRouter > Toast > Auth > SetupGate > WebCall > Routes`.

## 4. API endpoints (`api/**`, Vercel functions; web rewrite excludes `/api`)

| Endpoint | Method | Auth | What it does |
|---|---|---|---|
| `/api/webrtc/credentials` | POST | Supabase user JWT | Looks up the caller's browser SIP endpoint (route/agent) and returns SIP creds from `WEBRTC_ENDPOINT_PASSWORD` |
| `/api/auth/register` | POST/OPTIONS | public (dup-checks) | ELT self-registration: validates, checks `sales_agents` dupes, Supabase `/auth/v1/signup` |
| `/api/mobile/device-token` | POST/OPTIONS | user JWT or device token | Issues the 60-day device token the Android background worker uses; the worker renews its own token when <30 days are left (`renewTokenIfDue`), so sync never lapses for an active agent |
| `/api/mobile/work-numbers` | GET/OPTIONS | user JWT or device token | ELT's own numbers (last 10 digits of every DID/website number) + `sync_all` (this agent's company-phone flag) |
| `/api/mobile/import` | POST/OPTIONS | user JWT **or device token** | Mobile (Android) call + recording import: creates upload slot in `call-recordings`, writes `call_recordings`/CDR (`_lib.ts` helpers) |
| `/api/operations/health` | GET | admin JWT (`CALLINGFLOW_ADMIN_EMAIL`) | Sanitized pipeline counts (uploads, transcripts, route sync) |
| `/api/analytics/analyze` | POST | integration secret | Process one recording now |
| `/api/analytics/webhook` | POST | integration secret | Enqueue/process on upload event |
| `/api/analytics/elevenlabs-webhook` | POST | `ElevenLabs-Signature` HMAC (`ELEVENLABS_WEBHOOK_SECRET`) | Async transcription result or failure from ElevenLabs: stores the words on the waiting row (matched by `webhook_metadata` recording id + job) and queues it. Web-standard handler (raw body), so the Vite dev API does not serve it |
| `/api/analytics/worker` | GET/POST | `CRON_SECRET` (Bearer) | **Queue worker**, woken by the DB (`pg_net`) when a recording is queued: leases ONE job from the `call_analysis` pgmq queue, runs `processRecording` with a 100 s budget, then archives it or (out of time, progress saved) re-queues it at once. ≤ 6 at a time (cap in `analysis_queue_read`) |
| `/api/analytics/process-pending` | GET/POST | `CRON_SECRET` — cron (still every minute until the queue is verified, then `*/10`) | **Slow sweep**: re-wakes queue workers, then claims pending/failed-retryable/stale rows and runs them (max 120 s). Safety net for retries on backoff, stale locks, uploads that never reached the queue |
| `/api/analytics/retry` | POST | user JWT (admin or the recording's own agent) | Retry one recording's analysis; `force:true` = **Reanalyze** a completed one (`resetForReanalysis`: keeps the saved transcript, only the analysis re-runs; admin-only `retranscribe:true` wipes it; 60 s cooldown → 409). A plain Retry on a parked call (3 tries used) gives it 3 more. Call logs "Reanalyze" button |
| `/api/analytics/retry-failed` | POST | user JWT (admin only) | Admin button on Call logs: every call of today (IST) whose analysis failed goes back to pending (fresh 3 tries), is queued in pgmq and the workers are woken once. Locally (no `VERCEL` env) it runs 5 inline instead, because the queue wakes the production workers |
| `/api/analytics/retag` | POST | admin JWT or `CRON_SECRET` | **Tag backfill**: tags already-analysed calls from their saved transcripts (text only). `dryRun` (default true) returns counts + token estimate (+ cost when `priceInPerMillion`/`priceOutPerMillion` given). Transcripts too short for the model are tagged by rule. Covers every department's calls (sales analyses and HR/Ops/other minutes). Repeat until `remaining` is 0. |
| `/api/analytics/tags` | POST | user JWT (admin or the call's own agent) | Manual tag edit `{recording_id, dimension, tags}`; `tags:null` returns to the AI's tags. |
| `/api/analytics/client-tags` | POST | user JWT (admin, or an active agent who has called the number) | A person's decision about a CLIENT: `set_stage`, `resolve_objection`, `remove_service`, `reset`. Stored in `client_tag_overrides`; the client state itself is derived, never stored. |
| `/api/analytics/status/[recording_id]` | GET | – | Public-safe analysis status/result |
| `/api/analytics/health` | GET | – | Liveness |
| `/api/zoho/sync-pending` | GET/POST | cron — **every minute** | `runSync`: pushes call logs to Zoho (max 60 s) |
| `/api/zoho/recording` | GET | HMAC signature | Signed redirect to private Supabase recording (link placed in Zoho) |
| `/api/zoho/health` | GET | – | Config presence flags |

Shared: `api/_lib/nativeCors.ts` (CORS for the Capacitor origin), `api/zoho/_lib/*`, `api/analytics/_lib/callAnalytics.ts` (+ `audioConvert.ts` ffmpeg decode, `eltContext.ts` prompt context, `minutes.ts`, `adminAuth.ts` (admin check for retry-failed), `openaiModel.ts` single OpenAI text model `gpt-6-luna`, `callFilter.ts` skip-before-paying checks, `elevenLabs.ts` Scribe provider with speaker labels). Retries: 3 tries (2 min, 10 min, then parked = "Needs attention", only the Retry button restarts it); Reanalyze keeps the saved transcript.
Dev/typecheck: `npm run typecheck:api` (tsconfig.api.json). Handlers are plain `(req, res)`; no framework.

## 5. Core flows

**Browser call (agent).** `WebCallContext` (934 lines — the heart of calling) → POST `/api/webrtc/credentials` → SIP.js registers to
`wss://telephone.eltcorporate.com:8089/ws` → dial/answer/hangup, call phase/progress (`lib/callProgress.ts`), ringtone/audio unlock,
single-tab ownership via localStorage lock `callingflow-webrtc-lock:<agent>` (15 s TTL). UI: `DashboardPhone`.

**Call record ingestion.** Asterisk → `ops/telephony_event_sync.py` (CDR/CEL → `telephony_cdr_records`, dedupes duplicates) and
`ops/recording_uploader.py` (WAV → bucket `call-recordings` + `call_recordings` row) → `telephony_call_identities`.

> **Live database, checked 2026-12-05:** migration `20261026120000_call_analysis_queue` is **not applied** (no `pgmq`, no `analysis_queue_*` functions). `pushJob` fails silently and the minutely `process-pending` sweep does all the processing.

**Shared-phone assignment (analysis worker).** After the model returns `agentName`, `assignSharedPhoneAgent` (`api/analytics/_lib/callAnalytics.ts`) asks the DB's `resolve_spoken_agent` for one clear active sales agent; for a call recorded under `Phone1..8` it rewrites `agent_name` on `telephony_cdr_records` (same `linked_id`), `telephony_call_identities` and `call_recordings` (last, so a half-done run is repaired next time), only where the phone's name still stands. The handset stays in `agent_number`. It runs before the analysis is saved, so the CRM/Zoho triggers see the person. Best effort: any error leaves the call on the phone.

**Analytics.** Upload finalize (`api/mobile/import.ts` / webhook → `enqueueRecording`) → row + `pushJob` → pgmq queue `call_analysis` (migration `20261026120000_call_analysis_queue`; RPC wrappers `analysis_queue_*`) → `analysis_wake_workers()` posts to `/api/analytics/worker` via `pg_net` (needs vault secrets `analysis_worker_url`/`analysis_worker_secret`; no-op without them) → worker: claim row → download → transcribe (ElevenLabs Scribe only, the original file in ONE request, no keyterms by default). Async: job id saved in `transcription_checkpoint` (`v:"scribe-async"`) → file sent with `webhook=true` → row waits `pending` → `/api/analytics/elevenlabs-webhook` stores the words and queues it; nothing delivered after 10 min = fetched by `transcription_id` every 5 min, given up after 90 min. Without `ELEVENLABS_WEBHOOK_ID` + `_SECRET` it is one direct request. Client-side chunking (`_lib/scribeChunks.ts`, `_lib/scribeLong.ts`, `_lib/audioConvert.ts`) is unused, kept for another provider → Hinglish conversion with a per-line check (`_lib/hinglish.ts`) → GPT analysis (sales fields, lead score, efficacy metrics from `docs/call-scoring-rules.md`, prompt extended with `_lib/eltContext.ts` = `docs/elt-sales-context.md` and the active sales-team names (`rosterNote`, for `spoken_agent_name`); `sanitizeAnalysis` drops evidence-less "negative" flags and fixes follow-up dates; phone = `customerNumber`) → `telephony_call_analyses`. **Time budget:** every run has `RUN_BUDGET_MS` (100 s of Vercel's 120 s): no analysis starts with too little left; the saved transcript is kept, the row stays `pending` and the worker re-queues it immediately. OpenAI 429 billing errors (`credit_balance_exhausted`) retry in 30 min WITHOUT counting toward the 6 attempts. If the queue is not installed, `pushJob` fails silently and the sweep still processes the row. Pure scoring logic is in `callAnalytics.ts` (tested).

**Signup username picker.** Signup form order: email -> full name -> username -> mobile -> team -> password. Anon RPCs `username_suggestions(name,email)` and `username_available(username)` (migration `20261017130000_signup_username_picker`; `auth.ts` `usernameSuggestions`/`usernameAvailable`) prefill/validate live; the submit button stays disabled until the username is available and all fields validate. `/api/auth/register` re-checks availability (409 if taken) and sends `username` in auth metadata; `user_profiles_autocreate` uses it, falling back to `pick_username` on a race. Deploy the migration BEFORE the API/UI (the endpoint fails closed if the RPC is missing).

**HR / Ops teams (MoM).** Signup has a Team select (sales/hr/ops) -> auth metadata `team` -> `sales_agents.team` (trigger, migration `20261017120000_hr_ops_minutes`). Login role stays `sales_agent` (same desk); `User.team` carries the team. In `processRecording`, after transcription, `agentTeam(recording.agent_name)` routes hr/ops calls to `api/analytics/_lib/minutes.ts` (`analyzeMinutes`/`normalizeMinutes`) -> `telephony_call_minutes`; the analysis row is completed with `analyzed_by = "CallingFlow MoM"` and `metric_evaluations = []` (non-null so the scoring-backfill sweep skips it). Call logs show `MinutesPanel` instead of the sales insights. Lookup failure falls back to the sales analysis. Not yet: Zoho sync is not gated by team, admin UI to change a team (SQL), cross-call next-steps page.

**Signup username picker.** Signup form order: email -> full name -> username -> mobile -> team -> password. Anon RPCs `username_suggestions(name,email)` and `username_available(username)` (migration `20261017130000_signup_username_picker`; `auth.ts` `usernameSuggestions`/`usernameAvailable`) prefill/validate live; the submit button stays disabled until the username is available and all fields validate. `/api/auth/register` re-checks availability (409 if taken) and sends `username` in auth metadata; `user_profiles_autocreate` uses it, falling back to `pick_username` on a race. Deploy the migration BEFORE the API/UI (the endpoint fails closed if the RPC is missing).

**Teams (MoM for all non-sales).** Signup has a Team select (`TEAMS` in `lib/registration.ts`: sales, hr, ops, marketing, admin, founders_office, accounts, technical) -> auth metadata `team` -> `sales_agents.team` (trigger, migrations `20261017120000_hr_ops_minutes`, `20261027120000_signup_teams` · `20261028120000_call_tags` · `20261028130000_call_tags_lead_action` · `20261028140000_client_tag_overrides` · `20261029100000_call_types_unrelated`). `admin` team is only a label: the login role is never elevated by signup. Login role stays `sales_agent` (same desk); `User.team` carries the team. In `processRecording`, after transcription, `agentTeam(recording.agent_name)` routes every non-sales team's calls to `api/analytics/_lib/minutes.ts` (`analyzeMinutes`/`normalizeMinutes`) -> `telephony_call_minutes`; the analysis row is completed with `analyzed_by = "CallingFlow MoM"` and `metric_evaluations = []` (non-null so the scoring-backfill sweep skips it). Call logs show `MinutesPanel` instead of the sales insights. Lookup failure falls back to the sales analysis. Not yet: Zoho sync is not gated by team, admin UI to change a team (SQL), cross-call next-steps page.

**Zoho sync.** `callflow_zoho_*` tables (+RPC `callflow_zoho_claim_due`) → cron `sync-pending` → `syncWorker.processCall` builds a
call via `callBuilder` → matches Lead/Contact/Account/Deal by phone (`zohoClient.findRecordByPhone`) → creates/updates Zoho Call
with signed recording link. Reverse: Zoho "Call via CallFlow" link → `captureZohoDialFromUrl` (survives login) → `ZohoDialBanner`
→ `registerZohoDialIntent`. Details: `docs/zoho-crm-integration.md`.

**Routing changes (admin).** `NumbersPage` → `createRoutingChangeRequest` / `saveRoutePriorityTargets` (RPC) → row in
`routing_change_requests` → `ops/routing_sync_worker.py` polls (5 s), claims (expired-claim recovery), rewrites Asterisk
PJSIP/dialplan via `manage-asterisk.sh`, calls RPC `apply_routing_request`. Browser vs mobile delivery per agent
(`agent_call_preferences`, `web_username` endpoints are unique per agent).

**Mobile (Android) — background sync.** First launch: `SetupGate` asks every permission once (mic, phone/call log, notifications, recording folder, battery). After an agent signs in, `ensureBackgroundSync` gets a 60-day **device token** from `POST /api/mobile/device-token` (HMAC of the service key; works only on `/api/mobile/import`) and stores it natively (`saveSyncConfig`). Native, no WebView needed: `PhoneStateReceiver` (call ended) → `SyncScheduler` (WorkManager, **no timer**: +90 s after a call-ended broadcast; Android's call-log content trigger as a second event source, re-armed by each run; retry in 3 min if the recording is not there yet; one catch-up whenever the app opens) → `CallSyncWorker` reads the call log, pairs answered calls with the recorder's files (`RecordingMatcher`, ±15 min or number in file name), POSTs `/api/mobile/import`, streams the file to the signed upload URL, finalizes (→ analytics queue). A notification shows only while uploading. **Length rule:** calls shorter than 10 s (incl. missed/rejected) are never uploaded (`MIN_CALL_SECONDS` in `_lib.ts` and `CallSyncWorker`). **Privacy rule:** a handset call is uploaded only if it involves an ELT number, OR the agent's `sales_agents.sync_all_calls` (admin toggle on Agents page, "Company phone") is true; enforced on the phone (`CallSyncWorker`, rules cached 15 min, fail closed) AND server-side (`mayStoreCall` in `api/mobile/import.ts`). Turning the flag on rewinds the 3-day window so skipped calls are picked up. **Source phones:** `sales_agents.lead_source` / `account_code` (migration `20261104120000_agent_lead_source`; Phone1–8 = dedicated SIMs, one per lead source) become the synced call's `source_name` / `account_code` (fallback "Mobile handset"). The server skips the phone copy when the PBX already has an ANSWERED leg to that agent (`pbxAlreadyHasCall`), so DID-forwarded calls are not duplicated. State (token, folder, done ids, last result) is in SharedPreferences `salesflow_mobile_sync`.

**WhatsApp call details (opt-in, app 1.9.7).** Ported from the old 1.8.1 branch work. `WhatsAppCallListener` (NotificationListenerService, only after the agent enables Notification access) keeps, for 3 days on the phone, the title/direction/time of WhatsApp's own call notification (`WhatsAppCalls`, JVM-tested). `CallSyncWorker.addWhatsAppDetails` matches it to a helper-recorded WhatsApp file and fills only gaps: direction, the number when the title is a number (unsaved contact), else a contacts lookup of the name. Plugin: `openNotificationAccess`, `whatsappAccess` in setup status; web: `WhatsAppCallDetailsCard` (hidden on APKs that do not report it). Number lookup for a name: WhatsApp's own contact entry first (`vnd.com.whatsapp.profile`, `<number>@s.whatsapp.net`), then the phone numbers saved under the name; two different numbers for one name stay blank.

**Personal contacts (never synced).** Agent-chosen list kept on the phone only (`SyncStore.personalContacts`, prefs file `salesflow_personal`, key `list:<agentId>`; never sent to the server). `CallSyncWorker` checks `SyncRules.isPersonal` (last-10-digits match; saved name only when the call has no usable number) before any file is matched/read/uploaded, for call-log calls and standalone (WhatsApp) files, and again just before `importCall`; a skipped call is marked done and never retried, even if the contact is removed later. Empty/unreadable list = nothing blocked (older behaviour unchanged). Plugin: `getPersonalContacts`, `setPersonalContacts` (replaces the list, drops queued items), `listPhoneContacts` (needs READ_CONTACTS). Web: `lib/personalContacts.ts` (+test), `PersonalContactsPage`, `PersonalContactsCard` (hidden on APKs without the methods). App 1.9.7 (versionCode 24). No server/DB change.

**Auth.** `lib/auth.ts` talks to Supabase Auth REST directly (no supabase-js): password sign-in, refresh, session in localStorage
(`calldesk.auth.v1`, `calldesk.user.v1`). Role resolution: email `priya.nair@eltcorporate.com` (hardcoded `ADMIN_EMAIL`) = admin,
everyone else must exist in `sales_agents` = sales_agent; `user_profiles` (own row via RLS) adds admins by `role` and blocks `active = false`.
**Username login:** the sign-in field takes an email or a username; `resolveLoginIdentifier` calls the anon RPC `resolve_login_email` (username -> email, unknown -> generic error). Usernames: first name -> +last initial -> +number, case-insensitive; every auth user has one (backfilled; trigger `user_profiles_autocreate` covers new agent signups); admin renames by SQL. Admin email is also hardcoded server-side default in `api/analytics/retry.ts`
and `api/operations/health.ts` (override with `CALLINGFLOW_ADMIN_EMAIL`).

## 5b. Who decides a call's state (start / end / fail / unanswered)
There is **no single owner**. Four independent mappers; the PBX (CDR `disposition`) is the source of truth for history.

| Layer | Where | Rule |
|---|---|---|
| Live, browser (agent's screen) | `lib/callProgress.ts` `sipProgress`/`sipFailure` + `WebCallContext.tsx` (Inviter `onProgress`/`onReject`, `stateChange`) | SIP 180→ringing, 183→progress, Established→connected, Terminated→ended. 486/600/Q850-17→busy; 603→declined; 408/487→no-answer; 404/480/503…→unavailable; 401/403→failed |
| Persisted, PBX calls | `ops/telephony_event_sync.py` (CDR csv → `telephony_cdr_records.disposition`; CEL → `telephony_call_events`) + `ops/recording_uploader.py` (`call_status`) | Raw Asterisk disposition: ANSWERED / NO ANSWER / BUSY / FAILED / CONGESTION. Duplicate legs: answered > billable > duration |
| Persisted, mobile calls | `api/mobile/import.ts` `answeredFor` | `call_type=="answered" && duration>0` → ANSWERED else NO ANSWER (mobile has no BUSY/FAILED) |
| Display | `lib/telephony.ts` (`isAnswered`, `choosePrimaryCdr`, `recordingIsAnswered`) + `CallLogsPage.tsx` (`answered()`, `failed()`) | UI promotes a call to ANSWERED if the CDR says so **or** its recording has audio (>44 bytes) |
| Zoho | `api/zoho/_lib/callBuilder.ts` `statusFrom`/`zohoCallType` | ANSWERED→answered; BUSY→busy; inbound FAILED/CONGESTION/other→**missed**; outbound→failed/congestion/no_answer |

Start/end times come from CDR `started_at/answered_at/ended_at` (IST → UTC in the sync worker). Live-state and persisted-state are never reconciled: a call the browser showed as "failed" is whatever Asterisk later writes to the CDR.
On a shared source phone (`Phone1..8`) the analysis worker now rewrites the call's agent to the matched person (`assignSharedPhoneAgent`, see §5), so new calls are simply theirs everywhere. Calls analysed before that still show `Name (PhoneN)`: `assembleCalls` sets `matched_agent` from `spoken_agent_name` (`matchSharedPhoneAgent`, display only; filters, counts and scoping use `agent_name`).
Duplicate rule copies (`isAnswered`/`choosePrimaryCdr` in telephony.ts **and** callBuilder.ts) must be changed together.

**Live data (replaces polling).** Page data lives in the react-query cache, read with `useQuery` (`lib/queries.ts` + query options exported from `telephony.ts`), never in page state: revisiting a page paints from memory at once. Flow: DB change → realtime hint → `invalidateTable` + `emitTopic` → `TOPIC_QUERIES` invalidates the mapped query keys (refetches only queries on screen; others refetch on next view) → REST. Writes are optimistic via `patchQuery` (returns a rollback). Call tables are targeted: the event row's keys (`queueCallChange`) → `subscribeCallChanges` in `queries.ts` → `fetchCallsForChanges` refetches only those calls → `applyCallChanges` patches every on-screen `["calls", agent|null]` cache entry in place (full refetch of the newest day only on resume/reconnect/delete/bursts >40 keys). Socket down → slow 2 min fallback; logout → `clearLiveCache`. Topics: calls, routes, prefs, routing, zoho. `supabaseFetch` GETs for routes/history/clients/agents go through `cached()`. Egress rules (Supabase Free plan was blocked with 402 `exceed_egress_quota`): call lists page by **India calendar day** (`fetchCallDay`: a 1-row probe finds the newest day with calls before the cursor, so empty days are skipped; one request per table per day, capped at 1000 rows): the newest day paints first, 1 older day (yesterday) fills in the background once per cache entry; the dashboard's "Last 7 days" and scrolling load further days on demand (`loadOlderCalls`, shared with scroll), refreshes refetch only the newest day; Call logs show one day at a time and reveal/fetch the previous day near the bottom (search/filters cover all loaded days, and only the button walks further back); Agents/Clients counts use the slim `recordingSummariesQuery`; Numbers loads priority targets and latest request status in one request each and analyses WITHOUT `transcript`/`metric_evaluations`/`transcription_checkpoint` (fetched lazily via `fetchAnalysisDetail` when an insight panel opens). Only remaining timers: MobileCallSyncPanel local status poll (1.5 s while a call is queued/uploading, else 15 s; reads the phone only, `SyncStore` queue exposed via `getSetupStatus().queue/uploadedTotal/pbxTotal`), WebCallContext SIP heartbeat/lock.

## 5c. Mobile pickup (PBX side, not in this repo)
- Server: Asterisk box (`ssh -p 23 ubuntu-tel@…`); worker `/opt/elt-routing-sync/routing_sync_worker.py` (unit `elt-routing-sync`, copy in `ops/`); dialplan `/etc/asterisk/elt/extensions-inbound.conf`; mgmt tool `/home/ubuntu-tel/ELT-Telephony-Management/server/`.
- Delivery mode is per **agent** (`agent_call_preferences.web_only`), applied to the DID by the worker. Mobile = Asterisk dials the agent's mobile over the Airtel trunk; web = `PJSIP/ETL_Corb_N`.
- **Airtel rejects forwarded legs that carry the customer's CLI** (407 "IP association no match"). Mobile legs therefore use endpoint `airtel-forward-endpoint` (`pjsip-airtel-forward.conf`: `from_user` = pilot `+911144454647`, `send_pai=no`) plus the `b()` hook `elt-inbound-airtel-predial` that adds PAI = pilot. Do NOT change `CALLERID` on the call itself: it overwrites CDR `caller_number`.
- Worker gotcha: `manage-asterisk.sh` rejects an empty `--web-username`; the worker omits the flag for mobile primaries.
- Priority chain: each slot is tried once, non-ANSWER moves to the next, end of list hangs up (no wrap-around; a tested patch exists locally if wanted).

## 6. Supabase (project `zdhhylubcwfycviccwdh`)

Schema is partly in `supabase/migrations/` (newest, applied via CLI/MCP) and partly in `docs/*.sql` (older hand-run scripts).
**Do not assume migrations are the full schema.**

| Table / object | Used by |
|---|---|
| `user_profiles` | username, role (admin/sales_agent), active per auth user; RPC `resolve_login_email`, fn `pick_username` |
| `sales_agents` | auth role lookup, Agents page, register, routing; `sync_all_calls` = company-phone flag |
| `telephony_routes`, `telephony_route_history`, `telephony_route_priority_targets` | Numbers page, ops worker, Zoho call attribution |
| `routing_change_requests` | admin → PBX worker queue |
| `agent_call_preferences` | web-only vs mobile delivery |
| `telephony_cdr_records`, `telephony_call_identities` | call logs (ops writes, UI reads) |
| `call_recordings` (+ storage bucket `call-recordings`) | recordings, analytics input, signed URLs |
| `telephony_call_analyses` | AI analysis output |
| `telephony_call_minutes` | Minutes of Meeting (summary, attendees, decisions, action items, next steps) for non-sales-team calls; RLS = owning agent + admin via `can_read_call_minutes()` |
| `call_tag_defs`, `call_tags`, view `call_tags_effective` | Call tags (migration `20261028120000_call_tags`): fixed vocabulary per dimension (call_type, service_line, objection, next_step, and lead_action = recommended action to keep the lead, migration `20261028130000_call_tags_lead_action`); AI rows (`source=ai`, replaced on re-tag) and manual rows (win per dimension in the view). Read: anon + authenticated; writes only via the API. Logic: `api/analytics/_lib/callTags.ts`, called best-effort from `processRecording` (sales AND minutes/other-department paths) and `saveSkipped` in `callAnalytics.ts`. |
| `client_tag_overrides` | Manual client-level decisions (migration `20261028140000_client_tag_overrides`): stage (set), objection (resolve), service (remove), keyed by the customer's last 10 digits. Sticky until a later call disagrees (then shown as a suggestion). Read: anon + authenticated; writes via `/api/analytics/client-tags`. |
| `telephony_clients` | Clients/contacts naming + `assigned_agent_id` (lead owner). RLS on with no anon policies: read/write ownership only via `lead_assignments()` / `reassign_lead()` |
| Docflow CRM call sync (DB-only, migration `20261114120000_crm_call_sync_fixes`) | `call_sync_*` functions push calls into Docflow deals. Agent on a call = recorded agent; only a missing/shared `PhoneN` agent falls back to the name spoken in the transcript (`telephony_call_analyses.spoken_agent_name` → `resolve_spoken_agent()` in the `docflow_call_log` view). Sync never changes Lead Status (new leads start "Not Started"). `deal_call_insights.summary` = every call's summary via `call_sync_all_summaries()`. |
| `lead_assignment_history` | append-only reassignments (phone, from/to agent, by, at); anon read |
| `callflow_zoho_{calls,settings,users,user_map,sync_log,dial_intents,oauth_cache}` | Zoho sync |
| RPCs | `lead_assignments`, `reassign_lead` (security definer, callable with the publishable key: no server-side admin check yet), `save_telephony_route_priority_targets`, `apply_routing_request`, `callflow_zoho_{request_resync,set_notes,link_record,upsert_user_map,update_settings,backfill,claim_due}` |

Front-end uses only the **publishable key** (hardcoded fallback in `lib/auth.ts`/`lib/telephony.ts`) + RLS. Only `api/` and `ops/` hold the service-role key.

## 6b. Docflow CRM call sync (DB-only: not in this repo, edit via Supabase)
Project `zdhhylubcwfycviccwdh` is **Docflow**, the CRM, and also this app's database. "Docflow CRM" = its `deals` (leads are `crm_metadata.recordType = lead`), `deal_activities` (the timeline) and `deal_call_insights`.
- **Pipeline:** `call_sync_run` / `call_sync_run_keys` → `call_sync_classify` (match call to lead, outcome enrich / create_lead / review / skipped) → `call_sync_create_lead` → `call_sync_apply` (timeline row per call + `deal_call_insights`) → `call_sync_fill_dry_run` / `call_sync_fill_apply` (company, follow-up date). State: `call_sync_state`, `call_sync_review`, `call_sync_settings` (mode off / dry_run / live).
- **Source view:** `docflow_call_log` (CDR + recording + analysis). It is slow when unfiltered: filter by `call_key = any (array(select ...))` like `call_sync_apply` does, or the statement times out.
- **Rules:** Lead Status is never changed by the sync (new leads start Not Started). A call's agent is the recorded agent; only a missing or `PhoneN` agent falls back to the spoken name (`resolve_spoken_agent`). A lead still owned by a `PhoneN` account moves to the call's mapped sales agent (migration `20261206120000`, inside `call_sync_apply`: owner fields + one "Owner changed" timeline note; a real owner is never changed). `deal_call_insights.summary` = all summaries (`call_sync_all_summaries`). A call entry's text is replaced only while it still equals `deal_activities.sync_details`, so people's comments survive.
- **Follow-up rules (migration `20261116120000`):** a follow-up (or price negotiation) with no lead for the number creates one, even if a contact/company record exists; with a lead it enriches it. Several open leads on one number no longer park the call as review: it joins the most recently updated open lead. Lead search also matches the lead's WhatsApp number. A lead with no status gets Not Started when a call is applied; existing status/notes/owner are never overwritten.
- **Spoken agent name (migration `20261116130000`):** `resolve_spoken_agent` matches by sound through `name_key` (Sayansh = Saiansh Arora, Dipak = Deepak). It only helps once the analysis stores `spoken_agent_name` (needs the PR #17 code deployed; none stored before that).
- **How to change a function:** the bodies are large. Patch by text replacement inside a `do` block (`pg_get_functiondef` → `replace` → `execute`, raise if the anchor is missing), as in migrations `20261114120000` and `20261114130000`. Mind quote escaping: `` inside a string literal. Apply large backfills in batches (`abs(hashtext(id)) % 8`) because of the statement timeout.
- **Migration records:** `supabase/migrations/20261114120000_crm_call_sync_fixes.sql`, `supabase/migrations/20261114130000_crm_sync_keeps_edited_call_entries.sql`, `supabase/migrations/20261116120000_crm_call_sync_follow_up_rules.sql`, `supabase/migrations/20261116130000_spoken_agent_fuzzy_name.sql`, `supabase/migrations/20261206120000_shared_phone_lead_owner.sql`.
- **Gaps:** many sales agents have no `agent_employee_map` row, so their new leads go to review as "unmapped agent".

## 7. File index

### `src/` (client)
| Path | Role |
|---|---|
| `main.tsx`, `App.tsx` | bootstrap, routes, provider tree |
| `types.ts` | `User`, `Role`, `PhoneNumber`, `RoutingRule`, `CallLog` (legacy/mock-shaped types) |
| `context/AuthContext.tsx` | current user, login/logout, session restore |
| `context/WebCallContext.tsx` | **SIP.js softphone state machine**. `sip.js` is imported dynamically on first `connect()` (`loadSip`/`SIP()`). Dial-pad text is a separate context (`useDialDestination`) so typing does not re-render `useWebCall` consumers |
| `context/ToastContext.tsx`, `AppearanceContext.tsx` | toasts; light/dark theme |
| `lib/telephony.ts` (768) | **main Supabase data layer**: types + fetchers/mutators for calls, recordings, routes, agents, clients, priorities, signed URLs |
| `lib/auth.ts` | Supabase Auth REST + session/user storage |
| `lib/zohoSync.ts` | Zoho tables/RPC wrappers + dial-intent capture |
| `lib/mobileBackground.ts`, `mobileCallSync.ts` | device-token hand-off + schedules the native sync / Capacitor plugin bindings. `components/SetupGate.tsx` = one-time first-launch permission screen |
| `lib/operations.ts` | health + retry-analysis API client |
| `lib/queries.ts` | **page data hooks**: `useCalls` (shared per scope: admin dashboard + call logs share `null`, agent call logs + contacts share the agent name), `useCallZoho`, `fetchNewestCalls`/`loadOlderCalls` day paging, realtime call patching, admin/Zoho query options |
| `lib/useMediaQuery.ts` | `matchMedia` hook: Clients/Numbers render the table OR the cards, not both |
| `lib/liveData.ts`, `realtime.ts` | **Live data layer (no polling)**: react-query cache for static lookups (routes/history/clients/agents, 5 min, persisted in localStorage), topic bus + `useLiveReload(reload, topics)`, last-known call-list snapshot (`peekCalls`/`rememberCalls`). `realtime.ts` = one supabase-js websocket (anon key; supabase-js is imported dynamically so it is not in the entry bundle) whose `postgres_changes` events only invalidate cache + emit topics (1.2 s coalesced); also reloads on app resume / reconnect (`@capacitor/app`, `@capacitor/network`, visibilitychange). Writes through `supabaseFetch` invalidate the touched table's cache. Realtime tables: `call_change_feed` (slim, trigger-fed from CDR), `call_recordings`, `telephony_call_analyses`, `telephony_routes`, `routing_change_requests`, `agent_call_preferences`, `callflow_zoho_calls` (migrations `20261012090000`, `20261012100000`). **Never publish `telephony_cdr_records`**: `ops/telephony_event_sync.py` re-upserted every row every 10 s (~4.8M no-op UPDATEs); the worker now skips unchanged rows, the feed trigger only fires on real changes |
| `lib/leads.ts` | **Lead Journey data**: `leadKey` (last 10 digits), list rows from recordings + slim analysis signals + owners (`buildLeadRows`, `visibleTo`, `followUpDue`), per-lead calls (`fetchLeadCalls` → `assembleCalls`), `summarizeLead`, `reassignLead`. Tests in `leads.test.ts` |
| `lib/callProgress.ts`, `routing.ts`, `registration.ts`, `registerAccount.ts`, `appearance.ts`, `apiUrl.ts` | small pure helpers (most have `*.test.ts`); `apiUrl` prefixes API base for native app |
| `data/mockData.ts` | `AVATAR_COLORS` for auth (rest is legacy seed data) |
| `components/` | `MinutesPanel` (MoM view for HR/Ops calls), `DashboardLayout`, `PageFallback`, `Sidebar`, `Topbar`, `MobileNav`, `CorporateFooter`, `Logo`, `AppearanceToggle`, `Modal`, `ui.tsx` (shared primitives), `DashboardPhone` (dial pad), `ZohoCallPanel`, `ZohoDialBanner`, `MobileCallSyncPanel` |
| `ledger/` | **Ledger design layer** (revamp, `docs/revamp-plan.md`): `tokens.css` (handoff tokens; `--muted/--faint/--success/--danger` renamed `--l-*` to avoid legacy clashes), `fonts.css` (self-hosted Geist), `ledger.css` + `ui.tsx` (Button, IconButton, StatusChip, OutcomeDot, MonoLabel, Segmented, Toggle, SearchInput, Avatar, Kpi, ThinScroll, Collapse, AutoHeight). Legacy RGB-triplet vars in `index.css` are remapped to the Ledger palette, so unrebuilt pages already use it. `AccountActions.tsx` = theme/password/logout menu (Sidebar user block + mobile avatar), `IncomingCallOverlay.tsx` = full-screen incoming browser call (rendered by `WebCallContext`), `ledger/format.ts` = `groupPhone`, `ledger/callLogs.css` = call-log + intelligence styles (desktop/mobile variants by media query), `CallIntelligence.tsx` (shared 6-tab panel, used by admin + agent call logs), `CallPlayer.tsx` (waveform player) |
| `pages/LeadJourneyPage.tsx` + `ledger/leadJourney.css` | Clients/Contacts lead journey (desktop list 360 | detail | rail 320; mobile list → detail with Journey/Insights tabs and sticky Call footer). Reuses `CallIntelligence` and `CallPlayer card` (real waveform peaks from the decoded recording, `peaksFrom`) |
| `pages/dev/` (TokensPage, `fixtures.ts` sample calls + `leadFixtures`) | dev-only: `/dev/tokens` swatches/primitives page (route only when `import.meta.env.DEV`); `dev-shell.html` + `shell-main.tsx` + `ShellPage.tsx` render the real shell/desk with a stub user, softphone and data (`/dev-shell.html?role=agent&at=/agent&state=registered|in-call|dialing|offline&overlay=1&only=sync`) |
| `routes/ProtectedRoute.tsx` | role guard |
| `index.css`, `tailwind.config.js` | theme tokens (CSS vars, light/dark), Tailwind 3 |

Removed 2026-10-22: `admin/ClientsPage.tsx`, `agent/ContactsPage.tsx`, `lib/contacts.ts`, `upsertTelephonyClient` (replaced by Lead Journey; manual client-name editing is gone with them). Removed 2026-10-14 (were dead): `CallingModal`, `WebCallPanel` (both), `AudioPlayer`, `MyCallsPage`, `RecordingsPage`, `DataContext` (mock layer; Topbar presence dot is now display-only), deps `recharts`, `date-fns`.

### `api/` — see §4. Tests sit beside code (`*.test.ts`).
### `ops/` (runs on the Asterisk box, not Vercel; Python 3, stdlib only)
`recording_uploader.py` · `telephony_event_sync.py` · `routing_sync_worker.py` · `test_ingestion.py`, `test_routing.py` (unittest).
Env: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `RECORDING_ROOT`, `CDR_FILE`, `CEL_FILE`, `POLL_SECONDS`. Server TZ fixed IST (+5:30).
### `android/` (Capacitor shell, appId `com.geniusmundi10.salesflow`)
`MainActivity.java` (registers plugin) · `MobileCallSyncPlugin.java` (permissions, setup status, call log, recording folder via SAF) · `PhoneStateReceiver`, `RecordingAddedReceiver` (helper app broadcast `com.geniusmundi10.salesflow.RECORDING_ADDED`, send with `-p com.geniusmundi10.salesflow`), `SyncScheduler`, `CallSyncWorker`, `SyncStore`, `RecordingMatcher` (+ JVM unit test) = the background sync. Since 2026-10-16: sync runs ~5 s after a call ends (retries 10/20/40/90/180 s while a recording is missing); every recording >= 10 s in the folder is uploaded whatever the number (ELT/company-phone rule now only applies to log-only calls); files with no call-log row (WhatsApp helper) are imported on their own (`file:<hash>` id); stored name is `yyyyMMdd_HHmmss_<phone|whatsapp|whatsappbusiness|other>_<in|out|unknown>_<number|unknown>.<ext>` (original in `telephony_cdr_records.raw_fields.original_filename`) · Gradle config. Web assets come from `dist/` via `npm run cap:sync`.
### `android/recorder/` (embedded WhatsApp call recorder, added 2026-10-20)
Full write-up (architecture, setup flow, changes to the CallVault code, findings, licence, how to update): `docs/whatsapp-recorder.md`.
Android library module = a trimmed copy of CallVault (github.com/Ph1nt0m-oss/Callvault, GPL-3.0-or-later; `NOTICE.md`/`LICENSE` in the module; internal sideload use only). Keeps the CallVault package `com.baba.callvault` so the shell-uid daemon (`app_process ... com.baba.callvault.server.RecorderServer`) and its AIDL stay unchanged. Removed: Compose UI, Whisper/STT, updater, Drive sync, retention, scrcpy download. Host-facing API: `RecorderSetup` (configure / startPairing / ensure / status), `RecorderBootstrap.init` (called from `SalesflowApplication`). `StorageRouter.route` broadcasts `<package>.RECORDING_ADDED`, so the existing `RecordingAddedReceiver` -> `CallSyncWorker` uploads WhatsApp files with no server change (name contains `voip-WhatsApp`, matched as `whatsapp`). Plugin methods `getRecorderStatus` / `startRecorderPairing` / `ensureRecorder`; UI `components/WhatsAppRecorderCard.tsx`. Scope: WhatsApp + WhatsApp Business only (`services/recording/VoipApps.kt` allowlist: add a package there for another app); carrier calls are forced off at every process start (`RecorderBootstrap.init`) because the phone's own recorder already records them. Recorder file name: `<yyyyMMdd_HHmmss.SSS+ZZZZ>_voip-<WhatsApp|WhatsAppBusiness>_unknown_<number|unknown>[_<contact>]`. Sync rejection (2026-10-20): `SyncRules` (pure, JVM tests) + `SyncStore` give a phone-level ledger of handled calls/files (`salesflow_seen_ledger`, never cleared on logout/switch), a per-agent login floor `floor_ms` (nothing older is read, even on the company-phone rewind) and an `epoch` that aborts an in-flight run on logout/agent switch; `api/mobile/import.ts` `recordingAlreadyStored` returns `recording:"exists"` before any write (same size + start within 2 min, any agent) and the worker treats `exists`/409/duplicate-key as done, never failed. Survives network changes because the daemon never uses the network and adbd stays alive via USB debugging (2nd transport) + loopback tcpip (`OfflineRecording`); re-arm after reboot needs Wi-Fi once. Resilient-recording native handoff (C++) is NOT ported yet. Android 11+ only.
### Releasing on Google Play
`docs/play-store-release.md` (keystore, bundle build, Play Console steps, Permissions Declaration + Data safety answers) · `public/privacy.html` (privacy policy served at `/privacy.html`) · release signing reads git-ignored `android/keystore.properties`. `SetupGate` shows a prominent disclosure before any permission prompt (Play User Data policy).
### `supabase/migrations/` (newest schema changes; add new ones here)
`20261009043000_durable_browser_ownership` · `20261009044000_prefer_web_ownership` · `20261009050500_resumable_transcription` · `20261009072000_elt_self_registration` · `20261009105000_routing_queue_and_website_number` · `20261009105100_website_number_landline_format` · `20261012090000_realtime_invalidation` · `20261012100000_call_change_feed` · `20261013100000_agent_company_phone` · `20261012120000_user_profiles_username` · `20261017120000_hr_ops_minutes` · `20261017130000_signup_username_picker` · `20261022120000_lead_assignment` (lead owner column, history table, `lead_assignments`/`reassign_lead` RPCs) · `20261027120000_signup_teams` (team check widened to marketing/admin/founders_office/accounts/technical; signup trigger)
### `docs/` — `zoho-crm-integration.md`, `call-analytics.md`, `call-scoring-rules.md`, `operations-health.md`, `mobile-recording-upload-reference.md`, and SQL: `callflow_zoho_integration`, `telephony-call-identity`, `telephony-call-scoring`, `telephony_call_analyses`, `mobile-recordings-bucket`.
### Call tags (UI)
Client state (`lib/clientState.ts`, pure + tested): a client's stage in the ordered funnel (new, qualified, quoted, negotiating, won; off-ramps nurturing and lost), open objections, services, next steps and actions, derived from their calls' tags in date order plus `client_tag_overrides`; `components/ClientStage.tsx` shows it in Lead Journey (stage box, history, suggestion, edit), the list shows a stage chip and filter. `lib/tags.ts` (defs/rows queries, `effectiveTags` = manual over AI, `summarizeTags` for the future dashboard, `saveCallTags` -> `/api/analytics/tags`; fails soft when tables are missing) · `components/CallTags.tsx` (`TagChips` for rows, `TagEditor` in the Call details tab of the sales panel and in the "Tags" tab of `MinutesPanel` (HR / Ops / other departments); edit allowed for admin / the call's own agent, enforced server-side) · filters in `CallLogsPage` (call type / service / objection / action selects, URL params `?type=` `?service=` `?objection=` `?action=`) and `LeadJourneyPage` (service select, service chips on rows, per-call chips, Topics box) · dev-shell fixtures `tagFixtures()` in `pages/dev/fixtures.ts`.
### Tests & tooling
`e2e/lead-journey.spec.ts` + `playwright.config.ts` (Playwright, Lead Journey flows; run with `npx playwright test`, excluded from `npm test`) · `scripts/check-codemap.mjs` (`npm run map:check`) · `src/components/ViewportProbe.tsx` (dev-only viewport readout) · `docs/mobile-pickup-fix.md` (mobile pickup write-up). `android/recorder/**` is documented as a module in the section above, not file by file.
### Root config
`vercel.json` (SPA rewrite, function limits, 2 crons) · `vite.config.ts` (vendor chunk groups: react, query, supabase, sip) · `capacitor.config.ts` · `tsconfig.{app,node,api}.json` · `.oxlintrc.json` · `.env.example`. `README.md` is **outdated — ignore**.

## 8. Commands
`npm run dev` · `npm run build` (tsc -b + vite) · `npm test` (vitest) · `npm run lint` (oxlint) · `npx playwright test` (e2e/ against `dev-shell.html`; set `PW_CHROMIUM` to a Chrome path if the pinned browser build is not installed) · `npm run typecheck:api` · `npm run cap:sync` · `npm run android:debug` · `python -m unittest discover ops` (from `ops/`: `python -m unittest test_ingestion test_routing`).

## 9. Env vars
Client: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_ZOHO_CRM_URL`.
Server: `CALLINGFLOW_SUPABASE_URL`, `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` (fallbacks `SUPABASE_*`), `CALLINGFLOW_ADMIN_EMAIL`, `CALLINGFLOW_INTEGRATION_SECRET`/`ANALYTICS_WEBHOOK_SECRET`, `CRON_SECRET`, `WEBRTC_ENDPOINT_PASSWORD`, `OPENAI_API_KEY`, `OPENAI_REASONING_EFFORT`, `ELEVENLABS_API_KEY`, `ELEVENLABS_STT_MODEL`, `ELEVENLABS_WEBHOOK_ID` + `ELEVENLABS_WEBHOOK_SECRET` (both enable async transcription), `ELEVENLABS_KEYTERMS`, `ANALYSIS_FILTER`, `CALL_TAGS` (`off` disables tagging), `ANALYSIS_MIN_SECONDS`, `ANALYSIS_MIN_SPEECH_SHARE`, `CALLFLOW_ZOHO_*` (see `.env.example`).

## 10. Where does a new feature go? / collision hot-spots
- New admin page → `pages/admin/` (no `DashboardLayout` wrapper: the layout route provides it), `lazy()` route inside the role's layout route in `App.tsx`, title in `TITLES` (`DashboardLayout.tsx`), link in `Sidebar.tsx` (+`MobileNav.tsx`). Its data → a `useQuery` hook / query options (`lib/queries.ts`), plus its key in `TOPIC_QUERIES` (`liveData.ts`) if realtime should refresh it.
- New Supabase read/write → `lib/telephony.ts` (or a new `lib/<domain>.ts`); new table → `supabase/migrations/` (not `docs/`).
- New server job → `api/<domain>/`, add cron in `vercel.json` if scheduled, set `maxDuration` if > default.
- Anything PBX-side → `ops/` (needs deploy on the Asterisk box; not shipped by Vercel).
- **High-collision files** (touch carefully, many features meet here): `WebCallContext.tsx`, `lib/telephony.ts`, `callAnalytics.ts`, `CallLogsPage.tsx` (shared by admin+agent), `NumbersPage.tsx` ↔ `routing_sync_worker.py` ↔ routing migrations, `App.tsx`/`Sidebar.tsx`.
- Calling behavior has **two delivery modes** (browser vs mobile) and a **single-tab lock**; any routing/auth change must keep both working.
- Mobile import posts to the hardcoded prod host `callflow.eltcorporate.com` regardless of build target.

## 11. Known smells (fix opportunistically)
Hardcoded admin email + Supabase URL/key fallbacks · `docs/*.sql` vs `migrations/` split · duplicate `isAnswered`/`choosePrimaryCdr` logic in `src/lib/telephony.ts` and `api/zoho/_lib/callBuilder.ts`.

## 12. Keeping this fresh
1. After `git pull`/merge or adding/removing/renaming files: `npm run map:check` — lists tracked files missing from this doc and mentioned paths that no longer exist.
2. Update the relevant section (page → §3, endpoint → §4, table → §6, file → §7), bump the "Last full audit" line.
3. A `post-merge` hook in `.githooks/` runs the check automatically (enable once: `git config core.hooksPath .githooks`).
4. `CLAUDE.md` tells Claude to do steps 1–2 on every merge and every feature.
