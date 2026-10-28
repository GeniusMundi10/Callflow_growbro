import { queryOptions } from "@tanstack/react-query";
import { queryClient, staticQuery } from "./liveData";
import { assembleCalls, cleanCallerName, istDayStart, supabaseFetch, type LiveCall, type LiveCdrRecord, type LiveRecording, type RecordingSummary, type TelephonyCallAnalysis } from "./telephony";

/** A lead is one customer number. Numbers arrive as +91…, 91…, 0… or bare, so the last 10 digits are the key. */
export const leadKey = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "").slice(-10);
export const leadPhone = (key: string) => `+91${key}`;

/**
 * The customer's number on a recording. Phone-synced outgoing calls store the agent's own mobile in caller_number
 * and the customer in called_did; every other recording has the customer in caller_number.
 */
export function customerNumber(row: Pick<RecordingSummary, "caller_number" | "called_did" | "agent_number">) {
  const agentKey = leadKey(row.agent_number);
  return agentKey && leadKey(row.caller_number) === agentKey ? row.called_did : row.caller_number;
}

export type Temperature = "hot" | "warm" | "cold" | "unknown";
export type LeadSignal = Pick<TelephonyCallAnalysis, "recording_id" | "lead_temperature" | "next_follow_up_date" | "company_name" | "created_at">;
export interface LeadAssignment { phone_number: string; assigned_agent_id: string }
export interface LeadHistoryRow { id: string; phone_number: string; from_agent_id: string | null; to_agent_id: string | null; assigned_by: string; created_at: string }

export interface LeadRow {
  key: string;
  phone: string;
  name: string | null;
  company: string | null;
  calls: number;
  lastCall: string;
  temperature: Temperature;
  followUp: string | null;
  agents: string[];
  assignedAgentId: string | null;
  recordings: { id: string; at: string; agent: string | null }[]; // to join call tags and derive the client's stage
}

// Newest 500 completed analyses, slim: enough for the list's temperature, company and follow-up chips.
export const leadSignalsQuery = staticQuery("leadSignals", () => supabaseFetch<LeadSignal[]>(
  "/rest/v1/telephony_call_analyses?select=recording_id,lead_temperature,next_follow_up_date,company_name,created_at&analysis_status=eq.completed&order=created_at.desc&limit=500",
));

export const leadAssignmentsQuery = staticQuery("leadAssignments", () => supabaseFetch<LeadAssignment[]>("/rest/v1/rpc/lead_assignments", { method: "POST", body: "{}" }));

export const leadHistoryQuery = (key: string) => queryOptions({
  queryKey: ["leadHistory", key],
  queryFn: () => supabaseFetch<LeadHistoryRow[]>(`/rest/v1/lead_assignment_history?select=*&phone_number=like.*${key}&order=created_at.asc&limit=100`),
  staleTime: 60 * 1000,
});

/**
 * Every call where this number is the customer, newest first: the destination of an outgoing call, the caller of an
 * incoming one. Matching the other side too would pull in every call an agent made when the key is an agent's mobile.
 */
export async function fetchLeadCalls(key: string): Promise<LiveCall[]> {
  if (key.length !== 10) return [];
  const [cdrRows, recordings] = await Promise.all([
    supabaseFetch<LiveCdrRecord[]>(`/rest/v1/telephony_cdr_records?select=*&or=(and(direction.eq.outbound,destination.like.*${key}),and(direction.eq.inbound,caller_number.like.*${key}),and(direction.is.null,caller_number.like.*${key}))&order=started_at.desc&limit=300`),
    supabaseFetch<LiveRecording[]>(`/rest/v1/call_recordings?select=*&or=(caller_number.like.*${key},called_did.like.*${key})&order=started_at.desc.nullslast&limit=300`),
  ]);
  return assembleCalls(cdrRows, recordings.filter((row) => leadKey(customerNumber(row)) === key));
}

export const leadCallsQuery = (key: string) => queryOptions({ queryKey: ["leadCalls", key], queryFn: () => fetchLeadCalls(key), staleTime: 60 * 1000 });

export async function reassignLead(key: string, agentId: string) {
  const result = await supabaseFetch<{ from_agent_id: string | null; to_agent_id: string }>("/rest/v1/rpc/reassign_lead", { method: "POST", body: JSON.stringify({ p_phone: leadPhone(key), p_agent_id: agentId }) });
  await Promise.all([queryClient.invalidateQueries({ queryKey: ["leadAssignments"] }), queryClient.invalidateQueries({ queryKey: ["leadHistory", key] })]);
  return result;
}

/** The AI writes "unknown", "null" or "n/a" into fields it could not fill; treat those as empty. */
const realText = (value: string | null | undefined) => (value && !/^(unknown|null|none|n\/?a|not (mentioned|specified|detected))$/i.test(value.trim()) ? value.trim() : null);

