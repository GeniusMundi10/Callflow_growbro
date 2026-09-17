function authorized(req: any) {
  const expected = process.env.CRON_SECRET || process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  const authorization = req.headers?.authorization || "";
  const received = req.headers?.["x-callingflow-secret"] || req.headers?.["x-analytics-secret"] || (authorization.startsWith("Bearer ") ? authorization.slice(7) : undefined);
  return Boolean(expected && received && received === expected);
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  try {
    const { getPendingRecordingIds, processRecording } = await import("../../server/callAnalytics");
    const jobs = await getPendingRecordingIds(Number(req.query?.limit || 3));
    const results: Array<{ recording_id: string; status: string }> = [];
    for (const job of jobs) {
      try {
        const result = await processRecording(job.recording_id);
        results.push({ recording_id: job.recording_id, status: result.analysis_status || "completed" });
      } catch {
        results.push({ recording_id: job.recording_id, status: "failed" });
      }
    }
    return res.status(200).json({ processed: results.length, results });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "Pending analytics processing failed" });
  }
}
