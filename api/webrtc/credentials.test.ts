import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "./credentials";

function responseMock() {
  const body: Record<string, unknown> = {};
  const headers = new Map<string, string>();
  return {
    body,
    headers,
    statusCode: 0,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string) {
      headers.set(name, value);
    },
    json(value: Record<string, unknown>) {
      Object.assign(body, value);
      return this;
    },
  };
}

describe("WebRTC credentials endpoint", () => {
  beforeEach(() => {
    expect(process.env.WEBRTC_ENDPOINT_PASSWORD).toBeTruthy();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "test-service-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          { web_username: "ETL_Corb_1", agent_name: "Jatin", enabled: true },
        ],
      }),
    );
  });

  it("uses the configured backend credential and returns only assigned WebRTC usernames", async () => {
    const res = responseMock();
    await handler(
      { method: "POST", body: { agent_name: "Jatin" } },
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.password).toBe(process.env.WEBRTC_ENDPOINT_PASSWORD);
    expect(res.body.usernames).toEqual(["ETL_Corb_1"]);
    expect(res.body.turn_username).toBe("callingflow");
    expect(res.body.turn_servers).toEqual([
      "turn:telephone.eltcorporate.com:3478?transport=udp",
      "turn:telephone.eltcorporate.com:3478?transport=tcp",
    ]);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });
});
