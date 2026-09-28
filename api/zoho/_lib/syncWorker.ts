// Processes queued CallFlow calls and mirrors them into Zoho CRM "Calls".
//
// Queue: public.callflow_zoho_calls (filled by DB triggers on the telephony
// tables). SmartDial / PhoneBridge are never called or modified here — the
// only Zoho writes are Calls records tagged with CallFlow_Call_ID (and, only
// if explicitly enabled in settings, a Lead for an unknown caller).

import { insert, patch, q, rpc, sb } from "./supabase.js";
import {
  buildCall,
  buildZohoCallPayload,
  fingerprint,
  pickDialIntent,
  recordingLink,
  type CdrRow,
  type DialIntent,
  type NormalisedCall,
  type RecordingRow,
  type RouteHistoryRow,
  type RouteRow,
  type ZohoLink,
} from "./callBuilder.js";
import {
  callsForNumber,
  createCall,
  createLead,
  findRecordByPhone,
  getRecordLink,
  listActiveUsers,
  updateCall,
  ZohoError,
  zohoConfig,
} from "./zohoClient.js";

type AnyRecord = Record<string, any>;

const MAX_ATTEMPTS = 8;
const DEFAULT_PUBLIC_URL = "https://grow-brow-calling-flow.vercel.app";

interface Settings {
  sync_enabled: boolean;
  sync_missed_calls: boolean;
  create_lead_on_no_match: boolean;
  lookup_modules: string[];
}

interface Shared {
  settings: Settings;
  history: RouteHistoryRow[];
  routes: RouteRow[];
  userMap: Map<string, string>;
}

export interface SyncResult {
  call_key: string;
  status: string;
  zoho_call_id?: string | null;
  message?: string;
}

function linkSecret() {
  return process.env.CALLFLOW_ZOHO_LINK_SECRET || process.env.CALLINGFLOW_INTEGRATION_SECRET || null;
}

function publicUrl() {
  return process.env.CALLFLOW_PUBLIC_URL || DEFAULT_PUBLIC_URL;
}

async function log(callKey: string | null, action: string, ok: boolean, message: string | null, extra: AnyRecord = {}) {
  try {
    await insert("callflow_zoho_sync_log", { call_key: callKey, action, ok, message: message?.slice(0, 2000) ?? null, ...extra });
  } catch {
    // Logging must never break syncing.
  }
}

async function loadShared(): Promise<Shared> {
  const [settingsRows, history, routes, mapRows] = await Promise.all([
    sb<AnyRecord[]>("/rest/v1/callflow_zoho_settings?id=eq.true&select=*"),
    sb<RouteHistoryRow[]>("/rest/v1/telephony_route_history?select=did_e164,source_name,agent_name,agent_mobile,effective_from,effective_to&order=effective_from.asc&limit=2000"),
    sb<RouteRow[]>("/rest/v1/telephony_routes?select=did_e164,source_name,agent_name,agent_mobile&limit=200"),
    sb<AnyRecord[]>("/rest/v1/callflow_zoho_user_map?select=agent_name,zoho_user_id,active&limit=500"),
  ]);
  const s = settingsRows[0] ?? {};
  return {
    settings: {
      sync_enabled: s.sync_enabled !== false,
      sync_missed_calls: s.sync_missed_calls !== false,
      create_lead_on_no_match: s.create_lead_on_no_match === true,
      lookup_modules: Array.isArray(s.lookup_modules) && s.lookup_modules.length ? s.lookup_modules : ["Contacts", "Leads", "Accounts"],
    },
    history,
    routes,
    userMap: new Map(mapRows.filter((row) => row.active !== false && row.zoho_user_id).map((row) => [row.agent_name, row.zoho_user_id])),
  };
}

async function loadTelephony(callKey: string) {
  const [cdrRows, recordings] = await Promise.all([
    sb<CdrRow[]>(`/rest/v1/telephony_cdr_records?or=(linked_id.eq.${q(callKey)},unique_id.eq.${q(callKey)})&select=*&limit=50`),
    sb<RecordingRow[]>(`/rest/v1/call_recordings?linked_id=eq.${q(callKey)}&select=*&order=created_at.desc&limit=5`),
  ]);
  const recording = recordings.find((row) => row.upload_status === "uploaded") ?? recordings[0] ?? null;
  return { cdrRows, recording };
}

