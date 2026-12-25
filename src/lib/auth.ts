import { clearLiveCache } from "./liveData";
import type { Workspace } from "../contracts/core";
import type { User } from "../types";

// No built-in project: a build that forgets these must say so, never sign people in somewhere else.
export const SUPABASE_URL = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "").replace(/\/$/, "");
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? "";
/** Shown instead of the app (AuthProvider). Not thrown here: an error while loading this file would leave a blank page. */
export const CONFIG_ERROR = SUPABASE_URL && SUPABASE_KEY ? null : "Callflow isn't set up: VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are missing from this build.";
const AUTH_STORAGE_KEY = "calldesk.auth.v1";
const USER_STORAGE_KEY = "calldesk.user.v1";
const NO_ACCESS = "This account has no access. Ask your administrator.";
export const LINK_SPENT = "This link has been used or is too old. Ask for a new one.";
const AVATAR_COLORS = ["#4E6BFF", "#3DDC97", "#F5A524", "#F45B69", "#9C6BFF", "#2FB8C6"];

type SupabaseUser = {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string; role?: string };
};

export type SupabaseSession = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  user: SupabaseUser;
};

type StoredSession = SupabaseSession & { expires_at: number };

type AuthFailure = Error & { status?: number; code?: string; transient?: boolean; noAccess?: boolean };

function authHeaders(accessToken?: string) {
  return {
    apikey: SUPABASE_KEY,
    "Content-Type": "application/json",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

export function isTransientStatus(status: number) {
  return status >= 500 || status === 402 || status === 408 || status === 429;
}

async function authRequest<T>(path: string, init: RequestInit = {}, accessToken?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
      ...init,
      headers: { ...authHeaders(accessToken), ...(init.headers ?? {}) },
    });
  } catch (cause) {
    throw Object.assign(new Error("Authentication service is temporarily unreachable."), { transient: true, cause });
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof body?.msg === "string" ? body.msg : typeof body?.message === "string" ? body.message : "Unable to complete authentication.";
    // Server trouble (5xx), throttling and billing limits are not "your login is wrong": never sign anyone out for them.
    throw Object.assign(new Error(message), { status: response.status, code: body?.error_code as string | undefined, transient: isTransientStatus(response.status) });
  }
  return body as T;
}

function saveSession(session: SupabaseSession) {
  const expiresAt = session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600);
  const stored = { ...session, expires_at: expiresAt } satisfies StoredSession;
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(stored));
  return stored;
}

function readStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.access_token || !parsed.refresh_token || !parsed.user?.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
/** Called whenever the saved person changes or is removed. */
export function subscribeUser(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whose data this device may hold. Anything cached under another value belongs to somebody else. */
const scopeOf = (user: User | null) => user ? [user.id, user.workspace.company?.id, user.workspace.role, user.team, user.workspace.agent_id].join("|") : "";

function saveUser(user: User) {
  if (scopeOf(readStoredUser()) !== scopeOf(user)) clearLiveCache();
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  listeners.forEach((listener) => listener());
  return user;
}

function parseUser(raw: string | null): User | null {
  try {
    const user = raw ? JSON.parse(raw) as User : null;
    return user?.workspace ? user : null; // saved by an older version: wait for the server
  } catch {
    return null;
  }
}

function readStoredUser(): User | null {
  try { return parseUser(localStorage.getItem(USER_STORAGE_KEY)); } catch { return null; }
}

function clearStoredSession() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  clearLiveCache();
  listeners.forEach((listener) => listener());
}

/** Another tab signed out or in as somebody else: what this tab has in memory is no longer this device's person. */
export function watchOtherTabs(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === USER_STORAGE_KEY && scopeOf(parseUser(event.oldValue)) !== scopeOf(parseUser(event.newValue))) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

