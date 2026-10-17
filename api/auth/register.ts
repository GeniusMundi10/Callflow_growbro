import { validateRegistration } from "../../src/lib/registration.js";

export default async function handler(req: any, res: any) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const origin = String(req.headers?.origin ?? "");
  const allowed = ["https://callflow.eltcorporate.com", "https://localhost", "http://localhost", "capacitor://localhost"];
  if (origin && !allowed.includes(origin)) return res.status(403).json({ error: "Please register from CallingFlow or the Salesflow app." });
  if (origin) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") { res.setHeader("Allow", "POST, OPTIONS"); return res.status(405).json({ error: "Method not allowed" }); }
  let input;
  try { input = validateRegistration(typeof req.body === "string" ? JSON.parse(req.body) : req.body); }
  catch (error) { return res.status(400).json({ error: error instanceof SyntaxError ? "Invalid request." : (error as Error).message }); }
  const url = (process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_cscXIe_uZzpQfGrnwlaiDg_tKcrVLiw";
  if (!url || !key) return res.status(503).json({ error: "Registration is temporarily unavailable. Contact your administrator." });
  try {
    // Existing accounts and immutable name-based call ownership must never be overwritten by registration.
    // Use separate equality filters instead of user-supplied PostgREST expressions.
    const headers = { apikey: key, Authorization: `Bearer ${key}` };
    const emailParams = new URLSearchParams({ select: "id", limit: "1", email: `eq.${input.email}` });
    const nameParams = new URLSearchParams({ select: "id", limit: "1", full_name: `eq.${input.full_name}` });
    const checks = await Promise.all([emailParams, nameParams].map((query) => fetch(`${url}/rest/v1/sales_agents?${query}`, { headers })));
    if (checks.some((response) => !response.ok)) throw new Error("profile-check");
    const rows = await Promise.all(checks.map((response) => response.json()));
    if (rows.some((value) => Array.isArray(value) && value.length)) return res.status(409).json({ error: "An account or agent profile already exists with this email or name. Sign in or contact your administrator." });
    // The picker already checked, but the name could have been taken since (or the call bypassed the form).
    const free = await fetch(`${url}/rest/v1/rpc/username_available`, { method: "POST", headers: { apikey: publicKey, "Content-Type": "application/json" }, body: JSON.stringify({ p_username: input.username }) });
    if (!free.ok) throw new Error("username-check");
    if ((await free.json()) !== true) return res.status(409).json({ error: "That username is not available. Please pick another one." });
    // Public Auth signup keeps Supabase's email verification and built-in anti-abuse limits in place.
    const response = await fetch(`${url}/auth/v1/signup?redirect_to=${encodeURIComponent("https://callflow.eltcorporate.com/login?registered=1")}`, {
      method: "POST", headers: { apikey: publicKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: input.email, password: input.password, data: { full_name: input.full_name, mobile: input.mobile, team: input.team, username: input.username, callingflow_registration: "v1" } }),
    });
    if (!response.ok) {
      if (response.status === 429) return res.status(429).json({ error: "Too many registration attempts. Please wait a few minutes and try again." });
      return res.status(response.status >= 500 ? 502 : 400).json({ error: "Unable to create the account. If you already registered, verify your work email and sign in; otherwise contact your administrator." });
    }
    return res.status(201).json({ verification_required: true, message: "Check your ELT work inbox to verify your email, then sign in. Your sales-agent profile is created automatically." });
  } catch { return res.status(502).json({ error: "Registration is temporarily unavailable. Please try again shortly." }); }
}
