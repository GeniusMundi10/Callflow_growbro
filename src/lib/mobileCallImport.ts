import { currentAccessToken } from "./auth";
import { isMobileCallSyncAvailable, mobileCallSync, type MobileCall, type MobileRecordingFile } from "./mobileCallSync";

const API_BASE = "https://callflow.eltcorporate.com";
const MATCH_WINDOW_MS = 15 * 60 * 1000;

export type MobileSyncStatus = {
  callLogGranted: boolean;
  recordingFolderSelected: boolean;
  folderName?: string;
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

function chooseRecording(call: MobileCall, files: MobileRecordingFile[], used: Set<string>) {
  const candidates = files.filter((file) => !used.has(file.uri) && (likelyMatches(call, file) || phoneNumberAppearsInName(call, file)));
  candidates.sort((left, right) => {
    const leftScore = (likelyMatches(call, left) ? 2 : 0) + (phoneNumberAppearsInName(call, left) ? 1 : 0);
    const rightScore = (likelyMatches(call, right) ? 2 : 0) + (phoneNumberAppearsInName(call, right) ? 1 : 0);
    return rightScore - leftScore || Math.abs(right.modified_at_ms - call.started_at_ms) - Math.abs(left.modified_at_ms - call.started_at_ms);
  });
  return candidates[0] ?? null;
}

async function importCall(call: MobileCall, recording: MobileRecordingFile | null) {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  let recordingPayload: { filename: string; content_type: string; base64: string } | undefined;
  if (recording) {
    const file = await mobileCallSync.readRecordingFile({ uri: recording.uri, size_bytes: recording.size_bytes });
    recordingPayload = { filename: recording.filename, content_type: file.content_type || recording.content_type, base64: file.base64 };
  }
  const response = await fetch(`${API_BASE}/api/mobile/import`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...call, recording: recordingPayload }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || "Mobile call import failed.");
  return body as { record_key: string; recording: string };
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

export async function syncMobileCalls(onProgress?: (message: string) => void, sinceMs = 0) {
  if (!isMobileCallSyncAvailable()) throw new Error("Mobile sync is available in the Android app only.");
  const [{ calls }, { files }] = await Promise.all([mobileCallSync.getCallLog({ limit: 500 }), mobileCallSync.listRecordingFiles({ limit: 500 })]);
  const candidateCalls = sinceMs > 0 ? calls.filter((call) => call.started_at_ms >= sinceMs - MATCH_WINDOW_MS) : calls;
  const used = new Set<string>();
  let imported = 0;
  let recordings = 0;
  for (const call of candidateCalls) {
    const recording = call.call_type === "answered" ? chooseRecording(call, files, used) : null;
    if (recording) used.add(recording.uri);
    onProgress?.(`Syncing ${imported + 1} of ${candidateCalls.length}`);
    const result = await importCall(call, recording);
    imported += 1;
    if (result.recording === "uploaded") recordings += 1;
  }
  return { imported, recordings, availableRecordings: files.length };
}
