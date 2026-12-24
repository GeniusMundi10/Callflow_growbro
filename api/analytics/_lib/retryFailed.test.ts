import { describe, expect, it } from "vitest";
import { failedRecordingIdsSince, istDayStart, requeueFailed } from "./callAnalytics.js";
import { COMPANY_A, COMPANY_B, fakeDb, type Store } from "./fakeDb.js";

describe("istDayStart", () => {
  it("is midnight India time, i.e. 18:30 UTC the evening before", () => {
    expect(istDayStart(Date.parse("2026-10-26T10:00:00Z"))).toBe("2026-10-25T18:30:00.000Z"); // 15:30 IST, same IST day
    expect(istDayStart(Date.parse("2026-10-26T19:00:00Z"))).toBe("2026-10-26T18:30:00.000Z"); // 00:30 IST next day
  });
});

describe("failed calls of the day", () => {
  const store = (): Store => {
    const call = (id: string, company_id = COMPANY_A, started_at = "2026-10-26T05:00:00Z") => ({ id, company_id, upload_status: "uploaded", started_at });
    const analysis = (recording_id: string, analysis_status: string, company_id = COMPANY_A) => ({ recording_id, analysis_status, company_id, consecutive_failures: 3 });
    return {
      call_recordings: [call("r1"), call("r2"), call("r3"), call("old", COMPANY_A, "2026-10-20T05:00:00Z"), call("b1", COMPANY_B)],
      telephony_call_analyses: [analysis("r1", "failed"), analysis("r2", "completed"), analysis("r3", "failed"), analysis("old", "failed"), analysis("b1", "failed", COMPANY_B)],
    };
  };

  it("finds only today's failed analyses of this company", async () => {
    expect(await failedRecordingIdsSince(fakeDb(COMPANY_A, store()), "2026-10-25T18:30:00.000Z")).toEqual(["r1", "r3"]);
  });

  it("resets the failed rows to pending with fresh tries, and no other company's", async () => {
    const data = store();
    expect(await requeueFailed(fakeDb(COMPANY_A, data), ["r1", "r3", "b1"])).toBe(2);
    expect(data.telephony_call_analyses.filter((row) => row.analysis_status === "pending").map((row) => [row.recording_id, row.consecutive_failures])).toEqual([["r1", 0], ["r3", 0]]);
  });

  it("does nothing when no failed row was found to reset", async () => {
    expect(await requeueFailed(fakeDb(COMPANY_A, store()), ["r9"])).toBe(0);
  });
});
