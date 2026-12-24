import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeServer, id, type Fake } from "../platform/_lib/fake.js";
import { contactOf, linkFor, loginFor, passwordLink, withLogin } from "./people.js";

const A = id(10);
const req = { headers: { host: "app.test" } };
let fake: Fake;
beforeEach(() => { fake = fakeServer(); vi.stubEnv("SUPABASE_URL", "https://db.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service"); vi.stubGlobal("fetch", fake.fetch); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("tidies a contact", () => {
  expect(contactOf({ full_name: "  Asha   Rao ", email: " A@X.test ", mobile: "+91 (981) 000-0001" })).toEqual({ full_name: "Asha Rao", email: "a@x.test", mobile: "9810000001" });
  expect(() => contactOf({ full_name: "Asha", email: "a@x.test", mobile: "5810000001" })).toThrow("mobile");
});

it("reuses a free login, and refuses staff and another company's", async () => {
  const free = fake.login("free@x.test");
  expect(await loginFor("free@x.test", "Free", A)).toEqual({ userId: free.id, made: false });
  fake.tables.company_members.push({ user_id: free.id, company_id: id(11), active: true });
  await expect(loginFor("free@x.test", "Free", A)).rejects.toMatchObject({ statusCode: 409, field: "email" });
  await expect(loginFor("staff@growbro.test", "Staff", A)).rejects.toMatchObject({ statusCode: 409 });
  expect((await loginFor("new@x.test", "New", A)).made).toBe(true);
});

it("looks again when somebody made the login a moment earlier", async () => {
  fake.faults.push({ match: "admin/users", status: 422, body: { msg: "email exists" } });
  const real = fake.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("admin/users")) fake.login("race@x.test");
    return real(url, init);
  });
  expect(await loginFor("race@x.test", "Race", A)).toMatchObject({ made: false });
});

it("keeps a login that may have been saved", async () => {
  await expect(withLogin(A, { email: "n@x.test", full_name: "N" }, () => Promise.reject(new TypeError("connection lost")))).rejects.toThrow("connection lost");
  expect(fake.users.map((u) => u.email)).toContain("n@x.test");
});

it("links only to our own site, and only for the company's own login", async () => {
  const user = fake.login("u@x.test");
  fake.tables.company_members.push({ user_id: user.id, company_id: A, active: true });
  expect(await passwordLink("u@x.test", req)).toMatch(/^https:\/\/app\.test\/set-password#t=token-\d+$/);
  await expect(passwordLink("u@x.test", { headers: { host: "evil.test/path" } })).rejects.toMatchObject({ statusCode: 400 });
  await expect(linkFor(id(11), user.id, "u@x.test", req)).rejects.toMatchObject({ statusCode: 409 });
  await expect(linkFor(A, id(99), "u@x.test", req)).rejects.toMatchObject({ statusCode: 409 });
});
