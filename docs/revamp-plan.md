# Ledger revamp plan (audit, no code changed)

Source: `design_handoff_callingflow_ledger/` (README + docs + tokens). Branch `revamp/ui`, worktree `C:\dev\GrowBrow-revamp`.

## 1. Stack today
- React 19 + TS + Vite 8, Tailwind **3** (`darkMode: "class"`), react-router 7 (layout routes, every page `React.lazy`), react-query 5 with persisted cache + realtime invalidation (`lib/queries.ts`, `liveData.ts`), SIP.js softphone in `WebCallContext`, Capacitor 8 Android shell.
- Styling: Tailwind utilities over CSS-var tokens in `src/index.css` (space-separated RGB triplets, e.g. `--canvas: 245 247 251`; `tailwind.config.js` maps them to `bg-canvas`, `text-muted`, ...). Theme = `.dark` class on root via `AppearanceContext` / `lib/appearance.ts`.
- Component lib: none. Shared primitives in `components/ui.tsx` (110 lines) + `Modal.tsx`. Icons: `lucide-react` (22 files). Font: Inter (config only; check `index.html`).
- No Storybook, no Playwright, no `geist`, no `@phosphor-icons/react` installed. Tests: vitest only.

## 2. Screen -> file map
| Ledger screen | Today |
|---|---|
| Shell (sidebar, mobile bar, topbar, footer) | `components/DashboardLayout.tsx`, `Sidebar.tsx`, `MobileNav.tsx`, `Topbar.tsx`, `CorporateFooter.tsx`, `Logo.tsx` |
| Admin Overview | `pages/admin/AdminDashboard.tsx` |
| Call logs, admin **and** agent | `pages/admin/CallLogsPage.tsx` (`agentOnly`), `ZohoCallPanel.tsx`, `MinutesPanel.tsx` (HR/Ops) |
| Numbers & routing (priority, change recipient) | `pages/admin/NumbersPage.tsx` |
| Agents / Clients / Zoho (not designed) | `AgentsPage.tsx`, `ClientsPage.tsx`, `ZohoSyncPage.tsx` |
| Agent calling desk (dialer, web pickup, numbers, recent, mobile sync) | `pages/agent/AgentDashboard.tsx`, `DashboardPhone.tsx`, `MobileCallSyncPanel.tsx`, `ZohoDialBanner.tsx` |
| Incoming call overlay | **none today**: incoming handling lives in `context/WebCallContext.tsx`; find where its incoming state is rendered (likely `AgentDashboard`) |
| Contacts | `pages/agent/ContactsPage.tsx` (36 lines), `lib/contacts.ts` |
| Sign in / Create account | `pages/Login.tsx` (email-or-username + signup with username picker + team) |

## 3. Data/logic sources (must not change)
- Softphone/WebRTC + incoming: `WebCallContext.tsx` (`useWebCall`, `useDialDestination`), `lib/callProgress.ts`.
- Analysis (lead score, efficacy, coaching, details, transcript, summary): `telephony_call_analyses` via `lib/telephony.ts` (`fetchAnalysisDetail` lazily loads transcript + `metric_evaluations`); scoring rules `docs/call-scoring-rules.md`.
- Reanalyze: `lib/operations.ts` -> `POST /api/analytics/retry` with `force:true` (60 s cooldown -> 409; handle as error state).
- Routing: `createRoutingChangeRequest`, `saveRoutePriorityTargets` in `lib/telephony.ts`; roster from `fetchAgents`.
- Mobile sync states (Queued/Uploading/Uploaded/Failed): `MobileCallSyncPanel` + `lib/mobileCallSync.ts`.

## 4. Gaps between design and product (need decisions)
1. **Coaching tab**: design has What went well / To improve / Next actions. Check whether `telephony_call_analyses` stores these; if not, derive from existing fields or hide (README says never ship samples).
2. **Call details**: 10 fields; map to existing sales-field columns, rest "Not detected".
3. **Efficacy tab**: 16 parameters are fixed in design; real `metric_evaluations` come from `call-scoring-rules.md`. Render from data, verify names/codes match.
4. **HR/Ops calls** show `MinutesPanel`, not in the design. Keep it, restyle only.
5. **Admin nav**: design lists Overview, Call logs, Numbers & routing, Agents, Clients, Zoho CRM. Matches the 6 routes.
6. **Contacts "History" action** and **Recent calls** on desk: confirm existing handlers.
7. Design ring-timer on priority rows was removed; seconds field stays (`Ring [n] sec`).
8. Agent "Load more" (5 rows) vs current day-paging: keep day paging, present as Load more.

## 5. Conflicts with existing design system
- Palette: cool blue/navy, brand indigo, Inter  ->  Ledger warm paper, ink, one orange accent, Geist/Geist Mono.
- Token format: existing is RGB triplets + `.dark` class; Ledger `tokens.css` is hex + `[data-theme="dark"]`. Plan: add Ledger tokens as a **separate** layer (`src/ledger/tokens.css`) and new `ledger` Tailwind colors, gated by `data-ledger` on root, so old UI keeps working until each screen flips. Theme toggle sets both `.dark` and `data-theme`.
- Icons: lucide -> Phosphor (regular/fill). New screens use Phosphor only; lucide removed at the end.
- Existing semantic names (`success`, `danger`, `insight`, `info`, `warning`) overlap new tokens with different values; Ledger code must use the new names only.
- Handoff `CLAUDE.md` says branch `feat/ledger-revamp`; this repo's rule is `revamp/ui`. Using `revamp/ui`.
- Handoff tooling assumes Storybook + Playwright baselines in `design_handoff.../screenshots/` (folder not in the zip, so no baseline images; compare against the viewer HTML).

## 6. Migration order and risks
1. Foundation: tokens, fonts (`geist`), Phosphor, theme provider, `/dev/tokens` page. Risk: dual theme mechanisms.
2. Primitives (extend `ui.tsx` or new `src/ledger/`): Button, Segmented, Toggle, Collapse, AutoHeight, ThinScroll, etc.
3. Shell: Sidebar + floating-pill `MobileNav` (+Topbar changes). Risk: `DashboardLayout` is shared by both roles and all pages; do it behind the flag.
4. Agent calling desk + incoming overlay. Risk: `WebCallContext`/single-tab lock; presentation only.
5. Call logs + shared `CallIntelligence`. Highest risk: `CallLogsPage` is the high-collision file shared by admin/agent/Zoho/MoM.
6. Numbers & routing. Risk: priority save + routing request flow with the PBX worker.
7. Overview + Contacts.
8. Dark-mode QA, visual tests, a11y.
9. Flag `ledger_ui` and PR. Needs a per-tenant source (no tenant concept in the code today; likely a localStorage/URL/profile flag first).

## 7. Open questions
- OK to add deps: `geist`, `@phosphor-icons/react`, `@playwright/test`, `@axe-core/playwright` (Storybook skipped; `/dev/tokens` page instead)?
- Flag scope for `ledger_ui`: per-user (`user_profiles`), env var, or hard cut-over on this branch?
- Admin Agents/Clients/Zoho: restyle with primitives, as README says?
- Commit `design_handoff_callingflow_ledger/` (4 MB of reference HTML) into the repo, or keep it untracked/gitignored?
