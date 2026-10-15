import { afterEach, describe, expect, it, vi } from "vitest";
import { cached, emitTopic, patchQuery, queryClient } from "./liveData";

afterEach(() => queryClient.clear());

describe("cached", () => {
  it("dedupes concurrent calls and serves fresh hits without refetching", async () => {
    const fetcher = vi.fn(async () => [1, 2, 3]);
    const [a, b] = await Promise.all([cached("k", fetcher), cached("k", fetcher)]);
    await cached("k", fetcher);
    expect(a).toEqual(b);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refetches after invalidation", async () => {
    const fetcher = vi.fn(async () => 1);
    await cached("k2", fetcher);
    await queryClient.invalidateQueries({ queryKey: ["k2"], refetchType: "none" });
    await cached("k2", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("patchQuery", () => {
  it("applies an optimistic update and restores the previous value on rollback", () => {
    queryClient.setQueryData(["agents"], [{ id: "a", active: true }]);
    const rollback = patchQuery<Array<{ id: string; active: boolean }>>(["agents"], (rows) => rows.map((row) => ({ ...row, active: false })));
    expect(queryClient.getQueryData(["agents"])).toEqual([{ id: "a", active: false }]);
    rollback();
    expect(queryClient.getQueryData(["agents"])).toEqual([{ id: "a", active: true }]);
  });
});

describe("emitTopic", () => {
  it("invalidates the queries mapped to the topic and leaves the others alone", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis); // emitTopic schedules with window.setTimeout
    queryClient.setQueryData(["routingStatus"], {});
    queryClient.setQueryData(["clients"], []);
    emitTopic("routing");
    await vi.advanceTimersByTimeAsync(5000); // past the topic coalesce window, well short of cache GC
    vi.useRealTimers();
    vi.unstubAllGlobals();
    expect(queryClient.getQueryState(["routingStatus"])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(["clients"])?.isInvalidated).toBe(false);
  });
});
