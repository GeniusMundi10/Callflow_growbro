// Pure helpers that turn CallFlow telephony rows into one normalised call
// and into a Zoho CRM "Calls" payload. No network or database access here so
// the mapping can be unit tested and reviewed on its own.

import { createHmac, timingSafeEqual } from "node:crypto";

type AnyRecord = Record<string, any>;

export const ZOHO_MODULES = ["Leads", "Contacts", "Accounts", "Deals"] as const;
export type ZohoModule = (typeof ZOHO_MODULES)[number];

export interface CdrRow {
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
  direction: string | null;
  did_e164: string | null;
  outbound_did: string | null;
  source_name: string | null;
  agent_name: string | null;
  agent_number: string | null;
  extension: string | null;
  destination: string | null;
  linked_id: string | null;
  unique_id: string | null;
  created_at: string;
}

export interface RecordingRow {
  id: string;
  linked_id: string | null;
  filename: string | null;
  caller_number: string | null;
  called_did: string | null;
  agent_name: string | null;
  agent_number: string | null;
  direction: string | null;
  call_status: string | null;
  disposition: string | null;
  started_at: string | null;
  answered_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  billable_seconds: number | null;
  storage_path: string | null;
  upload_status: string | null;
  size_bytes: number | null;
  created_at: string;
}

export interface RouteHistoryRow {
  did_e164: string;
  source_name: string | null;
  agent_name: string | null;
  agent_mobile: string | null;
  effective_from: string;
  effective_to: string | null;
}

export interface RouteRow {
  did_e164: string;
  source_name: string | null;
  agent_name: string | null;
  agent_mobile: string | null;
}

export interface NormalisedCall {
  call_key: string;
  direction: "inbound" | "outbound" | "unknown";
  call_status: "answered" | "missed" | "no_answer" | "busy" | "failed" | "congestion";
  disposition: string | null;
  customer_number: string | null;
  customer_name: string | null;
  caller_number: string | null;
  receiver_number: string | null;
  did_number: string | null;
  source_name: string | null;
  agent_name: string | null;
  agent_number: string | null;
  extension: string | null;
  started_at: string | null;
  answered_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  billable_seconds: number;
  recording_id: string | null;
  recording_storage_path: string | null;
}

// ------------------------------------------------------------------ phones

/** Returns an E.164 number (Indian numbers default to +91) or null. */
export function normalizePhone(value: string | null | undefined): string | null {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  digits = digits.replace(/^0+/, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return null;
}

/** Last 10 digits, used for format-agnostic CRM lookups ("like '%XXXXXXXXXX'"). */
export function phoneTail(value: string | null | undefined): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-10) : null;
}

// ------------------------------------------------------------ call assembly

function isAnswered(disposition: string | null | undefined) {
  return String(disposition ?? "").toUpperCase() === "ANSWERED";
}

/** Asterisk writes several CDR legs per call; keep the most informative one. */
export function choosePrimaryCdr(rows: CdrRow[]): CdrRow | null {
  if (!rows.length) return null;
  return [...rows].sort((a, b) => {
    if (isAnswered(a.disposition) !== isAnswered(b.disposition)) return isAnswered(a.disposition) ? -1 : 1;
    return (b.billable_seconds ?? 0) - (a.billable_seconds ?? 0)
      || (b.duration_seconds ?? 0) - (a.duration_seconds ?? 0)
      || a.record_key.localeCompare(b.record_key);
  })[0];
}

export function routeAt(did: string | null, at: string | null, history: RouteHistoryRow[], routes: RouteRow[]) {
  if (!did) return null;
  const time = at ? new Date(at).getTime() : Date.now();
  const historical = history.find((row) => row.did_e164 === did
    && new Date(row.effective_from).getTime() <= time
    && (!row.effective_to || time < new Date(row.effective_to).getTime()));
  return historical ?? routes.find((row) => row.did_e164 === did) ?? null;
}

function statusFrom(disposition: string | null, direction: string): NormalisedCall["call_status"] {
  const value = String(disposition ?? "").toUpperCase();
  if (value === "ANSWERED") return "answered";
  if (value === "BUSY") return "busy";
  if (value === "FAILED") return direction === "inbound" ? "missed" : "failed";
  if (value === "CONGESTION") return direction === "inbound" ? "missed" : "congestion";
  return direction === "inbound" ? "missed" : "no_answer";
}

function cleanName(value: string | null | undefined) {
  const raw = String(value ?? "").trim();
  const structured = raw.match(/^\s*"?([^"<]*)"?\s*<[^>]+>\s*$/);
  const cleaned = (structured?.[1] ?? raw).replace(/^"|"$/g, "").trim();
  return cleaned && !["unavailable", "unknown", "anonymous", "private", "restricted", "n/a"].includes(cleaned.toLowerCase()) ? cleaned : null;
}

