function authorized(req: any) {
  const expected = process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  const received = req.headers?.["x-callingflow-secret"] || req.headers?.["x-analytics-secret"];
  return Boolean(expected && received && received === expected);
}

export default async function handler(req: any, res: any) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  if (!authorized(req)) return res.status(401).json({ error: "Unauthorized" });
  try {
    const { getAnalysis, publicAnalysis } = await import("../../../server/callAnalytics");
    const recordingId = String(req.query?.recording_id || "");
    const analysis = await getAnalysis(recordingId);
    if (!analysis) return res.status(404).json({ recording_id: recordingId, analysis_status: "pending", transcript_status: "pending", analysis: null, error: null });
    return res.status(200).json({ recording_id: recordingId, analysis_status: analysis.analysis_status, transcript_status: analysis.transcript_status, analysis: publicAnalysis(analysis), error: analysis.analysis_error || null });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Status lookup failed" });
  }
}