function avatarColorFor(name: string) {
  const hash = Array.from(name).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/** The second-factor level written in an access token. Only decides what is shown: the server checks it again. */
function aalOf(token: string): string | undefined {
  try { return (JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { aal?: string }).aal; } catch { return undefined; }
}

async function resolveCallingFlowUser(authUser: SupabaseUser, accessToken: string): Promise<User> {
  const email = authUser.email?.trim().toLowerCase();
  if (!email) throw new Error("This account has no email address.");
  // Read with the token in hand (it may not be saved yet), not through supabaseFetch, which imports this file.
  let workspace: Workspace | null;
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/my_context`, { method: "POST", headers: authHeaders(accessToken), body: "{}" });
    if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
    workspace = await response.json() as Workspace | null;
  } catch (cause) {
    throw Object.assign(new Error("Unable to verify this Callflow account right now. Please try again."), { transient: true, cause });
  }
  const role = !workspace ? null : workspace.platform ? "platform" : !workspace.company || !workspace.role ? null : workspace.role !== "agent" ? "admin" : workspace.agent_id ? "sales_agent" : null;
  if (!workspace || !role) throw Object.assign(new Error(NO_ACCESS), { noAccess: true });
  const name = workspace.full_name;
  return {
    // The phone sync reads the agent id back out of this.
    id: role === "sales_agent" ? `live-agent-${workspace.agent_id}` : `u-${authUser.id}`,
    name,
    email,
    role,
    ...(role === "sales_agent" ? { team: (workspace.team ?? "sales") } : {}),
    status: "active",
    presence: "available",
    avatarColor: avatarColorFor(name),
    workspace,
    ...(role === "platform" && aalOf(accessToken) !== "aal2" ? { needsSecondStep: true } : {}),
  };
}

let notice: string | null = null;
/** Why the last session was ended for the person, for the sign-in page. */
export const accessNotice = () => notice;

/** The server says this person has no company: say why, and end the session. */
async function endForNoAccess() {
  notice = NO_ACCESS;
  await signOut();
}

const revoke = (accessToken: string) => fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: "POST", headers: authHeaders(accessToken) }).then(() => undefined, () => undefined);

/** Every new session is stored here: from a password, a link or the second step (whose session is already `saved`). */
async function startSession(session: SupabaseSession, saved?: StoredSession) {
  let user: User;
  try {
    user = await resolveCallingFlowUser(session.user, session.access_token);
  } catch (error) {
    if ((error as AuthFailure).noAccess) await revoke(session.access_token);
    throw error;
  }
  if (saved && !isStored(saved)) throw superseded(); // signed out while the account was being checked
  notice = null;
  const stored = saved ?? saveSession(session);
  saveUser(user);
  return { session: stored, user };
}

export async function signInWithPassword(email: string, password: string) {
  return startSession(await authRequest<SupabaseSession>("/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  }));
}

/** Trades a set-password link for a session. It works once. Nothing is stored until the password is set. */
export async function redeemLink(token: string): Promise<SupabaseSession> {
  try {
    return await authRequest<SupabaseSession>("/verify", { method: "POST", body: JSON.stringify({ type: "recovery", token_hash: token }) });
  } catch (error) {
    if ((error as AuthFailure).transient) throw error;
    throw new Error(LINK_SPENT, { cause: error });
  }
}

export async function setPasswordAndSignIn(session: SupabaseSession, password: string) {
  try {
    await authRequest<SupabaseUser>("/user", { method: "PUT", body: JSON.stringify({ password }) }, session.access_token);
  } catch (error) {
    const { code } = error as AuthFailure;
    // "Same as the old one" = an earlier try saved it and then failed to load the account.
    if (code !== "same_password") throw code === "bad_jwt" || code === "session_expired" || code === "session_not_found" ? new Error(LINK_SPENT, { cause: error }) : error;
  }
  return startSession(session);
}

type Factor = { id: string; factor_type: string; status: string };
export type SecondStep = { factorId: string; /** Only while setting up. */ enrol?: { qr: string; secret: string } };

const svgUrl = (svg: string) => `data:image/svg+xml;utf-8,${encodeURIComponent(svg)}`;
/** A scanner needs dark on white with a margin, in the dark appearance too. */
const onWhite = (qr: string) => svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220"><rect width="220" height="220" fill="#fff"/><image x="10" y="10" width="200" height="200" href="${qr.startsWith("data:") ? qr.replace(/"/g, "%22") : svgUrl(qr)}"/></svg>`);

let preparing: Promise<SecondStep> | null = null;
/** The authenticator to ask for, or a new one to set up. Shared: two calls at once would each create a factor. */
export function prepareSecondStep(): Promise<SecondStep> {
  preparing ??= (async () => {
    const token = await accessTokenForData();
    const { factors = [] } = await authRequest<{ factors?: Factor[] }>("/user", {}, token);
    const totp = factors.filter((factor) => factor.factor_type === "totp");
    const verified = totp.find((factor) => factor.status === "verified");
    if (verified) return { factorId: verified.id };
    // Half-finished set-ups can't be shown again (the key is given once), so they are replaced.
    for (const factor of totp) await authRequest(`/factors/${factor.id}`, { method: "DELETE" }, token);
    const added = await authRequest<{ id: string; totp: { qr_code: string; secret: string } }>("/factors", { method: "POST", body: JSON.stringify({ factor_type: "totp", friendly_name: "Callflow", issuer: "Callflow" }) }, token);
    return { factorId: added.id, enrol: { qr: onWhite(added.totp.qr_code), secret: added.totp.secret } };
  })().finally(() => { preparing = null; });
  return preparing;
}

export async function confirmSecondStep(factorId: string, code: string) {
  const token = await accessTokenForData();
  let session: SupabaseSession;
  try {
    const challenge = await authRequest<{ id: string }>(`/factors/${factorId}/challenge`, { method: "POST" }, token);
    session = await authRequest<SupabaseSession>(`/factors/${factorId}/verify`, { method: "POST", body: JSON.stringify({ challenge_id: challenge.id, code }) }, token);
  } catch (error) {
    const failure = error as AuthFailure;
    if (failure.code === "mfa_challenge_expired") throw new Error("That took too long. Enter the newest code from your app.", { cause: error });
    if (failure.code === "mfa_verification_failed") throw new Error("That code didn't work. Enter the newest code from your app.", { cause: error });
    throw error;
  }
  // Keep the new tokens even if the account can't be checked right now: the old ones are used up.
  if (readStoredSession()?.user.id !== session.user.id) throw superseded();
  return startSession(session, saveSession(session));
}

type SessionResult = { session: StoredSession; user: User };
let refreshInFlight: Promise<SessionResult> | null = null;

const isStored = (session: StoredSession) => readStoredSession()?.refresh_token === session.refresh_token;
const superseded = () => Object.assign(new Error("Your session has expired. Please sign in again."), { transient: true });

// Supabase refresh tokens rotate (single use). Two refreshes at once would burn the token and log the person out, so
// every caller shares one in-flight refresh.
function refreshSession(stored: StoredSession): Promise<SessionResult> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const session = await authRequest<SupabaseSession>("/token?grant_type=refresh_token", {
        method: "POST",
        body: JSON.stringify({ refresh_token: stored.refresh_token }),
      });
      // Signed out, or somebody else signed in, while this was on its way: these tokens must not come back.
      if (!isStored(stored)) throw superseded();
      // Save the NEW tokens before anything else can fail: the old refresh token is already used up.
      const saved = saveSession(session);
      let user: User;
      try {
        user = await resolveCallingFlowUser(session.user, session.access_token);
      } catch (error) {
        if ((error as AuthFailure).noAccess && isStored(saved)) await endForNoAccess();
        throw error;
      }
      if (!isStored(saved)) throw superseded();
      saveUser(user);
      return { session: saved, user };
    })().finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

