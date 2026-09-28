// Zoho CRM REST client for CallFlow.
//
// Uses its own OAuth client (CALLFLOW_ZOHO_*), separate from SmartDial's
// PhoneBridge authorisation and from DocFlow's read-only zoho-sync secrets,
// so revoking one never affects the others. Access tokens are cached in
// Supabase (callflow_zoho_oauth_cache) because Zoho rate-limits token refreshes.

import { sb } from "./supabase.js";
import { phoneTail, type ZohoLink, type ZohoModule } from "./callBuilder.js";

type AnyRecord = Record<string, any>;

export class ZohoError extends Error {
  status: number;
  code: string | null;
  field: string | null;
  constructor(message: string, status: number, code: string | null = null, field: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export function zohoConfig() {
  const clientId = process.env.CALLFLOW_ZOHO_CLIENT_ID;
  const clientSecret = process.env.CALLFLOW_ZOHO_CLIENT_SECRET;
  const refreshToken = process.env.CALLFLOW_ZOHO_REFRESH_TOKEN;
  const accountsUrl = (process.env.CALLFLOW_ZOHO_ACCOUNTS_URL || "https://accounts.zoho.in").replace(/\/$/, "");
  const apiDomain = (process.env.CALLFLOW_ZOHO_API_DOMAIN || "https://www.zohoapis.in").replace(/\/$/, "");
  const apiVersion = process.env.CALLFLOW_ZOHO_API_VERSION || "v8";
  return { clientId, clientSecret, refreshToken, accountsUrl, apiDomain, apiVersion, configured: Boolean(clientId && clientSecret && refreshToken) };
}

let memoryToken: { token: string; apiDomain: string; expiresAt: number } | null = null;

async function readCachedToken() {
  if (memoryToken && memoryToken.expiresAt - Date.now() > 120_000) return memoryToken;
  try {
    const rows = await sb<AnyRecord[]>("/rest/v1/callflow_zoho_oauth_cache?id=eq.true&select=access_token,api_domain,expires_at");
    const row = rows?.[0];
    if (row?.access_token && row.expires_at && new Date(row.expires_at).getTime() - Date.now() > 120_000) {
      memoryToken = { token: row.access_token, apiDomain: row.api_domain, expiresAt: new Date(row.expires_at).getTime() };
      return memoryToken;
    }
  } catch {
    // Cache is an optimisation only.
  }
  return null;
}

async function refreshToken() {
  const config = zohoConfig();
  if (!config.configured) throw new ZohoError("CallFlow Zoho OAuth secrets (CALLFLOW_ZOHO_CLIENT_ID / _CLIENT_SECRET / _REFRESH_TOKEN) are not configured", 503, "NOT_CONFIGURED");
  const body = new URLSearchParams({
    refresh_token: config.refreshToken!,
    client_id: config.clientId!,
    client_secret: config.clientSecret!,
    grant_type: "refresh_token",
  });
  const response = await fetch(`${config.accountsUrl}/oauth/v2/token`, { method: "POST", body });
  const data = await response.json().catch(() => ({})) as AnyRecord;
  if (!response.ok || !data.access_token) {
    throw new ZohoError(`Zoho token refresh failed: ${data.error || response.status}`, response.status || 401, data.error || "TOKEN_REFRESH_FAILED");
  }
  const expiresAt = Date.now() + Number(data.expires_in || 3600) * 1000;
  const apiDomain = String(data.api_domain || config.apiDomain).replace(/\/$/, "");
  memoryToken = { token: data.access_token, apiDomain, expiresAt };
  try {
    await sb("/rest/v1/callflow_zoho_oauth_cache?on_conflict=id", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify({ id: true, access_token: data.access_token, api_domain: apiDomain, expires_at: new Date(expiresAt).toISOString(), updated_at: new Date().toISOString() }),
    });
  } catch {
    // Non-fatal.
  }
  return memoryToken;
}

async function token(force = false) {
  if (!force) {
    const cached = await readCachedToken();
    if (cached) return cached;
  }
  return refreshToken();
}

export async function zoho<T = AnyRecord>(path: string, init: RequestInit = {}, retry = true): Promise<T | null> {
  const { apiVersion } = zohoConfig();
  const auth = await token();
  const url = path.startsWith("http") ? path : `${auth.apiDomain}/crm/${apiVersion}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Zoho-oauthtoken ${auth.token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (response.status === 401 && retry) {
    memoryToken = null;
    await token(true);
    return zoho<T>(path, init, false);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const detail = data?.data?.[0] ?? data;
    throw new ZohoError(`Zoho ${response.status}: ${detail?.code || ""} ${detail?.message || text.slice(0, 300)} ${JSON.stringify(detail?.details || {})}`.trim(), response.status, detail?.code || null, detail?.details?.api_name ?? null);
  }
  return data as T;
}

/** Throws with the per-record error when a bulk create/update response reports a failure. */
function firstResult(data: AnyRecord | null) {
  const row = data?.data?.[0];
  if (!row || row.status !== "success") {
    throw new ZohoError(`Zoho rejected the record: ${row?.code || "UNKNOWN"} ${row?.message || ""} ${JSON.stringify(row?.details || {})}`.trim(), 400, row?.code || null, row?.details?.api_name ?? null);
  }
  return row;
}

export async function coql(query: string): Promise<AnyRecord[]> {
  const data = await zoho<AnyRecord>("/coql", { method: "POST", body: JSON.stringify({ select_query: query }) });
  return data?.data ?? [];
}

// ------------------------------------------------------------ record lookup

const LOOKUP_QUERIES: Record<ZohoModule, (tail: string) => string> = {
  Contacts: (tail) => `select id, Full_Name, Account_Name, Modified_Time from Contacts where (Phone like '%${tail}' or Mobile like '%${tail}') order by Modified_Time desc limit 5`,
  Leads: (tail) => `select id, Full_Name, Modified_Time from Leads where (Phone like '%${tail}' or Mobile like '%${tail}') order by Modified_Time desc limit 5`,
  Accounts: (tail) => `select id, Account_Name, Modified_Time from Accounts where Phone like '%${tail}' order by Modified_Time desc limit 5`,
  Deals: (tail) => `select id, Deal_Name, Modified_Time from Deals where Contact_Name.Mobile like '%${tail}' order by Modified_Time desc limit 5`,
};

/** Finds the CRM record for a phone number, searching modules in priority order. */
export async function findRecordByPhone(phone: string, modules: string[]): Promise<ZohoLink | null> {
  const tail = phoneTail(phone);
  if (!tail || !/^\d{8,10}$/.test(tail)) return null;
  for (const module of modules) {
    const build = LOOKUP_QUERIES[module as ZohoModule];
    if (!build) continue;
    let rows: AnyRecord[] = [];
    try {
      rows = await coql(build(tail));
    } catch (error) {
      if (error instanceof ZohoError && (error.status === 401 || error.code === "NOT_CONFIGURED")) throw error;
      continue;
    }
    const row = rows[0];
    if (!row) continue;
    const name = row.Full_Name ?? row.Account_Name?.name ?? row.Account_Name ?? row.Deal_Name ?? null;
    return {
      module: module as ZohoModule,
      id: String(row.id),
      name: typeof name === "string" ? name : null,
      accountId: module === "Contacts" ? row.Account_Name?.id ?? null : null,
    };
  }
  return null;
}

export async function getRecordLink(module: ZohoModule, id: string): Promise<ZohoLink | null> {
  const fields = module === "Contacts" ? "Full_Name,Account_Name" : module === "Leads" ? "Full_Name" : module === "Accounts" ? "Account_Name" : "Deal_Name";
  const data = await zoho<AnyRecord>(`/${module}/${encodeURIComponent(id)}?fields=${fields}`);
  const row = data?.data?.[0];
  if (!row) return null;
  const name = row.Full_Name ?? (typeof row.Account_Name === "string" ? row.Account_Name : row.Account_Name?.name) ?? row.Deal_Name ?? null;
  return { module, id, name, accountId: module === "Contacts" ? row.Account_Name?.id ?? null : null };
}

// ------------------------------------------------------------ writes

// Fields Zoho may refuse depending on org settings/permissions. If Zoho names
// one of them as the problem, the call is still logged without it.
const OPTIONAL_CALL_FIELDS = new Set(["From_Number__s", "To_Number__s", "Outgoing_Call_Status", "Owner", "CallFlow_Recording", "CallFlow_Summary", "CallFlow_Disposition"]);

async function withOptionalFieldFallback<T>(payload: AnyRecord, send: (body: AnyRecord) => Promise<T>): Promise<{ result: T; dropped: string[] }> {
  const body = { ...payload };
  const dropped: string[] = [];
  for (;;) {
    try {
      return { result: await send(body), dropped };
    } catch (error) {
      const field = error instanceof ZohoError ? error.field : null;
      if (!field || !OPTIONAL_CALL_FIELDS.has(field) || !(field in body) || dropped.length >= 4) throw error;
      delete body[field];
      dropped.push(field);
    }
  }
}

// Workflow rules are not triggered, so CallFlow test calls never fire Zoho
// automations (emails, tasks) that SmartDial calls might.
export async function createCall(payload: AnyRecord) {
  return withOptionalFieldFallback(payload, async (body) => {
    const data = await zoho<AnyRecord>("/Calls", { method: "POST", body: JSON.stringify({ data: [body], trigger: [] }) });
    return String(firstResult(data).details.id);
  });
}

export async function updateCall(id: string, payload: AnyRecord) {
  return withOptionalFieldFallback(payload, async (body) => {
    const data = await zoho<AnyRecord>(`/Calls/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ data: [body], trigger: [] }) });
    firstResult(data);
  });
}

