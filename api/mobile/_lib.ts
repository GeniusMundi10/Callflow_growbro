import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { companyDb, HttpError, type CompanyDb } from "../_lib/db.js";
import { bearer, requireMember } from "../_lib/member.js";

export type MobileAgent = { id: string; full_name: string; mobile: string; email: string | null; sync_all_calls?: boolean; lead_source?: string | null; account_code?: string | null; device_token_version?: number };
export type MobileCompany = { name: string; status: string; upload_all_calls: boolean };
/** Who is calling from a phone: their company's database, their agent row, their company. */
export type PhoneCaller = { db: CompanyDb; agent: MobileAgent; company: MobileCompany };

// Device tokens let the Android background worker upload while the app is closed. A Supabase session cannot be
// shared with the native side (refresh tokens rotate, so two refreshers would log the agent out), so the server
// issues its own long-lived token naming one agent of one company. It only works on /api/mobile/* and carries no
// Supabase access.
const DEVICE_TOKEN_PREFIX = "dt.";
export const DEVICE_TOKEN_DAYS = 60;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function sign(payload: string) {
  const master = Buffer.from(process.env.CALLFLOW_SECRETS_KEY ?? "", "base64");
  if (master.length !== 32) throw new HttpError(503, "Phone sync isn't set up on the server yet.");
  // Derived, so a token signature is never interchangeable with anything else made with the master key.
  const key = createHmac("sha256", master).update("callflow-device-token-v1").digest();
  return createHmac("sha256", key).update(payload).digest("base64url");
}

// v = sales_agents.device_token_version; logout bumps it, which revokes every token issued before.
export function issueDeviceToken(agentId: string, companyId: string, version = 1, now = Date.now()) {
  const expiresAt = now + DEVICE_TOKEN_DAYS * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ a: agentId, c: companyId, e: expiresAt, v: version })).toString("base64url");
  return { token: `${DEVICE_TOKEN_PREFIX}${payload}.${sign(payload)}`, expires_at: expiresAt };
}

/** The agent, company and token version, or null when the token is not a valid, unexpired device token. */
export function verifyDeviceToken(token: string, now = Date.now()): { agentId: string; companyId: string; version: number } | null {
  if (!token.startsWith(DEVICE_TOKEN_PREFIX)) return null;
  const [payload, signature] = token.slice(DEVICE_TOKEN_PREFIX.length).split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { a?: string; c?: string; e?: number; v?: number };
    if (typeof data.a !== "string" || typeof data.c !== "string" || !UUID.test(data.c) || typeof data.e !== "number" || data.e <= now) return null;
    return { agentId: data.a, companyId: data.c, version: typeof data.v === "number" ? data.v : 1 };
  } catch {
    return null;
  }
}

/**
 * The agent behind a request: a signed-in person, or (with `device`) a phone's token. A suspended or cancelled
 * company gets 402, which the phone answers by keeping its calls; `evenIfPaused` is for signing out.
 */
