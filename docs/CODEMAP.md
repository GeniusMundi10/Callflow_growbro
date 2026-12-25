# CODEMAP: Callflow

Where things live. Run `npm run map:check` after adding files.

## 1. What it is
A website and an Android app for one company's sales calls. The phone app sends calls and recordings; the server transcribes and
scores them. The database can hold several companies, kept apart by its access rules; this copy is set up for one.

```mermaid
flowchart LR
  PHONE["Android app (Capacitor) android/"] -- "device token" --> API["Vercel functions api/ (AI job every minute)"]
  WEB["Website src/"] -- "signed-in person" --> DB[("Supabase: database, sign-in, recordings")]
  WEB --> API
  API -- "service key" --> DB
  API --> EL["ElevenLabs: speech to text"]
  API --> OAI["OpenAI: score and summary"]
```

## 2. Main parts

| What | Where |
|---|---|
| Set up the company, its people and AI profile | `scripts/setup-company.ts` + test, `clients/dsk/company.json`, guide `clients/dsk/README.md` |
| Build the phone app | `scripts/build-app.mjs` (`npm run android:build`) |
| Database (a new Supabase project) | `supabase/saas/README.md`, `supabase/saas/migrations/{0001_people_and_companies,0002_calls,0003_crm,0004_money_ai_phone,0005_access,0006_functions,0007_console}.sql`, `supabase/saas/seed.sql` |
| Companies stay apart | `supabase/saas/tests/companies.mjs` (`--faults` proves it notices sabotage), `supabase/saas/tests/database.mjs` |
| Whole journey: sign in, upload, score, every role's screens | `supabase/saas/tests/flow.test.ts` on `supabase/saas/tests/server.mjs` |
| Shapes shared by screens, API and tests | `src/contracts/{core,platform,crm}.ts` |
| Server helpers | `api/_lib/{db,member,route,secrets,people,nativeCors}.ts`; `api/_lib/guard.test.ts` fails when another file touches the service key |
| Page parts | `src/ledger/{ui.tsx,ledger.css,tokens.css,fonts.css,format.ts,useDialog.ts}`, shown at `/dev/tokens` |
| Who may open what; menus | `src/routes/{access,nav}.ts`. Settings is out of the menu until its pages exist |
| Sample data for `dev-shell.html` | `src/pages/dev/fixtures/` |
| Browser checks | `e2e/*.spec.ts` (`npx playwright test`; `PW_PORT` when 5173 is taken) |
| Checks on every pull request | `.github/workflows/checks.yml` |

## 3. Pages (React Router, `src/App.tsx`)

| URL | Guard | Component | Data it pulls |
|---|---|---|---|
| `/` | public | `RootRedirect` → `HomePage` (anon) or → `/admin` / `/agent` | – |
| `/home` | public | `pages/HomePage.tsx` (landing) | – |
| `/login` | public | `pages/Login.tsx` (email and password only; no sign-up) | auth |
| `/set-password#t=…` | public | `pages/SetPasswordPage.tsx`: the one-time link staff send; nothing happens until the button is pressed | auth |
| `/platform/…` | GrowBro staff + second step | `pages/platform/*`, see §0. Below `aal2` every page leads to `/platform/verify` | `/api/platform/*` (screens use sample data until stream 3A) |
| `/admin` | admin | `admin/AdminDashboard.tsx` | `useCalls` (`fetchCallDay`), `fetchRoutes`, `/api/operations/health` (60 s refresh) |
| `/admin/calls` | admin | `admin/CallLogsPage.tsx` | `useCalls` (`fetchCallDay`) |
| `/admin/numbers` | admin | `admin/NumbersPage.tsx` (numbers, routing, priority targets) | routes, agents, routing requests, priority targets |
| `/admin/agents` | admin | `admin/AgentsPage.tsx` | agents, recordings, routes |
| `/admin/clients/:key?` | admin | `LeadJourneyPage.tsx` (`role="admin"`): lead list + lead journey (calls, intelligence, rail, Routing, Reassign). `:key` = last 10 digits of the number | `recordingSummariesQuery`, `leadSignalsQuery`, `leadAssignmentsQuery`, `leadCallsQuery(key)`, `leadHistoryQuery(key)`, agents, routes, priority targets |
| `/agent` | sales_agent | `agent/AgentDashboard.tsx` — **calling desk**: `DashboardPhone`, `MobileCallSyncPanel` | `useWebCall`, routes, call preference |
| `/agent/calls` | sales_agent | `admin/CallLogsPage.tsx` with `agentOnly` | `useCalls(agentName)` |
| `/agent/personal` | sales_agent | `agent/PersonalContactsPage.tsx` (Android only; opened from `PersonalContactsCard` in the sync panel): choose personal contacts that are never synced | plugin `getPersonalContacts` / `setPersonalContacts` / `listPhoneContacts` (phone only) |
| `/agent/contacts/:key?` | sales_agent | `LeadJourneyPage.tsx` (`role="agent"`): own leads only (owned, or unowned and called by them), reassignment history, no Routing/Reassign | same as Clients minus routing + `useWebCall` |
| `/agent/recordings` | sales_agent | redirect → `/agent/calls` | – |
| `*` | – | redirect → `/` | – |

