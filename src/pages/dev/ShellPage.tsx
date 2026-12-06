import { useEffect, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../../context/AuthContext";
import { DestinationContext, WebCallContext } from "../../context/WebCallContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { IncomingCallOverlay } from "../../components/IncomingCallOverlay";
import { SyncView } from "../../components/MobileCallSyncPanel";
import type { SetupStatus, SyncItem } from "../../lib/mobileCallSync";
import AgentDashboard from "../agent/AgentDashboard";
import { queryClient } from "../../lib/liveData";
import { agentsQuery, callPreferenceQuery, priorityTargetsQuery, recordingSummariesQuery, routesQuery, type LiveRoute } from "../../lib/telephony";
import { leadAssignmentsQuery, leadCallsQuery, leadHistoryQuery, leadSignalsQuery } from "../../lib/leads";
import LeadJourneyPage from "../LeadJourneyPage";
import { callsKey } from "../../lib/queries";
import CallLogsPage from "../admin/CallLogsPage";
import { leadFixtures, sampleCalls, tagFixtures, todayCalls } from "./fixtures";
import { clientOverridesQuery, tagDefsQuery, tagRowsQuery } from "../../lib/tags";
import AdminDashboard from "../admin/AdminDashboard";
import { opsHealthQuery } from "../../lib/queries";
import type { User } from "../../types";

// Dev-only harness (dev-shell.html): the real shell and desk with stub user, softphone and data, no network.
// ?role=admin|agent  &at=/agent  &state=registered|offline|incoming|dialing|in-call  &num=digits  &pickup=1|0  &overlay=1
const q = new URLSearchParams(location.search);
const role: User["role"] = q.get("role") === "agent" ? "sales_agent" : "admin";
const stub: User = { id: "dev", name: role === "admin" ? "Priya Nair" : "Arjun Rao", email: "dev@example.test", role, status: "active", presence: "available", avatarColor: "#F5901E" };
const Page = ({ name }: { name: string }) => <div style={{ padding: 20 }}>{name} page body</div>;

const route = { id: "r1", did_e164: "+911144454642", source_name: "Youtube Legal Reg", agent_name: stub.name, agent_mobile: "", route_type: "website", delivery_mode: "web", web_username: "x", record_call: true, enabled: true, server_sync_status: "applied", updated_at: "", agent_id: "a" } as LiveRoute;
queryClient.setQueryData(routesQuery.queryKey, [route, { ...route, id: "r2", did_e164: "+918041201200", source_name: "Website form", agent_name: "Arjun Rao" }]);
const leads = leadFixtures();
// Teams (departments) for the demo agents, so Call logs can show each call's department.
const demoTeams: Record<string, string> = { Bhavya: "sales", Jatin: "ops", "Saiansh Arora": "sales", "Himanshu Dubey": "hr", "Deepak Prasad": "sales" };
queryClient.setQueryData(agentsQuery.queryKey, [...leads.agents, ...Object.entries(demoTeams).map(([full_name, team], i) => ({ id: `demo-${i}`, full_name, mobile: "", active: true, team }))] as never);
queryClient.setQueryData(recordingSummariesQuery.queryKey, leads.recordings as never);
queryClient.setQueryData(leadSignalsQuery.queryKey, leads.signals as never);
queryClient.setQueryData(leadAssignmentsQuery.queryKey, leads.assignments);
const tagFx = tagFixtures();
queryClient.setQueryData(tagDefsQuery.queryKey, tagFx.defs);
queryClient.setQueryData(tagRowsQuery.queryKey, tagFx.rows as never);
// ?override=1: a person set this client to Negotiating before the later calls (shows the "calls disagree" suggestion).
queryClient.setQueryData(clientOverridesQuery.queryKey, q.get("override") === "1" ? [{ lead_key: leads.key, dimension: "stage", tag_key: "negotiating", action: "set", set_by: "priya.nair@eltcorporate.com", set_at: "2026-10-10T00:00:00Z" }] as never : []);
queryClient.setQueryData(leadCallsQuery(leads.key).queryKey, leads.calls);
queryClient.setQueryData(leadHistoryQuery(leads.key).queryKey, leads.history);
queryClient.setQueryData(priorityTargetsQuery.queryKey, { r2: ["Arjun Rao", "Priya Nair", "Meera Iyer"].map((agent_name, priority) => ({ route_id: "r2", priority, agent_id: agent_name, agent_name, agent_mobile: "", ring_seconds: 20, enabled: true })) });
queryClient.setQueryData(callPreferenceQuery(stub.name).queryKey, { agent_name: stub.name, updated_at: "", web_only: q.get("pickup") !== "0" });
const call = (id: string, disposition: string, num: string, dur: number, at: string) => ({ id, record_key: id, disposition, caller_number: num, called_number: null, duration_seconds: dur, started_at: at, direction: "inbound", client_name: null, recording: null, call_identity_id: null, answered_at: null, ended_at: null, billable_seconds: dur, caller_name: null, context: null, channel: null, destination_channel: null, last_app: null, last_data: null, unique_id: id, linked_id: id, did_e164: null });
// ?mom=1: call c2 was analysed as minutes of meeting (an HR / Ops style call), to see the minutes panel and its Tags tab.
const momCall = q.get("mom") === "1";
queryClient.setQueryData(callsKey(undefined), [...todayCalls(), ...sampleCalls()].map((c) => (momCall && c.id === "c2" && c.analysis ? { ...c, analysis: { ...c.analysis, analyzed_by: "CallingFlow MoM" } } : c)));
if (momCall) queryClient.setQueryData(["callMinutes", "rec-c2"], { summary: "Weekly ops sync: onboarding backlog and the new pickup rule.", meeting_title: "Ops weekly sync", attendees: [{ name: "Jatin", role: "Ops lead" }], topics: ["Onboarding backlog"], decisions: ["Pickup stays on web first"], action_items: [{ task: "Share the backlog list", owner: "Jatin", due_date: null, status: "open" }], next_follow_up_date: null, next_steps: "Review on Friday" });
queryClient.setQueryData(opsHealthQuery.queryKey, { healthy: false, agents: { active: 16, total: 16 }, identities: { gaps: 0, failed_calls: 31 }, routes: { failed: 0 }, recordings: { pending: 0, failed: 0 }, analytics: { pending: 0, failed: 9, scheduled_retries: 9 }, freshness: { last_call_at: new Date().toISOString() } } as never);
queryClient.setQueryData(callsKey(stub.name), role === "sales_agent" && q.get("at") === "/agent/calls" ? sampleCalls(stub.name) : [call("c1", "ANSWERED", "+918252314860", 125, "2026-10-18T16:18:00Z"), call("c2", "NO ANSWER", "+919304780181", 0, "2026-10-18T15:21:00Z")]);

const noop = async () => {};

// ?only=sync&sim=1: plays the native worker's queue (queued 2 s -> uploading 5 s -> uploaded) every 12 s, plus one failed item, to check the sync animations.
function SyncSim() {
  const [status, setStatus] = useState<SetupStatus>(() => ({ micGranted: true, callLogGranted: true, contactsGranted: true, notificationsGranted: true, recordingFolderSelected: true, batteryExempt: true, tokenSaved: true, syncAll: true, agentId: "a", lastRunMs: Date.now(), lastSummary: "", lastError: "", uploadedTotal: 12, pbxTotal: 0,
    queue: [{ id: "f1", number: "+919873261450", direction: "outgoing", startedMs: Date.now() - 14 * 60000, durationSeconds: 390, state: "failed", progress: 0, error: "network timed out", retryAtMs: Date.now() + 2 * 60000 }] }));
  useEffect(() => {
    const patch = (fn: (s: SetupStatus) => SetupStatus) => setStatus((s) => fn({ ...s, lastRunMs: Date.now() }));
    const item = (id: string, state: SyncItem["state"], progress: number): SyncItem => ({ id, number: "+919810022418", direction: "outgoing", startedMs: Date.now() - 20000, durationSeconds: 252, state, progress, error: "", retryAtMs: 0 });
    let n = 0;
    const cycle = () => {
      const id = `c${n++}`;
      const rest = (s: SetupStatus) => (s.queue ?? []).filter((i) => i.id !== id);
      patch((s) => ({ ...s, queue: [...rest(s), item(id, "queued", 0)] }));
      const timers = [window.setTimeout(() => patch((s) => ({ ...s, queue: [...rest(s), item(id, "uploading", 0)] })), 2000)];
      for (let p = 1; p <= 10; p++) timers.push(window.setTimeout(() => patch((s) => ({ ...s, queue: [...rest(s), item(id, "uploading", p * 10)] })), 2000 + p * 450));
      timers.push(window.setTimeout(() => patch((s) => ({ ...s, uploadedTotal: (s.uploadedTotal ?? 0) + 1, queue: [...rest(s), item(id, "uploaded", 100)] })), 7000));
      timers.push(window.setTimeout(() => patch((s) => ({ ...s, queue: rest(s) })), 37000));
      return timers;
    };
    cycle();
    const loop = window.setInterval(cycle, 12000);
    return () => window.clearInterval(loop);
  }, []);
  return <div style={{ padding: 20, background: "var(--bg)", color: "var(--ink)", fontFamily: "var(--font-ui)", minHeight: "100vh", maxWidth: 390 }}><SyncView status={status} busy={null} error={null} onRun={() => {}} /></div>;
}
export default function ShellPage() {
  const [destination, setDestination] = useState(q.get("num") ?? "");
  if (q.get("only") === "sync" && q.get("sim") === "1") return <SyncSim />;
  if (q.get("only") === "sync") {
    const status = { micGranted: true, callLogGranted: true, contactsGranted: true, notificationsGranted: true, recordingFolderSelected: true, batteryExempt: true, tokenSaved: true, syncAll: true, agentId: "a", lastRunMs: Date.UTC(2026, 9, 18, 20, 28), lastSummary: "", lastError: "" };
    return <div style={{ padding: 20, background: "var(--bg)", color: "var(--ink)", fontFamily: "var(--font-ui)", minHeight: "100vh" }}><SyncView status={status} busy={null} error={null} onRun={() => {}} /></div>;
  }
  const state = q.get("state") ?? "registered";
  const value = { enabled: true, state, message: state === "registered" ? "Ready for calls" : "", callPhase: "idle", mediaMessage: null, remoteName: "+919304780181", incoming: state === "incoming", registeredEndpoints: [], endpointUsernames: [], refresh: noop, reconnect: noop, disconnect: noop, answer: noop, reject: noop, dial: noop, hangup: noop };
  const auth = { user: stub, loading: false, login: async () => stub, logout: noop, changePassword: noop };
  const at = q.get("at") ?? (role === "admin" ? "/admin" : "/agent");
  const paths = role === "admin" ? ["/admin", "/admin/calls", "/admin/numbers", "/admin/agents", "/admin/clients", "/admin/zoho"] : ["/agent/calls", "/agent/contacts"];
  return <QueryClientProvider client={queryClient}><AuthContext.Provider value={auth}>
    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
    <WebCallContext.Provider value={value as any}><DestinationContext.Provider value={{ destination, setDestination }}>
      <MemoryRouter initialEntries={[at]}>
        <Routes><Route element={<DashboardLayout />}>
          {role === "sales_agent" && <Route path="/agent" element={<AgentDashboard />} />}
          {role === "admin" && <Route path="/admin" element={<AdminDashboard />} />}
          {role === "admin" && <Route path="/admin/calls" element={<CallLogsPage />} />}
          {role === "sales_agent" && <Route path="/agent/calls" element={<CallLogsPage agentOnly />} />}
          {role === "admin" && <Route path="/admin/clients/:key?" element={<LeadJourneyPage role="admin" />} />}
          {role === "sales_agent" && <Route path="/agent/contacts/:key?" element={<LeadJourneyPage role="agent" />} />}
          {paths.filter((p) => !p.endsWith("/calls") && !p.endsWith("/clients") && !p.endsWith("/contacts") && p !== "/admin").map((p) => <Route key={p} path={p} element={<Page name={p} />} />)}
        </Route></Routes>
      </MemoryRouter>
      {(value.incoming || q.get("overlay") === "1") && <IncomingCallOverlay caller="+91 93047 80181" onAnswer={noop} onDecline={noop} />}
    </DestinationContext.Provider></WebCallContext.Provider>
  </AuthContext.Provider></QueryClientProvider>;
}
