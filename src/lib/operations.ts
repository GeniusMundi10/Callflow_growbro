import { apiUrl } from "./apiUrl";
import { currentAccessToken } from "./auth";

export interface OperationsHealth {
  ok: boolean;
  generated_at: string;
  healthy: boolean;
  agents: { total: number; active: number };
  routes: { total: number; enabled: number; sync_statuses: Record<string, number>; failed: number };
  identities: { total: number; states: Record<string, number>; reconciliation: Record<string, number>; gaps: number; failed_calls: number };
  recordings: { statuses: Record<string, number>; pending: number; failed: number; latest_at: string | null };
  analytics: { statuses: Record<string, number>; transcript_statuses: Record<string, number>; pending: number; scheduled_retries: number; failed: number; parked: number; skipped: number; latest_at: string | null };
  freshness: { last_call_at: string | null; last_recording_at: string | null; last_analysis_at: string | null };
  oldest_pending: { recording_at: string | null; analysis_at: string | null };
}

export async function fetchOperationsHealth() {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const response = await fetch(apiUrl("/api/operations/health"), {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to load system health");
  // Vite dev has no /api: the SPA fallback answers 200 with HTML, which parses to {} here.
  if (!payload?.analytics) throw new Error("System health is unavailable (API not reachable in this environment).");
  return payload as OperationsHealth;
}

/** Admin: put every call of today (IST) whose analysis failed back on the queue. */
export async function retryFailedToday() {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const response = await fetch(apiUrl("/api/analytics/retry-failed"), { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to queue the failed calls");
  return payload as { found: number; queued: number; processed?: number };
}

/** force re-runs a finished analysis and keeps its saved transcript; retranscribe (admin only, the server ignores it otherwise) sends the audio again. */
export async function retryCallAnalysis(recordingId: string, force = false, retranscribe = false) {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const response = await fetch(apiUrl("/api/analytics/retry"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ recording_id: recordingId, force, ...(retranscribe ? { retranscribe: true } : {}) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to retry analysis");
  return payload as { recording_id: string; analysis_status: string; transcript_status: string };
}
