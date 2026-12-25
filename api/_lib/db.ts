// The only file that may read the service key. That key skips every database rule, so nothing outside this file can
// forget the company: companyDb() adds it to each read and write. api/_lib/guard.test.ts enforces this.

export class HttpError extends Error {
  constructor(public statusCode: number, message: string, public field?: string) { super(message); }
}

function config() {
  const url = (process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  if (!url || !key) throw new HttpError(503, "The server isn't set up yet.");
  return { url, key };
}

async function send(path: string, init: RequestInit = {}, token?: string): Promise<Response> {
  const { url, key } = config();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${token ?? key}`);
  if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(`${url}${path}`, { ...init, headers });
}

async function json<T>(response: Response): Promise<T> {
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    // Raised by our own functions (no code of their own): a sentence for people, with the wrong field as the hint.
    if (body?.code === "P0001") throw new HttpError(400, body.message, body.hint || undefined);
    // Any other database text can name tables and values: keep it for our logs, never for the caller.
    const error = new HttpError(502, "Something went wrong on our side. Try again.");
    throw Object.assign(error, { dbStatus: response.status, dbCode: body?.code as string | undefined, cause: body?.message ?? body?.msg });
  }
  return body as T;
}

/** True when a write failed because the row already exists. */
export const isDuplicate = (error: unknown) => (error as { dbCode?: string })?.dbCode === "23505";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Limits a REST path and body to one company. `path` is what follows /rest/v1/, e.g. "call_recordings?id=eq.x&select=*".
 * Exported for its test.
 */
export function scoped(companyId: string, path: string, init: RequestInit = {}): { path: string; init: RequestInit } {
  if (!UUID.test(companyId)) throw new Error("companyDb needs a company id");
  // "#" ends an address: everything after it, a filter included, is never sent. An unescaped value is a bug in the caller.
  if (/[#\s\x00-\x1f]/.test(path)) throw new Error("companyDb: escape values with encodeURIComponent");
  const [table, query = ""] = path.split(/\?(.*)/s);
  // Functions take their company as an argument, so a filter would not hold them: use rpc().
  if (!/^[a-z_]+$/.test(table)) throw new Error(`companyDb can't open "${table}"`);
  const params = query.split("&").filter(Boolean);
  if (params.some((param) => decodeURIComponent(param.split("=")[0]) === "company_id")) throw new Error("companyDb sets company_id itself");
  // plans(subscriptions(...)) would come back to the other companies on the same plan; the filter only holds the outer table.
  if (params.some((param) => /^select=.*\([^()]*\(/.test(decodeURIComponent(param)))) throw new Error("companyDb: join one level at a time");
  const method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  if (body !== undefined && body !== null) {
    const stamp = (row: object) => {
      const given = (row as { company_id?: unknown }).company_id;
      if (given !== undefined && given !== companyId) throw new Error("A row names another company");
      return { ...row, company_id: companyId };
    };
    const parsed = JSON.parse(String(body)) as object | object[];
    body = JSON.stringify(Array.isArray(parsed) ? parsed.map(stamp) : stamp(parsed));
  }
  const conflict = params.findIndex((param) => param.startsWith("on_conflict="));
  // Without a named key an upsert matches on the row id alone, which could overwrite another company's row.
  if (conflict < 0 && /merge-duplicates/.test(new Headers(init.headers).get("Prefer") ?? "")) throw new Error("An upsert needs on_conflict");
  if (conflict >= 0) params[conflict] = `on_conflict=company_id,${params[conflict].slice("on_conflict=".length)}`;
  if (method !== "POST") params.unshift(`company_id=eq.${companyId}`);
  return { path: params.length ? `${table}?${params.join("&")}` : table, init: { ...init, body } };
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function companyDb(companyId: string) {
  if (!UUID.test(companyId)) throw new Error("companyDb needs a company id");
  const own = (path: string) => {
    if (!path.startsWith(`${companyId}/`) || path.split("/").includes("..")) throw new Error("That file belongs to another company");
    return encodePath(path);
  };
  return {
    companyId,
    /** Read or write one company's rows. Same path syntax as the REST API; returns the parsed answer (null for 204). */
    async query<T = Record<string, unknown>[]>(path: string, init?: RequestInit): Promise<T> {
      const limited = scoped(companyId, path, init);
      return json<T>(await send(`/rest/v1/${limited.path}`, limited.init));
    },
    /** The company's own row, e.g. company("name,status,upload_all_calls"). It has no company_id, so query() can't reach it. */
    async company<T = Record<string, unknown>>(select: string): Promise<T> {
      const [row] = await json<T[]>(await send(`/rest/v1/companies?id=eq.${companyId}&select=${encodeURIComponent(select)}`));
      if (!row) throw new HttpError(403, "This company's account no longer exists.");
      return row;
    },
    /** A server-only database function whose first argument is p_company. */
    async rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
      return json<T>(await send(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify({ ...args, p_company: companyId }) }));
    },
    /** Files live under "<company id>/...". */
    async signUpload(bucket: string, path: string): Promise<string> {
      const { url } = await json<{ url: string }>(await send(`/storage/v1/object/upload/sign/${bucket}/${own(path)}`, { method: "POST", body: "{}", headers: { "x-upsert": "true" } }));
      return `${config().url}/storage/v1${url}`;
    },
    async signDownload(bucket: string, path: string, seconds = 900): Promise<string> {
      const { signedURL } = await json<{ signedURL: string }>(await send(`/storage/v1/object/sign/${bucket}/${own(path)}`, { method: "POST", body: JSON.stringify({ expiresIn: seconds }) }));
      return `${config().url}/storage/v1${signedURL}`;
    },
    download: (bucket: string, path: string, init?: RequestInit) => send(`/storage/v1/object/${bucket}/${own(path)}`, init),
    upload: async (bucket: string, path: string, body: Uint8Array, contentType: string) =>
      json(await send(`/storage/v1/object/${bucket}/${own(path)}`, { method: "POST", body: body as BodyInit, headers: { "Content-Type": contentType, "x-upsert": "true" } })),
  };
}
export type CompanyDb = ReturnType<typeof companyDb>;

/**
 * The whole database, every company. Only for code that has to find out which company it is dealing with (sign-in, a phone's
 * token, a payment webhook, the job picker) and for the GrowBro console. guard.test.ts lists the files that may import it.
 */
export const systemDb = {
  async query<T = Record<string, unknown>[]>(path: string, init?: RequestInit): Promise<T> {
    return json<T>(await send(`/rest/v1/${path}`, init));
  },
  async rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return json<T>(await send(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(args) }));
  },
  /** Supabase Auth admin calls, e.g. auth("admin/users/<id>", { method: "DELETE" }). */
  async auth<T>(path: string, init?: RequestInit): Promise<T> {
    return json<T>(await send(`/auth/v1/${path}`, init));
  },
  /** Who does this login belong to? null when the token is not valid. */
  async userOf(token: string): Promise<{ id: string; email: string } | null> {
    const response = await send("/auth/v1/user", {}, token);
    if (response.status >= 500) throw new HttpError(502, "Sign-in can't be checked right now. Try again.");
    if (!response.ok) return null;
    const user = await response.json() as { id?: string; email?: string };
    return user.id && user.email ? { id: user.id, email: user.email.toLowerCase() } : null;
  },
};
