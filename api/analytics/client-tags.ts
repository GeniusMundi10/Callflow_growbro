import { HttpError } from "../_lib/db.js";
import { requireMember, type Member } from "../_lib/member.js";
import { bodyOf, route } from "../_lib/route.js";

// A person's decision about a CLIENT's derived state (table client_tag_overrides).
// body: { lead_key, op: "set_stage", value } | { lead_key, op: "resolve_objection", key } | { lead_key, op: "remove_service", key } | { lead_key, op: "reset", dimension, key? }
// Allowed for an owner or admin, or somebody who had a call with this customer or owns them (a manager: their team too).

const KEY = /^[a-z0-9_]+$/;
const TABLE = "client_tag_overrides";

async function knowsClient(member: Member, leadKey: string) {
  if (member.role === "owner" || member.role === "admin") return true;
  const agents = new Set(member.agentId ? [member.agentId] : []);
  if (member.role === "manager" && member.team) {
    for (const agent of await member.db.query<Array<{ id: string }>>(`sales_agents?team=eq.${encodeURIComponent(member.team)}&select=id`)) agents.add(agent.id);
  }
  if (!agents.size) return false;
  const theirs = `in.(${[...agents].map(encodeURIComponent).join(",")})`;
  return (await member.db.query(`call_recordings?select=id&customer_key=eq.${leadKey}&agent_id=${theirs}&limit=1`)).length > 0
    || (await member.db.query(`telephony_clients?select=id&phone_key=eq.${leadKey}&assigned_agent_id=${theirs}&limit=1`)).length > 0;
}

export default route({
  POST: async (req) => {
    const member = await requireMember(req, { write: true });
    const body = bodyOf(req);
    const leadKey = String(body.lead_key ?? "");
    if (!/^[0-9]{10}$/.test(leadKey)) throw new HttpError(400, "lead_key must be the customer's 10-digit number");
    if (!(await knowsClient(member, leadKey))) throw new HttpError(403, "This client isn't yours, and you haven't called them.");

    const write = (dimension: string, tag_key: string, action: string) => member.db.query(`${TABLE}?on_conflict=lead_key,dimension,tag_key`, {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ lead_key: leadKey, dimension, tag_key, action, set_by: member.fullName, set_at: new Date().toISOString() }),
    });
    const remove = (dimension: string, key?: string) => member.db.query(`${TABLE}?lead_key=eq.${leadKey}&dimension=eq.${dimension}${key ? `&tag_key=eq.${key}` : ""}`, { method: "DELETE" });
    const tagKey = (value: unknown) => {
      if (typeof value !== "string" || !KEY.test(value)) throw new HttpError(400, "Unknown tag");
      return value;
    };

    if (body.op === "set_stage") {
      const stage = typeof body.value === "string" && KEY.test(body.value) ? body.value : "";
      if (!stage || !(await member.db.query(`pipeline_stages?select=key&key=eq.${stage}&limit=1`)).length) throw new HttpError(400, "Unknown stage");
      await remove("stage"); // one manual stage per client
      await write("stage", stage, "set");
    } else if (body.op === "resolve_objection" || body.op === "remove_service") {
      await write(body.op === "resolve_objection" ? "objection" : "service_line", tagKey(body.key), body.op === "resolve_objection" ? "resolve" : "remove");
    } else if (body.op === "reset") {
      const dimension = String(body.dimension);
      if (!["stage", "objection", "service_line"].includes(dimension)) throw new HttpError(400, "Unknown dimension");
      await remove(dimension, body.key === undefined ? undefined : tagKey(body.key));
    } else throw new HttpError(400, "Unknown operation");
    return { ok: true };
  },
});
