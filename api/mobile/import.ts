import { randomUUID } from "node:crypto";
import { enqueueRecording } from "../analytics/_lib/callAnalytics.js";
import { authenticatedAgent, callerNameFor, createSignedUploadUrl, mobileRecordKey, MIN_CALL_SECONDS, mayStoreCall, workNumberTails, mobileStoragePath, parseJsonBody, recordingContentType, safeFilename, setCors, supabaseJson } from "./_lib.js";

function isoFromMillis(value: unknown) {
  const millis = Number(value);
  if (!Number.isFinite(millis) || millis <= 0) throw new Error("A valid call timestamp is required.");
  return new Date(millis).toISOString();
}

function normalizeNumber(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.startsWith("91") && digits.length === 12) return `+${digits}`;
  return `+${digits}`;
}

function directionFor(value: unknown) {
  return value === "outgoing" ? "outbound" : "inbound";
}

function answeredFor(call: any) {
  return call.call_type === "answered" && Number(call.duration_seconds) > 0;
}

const PBX_MATCH_WINDOW_MS = 120_000;
const PBX_DURATION_TOLERANCE_S = 30;

/**
 * A call forwarded from a DID to the agent's mobile is recorded by the PBX AND by the phone. Skip the phone copy only
 * when the PBX has an ANSWERED leg to this agent at the same time, with similar length, whose recording has audio.
 * Failed/unanswered PBX legs never count: the phone's call is then the only real record.
 */
export async function pbxAlreadyHasCall(agent: { full_name: string; mobile: string }, startedAtIso: string, durationSeconds: number) {
  const started = new Date(startedAtIso).getTime();
  const from = new Date(started - PBX_MATCH_WINDOW_MS).toISOString();
  const to = new Date(started + PBX_MATCH_WINDOW_MS).toISOString();
  const rows = await supabaseJson<Array<{ record_key: string; duration_seconds: number | null; destination: string | null; called_number: string | null; agent_name: string | null; unique_id: string | null; call_identity_id: string | null }>>(
    `/rest/v1/telephony_cdr_records?select=record_key,duration_seconds,destination,called_number,agent_name,unique_id,call_identity_id&disposition=eq.ANSWERED&billable_seconds=gt.0&record_key=not.like.mobile:*&started_at=gte.${encodeURIComponent(from)}&started_at=lte.${encodeURIComponent(to)}&limit=20`,
  ).catch(() => []);
  const mobileTail = String(agent.mobile ?? "").replace(/\D/g, "").slice(-10);
  const candidates = rows.filter((row) => {
    const toAgent = row.agent_name === agent.full_name || (mobileTail && [row.destination, row.called_number].some((value) => String(value ?? "").replace(/\D/g, "").slice(-10) === mobileTail));
    return toAgent && Math.abs(Number(row.duration_seconds ?? 0) - durationSeconds) <= PBX_DURATION_TOLERANCE_S + durationSeconds * 0.25;
  });
  for (const row of candidates) {
    const keys = [row.call_identity_id, row.unique_id].filter(Boolean) as string[];
    if (!keys.length) continue;
    const identity = row.call_identity_id ? `call_identity_id.eq.${row.call_identity_id}` : `linked_id.eq.${row.unique_id}`;
    const recordings = await supabaseJson<Array<{ id: string }>>(`/rest/v1/call_recordings?select=id&upload_status=eq.uploaded&size_bytes=gt.44&or=(${identity},unique_id.eq.${row.unique_id ?? ""})&limit=1`).catch(() => []);
    if (recordings.length) return true;
  }
  return false;
}

const EXISTS_WINDOW_MS = 120_000;

/**
 * True when this exact recording is already stored under a DIFFERENT record_key: the same phone recording uploaded by another
 * agent who used the same handset, or by this agent through the other route (call-log row vs file-only). Same size in bytes
 * plus a start time within two minutes. Checked before anything is written, so a duplicate never reaches the database.
 * Fails open (a lookup error means "not found") so a Supabase hiccup cannot block a real upload.
 */
