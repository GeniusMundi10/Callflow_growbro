export function nativeCors(req: any, res: any, methods: string) {
  const origin = String(req.headers?.origin ?? "");
  const allowed = ["https://callflow.eltcorporate.com", "https://localhost", "http://localhost", "capacitor://localhost"];
  // Local dev server (any port) is allowed only off Vercel, so production keeps the fixed list above.
  const localDev = !process.env.VERCEL && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
  if (origin && !allowed.includes(origin) && !localDev) { res.status(403).json({ error: "Origin not allowed" }); return true; }
  if (origin) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
  res.setHeader("Access-Control-Allow-Methods", `${methods}, OPTIONS`);
  if (req.method === "OPTIONS") { res.status(204).end(); return true; }
  return false;
}
