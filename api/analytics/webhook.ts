function authorized(req: any) {
  const expected = process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  const received = req.headers?.["x-callingflow-secret"] || req.headers?.["x-analytics-secret"];
  return Boolean(expected && received && received === expected);
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  try {
    const { enqueueRecording, extractRecordingId } = await import("../../server/callAnalytics");
    const recordingId = extractRecordingId(req.body || {});
    const result = await enqueueRecording(recordingId);
    return res.status(202).json({ recording_id: recordingId, queued: true, analysis_status: result.analysis_status, transcript_status: result.transcript_status, error: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed";
    const status = /UUID|not found|not uploaded|answered|storage|empty/i.test(message) ? 400 : 500;
    return res.status(status).json({ error: message });
  }
}
