import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  getSetupStatus: vi.fn(async () => ({ agentId: "agent-1", tokenSaved: true })),
  saveSyncConfig: vi.fn(async () => ({})),
  clearSyncConfig: vi.fn(async () => ({})),
  startBackgroundSync: vi.fn(async () => ({})),
}));
vi.mock("./mobileCallSync", () => ({ mobileCallSync: phone, isMobileCallSyncAvailable: () => true }));
vi.mock("./auth", () => ({ currentAccessToken: () => "session", ensureFreshSession: async () => undefined }));

import { ensureBackgroundSync, hasAgreed, recordAgreement, type CallPolicy } from "./mobileBackground";

const narrow: CallPolicy = { companyId: "company-a", company: "Alpha", allCalls: false };
const wide: CallPolicy = { ...narrow, allCalls: true };
let serverSyncAll = false;

beforeEach(() => {
  vi.clearAllMocks();
  serverSyncAll = false;
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("work-numbers")
    ? { company_id: "company-a", company: "Alpha", sync_all: serverSyncAll }
    : { token: "dt.x", expires_at: Date.now() + 1000, agent_id: "agent-1" }))));
});

describe("agreement to call sync", () => {
  it("is asked again when the company widens the setting, changes, or another person signs in", () => {
    expect(hasAgreed("agent-1", narrow)).toBe(false);
    recordAgreement("agent-1", narrow);
    expect(hasAgreed("agent-1", narrow)).toBe(true);
    expect(hasAgreed("agent-1", wide)).toBe(false);
    expect(hasAgreed("agent-1", { ...narrow, companyId: "company-b" })).toBe(false);
    expect(hasAgreed("agent-2", narrow)).toBe(false);
    recordAgreement("agent-1", wide);
    expect(hasAgreed("agent-1", narrow)).toBe(true);
  });

  it("sync stays off without it, and after the setting widens", async () => {
    await ensureBackgroundSync("agent-1", true);
    expect(phone.saveSyncConfig).not.toHaveBeenCalled();
    expect(phone.startBackgroundSync).not.toHaveBeenCalled();
    expect(phone.clearSyncConfig).toHaveBeenCalled();

    recordAgreement("agent-1", narrow);
    await ensureBackgroundSync("agent-1", true);
    expect(phone.saveSyncConfig).toHaveBeenCalledWith(expect.objectContaining({ agentId: "agent-1", agreedAllCalls: false }));

    vi.clearAllMocks();
    serverSyncAll = true;
    await ensureBackgroundSync("agent-1", true);
    expect(phone.saveSyncConfig).not.toHaveBeenCalled();
    expect(phone.clearSyncConfig).toHaveBeenCalled();
  });

  it("offline: carries on for someone who agreed, stops for someone who never did", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await ensureBackgroundSync("agent-1", true);
    expect(phone.startBackgroundSync).not.toHaveBeenCalled();
    expect(phone.clearSyncConfig).toHaveBeenCalled();

    vi.clearAllMocks();
    recordAgreement("agent-1", narrow);
    await ensureBackgroundSync("agent-1", true);
    expect(phone.startBackgroundSync).toHaveBeenCalled();
    expect(phone.clearSyncConfig).not.toHaveBeenCalled();
  });

  it("a connection lost right after agreeing is made good by the next try", async () => {
    phone.getSetupStatus.mockResolvedValue({ agentId: "agent-1", tokenSaved: false });
    recordAgreement("agent-1", narrow);
    const online = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await ensureBackgroundSync("agent-1", true);
    expect(phone.saveSyncConfig).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", online);
    await ensureBackgroundSync("agent-1");
    expect(phone.saveSyncConfig).toHaveBeenCalledWith(expect.objectContaining({ deviceToken: "dt.x", agentId: "agent-1" }));
    phone.getSetupStatus.mockResolvedValue({ agentId: "agent-1", tokenSaved: true });
  });
});
