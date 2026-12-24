import { apiUrl } from "./apiUrl";
import { currentAccessToken } from "./auth";
import type { ModuleKey } from "../contracts/core";
import type { User } from "../types";
import type { LiveAgent, LiveCall, LiveRoute } from "./telephony";

// What a person is shown. This only hides what would be refused or could never work: the database and the server decide.

/** Owners and admins: who may change people and numbers, re-transcribe and re-queue failed calls. */
export const canManage = (user: User | null | undefined) => user?.workspace.role === "owner" || user?.workspace.role === "admin";

export const hasModule = (user: User | null | undefined, module: ModuleKey) => !!user?.workspace.modules.includes(module);

/** Who a lead may be handed to, or null when this person can't reassign it. A manager moves leads only inside their team. */
export function reassignTargets(user: User | null | undefined, agents: LiveAgent[], ownerId: string | null): LiveAgent[] | null {
  if (canManage(user)) return agents.filter((agent) => agent.active);
  if (user?.workspace.role !== "manager") return null;
  const { agent_id, team: ownTeam } = user.workspace;
  const team = ownTeam ?? agents.find((agent) => agent.id === agent_id)?.team;
  const mine = agents.filter((agent) => agent.id === agent_id || (!!team && agent.team === team));
  if (ownerId && !mine.some((agent) => agent.id === ownerId)) return null;
  return mine.filter((agent) => agent.active);
}

/** analyzed_by of meeting minutes; everything else that is finished is sales analysis. */
export const MINUTES_ANALYST = "CallingFlow MoM";

/**
 * Calls without the analysis the company's plan doesn't include. An unfinished one has no kind yet, so either module
 * keeps it: the server finishes it as "switched off" when its own module is missing.
 */
export function visibleCalls<T extends { analysis?: LiveCall["analysis"] }>(calls: T[], user: User | null | undefined): T[] {
  const sales = hasModule(user, "ai_insights");
  const minutes = hasModule(user, "minutes");
  if (sales && minutes) return calls;
  return calls.map((call) => {
    const analysis = call.analysis;
    if (!analysis) return call;
    const shown = analysis.analysis_status !== "completed" ? sales || minutes : analysis.analyzed_by === MINUTES_ANALYST ? minutes : sales;
    return shown ? call : { ...call, analysis: null };
  });
}

/** Why there are no calls yet and who can change that. A phone only sends calls once the company has a line or allows that phone. */
export function noCallsYet(user: User | null | undefined, routes: LiveRoute[] | undefined, agents: LiveAgent[] | undefined) {
  const agent = user?.workspace.role === "agent";
  const phones = agent ? agents?.filter((row) => row.id === user.workspace.agent_id) : agents;
  if (!routes || !phones || routes.length || user?.workspace.company?.upload_all_calls || phones.some((phone) => phone.sync_all_calls)) return `Calls appear once ${agent ? "you sign" : "someone signs"} in to the phone app.`;
  if (canManage(user)) return "On the Agents page, turn on Company phone for each phone whose calls you want, or ask GrowBro to connect your numbers.";
  return agent ? "Ask your administrator to turn on syncing for your phone." : "Ask your administrator to choose which phones sync their calls.";
}

export interface OperationsHealth {
  ok: boolean;
  generated_at: string;
  healthy: boolean;
  agents: { total: number; active: number };
  routes: { total: number; enabled: number; sync_statuses: Record<string, number>; failed: number };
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
