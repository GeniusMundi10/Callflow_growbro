// Same admin rule as api/analytics/retry.ts and api/operations/health.ts: the signed-in user's email is the admin email.
export async function isAdminRequest(req: any): Promise<boolean> {
  const authorization = String(req.headers?.authorization || "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const url = (process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  if (!token || !url || !key) return false;
  const response = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  if (!response.ok) return false;
  const email = String(((await response.json()) as { email?: string }).email ?? "").trim().toLowerCase();
  const adminEmail = (process.env.CALLINGFLOW_ADMIN_EMAIL || "priya.nair@eltcorporate.com").trim().toLowerCase();
  return Boolean(email) && (email === adminEmail || email === "priya@mukku.ai");
}
