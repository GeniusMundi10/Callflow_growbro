import { describe, expect, it } from "vitest";
import type { CompanyRole, ModuleKey } from "../contracts/core";
import type { User } from "../types";
import { MINUTES_ANALYST, canManage, noCallsYet, reassignTargets, visibleCalls } from "./operations";
import type { LiveAgent, LiveCall, LiveRoute } from "./telephony";

const user = (role: CompanyRole, modules: ModuleKey[] = [], team: string | null = null) =>
  ({ workspace: { role, modules, team, agent_id: role === "manager" ? "m" : null } }) as unknown as User;

describe("canManage", () => {
  it("is owners and admins only", () => {
    expect((["owner", "admin", "manager", "agent"] as const).map((role) => canManage(user(role)))).toEqual([true, true, false, false]);
    expect(canManage(null)).toBe(false);
  });
});

describe("noCallsYet", () => {
  const phone = (id: string, sync_all_calls: boolean) => ({ id, sync_all_calls }) as LiveAgent;
  const agent = { workspace: { role: "agent", agent_id: "a" } } as unknown as User;
  it("says who has to switch syncing on, until one phone or line can sync", () => {
    expect(noCallsYet(user("owner"), [], [phone("a", false)])).toContain("turn on Company phone");
    expect(noCallsYet(user("manager"), [], [])).toContain("Ask your administrator");
    expect(noCallsYet(agent, [], [phone("a", false), phone("b", true)])).toContain("Ask your administrator"); // only another phone syncs
    for (const ready of [noCallsYet(user("owner"), [], [phone("a", true)]), noCallsYet(user("owner"), [{} as LiveRoute], []), noCallsYet(user("owner"), undefined, undefined)]) expect(ready).toContain("someone signs in");
    expect(noCallsYet(agent, [], [phone("a", true)])).toContain("you sign in");
  });
});

describe("reassignTargets", () => {
  const agent = (id: string, team: string, active = true) => ({ id, team, active }) as LiveAgent;
  const agents = [agent("m", "sales"), agent("a", "sales"), agent("off", "sales", false), agent("o", "ops")];
  const ids = (list: LiveAgent[] | null) => list?.map((a) => a.id) ?? null;

  it("gives owners and admins every active person, and agents nobody", () => {
    expect(ids(reassignTargets(user("admin"), agents, "o"))).toEqual(["m", "a", "o"]);
    expect(reassignTargets(user("agent"), agents, null)).toBeNull();
  });
  it("keeps a manager inside their team, both the old owner and the new one", () => {
    expect(ids(reassignTargets(user("manager", [], "sales"), agents, null))).toEqual(["m", "a"]);
    expect(ids(reassignTargets(user("manager", [], "sales"), agents, "off"))).toEqual(["m", "a"]); // their own person, switched off
    expect(reassignTargets(user("manager", [], "sales"), agents, "o")).toBeNull();
    expect(ids(reassignTargets(user("manager"), agents, null))).toEqual(["m", "a"]); // team taken from their own entry
  });
});

describe("visibleCalls", () => {
  const call = (analyzed_by: string | null, analysis_status = "completed") => ({ analysis: { analyzed_by, analysis_status } }) as unknown as LiveCall;
  const shown = (modules: ModuleKey[], calls: LiveCall[]) => visibleCalls(calls, user("owner", modules)).map((c) => !!c.analysis);
  const calls = [call("CallingFlow"), call(MINUTES_ANALYST), call(null, "processing")];

  it("shows only the analysis the plan includes", () => {
    expect(shown(["ai_insights", "minutes"], calls)).toEqual([true, true, true]);
    expect(shown(["minutes"], calls)).toEqual([false, true, true]);
    expect(shown(["ai_insights"], calls)).toEqual([true, false, true]);
    expect(shown(["crm"], calls)).toEqual([false, false, false]); // no "analysing" that would never finish
  });
});
