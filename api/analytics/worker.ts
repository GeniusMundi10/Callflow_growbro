import { RUN_BUDGET_MS, finishJob, getAnalysis, processRecording, readJob, retryJobNow, wakeWorkers } from "./_lib/callAnalytics.js";

// Woken by the database (pg_net) when a recording is queued. One worker = one job; up to 6 run at once (cap enforced in analysis_queue_read).
function authorized(req: any) {
  const expected = process.env.CRON_SECRET || process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  const authorization = req.headers?.authorization || "";
  const received = req.headers?.["x-callingflow-secret"] || (authorization.startsWith("Bearer ") ? authorization.slice(7) : undefined);
  return Boolean(expected && received && received === expected);
}

const MAX_HANDOFFS = 20; // a job that keeps handing off without finishing is left to the sweep

export default async function handler(req: any, res: any) {
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  const deadline = Date.now() + RUN_BUDGET_MS;
  try {
    const job = await readJob();
    if (!job) return res.status(200).json({ processed: 0 });
    let status = "failed";
    let result: any = null;
    try {
      result = await processRecording(job.recording_id, { deadline });
      status = result?.analysis_status ?? "failed";
    } catch {
      status = (await getAnalysis(job.recording_id).catch(() => null))?.analysis_status ?? "failed";
    }
    // pending = progress saved, out of time: run again right away. Anything else is final for the queue; failed rows are retried by the sweep on their backoff.
    // A call waiting on ElevenLabs (next_attempt_at in the future) is queued again by its webhook (or found by the sweep), not polled in a loop.
    const waiting = Boolean(result?.next_attempt_at && new Date(result.next_attempt_at).getTime() > Date.now());
    if (status === "pending" && !waiting && job.read_ct < MAX_HANDOFFS) await retryJobNow(job.msg_id);
    else await finishJob(job.msg_id);
    await wakeWorkers(); // continue a handed-off job and pick up anything that arrived meanwhile
    return res.status(200).json({ processed: 1, recording_id: job.recording_id, status });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "Analytics worker failed" });
  }
}
