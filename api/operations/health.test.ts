import { describe, expect, it } from "vitest";
import handler from "./health.js";

type MockResponse = { statusCode?: number; body?: unknown; headers: Record<string, string>; setHeader: (name: string, value: string) => void; status: (code: number) => MockResponse; json: (body: unknown) => MockResponse };

function response(): MockResponse {
  const result: MockResponse = {
    headers: {},
    setHeader(name, value) { result.headers[name] = value; },
    status(code) { result.statusCode = code; return result; },
    json(body) { result.body = body; return result; },
  };
  return result;
}

describe("operations health endpoint", () => {
  it("rejects unsupported methods without reading production data", async () => {
    const res = response();
    await handler({ method: "POST", headers: {} }, res);
    expect(res.statusCode).toBe(405);
    expect(res.body).toEqual({ error: "Method not allowed" });
    expect(res.headers["Cache-Control"]).toBe("no-store");
  });

  it("requires an authenticated Admin session", async () => {
    const res = response();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: "Admin access required" });
  });
});
