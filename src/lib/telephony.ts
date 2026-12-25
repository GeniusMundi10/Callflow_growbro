import type { SyntheticEvent } from "react";
import { SUPABASE_KEY, SUPABASE_URL, accessTokenForData } from "./auth";
import { normalizeWebsiteNumber, replacePrimaryAgent } from "./routing";
import { queryOptions } from "@tanstack/react-query";
import { invalidateAllCached, invalidateTable, queryClient, staticQuery, type CallChangeKeys } from "./liveData";

export interface LiveRecording {
  id: string;
  call_identity_id: string | null;
  linked_id: string | null;
  unique_id?: string | null;
  direction?: string | null;
  filename: string;
  caller_number: string | null;
  caller_name: string | null;
  client_id: string | null;
  client_name: string | null;
  call_status: string | null;
  disposition: string | null;
  called_did: string | null;
  source_name: string | null;
  agent_name: string | null;
  agent_number: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  billable_seconds: number | null;
  storage_bucket: string;
  storage_path: string;
  size_bytes: number | null;
  upload_status: "pending" | "uploading" | "uploaded" | "failed";
  failure_code: string | null;
  failure_message: string | null;
  uploaded_at: string | null;
  created_at: string;
}

export interface LiveCdrRecord {
  id?: string;
  call_identity_id: string | null;
  identity_source?: string | null;
  failure_code?: string | null;
  failure_message?: string | null;
  call_state?: "unknown" | "completed" | "missed" | "failed" | string;
  record_key: string;
  started_at: string | null;
  answered_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  billable_seconds: number | null;
  disposition: string | null;
  caller_name: string | null;
  caller_number: string | null;
  called_number: string | null;
  context: string | null;
  channel: string | null;
  destination_channel: string | null;
  last_app: string | null;
  last_data: string | null;
  unique_id: string | null;
  linked_id: string | null;
  direction: string | null;
  did_e164: string | null;
  outbound_did: string | null;
  source_name: string | null;
  agent_name: string | null;
  agent_number: string | null;
  extension: string | null;
  destination: string | null;
  recording_file: string | null;
  created_at: string;
}

export interface LiveCall extends LiveCdrRecord {
  id: string;
  client_name: string | null;
  recording: LiveRecording | null;
  analysis?: TelephonyCallAnalysis | null;
  /** On a shared source phone: the sales agent who named themselves on the call. Display only; agent_name stays the phone. */
  matched_agent?: string | null;
}

/** Shared source phones (Phone1..8) are not people, so the name said on the call says who took it. Only one clear active sales agent counts: a full name, or a first name nobody else has. */
export function matchSharedPhoneAgent(recorded: string | null | undefined, spoken: string | null | undefined, agents: Pick<LiveAgent, "full_name" | "active" | "team">[]): string | null {
  const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  const said = norm(spoken ?? "");
  if (!said || !/^phone\s*\d/i.test(recorded?.trim() ?? "")) return null;
  const people = agents.filter((agent) => agent.active && (agent.team ?? "sales") === "sales" && !/^(phone|tester)/i.test(agent.full_name));
  const exact = people.find((agent) => norm(agent.full_name) === said);
  if (exact) return exact.full_name;
  const first = said.includes(" ") ? [] : people.filter((agent) => norm(agent.full_name).split(" ")[0] === said);
  return first.length === 1 ? first[0].full_name : null;
}

/** "Aarush Arora (Phone3)" when a shared phone's call was matched, else the recorded agent. */
export const agentLabel = (call: Pick<LiveCall, "agent_name" | "matched_agent">) => call.matched_agent ? `${call.matched_agent} (${call.agent_name})` : call.agent_name;

/**
 * Merge a fresh server snapshot into the rows already rendered on screen.
 * New rows are added at the front, existing rows are updated in place, and
 * rows missing from a bounded/transient snapshot are intentionally retained.
 * This keeps historical cards and their audio elements mounted during refresh.
 */
export function mergeHistoricalRows<T extends { id: string }>(current: T[], incoming: T[]) {
  const incomingById = new Map(incoming.map((row) => [row.id, row]));
  const existingIds = new Set(current.map((row) => row.id));
  const updatedCurrent = current.map((row) => incomingById.get(row.id) ?? row);
  const newRows = incoming.filter((row) => !existingIds.has(row.id));
  return [...newRows, ...updatedCurrent];
}

