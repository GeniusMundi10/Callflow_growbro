import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import deviceToken from "./device-token.js";
import workNumbers from "./work-numbers.js";
import importCall from "./import.js";

process.env.CALLINGFLOW_SUPABASE_URL = "https://example.test";
process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key";

const AGENT = { id: "agent-1", full_name: "Test Agent", mobile: "+919999999999", email: "agent@example.test", sync_all_calls: false };
let agent = { ...AGENT };
let writes: string[] = [];

function res() {
  const out: { status: number; body: any; headers: Record<string, string> } = { status: 200, body: null, headers: {} };
  const r: any = {
    setHeader: (k: string, v: string) => { out.headers[k] = v; },
    status: (code: number) => { out.status = code; return r; },
    json: (body: any) => { out.body = body; return r; },
    end: () => r,
  };
  return { r, out };
}

beforeEach(() => {
  agent = { ...AGENT };
  writes = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init?: any) => {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.includes("/auth/v1/user")) return json({ email: agent.email });
    if (url.includes("/rest/v1/sales_agents")) return json([agent]);
    if (url.includes("/rest/v1/telephony_routes")) return json([{ did_e164: "+911144454647", website_number: "+919218182012" }]);
    if (init?.method && init.method !== "GET") { writes.push(`${init.method} ${url}`); return json({}); }
    return json([]); // PBX duplicate check, existing recordings
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function signedInDeviceToken() {
  const { r, out } = res();
  await deviceToken({ method: "POST", headers: { authorization: "Bearer user-jwt" } }, r);
  return out;
}

describe("mobile API handlers (mocked Supabase)", () => {
  it("issues a device token to a signed-in active agent", async () => {
    const out = await signedInDeviceToken();
    expect(out.status).toBe(200);
    expect(out.body.token).toMatch(/^dt\./);
    expect(out.body.expires_at).toBeGreaterThan(Date.now());
  });

  it("serves ELT numbers (last 10 digits) to a device token, with the company-phone flag", async () => {
    const { body } = await signedInDeviceToken();
    const { r, out } = res();
    await workNumbers({ method: "GET", headers: { authorization: `Bearer ${body.token}` } }, r);
    expect(out.status).toBe(200);
    expect(out.body.numbers).toEqual(expect.arrayContaining(["1144454647", "9218182012"]));
    expect(out.body.sync_all).toBe(false);
  });

  it("rejects a forged or missing token", async () => {
    const { r, out } = res();
    await workNumbers({ method: "GET", headers: { authorization: "Bearer dt.forged.token" } }, r);
    expect(out.status).toBe(401);
    const second = res();
    await workNumbers({ method: "GET", headers: {} }, second.r);
    expect(second.out.status).toBe(401);
  });

  it("a device token renews itself for the same agent (background roll-forward)", async () => {
    const { body } = await signedInDeviceToken();
    const { r, out } = res();
    await deviceToken({ method: "POST", headers: { authorization: `Bearer ${body.token}` } }, r);
    expect(out.status).toBe(200);
    expect(out.body.agent_id).toBe(body.agent_id);
    expect(out.body.expires_at).toBeGreaterThanOrEqual(body.expires_at);
  });

  const call = (number: string) => ({ method: "POST", headers: { authorization: "Bearer user-jwt" }, body: { external_id: "42", remote_number: number, started_at_ms: Date.now() - 600_000, duration_seconds: 30, direction: "incoming", call_type: "answered" } });

  it("import ignores calls shorter than 10 seconds, even on an ELT number", async () => {
    const short = call("+911144454647");
    short.body.duration_seconds = 9;
    const { r, out } = res();
    await importCall(short, r);
    expect(out.body.recording).toBe("ignored_short");
    expect(writes).toHaveLength(0);
    const missed = call("+911144454647");
    missed.body.duration_seconds = 0;
    missed.body.call_type = "missed";
    const second = res();
    await importCall(missed, second.r);
    expect(second.out.body.recording).toBe("ignored_short");
    expect(writes).toHaveLength(0);
  });

  it("import keeps a call of exactly 10 seconds", async () => {
    const edge = call("+911144454647");
    edge.body.duration_seconds = 10;
    const { r, out } = res();
    await importCall(edge, r);
    expect(out.body.recording).toBe("not_provided");
  });

  it("import ignores a personal call and stores nothing", async () => {
    const { r, out } = res();
    await importCall(call("+918888888888"), r);
    expect(out.body.recording).toBe("ignored_not_work");
    expect(writes).toHaveLength(0);
  });

  it("import stores a call on an ELT number", async () => {
    const { r, out } = res();
    await importCall(call("+911144454647"), r);
    expect(out.status).toBe(200);
    expect(out.body.recording).toBe("not_provided");
    expect(writes.some((w) => w.includes("telephony_cdr_records"))).toBe(true);
  });

  it("import stores any call once the agent is a company phone", async () => {
    agent.sync_all_calls = true;
    const { r, out } = res();
    await importCall(call("+918888888888"), r);
    expect(out.body.recording).toBe("not_provided");
    expect(writes.some((w) => w.includes("telephony_cdr_records"))).toBe(true);
  });

  it("import accepts the device token", async () => {
    const { body } = await signedInDeviceToken();
    const { r, out } = res();
    await importCall({ ...call("+911144454647"), headers: { authorization: `Bearer ${body.token}` } }, r);
    expect(out.status).toBe(200);
  });
});