let restoreInFlight: Promise<SessionResult | null> | null = null;

export function restoreSession(): Promise<SessionResult | null> {
  if (!restoreInFlight) restoreInFlight = restoreOnce().finally(() => { restoreInFlight = null; });
  return restoreInFlight;
}

const REFRESH_WHEN_SECONDS_LEFT = 10 * 60;
const KEEPER_INTERVAL_MS = 4 * 60 * 1000;

/** Refresh the login in the background when it is within 10 minutes of expiring. Failures are left for the next try. */
export async function ensureFreshSession() {
  const stored = readStoredSession();
  if (!stored || stored.expires_at - Math.floor(Date.now() / 1000) > REFRESH_WHEN_SECONDS_LEFT) return;
  await refreshSession(stored).catch(() => undefined);
}

/**
 * The signed-in person's token for a data request. Refreshes first when it has expired, or when the server just refused
 * it (pass that token as `rejected`). Throws when nobody is signed in: data is never requested with only the public key.
 */
export async function accessTokenForData(rejected?: string): Promise<string> {
  const stored = readStoredSession();
  if (stored && stored.access_token !== rejected && stored.expires_at > Math.floor(Date.now() / 1000) + 30) return stored.access_token;
  let failure: unknown = new Error("Your session has expired. Please sign in again.");
  if (stored) await refreshSession(stored).catch((error) => { if ((error as AuthFailure).transient) failure = error; });
  const current = readStoredSession();
  if (!current || current.access_token === stored?.access_token) throw failure;
  return current.access_token;
}

