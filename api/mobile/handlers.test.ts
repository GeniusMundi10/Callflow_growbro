import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import deviceToken from "./device-token.js";
import workNumbers from "./work-numbers.js";
import importCall from "./import.js";
import { issueDeviceToken, verifyDeviceToken } from "./_lib.js";

process.env.CALLINGFLOW_SUPABASE_URL = "https://example.test";
process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key";
process.env.CALLFLOW_SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};

/** A small stand-in for the database: applies the address's filters, so a missing company filter shows up. */
function matches(row: Row, params: URLSearchParams) {
  return [...params].every(([key, value]) => {
    if (["select", "limit", "on_conflict"].includes(key)) return true;
    if (key === "or") return value.slice(1, -1).split(",").some((part) => { const [column, , ...rest] = part.split("."); return String(row[column]) === rest.join("."); });
    if (value.startsWith("eq.")) return String(row[key]) === value.slice(3);
    if (value.startsWith("gt.")) return Number(row[key]) > Number(value.slice(3));
    if (value.startsWith("not.like.")) return !String(row[key]).startsWith(value.slice(9).replace("*", ""));
    return true;
  });
}

const seed = () => ({
  companies: [{ id: A, name: "Alpha", status: "active", upload_all_calls: false }, { id: B, name: "Beta", status: "active", upload_all_calls: false }],
  sales_agents: [
    { id: "agent-a", company_id: A, full_name: "Asha", mobile: "+919000000001", active: true, sync_all_calls: false, device_token_version: 1 },
    { id: "agent-b", company_id: B, full_name: "Bala", mobile: "+919000000002", active: true, sync_all_calls: false, device_token_version: 1 },
  ],
  company_members: [{ user_id: "jwt-a", company_id: A, agent_id: "agent-a", active: true }, { user_id: "jwt-b", company_id: B, agent_id: "agent-b", active: true }],
  telephony_routes: [{ company_id: A, did_e164: "+911140000647", website_number: "+919210000012" }, { company_id: B, did_e164: "+911155556666", website_number: null }],
  telephony_cdr_records: [] as Row[],
  call_recordings: [] as Row[],
});

