import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import health from "../../operations/health.js";
import clientTags from "../client-tags.js";
import processPending from "../process-pending.js";
import retryFailed from "../retry-failed.js";
import retry from "../retry.js";
import tags from "../tags.js";
import { processRecording } from "./callAnalytics.js";
import { COMPANY_A, COMPANY_B, fakeDb } from "./fakeDb.js";

// The real requireMember and mayActFor run; only the database underneath is fake.
const world = vi.hoisted(() => ({ store: {} as Record<string, any[]>, jobs: [] as Array<Array<{ company_id: string; recording_id: string }>>, members: {} as Record<string, any> }));
vi.mock("../../_lib/db.js", async (original) => ({
  ...(await original<typeof import("../../_lib/db.js")>()),
  companyDb: (id: string) => fakeDb(id, world.store),
  systemDb: {
    userOf: async (token: string) => (world.members[token] ? { id: token, email: `${token}@x.test` } : null),
    rpc: async (name: string, args: any) => (name === "membership_of" ? [world.members[args.p_user]] : world.jobs.shift() ?? []),
  },
}));
vi.mock("./callAnalytics.js", async (original) => ({ ...(await original<typeof import("./callAnalytics.js")>()), processRecording: vi.fn() }));

const MINE = "11111111-1111-4111-8111-111111111111";
const TEAM = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const THEIRS = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  const person = (role: string, agent_id: string | null, team: string | null, extra = {}) => ({ role, agent_id, team, company_id: COMPANY_A, full_name: `The ${role}`, can_write: true, status: "active", ...extra });
  world.members = { owner: person("owner", null, null), admin: person("admin", null, null), manager: person("manager", "m", "sales"), agent: person("agent", "a", "sales"), paused: person("owner", null, null, { can_write: false }) };
  const recording = (id: string, agent_id: string, customer_key: string, company_id = COMPANY_A) => ({ id, company_id, agent_id, customer_key, upload_status: "uploaded", call_status: "ANSWERED", storage_path: `${company_id}/x.mp3`, size_bytes: 5000, started_at: new Date().toISOString() });
  const analysis = (recording_id: string, company_id = COMPANY_A) => ({ recording_id, company_id, analysis_status: "failed", consecutive_failures: 3, transcript: "hi", transcript_status: "completed", updated_at: "2000-01-01" });
  world.store = {
    companies: [{ id: COMPANY_A, name: "Acme" }],
    sales_agents: [{ id: "a", company_id: COMPANY_A, team: "sales", active: true }, { id: "b", company_id: COMPANY_A, team: "sales", active: true }, { id: "c", company_id: COMPANY_A, team: "hr", active: false }],
    call_recordings: [recording(MINE, "a", "9000000001"), recording(TEAM, "b", "9000000002"), recording(OTHER, "c", "9000000003"), recording(THEIRS, "z", "9000000004", COMPANY_B)],
    telephony_call_analyses: [analysis(MINE), analysis(TEAM), analysis(OTHER), analysis(THEIRS, COMPANY_B)],
    call_tag_defs: [{ company_id: COMPANY_A, dimension: "call_type", key: "new_enquiry", active: true }],
    pipeline_stages: [{ company_id: COMPANY_A, key: "quoted" }, { company_id: COMPANY_B, key: "theirs_only" }],
    telephony_cdr_records: [], telephony_routes: [{ company_id: COMPANY_B, enabled: true, server_sync_status: "failed" }],
  };
  world.jobs = [];
  vi.mocked(processRecording).mockReset().mockResolvedValue({ analysis_status: "completed", transcript_status: "completed" });
});
afterEach(() => vi.unstubAllEnvs());