export async function recordingAlreadyStored(recordKey: string, startedAtIso: string, sizeBytes: number) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 44) return false;
  const started = new Date(startedAtIso).getTime();
  const from = new Date(started - EXISTS_WINDOW_MS).toISOString();
  const to = new Date(started + EXISTS_WINDOW_MS).toISOString();
  const rows = await supabaseJson<Array<{ linked_id: string | null }>>(
    `/rest/v1/call_recordings?select=linked_id&upload_status=eq.uploaded&size_bytes=eq.${Math.round(sizeBytes)}&started_at=gte.${encodeURIComponent(from)}&started_at=lte.${encodeURIComponent(to)}&limit=5`,
  ).catch(() => []);
  return rows.some((row) => row.linked_id !== recordKey);
}

function isDuplicateError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /duplicate key|already exists|unique constraint/i.test(message);
}

function uploadState(body: any) {
  return body.recording_status === "failed" ? "failed" : "uploaded";
}

async function queueAnalytics(recordingId: string) {
  try {
    await enqueueRecording(recordingId);
    return true;
  } catch {
    return false;
  }
}

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const agent = await authenticatedAgent(req, { allowDeviceToken: true });
    const body = parseJsonBody(req);
    const externalId = String(body.external_id ?? "").trim();
    if (!externalId) throw new Error("external_id is required.");
    // Privacy gate: only calls involving an ELT number (or any call, on an admin-marked company phone) may be stored. Older app versions upload everything; this stops it here.
    if (Math.round(Number(body.duration_seconds) || 0) < MIN_CALL_SECONDS) {
      return res.status(200).json({ ok: true, recording: "ignored_short" });
    }
    // A call that comes with a recording from the recording folder is always stored; only log-only calls need an ELT number / company phone.
    const hasRecording = Boolean(body.recording && typeof body.recording === "object");
    if (!hasRecording && !mayStoreCall(agent, body.remote_number, await workNumberTails())) {
      return res.status(200).json({ ok: true, recording: "ignored_not_work" });
    }
    const startedAt = isoFromMillis(body.started_at_ms);
    const durationSeconds = Math.max(0, Math.round(Number(body.duration_seconds) || 0));
    const direction = directionFor(body.direction);
    const callerNumber = direction === "inbound" ? normalizeNumber(body.remote_number) : normalizeNumber(agent.mobile);
    const calledNumber = direction === "inbound" ? normalizeNumber(agent.mobile) : normalizeNumber(body.remote_number);
    const recordKey = mobileRecordKey(agent.id, externalId);
    const callerName = callerNameFor(body.remote_name, body.remote_number, body.recording?.filename, body.recording?.original_name);
    const endedAt = new Date(new Date(startedAt).getTime() + durationSeconds * 1000).toISOString();
    const answered = answeredFor({ call_type: body.call_type, duration_seconds: durationSeconds });
    const disposition = answered ? "ANSWERED" : "NO ANSWER";
    // Early rejection: if this recording is already stored (any agent, any route) say so before any row or signed URL is created.
    if (hasRecording && body.finalize_recording !== true && await recordingAlreadyStored(recordKey, startedAt, Number(body.recording?.size_bytes))) {
      return res.status(200).json({ ok: true, record_key: recordKey, recording: "exists" });
    }
    if (answered && body.finalize_recording !== true && await pbxAlreadyHasCall(agent, startedAt, durationSeconds)) {
      return res.status(200).json({ ok: true, record_key: recordKey, recording: "skipped_pbx" });
    }
    const existingRecordings = await supabaseJson<Array<{ id: string; upload_status?: string; filename?: string; storage_path?: string }>>(`/rest/v1/call_recordings?linked_id=eq.${encodeURIComponent(recordKey)}&select=id,upload_status,filename,storage_path&limit=1`);
    const existing = existingRecordings[0];

    if (existing?.upload_status === "uploaded" && body.finalize_recording !== true) {
      return res.status(200).json({ ok: true, record_key: recordKey, recording: "uploaded", analytics_queued: await queueAnalytics(existing.id) });
    }

    const cdr = {
      record_key: recordKey,
      started_at: startedAt,
      answered_at: answered ? startedAt : null,
      ended_at: endedAt,
      duration_seconds: durationSeconds,
      billable_seconds: answered ? durationSeconds : 0,
      disposition,
      caller_name: callerName,
      caller_number: callerNumber,
      called_number: calledNumber,
      context: "mobile-import",
      channel: "Mobile handset",
      destination_channel: null,
      last_app: "MobileImport",
      last_data: direction,
      unique_id: recordKey,
      linked_id: recordKey,
      sequence_number: "mobile",
      account_code: agent.account_code ?? null,
      direction,
      did_e164: null,
      source_name: agent.lead_source || "Mobile handset",
      agent_name: agent.full_name,
      agent_number: normalizeNumber(agent.mobile),
      extension: null,
      outbound_did: null,
      destination: calledNumber,
      recording_file: existing?.filename ?? null,
      raw_fields: { source: "android", external_id: externalId, call_type: body.call_type ?? null, original_filename: typeof body.recording?.original_name === "string" ? body.recording.original_name.slice(0, 200) : null },
    };
    await supabaseJson("/rest/v1/telephony_cdr_records?on_conflict=record_key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(cdr),
    });

    const recordingMeta = body.recording && typeof body.recording === "object" ? body.recording : null;
    const filename = safeFilename(String(recordingMeta?.filename ?? existing?.filename ?? `mobile_${externalId}.m4a`));
    if (!recordingMeta && !existing?.storage_path) return res.status(200).json({ ok: true, record_key: recordKey, recording: "not_provided" });

    const storagePath = existing?.storage_path ?? mobileStoragePath(agent.id, recordKey, filename);
    const recordingId = existing?.id ?? randomUUID();
    const contentType = recordingContentType(filename, typeof recordingMeta?.content_type === "string" ? recordingMeta.content_type : null);
    const now = new Date().toISOString();
    const recordingPayload = {
      linked_id: recordKey,
      unique_id: recordKey,
      filename,
      caller_name: callerName,
      caller_number: callerNumber,
      called_did: calledNumber,
      source_name: agent.lead_source || "Mobile handset",
      agent_name: agent.full_name,
      agent_number: normalizeNumber(agent.mobile),
      started_at: startedAt,
      answered_at: answered ? startedAt : null,
      ended_at: endedAt,
      duration_seconds: durationSeconds,
      billable_seconds: answered ? durationSeconds : 0,
      storage_bucket: "call-recordings",
      storage_path: storagePath,
      size_bytes: Number(recordingMeta?.size_bytes) || null,
      content_type: contentType,
      upload_status: body.finalize_recording === true ? uploadState(body) : "pending",
      upload_error: body.finalize_recording === true && body.recording_status === "failed" ? String(body.upload_error ?? "Upload failed").slice(0, 500) : null,
      uploaded_at: body.finalize_recording === true && body.recording_status !== "failed" ? now : null,
      call_status: answered ? "ANSWERED" : "NO ANSWER",
      disposition,
      direction,
      updated_at: now,
    };
    if (existing?.filename) {
      await supabaseJson(`/rest/v1/call_recordings?id=eq.${encodeURIComponent(existing.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(recordingPayload),
      });
    } else {
      try {
        await supabaseJson("/rest/v1/call_recordings", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ id: recordingId, created_at: now, ...recordingPayload }),
        });
      } catch (error) {
        // A parallel run (or a retry after a lost response) already inserted it: that is "exists", not a failure.
        if (isDuplicateError(error)) return res.status(200).json({ ok: true, record_key: recordKey, recording: "exists" });
        throw error;
      }
    }

    if (body.finalize_recording === true) {
      await supabaseJson(`/rest/v1/telephony_cdr_records?record_key=eq.${encodeURIComponent(recordKey)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ recording_file: filename }),
      });
      return res.status(200).json({ ok: true, record_key: recordKey, recording: uploadState(body), analytics_queued: uploadState(body) === "uploaded" ? await queueAnalytics(recordingId) : false });
    }

    const upload = await createSignedUploadUrl("call-recordings", storagePath);
    return res.status(200).json({ ok: true, record_key: recordKey, recording: "ready", upload, filename, content_type: contentType });
  } catch (error) {
    const status = Number((error as any)?.statusCode) || 400;
    return res.status(status).json({ error: error instanceof Error ? error.message : "Mobile import failed." });
  }
}
