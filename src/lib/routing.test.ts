import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeWebsiteNumber, replacePrimaryAgent } from "./routing";
import { createRoutingChangeRequest, priorityTargetsQuery, routingStatusQuery, updateRouteWebsiteNumber, type LiveRoute, type LiveAgent } from "./telephony";
import { queryClient } from "./liveData";
vi.mock("./auth", () => ({ SUPABASE_URL: "https://project.test", SUPABASE_KEY: "public", accessTokenForData: async () => "token" }));
const targets = [{ agent_id: "old", ring_seconds: 20, enabled: true }, { agent_id: "new", ring_seconds: 15, enabled: true }, { agent_id: "third", ring_seconds: 30, enabled: true }];
afterEach(() => vi.unstubAllGlobals());
describe("routing reassignment", () => {
  it("promotes an existing fallback without duplicating it", () => { expect(replacePrimaryAgent("new", targets)).toEqual([{ agent_id: "new", ring_seconds: 20, enabled: true }, targets[2]]); });
  it("replaces only the previous primary and retains fallback order", () => { expect(replacePrimaryAgent("another", targets).map((x) => x.agent_id)).toEqual(["another", "new", "third"]); });
  it("supports a single new primary", () => { expect(replacePrimaryAgent("new", [])).toEqual([{ agent_id: "new", ring_seconds: 15, enabled: true }]); });
  it("uses validated priority RPC for changed primary, not stale DID browser identity", async () => {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url, options) => { calls.push({ url: String(url), body: options?.body ? JSON.parse(options.body) : null }); return new Response(JSON.stringify(String(url).includes("rpc/") ? { request_id: "request", target_count: 2 } : targets), { status: 200 }); }));
    await createRoutingChangeRequest({ id: "route", agent_id: "old", web_username: "do-not-share", delivery_mode: "web" } as LiveRoute, { id: "new", active: true } as LiveAgent);
    expect(calls[1].url).toContain("rpc/save_telephony_route_priority_targets"); expect(calls[1].body.p_targets.map((x: any) => x.agent_id)).toEqual(["new", "third"]); expect(JSON.stringify(calls[1].body)).not.toContain("do-not-share");
  });
});
describe("website number display mapping", () => {
  it.each(["9210000012", "+91 9210000012", "91-9210000012"])("normalizes %s", (value) => expect(normalizeWebsiteNumber(value)).toBe("+919210000012"));
  it("supports landlines and blanks", () => { expect(normalizeWebsiteNumber("1140000640")).toBe("+911140000640"); expect(normalizeWebsiteNumber("")).toBeNull(); });
  it("rejects malformed input", () => expect(() => normalizeWebsiteNumber("abcd9210000012")).toThrow());
  it("patches only display metadata, never forwarding or agent ownership", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify([{ id: "route" }])));vi.stubGlobal("fetch", fetcher);
    await updateRouteWebsiteNumber("route", "7669066813");expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ website_number: "+917669066813" });
  });
});
describe("batched routing reads", () => {
  afterEach(() => queryClient.clear());
  it("groups every priority target by route in one request", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify([{ route_id: "r1", agent_id: "a", priority: 1 }, { route_id: "r1", agent_id: "b", priority: 2 }, { route_id: "r2", agent_id: "c", priority: 1 }])));
    vi.stubGlobal("fetch", fetcher);
    const byRoute = await queryClient.fetchQuery(priorityTargetsQuery);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(byRoute.r1.map((target) => target.agent_id)).toEqual(["a", "b"]);
    expect(byRoute.r2.map((target) => target.agent_id)).toEqual(["c"]);
  });
  it("keeps only the newest request status per DID", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => new Response(JSON.stringify([{ did_e164: "+911", status: "pending" }, { did_e164: "+912", status: "applied" }, { did_e164: "+911", status: "failed" }]))));
    expect(await queryClient.fetchQuery(routingStatusQuery)).toEqual({ "+911": "pending", "+912": "applied" });
  });
});
