import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "./delete.js";

const COMPANY = "11111111-1111-4111-8111-111111111111";
let role = "agent";
let authDelete = 200;
let changes: Array<{ method: string; url: string; body: any }> = [];

beforeEach(() => {
  role = "agent"; authDelete = 200; changes = [];
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-service-key");
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.endsWith("/auth/v1/user")) return json({ id: "u1", email: "a@x.test" });
    if (url.includes("/rpc/membership_of")) return json([{ company_id: COMPANY, role, agent_id: role === "admin" ? null : "agent-1", status: "active", can_write: true }]);
    if (!init.method || init.method === "GET") return json([{ device_token_version: 4 }]);
    changes.push({ method: init.method, url, body: init.body ? JSON.parse(init.body) : null });
    return url.includes("/auth/v1/admin/") ? json({}, authDelete) : json(null);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function run(token: string | null = "session-token", body: unknown = { confirm: "DELETE" }) {
  const out = { status: 0, body: null as any };
  const res: any = { setHeader: () => undefined, status: (code: number) => { out.status = code; return res; }, json: (value: unknown) => { out.body = value; return res; }, end: () => res };
  await handler({ method: "POST", url: "/api/account/delete", headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
  return out;
}

describe("account deletion endpoint", () => {
  it("rejects a missing session", async () => {
    expect((await run(null)).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("requires the DELETE confirmation", async () => {
    expect((await run("session-token", {})).status).toBe(400);
    expect(changes).toEqual([]);
  });
  it("refuses the company's owner", async () => {
    role = "owner";
    const out = await run();
    expect(out.status).toBe(403);
    expect(out.body.error).toBe("You own this company's account. Ask GrowBro to hand it over first.");
    expect(changes).toEqual([]);
  });
  it("switches the agent off, revokes phones, records it, then deletes the sign-in", async () => {
    expect((await run()).status).toBe(200);
    expect(changes.map((change) => change.method)).toEqual(["PATCH", "POST", "DELETE"]);
    expect(changes[0].url).toContain(`/sales_agents?company_id=eq.${COMPANY}&id=eq.agent-1`);
    expect(changes[0].body).toMatchObject({ active: false, device_token_version: 5 });
    expect(changes[1].body).toMatchObject({ company_id: COMPANY, actor_user_id: "u1", action: "account.delete" });
    expect(changes[2].url).toContain("/auth/v1/admin/users/u1");
  });
  it("lets an admin without an agent row delete only the sign-in", async () => {
    role = "admin";
    expect((await run()).status).toBe(200);
    expect(changes.map((change) => change.method)).toEqual(["POST", "DELETE"]);
  });
  it("lets them in to try again when the sign-in couldn't be deleted; their phone stays signed out", async () => {
    authDelete = 500;
    const out = await run();
    expect(out.status).toBeGreaterThanOrEqual(500);
    expect(out.body.ok).toBeUndefined();
    expect(changes.at(-1)).toMatchObject({ method: "PATCH", body: { active: true } });
    expect(changes.at(-1)!.body).not.toHaveProperty("device_token_version");
  });
});
