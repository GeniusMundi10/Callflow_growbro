import { HttpError } from "../_lib/db.js";
import { mayActFor, requireMember } from "../_lib/member.js";
import { bodyOf, route } from "../_lib/route.js";
import { aiEnabledFor, clearParked, enqueueRecording, processRecording, requireAiOpen, resetForReanalysis, SKIP_AI_OFF, validateRecordingId } from "./_lib/callAnalytics.js";

// Retry / Reanalyze of one call, by someone who may act on it. body: { recording_id, force?, retranscribe? }
export default route({
  POST: async (req) => {
    const member = await requireMember(req, { write: true });
    const body = bodyOf(req);
    let recordingId: string;
    try { recordingId = validateRecordingId(body.recording_id); } catch { throw new HttpError(400, "recording_id is required"); }
    const [recording] = await member.db.query<Array<{ agent_id: string | null; upload_status: string | null }>>(`call_recordings?select=agent_id,upload_status&id=eq.${recordingId}&limit=1`);
    if (!recording) throw new HttpError(404, "Recording not found");
    if (!(await mayActFor(member, recording.agent_id))) throw new HttpError(403, "You cannot retry this recording");
    if (String(recording.upload_status).toLowerCase() !== "uploaded") throw new HttpError(409, "Recording is not ready for analysis");
    await requireAiOpen(member.db);
    const force = body.force === true;
    // Reanalyze keeps the saved transcript; only an owner or admin can ask for a fresh transcription. A plain Retry on a parked call gives it a fresh round of 3 tries.
    if (force) {
      if (!(await aiEnabledFor(member.db, recording.agent_id))) throw new HttpError(409, SKIP_AI_OFF);
      await resetForReanalysis(member.db, recordingId, { retranscribe: (member.role === "owner" || member.role === "admin") && body.retranscribe === true });
    } else await clearParked(member.db, recordingId);
    await enqueueRecording(member.db, recordingId);
    const result = await processRecording(member.db, recordingId, { manual: true, bypassFilters: force }).catch((error: unknown) => {
      if (error instanceof HttpError) throw error;
      console.error("retry analysis", recordingId, error instanceof Error ? error.message : error); // also kept on the row
      throw new HttpError(502, "This call couldn't be analysed just now. Try again in a few minutes.");
    });
    return { recording_id: recordingId, analysis_status: result.analysis_status, transcript_status: result.transcript_status };
  },
});
