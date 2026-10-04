import { currentAccessToken } from "./auth";
import { isMobileCallSyncAvailable, mobileCallSync, type MobileCall, type MobileRecordingFile } from "./mobileCallSync";

const API_BASE = "https://callflow.eltcorporate.com";
const MATCH_WINDOW_MS = 15 * 60 * 1000;
const FAILED_CALLS_KEY = "salesflow.mobile.failedCallIds";
let activeSync: Promise<MobileSyncResult> | null = null;

export type MobileSyncStatus = {
  callLogGranted: boolean;
  recordingFolderSelected: boolean;
  folderName?: string;
};

export type MobileSyncResult = {
  imported: number;
  recordings: number;
  availableRecordings: number;
  failed: number;
  errors: string[];
};

function normalizedDigits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "").replace(/^0+/, "").replace(/^91/, "").slice(-10);
}

function likelyMatches(call: MobileCall, file: MobileRecordingFile) {
  const callTime = Number(call.started_at_ms);
  const fileTime = Number(file.modified_at_ms);
  if (!Number.isFinite(callTime) || !Number.isFinite(fileTime)) return false;
  return Math.abs(fileTime - callTime) <= MATCH_WINDOW_MS;
}

function phoneNumberAppearsInName(call: MobileCall, file: MobileRecordingFile) {
  const phone = normalizedDigits(call.remote_number);
  if (!phone) return false;
  return normalizedDigits(file.filename).includes(phone.slice(-7));
}

function hasRecordedConversation(call: MobileCall) {
  return call.call_type === "answered" && Number(call.duration_seconds) > 0;
}

function chooseRecording(call: MobileCall, files: MobileRecordingFile[], used: Set<string>) {
  const candidates = files.filter((file) => !used.has(file.uri) && (likelyMatches(call, file) || phoneNumberAppearsInName(call, file)));
  candidates.sort((left, right) => {
    const leftScore = (likelyMatches(call, left) ? 2 : 0) + (phoneNumberAppearsInName(call, left) ? 1 : 0);
    const rightScore = (likelyMatches(call, right) ? 2 : 0) + (phoneNumberAppearsInName(call, right) ? 1 : 0);
    return rightScore - leftScore || Math.abs(left.modified_at_ms - call.started_at_ms) - Math.abs(right.modified_at_ms - call.started_at_ms);
  });
  return candidates[0] ?? null;
}

function failedCallIds() {
  try {
    const value = JSON.parse(localStorage.getItem(FAILED_CALLS_KEY) ?? "[]");
    return new Set<string>(Array.isArray(value) ? value.map(String) : []);
  } catch {
    return new Set<string>();
  }
}

function saveFailedCallIds(ids: Set<string>) {
  localStorage.setItem(FAILED_CALLS_KEY, JSON.stringify([...ids].slice(-250)));
}

function base64ToBytes(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  const chunkSize = 1024 * 1024;
  for (let offset = 0; offset < binary.length; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, binary.length);
    for (let index = offset; index < end; index += 1) bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function postImport(token: string, call: MobileCall, body: Record<string, unknown>) {
  const response = await fetch(`${API_BASE}/api/mobile/import`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...call, ...body }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error || `Mobile sync request failed (${response.status}).`);
  return result as { record_key: string; recording: string; upload?: { signed_url: string; storage_path: string }; filename?: string; content_type?: string };
}

async function uploadWithRetry(uploadUrl: string, bytes: Uint8Array, contentType: string) {
  let lastError = "Recording upload failed.";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType, "x-upsert": "true", "cache-control": "3600" },
        body: bytes.buffer as ArrayBuffer,
      });
      if (response.ok) return;
      const detail = await response.text().catch(() => "");
      lastError = `Recording upload failed (${response.status}${detail ? `: ${detail.slice(0, 120)}` : ""}).`;
      if (response.status >= 400 && response.status < 500 && ![408, 409, 425, 429].includes(response.status)) break;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
    await new Promise((resolve) => window.setTimeout(resolve, attempt * 1000));
  }
  throw new Error(lastError);
}