export async function phoneCaller(req: any, options: { device?: boolean; evenIfPaused?: boolean } = {}): Promise<PhoneCaller> {
  const token = bearer(req);
  let db: CompanyDb;
  let agentId: string;
  let version: number | null = null;
  if (token.startsWith(DEVICE_TOKEN_PREFIX)) {
    const verified = options.device ? verifyDeviceToken(token) : null;
    if (!verified) throw new HttpError(401, "This phone's sign-in has expired. Open the app to renew it.");
    db = companyDb(verified.companyId);
    agentId = verified.agentId;
    version = verified.version;
  } else {
    const member = await requireMember(req);
    if (!member.agentId) throw new HttpError(403, "Only a salesperson's own phone can sync calls.");
    db = member.db;
    agentId = member.agentId;
  }
  const [agent] = await db.query<MobileAgent[]>(`sales_agents?id=eq.${encodeURIComponent(agentId)}&active=eq.true&select=id,full_name,mobile,email,sync_all_calls,lead_source,account_code,device_token_version&limit=1`);
  if (!agent) throw new HttpError(403, "This account is not an active salesperson.");
  if (version !== null) {
    if (version !== (agent.device_token_version ?? 1)) throw new HttpError(401, "This phone was signed out. Open the app to sign in again.");
    // A phone's token outlives the login it came from, so the login has to be there still.
    if (!(await db.query(`company_members?agent_id=eq.${encodeURIComponent(agentId)}&active=eq.true&select=user_id&limit=1`)).length) throw new HttpError(401, "This login was switched off. Ask your administrator.");
  }
  const company = await db.company<MobileCompany>("name,status,upload_all_calls");
  if (!options.evenIfPaused && (company.status === "suspended" || company.status === "cancelled")) throw new HttpError(402, "Your company's account is paused. Calls stay on this phone and sync when it is renewed.");
  return { db, agent, company };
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

/** The start time is part of the key: a new or reset phone numbers its calls from 1 again. */
export function mobileRecordKey(agentId: string, externalId: string, startedAt: string) {
  return `mobile:${agentId}:${externalId}:${Math.floor(Date.parse(startedAt) / 1000)}`;
}

const digestOf = (value: string) => createHash("sha256").update(value).digest("hex");

/** Filenames are unique in a company, and two agents' phones can name a file alike: the record key (which names the agent) tells them apart. */
export function storedFilename(recordKey: string, filename: string) {
  const safe = safeFilename(filename);
  const dot = safe.lastIndexOf(".");
  const [base, extension] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ""];
  return `${base.slice(0, 100)}_${digestOf(recordKey).slice(0, 10)}${extension}`;
}

export function mobileStoragePath(companyId: string, agentId: string, recordKey: string, filename: string) {
  return `${companyId}/mobile/${agentId}/${digestOf(recordKey).slice(0, 20)}/${safeFilename(filename)}`;
}

/** Last 10 digits of a phone number, the same rule the Android app uses. */
export function numberTail(value: unknown) {
  return String(value ?? "").replace(/\D/g, "").slice(-10);
}

/** Calls shorter than this (incl. missed/rejected, which last 0 s) are never stored from a handset. */
export const MIN_CALL_SECONDS = 10;

// Text the recorder sometimes scrapes from a notification that is not the caller.
const NOT_A_NAME = /^(screenshot saved|whatsapp( business)?|ongoing (voice |video )?call|incoming (voice |video )?call|calling\.*|ringing\.*)$/i;
// <time>_voip-<WhatsApp|WhatsAppBusiness>_<in|out|unknown>_<number|unknown>[_<contact name>].<ext>
const VOIP_NAME = /_voip-[A-Za-z]+_[a-z]+_(?:unknown|\d+)(?:_(.+?))?\.[A-Za-z0-9]{2,4}$/;

/**
 * Title for a call that has no name from the phone's call log. WhatsApp calls are not in the call log; the embedded
 * recorder writes the contact's name (from WhatsApp's call notification) at the end of its own file name, but the
 * standard name Callflow stores keeps only the number, so the name has to be read from the original name. With no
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

/**
 * The privacy rule for handset uploads, with or without a recording: everything from a company phone or when the
 * company stores every call, otherwise only calls with one of the company's own lines.
 */
export function storesEveryCall({ agent, company }: { agent: { sync_all_calls?: boolean }; company: { upload_all_calls?: boolean } }) {
  return agent.sync_all_calls === true || company.upload_all_calls === true;
}

export function mayStoreCall(caller: Parameters<typeof storesEveryCall>[0], remoteNumber: unknown, lines: string[]) {
  return storesEveryCall(caller) || lines.includes(numberTail(remoteNumber));
}

const lineCache = new Map<string, { at: number; tails: string[] }>();

/**
 * The company's own lines (never own_numbers: that also holds colleagues' private mobiles), last 10 digits each.
 */
export async function companyLines(db: CompanyDb): Promise<string[]> {
  const cached = lineCache.get(db.companyId);
  if (cached && Date.now() - cached.at < 60_000) return cached.tails;
  const rows = await db.query<Array<{ did_e164: string | null; website_number: string | null }>>("telephony_routes?select=did_e164,website_number&limit=200");
  const tails = Array.from(new Set(rows.flatMap((row) => [row.did_e164, row.website_number]).map(numberTail).filter((tail) => tail.length === 10)));
  lineCache.set(db.companyId, { at: Date.now(), tails });
  return tails;
}