/** While signed in: keep the access token fresh on a timer and whenever the app comes back to the foreground. */
export function startSessionKeeper() {
  const tick = () => void ensureFreshSession();
  const onVisible = () => { if (document.visibilityState === "visible") tick(); };
  const timer = window.setInterval(tick, KEEPER_INTERVAL_MS);
  document.addEventListener("visibilitychange", onVisible);
  tick();
  return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
}

async function restoreOnce(): Promise<SessionResult | null> {
  const stored = readStoredSession();
  if (!stored) return null;
  const cachedUser = readStoredUser();
  // Someone else may sign in or out while this runs (a set-password link): their session is not ours to touch.
  const changed = () => readStoredSession()?.user.id !== stored.user.id;
  try {
    const now = Math.floor(Date.now() / 1000);
    if (stored.expires_at <= now + 30) return await refreshSession(stored);
    const authUser = await authRequest<SupabaseUser>("/user", {}, stored.access_token);
    const user = await resolveCallingFlowUser(authUser, stored.access_token);
    if (changed()) return null;
    saveUser(user);
    return { session: stored, user };
  } catch (error) {
    if (changed()) return null;
    if ((error as AuthFailure).noAccess) { await endForNoAccess(); return null; }
    if ((error as AuthFailure).transient && cachedUser) return { session: stored, user: cachedUser };
    try {
      // Another refresh may already have rotated the tokens: never retry with a spent refresh token.
      return await refreshSession(readStoredSession() ?? stored);
    } catch (refreshError) {
      if (changed()) return null;
      // Server trouble is not "signed out": with no saved person the login is kept for the next start.
      if ((refreshError as AuthFailure).transient) return cachedUser ? { session: stored, user: cachedUser } : null;
      clearStoredSession();
      return null;
    }
  }
}

/**
 * The account saved on this device, available instantly (no network). Used to open straight into the app on start;
 * restoreSession() then confirms it with the server in the background.
 */
export function peekStoredUser(): User | null {
  return readStoredSession() ? readStoredUser() : null;
}

export async function signOut() {
  const stored = readStoredSession();
  clearStoredSession();
  if (stored?.access_token) await revoke(stored.access_token);
}

export async function changePassword(password: string) {
  const stored = readStoredSession();
  if (!stored?.access_token) throw new Error("Your session has expired. Please sign in again.");
  await authRequest<SupabaseUser>("/user", {
    method: "PUT",
    body: JSON.stringify({ password }),
  }, stored.access_token);
}

export function currentAccessToken() {
  return readStoredSession()?.access_token ?? null;
}