export async function createLead(phone: string, ownerId: string | null, source: string | null) {
  const payload: AnyRecord = {
    Last_Name: `CallFlow caller ${phone}`,
    Mobile: phone,
    Description: `Created automatically by CallFlow for an unknown caller${source ? ` (source: ${source})` : ""}.`,
  };
  if (ownerId) payload.Owner = { id: ownerId };
  const data = await zoho<AnyRecord>("/Leads", { method: "POST", body: JSON.stringify({ data: [payload], trigger: [] }) });
  return String(firstResult(data).details.id);
}

export async function listActiveUsers(): Promise<AnyRecord[]> {
  const data = await zoho<AnyRecord>("/users?type=ActiveUsers&per_page=200");
  return data?.users ?? [];
}

// ------------------------------------------------------------ comparison

/** Calls in Zoho for the same customer number around the same time — SmartDial's and CallFlow's. */
export async function callsForNumber(phone: string, fromIso: string, toIso: string): Promise<AnyRecord[]> {
  const tail = phoneTail(phone);
  if (!tail || !/^\d{8,10}$/.test(tail)) return [];
  return coql(
    `select id, Subject, Call_Type, Call_Start_Time, Call_Duration_in_seconds, Voice_Recording__s, CallFlow_Call_ID, Owner, What_Id, Who_Id, From_Number__s, To_Number__s `
    + `from Calls where (From_Number__s like '%${tail}' or To_Number__s like '%${tail}') `
    + `and Call_Start_Time between '${fromIso}' and '${toIso}' order by Call_Start_Time desc limit 20`,
  );
}
