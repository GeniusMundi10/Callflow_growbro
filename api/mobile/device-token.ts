import { route } from "../_lib/route.js";
import { issueDeviceToken, phoneCaller } from "./_lib.js";

// Called by the signed-in app to get a token the background worker can use, and by the worker itself with its
// still-valid device token to roll it forward, so sync never expires while the agent stays active.
// DELETE: logout; bumps the agent's token version so every device token issued so far stops working.
export default route({
  POST: async (req) => {
    const { db, agent } = await phoneCaller(req, { device: true });
    return { ok: true, agent_id: agent.id, ...issueDeviceToken(agent.id, db.companyId, agent.device_token_version ?? 1) };
  },
  DELETE: async (req) => {
    // A device token may renew itself but must never revoke: without `device` it is refused.
    const { db, agent } = await phoneCaller(req, { evenIfPaused: true });
    await db.query(`sales_agents?id=eq.${encodeURIComponent(agent.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ device_token_version: (agent.device_token_version ?? 1) + 1 }),
    });
    return { ok: true };
  },
});
