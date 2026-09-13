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
  const rows = await supabaseFetch<LiveRecording[]>(
    "/rest/v1/call_recordings?select=*&order=started_at.desc.nullslast,created_at.desc&limit=500"
  );
  const routes = await fetchRoutes();
  return rows.map((row) => {
    if (row.caller_number && row.called_did && row.agent_name && row.agent_number && row.started_at) return row;
    const match = row.filename.match(/^inbound_(\d{8}-\d{6})_([^_]+)_([^_]+)_([^_]+)_([^_]+)_(.+)\.wav$/i);
    if (!match) return row;
    const [, stamp, caller, did, agent, destination] = match;
    let started = row.started_at;
    if (!started) {
      const year = Number(stamp.slice(0, 4));
      const month = Number(stamp.slice(4, 6)) - 1;
      const day = Number(stamp.slice(6, 8));
      const hour = Number(stamp.slice(9, 11));
      const minute = Number(stamp.slice(11, 13));
      const second = Number(stamp.slice(13, 15));
      started = new Date(Date.UTC(year, month, day, hour, minute, second)).toISOString();
    }
    const normalizedDid = row.called_did ?? `+91${did.replace(/^91/, "")}`;
    const route = routes.find((candidate) => candidate.did_e164 === normalizedDid);
    return { ...row, caller_number: row.caller_number ?? caller, called_did: normalizedDid, source_name: row.source_name ?? route?.source_name ?? null, agent_name: row.agent_name ?? route?.agent_name ?? agent, agent_number: row.agent_number ?? route?.agent_mobile ?? `+91${destination.replace(/^91/, "")}`, started_at: started };
  });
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
  return `${SUPABASE_URL}/storage/v1${signedPath}`;
}

export function formatPhone(value: string | null | undefined) {
  if (!value) return "—";
  if (value.startsWith("+")) return value;
  if (value.startsWith("91") && value.length === 12) return `+${value}`;
  return `+91 ${value}`;
}

export function formatDuration(seconds: number | null | undefined) {
  if (!seconds) return "—";
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}
