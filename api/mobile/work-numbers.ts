import { authenticatedAgent, setCors, workNumberTails } from "./_lib.js";

// The phone downloads ELT's own numbers (not customers) and uploads only calls that involve one of them,
// unless an admin marked this agent's phone as a company phone (sync_all).
export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const agent = await authenticatedAgent(req, { allowDeviceToken: true });
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ ok: true, numbers: await workNumberTails(), sync_all: agent.sync_all_calls === true });
  } catch (error) {
    const status = Number((error as any)?.statusCode) || 400;
    return res.status(status).json({ error: error instanceof Error ? error.message : "Could not load ELT numbers." });
  }
}
