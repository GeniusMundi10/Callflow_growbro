function getConfig() {
  return {
    supabaseUrl: process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL,
    serviceKey:
      process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY,
    password:
      process.env.WEBRTC_ENDPOINT_PASSWORD ||
      process.env.WEBRTC_SHARED_PASSWORD,
  };
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const agentName = typeof req.body?.agent_name === "string" ? req.body.agent_name.trim() : "";
  if (!agentName || agentName.length > 120) {
    return res.status(400).json({ error: "A valid sales-agent name is required." });
  }

  const { supabaseUrl, serviceKey, password } = getConfig();
  if (!password) {
    return res.status(503).json({ error: "WebRTC credentials are not configured by the administrator." });
  }
  if (!supabaseUrl || !serviceKey) {
    return res.status(503).json({ error: "WebRTC credential verification is not configured." });
  }

  const routeUrl = new URL(`${supabaseUrl}/rest/v1/telephony_routes`);
  routeUrl.searchParams.set("select", "web_username,agent_name,enabled");
  routeUrl.searchParams.set("agent_name", `eq.${agentName}`);
  routeUrl.searchParams.set("delivery_mode", "eq.web");
  routeUrl.searchParams.set("enabled", "eq.true");
  routeUrl.searchParams.set("limit", "50");

  try {
    const routeResponse = await fetch(routeUrl, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    });
    if (!routeResponse.ok) {
      return res.status(502).json({ error: "Unable to verify the assigned WebRTC route." });
    }
    const routes = (await routeResponse.json()) as Array<{ web_username: string | null }>;
    const usernames = Array.from(new Set(routes.map((route) => route.web_username).filter(Boolean)));
    if (!usernames.length) {
      return res.status(403).json({ error: "No active WebRTC route is assigned to this agent." });
    }

    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json({
      password,
      usernames,
      // The TURN service uses the same server-side credential, but the browser
      // receives it only through this protected endpoint and never from source.
      turn_username: "callingflow",
      turn_servers: [
        "turn:telephone.eltcorporate.com:3478?transport=udp",
        "turn:telephone.eltcorporate.com:3478?transport=tcp",
      ],
    });
  } catch {
    return res.status(502).json({ error: "WebRTC credential verification is temporarily unavailable." });
  }
}
