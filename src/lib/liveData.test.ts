import { afterEach, describe, expect, it, vi } from "vitest";
import { cached, queryClient } from "./liveData";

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
