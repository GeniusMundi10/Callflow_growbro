import { afterEach, beforeEach, expect, it, vi } from "vitest";
import handler from "./credentials.js";

const COMPANY = "aaaaaaaa-0000-4000-8000-000000000001", AGENT = "aaaaaaaa-0000-4000-8000-000000000002";
const calls: string[] = [];
let lines: { web_username: string }[] = [];
const ask = async (headers: Record<string, string>, body: unknown = { agent_name: "Asha" }) => {
  const res: any = { statusCode: 200, headersSent: false, setHeader() {}, status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { this.body = value; return this; } };
  await handler({ method: "POST", url: "/api/webrtc/credentials", headers, body }, res);
  return res;
};
beforeEach(() => {
  calls.length = 0; lines = [{ web_username: "asha_web" }, { web_username: "asha_web" }];
  for (const [key, value] of Object.entries({ SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "service", WEBRTC_ENDPOINT_PASSWORD: "test-only", WEBRTC_TURN_SERVERS: "turn:a.test, turn:b.test" })) vi.stubEnv(key, value);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    const answer = url.endsWith("/auth/v1/user") ? { id: AGENT, email: "asha@x.test" }
      : url.includes("/rpc/membership_of") ? [{ company_id: COMPANY, role: "agent", agent_id: AGENT, team: "sales", full_name: "Asha", can_write: true, status: "active" }] : lines;
    return new Response(JSON.stringify(answer));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("gives only the caller's own lines, inside their own company", async () => {
  const res = await ask({ authorization: "Bearer token" });
  expect(res.body).toMatchObject({ password: "test-only", usernames: ["asha_web"], turn_servers: ["turn:a.test", "turn:b.test"], office_turn_servers: [] });
  expect(calls[2]).toContain(`company_id=eq.${COMPANY}&agent_id=eq.${AGENT}`);
});
it("gives nothing without a login, for somebody else, or without a line", async () => {
  expect((await ask({})).statusCode).toBe(401);
  expect((await ask({ authorization: "Bearer token" }, { agent_name: "Bala" })).statusCode).toBe(403);
  lines = [];
  const none = await ask({ authorization: "Bearer token" });
  expect(none.statusCode).toBe(403);
  expect(JSON.stringify(none.body)).not.toContain("test-only");
});
