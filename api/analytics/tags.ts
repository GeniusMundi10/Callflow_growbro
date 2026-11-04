import { nativeCors } from "../_lib/nativeCors.js";
import { tagContext } from "./_lib/callAnalytics.js";
import { DIMENSIONS, loadTagDefs, saveManualTags, type Dimension } from "./_lib/callTags.js";

// A person's edit of one tag dimension on one call. Allowed for an admin or the agent who made the call (same rule as /api/analytics/retry).
// body: { recording_id, dimension, tags: string[] | null }. null = go back to the AI's tags.
export default async function handler(req: any, res: any) {
  if (nativeCors(req, res, "POST")) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const authorization = String(req.headers?.authorization || "");
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!accessToken) return res.status(401).json({ error: "Authentication required" });
  try {
    const ctx = tagContext();
    const json = async (path: string, init: RequestInit = {}) => (await ctx.request(path, { headers: { Accept: "application/json" }, ...init })).json();
    const user = await json("/auth/v1/user", { headers: { Authorization: `Bearer ${accessToken}` } }) as { email?: string };
    const email = user.email?.trim().toLowerCase();
    if (!email) return res.status(403).json({ error: "CallingFlow account not found" });
    const recordingId = typeof req.body?.recording_id === "string" ? req.body.recording_id : "";
    const dimension = req.body?.dimension as Dimension;
    const tags = req.body?.tags;
    if (!/^[0-9a-f-]{36}$/i.test(recordingId)) return res.status(400).json({ error: "recording_id is required" });
    if (!DIMENSIONS.includes(dimension)) return res.status(400).json({ error: "Unknown tag dimension" });
    if (tags !== null && !(Array.isArray(tags) && tags.every((tag) => typeof tag === "string"))) return res.status(400).json({ error: "tags must be a list or null" });
    const adminEmail = (process.env.CALLINGFLOW_ADMIN_EMAIL || "priya.nair@eltcorporate.com").trim().toLowerCase();
    const isAdmin = email === adminEmail || email === "priya@mukku.ai";
    const recording = (await json(`/rest/v1/call_recordings?select=agent_name&id=eq.${encodeURIComponent(recordingId)}&limit=1`) as { agent_name?: string | null }[])[0];
    if (!recording) return res.status(404).json({ error: "Recording not found" });
    if (!isAdmin) {
      const agent = (await json(`/rest/v1/sales_agents?select=full_name,active&email=eq.${encodeURIComponent(email)}&limit=1`) as { full_name: string; active: boolean }[])[0];
      if (!agent?.active || agent.full_name !== recording.agent_name) return res.status(403).json({ error: "You cannot edit this call's tags" });
    }
    const defs = await loadTagDefs(ctx);
    if (!defs) return res.status(409).json({ error: "Call tags are not installed yet" });
    await saveManualTags(ctx, recordingId, dimension, tags, email, defs);
    return res.status(200).json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to save tags";
    return res.status(/exactly one|at least one/.test(message) ? 400 : 500).json({ error: message });
  }
}