export interface TelephonyCallAnalysis {
  id: string;
  recording_id: string;
  call_identity_id: string | null;
  transcript: string | null;
  transcript_language: string | null;
  transcript_status: "pending" | "processing" | "completed" | "failed";
  analysis_status: "pending" | "processing" | "completed" | "failed";
  analysis_error: string | null;
  customer_name: string | null;
  company_name: string | null;
  phone_number: string | null;
  product_requirement: string | null;
  budget_range: string | null;
  timeline_for_purchase: string | null;
  decision_maker_status: string | null;
  key_objections: string | null;
  next_follow_up_date: string | null;
  next_action_required: string | null;
  summary: string | null;
  sentiment: "positive" | "neutral" | "negative" | null;
  lead_score: number | null;
  estimated_revenue: number | null;
  revenue_category: "high_potential" | "needs_followup" | "low_potential" | "no_conversation" | null;
  buying_signals: string[] | null;
  pain_points: string[] | null;
  competitor_mentions: string[] | null;
  compliance_or_risk_flags: string[] | null;
  call_quality_score: number | null;
  buying_urgency: "within_15_days" | "within_1_month" | "after_1_month" | "unknown" | null;
  potential_revenue_band: "above_2_5_lakhs" | "50k_to_2_5_lakhs" | "less_than_50k" | "unknown" | null;
  lead_temperature: "hot" | "warm" | "cold" | "unknown" | null;
  lead_score_reason: string | null;
  metric_evaluations: Array<{ metricId: string; label?: string; prefix?: string; mandatory?: boolean; weight?: number; triggerPresent: boolean | null; status: "hit" | "missed" | "not_applicable" | "negative"; evidence: string | null; reasoning: string | null; confidence: number }> | null;
  efficacy_composite_score: number | null;
  mandatory_subscore: number | null;
  optional_subscore: number | null;
  penalty_applied: number | null;
  passed_gate: boolean | null;
  mandatory_all_hit: boolean | null;
  optional_hit_rate: number | null;
  negative_flag_count: number | null;
  gate_reasoning: string | null;
  efficacy_status: "excellent" | "strong" | "needs_coaching" | "critical" | null;
  coaching_summary: string | null;
  improvement_areas: string[] | null;
  recommended_actionables: string[] | null;
  /** The name the agent gave for themselves on the call. */
  spoken_agent_name?: string | null;
  analyzed_by: string | null;
  analyzed_at: string | null;
  consecutive_failures?: number | null;
  next_attempt_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TelephonyClient {
  id: string;
  phone_number: string;
  display_name: string | null;
  name_source: "manual" | "provider" | "imported";
  lookup_status: "not_requested" | "pending" | "found" | "not_found" | "failed";
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface LiveRoute {
  id: string;
  did_e164: string;
  source_name: string;
  website_number?: string | null;
  agent_id: string | null;
  agent_name: string;
  agent_mobile: string;
  route_type: string;
  delivery_mode: "mobile" | "web";
  web_username: string | null;
  record_call: boolean;
  enabled: boolean;
  server_sync_status: string;
  updated_at: string;
}

export interface RouteHistory {
  route_id: string;
  did_e164: string;
  source_name: string;
  agent_id: string | null;
  agent_name: string;
  agent_mobile: string;
  effective_from: string;
  effective_to: string | null;
  web_username: string | null;
  delivery_mode?: "web" | "mobile";
}

export interface LiveAgent {
  id: string;
  full_name: string;
  mobile: string;
  email: string | null;
  active: boolean;
  /** Company-owned phone: the Android app uploads all of this agent's calls, not only those on the company's lines. */
  sync_all_calls?: boolean;
  /** A key from the company's teams; the team decides between sales analysis and meeting minutes. */
  team?: string;
  created_at: string;
  updated_at: string;
}

export interface RoutingChangeRequest {
  id: string;
  route_id: string;
  did_e164: string;
  previous_agent_name: string;
  previous_agent_mobile: string;
  requested_agent_id: string;
  requested_agent_name: string;
  requested_agent_mobile: string;
  previous_delivery_mode: "mobile" | "web";
  previous_web_username: string | null;
  requested_delivery_mode: "mobile" | "web";
  requested_web_username: string | null;
  status: "pending" | "applying" | "applied" | "failed" | "rolled_back";
  error_message: string | null;
  transaction_id: string | null;
  requested_at: string;
  applied_at: string | null;
}

export interface AgentCallPreference {
  agent_name: string;
  web_only: boolean;
  updated_at: string;
}

export interface RoutePriorityTarget {
  id?: string;
  route_id: string;
  priority: number;
  agent_id: string;
  agent_name: string;
  agent_mobile: string;
  ring_seconds: number;
  /** Legacy snapshot fields retained for compatibility; routing now resolves these from the agent's live setting. */
  delivery_mode?: "mobile" | "web";
  web_username?: string | null;
  enabled: boolean;
}

export async function supabaseFetch<T>(path: string, init?: RequestInit): Promise<T> {
  // A build without a project never gets here: AuthProvider shows CONFIG_ERROR instead of the app.
  // Always as the signed-in person: the database decides what they may see. The public key alone gets nothing.
  const send = (token: string) => fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const token = await accessTokenForData();
  let response = await send(token);
  if (response.status === 401) response = await send(await accessTokenForData(token));
  if (!response.ok) {
    const detail = await response.text();
    if (response.status === 402) throw new Error("The data service is temporarily unavailable (project usage limit reached). Please contact your administrator.");
    try {
      const body = JSON.parse(detail) as { code?: string; message?: string };
      if (body.code === "P0001" && body.message) throw new Error(body.message);
      if (body.code === "23505") throw new Error(body.message?.includes("mobile") ? "Somebody else already has that mobile number." : "That is already in use.");
      // The database's own refusals are sentences; its access rules are not.
      if (body.code === "42501" && body.message) throw new Error(/row-level security|permission denied/.test(body.message) ? "You are not allowed to do this." : body.message);
    } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    throw new Error(`Supabase request failed (${response.status}): ${detail || response.statusText}`);
  }
  if (init?.method && init.method !== "GET") {
    const table = path.match(/^\/rest\/v1\/([a-z_]+)/)?.[1];
    if (table) invalidateTable(table); else if (path.startsWith("/rest/v1/rpc/")) invalidateAllCached();
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function extractWebUsername(...values: Array<string | null | undefined>) {
  for (const value of values) {
    const match = value?.match(/\bAgent_Line_\d+\b/i);
    if (match) return match[0].toUpperCase();
  }
  for (const value of values) {
    const match = value?.match(/(?:^|_)((?:20[1-9]|210))(?:_|\.|$)/);
    if (match) return `AGENT_LINE_${Number(match[1]) - 200}`;
  }
  return null;
}

export function resolveOutboundAgentIdentity(
  input: Pick<LiveCdrRecord, "channel" | "destination_channel" | "caller_name" | "extension" | "did_e164"> & { filename?: string | null; started_at?: string | null },
  routes: LiveRoute[],
  history: RouteHistory[] = [],
) {
  const username = extractWebUsername(
    input.channel,
    input.destination_channel,
    input.caller_name,
    input.extension,
    input.filename,
  );
  if (!username) return { agent_name: null, agent_number: null, web_username: null };

  const callTime = input.started_at ? new Date(input.started_at).getTime() : Number.NaN;
  const allEndpointMatches = Number.isNaN(callTime)
    ? []
    : history.filter((route) => route.web_username?.toUpperCase() === username).filter((route) => {
        const starts = new Date(route.effective_from).getTime();
        const ends = route.effective_to ? new Date(route.effective_to).getTime() : Number.POSITIVE_INFINITY;
        return starts <= callTime && callTime < ends;
      });
  const webPeriods = allEndpointMatches.filter((route) => route.delivery_mode === "web");
  const endpointMatches = webPeriods.length ? webPeriods : allEndpointMatches;
  const endpointAgents = new Set(endpointMatches.map((route) => route.agent_id ?? route.agent_name));
  // The browser endpoint is the strongest outbound identity. If a username
  // was accidentally assigned to two routes at the same time, the DID route
  // period disambiguates that specific call instead of guessing from current
  // state.
  const historicalRoute = endpointMatches.length === 1 || endpointAgents.size === 1
    ? endpointMatches[0]
    : endpointMatches.find((match) => match.did_e164 === input.did_e164);
  if (historicalRoute) {
    return {
      agent_name: historicalRoute.agent_name,
      agent_number: historicalRoute.agent_mobile,
      web_username: username,
    };
  }
  if (!Number.isNaN(callTime) && history.some((route) => route.web_username?.toUpperCase() === username)) {
    return { agent_name: null, agent_number: null, web_username: username };
  }
  if (input.did_e164 && !routes.some((route) => route.enabled && route.delivery_mode === "web" && route.web_username?.toUpperCase() === username)) {
    const didRoute = routes.find((route) => route.enabled && route.did_e164 === input.did_e164);
    if (didRoute) {
      return {
        agent_name: didRoute.agent_name,
        agent_number: didRoute.agent_mobile,
        web_username: username,
      };
    }
  }
  // For rows without a matching DID route, use the current active WebRTC
  // route. A retired mobile route may retain an old web_username, so prefer a
  // current web route when more than one route matches.
  const matchingRoutes = routes
    .filter((route) => route.enabled && route.web_username?.toUpperCase() === username)
    .sort((left, right) => Number(right.delivery_mode === "web") - Number(left.delivery_mode === "web"));
  const route = matchingRoutes[0];
  return {
    agent_name: route?.agent_name ?? null,
    agent_number: route?.agent_mobile ?? null,
    web_username: username,
  };
}

function enrichFilenameMetadata(row: LiveRecording, routes: LiveRoute[], history: RouteHistory[]) {
  const inboundMatch = row.filename.match(/^inbound_(\d{8}-\d{6})_([^_]+)_([^_]+)_([^_]+)_([^_]+)_(.+)\.wav$/i);
  const outboundMatch = row.filename.match(/^outbound_(\d{8}-\d{6})_([^_]+)_([^_]+)_([^_]+)_(.+)\.wav$/i);
  const match = inboundMatch ?? outboundMatch;
  if (!match) return row;
  const [, stamp, first, second, third, fourth] = match;
  let started = row.started_at;
  if (!started) {
    const year = Number(stamp.slice(0, 4));
    const month = Number(stamp.slice(4, 6)) - 1;
    const day = Number(stamp.slice(6, 8));
    const hour = Number(stamp.slice(9, 11));
    const minute = Number(stamp.slice(11, 13));
    const second = Number(stamp.slice(13, 15));
    // The telephony server names files with Asia/Kolkata local time, not UTC.
    // Convert that local timestamp to UTC before matching immutable route periods.
    started = new Date(Date.UTC(year, month, day, hour, minute, second) - (5 * 60 + 30) * 60 * 1000).toISOString();
  }
  const isOutbound = Boolean(outboundMatch);
  const caller = isOutbound ? second : first;
  const did = isOutbound ? first : second;
  const agent = isOutbound ? null : third;
  const destination = isOutbound ? null : fourth;
  const normalizedDid = row.called_did ?? `+91${did.replace(/^91/, "")}`;
  const route = routes.find((candidate) => candidate.did_e164 === normalizedDid);
  const callTime = new Date(started).getTime();
  const historicalRoute = history.find((candidate) => candidate.did_e164 === normalizedDid && new Date(candidate.effective_from).getTime() <= callTime && (!candidate.effective_to || callTime < new Date(candidate.effective_to).getTime()));
  const outboundAgent = isOutbound
    ? resolveOutboundAgentIdentity({ channel: null, destination_channel: null, caller_name: row.caller_name, extension: null, did_e164: normalizedDid, started_at: started, filename: row.filename }, routes, history)
    : null;
  return {
    ...row,
    caller_number: row.caller_number ?? `+91${caller.replace(/^91/, "")}`,
    called_did: normalizedDid,
    source_name: row.source_name ?? historicalRoute?.source_name ?? route?.source_name ?? null,
    agent_name: row.agent_name ?? (isOutbound ? outboundAgent?.agent_name ?? null : historicalRoute?.agent_name ?? (agent ? agent : route?.agent_name ?? null)),
    agent_number: row.agent_number ?? (isOutbound ? outboundAgent?.agent_number ?? null : historicalRoute?.agent_mobile ?? route?.agent_mobile ?? (destination ? `+91${destination.replace(/^91/, "")}` : null)),
    started_at: started,
  };
}

function normalizeCaller(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "").replace(/^0+/, "").replace(/^91/, "");
}

export function cleanCallerName(value: string | null | undefined) {
  const raw = (value ?? "").trim();
  const structured = raw.match(/^\s*"?([^"<]*)"?\s*<[^>]+>\s*$/);
  const cleaned = (structured?.[1] ?? raw).replace(/^"|"$/g, "").trim();
  return cleaned && !["unavailable", "unknown", "anonymous", "private", "restricted", "n/a"].includes(cleaned.toLowerCase()) ? cleaned : null;
}

export function callerLabel(name: string | null | undefined, number: string | null | undefined) {
  return cleanCallerName(name) ?? formatPhone(number);
}

export function callerInitials(name: string | null | undefined, number: string | null | undefined) {
  const label = cleanCallerName(name);
  if (label) return label.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const digits = (number ?? "").replace(/\D/g, "");
  return digits.slice(-2) || "?";
}

function enrichClient(row: LiveRecording, clients: TelephonyClient[]) {
  const client = clients.find((candidate) => normalizeCaller(candidate.phone_number) === normalizeCaller(row.caller_number));
  return { ...row, caller_name: cleanCallerName(row.caller_name), client_id: client?.id ?? null, client_name: client?.display_name ?? cleanCallerName(row.caller_name) };
}

/** Just enough of a recording to attribute it to an agent and a caller (Agents and Clients counts). */
export type RecordingSummary = Pick<LiveRecording, "id" | "filename" | "started_at" | "created_at" | "called_did" | "caller_name" | "caller_number" | "client_name" | "source_name" | "agent_name" | "agent_number" | "upload_status">;

// Latest 500 recordings, slim columns only: the same attribution as the call list at a fraction of the download.
export const recordingSummariesQuery = staticQuery("recordingSummaries", async (): Promise<RecordingSummary[]> => {
  const [rows, routes, history, clients] = await Promise.all([
    supabaseFetch<LiveRecording[]>("/rest/v1/call_recordings?select=id,filename,started_at,created_at,called_did,caller_name,caller_number,source_name,agent_name,agent_number,upload_status&order=started_at.desc.nullslast,created_at.desc&limit=500"),
    fetchRoutes(),
    fetchRouteHistory(),
    fetchClients(),
  ]);
  // enrichFilenameMetadata / enrichClient only read the selected columns.
  return rows.map((row) => enrichClient(enrichFilenameMetadata(row, routes, history), clients));
});

function isAnswered(disposition: string | null) {
  return (disposition ?? "").toUpperCase() === "ANSWERED";
}

function recordingIsAnswered(recording: LiveRecording | null) {
  if (!recording) return false;
  if (isAnswered(recording.disposition) || (recording.call_status ?? "").toUpperCase() === "ANSWERED") return true;
  if (recording.disposition || recording.call_status) return false;
  return recordingHasAudio(recording);
}

function recordingHasAudio(recording: LiveRecording | null) {
  return Boolean(recording && (recording.size_bytes ?? 0) > 44);
}

function choosePrimaryCdr(rows: LiveCdrRecord[]) {
  return [...rows].sort((a, b) => {
    if (isAnswered(a.disposition) !== isAnswered(b.disposition)) return isAnswered(a.disposition) ? -1 : 1;
    return (b.billable_seconds ?? 0) - (a.billable_seconds ?? 0) || (b.duration_seconds ?? 0) - (a.duration_seconds ?? 0) || b.record_key.localeCompare(a.record_key);
  })[0];
}

function recordingCall(recording: LiveRecording): LiveCall {
  const uniqueId = recording.call_identity_id ?? recording.linked_id ?? recording.filename.match(/_(\d+(?:\.\d+)?)\.wav$/i)?.[1] ?? recording.id;
  const outbound = recording.direction === "outbound" || recording.filename.toLowerCase().startsWith("outbound_");
  const answeredCall = recordingIsAnswered(recording);
  return {
    call_identity_id: recording.call_identity_id ?? null,
    record_key: `${uniqueId}:${recording.id}`,
    started_at: recording.started_at ?? recording.created_at,
    answered_at: answeredCall ? recording.started_at : null,
    ended_at: recording.ended_at,
    duration_seconds: recording.duration_seconds,
    billable_seconds: recording.billable_seconds,
    disposition: recording.disposition ?? (answeredCall ? "ANSWERED" : "NO ANSWER"),
    caller_name: cleanCallerName(recording.caller_name),
    caller_number: recording.caller_number,
    called_number: outbound ? recording.caller_number : recording.called_did,
    context: null,
    channel: null,
    destination_channel: null,
    last_app: null,
    last_data: null,
    unique_id: uniqueId,
    linked_id: recording.linked_id,
    direction: outbound ? "outbound" : "inbound",
    did_e164: recording.called_did,
    source_name: recording.source_name,
    agent_name: recording.agent_name,
    agent_number: recording.agent_number,
    extension: null,
    outbound_did: outbound ? recording.called_did : null,
    destination: outbound ? recording.caller_number : recording.agent_number,
    recording_file: recording.filename,
    created_at: recording.created_at,
    id: recording.call_identity_id ?? recording.id,
    client_name: recording.client_name ?? cleanCallerName(recording.caller_name),
    recording,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;
// ponytail: one request per table per day, capped; split a day into halves if one ever exceeds this many rows.
const DAY_ROW_CAP = 1000;

/** Start (as a UTC instant) of the India calendar day containing `ms`. Call log pages are whole IST days. */
export function istDayStart(ms: number) {
  return Math.floor((ms + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
}

export type CallRange = "today" | "yesterday" | "week";

/** [from, to) in ms for a dashboard period, in IST days. "week" is the last 7 days including today. */
export function callRangeBounds(range: CallRange, now = Date.now()) {
  const today = istDayStart(now);
  if (range === "yesterday") return { from: today - DAY_MS, to: today };
  return { from: range === "week" ? today - 6 * DAY_MS : today, to: Infinity };
}

const isoParam = (ms: number) => encodeURIComponent(new Date(ms).toISOString());

/**
 * One page of the call log: every call on the newest IST day that has a call before `before` (default: the newest
 * call overall). A one-row probe finds that day, so days without calls are skipped. dayStart is null once history ends.
 */
export async function fetchCallDay(agentName?: string, before?: number): Promise<{ calls: LiveCall[]; dayStart: number | null }> {
  // Quoted: a comma or bracket in a name would otherwise be read as part of the filter.
  const scope = agentName ? `&or=(agent_name.eq.${encodeURIComponent(`"${agentName.replace(/["\\]/g, "\\$&")}"`)},agent_name.is.null)` : "";
  const older = before === undefined ? "" : `&started_at=lt.${isoParam(before)}`;
  const probe = (table: string) => supabaseFetch<Array<{ started_at: string }>>(`/rest/v1/${table}?select=started_at&started_at=not.is.null${older}&order=started_at.desc&limit=1${scope}`);
  const probes = await Promise.all([probe("telephony_cdr_records"), probe("call_recordings")]);
  const latest = Math.max(...probes.flat().map((row) => Date.parse(row.started_at)).filter(Number.isFinite));
  if (!Number.isFinite(latest)) return { calls: [], dayStart: null };
  const dayStart = istDayStart(latest);
  const [from, to] = [isoParam(dayStart), isoParam(dayStart + DAY_MS)];
  const [cdrRows, rawRecordings] = await Promise.all([
    supabaseFetch<LiveCdrRecord[]>(`/rest/v1/telephony_cdr_records?select=*&started_at=gte.${from}&started_at=lt.${to}&order=started_at.desc,record_key.desc&limit=${DAY_ROW_CAP}${scope}`),
    // A recording without started_at falls on its created_at day, so it is never dropped from the log.
    supabaseFetch<LiveRecording[]>(`/rest/v1/call_recordings?select=*&and=(or(started_at.gte."${from}",and(started_at.is.null,created_at.gte."${from}")),or(started_at.lt."${to}",and(started_at.is.null,created_at.lt."${to}")))&order=started_at.desc.nullslast,created_at.desc&limit=${DAY_ROW_CAP}${scope}`),
    fetchClients(),
    fetchRoutes(),
    fetchRouteHistory(),
  ]);
  return { calls: await assembleCalls(cdrRows, rawRecordings, agentName), dayStart };
}

const inList = (values: string[]) => values.map((value) => encodeURIComponent(value)).join(",");

function keyFilter(keys: CallChangeKeys, withRecordingIds: boolean) {
  const parts: string[] = [];
  if (keys.identityIds.length) parts.push(`call_identity_id.in.(${inList(keys.identityIds)})`);
  if (keys.uniqueIds.length) parts.push(`unique_id.in.(${inList(keys.uniqueIds)})`);
  if (keys.linkedIds.length) parts.push(`linked_id.in.(${inList(keys.linkedIds)})`);
  if (withRecordingIds && keys.recordingIds.length) parts.push(`id.in.(${inList(keys.recordingIds)})`);
  return parts.length ? `&or=(${parts.join(",")})` : "";
}

/**
 * Refetch just the calls touched by a change batch (all CDR legs + recording of each call) and run them
 * through the same assembly as the full list, so the result can replace those rows in place.
 */
export async function fetchCallsForChanges(keys: CallChangeKeys, agentName?: string): Promise<LiveCall[]> {
  const known: CallChangeKeys = { ...keys, identityIds: [...keys.identityIds], uniqueIds: [...keys.uniqueIds], linkedIds: [...keys.linkedIds] };
  let recordings: LiveRecording[] = [];
  if (keys.recordingIds.length) {
    // A changed recording/analysis only names its own id; learn the call keys it belongs to.
    recordings = await supabaseFetch<LiveRecording[]>(`/rest/v1/call_recordings?select=*&id=in.(${inList(keys.recordingIds)})`);
    for (const row of recordings) {
      if (row.call_identity_id) known.identityIds.push(row.call_identity_id);
      if (row.unique_id) known.uniqueIds.push(row.unique_id);
      if (row.linked_id) known.linkedIds.push(row.linked_id);
    }
  }
  const filter = keyFilter(known, false);
  if (!filter) return recordings.length ? assembleCalls([], recordings, agentName) : [];
  const [cdrRows, siblingRecordings] = await Promise.all([
    supabaseFetch<LiveCdrRecord[]>(`/rest/v1/telephony_cdr_records?select=*${filter}&limit=200`),
    supabaseFetch<LiveRecording[]>(`/rest/v1/call_recordings?select=*${filter}&limit=200`),
  ]);
  const byId = new Map([...recordings, ...siblingRecordings].map((row) => [row.id, row]));
  return assembleCalls(cdrRows, [...byId.values()], agentName);
}

/** Replace changed calls in place; drop a stale recording-only row once its CDR-backed call arrives. */
export function applyCallChanges(current: LiveCall[], changed: LiveCall[]): LiveCall[] {
  const changedIds = new Set(changed.map((call) => call.id));
  const changedRecordings = new Set(changed.map((call) => call.recording?.id).filter(Boolean));
  const kept = current.filter((call) => changedIds.has(call.id) || !call.recording || !changedRecordings.has(call.recording.id));
  return mergeHistoricalRows(kept, changed).sort((a, b) => new Date(b.started_at ?? b.created_at).getTime() - new Date(a.started_at ?? a.created_at).getTime());
}

export async function assembleCalls(cdrRows: LiveCdrRecord[], rawRecordings: LiveRecording[], agentName?: string): Promise<LiveCall[]> {
  const [clients, routes, history, agents] = await Promise.all([fetchClients(), fetchRoutes(), fetchRouteHistory(), fetchAgents().catch(() => [])]);
  const recordingRows = rawRecordings.map((row) => enrichClient(enrichFilenameMetadata(row, routes, history), clients));
  const analyses = await fetchCallAnalyses(recordingRows.map((recording) => recording.id));
  const analysisByRecording = new Map(analyses.map((analysis) => [analysis.recording_id, analysis]));
  const primaryByCall = new Map<string, LiveCdrRecord>();
  for (const row of cdrRows) {
    const key = row.call_identity_id ?? row.unique_id ?? row.linked_id ?? row.record_key;
    const current = primaryByCall.get(key);
    primaryByCall.set(key, current ? choosePrimaryCdr([current, row]) : row);
  }
  const recordingsById = new Map<string, LiveRecording>();
  for (const recording of recordingRows) {
    const key = recording.call_identity_id ?? recording.linked_id ?? recording.filename.match(/_(\d+(?:\.\d+)?)\.wav$/i)?.[1];
    if (key) recordingsById.set(key, recording);
  }
  const calls: LiveCall[] = Array.from(primaryByCall.values()).map((rawCdr) => {
    const outbound = rawCdr.direction === "outbound";
    const did = rawCdr.did_e164 ?? rawCdr.outbound_did;
    const callTime = new Date(rawCdr.started_at ?? rawCdr.created_at).getTime();
    const historicalRoute = did ? history.find((candidate) => candidate.did_e164 === did && new Date(candidate.effective_from).getTime() <= callTime && (!candidate.effective_to || callTime < new Date(candidate.effective_to).getTime())) : undefined;
    const route = did ? routes.find((candidate) => candidate.did_e164 === did) : undefined;
    const key = rawCdr.call_identity_id ?? rawCdr.unique_id ?? rawCdr.linked_id ?? rawCdr.record_key;
    const recording = recordingsById.get(key) ?? null;
    const outboundAgent = outbound
      ? resolveOutboundAgentIdentity({ ...rawCdr, did_e164: did, filename: recording?.filename }, routes, history)
      : null;
    const cdr: LiveCdrRecord = outbound
      ? {
          ...rawCdr,
          caller_number: rawCdr.destination ?? rawCdr.caller_number,
          called_number: rawCdr.destination ?? rawCdr.called_number,
          did_e164: did,
          source_name: rawCdr.source_name ?? historicalRoute?.source_name ?? route?.source_name ?? null,
          agent_name: rawCdr.agent_name ?? outboundAgent?.agent_name ?? null,
          agent_number: rawCdr.agent_number ?? outboundAgent?.agent_number ?? null,
        }
      : rawCdr;
    const client = clients.find((candidate) => normalizeCaller(candidate.phone_number) === normalizeCaller(cdr.caller_number));
    const answeredCall = isAnswered(cdr.disposition) || recordingIsAnswered(recording);
    return {
      ...cdr,
      disposition: answeredCall ? "ANSWERED" : cdr.disposition,
      id: rawCdr.call_identity_id ?? rawCdr.record_key,
      caller_name: cleanCallerName(cdr.caller_name),
      client_name: client?.display_name ?? cleanCallerName(cdr.caller_name),
      recording,
      analysis: recording ? analysisByRecording.get(recording.id) ?? null : null,
    };
  });
  const cdrKeys = new Set(primaryByCall.keys());
  for (const recording of recordingRows) {
    const key = recording.call_identity_id ?? recording.linked_id ?? recording.filename.match(/_(\d+(?:\.\d+)?)\.wav$/i)?.[1] ?? recording.id;
    if (!cdrKeys.has(key)) {
      const call = recordingCall(recording);
      call.analysis = analysisByRecording.get(recording.id) ?? null;
      calls.push(call);
    }
  }
  for (const call of calls) call.matched_agent = matchSharedPhoneAgent(call.agent_name, call.analysis?.spoken_agent_name, agents);
  return calls.filter((call) => !agentName || call.agent_name?.trim().toLowerCase() === agentName.trim().toLowerCase()).sort((a, b) => new Date(b.started_at ?? b.created_at).getTime() - new Date(a.started_at ?? a.created_at).getTime());
}

export const clientsQuery = staticQuery("clients", () => supabaseFetch<TelephonyClient[]>("/rest/v1/telephony_clients?select=*&order=updated_at.desc&limit=1000"));
export const fetchClients = () => queryClient.fetchQuery(clientsQuery);

export const routesQuery = staticQuery("routes", () => supabaseFetch<LiveRoute[]>("/rest/v1/telephony_routes?select=*&order=did_e164.asc&limit=100"));
export const fetchRoutes = () => queryClient.fetchQuery(routesQuery);

/** A change the database's rules don't allow updates nothing and still answers "OK", so ask for the row back. */
async function updateRow(table: string, id: string, changes: object) {
  const rows = await supabaseFetch<unknown[]>(`/rest/v1/${table}?id=eq.${encodeURIComponent(id)}&select=id`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(changes) });
  if (!rows.length) throw new Error("That change wasn't saved. Your role or your company's account doesn't allow it.");
}

export async function updateRouteWebsiteNumber(routeId: string, number: string) {
  const website_number = normalizeWebsiteNumber(number);
  await updateRow("telephony_routes", routeId, { website_number });
  return website_number;
}

export function fetchRouteHistory(): Promise<RouteHistory[]> {
  return queryClient.fetchQuery(staticQuery("route-history", () => supabaseFetch<RouteHistory[]>("/rest/v1/telephony_route_history?select=route_id,did_e164,source_name,agent_id,agent_name,agent_mobile,effective_from,effective_to,web_username,delivery_mode&order=effective_from.asc&limit=1000")));
}

/** The company's own teams. */
export const teamsQuery = staticQuery("teams", () => supabaseFetch<{ key: string; name: string }[]>("/rest/v1/teams?select=key,name&order=name.asc&limit=100"));

export const agentsQuery = staticQuery("agents", () => supabaseFetch<LiveAgent[]>("/rest/v1/sales_agents?select=*&order=full_name.asc&limit=100"));
export const fetchAgents = () => queryClient.fetchQuery(agentsQuery);

/** Shared by the agent dashboard and the browser phone; invalidated by realtime and by our own preference writes. */
export const callPreferenceQuery = (agentName: string) => queryOptions({
  queryKey: ["callPreference", agentName],
  queryFn: async (): Promise<AgentCallPreference> => {
    const rows = await supabaseFetch<AgentCallPreference[]>(`/rest/v1/agent_call_preferences?agent_name=eq.${encodeURIComponent(agentName)}&limit=1`);
    return rows[0] ?? { agent_name: agentName, web_only: false, updated_at: new Date(0).toISOString() };
  },
  staleTime: 5 * 60 * 1000,
});
export const fetchAgentCallPreference = (agentName: string) => queryClient.fetchQuery(callPreferenceQuery(agentName));

export async function setAgentCallPreference(agentName: string, webOnly: boolean) {
  const rows = await supabaseFetch<AgentCallPreference[]>("/rest/v1/agent_call_preferences?on_conflict=company_id,agent_name", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({ agent_name: agentName, web_only: webOnly }),
  });
  return rows[0];
}

export async function createDeliveryChangeRequest(route: LiveRoute, webOnly: boolean) {
  const mode = webOnly ? "web" : "mobile";
  const rows = await supabaseFetch<RoutingChangeRequest[]>("/rest/v1/routing_change_requests", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      route_id: route.id,
      did_e164: route.did_e164,
      previous_agent_id: route.agent_id,
      previous_agent_name: route.agent_name,
      previous_agent_mobile: route.agent_mobile,
      previous_delivery_mode: route.delivery_mode ?? "mobile",
      previous_web_username: route.web_username ?? "",
      requested_agent_id: route.agent_id,
      requested_agent_name: route.agent_name,
      requested_agent_mobile: route.agent_mobile,
      requested_delivery_mode: mode,
      requested_web_username: route.web_username ?? "",
      requested_source_name: route.source_name,
      status: "pending",
      requested_by: "agent_app",
    }),
  });
  return rows[0];
}

