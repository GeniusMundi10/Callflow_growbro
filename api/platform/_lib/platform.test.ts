import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import companies from "../companies.js";
import client from "../companies/[id].js";
import action from "../companies/[id]/action.js";
import people from "../companies/[id]/people.js";
import plans from "../plans.js";
import { bearerOf, call, fakeServer, id, SITE, STAFF, type Fake } from "./fake.js";

const KEY = "the-service-key";
const staff = bearerOf(STAFF);
let fake: Fake;
/** Everything that left the server: answers and log lines. */
let said: string[];

beforeEach(() => {
  fake = fakeServer();
  said = [];
  vi.stubEnv("SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
  vi.stubGlobal("fetch", fake.fetch);
  for (const level of ["log", "warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation((...args) => { said.push(args.map(String).join(" ")); });
});
afterEach(() => {
  const all = said.join("\n");
  expect(all).not.toContain(KEY);
  expect(all).not.toContain("action_link");
  expect(all).not.toContain("ACTION-SECRET");
  expect(all).not.toContain("token-");
  expect(fake.calls.filter((c) => c.body && "password" in c.body)).toEqual([]);
  vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

async function send(handler: Parameters<typeof call>[0], options: Parameters<typeof call>[1] = {}) {
  const out = await call(handler, { as: staff, ...options });
  // Links are the one thing that may carry a token, and only in an answer.
  const text = JSON.stringify(out.body);
  expect(text).not.toContain(KEY);
  expect(text).not.toContain("action_link");
  expect(text).not.toContain("ACTION-SECRET");
  return out;
}
const wanted = (more: object = {}) => ({
  request_key: "request-0001", name: "Acme Traders", industry: "clinic", gstin: null, timezone: "Asia/Kolkata",
  owner: { full_name: "Asha Rao", email: "Asha@acme.test", mobile: "+91 98100-00001" },
  plan_id: "starter", seats: 5, trial_days: 14, modules: ["crm"], ...more,
});
const person = (n: number, more: object = {}) => ({ full_name: `Person ${n}`, email: `p${n}@acme.test`, mobile: `981000001${n}`, role: "agent", team: "sales", ...more });
const make = async (more: object = {}) => (await send(companies, { body: wanted(more) })).body.company_id as string;
const step = (companyId: string, key: string) => fake.tables.provisioning_steps.find((s) => s.company_id === companyId && s.key === key)!;
const writes = () => fake.calls.filter((c) => c.method !== "GET" && !/auth\/user|rpc\/(company_|login_of)/.test(c.path));

describe("who may use the console", () => {
  const routes = [[companies, "GET"], [companies, "POST"], [client, "GET"], [people, "POST"], [action, "POST"], [plans, "GET"], [plans, "PUT"]] as const;

  it("refuses the signed-out, a client's owner, and staff without the second step, on every route", async () => {
    const company = await make();
    const owner = fake.tables.company_members[0].user_id;
    fake.calls.length = 0;
    for (const [handler, method] of routes) {
      for (const [as, status] of [[undefined, 401], [bearerOf(owner), 403], [bearerOf(STAFF, "aal1"), 403]] as const) {
        const out = await call(handler, { method, as, id: company, body: { action: "suspend", reason: "x", people: [person(1)] } });
        expect(out.status, `${method} ${status}`).toBe(status);
      }
    }
    expect(writes()).toEqual([]);
  });

  it("answers 404 for an unknown client, and keeps a badly formed id away from the database", async () => {
    for (const bad of [id(9999), "1 or 1=1", `${id(9999)}&select=*`, ""]) {
      fake.calls.length = 0;
      for (const [handler, method] of [[client, "GET"], [people, "POST"], [action, "POST"]] as const) {
        expect((await send(handler, { method, id: bad, body: { action: "suspend", reason: "x" } })).status).toBe(404);
      }
      if (bad !== id(9999)) expect(fake.calls.filter((c) => c.path.startsWith("rest/v1") || c.path.startsWith("rest/rpc") || c.path.includes("company_detail"))).toEqual([]);
    }
  });
});

describe("creating a client", () => {
  it("makes one company however often it is sent, with a fresh link until the owner signs in", async () => {
    const first = await send(companies, { body: wanted() });
    expect(first.status).toBe(201);
    expect(first.body.owner_link).toMatch(new RegExp(`^https://${SITE}/set-password#t=token-`));
    const again = await send(companies, { body: wanted() });
    expect(again.body.company_id).toBe(first.body.company_id);
    expect(again.body.owner_link).not.toBe(first.body.owner_link);
    expect([fake.tables.companies.length, fake.tables.company_members.length, fake.users.length]).toEqual([1, 1, 2]);
    expect(fake.tables.audit_log[0].detail).toMatchObject({ created_by: STAFF, owner: { email: "asha@acme.test", mobile: "9810000001" } });
    expect(step(first.body.company_id, "owner")).toMatchObject({ state: "waiting", detail: "Link ready to send" });

    fake.users[1].last_sign_in_at = "2026-01-01T00:00:00Z";
    expect((await send(companies, { body: wanted() })).body.owner_link).toBeNull();
    for (const other of [{ name: "Other Name" }, { owner: { full_name: "B C", email: "b@other.test", mobile: "9810000002" } }]) {
      expect((await send(companies, { body: wanted(other) })).status).toBe(409);
    }
    expect([fake.tables.companies.length, fake.users.length]).toEqual([1, 2]);
  });

  it("refuses an owner who has a login elsewhere, or a wrong field, before anything is made", async () => {
    const other = fake.login("asha@acme.test");
    fake.tables.company_members.push({ user_id: other.id, company_id: id(50), role: "agent", active: true });
    for (const email of ["asha@acme.test", "staff@growbro.test"]) {
      const out = await send(companies, { body: wanted({ owner: { full_name: "Asha Rao", email, mobile: "9810000001" } }) });
      expect([out.status, out.body.field, out.body.error]).toEqual([409, "owner.email", "This email already has a login."]);
    }
    fake.tables.company_members.length = 0;
    fake.users.splice(fake.users.indexOf(other), 1);
    for (const [more, field] of [
      [{ name: "A" }, "name"], [{ gstin: "123" }, "gstin"], [{ plan_id: "gone" }, "plan_id"], [{ seats: 0 }, "seats"], [{ trial_days: 91 }, "trial_days"],
      [{ owner: { full_name: "Asha Rao", email: "nope", mobile: "9810000001" } }, "owner.email"], [{ owner: { full_name: "Asha Rao", email: "a@b.test", mobile: "12345" } }, "owner.mobile"],
    ] as const) {
      const out = await send(companies, { body: wanted(more) });
      expect([out.status, out.body.field]).toEqual([400, field]);
    }
    expect(fake.tables.companies).toEqual([]);
  });

  it("keeps the company when the owner fails, removes the spare login, and works on retry", async () => {
    fake.faults.push({ match: "rpc/add_person", status: 400, body: { code: "P0001", message: "Choose a role.", hint: "role" } });
    const first = await send(companies, { body: wanted() });
    expect([first.status, first.body.owner_link]).toEqual([201, null]);
    const company = first.body.company_id;
    expect(step(company, "owner")).toMatchObject({ state: "failed", error: "Choose a role." });
    expect(fake.users.length).toBe(1);

    fake.faults.push({ match: "admin/generate_link", status: 500, body: { msg: "boom" } });
    const second = await send(action, { id: company, body: { action: "retry_step", step: "owner" } });
    expect([second.status, second.body.link]).toEqual([200, null]);
    expect(step(company, "owner").state).toBe("failed");

    const third = await send(action, { id: company, body: { action: "retry_step", step: "owner" } });
    expect(third.body.link).toContain("/set-password#t=");
    expect(step(company, "owner").state).toBe("waiting");
    expect([fake.tables.company_members.length, fake.users.length]).toEqual([1, 2]);
  });
});

describe("adding people", () => {
  it("answers row by row, and one bad row stops nobody", async () => {
    const company = await make();
    const out = await send(people, { id: company, body: { people: [person(1), person(2, { team: "nowhere" }), person(3, { mobile: "+91 98100 00013" })] } });
    expect(out.body.results.map((r: any) => [r.email, r.ok, r.error])).toEqual([["p1@acme.test", true, null], ["p2@acme.test", false, "Choose a team."], ["p3@acme.test", true, null]]);
    expect(fake.users.map((u) => u.email)).not.toContain("p2@acme.test");
    expect(fake.tables.company_members.find((m) => m.email === "p3@acme.test")!.mobile).toBe("9810000013");
    expect(step(company, "team")).toMatchObject({ state: "failed", error: "1 of 3 logins failed: p2@acme.test (Choose a team.)" });
    await send(people, { id: company, body: { people: [person(2)] } });
    expect(step(company, "team")).toMatchObject({ state: "done", detail: "1 login", error: null });
  });

  it("never gives an owner, a second row for one email, another client's person, or more than 200", async () => {
    const company = await make();
    const elsewhere = fake.login("p4@acme.test");
    fake.tables.company_members.push({ user_id: elsewhere.id, company_id: id(50), role: "agent", active: true });
    const out = await send(people, { id: company, body: { people: [person(1, { role: "owner" }), person(2), person(2), person(4), null] } });
    expect(out.body.results.map((r: any) => r.ok)).toEqual([false, true, false, false, false]);
    expect(out.body.results[3]).toMatchObject({ link: null, error: "This email already has a login." });
    expect(fake.users).toContain(elsewhere);
    expect((await send(people, { id: company, body: { people: Array.from({ length: 201 }, (_, i) => person(i)) } })).status).toBe(400);
  });
});

describe("actions", () => {
  it("makes links only for an active person of this client", async () => {
    const mine = await make();
    const theirs = await make({ request_key: "request-0002", name: "Other Co", owner: { full_name: "Bala K", email: "bala@other.test", mobile: "9810000002" } });
    const bala = fake.tables.company_members.find((m) => m.company_id === theirs)!;
    fake.calls.length = 0;
    expect((await send(action, { id: mine, body: { action: "new_link", user_id: bala.user_id } })).status).toBe(404);
    expect(fake.calls.filter((c) => c.path.includes("generate_link"))).toEqual([]);
    const ok = await send(action, { id: theirs, body: { action: "new_link", user_id: bala.user_id } });
    expect(ok.body.link).toContain("#t=");
    expect(JSON.stringify(fake.tables.audit_log)).not.toContain("token-");
    bala.active = false;
    expect((await send(action, { id: theirs, body: { action: "new_link", user_id: bala.user_id } })).status).toBe(404);
  });

  it("suspends and resumes with a reason, and leaves a cancelled client alone", async () => {
    const company = await make();
    expect((await send(action, { id: company, body: { action: "suspend" } })).body.field).toBe("reason");
    expect((await send(action, { id: company, body: { action: "suspend", reason: "unpaid" } })).body.company.company.status).toBe("suspended");
    fake.tables.subscriptions[0].status = "past_due";
    expect((await send(action, { id: company, body: { action: "resume", reason: "paid" } })).body.company.company.status).toBe("past_due");
    expect((await send(action, { id: company, body: { action: "extend", until: "2001-01-01T00:00:00Z", reason: "r" } })).body.field).toBe("until");
    expect((await send(action, { id: company, body: { action: "extend", until: null, reason: "r" } })).status).toBe(200);
    expect(fake.tables.audit_log.slice(1).map((a) => [a.action, a.detail.reason])).toEqual([["client.suspended", "unpaid"], ["client.resumed", "paid"], ["end_date.changed", "r"]]);

    fake.tables.companies[0].status = "cancelled";
    for (const body of [{ action: "resume", reason: "r" }, { action: "suspend", reason: "r" }, { action: "extend", until: null, reason: "r" }, { action: "set_module", module: "crm", enabled: true }]) {
      expect((await send(action, { id: company, body })).status).toBe(409);
    }
    expect((await send(people, { id: company, body: { people: [person(1)] } })).status).toBe(409);
    expect(fake.users.length).toBe(2);
  });

  it("switches modules for this client only, and says why steps can't be retried", async () => {
    const company = await make();
    fake.tables.company_modules.push({ company_id: id(50), module: "crm", enabled: true, source: "plan" });
    await send(action, { id: company, body: { action: "set_module", module: "crm", enabled: false } });
    expect(fake.tables.company_modules).toMatchObject([{ company_id: id(50), enabled: true }, { company_id: company, module: "crm", enabled: false, source: "override" }]);
    for (const [key, message] of [["team", "Add the missing people again."], ["phone", "Phone setup comes later."]]) {
      expect((await send(action, { id: company, body: { action: "retry_step", step: key } })).body.error).toBe(message);
    }
    await send(action, { id: company, body: { action: "retry_step", step: "defaults" } });
    expect(fake.calls.find((c) => c.path.includes("seed_company"))!.body).toEqual({ p_template: "clinic", p_company: company });
    expect((await send(action, { id: company, body: { action: "toString" } })).status).toBe(400);
  });

  it("replaces the owner, and removes a login it made when that is refused", async () => {
    const company = await make();
    const body = { action: "replace_owner", full_name: "New Owner", email: "new@acme.test", mobile: "9810000009", reason: "left" };
    fake.faults.push({ match: "rpc/replace_owner", status: 400, body: { code: "P0001", message: "This client is closed." } });
    expect((await send(action, { id: company, body })).status).toBe(400);
    expect(fake.users.map((u) => u.email)).not.toContain("new@acme.test");
    const out = await send(action, { id: company, body });
    expect(out.body.link).toContain("#t=");
    expect(fake.tables.company_members.filter((m) => m.active).map((m) => m.email)).toEqual(["new@acme.test"]);
    // The old details must not hand out the new owner's link.
    expect((await send(action, { id: company, body: { action: "retry_step", step: "owner" } })).body.link).toBeNull();
  });
});

describe("plans", () => {
  it("saves whole paise and known modules, and records it under no client", async () => {
    const plan = { id: "growth", name: "Growth", price_paise: 129900, included_minutes: 2000, overage_paise: 250, modules: ["crm"], active: true, sort: 2 };
    for (const [more, field] of [[{ price_paise: 1.5 }, "price_paise"], [{ included_minutes: -1 }, "included_minutes"], [{ modules: ["payroll"] }, "modules"], [{ id: "A b" }, "id"]] as const) {
      expect((await send(plans, { method: "PUT", body: { ...plan, ...more } })).body.field).toBe(field);
    }
    expect((await send(plans, { method: "PUT", body: { ...plan, extra: 1 } })).status).toBe(200);
    expect(fake.tables.plans.find((p) => p.id === "growth")).not.toHaveProperty("extra");
    expect(fake.tables.audit_log).toMatchObject([{ company_id: null, action: "plan.saved", target: "growth" }]);
  });
});
