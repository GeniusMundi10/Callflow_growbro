// Shared secret check for CallFlow server endpoints (same headers as api/analytics).

export function authorized(req: any, allowCron = true) {
  const secrets = [
    process.env.CALLINGFLOW_INTEGRATION_SECRET,
    allowCron ? process.env.CRON_SECRET : undefined,
  ].filter(Boolean) as string[];
  const authorization = String(req.headers?.authorization || "");
  const received = req.headers?.["x-callingflow-secret"] || (authorization.startsWith("Bearer ") ? authorization.slice(7) : undefined);
  return Boolean(received && secrets.includes(String(received)));
}