async function loadAnalysis(recordingId: string | null) {
  if (!recordingId) return null;
  const rows = await sb<AnyRecord[]>(`/rest/v1/telephony_call_analyses?recording_id=eq.${q(recordingId)}&analysis_status=eq.completed&select=summary,next_action_required,next_follow_up_date,sentiment,lead_score&limit=1`);
  const row = rows[0];
  if (!row) return null;
  return [
    row.summary,
    row.next_action_required ? `Next action: ${row.next_action_required}` : null,
    row.next_follow_up_date ? `Follow-up: ${row.next_follow_up_date}` : null,
    row.sentiment ? `Sentiment: ${row.sentiment}${row.lead_score != null ? ` · Lead score ${row.lead_score}` : ""}` : null,
  ].filter(Boolean).join("\n") || null;
}

async function resolveLink(row: AnyRecord, call: NormalisedCall, shared: Shared): Promise<{ link: ZohoLink | null; source: string; intentId?: string; intentAgent?: string }> {
  // 1. Keep an existing link (manual choice, click-to-call, or earlier lookup).
  if (row.zoho_module && row.zoho_record_id) {
    const link: ZohoLink = { module: row.zoho_module, id: row.zoho_record_id, name: row.zoho_record_name ?? null };
    if (link.module === "Contacts" || !link.name) {
      try {
        const fresh = await getRecordLink(link.module, link.id);
        if (fresh) return { link: fresh, source: row.match_source ?? "manual" };
      } catch {
        // Fall back to the stored link.
      }
    }
    return { link, source: row.match_source ?? "manual" };
  }
  if (!call.customer_number) return { link: null, source: "none" };

  // 2. Click-to-call from a Zoho record.
  const since = new Date(new Date(call.started_at ?? Date.now()).getTime() - 30 * 60_000).toISOString();
  const intents = await sb<DialIntent[]>(`/rest/v1/callflow_zoho_dial_intents?phone_e164=eq.${q(call.customer_number)}&consumed_call_key=is.null&created_at=gte.${q(since)}&select=*&order=created_at.desc&limit=20`);
  const intent = pickDialIntent(call, intents);
  if (intent) {
    let link: ZohoLink = { module: intent.zoho_module, id: intent.zoho_record_id, name: intent.zoho_record_name };
    try {
      link = (await getRecordLink(intent.zoho_module, intent.zoho_record_id)) ?? link;
    } catch {
      // Use what the button passed.
    }
    return { link, source: "dial_intent", intentId: intent.id, intentAgent: intent.agent_name };
  }

  // 3. Phone number lookup.
  const found = await findRecordByPhone(call.customer_number, shared.settings.lookup_modules);
  if (found) return { link: found, source: "phone_search" };
  return { link: null, source: "none" };
}

async function compareWithSmartDial(call: NormalisedCall) {
  if (!call.customer_number || !call.started_at) return null;
  const start = new Date(call.started_at).getTime();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const rows = await callsForNumber(call.customer_number, iso(start - 24 * 3600_000), iso(start + 24 * 3600_000));
  return rows.map((row) => ({
    id: String(row.id),
    source: row.CallFlow_Call_ID ? "callflow" : "smartdial",
    callflow_call_id: row.CallFlow_Call_ID ?? null,
    subject: row.Subject ?? null,
    type: row.Call_Type ?? null,
    start: row.Call_Start_Time ?? null,
    duration_seconds: row.Call_Duration_in_seconds ?? null,
    has_recording: Boolean(row.Voice_Recording__s),
    owner: row.Owner?.name ?? null,
    related: row.What_Id?.name ?? row.Who_Id?.name ?? null,
  }));
}

async function finish(row: AnyRecord, values: AnyRecord, done: boolean) {
  await patch("callflow_zoho_calls", `call_key=eq.${q(row.call_key)}`, { ...values, locked_at: null });
  if (done) {
    // Only clear the flag if nothing re-queued the call while we worked.
    await patch("callflow_zoho_calls", `call_key=eq.${q(row.call_key)}&due_at=eq.${q(row.due_at)}`, { needs_sync: false });
  }
}

function backoff(attempts: number) {
  return new Date(Date.now() + Math.min(60, 2 ** attempts) * 60_000).toISOString();
}

