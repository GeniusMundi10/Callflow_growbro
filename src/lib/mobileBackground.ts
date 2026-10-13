import { currentAccessToken, restoreSession } from "./auth";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "./mobileCallSync";

const API_BASE = "https://callflow.eltcorporate.com";
const REFRESHED_KEY = "salesflow.deviceToken.refreshedAt";
const REFRESH_EVERY_MS = 24 * 60 * 60 * 1000; // tokens last 60 days; refreshing daily means an agent who opens the app never expires

/**
 * Hands the native background worker a long-lived device token (it cannot share the app's rotating login session)
 * and makes sure the sync jobs are scheduled. Safe to call on every app start.
 */
export async function ensureBackgroundSync(force = false): Promise<SetupStatus | null> {
  if (!isMobileCallSyncAvailable()) return null;
  const status = await mobileCallSync.getSetupStatus();
  const refreshedAt = Number(localStorage.getItem(REFRESHED_KEY) ?? 0);
  if (force || !status.tokenSaved || Date.now() - refreshedAt > REFRESH_EVERY_MS) {
    await restoreSession();
    const accessToken = currentAccessToken();
    if (!accessToken) return status;
    const response = await fetch(`${API_BASE}/api/mobile/device-token`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.status === 404 || response.status === 405) throw new Error("Background sync will switch on automatically once the latest server update is live.");
    const payload = (await response.json().catch(() => ({}))) as { token?: string; expires_at?: number; error?: string };
    if (!response.ok || !payload.token || !payload.expires_at) throw new Error(payload.error ?? `Could not enable background sync (${response.status}).`);
    await mobileCallSync.saveSyncConfig({ deviceToken: payload.token, expiresAtMs: payload.expires_at, apiBase: API_BASE });
    localStorage.setItem(REFRESHED_KEY, String(Date.now()));
  }
  return mobileCallSync.startBackgroundSync();
}
