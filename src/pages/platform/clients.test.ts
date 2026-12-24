import { describe, expect, it } from "vitest";
import type { CompanyRow } from "../../contracts/platform";
import { needsAttention, nextSort, sortClients } from "./clients";

const NOW = Date.parse("2026-12-22T10:00:00Z");
const row = (patch: Partial<CompanyRow>): CompanyRow => ({ id: "c", name: "Demo", status: "active", access_until: null, plan: { id: "p", name: "Growth" }, seats: 5, people: 3, minutes_used: 100, minutes_included: 2000, last_call_at: null, calls_7d: 0, steps_done: 5, steps_total: 5, created_at: "2026-01-01T00:00:00Z", timezone: "Asia/Kolkata", ...patch });

describe("needsAttention", () => {
  it("is quiet for a healthy client", () => { expect(needsAttention(row({}), NOW)).toBe(false); });
  it("catches each of the four reasons", () => {
    expect(needsAttention(row({ status: "past_due" }), NOW)).toBe(true);
    expect(needsAttention(row({ status: "trial", access_until: "2026-12-29T10:00:00Z" }), NOW)).toBe(true);
    expect(needsAttention(row({ status: "trial", access_until: "2026-12-30T10:00:00Z" }), NOW)).toBe(false);
    expect(needsAttention(row({ minutes_used: 2000 }), NOW)).toBe(true);
    expect(needsAttention(row({ steps_done: 4 }), NOW)).toBe(true);
  });
  it("leaves a closed client alone, and a client with no minutes and none used", () => {
    expect(needsAttention(row({ status: "cancelled", steps_done: 1 }), NOW)).toBe(false);
    expect(needsAttention(row({ minutes_used: 0, minutes_included: 0 }), NOW)).toBe(false);
  });
});

describe("sortClients", () => {
  const a = row({ id: "a", name: "alpha", last_call_at: "2026-12-20T00:00:00Z", access_until: null });
  const b = row({ id: "b", name: "Beta", last_call_at: "2026-12-21T00:00:00Z", access_until: "2026-12-30T00:00:00Z" });
  const c = row({ id: "c", name: "Gamma", last_call_at: null, access_until: "2026-12-25T00:00:00Z" });
  const ids = (sort: Parameters<typeof sortClients>[1]) => sortClients([c, a, b], sort).map((r) => r.id).join("");
  it("sorts by name ignoring case, by last call and by end date", () => {
    expect(ids({ key: "name", dir: "asc" })).toBe("abc");
    expect(ids({ key: "name", dir: "desc" })).toBe("cba");
    expect(ids({ key: "last", dir: "desc" })).toBe("bac");
    expect(ids({ key: "ends", dir: "asc" })).toBe("cba");
  });
  it("puts clients with nothing to sort by last, either way round", () => {
    expect(ids({ key: "last", dir: "asc" })).toBe("abc");
    expect(ids({ key: "ends", dir: "desc" })).toBe("bca");
  });
  it("starts each heading the useful way and flips on the next click", () => {
    expect(nextSort(null, "last")).toEqual({ key: "last", dir: "desc" });
    expect(nextSort({ key: "last", dir: "desc" }, "last")).toEqual({ key: "last", dir: "asc" });
    expect(nextSort({ key: "last", dir: "asc" }, "name")).toEqual({ key: "name", dir: "asc" });
  });
});
