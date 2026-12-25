import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LINK_SPENT, accessNotice, accessTokenForData, confirmSecondStep, ensureFreshSession, isTransientStatus, peekStoredUser, prepareSecondStep, redeemLink, restoreSession, setPasswordAndSignIn, signInWithPassword } from "./auth";
import { queryClient } from "./liveData";
import { supabaseFetch } from "./telephony";

const store = new Map<string, string>();
function stubStorage() {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
}

const company = { id: "c1", name: "Demo Dental Care", status: "active", access_until: null, upload_all_calls: false, timezone: "Asia/Kolkata" };
const CONTEXT = { platform: false, company, role: "agent", agent_id: "1", full_name: "Agent", team: "sales", modules: ["crm"] };
const STAFF = { platform: true, company: null, role: null, agent_id: null, full_name: "Staff", team: null, modules: [] };
const USER = { id: "live-agent-1", name: "Agent", email: "agent@example.test", role: "sales_agent", team: "sales", status: "active", presence: "available", avatarColor: "#000", workspace: CONTEXT };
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
      : json(CONTEXT));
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
      : json(CONTEXT));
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

describe("data requests carry the person's login, never just the public key", () => {
  const refreshed = { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, user: authUser };
  let sent: string[] = [];
  function mockData(answer: (token: string) => Response, refresh: () => Response = () => json(refreshed)) {
    sent = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init?: any) => {
      const url = String(input); calls.push(url);
      if (url.includes("/auth/v1/token")) return refresh();
      if (!url.includes("/rest/v1/telephony_routes")) return json(CONTEXT);
      const token = String(init?.headers?.Authorization).replace("Bearer ", "");
      sent.push(token);
      return answer(token);
    }));
  }
  const load = () => supabaseFetch("/rest/v1/telephony_routes?select=*");

  it("sends the session token", async () => {
    seed(3600); mockData(() => json([]));
    await load();
    expect(sent).toEqual(["old-access"]);
  });

  it("sends nothing at all when nobody is signed in", async () => {
    mockData(() => json([]));
    await expect(load()).rejects.toThrow("sign in again");
    expect(calls).toEqual([]);
  });

  it("refreshes an expired login once for simultaneous requests", async () => {
    seed(-100); mockData(() => json([]));
    await Promise.all([load(), load(), load()]);
    expect(sent).toEqual(["new-access", "new-access", "new-access"]);
    expect(calls.filter((url) => url.includes("grant_type=refresh_token"))).toHaveLength(1);
  });

  it("refreshes and retries once when the server refuses the token, then gives up", async () => {
    seed(3600); mockData((token) => token === "old-access" ? json({ message: "JWT expired" }, 401) : json([{ ok: true }]));
    expect(await load()).toEqual([{ ok: true }]);
    seed(3600); mockData(() => json({ message: "no" }, 401));
    await expect(load()).rejects.toThrow("401");
    expect(sent).toEqual(["old-access", "new-access"]);
  });

  it("reports server trouble as that, not as a lost login", async () => {
    seed(-100); mockData(() => json([]), () => json({ message: "unavailable" }, 503));
    await expect(accessTokenForData()).rejects.toMatchObject({ transient: true });
    expect(store.get("calldesk.auth.v1")).toBeTruthy();
  });
});

