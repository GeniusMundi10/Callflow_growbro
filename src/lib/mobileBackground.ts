import { currentAccessToken, ensureFreshSession } from "./auth";
import { API_BASE } from "./apiUrl";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "./mobileCallSync";
import type { User } from "../types";

const REFRESHED_KEY = "callflow.deviceToken.refreshedAt";
const REFRESH_EVERY_MS = 24 * 60 * 60 * 1000; // tokens last 60 days; refreshing daily means an agent who opens the app never expires

/** The sales_agents id of a signed-in agent (AuthContext ids look like `live-agent-<uuid>`), or "" for anyone else. */
export function agentIdOf(user: Pick<User, "id" | "role"> | null | undefined) {
  return user?.role === "sales_agent" && user.id.startsWith("live-agent-") ? user.id.slice("live-agent-".length) : "";
}

/** What the company currently collects from this agent's phone: the thing the agent is asked to agree to. */
export type CallPolicy = { companyId: string; company: string; allCalls: boolean };

const consentKey = (agentId: string) => `callflow.consent.v1:${agentId}`;

function consentOf(agentId: string): { companyId?: string; allCalls?: boolean } | null {
  try { return JSON.parse(localStorage.getItem(consentKey(agentId)) ?? "null"); } catch { return null; }
}

/** Agreement holds for one login and company. Agreeing to "every call" covers the narrower setting, never the reverse. */
export function hasAgreed(agentId: string, policy: CallPolicy) {
  const consent = consentOf(agentId);
  return !!consent && consent.companyId === policy.companyId && (consent.allCalls === true || !policy.allCalls);
}

export function recordAgreement(agentId: string, policy: CallPolicy) {
  try { localStorage.setItem(consentKey(agentId), JSON.stringify({ companyId: policy.companyId, allCalls: policy.allCalls })); } catch { /* storage unavailable: asked again */ }
}

/** The signed-in agent's current rules from the server; null when they can't be read right now. */
export async function fetchCallPolicy(): Promise<CallPolicy | null> {
  try {
    await ensureFreshSession(); // refreshes only when the login is about to expire
    const accessToken = currentAccessToken();
    if (!accessToken) return null;
    const response = await fetch(`${API_BASE}/api/mobile/work-numbers`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!response.ok) return null;
    const body = (await response.json()) as { company_id?: string; company?: string; sync_all?: boolean };
    return body.company_id && body.company ? { companyId: body.company_id, company: body.company, allCalls: body.sync_all === true } : null;
  } catch {
    return null;
  }
}

/**
 * Hands the native background worker a long-lived device token for THIS agent (it cannot share the app's rotating login
 * session) and makes sure the sync jobs are scheduled. The token is re-issued whenever a different agent is signed in,
 * so calls are always filed under whoever is logged in. Does nothing until the agent accepted the disclosure for the
 * company's current setting. Safe to call on every app start.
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
  if (status.apiBase && status.apiBase !== API_BASE) throw new Error("This app was built for a different server. Install the right version.");
  const policy = await fetchCallPolicy();
  const wrongOwner = status.agentId !== agentId;
  if (policy ? !hasAgreed(agentId, policy) : wrongOwner || !consentOf(agentId)) {
    // Not agreed (or no way to ask right now, and no agreement on record): nothing uploads.
    await mobileCallSync.clearSyncConfig();
    return mobileCallSync.getSetupStatus();
  }
  // Offline or paused: the phone keeps what it has and enforces the same rules itself.
  if (!policy) return mobileCallSync.startBackgroundSync();
  const refreshedAt = Number(localStorage.getItem(REFRESHED_KEY) ?? 0);
  if (force || wrongOwner || !status.tokenSaved || Date.now() - refreshedAt > REFRESH_EVERY_MS) {
    const accessToken = currentAccessToken();
    if (!accessToken) return status;
    const response = await fetch(`${API_BASE}/api/mobile/device-token`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.status === 404 || response.status === 405) throw new Error("Background sync will switch on automatically once the latest server update is live.");
    const payload = (await response.json().catch(() => ({}))) as { token?: string; expires_at?: number; agent_id?: string; error?: string };
    if (!response.ok || !payload.token || !payload.expires_at) throw new Error(payload.error ?? `Could not enable background sync (${response.status}).`);
    // Never store a token that belongs to anyone but the person signed in on this screen.
    if (payload.agent_id !== agentId) throw new Error("Background sync could not be linked to this account. Please sign in again.");
    await mobileCallSync.saveSyncConfig({ deviceToken: payload.token, expiresAtMs: payload.expires_at, apiBase: API_BASE, agentId, agreedAllCalls: consentOf(agentId)?.allCalls === true });
    localStorage.setItem(REFRESHED_KEY, String(Date.now()));
  }
  return mobileCallSync.startBackgroundSync();
}

/** Logout (or a non-agent login): the phone stops uploading until an agent signs in again. */
export async function stopBackgroundSync() {
  if (!isMobileCallSyncAvailable()) return;
  try { localStorage.removeItem(REFRESHED_KEY); } catch { /* storage unavailable */ }
  // Revoke server-side so a copied token dies too. Best effort, and before sign-out while the session still exists.
  try {
    const accessToken = currentAccessToken();
    if (accessToken) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        await fetch(`${API_BASE}/api/mobile/device-token`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal });
      } finally { clearTimeout(timer); }
    }
  } catch { /* offline or timed out: the phone still forgets its token below */ }
  await mobileCallSync.clearSyncConfig();
}
