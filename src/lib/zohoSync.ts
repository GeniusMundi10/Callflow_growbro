// Browser-side access to the CallFlow -> Zoho CRM sync tables.
// Reads use the publishable key (same as the rest of the app); writes go
// through the callflow_zoho_* RPCs so the browser never holds Zoho secrets.

import { supabaseFetch } from "./telephony";

export const ZOHO_CRM_URL = ((import.meta.env.VITE_ZOHO_CRM_URL as string | undefined) ?? "https://crm.zoho.in/crm/org60010757217").replace(/\/$/, "");

export type ZohoModule = "Leads" | "Contacts" | "Accounts" | "Deals";
export type ZohoSyncStatus = "pending" | "synced" | "no_match" | "skipped" | "failed" | "disabled";

export interface SmartDialMatch {
  id: string;
  source: "smartdial" | "callflow";
  callflow_call_id: string | null;
  subject: string | null;
  type: string | null;
  start: string | null;
  duration_seconds: number | null;
  has_recording: boolean;
  owner: string | null;
  related: string | null;
}

export interface ZohoCallSync {
  id: string;
  call_key: string;
  direction: "inbound" | "outbound" | "unknown" | null;
  call_status: string | null;
  disposition: string | null;
  customer_number: string | null;
  caller_number: string | null;
  receiver_number: string | null;
  did_number: string | null;
  source_name: string | null;
  agent_name: string | null;
  zoho_owner_id: string | null;
  started_at: string | null;
  duration_seconds: number | null;
  billable_seconds: number | null;
  recording_id: string | null;
  recording_url: string | null;
  call_notes: string | null;
  ai_summary: string | null;
  zoho_module: ZohoModule | null;
  zoho_record_id: string | null;
  zoho_record_name: string | null;
  match_source: string | null;
  zoho_call_id: string | null;
  sync_status: ZohoSyncStatus;
  sync_attempts: number;
  last_error: string | null;
  needs_sync: boolean;
  due_at: string;
  last_synced_at: string | null;
  smartdial_matches: SmartDialMatch[] | null;
  smartdial_checked_at: string | null;
  updated_at: string;
}

export interface ZohoUserMap {
  agent_name: string;
  zoho_user_id: string | null;
  zoho_user_name: string | null;
  match_source: string;
  active: boolean;
}

export interface ZohoUser {
  zoho_user_id: string;
  full_name: string;
  email: string | null;
}

export interface ZohoSettings {
  sync_enabled: boolean;
  sync_missed_calls: boolean;
  create_lead_on_no_match: boolean;
  lookup_modules: string[];
  debounce_seconds: number;
  sync_since: string;
}

export interface ZohoSyncLog {
  id: number;
  call_key: string | null;
  action: string;
  ok: boolean;
  http_status: number | null;
  zoho_call_id: string | null;
  message: string | null;
  created_at: string;
}

export function zohoRecordUrl(module: string | null, id: string | null) {
  return module && id ? `${ZOHO_CRM_URL}/tab/${module}/${id}` : null;
}

export function zohoCallUrl(id: string | null) {
  return id ? `${ZOHO_CRM_URL}/tab/Calls/${id}` : null;
}

export async function fetchZohoCalls(limit = 300) {
  return supabaseFetch<ZohoCallSync[]>(`/rest/v1/callflow_zoho_calls?select=*&order=started_at.desc.nullslast,created_at.desc&limit=${limit}`);
}

export async function fetchZohoCallsByKeys(keys: string[]) {
  const unique = Array.from(new Set(keys.filter(Boolean)));
  if (!unique.length) return [];
  const list = unique.map((key) => `"${key.replace(/"/g, "")}"`).join(",");
  return supabaseFetch<ZohoCallSync[]>(`/rest/v1/callflow_zoho_calls?call_key=in.(${encodeURIComponent(list)})&select=*&limit=1000`);
}

export async function fetchZohoUserMap() {
  return supabaseFetch<ZohoUserMap[]>("/rest/v1/callflow_zoho_user_map?select=agent_name,zoho_user_id,zoho_user_name,match_source,active&order=agent_name.asc");
}

export async function fetchZohoUsers() {
  return supabaseFetch<ZohoUser[]>("/rest/v1/callflow_zoho_users?select=zoho_user_id,full_name,email&order=full_name.asc");
}

export async function fetchZohoSettings() {
  const rows = await supabaseFetch<ZohoSettings[]>("/rest/v1/callflow_zoho_settings?select=*&limit=1");
  return rows[0] ?? null;
}