/** Only these columns may be written from the app. Names change through renameAgent; people are created by the server. */
export async function updateAgent(id: string, input: Partial<Pick<LiveAgent, "mobile" | "team" | "active" | "sync_all_calls">>) {
  await updateRow("sales_agents", id, input);
}

export async function renameAgent(id: string, name: string) {
  await supabaseFetch<void>("/rest/v1/rpc/rename_agent", { method: "POST", body: JSON.stringify({ p_agent_id: id, p_name: name }) });
}

export async function createRoutingChangeRequest(route: LiveRoute, agent: LiveAgent, requestedMode: "mobile" | "web" = route.delivery_mode ?? "mobile") {
  if (agent.id !== route.agent_id) {
    // One route: read its own list straight from the server (writes must not decide on cached data).
    const current = await supabaseFetch<RoutePriorityTarget[]>(`/rest/v1/telephony_route_priority_targets?route_id=eq.${encodeURIComponent(route.id)}&enabled=eq.true&select=*&order=priority.asc&limit=10`);
    return saveRoutePriorityTargets(route.id, replacePrimaryAgent(agent.id, current));
  }
  const rows = await supabaseFetch<RoutingChangeRequest[]>("/rest/v1/routing_change_requests", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      route_id: route.id,
      did_e164: route.did_e164,
      previous_agent_id: route.agent_id,
      previous_agent_name: route.agent_name,
      previous_agent_mobile: route.agent_mobile,
      requested_agent_id: agent.id,
      requested_agent_name: agent.full_name,
      requested_agent_mobile: agent.mobile,
      previous_delivery_mode: route.delivery_mode ?? "mobile",
      previous_web_username: route.web_username ?? "",
      requested_delivery_mode: requestedMode,
      requested_web_username: route.web_username ?? "",
      requested_source_name: route.source_name,
      status: "pending",
      requested_by: "admin_app",
    }),
  });
  return rows[0];
}

