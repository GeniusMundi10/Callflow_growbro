import { getPendingRecordingIds, processRecording, wakeWorkers } from "./_lib/callAnalytics.js";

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
    // Slow sweep (retries on backoff, stale locks, uploads that never reached the queue). Also re-wakes queue workers if a wake-up was lost.
    await wakeWorkers();
    const jobs = await getPendingRecordingIds(Number(req.query?.limit || 3));
    const settled = await Promise.allSettled(jobs.map((job) => processRecording(job.recording_id)));
    const results = settled.map((result, index) => ({
      recording_id: jobs[index].recording_id,
      status: result.status === "fulfilled" ? result.value.analysis_status || "completed" : "failed",
    }));
    return res.status(200).json({ processed: results.length, results });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "Pending analytics processing failed" });
  }
}
