// Drains the CallFlow -> Zoho CRM queue. Called by Vercel Cron every minute,
// or manually with the X-CallingFlow-Secret header (optionally ?call_key=...).
import { authorized } from "./_lib/auth.js";
import { runSync } from "./_lib/syncWorker.js";

export default async function handler(req: any, res: any) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  try {
    const callKey = typeof req.query?.call_key === "string" ? req.query.call_key.slice(0, 120) : undefined;
    const limit = Math.min(25, Math.max(1, Number(req.query?.limit || 10)));
    const result = await runSync({ limit, callKey });
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(result);
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "CallFlow Zoho sync failed" });
  }
}
