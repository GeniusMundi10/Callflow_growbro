import { createHash } from "node:crypto";

export type MobileAgent = { id: string; full_name: string; mobile: string; email: string };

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

export async function authenticatedAgent(req: any): Promise<MobileAgent> {
  const token = bearer(req);
  if (!token) throw Object.assign(new Error("Authentication required."), { statusCode: 401 });
  const { url, key } = config();
  const authResponse = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  const authUser = await authResponse.json().catch(() => null);
  if (!authResponse.ok || !authUser?.email) throw Object.assign(new Error("Session expired. Please sign in again."), { statusCode: 401 });
  const email = String(authUser.email).trim().toLowerCase();
  const rows = await requestJson<MobileAgent[]>(`/rest/v1/sales_agents?email=eq.${encodeURIComponent(email)}&active=eq.true&select=id,full_name,mobile,email&limit=1`);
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

export async function patchRecording(recordKey: string, patch: Record<string, unknown>) {
  return requestJson(`/rest/v1/call_recordings?linked_id=eq.${encodeURIComponent(recordKey)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}
