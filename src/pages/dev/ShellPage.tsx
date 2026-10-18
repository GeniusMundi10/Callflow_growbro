import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../../context/AuthContext";
import { DestinationContext, WebCallContext } from "../../context/WebCallContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { IncomingCallOverlay } from "../../components/IncomingCallOverlay";
import { SyncView } from "../../components/MobileCallSyncPanel";
import AgentDashboard from "../agent/AgentDashboard";
import { queryClient } from "../../lib/liveData";
import { callPreferenceQuery, routesQuery, type LiveRoute } from "../../lib/telephony";
import { callsKey } from "../../lib/queries";
import CallLogsPage from "../admin/CallLogsPage";
import { sampleCalls, todayCalls } from "./fixtures";
import AdminDashboard from "../admin/AdminDashboard";
import { opsHealthQuery } from "../../lib/queries";
import type { User } from "../../types";

// Dev-only harness (dev-shell.html): the real shell and desk with stub user, softphone and data, no network.
// ?role=admin|agent  &at=/agent  &state=registered|offline|incoming|dialing|in-call  &num=digits  &pickup=1|0  &overlay=1
const q = new URLSearchParams(location.search);
const role: User["role"] = q.get("role") === "agent" ? "sales_agent" : "admin";
const stub: User = { id: "dev", name: role === "admin" ? "Priya Nair" : "Himanshu Dubey", email: "dev@example.test", role, status: "active", presence: "available", avatarColor: "#F5901E" };
const Page = ({ name }: { name: string }) => <div style={{ padding: 20 }}>{name} page body</div>;

const route = { id: "r1", did_e164: "+911144454642", source_name: "Youtube Legal Reg", agent_name: stub.name, agent_mobile: "", route_type: "website", delivery_mode: "web", web_username: "x", record_call: true, enabled: true, server_sync_status: "applied", updated_at: "", agent_id: "a" } as LiveRoute;
queryClient.setQueryData(routesQuery.queryKey, [route]);
queryClient.setQueryData(callPreferenceQuery(stub.name).queryKey, { agent_name: stub.name, updated_at: "", web_only: q.get("pickup") !== "0" });
const call = (id: string, disposition: string, num: string, dur: number, at: string) => ({ id, record_key: id, disposition, caller_number: num, called_number: null, duration_seconds: dur, started_at: at, direction: "inbound", client_name: null, recording: null, call_identity_id: null, answered_at: null, ended_at: null, billable_seconds: dur, caller_name: null, context: null, channel: null, destination_channel: null, last_app: null, last_data: null, unique_id: id, linked_id: id, did_e164: null });
queryClient.setQueryData(callsKey(undefined), [...todayCalls(), ...sampleCalls()]);
queryClient.setQueryData(opsHealthQuery.queryKey, { healthy: false, agents: { active: 16, total: 16 }, identities: { gaps: 0, failed_calls: 31 }, routes: { failed: 0 }, recordings: { pending: 0, failed: 0 }, analytics: { pending: 0, failed: 9, scheduled_retries: 9 }, freshness: { last_call_at: new Date().toISOString() } } as never);
queryClient.setQueryData(callsKey(stub.name), role === "sales_agent" && q.get("at") === "/agent/calls" ? sampleCalls(stub.name) : [call("c1", "ANSWERED", "+918252314860", 125, "2026-10-18T16:18:00Z"), call("c2", "NO ANSWER", "+919304780181", 0, "2026-10-18T15:21:00Z")]);

const noop = async () => {};
export default function ShellPage() {
  const [destination, setDestination] = useState(q.get("num") ?? "");
  if (q.get("only") === "sync") {
    const status = { micGranted: true, callLogGranted: true, notificationsGranted: true, recordingFolderSelected: true, batteryExempt: true, tokenSaved: true, syncAll: true, agentId: "a", lastRunMs: Date.UTC(2026, 9, 18, 20, 28), lastSummary: "", lastError: "" };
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
          {paths.filter((p) => !p.endsWith("/calls") && p !== "/admin").map((p) => <Route key={p} path={p} element={<Page name={p} />} />)}
        </Route></Routes>
      </MemoryRouter>
      {(value.incoming || q.get("overlay") === "1") && <IncomingCallOverlay caller="+91 93047 80181" onAnswer={noop} onDecline={noop} />}
    </DestinationContext.Provider></WebCallContext.Provider>
  </AuthContext.Provider></QueryClientProvider>;
}