export async function fetchZohoSyncLog(limit = 50) {
  return supabaseFetch<ZohoSyncLog[]>(`/rest/v1/callflow_zoho_sync_log?select=*&order=created_at.desc&limit=${limit}`);
}

function rpc<T = void>(name: string, args: Record<string, unknown>) {
  return supabaseFetch<T>(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
}

export const requestZohoResync = (callKey: string) => rpc("callflow_zoho_request_resync", { p_call_key: callKey });
export const saveZohoCallNotes = (callKey: string, notes: string) => rpc("callflow_zoho_set_notes", { p_call_key: callKey, p_notes: notes });
export const linkZohoRecord = (callKey: string, module: ZohoModule, recordId: string, name?: string) =>
  rpc("callflow_zoho_link_record", { p_call_key: callKey, p_module: module, p_record_id: recordId, p_record_name: name ?? null });
export const saveZohoUserMap = (agentName: string, zohoUserId: string | null, zohoUserName: string | null) =>
  rpc("callflow_zoho_upsert_user_map", { p_agent_name: agentName, p_zoho_user_id: zohoUserId, p_zoho_user_name: zohoUserName });
export const updateZohoSettings = (values: Partial<Pick<ZohoSettings, "sync_enabled" | "sync_missed_calls" | "create_lead_on_no_match">>) =>
  rpc("callflow_zoho_update_settings", {
    p_sync_enabled: values.sync_enabled ?? null,
    p_sync_missed_calls: values.sync_missed_calls ?? null,
    p_create_lead_on_no_match: values.create_lead_on_no_match ?? null,
  });
export const backfillZohoCalls = (since: string) => rpc<number>("callflow_zoho_backfill", { p_since: since });
export const registerZohoDialIntent = (agentName: string, phone: string, module: ZohoModule, recordId: string, recordName?: string | null) =>
  rpc<string>("callflow_zoho_register_dial_intent", { p_agent_name: agentName, p_phone: phone, p_module: module, p_record_id: recordId, p_record_name: recordName ?? null });

/** Accepts a pasted Zoho record URL (…/tab/Leads/123…) or a bare record id. */
export function parseZohoRecordInput(value: string, fallbackModule: ZohoModule): { module: ZohoModule; id: string } | null {
  const trimmed = value.trim();
  const fromUrl = trimmed.match(/\/tab\/(Leads|Contacts|Accounts|Potentials|Deals)\/(\d{5,25})/);
  if (fromUrl) return { module: (fromUrl[1] === "Potentials" ? "Deals" : fromUrl[1]) as ZohoModule, id: fromUrl[2] };
  if (/^\d{5,25}$/.test(trimmed)) return { module: fallbackModule, id: trimmed };
  return null;
}

// ------------------------------------------------ click-to-call from Zoho

const DIAL_KEY = "callflow.zohoDial";

export interface PendingZohoDial {
  phone: string;
  module: ZohoModule;
  recordId: string;
  name: string | null;
  capturedAt: number;
}

/** Reads ?dial=…&zoho_module=…&zoho_id=…&zoho_name=… from a Zoho button link. */
export function captureZohoDialFromUrl(search: string): PendingZohoDial | null {
  const params = new URLSearchParams(search);
  // Zoho leaves an unresolved merge field empty; fall back to the second number.
  const phone = [params.get("dial"), params.get("alt")].map((value) => value?.trim()).find((value) => value && /\d{6,}/.test(value.replace(/\D/g, "")));
  const module = params.get("zoho_module") as ZohoModule | null;
  const recordId = params.get("zoho_id")?.trim();
  if (!phone || !module || !recordId || !["Leads", "Contacts", "Accounts", "Deals"].includes(module) || !/^\d{5,25}$/.test(recordId)) return null;
  const pending: PendingZohoDial = { phone: phone.slice(0, 32), module, recordId, name: params.get("zoho_name")?.replace(/\s+/g, " ").trim().slice(0, 200) || null, capturedAt: Date.now() };
  try {
    sessionStorage.setItem(DIAL_KEY, JSON.stringify(pending));
  } catch {
    // Storage may be unavailable; the banner still works for this page view.
  }
  return pending;
}

export function readPendingZohoDial(): PendingZohoDial | null {
  try {
    const raw = sessionStorage.getItem(DIAL_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as PendingZohoDial;
    if (Date.now() - value.capturedAt > 30 * 60_000) {
      sessionStorage.removeItem(DIAL_KEY);
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

export function clearPendingZohoDial() {
  try {
    sessionStorage.removeItem(DIAL_KEY);
  } catch {
    // ignore
  }
}
