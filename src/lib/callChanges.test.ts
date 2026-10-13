import { describe, expect, it } from "vitest";
import { applyCallChanges, type LiveCall } from "./telephony";

const call = (id: string, startedAt: string, recordingId?: string, extra: Partial<LiveCall> = {}) =>
  ({ id, started_at: startedAt, created_at: startedAt, recording: recordingId ? { id: recordingId } : null, disposition: "NO ANSWER", ...extra }) as unknown as LiveCall;

describe("applyCallChanges", () => {
  it("replaces only the changed call and leaves the rest untouched", () => {
    const untouched = call("b", "2026-10-12T09:00:00Z");
    const current = [call("a", "2026-10-12T10:00:00Z"), untouched];
    const next = applyCallChanges(current, [call("a", "2026-10-12T10:00:00Z", undefined, { disposition: "ANSWERED" })]);
    expect(next.find((c) => c.id === "a")?.disposition).toBe("ANSWERED");
    expect(next.find((c) => c.id === "b")).toBe(untouched);
    expect(next).toHaveLength(2);
  });

  it("puts a new call first and drops the stale recording-only row it replaces", () => {
    const current = [call("rec-1", "2026-10-12T09:00:00Z", "rec-1"), call("old", "2026-10-11T09:00:00Z")];
    const next = applyCallChanges(current, [call("identity-1", "2026-10-12T09:00:00Z", "rec-1")]);
    expect(next.map((c) => c.id)).toEqual(["identity-1", "old"]);
  });
});