// ponytail: latest status per DID from the 500 newest requests (one request instead of one per DID). A DID with no
// request in that window falls back to its route sync status; add a "latest per DID" view if the table outgrows this.
export const routingStatusQuery = staticQuery("routingStatus", async () => {
  const rows = await supabaseFetch<Array<Pick<RoutingChangeRequest, "did_e164" | "status">>>("/rest/v1/routing_change_requests?select=did_e164,status&order=requested_at.desc&limit=500");
  const latest: Record<string, RoutingChangeRequest["status"]> = {};
  for (const row of rows) latest[row.did_e164] ??= row.status;
  return latest;
});

/** Every enabled priority target grouped by route (at most 100 routes x 10): one request instead of one per route. */
export const priorityTargetsQuery = staticQuery("priorityTargets", async () => {
  const rows = await supabaseFetch<RoutePriorityTarget[]>("/rest/v1/telephony_route_priority_targets?enabled=eq.true&select=*&order=route_id.asc,priority.asc&limit=1000");
  const byRoute: Record<string, RoutePriorityTarget[]> = {};
  for (const row of rows) (byRoute[row.route_id] ??= []).push(row);
  return byRoute;
});

// Writes must decide on current data, so these bypass the cache's staleTime.
const freshRoutingStatus = () => queryClient.fetchQuery({ ...routingStatusQuery, staleTime: 0 });
const freshPriorityTargets = () => queryClient.fetchQuery({ ...priorityTargetsQuery, staleTime: 0 });