async function importCall(call: MobileCall, recording: MobileRecordingFile | null) {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  if (!recording) return postImport(token, call, {});

  const file = await mobileCallSync.readRecordingFile({ uri: recording.uri, size_bytes: recording.size_bytes });
  const metadata = { filename: recording.filename, content_type: file.content_type || recording.content_type, size_bytes: recording.size_bytes };
  const prepared = await postImport(token, call, { recording: metadata });
  if (prepared.recording === "uploaded") return prepared;
  if (!prepared.upload?.signed_url) throw new Error("The server did not prepare a recording upload.");

  const bytes = base64ToBytes(file.base64);
  try {
    await uploadWithRetry(prepared.upload.signed_url, bytes, prepared.content_type || metadata.content_type);
  } catch (error) {
    await postImport(token, call, { recording: metadata, finalize_recording: true, recording_status: "failed", upload_error: error instanceof Error ? error.message : "Recording upload failed." }).catch(() => undefined);
    throw error;
  }
  return postImport(token, call, { recording: metadata, finalize_recording: true, recording_status: "uploaded" });
}

export async function getMobileSyncStatus(): Promise<MobileSyncStatus> {
  if (!isMobileCallSyncAvailable()) return { callLogGranted: false, recordingFolderSelected: false };
  return mobileCallSync.getStatus();
}

export async function requestMobileCallPermissions() {
  if (!isMobileCallSyncAvailable()) throw new Error("Mobile sync is available in the Android app only.");
  return mobileCallSync.requestPermissions();
}

export async function chooseMobileRecordingFolder() {
  if (!isMobileCallSyncAvailable()) throw new Error("Mobile sync is available in the Android app only.");
  return mobileCallSync.pickRecordingFolder();
}

export async function syncMobileCalls(onProgress?: (message: string) => void, sinceMs = 0): Promise<MobileSyncResult> {
  if (activeSync) return activeSync;
  activeSync = syncMobileCallsInternal(onProgress, sinceMs);
  try {
    return await activeSync;
  } finally {
    activeSync = null;
  }
}

async function syncMobileCallsInternal(onProgress?: (message: string) => void, sinceMs = 0): Promise<MobileSyncResult> {
  if (!isMobileCallSyncAvailable()) throw new Error("Mobile sync is available in the Android app only.");
  const [{ calls }, { files }] = await Promise.all([mobileCallSync.getCallLog({ limit: 500 }), mobileCallSync.listRecordingFiles({ limit: 500 })]);
  const failedIds = failedCallIds();
  const candidateCalls = sinceMs > 0 ? calls.filter((call) => call.started_at_ms >= sinceMs - MATCH_WINDOW_MS || failedIds.has(call.external_id)) : calls;
  const used = new Set<string>();
  let imported = 0;
  let recordings = 0;
  const errors: string[] = [];

  for (const [index, call] of candidateCalls.entries()) {
    const recording = hasRecordedConversation(call) ? chooseRecording(call, files, used) : null;
    if (recording) used.add(recording.uri);
    onProgress?.(`Syncing ${index + 1} of ${candidateCalls.length}`);
    try {
      const result = await importCall(call, recording);
      imported += 1;
      failedIds.delete(call.external_id);
      if (result.recording === "uploaded") recordings += 1;
    } catch (error) {
      failedIds.add(call.external_id);
      errors.push(`${call.remote_name || call.remote_number || "Unknown call"}: ${error instanceof Error ? error.message : "Sync failed."}`);
      onProgress?.(`Saved ${index + 1} of ${candidateCalls.length}; will retry failed upload automatically.`);
    }
  }
  saveFailedCallIds(failedIds);
  return { imported, recordings, availableRecordings: files.length, failed: errors.length, errors };
}