export async function processCall(row: AnyRecord, shared: Shared): Promise<SyncResult> {
  const key = row.call_key as string;
  try {
    if (!shared.settings.sync_enabled) {
      await finish(row, { sync_status: "disabled", last_error: "CallFlow → Zoho sync is switched off" }, true);
      return { call_key: key, status: "disabled" };
    }

    const { cdrRows, recording } = await loadTelephony(key);
    const call = buildCall(key, cdrRows, recording, shared.history, shared.routes);
    if (!call) {
      const attempts = (row.sync_attempts ?? 0) + 1;
      const giveUp = attempts >= 3;
      await finish(row, { sync_attempts: attempts, sync_status: giveUp ? "skipped" : "pending", last_error: "No CDR or recording found for this call yet", due_at: giveUp ? row.due_at : backoff(attempts) }, giveUp);
      return { call_key: key, status: giveUp ? "skipped" : "pending", message: "no telephony data yet" };
    }

    const base: AnyRecord = {
      direction: call.direction,
      call_status: call.call_status,
      disposition: call.disposition,
      customer_number: call.customer_number,
      caller_number: call.caller_number,
      receiver_number: call.receiver_number,
      did_number: call.did_number,
      source_name: call.source_name,
      agent_name: call.agent_name,
      agent_number: call.agent_number,
      extension: call.extension,
      started_at: call.started_at,
      answered_at: call.answered_at,
      ended_at: call.ended_at,
      duration_seconds: call.duration_seconds,
      billable_seconds: call.billable_seconds,
      recording_id: call.recording_id,
      recording_storage_path: call.recording_storage_path,
    };

    if (call.call_status !== "answered" && !shared.settings.sync_missed_calls && !row.zoho_call_id) {
      await finish(row, { ...base, sync_status: "skipped", last_error: "Missed/unanswered calls are not synced (setting)" }, true);
      return { call_key: key, status: "skipped" };
    }

    if (!zohoConfig().configured) {
      // Keep the normalised call log and try again later once secrets exist.
      await finish(row, { ...base, sync_status: "pending", last_error: "Zoho OAuth secrets are not configured on the server yet", due_at: new Date(Date.now() + 15 * 60_000).toISOString() }, false);
      return { call_key: key, status: "pending", message: "zoho not configured" };
    }

    let { link, source, intentId, intentAgent } = await resolveLink(row, call, shared);
    // Outbound CDRs carry no agent name; the click-to-call request tells us who dialled.
    if (!call.agent_name && intentAgent) {
      call.agent_name = intentAgent;
      base.agent_name = intentAgent;
    }
    const ownerId = (call.agent_name && shared.userMap.get(call.agent_name)) || process.env.CALLFLOW_ZOHO_DEFAULT_OWNER_ID || null;

    if (!link && call.customer_number && shared.settings.create_lead_on_no_match && call.call_status === "answered") {
      const leadId = await createLead(call.customer_number, ownerId, call.source_name);
      link = { module: "Leads", id: leadId, name: `CallFlow caller ${call.customer_number}` };
      source = "created_lead";
      await log(key, "create_lead", true, `Created Lead ${leadId}`);
    }

    const secret = linkSecret();
    const recordingUrl = call.recording_id && secret ? recordingLink(publicUrl(), call.recording_id, secret) : null;
    const aiSummary = await loadAnalysis(call.recording_id);
    const linkValues = link
      ? { zoho_module: link.module, zoho_record_id: link.id, zoho_record_name: link.name, match_source: source }
      : { match_source: "none" };

    if (!link) {
      await finish(row, { ...base, ...linkValues, zoho_owner_id: ownerId, recording_url: recordingUrl, ai_summary: aiSummary, sync_status: "no_match", last_error: `No Zoho ${shared.settings.lookup_modules.join("/")} record has ${call.customer_number ?? "this number"}. Link it manually to push this call.` }, true);
      await log(key, "lookup", true, `No CRM record for ${call.customer_number}`);
      return { call_key: key, status: "no_match" };
    }

    const payload = buildZohoCallPayload(call, { ownerId, link, recordingUrl, aiSummary, notes: row.call_notes ?? null });
    const print = fingerprint(payload);
    let zohoCallId: string | null = row.zoho_call_id ?? null;

    if (zohoCallId && row.synced_fingerprint === print) {
      // Nothing changed since the last push.
    } else if (zohoCallId) {
      try {
        const { dropped } = await updateCall(zohoCallId, payload);
        await log(key, "update_call", true, dropped.length ? `Zoho refused ${dropped.join(", ")}; saved without them` : null, { zoho_call_id: zohoCallId });
      } catch (error) {
        const missing = error instanceof ZohoError && (error.status === 404 || /INVALID_DATA|RECORD_NOT_FOUND|INVALID_URL/i.test(error.message));
        if (!missing) throw error;
        const created = await createCall(payload);
        zohoCallId = created.result;
        await log(key, "create_call", true, "Previous Zoho call was deleted; created a new one", { zoho_call_id: zohoCallId });
      }
    } else {
      const created = await createCall(payload);
      zohoCallId = created.result;
      await log(key, "create_call", true, `${payload.Call_Type} ${link.module} ${link.id}${created.dropped.length ? ` · Zoho refused ${created.dropped.join(", ")}` : ""}`, { zoho_call_id: zohoCallId });
    }

    if (intentId) {
      await patch("callflow_zoho_dial_intents", `id=eq.${q(intentId)}`, { consumed_call_key: key, consumed_at: new Date().toISOString() });
    }

    let smartdial: AnyRecord[] | null = null;
    try {
      smartdial = await compareWithSmartDial(call);
    } catch (error) {
      await log(key, "compare", false, error instanceof Error ? error.message : String(error));
    }

    await finish(row, {
      ...base,
      ...linkValues,
      zoho_owner_id: ownerId,
      recording_url: recordingUrl,
      ai_summary: aiSummary,
      zoho_call_id: zohoCallId,
      synced_fingerprint: print,
      sync_status: "synced",
      sync_attempts: 0,
      last_error: null,
      last_synced_at: new Date().toISOString(),
      ...(smartdial ? { smartdial_matches: smartdial, smartdial_checked_at: new Date().toISOString() } : {}),
    }, true);
    return { call_key: key, status: "synced", zoho_call_id: zohoCallId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const attempts = (row.sync_attempts ?? 0) + 1;
    const giveUp = attempts >= MAX_ATTEMPTS;
    await log(key, "error", false, message, { http_status: error instanceof ZohoError ? error.status : null });
    try {
      await finish(row, { sync_attempts: attempts, sync_status: giveUp ? "failed" : "pending", last_error: message.slice(0, 1000), due_at: giveUp ? row.due_at : backoff(attempts) }, giveUp);
    } catch {
      // The lock expires after 5 minutes and the call is retried.
    }
    return { call_key: key, status: giveUp ? "failed" : "retry", message };
  }
}

async function refreshUsersIfStale() {
  const rows = await sb<AnyRecord[]>("/rest/v1/callflow_zoho_users?select=refreshed_at&order=refreshed_at.desc&limit=1");
  const last = rows[0]?.refreshed_at ? new Date(rows[0].refreshed_at).getTime() : 0;
  if (Date.now() - last < 12 * 3600_000) return false;
  const users = await listActiveUsers();
  if (!users.length) return false;
  await sb("/rest/v1/callflow_zoho_users?on_conflict=zoho_user_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: JSON.stringify(users.map((user) => ({
      zoho_user_id: String(user.id),
      full_name: user.full_name ?? `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim(),
      email: user.email ?? null,
      status: user.status ?? null,
      refreshed_at: new Date().toISOString(),
    }))),
  });
  return true;
}

export async function runSync(options: { limit?: number; callKey?: string } = {}) {
  const shared = await loadShared();
  let rows: AnyRecord[];
  if (options.callKey) {
    rows = await sb<AnyRecord[]>(`/rest/v1/callflow_zoho_calls?call_key=eq.${q(options.callKey)}&select=*&limit=1`);
  } else {
    rows = await rpc<AnyRecord[]>("callflow_zoho_claim_due", { p_limit: options.limit ?? 10 });
  }
  const results: SyncResult[] = [];
  const deadline = Date.now() + 50_000;
  for (const row of rows) {
    if (Date.now() > deadline) {
      await patch("callflow_zoho_calls", `call_key=eq.${q(row.call_key)}`, { locked_at: null });
      continue;
    }
    results.push(await processCall(row, shared));
  }
  let usersRefreshed = false;
  if (zohoConfig().configured) {
    try {
      usersRefreshed = await refreshUsersIfStale();
    } catch (error) {
      await log(null, "refresh_users", false, error instanceof Error ? error.message : String(error));
    }
  }
  return { processed: results.length, users_refreshed: usersRefreshed, results };
}