export async function saveRoutePriorityTargets(routeId: string, targets: Array<Pick<RoutePriorityTarget, "agent_id" | "ring_seconds" | "enabled">>) {
  return supabaseFetch<{ request_id: string; route_id: string; target_count: number }>("/rest/v1/rpc/save_telephony_route_priority_targets", {
    method: "POST",
    body: JSON.stringify({
      p_route_id: routeId,
      p_targets: targets.map((target) => ({
        agent_id: target.agent_id,
        ring_seconds: target.ring_seconds,
        enabled: target.enabled,
      })),
      p_requested_by: "admin_app",
    }),
  });
}

/**
 * Re-render every route where an agent is either the primary owner or a priority
 * fallback. The routing worker reads the agent's current WebRTC/mobile setting
 * when it applies these requests, so priority lists never keep stale mode data.
 */
export async function createAgentDeliveryRefreshRequests(agentId: string, webOnly: boolean) {
  const [routes, priorityByRoute, latestStatus] = await Promise.all([fetchRoutes(), freshPriorityTargets(), freshRoutingStatus()]);
  const affected = routes.filter((route) => route.agent_id === agentId || (priorityByRoute[route.id] ?? []).some((target) => target.agent_id === agentId));
  const requests = await Promise.all(affected.map(async (route) => {
    const latest = latestStatus[route.did_e164];
    if (latest === "pending" || latest === "applying") return null;
    if (!route.agent_id) return null;
    return createRoutingChangeRequest(route, {
      id: route.agent_id,
      full_name: route.agent_name,
      mobile: route.agent_mobile,
      email: null,
      active: true,
      created_at: route.updated_at,
      updated_at: route.updated_at,
    }, route.agent_id === agentId ? (webOnly ? "web" : "mobile") : (route.delivery_mode ?? "mobile"));
  }));
  return requests.filter((request): request is RoutingChangeRequest => request !== null);
}

