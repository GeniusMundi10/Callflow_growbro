// Minimal service-role PostgREST client for the CallFlow server functions.
// Uses the same environment variables as api/analytics.

type AnyRecord = Record<string, any>;

export function supabaseConfig() {
  const url = process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("CallFlow Supabase server secrets are not configured");
  return { url: url.replace(/\/$/, ""), key };
}

export async function sb<T = AnyRecord[]>(path: string, init: RequestInit & { prefer?: string } = {}): Promise<T> {
  const { url, key } = supabaseConfig();
  const { prefer, ...rest } = init;
  const response = await fetch(`${url}${path}`, {
    ...rest,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...(rest.headers || {}),
    },
  });
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${(await response.text()).slice(0, 400)}`);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const q = encodeURIComponent;

export async function rpc<T = unknown>(name: string, args: AnyRecord = {}): Promise<T> {
  return sb<T>(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
}

export async function patch(table: string, filter: string, values: AnyRecord) {
  return sb(`/rest/v1/${table}?${filter}`, { method: "PATCH", body: JSON.stringify(values), prefer: "return=minimal" });
}

export async function insert(table: string, values: AnyRecord | AnyRecord[], prefer = "return=minimal") {
  return sb(`/rest/v1/${table}`, { method: "POST", body: JSON.stringify(values), prefer });
}

/** Creates a short-lived signed download URL for a private storage object. */
export async function signedStorageUrl(bucket: string, path: string, expiresIn = 600) {
  const { url } = supabaseConfig();
  const encoded = path.split("/").map((part) => encodeURIComponent(part)).join("/");
  const result = await sb<{ signedURL?: string; signedUrl?: string }>(`/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encoded}`, {
    method: "POST",
    body: JSON.stringify({ expiresIn }),
  });
  const signed = result?.signedURL || result?.signedUrl;
  if (!signed) throw new Error("Storage did not return a signed URL");
  return signed.startsWith("http") ? signed : `${url}/storage/v1${signed.startsWith("/") ? "" : "/"}${signed}`;
}
