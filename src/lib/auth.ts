import type { LiveAgent } from "./telephony";
import { fetchAgents } from "./telephony";
import type { User } from "../types";
import { AVATAR_COLORS } from "../data/mockData";

const SUPABASE_URL = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "https://zdhhylubcwfycviccwdh.supabase.co").replace(/\/$/, "");
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? "sb_publishable_cscXIe_uZzpQfGrnwlaiDg_tKcrVLiw";
const AUTH_STORAGE_KEY = "calldesk.auth.v1";
const USER_STORAGE_KEY = "calldesk.user.v1";
const ADMIN_EMAIL = "priya.nair@eltcorporate.com";

type SupabaseUser = {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string; role?: string };
};

type SupabaseSession = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  user: SupabaseUser;
};

type StoredSession = SupabaseSession & { expires_at: number };

type AuthFailure = Error & { status?: number; transient?: boolean };

function authHeaders(accessToken?: string) {
  return {
    apikey: SUPABASE_KEY,
    "Content-Type": "application/json",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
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
    throw Object.assign(new Error(message), { status: response.status });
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

function saveUser(user: User) {
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  return user;
}

function readStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) as User : null;
  } catch {
    return null;
  }
}

function clearStoredSession() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
}

function avatarColorFor(name: string) {
  const hash = Array.from(name).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

async function resolveCallingFlowUser(authUser: SupabaseUser): Promise<User> {
  const email = authUser.email?.trim().toLowerCase();
  if (!email) throw new Error("This account has no email address.");
  if (email === ADMIN_EMAIL) {
    return {
      id: "u-admin",
      name: "Priya Nair",
      email,
      role: "admin",
      status: "active",
      presence: "available",
      avatarColor: AVATAR_COLORS[0],
    };
  }

  let agents: LiveAgent[];
  try {
    agents = await fetchAgents();
  } catch (cause) {
    throw Object.assign(new Error("Unable to verify this CallingFlow account right now. Please try again."), { transient: true, cause });
  }
  const agent = agents.find((candidate) => candidate.email?.trim().toLowerCase() === email);
  if (!agent) throw new Error("This email is not enabled for CallingFlow.");
  if (!agent.active) throw new Error("This CallingFlow account is inactive. Contact the administrator.");
  const name = agent.full_name;
  return {
    id: `live-agent-${agent.id}`,
    name,
    email,
    role: "sales_agent",
    status: "active",
    presence: "available",
    avatarColor: avatarColorFor(name),
  };
}

export async function signInWithPassword(email: string, password: string) {
  const session = await authRequest<SupabaseSession>("/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });
  const user = await resolveCallingFlowUser(session.user);
  saveUser(user);
  return { session: saveSession(session), user };
}

async function refreshSession(stored: StoredSession) {
  const session = await authRequest<SupabaseSession>("/token?grant_type=refresh_token", {
    method: "POST",
    body: JSON.stringify({ refresh_token: stored.refresh_token }),
  });
  const user = await resolveCallingFlowUser(session.user);
  saveUser(user);
  return { session: saveSession(session), user };
}

/** First-paint user: the cached profile while the stored token is still valid. restoreSession() confirms it in the background. */
export function peekSession(): User | null {
  const stored = readStoredSession();
  return stored && stored.expires_at > Math.floor(Date.now() / 1000) + 30 ? readStoredUser() : null;
}

export async function restoreSession() {
  const stored = readStoredSession();
  if (!stored) return null;
  const cachedUser = readStoredUser();
  try {
    const now = Math.floor(Date.now() / 1000);
    if (stored.expires_at <= now + 30) return await refreshSession(stored);
    const authUser = await authRequest<SupabaseUser>("/user", {}, stored.access_token);
    const user = await resolveCallingFlowUser(authUser);
    saveUser(user);
    return { session: stored, user };
  } catch (error) {
    if ((error as AuthFailure).transient && cachedUser) return { session: stored, user: cachedUser };
    try {
      return await refreshSession(stored);
    } catch (refreshError) {
      if ((refreshError as AuthFailure).transient && cachedUser) return { session: stored, user: cachedUser };
      clearStoredSession();
      return null;
    }
  }
}

export async function signOut() {
  const stored = readStoredSession();
  clearStoredSession();
  if (!stored?.access_token) return;
  await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
    method: "POST",
    headers: authHeaders(stored.access_token),
  }).catch(() => undefined);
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
