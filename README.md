# CallDesk — Calling Application

A fully interactive React + TypeScript + Tailwind CSS web app for the
"Calling Application" spec: role-based dashboards for **Admin** and
**Sales Agent**, number routing, click-to-call, call logs, and recordings.

This is a **frontend demo with a simulated backend** — all data lives in
React context and an in-memory mock "engine" (see below), so you can run it
immediately with no API keys or database. Swap the mock layer for a real
backend + telephony provider (Twilio/Exotel/Plivo) when you're ready to go
to production — see "Going to production" below.

## Run it

```bash
npm install
npm run dev
```

Open the printed local URL. On the login screen, pick any demo account —
**Priya Nair** is the Admin, everyone else is a Sales Agent. No password
needed.

## Build for production

```bash
npm run build
npm run preview
```

## What's interactive

- **Live inbound calls**: every ~14 seconds the app simulates an inbound
  call to a random "website number," routes it to an agent per that
  number's routing rule (single agent or round robin), rings, and then
  either connects (auto-completes with a random duration + recording) or
  goes to missed — with toast notifications throughout. Watch the Admin
  Dashboard's "Live now" banner and Agent presence update in real time.
- **Click-to-call**: on the Agent Dashboard, type a number and hit Call —
  a modal walks through dialing -> ringing -> connected (with a live timer)
  -> hang up, and logs the result.
- **Number routing**: Admin -> Numbers & routing lets you add numbers, pick
  which agent(s) a website number routes to, and choose round robin vs.
  first-available.
- **Agent management**: add/remove agents, assign their direct number,
  activate/deactivate.
- **Call logs**: filterable/searchable tables (Admin sees everyone,
  agents see their own), with inline audio playback for recordings.
- **Analytics**: calls-per-agent bar chart and top-line stats on the
  Admin Dashboard.

## Project structure

```
src/
  types.ts                 shared data types
  data/mockData.ts         seed users/numbers/routing rules/calls + generators
  context/
    AuthContext.tsx         mock auth (pick-a-user login)
    DataContext.tsx         central store + the simulated real-time call engine
    ToastContext.tsx        toast notifications
  components/               Sidebar, Topbar, Modal, CallingModal, AudioPlayer, ui.tsx (badges/avatars/stat cards)
  pages/
    Login.tsx
    admin/                  AdminDashboard, NumbersPage, AgentsPage, CallLogsPage
    agent/                  AgentDashboard, MyCallsPage, RecordingsPage
  routes/ProtectedRoute.tsx role-gated routing
```

## Zoho CRM integration (runs alongside SmartDial)

CallFlow calls are logged into Zoho CRM as `[CallFlow]` Calls records, next to
SmartDial's, with owner, linked Lead/Contact, recording link, notes and AI
summary. See [docs/zoho-crm-integration.md](docs/zoho-crm-integration.md) for
the design, the database tables and the 15-minute setup, and use the
**Zoho CRM** admin page to monitor, link and compare calls.

## Going to production

To turn this into a real calling application:

1. **Auth**: replace `AuthContext`'s pick-a-user login with real
   authentication (email/password, SSO, etc.) against your backend.
2. **Backend & DB**: stand up an API (Node/Express, etc.) with tables
   matching `types.ts` (`Users`, `PhoneNumbers`, `RoutingRules`,
   `CallLogs`) and replace the in-memory state in `DataContext` with API
   calls (fetch/React Query).
3. **Telephony**: integrate a provider (Twilio Programmable Voice,
   Exotel, or Plivo) behind a small service layer:
   - Inbound: provider webhook -> your backend looks up the routing rule
     for the dialed number -> forwards the call to the target agent's
     number (or their softphone/WebRTC client) -> logs the call.
   - Outbound (click-to-call): your backend asks the provider to bridge
     the agent's number and the destination number.
   - Recording: enable call recording on the provider and store the
     resulting URL in `CallLogs.recordingUrl`.
4. **Real-time updates**: swap the `setInterval` simulation in
   `DataContext` for WebSockets (or the provider's status callbacks) so
   call status and agent presence update from real events instead of the
   demo engine.
