import { currentAccessToken, ensureFreshSession } from "./auth";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "./mobileCallSync";
import type { User } from "../types";

const API_BASE = "https://callflow.eltcorporate.com";
const REFRESHED_KEY = "salesflow.deviceToken.refreshedAt";
const REFRESH_EVERY_MS = 24 * 60 * 60 * 1000; // tokens last 60 days; refreshing daily means an agent who opens the app never expires

/** The sales_agents id of a signed-in agent (AuthContext ids look like `live-agent-<uuid>`), or "" for anyone else. */
export function agentIdOf(user: Pick<User, "id" | "role"> | null | undefined) {
  return user?.role === "sales_agent" && user.id.startsWith("live-agent-") ? user.id.slice("live-agent-".length) : "";
}

/**
 * Hands the native background worker a long-lived device token for THIS agent (it cannot share the app's rotating login
 * session) and makes sure the sync jobs are scheduled. The token is re-issued whenever a different agent is signed in,
 * so calls are always filed under whoever is logged in. Safe to call on every app start.
 */
let syncInFlight: { agentId: string; promise: Promise<SetupStatus | null> } | null = null;

export function ensureBackgroundSync(agentId: string, force = false): Promise<SetupStatus | null> {
  // App.tsx and the sync panel both call this on start: share one run so the device token is requested once.
  if (!force && syncInFlight?.agentId === agentId) return syncInFlight.promise;
  const promise = runEnsureBackgroundSync(agentId, force).finally(() => { if (syncInFlight?.promise === promise) syncInFlight = null; });
  syncInFlight = { agentId, promise };
  return promise;
}

async function runEnsureBackgroundSync(agentId: string, force: boolean): Promise<SetupStatus | null> {
  if (!isMobileCallSyncAvailable() || !agentId) return null;
  const status = await mobileCallSync.getSetupStatus();
  const refreshedAt = Number(localStorage.getItem(REFRESHED_KEY) ?? 0);
  const wrongOwner = status.agentId !== agentId;
  if (force || wrongOwner || !status.tokenSaved || Date.now() - refreshedAt > REFRESH_EVERY_MS) {
    await ensureFreshSession(); // refreshes only when the login is about to expire; restoreSession re-checked the account every time
    const accessToken = currentAccessToken();
    if (!accessToken) return status;
    const response = await fetch(`${API_BASE}/api/mobile/device-token`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.status === 404 || response.status === 405) throw new Error("Background sync will switch on automatically once the latest server update is live.");
    const payload = (await response.json().catch(() => ({}))) as { token?: string; expires_at?: number; agent_id?: string; error?: string };
    if (!response.ok || !payload.token || !payload.expires_at) throw new Error(payload.error ?? `Could not enable background sync (${response.status}).`);
    // Never store a token that belongs to anyone but the person signed in on this screen.
    if (payload.agent_id !== agentId) throw new Error("Background sync could not be linked to this account. Please sign in again.");
    await mobileCallSync.saveSyncConfig({ deviceToken: payload.token, expiresAtMs: payload.expires_at, apiBase: API_BASE, agentId });
    localStorage.setItem(REFRESHED_KEY, String(Date.now()));
  }
  return mobileCallSync.startBackgroundSync();
}

/** Logout (or a non-agent login): the phone stops uploading until an agent signs in again. */
export async function stopBackgroundSync() {
  if (!isMobileCallSyncAvailable()) return;
  try { localStorage.removeItem(REFRESHED_KEY); } catch { /* storage unavailable */ }
  await mobileCallSync.clearSyncConfig();
}
