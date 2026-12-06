import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assignSharedPhoneAgent } from "./callAnalytics.js";

const recording = { id: "11111111-1111-4111-8111-111111111111", agent_name: "Phone4", linked_id: "mobile:abc:1", call_identity_id: "22222222-2222-4222-8222-222222222222" };
let calls: Array<{ method: string; url: string; body: any }>;
let matched: string | null;

beforeEach(() => {
  Object.assign(process.env, { CALLINGFLOW_SUPABASE_URL: "https://db.test", CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY: "k", OPENAI_API_KEY: "k" });
  calls = [];
  matched = "Deepak Prasad";
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = String(input);
    calls.push({ method: init.method ?? "GET", url, body: init.body ? JSON.parse(init.body) : null });
    return new Response(url.includes("/rpc/resolve_spoken_agent") ? JSON.stringify(matched) : "", { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("assignSharedPhoneAgent", () => {
  it("moves a shared-phone call to the matched agent, the recording last, only where the phone's name still stands", async () => {
    expect(await assignSharedPhoneAgent(recording, "Deepak")).toBe("Deepak Prasad");
    expect(calls[0].url).toContain("/rpc/resolve_spoken_agent");
    expect(calls[0].body).toEqual({ p: "Deepak" });
    const patches = calls.slice(1);
    expect(patches.map((call) => call.url.split("/rest/v1/")[1].split("?")[0])).toEqual(["telephony_cdr_records", "telephony_call_identities", "call_recordings"]);
    for (const patch of patches) {
      expect(patch.method).toBe("PATCH");
      expect(patch.body).toEqual({ agent_name: "Deepak Prasad" });
      expect(patch.url).toContain("agent_name=eq.Phone4");
    }
  });

  it("leaves the call alone when nobody is matched, no name was said, or a real person took it", async () => {
    matched = null;
    expect(await assignSharedPhoneAgent(recording, "Faraj Ahmad")).toBeNull();
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
    expect(await assignSharedPhoneAgent(recording, null)).toBeNull();
    expect(await assignSharedPhoneAgent(recording, "  ")).toBeNull();
    matched = "Deepak Prasad";
    expect(await assignSharedPhoneAgent({ ...recording, agent_name: "Saiansh Arora" }, "Deepak")).toBeNull();
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
  });

  it("stays on the phone, without throwing, when the database fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    expect(await assignSharedPhoneAgent(recording, "Deepak")).toBeNull();
  });
});
