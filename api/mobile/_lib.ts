import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type MobileAgent = { id: string; full_name: string; mobile: string; email: string; sync_all_calls?: boolean; lead_source?: string | null; account_code?: string | null };

export function config() {
  const url = (process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  if (!url || !key) throw new Error("CallingFlow Supabase service configuration is missing.");
  return { url, key };
}

export function setCors(res: any) {
  res.setHeader?.("Access-Control-Allow-Origin", "*");
  res.setHeader?.("Access-Control-Allow-Headers", "authorization, content-type, x-mobile-record-key");
  res.setHeader?.("Access-Control-Allow-Methods", "POST, OPTIONS");
}

export function bearer(req: any) {
  const value = req.headers?.authorization || req.headers?.Authorization || "";
  return typeof value === "string" && value.startsWith("Bearer ") ? value.slice(7) : null;
}

async function requestJson<T>(path: string, init: RequestInit = {}) {
  const { url, key } = config();
  const response = await fetch(`${url}${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.message === "string" ? body.message : `Supabase request failed (${response.status}).`);
  return body as T;
}

// Device tokens let the Android background worker upload while the app is closed. A Supabase session cannot be
// shared with the native side (refresh tokens rotate, so two refreshers would log the agent out), so the server
// issues its own long-lived, agent-scoped token. It only works on /api/mobile/import and carries no Supabase access.
const DEVICE_TOKEN_PREFIX = "dt.";
export const DEVICE_TOKEN_DAYS = 60;

function deviceTokenKey() {
  return createHmac("sha256", config().key).update("salesflow-device-token-v1").digest();
}

function sign(payload: string) {
  return createHmac("sha256", deviceTokenKey()).update(payload).digest("base64url");
}

export function issueDeviceToken(agentId: string, now = Date.now()) {
  const expiresAt = now + DEVICE_TOKEN_DAYS * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ a: agentId, e: expiresAt })).toString("base64url");
  return { token: `${DEVICE_TOKEN_PREFIX}${payload}.${sign(payload)}`, expires_at: expiresAt };
}

/** Returns the agent id, or null when the token is not a valid, unexpired device token. */
export function verifyDeviceToken(token: string, now = Date.now()): string | null {
  if (!token.startsWith(DEVICE_TOKEN_PREFIX)) return null;
  const [payload, signature] = token.slice(DEVICE_TOKEN_PREFIX.length).split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { a?: string; e?: number };
    return typeof data.a === "string" && typeof data.e === "number" && data.e > now ? data.a : null;
  } catch {
    return null;
  }
}

export async function authenticatedAgent(req: any, options: { allowDeviceToken?: boolean } = {}): Promise<MobileAgent> {
  const token = bearer(req);
  if (!token) throw Object.assign(new Error("Authentication required."), { statusCode: 401 });
  const { url, key } = config();
  if (token.startsWith(DEVICE_TOKEN_PREFIX)) {
    const agentId = options.allowDeviceToken ? verifyDeviceToken(token) : null;
    if (!agentId) throw Object.assign(new Error("Device token is invalid or expired. Open the app to refresh it."), { statusCode: 401 });
    const rows = await requestJson<MobileAgent[]>(`/rest/v1/sales_agents?id=eq.${encodeURIComponent(agentId)}&active=eq.true&select=id,full_name,mobile,email,sync_all_calls,lead_source,account_code&limit=1`);
if (!rows[0]) throw Object.assign(new Error("This account is not an active sales agent."), { statusCode: 403 });
    return rows[0];
  }
  const authResponse = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  const authUser = await authResponse.json().catch(() => null);
  if (!authResponse.ok || !authUser?.email) throw Object.assign(new Error("Session expired. Please sign in again."), { statusCode: 401 });
  const email = String(authUser.email).trim().toLowerCase();
  const rows = await requestJson<MobileAgent[]>(`/rest/v1/sales_agents?email=eq.${encodeURIComponent(email)}&active=eq.true&select=id,full_name,mobile,email,sync_all_calls,lead_source,account_code&limit=1`);
  if (!rows[0]) throw Object.assign(new Error("This account is not an active sales agent."), { statusCode: 403 });
  return rows[0];
}

export function parseJsonBody(req: any) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body);
  return {};
}

export async function rawBody(req: any): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return Buffer.from(req.body, "binary");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export function safeFilename(value: string) {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || "mobile_recording.bin";
}

export function recordingContentType(filename: string, provided?: string | null) {
  const extension = filename.toLowerCase().split(".").pop() ?? "";
  const byExtension: Record<string, string> = {
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    aac: "audio/aac",
    amr: "audio/amr",
    ogg: "audio/ogg",
    opus: "audio/opus",
    "3gp": "audio/3gpp",
    mka: "audio/x-matroska",
  };
  return byExtension[extension] ?? (provided && provided !== "audio/*" ? provided : "application/octet-stream");
}

export function mobileRecordKey(agentId: string, externalId: string) {
  return `mobile:${agentId}:${externalId}`;
}

export function mobileStoragePath(agentId: string, recordKey: string, filename: string) {
  const digest = createHash("sha256").update(recordKey).digest("hex").slice(0, 20);
  return `mobile/${agentId}/${digest}/${safeFilename(filename)}`;
}

export function stableUuid(value: string) {
  const hex = createHash("sha256").update(value).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0")}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

export async function supabaseJson<T>(path: string, init: RequestInit = {}) {
  return requestJson<T>(path, init);
}

export async function createSignedUploadUrl(bucket: string, storagePath: string) {
  const { url, key } = config();
  const encodedPath = storagePath.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${url}/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "x-upsert": "true",
    },
    body: JSON.stringify({}),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.url !== "string") {
    throw new Error(typeof body?.message === "string" ? body.message : "Unable to prepare the recording upload.");
  }
  const signedUrl = /^https?:\/\//i.test(body.url) ? body.url : `${url}/storage/v1${body.url}`;
  return { signed_url: signedUrl, storage_path: storagePath };
}

/** Last 10 digits of a phone number, the same rule the Android app uses. */
export function numberTail(value: unknown) {
  return String(value ?? "").replace(/\D/g, "").slice(-10);
}

/**
 * Privacy rule for handset uploads: a call may be stored when it involves an ELT number, or when the agent's phone is
 * marked as a company phone by an admin (sales_agents.sync_all_calls).
 */
/** Calls shorter than this (incl. missed/rejected, which last 0 s) are never stored from a handset. */
export const MIN_CALL_SECONDS = 10;

// Text the recorder sometimes scrapes from a notification that is not the caller.
const NOT_A_NAME = /^(screenshot saved|whatsapp( business)?|ongoing (voice |video )?call|incoming (voice |video )?call|calling\.*|ringing\.*)$/i;
// <time>_voip-<WhatsApp|WhatsAppBusiness>_<in|out|unknown>_<number|unknown>[_<contact name>].<ext>
const VOIP_NAME = /_voip-[A-Za-z]+_[a-z]+_(?:unknown|\d+)(?:_(.+?))?\.[A-Za-z0-9]{2,4}$/;

/**
 * Title for a call that has no name from the phone's call log. WhatsApp calls are not in the call log; the embedded
 * recorder writes the contact's name (from WhatsApp's call notification) at the end of its own file name, but the
 * standard name Salesflow stores keeps only the number, so the name has to be read from the original name. With no
 * name at all, label the call instead of leaving a blank "—".
 */
export function callerNameFor(remoteName: unknown, remoteNumber: unknown, filename: unknown, originalName?: unknown): string | null {
  const name = typeof remoteName === "string" ? remoteName.trim().slice(0, 160) : "";
  if (name) return name;
  if (String(remoteNumber ?? "").replace(/\D/g, "")) return null;
  const contact = VOIP_NAME.exec(String(originalName ?? ""))?.[1]?.trim().slice(0, 160);
  if (contact && !NOT_A_NAME.test(contact)) return contact;
  const file = `${filename ?? ""} ${originalName ?? ""}`;
  if (!/whatsapp/i.test(file)) return null;
  return /business/i.test(file) ? "WhatsApp Business call" : "WhatsApp call";
}

export function mayStoreCall(agent: { sync_all_calls?: boolean }, remoteNumber: unknown, workTails: string[]) {
  return agent.sync_all_calls === true || workTails.includes(numberTail(remoteNumber));
}

let workNumberCache: { at: number; tails: string[] } | null = null;

/**
 * ELT's own numbers: every DID and website number in telephony_routes (the pilot line is one of the DIDs).
 * Only phone calls involving one of these may be stored from a handset; personal calls are never ingested.
 */
export async function workNumberTails(): Promise<string[]> {
  if (workNumberCache && Date.now() - workNumberCache.at < 60_000) return workNumberCache.tails;
  const rows = await requestJson<Array<{ did_e164: string | null; website_number: string | null }>>("/rest/v1/telephony_routes?select=did_e164,website_number&limit=200");
  const tails = Array.from(new Set(rows.flatMap((row) => [row.did_e164, row.website_number]).map(numberTail).filter((tail) => tail.length === 10)));
  workNumberCache = { at: Date.now(), tails };
  return tails;
}

export async function patchRecording(recordKey: string, patch: Record<string, unknown>) {
  return requestJson(`/rest/v1/call_recordings?linked_id=eq.${encodeURIComponent(recordKey)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}
