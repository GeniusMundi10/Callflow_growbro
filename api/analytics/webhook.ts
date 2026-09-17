import { extractRecordingId, integrationSecretValid, processRecording } from "../../server/callAnalytics";

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!integrationSecretValid(req.headers["x-callingflow-secret"] || req.headers["x-analytics-secret"])) return res.status(401).json({ error: "Unauthorized" });
  try {
    const recordingId = extractRecordingId(req.body || {});
    const result = await processRecording(recordingId);
    return res.status(200).json({ recording_id: recordingId, analysis_status: result.analysis_status, transcript_status: result.transcript_status, error: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed";
    const status = /UUID|not found|not uploaded|answered|storage|empty/i.test(message) ? 400 : 500;
    return res.status(status).json({ error: message });
  }
}