Guard = `routes/ProtectedRoute.tsx` (role mismatch bounces to the user's own home; role and module rules in `routes/access.ts`). Menus: `routes/nav.ts`. "admin" pages serve owners, admins and managers: `canManage(user)` (`lib/operations.ts`) hides what a manager can't do.
Shell = `DashboardLayout`, a **layout route** (one per role, wrapped in `ProtectedRoute`): Sidebar + Topbar + MobileNav mount once and pages render into its `<Outlet/>`, so navigation never remounts the chrome. Topbar title comes from the path (`TITLES` map in DashboardLayout); scroll resets on page change. Every page is `React.lazy` (one chunk each; `PageFallback` while loading). Cold start renders from the saved user (`peekStoredUser`); `restoreSession` confirms in the background and `startSessionKeeper` keeps the token fresh.

Provider order (App.tsx): `QueryClient > BrowserRouter > Toast > Auth > SetupGate > WebCall > Routes`. `SetupGate` = what the company collects, then permissions; agents on the phone app only, after sign-in.

## 4. API endpoints (`api/**`, Vercel functions; web rewrite excludes `/api`)

Every endpoint is `route()` + `requireMember` / `requirePlatform`; the company comes from the login or the signed token, never from the request. Paused company: 402.

| Endpoint | Method | Who | What it does |
|---|---|---|---|
| `/api/platform/companies` | GET, POST | staff | List clients; create one (company, trial, modules, owner login, one-time link). The same `request_key` never makes two |
| `/api/platform/companies/[id]` | GET | staff | Everything the client page shows (`company_detail`) |
| `/api/platform/companies/[id]/people` | POST | staff | Add up to 200 people, answered row by row, a link each |
| `/api/platform/companies/[id]/action` | POST | staff | `retry_step`, `suspend`, `resume`, `extend`, `set_module`, `set_plan`, `new_link`, `replace_owner`; all in `audit_log` |
| `/api/platform/plans` | GET, PUT | staff | Plans; money in whole paise |
| `/api/webrtc/credentials` | POST | member | The caller's own browser phone details |
| `/api/mobile/device-token` | POST, DELETE, OPTIONS | agent, or their device token (renew only) | 60-day token for the background worker: agent + company + version, signed with a key made from `CALLFLOW_SECRETS_KEY`. DELETE signs every phone of the agent out. A token also needs a login that is still switched on (`company_members`) |
| `/api/mobile/work-numbers` | GET, OPTIONS | agent or device token | The company's lines, its name, and `sync_all` (company phone, or the company's "every call" setting) |
| `/api/mobile/import` | POST, OPTIONS | agent or device token | Stores a call and gives an upload address. Only calls with a company line, unless `sync_all`. The record key holds the call's start time: a new phone numbers its calls from 1 again |
| `/api/account/delete` | POST, OPTIONS | member, not the owner | Deletes the sign-in, signs phones out; calls stay |
| `/api/operations/health` | GET | owner, admin, manager | Upload, transcript and routing counts of the company |
| `/api/analytics/process-pending` | GET, POST | `CRON_SECRET`, every minute | **The AI job.** `next_ai_jobs()` hands out work in turns between companies (waiting, retry due, never queued); up to 6 at once, 3 per company |
| `/api/analytics/elevenlabs-webhook` | POST | ElevenLabs signature | Transcript or failure; company and recording from the signed metadata. Raw body, so the Vite dev API does not serve it |
| `/api/analytics/retry` | POST | who may act on that call (`mayActFor`) | Retry or Reanalyze one call; `retranscribe` for owner and admin only, and its minutes count again. 402 once the trial or paid time is over (`ai_open()`, the rule the job uses too) |
| `/api/analytics/retry-failed` | POST | owner, admin | Today's failed calls go back to waiting |
| `/api/analytics/tags` | POST | who may act on that call | Manual tag edit `{recording_id, dimension, tags}`; `tags:null` returns to the AI's |
| `/api/analytics/client-tags` | POST | owner, admin, or who has a call with that customer | `set_stage`, `resolve_objection`, `remove_service`, `reset` -> `client_tag_overrides` |