export async function createSignedRecordingUrl(storagePath: string, expiresIn = 900) {
  const result = await supabaseFetch<Array<{ signedURL: string }>>("/storage/v1/object/sign/call-recordings", {
    method: "POST",
    body: JSON.stringify({ paths: [storagePath], expiresIn }),
  });
  const signedPath = result[0]?.signedURL;
  if (!signedPath) throw new Error("Supabase did not return a signed playback URL");
  return `${SUPABASE_URL}/storage/v1${signedPath}`;
}

export function formatPhone(value: string | null | undefined) {
  if (!value) return "—";
  if (value.startsWith("+")) return value;
  if (value.startsWith("91") && value.length === 12) return `+${value}`;
  return `+91 ${value}`;
}

// Creating an Intl formatter costs far more than using one: share these instead of building one per row.
export const dateTimeFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
export const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

export function formatDuration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function formatBytes(bytes: number | null | undefined) {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function readWavDuration(event: SyntheticEvent<HTMLAudioElement>) {
  const duration = event.currentTarget.duration;
  return Number.isFinite(duration) ? Math.round(duration) : null;
}

/** The heavy analysis fields (full transcript, per-metric evidence) are loaded only when a call's insight panel is opened. */
export interface AnalysisDetail { transcript: string | null; metric_evaluations: TelephonyCallAnalysis["metric_evaluations"] }

export async function fetchAnalysisDetail(recordingId: string): Promise<AnalysisDetail> {
  const rows = await supabaseFetch<AnalysisDetail[]>(`/rest/v1/telephony_call_analyses?recording_id=eq.${encodeURIComponent(recordingId)}&select=transcript,metric_evaluations&limit=1`);
  return rows[0] ?? { transcript: null, metric_evaluations: null };
}

/** Minutes of Meeting for an HR/Ops call (RLS: the owning agent and admins only). */
export interface CallMinutes {
  summary: string | null;
  meeting_title: string | null;
  attendees: { name: string; role: string | null }[];
  topics: string[];
  decisions: string[];
  action_items: { task: string; owner: string | null; due_date: string | null; status: "open" | "done" }[];
  next_follow_up_date: string | null;
  next_steps: string | null;
}

export async function fetchCallMinutes(recordingId: string): Promise<CallMinutes | null> {
  const rows = await supabaseFetch<CallMinutes[]>(
    `/rest/v1/telephony_call_minutes?recording_id=eq.${encodeURIComponent(recordingId)}&select=summary,meeting_title,attendees,topics,decisions,action_items,next_follow_up_date,next_steps&limit=1`,
  );
  return rows[0] ?? null;
}

export async function fetchCallAnalyses(recordingIds: string[]) {
  if (recordingIds.length === 0) return [] as TelephonyCallAnalysis[];
  const chunks: Promise<TelephonyCallAnalysis[]>[] = [];
  for (let index = 0; index < recordingIds.length; index += 80) {
    const encoded = recordingIds.slice(index, index + 80).map((id) => encodeURIComponent(id)).join(",");
    chunks.push(supabaseFetch<TelephonyCallAnalysis[]>(`/rest/v1/telephony_call_analyses?recording_id=in.(${encoded})&select=id,recording_id,call_identity_id,transcript_language,transcript_status,analysis_status,analysis_error,customer_name,company_name,phone_number,product_requirement,budget_range,timeline_for_purchase,decision_maker_status,key_objections,next_follow_up_date,next_action_required,summary,sentiment,lead_score,estimated_revenue,revenue_category,buying_signals,pain_points,competitor_mentions,compliance_or_risk_flags,call_quality_score,analyzed_by,analyzed_at,processing_attempts,consecutive_failures,next_attempt_at,created_at,updated_at,buying_urgency,potential_revenue_band,lead_temperature,lead_score_reason,efficacy_composite_score,mandatory_subscore,optional_subscore,penalty_applied,passed_gate,mandatory_all_hit,optional_hit_rate,negative_flag_count,gate_reasoning,efficacy_status,coaching_summary,improvement_areas,recommended_actionables,spoken_agent_name&limit=80`));
  }
  return (await Promise.all(chunks)).flat();
}
