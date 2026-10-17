import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "./register.js";
const input = { full_name: "New Agent", email: "new.agent@eltcorporate.com", mobile: "9000000000", password: "test-password-only", username: "new.agent" };
function res() { return { statusCode: 200, payload: {} as any, headers: {} as Record<string, string>, setHeader(name: string, value: string) { this.headers[name] = value; }, status(code: number) { this.statusCode = code; return this; }, json(value: any) { this.payload = value; return this; }, end() { return this; } }; }
beforeEach(() => { vi.stubEnv("SUPABASE_URL", "https://fixture.supabase.co"); vi.stubEnv("SUPABASE_SECRET_KEY", "fixture-service"); vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("ELT account registration endpoint", () => {
  it("rejects outside-domain signup before contacting Supabase", async () => {
    const response = res(); await handler({ method: "POST", body: { ...input, email: "agent@gmail.com" }, headers: {} }, response);
    expect(response.statusCode).toBe(400); expect(fetch).not.toHaveBeenCalled();
  });
  it("supports native preflight but rejects other origins", async () => {
    const response = res(); await handler({ method: "OPTIONS", headers: { origin: "https://localhost" } }, response);
    expect(response.statusCode).toBe(204); expect(response.headers["Access-Control-Allow-Origin"]).toBe("https://localhost");
    const denied = res(); await handler({ method: "POST", body: input, headers: { origin: "https://evil.example" } }, denied); expect(denied.statusCode).toBe(403);
  });
  it("does not overwrite an existing agent or call owner", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify([{ id: "existing" }]), { status: 200 }));
    const response = res(); await handler({ method: "POST", body: input, headers: {} }, response);
    expect(response.statusCode).toBe(409); expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("uses verified signup and returns no auth token or password", async () => {
    vi.mocked(fetch).mockImplementation(async (url) => new Response(JSON.stringify(String(url).includes("/signup") ? { id: "auth-new", access_token: "never-return" } : String(url).includes("/rpc/username_available") ? true : []), { status: 200 }));
    const response = res(); await handler({ method: "POST", body: { ...input, role: "admin" }, headers: {} }, response);
    expect(response.statusCode).toBe(201); expect(response.payload.verification_required).toBe(true); expect(JSON.stringify(response.payload)).not.toContain("never-return");
    const options = vi.mocked(fetch).mock.calls[3][1]!; const body = JSON.parse(String(options.body));
    expect(body.data).toEqual({ full_name: input.full_name, mobile: input.mobile, team: "sales", username: input.username, callingflow_registration: "v1" });
    expect(body.email_confirm).toBeUndefined(); expect(body.data.role).toBeUndefined();
  });
  it("rejects a username that was taken since the picker checked", async () => {
    vi.mocked(fetch).mockImplementation(async (url) => new Response(JSON.stringify(String(url).includes("/rpc/username_available") ? false : []), { status: 200 }));
    const response = res(); await handler({ method: "POST", body: input, headers: {} }, response);
    expect(response.statusCode).toBe(409); expect(String(vi.mocked(fetch).mock.calls.at(-1)?.[0])).toContain("username_available");
  });
  it("preserves Supabase signup throttling", async () => {
    vi.mocked(fetch).mockImplementation(async (url) => new Response(JSON.stringify(String(url).includes("/rpc/username_available") ? true : []), { status: String(url).includes("/signup") ? 429 : 200 }));
    const response = res(); await handler({ method: "POST", body: input, headers: {} }, response); expect(response.statusCode).toBe(429);
  });
});
