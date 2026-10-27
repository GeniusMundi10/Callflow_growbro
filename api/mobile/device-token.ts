import { authenticatedAgent, issueDeviceToken, setCors } from "./_lib.js";

// Called by the app (signed in with a normal Supabase session) to get a token the background worker can use, and by the
// worker itself with its still-valid device token to roll it forward, so sync never expires while the agent stays active.
export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const agent = await authenticatedAgent(req, { allowDeviceToken: true });
    return res.status(200).json({ ok: true, agent_id: agent.id, ...issueDeviceToken(agent.id) });
  } catch (error) {
    const status = Number((error as any)?.statusCode) || 400;
    return res.status(status).json({ error: error instanceof Error ? error.message : "Could not issue a device token." });
  }
}
