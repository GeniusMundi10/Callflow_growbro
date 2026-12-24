import { describe, expect, it } from "vitest";
import type { CompanyRole, ModuleKey } from "../contracts/core";
import type { User } from "../types";
import { NUMBERS_NEEDS, blockedBy } from "./access";
import { isHere, linksFor } from "./nav";

const user = (role: User["role"], company?: CompanyRole, modules: ModuleKey[] = ["ai_insights", "minutes", "crm", "browser_calling"]): User => ({
  id: "u", name: "Test", email: null, role, status: "active", presence: "offline", avatarColor: "",
  workspace: { platform: role === "platform", company: null, role: company ?? null, agent_id: null, full_name: "Test", team: null, modules },
});
const paths = (u: User) => linksFor(u).map((l) => l.to);

describe("menu", () => {
  it("hides switched-off modules", () => {
    expect(paths(user("admin", "owner", ["ai_insights"]))).toEqual(["/admin", "/admin/calls", "/admin/clients", "/admin/agents"]);
    expect(paths(user("sales_agent", "agent", []))).toEqual(["/agent", "/agent/calls", "/agent/contacts"]);
  });
  it("keeps routing from managers, and gives GrowBro staff only their own links", () => {
    expect(paths(user("admin", "manager"))).toEqual(["/admin", "/admin/calls", "/admin/pipeline", "/admin/today", "/admin/clients", "/admin/agents"]);
    expect(paths(user("platform")).every((to) => to.startsWith("/platform"))).toBe(true);
  });
});

describe("blockedBy", () => {
  it("opens billing for the owner only, and names the role before the module", () => {
    expect(blockedBy(user("admin", "owner"), { roles: ["owner"] })).toBeNull();
    expect(blockedBy(user("admin", "admin"), { roles: ["owner"] })).toBe("role");
    expect(blockedBy(user("admin", "manager", []), { roles: ["owner"], module: "crm" })).toBe("role");
    expect(blockedBy(user("admin", "owner", []), { module: "crm" })).toBe("module");
  });
});

describe("pages that the menu hides are closed too", () => {
  it("asks the same of /admin/numbers as of its menu item", () => {
    expect(blockedBy(user("admin", "agent"), NUMBERS_NEEDS)).toBe("role");
    expect(blockedBy(user("admin", "admin", ["crm"]), NUMBERS_NEEDS)).toBe("module");
    expect(blockedBy(user("admin", "owner"), NUMBERS_NEEDS)).toBeNull();
  });
  it("closes everything to someone without a workspace", () => {
    expect(blockedBy({ ...user("admin"), workspace: undefined as never }, {})).toBe("closed");
  });
});

describe("isHere", () => {
  const clients = linksFor(user("platform"))[0];
  it("keeps Clients lit on the new-client and client pages, and nowhere else", () => {
    expect(["/platform", "/platform/new", "/platform/clients/c1"].map((p) => isHere(clients, p))).toEqual([true, true, true]);
    expect(["/platform/plans", "/platform/health"].map((p) => isHere(clients, p))).toEqual([false, false]);
  });
});
