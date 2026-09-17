function authorized(req: any) {
  const expected = process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  const received = req.headers?.["x-callingflow-secret"] || req.headers?.["x-analytics-secret"];
  return Boolean(expected && received && received === expected);
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  try {
    const { processRecording } = await import("../../server/callAnalytics");
    const recordingId = req.body?.recording_id;
    const result = await processRecording(recordingId);
    return res.status(200).json({ recording_id: recordingId, analysis_status: result.analysis_status, transcript_status: result.transcript_status, analysis: result, error: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Analysis failed";
    const status = /UUID|not found|not uploaded|answered|storage|empty/i.test(message) ? 400 : 500;
    return res.status(status).json({ error: message });
  }
}
