// Test helper: an in-memory stand-in for CompanyDb. Every path goes through the real scoped(), so a path the real one
// refuses fails here too, and rows of two companies share one store so a missing company filter shows.
import { scoped, type CompanyDb } from "../../_lib/db.js";

type Row = Record<string, any>;
export type Store = Record<string, Row[]>;

export const COMPANY_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const COMPANY_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const test = (actual: unknown, filter: string): boolean => {
  if (filter === "is.null") return actual == null;
  if (filter === "not.is.null") return actual != null;
  const [op, ...rest] = filter.split(".");
  const value = rest.join(".");
  if (op === "eq") return String(actual) === value;
  if (op === "neq") return String(actual) !== value;
  if (op === "in") return value.slice(1, -1).split(",").includes(String(actual));
  if (op === "lt") return String(actual ?? "") < value;
  if (op === "gte") return String(actual ?? "") >= value;
  throw new Error(`fakeDb: unknown filter ${filter}`);
};

export function fakeDb(companyId: string, store: Store, rpcs: Record<string, (args: Row) => unknown> = {}) {
  const calls: string[] = [];
  const db: CompanyDb = {
    companyId,
    async query<T = Row[]>(path: string, init: RequestInit = {}): Promise<T> {
      const limited = scoped(companyId, path, init);
      const method = (limited.init.method ?? "GET").toUpperCase();
      calls.push(`${method} ${limited.path}`);
      const url = new URL(limited.path, "http://fake/");
      const table = url.pathname.slice(1);
      const rows = (store[table] ??= []);
      const found = () => rows.filter((row) => [...url.searchParams].every(([key, filter]) => {
        if (["select", "order", "limit", "on_conflict"].includes(key)) return true;
        const [column, jsonKey] = key.split("->>");
        return test(jsonKey ? row[column]?.[jsonKey] : row[column], filter);
      }));
      const prefer = new Headers(limited.init.headers).get("Prefer") ?? "";
      const body = limited.init.body ? JSON.parse(String(limited.init.body)) : null;
      let out: Row[];
      if (method === "GET") out = found().slice(0, Number(url.searchParams.get("limit") ?? Infinity));
      else if (method === "PATCH") { out = found(); out.forEach((row) => Object.assign(row, body)); }
      else if (method === "DELETE") { out = found(); store[table] = rows.filter((row) => !out.includes(row)); }
      else {
        const keys = url.searchParams.get("on_conflict")?.split(",");
        out = (Array.isArray(body) ? body : [body]).flatMap((given: Row) => {
          const same = keys && rows.find((row) => keys.every((key) => row[key] === given[key]));
          if (same && /ignore-duplicates/.test(prefer)) return [];
          if (same) return [Object.assign(same, given)];
          rows.push({ ...given });
          return [rows[rows.length - 1]];
        });
      }
      return structuredClone(out) as T;
    },
    async company<T = Row>() {
      return structuredClone(store.companies.find((row) => row.id === companyId)) as T;
    },
    async rpc<T>(name: string, args: Row = {}) {
      calls.push(`RPC ${name}`);
      if (rpcs[name]) return rpcs[name](args) as T;
      if (name === "company_entitlements") { const company = store.companies.find((row) => row.id === companyId); return { ai_open: company?.ai_open ?? true, modules: company?.modules ?? ["ai_insights", "minutes"] } as T; }
      throw new Error(`fakeDb: no function ${name}`);
    },
    signUpload: async () => "",
    signDownload: async () => "",
    download: async (_bucket: string, path: string) => {
      if (!path.startsWith(`${companyId}/`)) throw new Error("That file belongs to another company");
      calls.push(`DOWNLOAD ${path}`);
      return new Response(new Uint8Array(1000));
    },
    upload: async () => null,
  };
  return Object.assign(db, { calls });
}
