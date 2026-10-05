import { randomUUID } from "node:crypto";
import { enqueueRecording } from "../analytics/_lib/callAnalytics.js";
import { authenticatedAgent, createSignedUploadUrl, mobileRecordKey, mobileStoragePath, parseJsonBody, recordingContentType, safeFilename, setCors, supabaseJson } from "./_lib.js";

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
    const agent = await authenticatedAgent(req);
    const body = parseJsonBody(req);
    const externalId = String(body.external_id ?? "").trim();
    if (!externalId) throw new Error("external_id is required.");
    const startedAt = isoFromMillis(body.started_at_ms);
    const durationSeconds = Math.max(0, Math.round(Number(body.duration_seconds) || 0));
    const direction = directionFor(body.direction);
    const callerNumber = direction === "inbound" ? normalizeNumber(body.remote_number) : normalizeNumber(agent.mobile);
    const calledNumber = direction === "inbound" ? normalizeNumber(agent.mobile) : normalizeNumber(body.remote_number);
    const recordKey = mobileRecordKey(agent.id, externalId);
    const endedAt = new Date(new Date(startedAt).getTime() + durationSeconds * 1000).toISOString();
    const answered = answeredFor({ call_type: body.call_type, duration_seconds: durationSeconds });
    const disposition = answered ? "ANSWERED" : "NO ANSWER";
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
      caller_name: typeof body.remote_name === "string" && body.remote_name.trim() ? body.remote_name.trim().slice(0, 160) : null,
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
      account_code: null,
      direction,
      did_e164: null,
      source_name: "Mobile handset",
      agent_name: agent.full_name,
      agent_number: normalizeNumber(agent.mobile),
      extension: null,
      outbound_did: null,
      destination: calledNumber,
      recording_file: existing?.filename ?? null,
      raw_fields: { source: "android", external_id: externalId, call_type: body.call_type ?? null },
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
      caller_number: callerNumber,
      called_did: calledNumber,
      source_name: "Mobile handset",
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
      await supabaseJson("/rest/v1/call_recordings", {
      method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ id: recordingId, created_at: now, ...recordingPayload }),
      });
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
