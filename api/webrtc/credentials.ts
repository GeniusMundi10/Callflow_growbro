import { bodyOf, route } from "../_lib/route.js";
import { HttpError } from "../_lib/db.js";
import { requireMember } from "../_lib/member.js";

const list = (value: string | undefined) => (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);

/** Sign-in details for the browser phone, for the caller's own lines only. Stream 4A replaces this with each client's own provider. */
export default route({
  POST: async (req) => {
    const member = await requireMember(req, { write: true });
    const body = bodyOf(req);
    if (body.agent_name !== undefined && body.agent_name !== member.fullName) throw new HttpError(403, "Browser calling works only for your own account.");
    const password = process.env.WEBRTC_ENDPOINT_PASSWORD || process.env.WEBRTC_SHARED_PASSWORD;
    const lines = member.agentId && password
      ? await member.db.query<Array<{ web_username: string | null }>>(`telephony_routes?agent_id=eq.${member.agentId}&delivery_mode=eq.web&enabled=eq.true&select=web_username&limit=50`) : [];
    const usernames = [...new Set(lines.map((line) => line.web_username).filter(Boolean))];
    if (!usernames.length) throw new HttpError(403, "Browser calling isn't set up for you yet. Ask your administrator.");
    return { password, usernames, turn_username: "callingflow", turn_servers: list(process.env.WEBRTC_TURN_SERVERS), office_turn_servers: list(process.env.WEBRTC_OFFICE_TURN_SERVERS) };
  },
});
