import { nativeCors } from "../_lib/nativeCors.js";
import { clearParked, enqueueRecording, processRecording, resetForReanalysis } from "./_lib/callAnalytics.js";

type Row = { id: string; agent_name?: string | null; upload_status?: string | null };

function config() {
  const url = (process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  return { url, key };
}

function token(req: any) {
  const value = req.headers?.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

async function request(path: string, init: RequestInit = {}) {
  const { url, key } = config();
  if (!url || !key) throw new Error("CallingFlow server configuration is incomplete");
  const response = await fetch(`${url}${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body?.message === "string" ? body.message : `Request failed (${response.status})`);
  return body;
}

export default async function handler(req: any, res: any) {
  if (nativeCors(req, res, "POST")) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const accessToken = token(req);
  if (!accessToken) return res.status(401).json({ error: "Authentication required" });
  try {
    const authUser = await request("/auth/v1/user", { headers: { Authorization: `Bearer ${accessToken}` } }) as { email?: string; user_metadata?: { role?: string } };
    const email = authUser.email?.trim().toLowerCase();
    if (!email) return res.status(403).json({ error: "CallingFlow account not found" });
    const adminEmail = (process.env.CALLINGFLOW_ADMIN_EMAIL || "priya.nair@eltcorporate.com").trim().toLowerCase();
    const isAdmin = email === adminEmail || email === "priya@mukku.ai";
    const recordingId = typeof req.body?.recording_id === "string" ? req.body.recording_id : "";
    if (!recordingId) return res.status(400).json({ error: "recording_id is required" });
    const recordings = await request(`/rest/v1/call_recordings?select=id,agent_name,upload_status&id=eq.${encodeURIComponent(recordingId)}&limit=1`) as Row[];
    const recording = recordings[0];
    if (!recording) return res.status(404).json({ error: "Recording not found" });
    if (String(recording.upload_status).toLowerCase() !== "uploaded") return res.status(409).json({ error: "Recording is not ready for analysis" });
    if (!isAdmin) {
      const agents = await request(`/rest/v1/sales_agents?select=full_name,email,active&email=eq.${encodeURIComponent(email)}&limit=1`) as Array<{ full_name: string; active: boolean }>;
      const agent = agents[0];
      if (!agent?.active || agent.full_name !== recording.agent_name) return res.status(403).json({ error: "You cannot retry this recording" });
    }
    const force = req.body?.force === true;
    // Reanalyze keeps the saved transcript; only an admin can ask for a fresh transcription. A plain Retry on a parked call gives it a fresh round of 3 tries.
    if (force) await resetForReanalysis(recordingId, { retranscribe: isAdmin && req.body?.retranscribe === true });
    else await clearParked(recordingId);
    await enqueueRecording(recordingId);
    const result = await processRecording(recordingId, { manual: true, bypassFilters: force });
    return res.status(200).json({ recording_id: recordingId, analysis_status: result.analysis_status, transcript_status: result.transcript_status });
  } catch (error) {
    const status = (error as { status?: number })?.status === 409 ? 409 : 500;
    return res.status(status).json({ error: error instanceof Error ? error.message : "Unable to retry analysis" });
  }
}