const temperatureOf = (value: string | null | undefined): Temperature => (value === "hot" || value === "warm" || value === "cold" ? value : "unknown");

/** One row per customer number from recent recordings, with the newest analysis signal and the stored owner. Agents' own numbers are never leads. */
export function buildLeadRows(recordings: RecordingSummary[], signals: LeadSignal[], assignments: LeadAssignment[], agentMobiles: (string | null | undefined)[] = []): LeadRow[] {
  const agentKeys = new Set(agentMobiles.map(leadKey).filter(Boolean));
  const signalByRecording = new Map(signals.map((signal) => [signal.recording_id, signal]));
  const ownerByKey = new Map(assignments.map((row) => [leadKey(row.phone_number), row.assigned_agent_id]));
  const rows = new Map<string, LeadRow>();
  const signalAt = new Map<string, string>();
  for (const recording of recordings) {
    const key = leadKey(customerNumber(recording));
    if (key.length !== 10 || agentKeys.has(key)) continue;
    const time = recording.started_at ?? recording.created_at;
    const name = cleanCallerName(recording.client_name) ?? cleanCallerName(recording.caller_name);
    let row = rows.get(key);
    if (!row) {
      row = { key, phone: leadPhone(key), name, company: null, calls: 0, lastCall: time, temperature: "unknown", followUp: null, agents: [], assignedAgentId: ownerByKey.get(key) ?? null, recordings: [] };
      rows.set(key, row);
    }
    row.calls += 1;
    row.recordings.push({ id: recording.id, at: time, agent: recording.agent_name?.trim() || null });
    if (time > row.lastCall) row.lastCall = time;
    if (!row.name) row.name = name;
    const agent = recording.agent_name?.trim();
    if (agent && !row.agents.includes(agent)) row.agents.push(agent);
    const signal = signalByRecording.get(recording.id);
    if (signal && signal.created_at > (signalAt.get(key) ?? "")) {
      signalAt.set(key, signal.created_at);
      row.temperature = temperatureOf(signal.lead_temperature);
      row.followUp = signal.next_follow_up_date;
      row.company = realText(signal.company_name) ?? row.company;
    }
  }
  return [...rows.values()].sort((a, b) => b.lastCall.localeCompare(a.lastCall));
}

/** Agents see leads they own, plus unowned leads they have spoken to. Admins see everything. */
export function visibleTo(row: LeadRow, agent: { id: string | null; name: string } | null) {
  if (!agent) return true;
  if (row.assignedAgentId) return row.assignedAgentId === agent.id;
  return row.agents.some((name) => name.toLowerCase() === agent.name.trim().toLowerCase());
}

/** A follow-up is due when the AI-extracted date parses and falls on or before today. Free-text dates never count. */
export function followUpDue(value: string | null, now = Date.now()) {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at < istDayStart(now) + 24 * 60 * 60 * 1000;
}

export const connected = (call: LiveCall) => (call.disposition ?? "").toUpperCase() === "ANSWERED";
export const talkSeconds = (call: LiveCall) => call.billable_seconds ?? call.duration_seconds ?? 0;

export interface LeadSummary {
  calls: number;
  connected: number;
  missed: number;
  talk: number;
  first: string | null;
  last: string | null;
  agents: { name: string; calls: number; last: string }[];
  latest: NonNullable<LiveCall["analysis"]> | null;
  name: string | null;
  company: string | null;
}

/** Stats strip, agents card and the newest completed analysis, all from the lead's calls (newest first). */
export function summarizeLead(calls: LiveCall[]): LeadSummary {
  const agents = new Map<string, { name: string; calls: number; last: string }>();
  let latest: LeadSummary["latest"] = null;
  for (const call of calls) {
    const time = call.started_at ?? call.created_at;
    const name = call.agent_name?.trim();
    if (name) {
      const entry = agents.get(name.toLowerCase()) ?? { name, calls: 0, last: time };
      entry.calls += 1;
      if (time > entry.last) entry.last = time;
      agents.set(name.toLowerCase(), entry);
    }
    if (!latest && call.analysis?.analysis_status === "completed") latest = call.analysis;
  }
  const times = calls.map((call) => call.started_at ?? call.created_at).sort();
  const connectedCount = calls.filter(connected).length;
  return {
    calls: calls.length,
    connected: connectedCount,
    missed: calls.length - connectedCount,
    talk: calls.reduce((sum, call) => sum + (connected(call) ? talkSeconds(call) : 0), 0),
    first: times[0] ?? null,
    last: times[times.length - 1] ?? null,
    agents: [...agents.values()].sort((a, b) => b.last.localeCompare(a.last)),
    latest,
    name: calls.map((call) => cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name)).find(Boolean) ?? realText(latest?.customer_name),
    company: realText(latest?.company_name),
  };
}