beforeEach(() => {
  // The line list is cached for a minute per company: each test starts after it has expired.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 3_600_000);
  tables = seed();
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const who = String(new Headers(init.headers).get("Authorization")).slice("Bearer ".length);
    if (url.pathname === "/auth/v1/user") return who.startsWith("jwt-") ? json({ id: who, email: `${who}@x.test` }) : json({}, 401);
    if (url.pathname === "/rest/v1/rpc/membership_of") {
      const user = JSON.parse(init.body).p_user as string;
      const member = { "jwt-a": [A, "agent", "agent-a"], "jwt-b": [B, "agent", "agent-b"], "jwt-boss": [A, "admin", null] }[user];
      return json(member ? [{ company_id: member[0], role: member[1], agent_id: member[2], status: "active", can_write: true }] : []);
    }
    if (url.pathname.startsWith("/storage/v1/object/upload/sign/")) return json({ url: url.pathname.replace("/storage/v1", "") + "?token=t" });
    const table = url.pathname.replace("/rest/v1/", "");
    const rows = (tables[table] ??= []);
    if (!init.method || init.method === "GET") return json(rows.filter((row) => matches(row, url.searchParams)));
    const body = JSON.parse(init.body);
    if (init.method === "PATCH") { rows.filter((row) => matches(row, url.searchParams)).forEach((row) => Object.assign(row, body)); return json(null); }
    const keys = url.searchParams.get("on_conflict")?.split(",");
    const old = keys && rows.find((row) => keys.every((key) => row[key] === body[key]));
    if (old) Object.assign(old, body);
    else if (table === "call_recordings" && rows.some((row) => row.company_id === body.company_id && row.filename === body.filename)) return json({ code: "23505", message: "duplicate key" }, 409);
    else rows.push(body);
    return json(null);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function run(handler: (req: any, res: any) => unknown, method: string, token: string | null, body?: unknown) {
  const out = { status: 200, body: null as any };
  const res: any = {
    headersSent: false,
    setHeader: () => undefined,
    status: (code: number) => { out.status = code; return res; },
    json: (value: unknown) => { out.body = value; return res; },
    end: () => res,
  };
  await handler({ method, url: "/api/mobile/x", headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
  return out;
}

const tokenA = (version = 1) => issueDeviceToken("agent-a", A, version).token;
const LINE = "+911140000647";
const PERSONAL = "+918888888888";
const call = (number: string | null, extra: Row = {}) => ({ external_id: "42", remote_number: number, started_at_ms: Date.now() - 600_000, duration_seconds: 30, direction: "incoming", call_type: "answered", ...extra });
const recording = { filename: "20261026_150420_other_in_8888888888.m4a", size_bytes: 9000, content_type: "audio/mp4" };
const stored = () => tables.telephony_cdr_records.length + tables.call_recordings.length;

describe("device tokens", () => {
  it("are issued to a signed-in salesperson, naming their own company", async () => {
    const out = await run(deviceToken, "POST", "jwt-a");
    expect(out.status).toBe(200);
    expect(out.body.agent_id).toBe("agent-a");
    expect(verifyDeviceToken(out.body.token)).toEqual({ agentId: "agent-a", companyId: A, version: 1 });
  });

  it("are refused to a login with no agent", async () => {
    expect((await run(deviceToken, "POST", "jwt-boss")).status).toBe(403);
  });

  it("renew themselves", async () => {
    const out = await run(deviceToken, "POST", tokenA());
    expect(verifyDeviceToken(out.body.token)).toEqual({ agentId: "agent-a", companyId: A, version: 1 });
  });

  it("are refused when forged, missing, without a company, revoked, or naming another company", async () => {
    expect((await run(workNumbers, "GET", "dt.forged.token")).status).toBe(401);
    expect((await run(workNumbers, "GET", null)).status).toBe(401);
    expect((await run(workNumbers, "GET", tokenA(2))).status).toBe(401);
    // Company B's database has no agent-a, so nothing of it opens.
    expect((await run(workNumbers, "GET", issueDeviceToken("agent-a", B).token)).status).toBe(403);
  });

  it("stop with the login they came from, switched off or deleted", async () => {
    for (const members of [[{ ...tables.company_members[0], active: false }], []]) {
      tables.company_members = members;
      expect((await run(workNumbers, "GET", tokenA())).status).toBe(401);
      expect((await run(deviceToken, "POST", tokenA())).status).toBe(401);
    }
  });

  it("can't revoke; a signed-in DELETE revokes only your own", async () => {
    expect((await run(deviceToken, "DELETE", tokenA())).status).toBe(401);
    expect((await run(deviceToken, "DELETE", "jwt-a")).status).toBe(200);
    expect(tables.sales_agents.map((agent) => agent.device_token_version)).toEqual([2, 1]);
    expect((await run(workNumbers, "GET", tokenA())).status).toBe(401);
  });
});

describe("work-numbers", () => {
  it("serves only the company's own lines, with its name", async () => {
    const { body } = await run(workNumbers, "GET", tokenA());
    expect(body.numbers).toEqual(["1140000647", "9210000012"]);
    expect(body).toMatchObject({ sync_all: false, company_id: A, company: "Alpha" });
    expect((await run(workNumbers, "GET", "jwt-b")).body.numbers).toEqual(["1155556666"]);
  });

  it.each([["company phone", "sales_agents"], ["company setting", "companies"]])("sync_all is on with the %s", async (_, table) => {
    tables[table][0][table === "companies" ? "upload_all_calls" : "sync_all_calls"] = true;
    expect((await run(workNumbers, "GET", tokenA())).body.sync_all).toBe(true);
  });
});

describe("a paused company", () => {
  it.each(["suspended", "cancelled"])("gets 402 on every phone request when %s, and stores nothing", async (status) => {
    tables.companies[0].status = status;
    expect((await run(importCall, "POST", tokenA(), call(LINE))).status).toBe(402);
    expect((await run(workNumbers, "GET", tokenA())).status).toBe(402);
    expect((await run(deviceToken, "POST", tokenA())).status).toBe(402);
    expect(stored()).toBe(0);
    expect((await run(deviceToken, "DELETE", "jwt-a")).status).toBe(200);
  });
});

describe("which calls are stored", () => {
  const settings: Array<[string, () => void, string, boolean]> = [
    ["a company line", () => {}, LINE, true],
    ["another number", () => {}, PERSONAL, false],
    ["another company's line", () => {}, "+911155556666", false],
    ["another number on a company phone", () => { tables.sales_agents[0].sync_all_calls = true; }, PERSONAL, true],
    ["another number when the company stores every call", () => { tables.companies[0].upload_all_calls = true; }, PERSONAL, true],
  ];
  for (const [name, setUp, number, keep] of settings) {
    it.each([["without", undefined], ["with", recording]])(`${name}, %s a recording: ${keep ? "stored" : "ignored"}`, async (_, file) => {
      setUp();
      const out = await run(importCall, "POST", tokenA(), call(number, { recording: file }));
      expect(out.body.recording).toBe(keep ? (file ? "ready" : "not_provided") : "ignored_not_work");
      expect(stored() > 0).toBe(keep);
    });
  }

  it("ignores calls shorter than 10 seconds, keeps one of exactly 10", async () => {
    for (const duration_seconds of [0, 9]) expect((await run(importCall, "POST", tokenA(), call(LINE, { duration_seconds }))).body.recording).toBe("ignored_short");
    expect(stored()).toBe(0);
    expect((await run(importCall, "POST", tokenA(), call(LINE, { duration_seconds: 10 }))).body.recording).toBe("not_provided");
  });
});

describe("import", () => {
  it("writes the company, the agent and a file under the company's folder, then finalizes", async () => {
    const ready = await run(importCall, "POST", tokenA(), call(LINE, { recording }));
    expect(ready.body.upload.storage_path.startsWith(`${A}/mobile/agent-a/`)).toBe(true);
    expect(ready.body.upload.signed_url).toContain(`call-recordings/${A}/`);
    const done = await run(importCall, "POST", tokenA(), call(LINE, { recording, finalize_recording: true, recording_status: "uploaded" }));
    expect(done.body).toMatchObject({ recording: "uploaded", analytics_queued: true });
    expect(tables.call_recordings).toHaveLength(1);
    expect(tables.call_recordings[0]).toMatchObject({ company_id: A, agent_id: "agent-a", upload_status: "uploaded", filename: ready.body.filename });
    expect(tables.telephony_cdr_records[0]).toMatchObject({ company_id: A, agent_id: "agent-a", recording_file: ready.body.filename });
  });

  it("two agents with the same file name both upload", async () => {
    tables.sales_agents.push({ ...tables.sales_agents[0], id: "agent-a2", full_name: "Anu", mobile: "+919000000003" });
    tables.company_members.push({ user_id: "jwt-a2", company_id: A, agent_id: "agent-a2", active: true });
    expect((await run(importCall, "POST", tokenA(), call(LINE, { recording }))).body.recording).toBe("ready");
    const second = await run(importCall, "POST", issueDeviceToken("agent-a2", A).token, call(LINE, { recording: { ...recording, size_bytes: 9001 } }));
    expect(second.body.recording).toBe("ready");
    expect(new Set(tables.call_recordings.map((row) => row.filename)).size).toBe(2);
  });

  it("company B's agent can't touch company A's row or file, even with the same ids", async () => {
    await run(importCall, "POST", tokenA(), call(LINE, { recording }));
    const before = JSON.stringify([tables.telephony_cdr_records, tables.call_recordings]);
    tables.companies[1].upload_all_calls = true;
    const out = await run(importCall, "POST", "jwt-b", call(LINE, { recording, finalize_recording: true, recording_status: "failed", external_id: "42" }));
    expect(out.status).toBe(200);
    expect(JSON.stringify([tables.telephony_cdr_records.slice(0, 1), tables.call_recordings.slice(0, 1)])).toBe(before);
    for (const row of [...tables.telephony_cdr_records.slice(1), ...tables.call_recordings.slice(1)]) expect(row).toMatchObject({ company_id: B, agent_id: "agent-b" });
    expect(tables.call_recordings[1].storage_path.startsWith(`${B}/`)).toBe(true);
  });
});