async function call(handler: (req: any, res: any) => unknown, token: string, body?: unknown, method = "POST") {
  const res = { statusCode: 0, body: undefined as any, setHeader() {}, status(code: number) { res.statusCode = code; return res; }, json(value: unknown) { res.body = value; return res; } };
  await handler({ method, headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
  return res;
}
const statuses = async (handler: (req: any, res: any) => unknown, token: string, bodies: unknown[]) => {
  const got = [];
  for (const body of bodies) got.push((await call(handler, token, body)).statusCode);
  return got;
};
const ids = [MINE, TEAM, OTHER, THEIRS];

describe("who may press what", () => {
  it("retry: an agent their own calls, a manager their team's, owner and admin all; never another company's", async () => {
    const bodies = ids.map((recording_id) => ({ recording_id }));
    expect(await statuses(retry, "agent", bodies)).toEqual([200, 403, 403, 404]);
    expect(await statuses(retry, "manager", bodies)).toEqual([200, 200, 403, 404]);
    expect(await statuses(retry, "owner", bodies)).toEqual([200, 200, 200, 404]);
    expect(await statuses(retry, "paused", bodies.slice(0, 1))).toEqual([402]);
    expect(await statuses(retry, "", bodies.slice(0, 1))).toEqual([401]);
    expect(world.store.telephony_call_analyses[3]).toMatchObject({ consecutive_failures: 3 });
  });

  it("retranscribe: ignored for everybody but owner and admin", async () => {
    await call(retry, "agent", { recording_id: MINE, force: true, retranscribe: true });
    expect(world.store.telephony_call_analyses[0].transcript).toBe("hi");
    await call(retry, "admin", { recording_id: TEAM, force: true, retranscribe: true });
    expect(world.store.telephony_call_analyses[1].transcript).toBeNull();
  });

  it("reanalyze wipes nothing when AI is switched off", async () => {
    Object.assign(world.store.companies[0], { modules: [] });
    expect((await call(retry, "owner", { recording_id: MINE, force: true, retranscribe: true })).statusCode).toBe(409);
    expect(world.store.telephony_call_analyses[0].transcript).toBe("hi");
    expect(processRecording).not.toHaveBeenCalled();
  });

  it("nothing is analysed after the plan has ended", async () => {
    Object.assign(world.store.companies[0], { ai_open: false });
    const before = structuredClone(world.store.telephony_call_analyses);
    expect(await statuses(retry, "owner", [{ recording_id: MINE }, { recording_id: MINE, force: true, retranscribe: true }])).toEqual([402, 402]);
    expect((await call(retryFailed, "owner")).statusCode).toBe(402);
    expect(world.store.telephony_call_analyses).toEqual(before);
    expect(processRecording).not.toHaveBeenCalled();
  });

  it("a provider's own words are never shown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(processRecording).mockRejectedValue(new Error("ElevenLabs failed (401; invalid_api_key)"));
    const res = await call(retry, "owner", { recording_id: MINE });
    expect([res.statusCode, res.body.error]).toEqual([502, "This call couldn't be analysed just now. Try again in a few minutes."]);
    vi.restoreAllMocks();
  });

  it("retry-failed: owner and admin, their company only", async () => {
    for (const token of ["agent", "manager"]) expect((await call(retryFailed, token)).statusCode).toBe(403);
    expect((await call(retryFailed, "admin")).body).toEqual({ found: 3, queued: 3 });
    expect(world.store.telephony_call_analyses[3].analysis_status).toBe("failed");
  });

  it("tags: the same rule as retry, signed with the person's name", async () => {
    const bodies = ids.map((recording_id) => ({ recording_id, dimension: "call_type", tags: ["new_enquiry"] }));
    expect(await statuses(tags, "agent", bodies)).toEqual([200, 403, 403, 404]);
    expect(await statuses(tags, "manager", bodies)).toEqual([200, 200, 403, 404]);
    expect(new Set(world.store.call_tags.map((row) => `${row.company_id} ${row.set_by}`))).toEqual(new Set([`${COMPANY_A} The manager`]));
  });

  it("client-tags: somebody who called the customer, and only the company's own stages", async () => {
    const bodies = ["9000000001", "9000000002", "9000000003", "9000000004"].map((lead_key) => ({ lead_key, op: "set_stage", value: "quoted" }));
    expect(await statuses(clientTags, "agent", bodies)).toEqual([200, 403, 403, 403]);
    expect(await statuses(clientTags, "manager", bodies)).toEqual([200, 200, 403, 403]);
    expect(await statuses(clientTags, "admin", bodies)).toEqual([200, 200, 200, 200]);
    expect((await call(clientTags, "admin", { lead_key: "9000000001", op: "set_stage", value: "theirs_only" })).statusCode).toBe(400);
    // Handed over to somebody who hasn't called them yet.
    world.store.telephony_clients = [{ id: "c", company_id: COMPANY_A, phone_key: "9000000003", assigned_agent_id: "a" }, { id: "d", company_id: COMPANY_B, phone_key: "9000000004", assigned_agent_id: "a" }];
    expect(await statuses(clientTags, "agent", bodies.slice(2))).toEqual([200, 403]);
    expect(world.store.client_tag_overrides.every((row) => row.company_id === COMPANY_A && row.set_by.startsWith("The "))).toBe(true);
  });

  it("health: not for agents, and counts only the caller's company", async () => {
    expect((await call(health, "agent", undefined, "GET")).statusCode).toBe(403);
    const { body, statusCode } = await call(health, "manager", undefined, "GET");
    expect(statusCode).toBe(200);
    expect(body.analytics.failed).toBe(3);
    expect(body.routes.total).toBe(0);
    expect(body).not.toHaveProperty("identities");
  });
});

describe("the minute job", () => {
  it("needs CRON_SECRET: 503 without one, 401 with a wrong one", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(processPending, "")).statusCode).toBe(503);
    vi.stubEnv("CRON_SECRET", "cron");
    expect((await call(processPending, "owner")).statusCode).toBe(401);
    expect(processRecording).not.toHaveBeenCalled();
  });

  it("runs each job in its own company; one failure stops none; a call it already tried is not spun on", async () => {
    vi.stubEnv("CRON_SECRET", "cron");
    const job = (company_id: string, recording_id: string) => ({ company_id, recording_id });
    world.jobs = [[job(COMPANY_A, MINE), job(COMPANY_B, THEIRS)], [job(COMPANY_A, MINE), job(COMPANY_A, TEAM)], [job(COMPANY_A, MINE)]];
    vi.mocked(processRecording).mockImplementation(async (_db, id) => {
      if (id === MINE) throw new Error("broken");
      return { analysis_status: "completed" };
    });
    const res = await call(processPending, "cron", undefined, "GET");
    expect(res.body).toEqual({ processed: 3, results: expect.arrayContaining([{ recording_id: MINE, status: "failed" }, { recording_id: THEIRS, status: "completed" }, { recording_id: TEAM, status: "completed" }]) });
    expect(vi.mocked(processRecording).mock.calls.map(([db, id]) => [db.companyId, id])).toEqual([[COMPANY_A, MINE], [COMPANY_B, THEIRS], [COMPANY_A, TEAM]]);
  });
});