describe("who the person is", () => {
  const session = { access_token: "a.b.c", refresh_token: "r1", expires_in: 3600, user: authUser };
  const aal = (level: string) => `x.${btoa(JSON.stringify({ aal: level }))}.y`;
  const signIn = (context: unknown, token = session.access_token) => {
    mockFetch((url) => json(url.includes("/rpc/my_context") ? context : { ...session, access_token: token }));
    return signInWithPassword(" Agent@Example.test ", "password-1");
  };

  it("comes from my_context: an agent keeps the id the phone sync reads, everyone else their login id", async () => {
    expect((await signIn(CONTEXT)).user).toMatchObject({ id: "live-agent-1", role: "sales_agent", team: "sales", workspace: CONTEXT });
    for (const role of ["owner", "admin", "manager"]) expect((await signIn({ ...CONTEXT, role })).user).toMatchObject({ id: "u-u1", role: "admin" });
    expect(calls.every((url) => /\/auth\/v1\/|\/rpc\/my_context$/.test(url))).toBe(true); // no table look-ups
  });

  it("asks staff below two factors for the second step", async () => {
    expect((await signIn(STAFF, aal("aal1"))).user).toMatchObject({ role: "platform", needsSecondStep: true });
    expect((await signIn(STAFF, aal("aal2"))).user.needsSecondStep).toBeUndefined();
  });

  it("stores nothing for an account with no company", async () => {
    await expect(signIn(null)).rejects.toThrow("no access");
    expect(store.size).toBe(0);
    expect(calls.some((url) => url.includes("/auth/v1/logout"))).toBe(true);
  });

  it("signs out, and says why, when access is taken away", async () => {
    seed(3600);
    mockFetch((url) => json(url.includes("/rpc/my_context") ? null : authUser));
    expect(await restoreSession()).toBeNull();
    expect(store.size).toBe(0);
    expect(accessNotice()).toContain("no access");
  });

  it("keeps the saved person when the account can't be checked", async () => {
    seed(3600);
    mockFetch((url) => url.includes("/rpc/my_context") ? json({}, 500) : url.includes("/token") ? json({}, 503) : json(authUser));
    expect((await restoreSession())?.user.id).toBe("live-agent-1");
    expect(store.size).toBe(2);
  });

  it("drops what was cached as soon as the device holds somebody else", async () => {
    seed(3600);
    queryClient.setQueryData(["calls"], ["theirs"]);
    await signIn(CONTEXT); // the same person: kept
    expect(queryClient.getQueryData(["calls"])).toBeDefined();
    await signIn({ ...CONTEXT, company: { ...company, id: "c2" } });
    expect(queryClient.getQueryData(["calls"])).toBeUndefined();
  });

  it("never lets a late refresh bring back a session that has been replaced", async () => {
    seed(-100);
    const theirs = JSON.stringify({ access_token: "other", refresh_token: "other-refresh", expires_at: 9e9, user: { id: "u2", email: "other@example.test" } });
    mockFetch((url) => {
      if (url.includes("/token")) store.set("calldesk.auth.v1", theirs); // somebody else signed in while it was on its way
      return json(session);
    });
    await restoreSession();
    expect(store.get("calldesk.auth.v1")).toBe(theirs);
  });
});

describe("set-password link", () => {
  const session = { access_token: "a.b.c", refresh_token: "r1", expires_in: 3600, user: authUser };

  it("says a used link is used, but not when the server is only unreachable", async () => {
    mockFetch(() => json({ msg: "Token has expired or is invalid" }, 403));
    await expect(redeemLink("t1")).rejects.toThrow(LINK_SPENT);
    mockFetch(() => json({}, 503));
    await expect(redeemLink("t1")).rejects.toMatchObject({ transient: true });
  });

  it("stores the session only once the password is accepted", async () => {
    mockFetch(() => json({ msg: "Password is too weak", error_code: "weak_password" }, 422));
    await expect(setPasswordAndSignIn(session, "password-1")).rejects.toThrow("too weak");
    expect(store.size).toBe(0);
    mockFetch((url) => url.includes("/rpc/my_context") ? json(CONTEXT) : json({ error_code: "same_password" }, 422));
    expect((await setPasswordAndSignIn(session, "password-1")).user.role).toBe("sales_agent");
    expect(store.size).toBe(2);
  });
});

describe("second step", () => {
  it("signing out while the code is checked stays signed out", async () => {
    seed(3600);
    const verified = { access_token: "a.b.c", refresh_token: "r2", expires_in: 3600, user: authUser };
    let leave = true;
    mockFetch((url) => {
      if (url.includes("/challenge")) return json({ id: "ch" });
      if (url.includes("/verify")) return json(verified);
      if (leave) store.clear();
      return json(STAFF);
    });
    await expect(confirmSecondStep("f1", "123456")).rejects.toMatchObject({ transient: true });
    expect(store.size).toBe(0);
    seed(3600); leave = false;
    expect((await confirmSecondStep("f1", "123456")).user.name).toBe("Staff");
    expect(JSON.parse(store.get("calldesk.auth.v1")!).refresh_token).toBe("r2");
  });

  it("asks for the set-up authenticator, or replaces a half-finished one, once for two callers", async () => {
    seed(3600);
    mockFetch(() => json({ factors: [{ id: "f1", factor_type: "totp", status: "verified" }] }));
    expect(await prepareSecondStep()).toEqual({ factorId: "f1" });
    calls = [];
    mockFetch((url) => url.endsWith("/user") ? json({ factors: [{ id: "old", factor_type: "totp", status: "unverified" }] }) : json({ id: "new", totp: { qr_code: "<svg/>", secret: "KEY" } }));
    const [first, second] = await Promise.all([prepareSecondStep(), prepareSecondStep()]);
    expect(first).toBe(second);
    expect(first).toMatchObject({ factorId: "new", enrol: { secret: "KEY" } });
    expect(calls.map((url) => url.split("/auth/v1")[1])).toEqual(["/user", "/factors/old", "/factors"]);
  });
});
