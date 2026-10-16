import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureFreshSession, isTransientStatus, peekStoredUser, resolveLoginIdentifier, restoreSession } from "./auth";
import { queryClient } from "./liveData";

const store = new Map<string, string>();
function stubStorage() {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
}

const USER = { id: "live-agent-1", name: "Agent", email: "agent@example.test", role: "sales_agent", status: "active", presence: "available", avatarColor: "#000" };
const authUser = { id: "u1", email: "agent@example.test" };

function seed(expiresInSeconds: number) {
  store.set("calldesk.auth.v1", JSON.stringify({ access_token: "old-access", refresh_token: "old-refresh", expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds, user: authUser }));
  store.set("calldesk.user.v1", JSON.stringify(USER));
}

let calls: string[] = [];
function mockFetch(handler: (url: string) => Response | Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(async (input: any) => { const url = String(input); calls.push(url); return handler(url); }));
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => { store.clear(); calls = []; stubStorage(); queryClient.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("staying signed in", () => {
  it("treats server trouble, throttling and billing limits as temporary", () => {
    for (const status of [500, 502, 503, 402, 408, 429]) expect(isTransientStatus(status)).toBe(true);
    for (const status of [400, 401, 403, 404]) expect(isTransientStatus(status)).toBe(false);
  });

  it("does NOT sign the person out when the server is down (503) during restore", async () => {
    seed(-100); // expired access token: must refresh
    mockFetch(() => json({ message: "unavailable" }, 503));
    const result = await restoreSession();
    expect(result?.user.email).toBe("agent@example.test"); // cached user kept
    expect(store.get("calldesk.auth.v1")).toBeTruthy();    // session NOT cleared
  });

  it("does NOT sign the person out on the 402 usage-limit response", async () => {
    seed(-100);
    mockFetch(() => json({ message: "restricted" }, 402));
    await restoreSession();
    expect(store.get("calldesk.auth.v1")).toBeTruthy();
  });

  it("signs out only when the refresh token is genuinely rejected", async () => {
    seed(-100);
    mockFetch(() => json({ message: "Invalid Refresh Token" }, 400));
    expect(await restoreSession()).toBeNull();
    expect(store.get("calldesk.auth.v1")).toBeUndefined();
  });

  it("shares one refresh between simultaneous callers (rotating tokens must not be used twice)", async () => {
    seed(-100);
    mockFetch((url) => url.includes("/token?grant_type=refresh_token")
      ? json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, user: authUser })
      : json([{ id: "1", full_name: "Agent", email: "agent@example.test", mobile: "1", active: true }]));
    await Promise.all([restoreSession(), restoreSession(), ensureFreshSession()]);
    expect(calls.filter((url) => url.includes("grant_type=refresh_token"))).toHaveLength(1);
    expect(JSON.parse(store.get("calldesk.auth.v1")!).refresh_token).toBe("new-refresh");
  });

  it("saves the new tokens even if loading the agent profile fails afterwards", async () => {
    seed(-100);
    mockFetch((url) => url.includes("/token?grant_type=refresh_token")
      ? json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, user: authUser })
      : json({ message: "down" }, 503));
    await restoreSession();
    // The old refresh token is used up; losing the new one would force a re-login.
    expect(JSON.parse(store.get("calldesk.auth.v1")!).refresh_token).toBe("new-refresh");
  });

  it("refreshes a login that is about to expire, and leaves a fresh one alone", async () => {
    seed(60); // one minute left
    mockFetch((url) => url.includes("/token?grant_type=refresh_token")
      ? json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, user: authUser })
      : json([{ id: "1", full_name: "Agent", email: "agent@example.test", mobile: "1", active: true }]));
    await ensureFreshSession();
    expect(calls.some((url) => url.includes("grant_type=refresh_token"))).toBe(true);
    calls = [];
    await ensureFreshSession(); // now ~1h left
    expect(calls).toHaveLength(0);
  });
});

describe("opening the app instantly", () => {
  it("returns the saved user at once, with no network", () => {
    seed(3600);
    mockFetch(() => { throw new Error("no network call allowed"); });
    expect(peekStoredUser()?.email).toBe("agent@example.test");
    expect(calls).toHaveLength(0);
  });

  it("returns nothing when there is no saved login, or the user copy is missing", () => {
    expect(peekStoredUser()).toBeNull();
    store.set("calldesk.auth.v1", JSON.stringify({ access_token: "a", refresh_token: "r", expires_at: 1, user: authUser }));
    expect(peekStoredUser()).toBeNull(); // session without a saved user: wait for the server
  });
});

describe("login by username", () => {
  it("passes an email straight through without any lookup", async () => {
    mockFetch(() => json(null));
    expect(await resolveLoginIdentifier("  Kunal@Eltcorporate.com ")).toBe("kunal@eltcorporate.com");
    expect(calls).toEqual([]);
  });

  it("resolves a username through the resolve_login_email RPC, and returns null when unknown", async () => {
    mockFetch(() => json("kunal@eltcorporate.com"));
    expect(await resolveLoginIdentifier(" Kunal ")).toBe("kunal@eltcorporate.com");
    expect(calls[0]).toContain("/rest/v1/rpc/resolve_login_email");
    mockFetch(() => json(null));
    expect(await resolveLoginIdentifier("nobody")).toBeNull();
  });
});
