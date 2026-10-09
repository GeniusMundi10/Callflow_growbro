import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "./credentials.js";

function responseMock() {
  const headers = new Map<string, string>();
  return { body: {} as Record<string, unknown>, statusCode: 0, headers,
    status(code: number) { this.statusCode = code; return this; },
    setHeader(name: string, value: string) { headers.set(name, value); },
    json(value: Record<string, unknown>) { this.body = value; return this; },
  };
}

describe("WebRTC credentials endpoint", () => {
  beforeEach(() => {
    vi.stubEnv("WEBRTC_ENDPOINT_PASSWORD", "test-only-password");
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SECRET_KEY", "test-service-key");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ email: "jatin@example.com" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: "agent-1", full_name: "Jatin", mobile: "9000000000", email: "jatin@example.com" }] })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ web_username: "ETL_Corb_1" }] }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("requires a session before retrieving secrets", async () => {
    const res = responseMock(); await handler({ method: "POST", body: { agent_name: "Jatin" } }, res);
    expect(res.statusCode).toBe(401); expect(res.body.password).toBeUndefined(); expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects requests for another agent", async () => {
    const res = responseMock(); await handler({ method: "POST", headers: { authorization: "Bearer test-token" }, body: { agent_name: "Another agent" } }, res);
    expect(res.statusCode).toBe(403); expect(res.body.password).toBeUndefined();
  });
  it("returns direct-compatible TURN fallback only for the signed-in agent's route", async () => {
    const res = responseMock(); await handler({ method: "POST", headers: { authorization: "Bearer test-token" }, body: { agent_name: "Jatin" } }, res);
    expect(res.statusCode).toBe(200); expect(res.body.password).toBe("test-only-password"); expect(res.body.usernames).toEqual(["ETL_Corb_1"]);
    expect(res.body.turn_servers).toEqual(["turn:telephone.eltcorporate.com:3478?transport=udp", "turn:telephone.eltcorporate.com:3478?transport=tcp"]);
    expect(res.body.office_turn_servers).toEqual(["turn:192.168.0.103:3479?transport=udp", "turn:192.168.0.103:3479?transport=tcp"]);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(String(vi.mocked(fetch).mock.calls[2][0])).toContain("agent_id=eq.agent-1");
  });
});
