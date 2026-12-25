import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the app sends to the database when it changes people and settings.
vi.mock("./auth", () => ({ SUPABASE_URL: "https://project.test", SUPABASE_KEY: "public", accessTokenForData: async () => "token" }));
const { renameAgent, setAgentCallPreference, updateAgent } = await import("./telephony");

const fetch = vi.fn();
const sent = () => { const [url, init] = fetch.mock.calls[0] as [string, RequestInit]; return { url, method: init.method, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> }; };
const answer = (rows: unknown, status = 200) => fetch.mockResolvedValue(new Response(status === 204 ? null : JSON.stringify(rows), { status }));

beforeEach(() => vi.stubGlobal("fetch", fetch));
afterEach(() => { fetch.mockReset(); vi.unstubAllGlobals(); });

describe("renameAgent", () => {
  it("asks the database function and nothing else", async () => {
    answer(null, 204);
    await renameAgent("a1", "Asha Demo");
    expect(sent()).toMatchObject({ url: "https://project.test/rest/v1/rpc/rename_agent", method: "POST", body: { p_agent_id: "a1", p_name: "Asha Demo" } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("passes on the database's own sentence", async () => {
    answer({ code: "P0001", message: "Somebody else is already called Asha Demo." }, 400);
    await expect(renameAgent("a1", "Asha Demo")).rejects.toThrow("Somebody else is already called Asha Demo.");
  });
});

describe("setAgentCallPreference", () => {
  it("upserts on the company and name", async () => {
    answer([{ agent_name: "Asha Demo", web_only: true }]);
    await setAgentCallPreference("Asha Demo", true);
    expect(sent().url).toBe("https://project.test/rest/v1/agent_call_preferences?on_conflict=company_id,agent_name");
    expect(sent().body).toEqual({ agent_name: "Asha Demo", web_only: true });
    expect(sent().headers.Prefer).toContain("resolution=merge-duplicates");
  });
});

describe("updateAgent", () => {
  it("says so when the database changed nothing", async () => {
    answer([{ id: "a1" }]);
    await updateAgent("a1", { active: false });
    expect(sent().body).toEqual({ active: false });
    fetch.mockClear();
    answer([]);
    await expect(updateAgent("a1", { active: false })).rejects.toThrow("wasn't saved");
  });
});
