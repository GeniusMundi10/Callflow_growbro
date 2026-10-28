import { nativeCors } from "../_lib/nativeCors.js";
import { tagContext } from "./_lib/callAnalytics.js";

// A person's decision about a CLIENT's derived state (see supabase/migrations/20261028140000_client_tag_overrides.sql).
// body: { lead_key, op: "set_stage", value } | { lead_key, op: "resolve_objection", key } | { lead_key, op: "remove_service", key } | { lead_key, op: "reset", dimension, key? }
// Allowed for an admin, or an active agent who has called this number.

const STAGES = ["new", "qualified", "quoted", "negotiating", "nurturing", "won", "lost"];
const KEY = /^[a-z0-9_]+$/;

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
    const body = req.body ?? {};
    const leadKey = String(body.lead_key ?? "");
    if (!/^[0-9]{10}$/.test(leadKey)) return res.status(400).json({ error: "lead_key must be the customer's 10-digit number" });

    const adminEmail = (process.env.CALLINGFLOW_ADMIN_EMAIL || "priya.nair@eltcorporate.com").trim().toLowerCase();
    if (!(email === adminEmail || email === "priya@mukku.ai")) {
      const agent = (await json(`/rest/v1/sales_agents?select=full_name,active&email=eq.${encodeURIComponent(email)}&limit=1`) as { full_name: string; active: boolean }[])[0];
      if (!agent?.active) return res.status(403).json({ error: "You cannot edit this client" });
      const calls = await json(`/rest/v1/call_recordings?select=id&agent_name=eq.${encodeURIComponent(agent.full_name)}&or=(caller_number.like.*${leadKey},called_did.like.*${leadKey})&limit=1`) as unknown[];
      if (!calls.length) return res.status(403).json({ error: "You have not called this client" });
    }

    const table = `/rest/v1/client_tag_overrides`;
    const write = (dimension: string, tag_key: string, action: string) => ctx.request(`${table}?on_conflict=lead_key,dimension,tag_key`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ lead_key: leadKey, dimension, tag_key, action, set_by: email, set_at: new Date().toISOString() }),
    });
    const remove = (dimension: string, key?: string) => ctx.request(`${table}?lead_key=eq.${leadKey}&dimension=eq.${dimension}${key ? `&tag_key=eq.${key}` : ""}`, { method: "DELETE" });

    if (body.op === "set_stage") {
      if (!STAGES.includes(body.value)) return res.status(400).json({ error: "Unknown stage" });
      await remove("stage"); // one manual stage per client
      await write("stage", body.value, "set");
    } else if (body.op === "resolve_objection" || body.op === "remove_service") {
      if (typeof body.key !== "string" || !KEY.test(body.key)) return res.status(400).json({ error: "Unknown tag" });
      await write(body.op === "resolve_objection" ? "objection" : "service_line", body.key, body.op === "resolve_objection" ? "resolve" : "remove");
    } else if (body.op === "reset") {
      if (!["stage", "objection", "service_line"].includes(body.dimension)) return res.status(400).json({ error: "Unknown dimension" });
      if (body.key !== undefined && !KEY.test(String(body.key))) return res.status(400).json({ error: "Unknown tag" });
      await remove(body.dimension, body.key);
    } else return res.status(400).json({ error: "Unknown operation" });
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "Unable to save the change" });
  }
}