function maxTime(values: Array<string | null | undefined>) {
  const times = values.filter(Boolean).map((value) => new Date(String(value)).getTime()).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

function minTime(values: Array<string | null | undefined>) {
  const times = values.filter(Boolean).map((value) => new Date(String(value)).getTime()).filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}

/**
 * Builds one call from all CDR legs + the recording for an Asterisk linked id.
 * Mirrors the rules the CallFlow UI already uses (src/lib/telephony.ts) so the
 * CRM shows the same agent, number and status as the Call logs page.
 */
export function buildCall(
  callKey: string,
  cdrRows: CdrRow[],
  recording: RecordingRow | null,
  history: RouteHistoryRow[],
  routes: RouteRow[],
): NormalisedCall | null {
  const primary = choosePrimaryCdr(cdrRows);
  if (!primary && !recording) return null;

  const rawDirection = String(primary?.direction ?? recording?.direction
    ?? (recording?.filename?.toLowerCase().startsWith("outbound_") ? "outbound" : recording?.filename?.toLowerCase().startsWith("inbound_") ? "inbound" : "")).toLowerCase();
  const direction: NormalisedCall["direction"] = rawDirection === "outbound" ? "outbound" : rawDirection === "inbound" ? "inbound" : "unknown";

  const answeredAny = cdrRows.some((row) => isAnswered(row.disposition))
    || isAnswered(recording?.disposition) || String(recording?.call_status ?? "").toLowerCase() === "answered";
  const disposition = answeredAny ? "ANSWERED" : (primary?.disposition ?? recording?.disposition ?? null);

  const startedAt = minTime([...cdrRows.map((row) => row.started_at), recording?.started_at]) ?? primary?.created_at ?? recording?.created_at ?? null;
  const answeredAt = minTime([...cdrRows.map((row) => row.answered_at), recording?.answered_at]);
  const endedAt = maxTime([...cdrRows.map((row) => row.ended_at), recording?.ended_at]);

  const did = direction === "outbound"
    ? normalizePhone(primary?.outbound_did ?? recording?.called_did)
    : normalizePhone(primary?.did_e164 ?? recording?.called_did);
  const route = routeAt(did, startedAt, history, routes);

  const customer = direction === "outbound"
    ? normalizePhone(primary?.destination ?? recording?.caller_number)
    : normalizePhone(primary?.caller_number ?? recording?.caller_number);
  const agentName = primary?.agent_name ?? recording?.agent_name ?? route?.agent_name ?? null;
  const agentNumber = normalizePhone(primary?.agent_number ?? recording?.agent_number ?? route?.agent_mobile);

  const duration = Math.max(0, ...cdrRows.map((row) => row.duration_seconds ?? 0), recording?.duration_seconds ?? 0);
  const billable = answeredAny ? Math.max(0, ...cdrRows.map((row) => row.billable_seconds ?? 0), recording?.billable_seconds ?? 0) : 0;
  const hasAudio = Boolean(recording && recording.upload_status === "uploaded" && recording.storage_path && (recording.size_bytes ?? 0) > 44);

  return {
    call_key: callKey,
    direction,
    call_status: statusFrom(disposition, direction),
    disposition,
    customer_number: customer,
    customer_name: direction === "inbound" ? cleanName(primary?.caller_name) : null,
    caller_number: direction === "outbound" ? did : customer,
    receiver_number: direction === "outbound" ? customer : (did ?? agentNumber),
    did_number: did,
    source_name: primary?.source_name ?? route?.source_name ?? null,
    agent_name: agentName,
    agent_number: agentNumber,
    extension: primary?.extension ?? null,
    started_at: startedAt,
    answered_at: answeredAt,
    ended_at: endedAt,
    duration_seconds: duration,
    billable_seconds: billable,
    recording_id: hasAudio ? recording!.id : null,
    recording_storage_path: hasAudio ? recording!.storage_path : null,
  };
}

// ------------------------------------------------------------ Zoho payload

/** Zoho CRM datetime format in IST, e.g. 2026-09-28T12:42:08+05:30. */
export function zohoDateTime(value: string | null | undefined): string {
  const time = value ? new Date(value).getTime() : Date.now();
  const ist = new Date(time + 330 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}+05:30`;
}

/** Zoho's Call_Duration text field uses mm:ss (minutes can exceed 59). */
export function zohoDuration(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.round(seconds ?? 0));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export interface ZohoLink {
  module: ZohoModule;
  id: string;
  name: string | null;
  /** For a Contact: its Account, so the call shows on both (same as SmartDial). */
  accountId?: string | null;
}

export interface CallContext {
  ownerId: string | null;
  link: ZohoLink | null;
  recordingUrl: string | null;
  aiSummary: string | null;
  notes: string | null;
}

export function zohoCallType(call: NormalisedCall): "Inbound" | "Outbound" | "Missed" {
  if (call.direction === "outbound") return "Outbound";
  return call.call_status === "answered" ? "Inbound" : "Missed";
}

export function buildSummary(context: CallContext) {
  const lines = [
    context.notes ? `Agent notes: ${context.notes}` : null,
    context.aiSummary ? `AI summary: ${context.aiSummary}` : null,
  ].filter(Boolean) as string[];
  return lines.join("\n\n").slice(0, 2000) || null;
}

export function buildDescription(call: NormalisedCall, context: CallContext) {
  const lines = [
    "Logged by CallFlow (Asterisk) — not SmartDial.",
    `Status: ${call.disposition ?? call.call_status}`,
    call.source_name ? `Source: ${call.source_name}` : null,
    call.did_number ? `CallFlow number: ${call.did_number}` : null,
    call.agent_name ? `Agent: ${call.agent_name}${call.agent_number ? ` (${call.agent_number})` : ""}` : null,
    context.recordingUrl ? `Recording: ${context.recordingUrl}` : null,
    context.notes ? `\nAgent notes:\n${context.notes}` : null,
    context.aiSummary ? `\nAI summary:\n${context.aiSummary}` : null,
    `\nCallFlow call id: ${call.call_key}`,
  ].filter(Boolean) as string[];
  return lines.join("\n").slice(0, 32000);
}

export function buildZohoCallPayload(call: NormalisedCall, context: CallContext): AnyRecord {
  const type = zohoCallType(call);
  const who = call.customer_name ?? context.link?.name ?? "unknown";
  const verb = type === "Outbound" ? "Outgoing call to" : type === "Inbound" ? "Incoming call from" : "Missed call from";
  const payload: AnyRecord = {
    Subject: `[CallFlow] ${verb} ${who} (${call.customer_number ?? "unknown number"})`.slice(0, 255),
    Call_Type: type,
    Call_Start_Time: zohoDateTime(call.started_at),
    Call_Duration: zohoDuration(call.billable_seconds),
    From_Number__s: call.caller_number,
    To_Number__s: call.receiver_number,
    Description: buildDescription(call, context),
    CallFlow_Call_ID: call.call_key,
    CallFlow_Disposition: (call.disposition ?? call.call_status).slice(0, 60),
    CallFlow_Recording: context.recordingUrl ? context.recordingUrl.slice(0, 255) : null,
    CallFlow_Summary: buildSummary(context),
  };
  if (type === "Outbound") payload.Outgoing_Call_Status = "Completed";
  if (context.ownerId) payload.Owner = { id: context.ownerId };
  const link = context.link;
  if (link) {
    if (link.module === "Contacts") {
      payload.Who_Id = { id: link.id };
      if (link.accountId) {
        payload.What_Id = { id: link.accountId };
        payload.$se_module = "Accounts";
      }
    } else {
      payload.What_Id = { id: link.id };
      payload.$se_module = link.module;
    }
  }
  return payload;
}

/** Stable hash of what we last sent, so unchanged calls are not re-written. */
export function fingerprint(payload: AnyRecord) {
  return createHmac("sha256", "callflow-zoho-fingerprint").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}

// ------------------------------------------------------- recording links

export function signRecordingId(recordingId: string, secret: string) {
  return createHmac("sha256", secret).update(`callflow-recording:${recordingId}`).digest("base64url").slice(0, 43);
}

export function verifyRecordingSignature(recordingId: string, signature: string, secret: string) {
  const expected = Buffer.from(signRecordingId(recordingId, secret));
  const received = Buffer.from(String(signature ?? ""));
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function recordingLink(baseUrl: string, recordingId: string, secret: string) {
  return `${baseUrl.replace(/\/$/, "")}/api/zoho/recording?id=${encodeURIComponent(recordingId)}&sig=${signRecordingId(recordingId, secret)}`;
}

// ------------------------------------------------------- dial intents

export interface DialIntent {
  id: string;
  agent_name: string;
  phone_e164: string;
  zoho_module: ZohoModule;
  zoho_record_id: string;
  zoho_record_name: string | null;
  created_at: string;
  consumed_call_key: string | null;
}

/** The newest unused click-to-call request for this number made shortly before the call. */
export function pickDialIntent(call: NormalisedCall, intents: DialIntent[], windowMinutes = 15): DialIntent | null {
  if (call.direction !== "outbound" || !call.customer_number || !call.started_at) return null;
  const started = new Date(call.started_at).getTime();
  const candidates = intents
    .filter((intent) => !intent.consumed_call_key && intent.phone_e164 === call.customer_number)
    .filter((intent) => {
      const created = new Date(intent.created_at).getTime();
      return created <= started + 60_000 && started - created <= windowMinutes * 60_000;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const sameAgent = candidates.find((intent) => call.agent_name && intent.agent_name === call.agent_name);
  return sameAgent ?? candidates[0] ?? null;
}
