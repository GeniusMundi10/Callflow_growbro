import { HttpError } from "../_lib/db.js";
import { audit, requireMember } from "../_lib/member.js";
import { deleteLogin } from "../_lib/people.js";
import { bodyOf, route } from "../_lib/route.js";

// Play requires in-app account deletion. Switches the agent off and deletes the sign-in; call records and recordings
// stay with the company. A device token is not a sign-in, so requireMember refuses it.
export default route({ POST: async (req) => {
  const member = await requireMember(req);
  if (member.role === "owner") throw new HttpError(403, "You own this company's account. Ask GrowBro to hand it over first.");
  if (bodyOf(req).confirm !== "DELETE") throw new HttpError(400, 'Send {"confirm":"DELETE"} to delete the account.');
  const id = member.agentId && encodeURIComponent(member.agentId);
  if (id) {
    const [agent] = await member.db.query<Array<{ device_token_version: number }>>(`sales_agents?id=eq.${id}&select=device_token_version`);
    await member.db.query(`sales_agents?id=eq.${id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ active: false, device_token_version: (agent?.device_token_version ?? 1) + 1 }),
    });
  }
  try {
    await audit({ companyId: member.companyId, actorId: member.userId, kind: "member", action: "account.delete", target: member.userId });
    await deleteLogin(member.userId);
  } catch (error) {
    // Still signed in, so let them back in to try again. Their phone stays signed out.
    if (id) await member.db.query(`sales_agents?id=eq.${id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ active: true }) });
    throw error;
  }
  return { ok: true };
} });
