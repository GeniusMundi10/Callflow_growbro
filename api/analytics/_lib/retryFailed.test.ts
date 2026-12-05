import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failedRecordingIdsSince, istDayStart, requeueFailed } from "./callAnalytics.js";

process.env.CALLINGFLOW_SUPABASE_URL = "https://example.test";
process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key";
process.env.OPENAI_API_KEY = "fixture-openai-key";

describe("istDayStart", () => {
  it("is midnight India time, i.e. 18:30 UTC the evening before", () => {
    expect(istDayStart(Date.parse("2026-10-26T10:00:00Z"))).toBe("2026-10-25T18:30:00.000Z"); // 15:30 IST, same IST day
    expect(istDayStart(Date.parse("2026-10-26T19:00:00Z"))).toBe("2026-10-26T18:30:00.000Z"); // 00:30 IST next day
  });
});

describe("failed calls of the day", () => {
  let calls: string[] = [];
  beforeEach(() => {
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/rest/v1/call_recordings")) return json([{ id: "r1" }, { id: "r2" }, { id: "r3" }]);
      if (url.includes("analysis_status=eq.failed") && init?.method === "PATCH") return json([{ recording_id: "r1" }, { recording_id: "r3" }]);
      if (url.includes("analysis_status=eq.failed")) return json([{ recording_id: "r1" }, { recording_id: "r3" }]);
      return json(null);
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("finds only today's failed analyses", async () => {
    expect(await failedRecordingIdsSince("2026-10-25T18:30:00.000Z")).toEqual(["r1", "r3"]);
    expect(calls[0]).toContain("started_at=gte.2026-10-25T18%3A30%3A00.000Z");
  });

  it("resets the failed rows, queues each one and wakes the workers once", async () => {
    expect(await requeueFailed(["r1", "r3"])).toBe(2);
    expect(calls.filter((call) => call.startsWith("PATCH"))).toHaveLength(1);
    expect(calls.filter((call) => call.includes("analysis_queue_enqueue"))).toHaveLength(2);
    expect(calls.filter((call) => call.includes("analysis_wake_workers"))).toHaveLength(1);
  });

  it("does nothing when no failed row was found to reset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { status: 200 })));
    expect(await requeueFailed(["r9"])).toBe(0);
  });
});
