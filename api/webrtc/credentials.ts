import { nativeCors } from "../_lib/nativeCors.js";
import { authenticatedAgent } from "../mobile/_lib.js";

function getConfig() {
  return {
    supabaseUrl: process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL,
    serviceKey: process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY,
    password: process.env.WEBRTC_ENDPOINT_PASSWORD || process.env.WEBRTC_SHARED_PASSWORD,
  };
}

export default async function handler(req: any, res: any) {
  if (nativeCors(req, res, "POST")) return;
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const agent = await authenticatedAgent(req);
    const requestedName = typeof req.body?.agent_name === "string" ? req.body.agent_name.trim() : agent.full_name;
    if (requestedName !== agent.full_name) return res.status(403).json({ error: "Browser credentials are available only for your own account." });
    const { supabaseUrl, serviceKey, password } = getConfig();
    if (!password || !supabaseUrl || !serviceKey) return res.status(503).json({ error: "Browser calling is not configured by the administrator." });
    const routeUrl = new URL(`${supabaseUrl}/rest/v1/telephony_routes`);
    routeUrl.searchParams.set("select", "web_username,agent_name,enabled");
    routeUrl.searchParams.set("agent_id", `eq.${agent.id}`);
    routeUrl.searchParams.set("delivery_mode", "eq.web");
    routeUrl.searchParams.set("enabled", "eq.true");
    routeUrl.searchParams.set("limit", "50");
    const response = await fetch(routeUrl, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } });
    if (!response.ok) return res.status(502).json({ error: "Unable to verify the assigned browser route." });
    const routes = await response.json() as Array<{ web_username: string | null }>;
    const usernames = Array.from(new Set(routes.map((route) => route.web_username).filter(Boolean)));
    if (!usernames.length) return res.status(403).json({ error: "No active browser route is assigned to this agent." });
    return res.status(200).json({
      password, usernames,
      turn_username: "callingflow",
      turn_servers: ["turn:telephone.eltcorporate.com:3478?transport=udp", "turn:telephone.eltcorporate.com:3478?transport=tcp"],
      office_turn_servers: ["turn:192.168.0.103:3479?transport=udp", "turn:192.168.0.103:3479?transport=tcp"],
    });
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    return res.status(statusCode ?? 502).json({ error: statusCode ? (error as Error).message : "Browser credential verification is temporarily unavailable." });
  }
}