Shared AI code, `api/analytics/_lib/`: `callAnalytics.ts` (one call from recording to score), `companyProfile.ts` (the company's own knowledge for the prompts, from `company_ai_profile`), `usage.ts` (one `usage_events` row per billable step), `callTags.ts`, `minutes.ts`, `elevenLabs.ts`, `audioConvert.ts`, `callFilter.ts`, `openaiModel.ts`; tests use `fakeDb.ts`. Console: `api/platform/_lib/{console,fake}.ts`. Retries: 3 tries (2 min, 10 min, then parked = "Needs attention"); Reanalyze keeps the saved transcript. CORS: `api/_lib/nativeCors.ts`.
Dev/typecheck: `npm run typecheck:api` (tsconfig.api.json).

## 5. Core flows

**Browser call (agent).** `WebCallContext` (934 lines — the heart of calling) → POST `/api/webrtc/credentials` → SIP.js registers to
`the phone server in the member's details` → dial/answer/hangup, call phase/progress (`lib/callProgress.ts`), ringtone/audio unlock,
single-tab ownership via localStorage lock `callingflow-webrtc-lock:<agent>` (15 s TTL). UI: `DashboardPhone`.

**AI.** Upload finished -> `call_recordings.upload_status = uploaded` -> `process-pending` finds it within a minute (nothing queues it) -> claim the row -> download -> ElevenLabs (webhook when configured, else in one go) -> one `transcription` usage row (never twice for a recording) -> `sales_agents.team` -> `teams.minutes_mode` decides: sales score (`telephony_call_analyses`) or minutes (`telephony_call_minutes`, `analyzed_by = "CallingFlow MoM"`) -> tags. Module switched off = saved as skipped, nothing paid for.

**A new client.** Console -> `create_company()` (company, trial, modules, default teams, stages, tags, AI profile from the industry template) -> owner login and link -> team logins -> phone (Wave 4). Progress in `provisioning_steps`; each step can be retried. Adding people or changing owner or plan: SQL functions in `0007_console.sql`, so checks and writes are one step.

**Mobile (Android) — background sync.** After an agent signs in, `SetupGate` first shows what their company collects and asks for agreement (again when the company widens it; `lib/mobileBackground.ts` syncs nothing without it), then asks every permission once. Then `ensureBackgroundSync` gets a 60-day **device token** from `POST /api/mobile/device-token` (see §4) and stores it natively (`saveSyncConfig`). Native, no WebView needed: `PhoneStateReceiver` (call ended) → `SyncScheduler` (WorkManager, **no timer**: +90 s after a call-ended broadcast; Android's call-log content trigger as a second event source, re-armed by each run; retry in 3 min if the recording is not there yet; one catch-up whenever the app opens) → `CallSyncWorker` reads the call log, pairs answered calls with the recorder's files (`RecordingMatcher`, ±15 min or number in file name), POSTs `/api/mobile/import`, streams the file to the signed upload URL, finalizes (→ analytics queue). A notification shows only while uploading. **Length rule:** calls shorter than 10 s (incl. missed/rejected) are never uploaded (`MIN_CALL_SECONDS` in `_lib.ts` and `CallSyncWorker`). **Privacy rule:** a handset call is uploaded only if it involves one of the company's lines, OR the company syncs every call (`companies.upload_all_calls`), OR the agent's `sales_agents.sync_all_calls` (admin toggle on Agents page, "Company phone") is true; enforced on the phone (`CallSyncWorker`, rules cached 15 min, fail closed) AND server-side (`mayStoreCall` in `api/mobile/import.ts`). "Every call" counts from the moment the agent agrees, never backwards. **Waiting calls:** while the company is paused, the sign-in has ended or Android stops a run, the window is held open (`held_ms`) and nothing is skipped; a call that keeps failing holds it for 3 days at most (`SyncRules.heldAfter`). **Source phones:** `sales_agents.lead_source` / `account_code` (migration `20261104120000_agent_lead_source`; Phone1–8 = dedicated SIMs, one per lead source) become the synced call's `source_name` / `account_code` (fallback "Mobile handset"). The server skips the phone copy when the PBX already has an ANSWERED leg to that agent (`pbxAlreadyHasCall`), so DID-forwarded calls are not duplicated. State (token, folder, done ids, last result) is in SharedPreferences `callflow_mobile_sync`.

**WhatsApp call details (opt-in, app 1.9.7).** Ported from the old 1.8.1 branch work. `WhatsAppCallListener` (NotificationListenerService, only after the agent enables Notification access) keeps, for 3 days on the phone, the title/direction/time of WhatsApp's own call notification (`WhatsAppCalls`, JVM-tested). `CallSyncWorker.addWhatsAppDetails` matches it to a helper-recorded WhatsApp file and fills only gaps: direction, the number when the title is a number (unsaved contact), else a contacts lookup of the name. Plugin: `openNotificationAccess`, `whatsappAccess` in setup status; web: `WhatsAppCallDetailsCard` (hidden on APKs that do not report it). Number lookup for a name: WhatsApp's own contact entry first (`vnd.com.whatsapp.profile`, `<number>@s.whatsapp.net`), then the phone numbers saved under the name; two different numbers for one name stay blank.

**Personal contacts (never synced).** Agent-chosen list kept on the phone only (`SyncStore.personalContacts`, prefs file `callflow_personal`, key `list:<agentId>`; never sent to the server). `CallSyncWorker` checks `SyncRules.isPersonal` (last-10-digits match; saved name only when the call has no usable number) before any file is matched/read/uploaded, for call-log calls and standalone (WhatsApp) files, and again just before `importCall`; a skipped call is marked done and never retried, even if the contact is removed later. Empty/unreadable list = nothing blocked (older behaviour unchanged). Plugin: `getPersonalContacts`, `setPersonalContacts` (replaces the list, drops queued items), `listPhoneContacts` (needs READ_CONTACTS). Web: `lib/personalContacts.ts` (+test), `PersonalContactsPage`, `PersonalContactsCard` (hidden on APKs without the methods). App 1.9.7 (versionCode 24). No server/DB change.

**Auth.** `lib/auth.ts` talks to Supabase Auth REST directly (no supabase-js): email and password, refresh, session in localStorage
(`calldesk.auth.v1`, `calldesk.user.v1`). Who someone is comes from one call, `my_context()`: company, role, team, modules. Owner, admin and manager use the admin pages; agents get `live-agent-<agent id>`; staff `platform`.
Staff need an authenticator code (`aal2`), on screen and in every `/api/platform` route. No sign-up and no usernames: GrowBro makes the logins and sends a link.

**Live data (replaces polling).** Page data lives in the react-query cache, read with `useQuery` (`lib/queries.ts` + query options exported from `telephony.ts`), never in page state: revisiting a page paints from memory at once. Flow: DB change → realtime hint → `invalidateTable` + `emitTopic` → `TOPIC_QUERIES` invalidates the mapped query keys (refetches only queries on screen; others refetch on next view) → REST. Writes are optimistic via `patchQuery` (returns a rollback). Call tables are targeted: the event row's keys (`queueCallChange`) → `subscribeCallChanges` in `queries.ts` → `fetchCallsForChanges` refetches only those calls → `applyCallChanges` patches every on-screen `["calls", agent|null]` cache entry in place (full refetch of the newest day only on resume/reconnect/delete/bursts >40 keys). Socket down → slow 2 min fallback; logout → `clearLiveCache`. Topics: calls, routes, prefs, routing. `supabaseFetch` GETs for routes/history/clients/agents go through `cached()`. Egress rules (Supabase Free plan was blocked with 402 `exceed_egress_quota`): call lists page by **India calendar day** (`fetchCallDay`: a 1-row probe finds the newest day with calls before the cursor, so empty days are skipped; one request per table per day, capped at 1000 rows): the newest day paints first, 1 older day (yesterday) fills in the background once per cache entry; the dashboard's "Last 7 days" and scrolling load further days on demand (`loadOlderCalls`, shared with scroll), refreshes refetch only the newest day; Call logs show one day at a time and reveal/fetch the previous day near the bottom (search/filters cover all loaded days, and only the button walks further back); Agents/Clients counts use the slim `recordingSummariesQuery`; Numbers loads priority targets and latest request status in one request each and analyses WITHOUT `transcript`/`metric_evaluations`/`transcription_checkpoint` (fetched lazily via `fetchAnalysisDetail` when an insight panel opens). Only remaining timers: MobileCallSyncPanel local status poll (1.5 s while a call is queued/uploading, else 15 s; reads the phone only, `SyncStore` queue exposed via `getSetupStatus().queue/uploadedTotal/pbxTotal`), WebCallContext SIP heartbeat/lock.

## 6. Android app
One app: name "Callflow", ID `ai.growbro.callflow.dsk`, Java package `ai.growbro.callflow`. Its only server is `site` in `clients/dsk/company.json`.

| File in `android/app/src/main/java/ai/growbro/callflow/` | What it does |
|---|---|
| `MobileCallSyncPlugin.java` | What the web part can ask of the phone: permissions, setup status, recording folder, recorder |
| `PhoneStateReceiver`, `RecordingAddedReceiver`, `SyncScheduler` | What starts a sync: a call ended, a file arrived, the call log changed |
| `CallSyncWorker.java` | One sync: read calls, match recordings, send |
| `SyncRules`, `SyncStore`, `RecordingMatcher` | The rules, what is remembered on the phone, which file belongs to which call |
| `WhatsAppCallListener`, `WhatsAppCalls` | Who a WhatsApp call was with, from WhatsApp's own notification |

`android/recorder/` is the WhatsApp call recorder: `docs/whatsapp-recorder.md`.

## 7. Commands
`npm run dev` · `npm run build` · `npm test` · `npm run lint` · `npm run typecheck:api` · `npx playwright test` · `npm run setup:company` · `npm run android:build`
