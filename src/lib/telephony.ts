export interface LiveRecording {
  id: string;
  linked_id: string | null;
  filename: string;
  caller_number: string | null;
  called_did: string | null;
  source_name: string | null;
  agent_name: string | null;
  agent_number: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  storage_bucket: string;
  storage_path: string;
  size_bytes: number | null;
  upload_status: "pending" | "uploading" | "uploaded" | "failed";
  uploaded_at: string | null;
}

export interface LiveRoute {
  id: string;
  did_e164: string;
  source_name: string;
  agent_name: string;
  agent_mobile: string;
  route_type: string;
  record_call: boolean;
  enabled: boolean;
  server_sync_status: string;
  updated_at: string;
}

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ??
  "https://zdhhylubcwfycviccwdh.supabase.co";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
  "sb_publishable_cscXIe_uZzpQfGrnwlaiDg_tKcrVLiw";

function assertConfig() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error("Supabase is not configured.");
}

async function supabaseFetch<T>(path: string, init?: RequestInit): Promise<T> {
  assertConfig();
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_KEY!,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Supabase request failed (${response.status}): ${detail || response.statusText}`);
  }
  return response.json() as Promise<T>;
}

export async function fetchRecordings(): Promise<LiveRecording[]> {
  return supabaseFetch<LiveRecording[]>(
    "/rest/v1/call_recordings?select=*&order=started_at.desc.nullslast,created_at.desc&limit=500"
  );
}

export async function fetchRoutes(): Promise<LiveRoute[]> {
  return supabaseFetch<LiveRoute[]>(
    "/rest/v1/telephony_routes?select=*&order=did_e164.asc&limit=100"
  );
}

export async function createSignedRecordingUrl(storagePath: string, expiresIn = 900) {
  assertConfig();
  const result = await supabaseFetch<Array<{ signedURL: string }>>(
    "/storage/v1/object/sign/call-recordings",
    {
      method: "POST",
      body: JSON.stringify({ paths: [storagePath], expiresIn }),
    }
  );
  const signedPath = result[0]?.signedURL;
  if (!signedPath) throw new Error("Supabase did not return a signed playback URL");
  return `${SUPABASE_URL}${signedPath}`;
}

export function formatPhone(value: string | null | undefined) {
  if (!value) return "—";
  return value.startsWith("+") ? value : `+91 ${value}`;
}

export function formatDuration(seconds: number | null | undefined) {
  if (!seconds) return "—";
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}
