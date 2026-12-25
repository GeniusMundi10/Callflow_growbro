import { requireMember } from "../_lib/member.js";
import { route } from "../_lib/route.js";
import { MAX_ANALYTICS_ATTEMPTS } from "../analytics/_lib/callAnalytics.js";
type AnyRecord = Record<string, unknown>;

function countBy(rows: AnyRecord[], field: string) {
  return rows.reduce<Record<string, number>>((counts, row) => {
    const value = String(row[field] || "unknown");
    counts[value] = (counts[value] || 0) + 1;
    return counts;
  }, {});
}

function newestTimestamp(rows: AnyRecord[], fields: string[]) {
  const timestamps = rows
    .flatMap((row) => fields.map((field) => row[field]))
    .filter((value): value is string => typeof value === "string" && Boolean(value))
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value));
  if (timestamps.length === 0) return null;
  return new Date(Math.max(...timestamps)).toISOString();
}

function oldestPendingTimestamp(rows: AnyRecord[], statusField: string, pendingStatuses: string[]) {
  const timestamps = rows
    .filter((row) => pendingStatuses.includes(String(row[statusField] || "").toLowerCase()))
    .map((row) => row.created_at || row.updated_at)
    .filter((value): value is string => typeof value === "string" && Boolean(value));
  if (timestamps.length === 0) return null;
  return timestamps.sort()[0] || null;
}

/** Failed 3 times: waits for a person to press Retry. */
function isParked(row: AnyRecord) {
  return String(row.analysis_status || "").toLowerCase() === "failed" && Number(row.consecutive_failures ?? 0) >= MAX_ANALYTICS_ATTEMPTS;
}

function retryIsDue(row: AnyRecord, now: number) {
  const status = String(row.analysis_status || "").toLowerCase();
  if (status === "pending" || status === "processing") return true;
  if (status !== "failed") return false;
  if (isParked(row)) return false;
  const nextAttempt = row.next_attempt_at ? new Date(String(row.next_attempt_at)).getTime() : NaN;
  return !Number.isFinite(nextAttempt) || nextAttempt <= now;
}

export default route({
  GET: async (req) => {
    const { db } = await requireMember(req, { roles: ["owner", "admin", "manager"] });
    const rows = (path: string) => db.query<AnyRecord[]>(path);
    const [recordings, analyses, calls, routes, agents] = await Promise.all([
      rows("call_recordings?select=upload_status,created_at,uploaded_at&order=created_at.desc&limit=500"),
      rows("telephony_call_analyses?select=transcript_status,analysis_status,analysis_error,analyzed_by,next_attempt_at,consecutive_failures,processing_attempts,created_at,updated_at&order=created_at.desc&limit=500"),
      rows("telephony_cdr_records?select=started_at,created_at&order=started_at.desc.nullslast,created_at.desc&limit=1"),
      rows("telephony_routes?select=enabled,server_sync_status,updated_at&limit=200"),
      rows("sales_agents?select=active&limit=100"),
    ]);
    const recordingStatuses = countBy(recordings, "upload_status");
    const analysisStatuses = countBy(analyses, "analysis_status");
    const transcriptStatuses = countBy(analyses, "transcript_status");
    const routeStatuses = countBy(routes, "server_sync_status");
    const failedAnalyses = analyses.filter((row) => String(row.analysis_status || "").toLowerCase() === "failed").length;
    const failedRecordings = recordings.filter((row) => String(row.upload_status || "").toLowerCase() === "failed").length;
    const now = Date.now();
    const pendingAnalyses = analyses.filter((row) => retryIsDue(row, now)).length;
    const scheduledRetries = analyses.filter((row) => String(row.analysis_status || "").toLowerCase() === "failed" && !retryIsDue(row, now)).length;
    const parkedAnalyses = analyses.filter(isParked).length;
    const skippedAnalyses = analyses.filter((row) => row.analyzed_by === "CallingFlow Filter").length;
    const pendingRecordings = (recordingStatuses.pending || 0) + (recordingStatuses.uploading || 0);
    const staleRouteCount = routes.filter((row) => String(row.server_sync_status || "").toLowerCase() === "failed").length;
    const lastCallAt = newestTimestamp(calls, ["started_at", "created_at"]);
    const lastRecordingAt = newestTimestamp(recordings, ["uploaded_at", "created_at"]);
    const lastAnalysisAt = newestTimestamp(analyses, ["updated_at", "created_at"]);
    const healthy = failedAnalyses === 0 && failedRecordings === 0 && pendingAnalyses === 0 && staleRouteCount === 0;
    return {
      ok: true,
      generated_at: new Date().toISOString(),
      healthy,
      agents: { total: agents.length, active: agents.filter((row) => row.active === true).length },
      routes: { total: routes.length, enabled: routes.filter((row) => row.enabled === true).length, sync_statuses: routeStatuses, failed: staleRouteCount },
      recordings: { statuses: recordingStatuses, pending: pendingRecordings, failed: failedRecordings, latest_at: lastRecordingAt },
      analytics: { statuses: analysisStatuses, transcript_statuses: transcriptStatuses, pending: pendingAnalyses, scheduled_retries: scheduledRetries, failed: failedAnalyses, parked: parkedAnalyses, skipped: skippedAnalyses, latest_at: lastAnalysisAt },
      freshness: { last_call_at: lastCallAt, last_recording_at: lastRecordingAt, last_analysis_at: lastAnalysisAt },
      oldest_pending: {
        recording_at: oldestPendingTimestamp(recordings, "upload_status", ["pending", "uploading"]),
        analysis_at: oldestPendingTimestamp(analyses, "analysis_status", ["pending", "processing", "failed"]),
      },
    };
  },
});
