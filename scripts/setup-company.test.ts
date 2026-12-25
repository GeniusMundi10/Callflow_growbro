import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { companyDb } from "../api/_lib/db.js";
import { companyBackground, loadCompanyProfile } from "../api/analytics/_lib/companyProfile.js";
import { server, SERVICE, SITE } from "../supabase/saas/tests/server.mjs";
import { newLink, readTeam, setUpCompany, type CompanySetup } from "./setup-company";

// DSK's own file against the real database rules, in memory. The people are made up.
const dsk = JSON.parse(readFileSync("clients/dsk/company.json", "utf8")) as CompanySetup;
const setup: CompanySetup = { ...dsk, site: "calls.dsk.test" };
const people = (rows: string) => readTeam(`full_name,email,mobile,role,team\r\n${rows}`);
const owner = people("Owner One,owner@dsk.test,9810000001,owner,");
const agents = people("# a note\r\nAsha,Asha@dsk.test,98100 00002,agent,sales\r\nBala,bala@dsk.test,9810000003,agent,sales\r\n");
const team = [...owner, ...agents];
const WAITING = "already added; the link sent before still works";
let project: Awaited<ReturnType<typeof server>>;

vi.setConfig({ testTimeout: 30_000 });
beforeAll(async () => {
  project = await server();
  vi.stubEnv("SUPABASE_URL", SITE); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE); vi.stubEnv("CALLINGFLOW_SUPABASE_URL", ""); vi.stubEnv("CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubGlobal("fetch", project.fetchFrom((url: URL) => { throw new Error(`left the test: ${url.href}`); }));
}, 60_000);
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("creates nothing while the details are incomplete", async () => {
  await expect(setUpCompany({ ...setup, site: "" }, team)).rejects.toThrow("site");
  await expect(setUpCompany(setup, agents)).rejects.toThrow("exactly one person with the role owner");
  await expect(setUpCompany(setup, [...team, ...people("Dev,dev-at-dsk.test,9810000009,agent,sales")])).rejects.toThrow("person 4 (Dev): Enter a valid email.");
  await expect(setUpCompany(setup, [...team, ...people("Dev,dev@dsk.test,9810000009,Agent,sales")])).rejects.toThrow("role must be");
  await expect(setUpCompany(setup, [...team, ...people("Dev,dev@dsk.test,9810000009,agent,Sales")])).rejects.toThrow("team must be");
  await expect(setUpCompany(setup, [...team, { ...agents[0], email: "ASHA@dsk.test" }])).rejects.toThrow("two people");
  await expect(setUpCompany({ ...setup, seats: 2 }, team)).rejects.toThrow("seats");
  expect(await project.rows("select 1 from companies")).toHaveLength(0);
});

it("sets the company up, and a second run adds only what is missing", async () => {
  const first = await setUpCompany(setup, team);
  expect(first.people.map((p) => [p.email, p.note])).toEqual([["owner@dsk.test", ""], ["asha@dsk.test", ""], ["bala@dsk.test", ""]]);
  for (const p of first.people) expect(p.link).toMatch(/^https:\/\/calls\.dsk\.test\/set-password#t=/);

  // Asha opens the link; then the profile changes and somebody joins.
  const open = async (link: string) => (await fetch(`${SITE}/auth/v1/verify`, { method: "POST", body: JSON.stringify({ type: "recovery", token_hash: link.split("#t=")[1] }), headers: { apikey: "public" } })).status;
  expect(await open(first.people[1].link!)).toBe(200);
  const joined = [...team, ...people("Charu,charu@dsk.test,9810000004,agent,sales")];
  const second = await setUpCompany({ ...setup, ai: { ...setup.ai, about: "NEW TEXT" } }, joined);
  expect(second.companyId).toBe(first.companyId);
  expect(Object.fromEntries(second.people.map((p) => [p.email, p.link ? "link" : p.note]))).toEqual({ "owner@dsk.test": WAITING, "asha@dsk.test": "already signed in", "bala@dsk.test": WAITING, "charu@dsk.test": "link" });
  expect(await open(first.people[2].link!)).toBe(200); // the second run left Bala's first link alone
  expect(await newLink(setup, "Asha@dsk.test")).toMatch(/^https:\/\/calls\.dsk\.test\/set-password#t=/); // signed in once, then lost the password
  await expect(newLink(setup, "nobody@dsk.test")).rejects.toThrow("Nobody active");
  expect(await project.rows("select count(*)::int n from company_members")).toEqual([{ n: 4 }]);
  expect((await loadCompanyProfile(companyDb(first.companyId))).about).toBe("NEW TEXT");

  await setUpCompany(setup, joined);
  const [state] = await project.rows(`select c.status, c.upload_all_calls, ai_open(c.id) ai, company_entitlements(c.id)->'modules' modules from companies c`);
  expect(state).toEqual({ status: "active", upload_all_calls: dsk.upload_all_calls, ai: true, modules: dsk.modules });
  const tags = await project.rows("select key from call_tag_defs where dimension = 'service_line' and active order by sort");
  expect(tags.map((t: any) => t.key)).toEqual([...dsk.ai.services.map((s) => s.key), "other"]);
  const told = companyBackground(await loadCompanyProfile(companyDb(first.companyId)));
  expect(told).toContain("UV DTF"); expect(told).toContain(dsk.ai.scoring_notes.slice(-60)); // nothing was cut off
});

it("applies changed settings, but leaves a pause and the upload choice alone", async () => {
  await project.rows("update companies set status = 'suspended', upload_all_calls = false returning 1");
  const { notes } = await setUpCompany({ ...setup, seats: 31, modules: ["ai_insights", "crm"], timezone: "Asia/Dubai" }, team);
  expect(notes).toHaveLength(2);
  const [now] = await project.rows("select status, upload_all_calls, timezone, company_entitlements(id)->'seats' seats, company_entitlements(id)->'modules' modules from companies");
  expect(now).toEqual({ status: "suspended", upload_all_calls: false, timezone: "Asia/Dubai", seats: 31, modules: ["ai_insights", "crm"] });
  await project.rows("update companies set status = 'active' returning 1");
});

it("corrects the owner's email until the owner has signed in", async () => {
  const corrected = [...people("Owner One,owner.one@dsk.test,9810000001,owner,"), ...agents];
  const [replaced] = (await setUpCompany(setup, corrected)).people;
  expect(replaced).toMatchObject({ email: "owner.one@dsk.test", link: expect.stringContaining("#t="), note: expect.stringContaining("replaces owner@dsk.test") });
  expect(await project.rows("select email from company_members where role = 'owner' and active")).toEqual([{ email: "owner.one@dsk.test" }]);
  await project.rows("update auth.users set last_sign_in_at = now() where email = 'owner.one@dsk.test' returning 1");
  const [kept] = (await setUpCompany(setup, team)).people;
  expect(kept.link).toBeNull(); expect(kept.note).toContain("FAILED: owner.one@dsk.test is the owner and has signed in");
});

// The example DSK's own document works out, so the text the AI reads can't drift from it.
it("quotes the right number of stickers", () => {
  const fit = (w: number, h: number, sheet: [number, number]) => { const [a, b] = [w + 3 / 25.4, h + 3 / 25.4]; return Math.max(Math.floor(sheet[0] / a) * Math.floor(sheet[1] / b), Math.floor(sheet[0] / b) * Math.floor(sheet[1] / a)); };
  const counts = [fit(1.15, 1.3, [22.5, 39]), fit(1.15, 1.3, [11, 16]), fit(1.15, 1.3, [8, 11])];
  expect(dsk.ai.about).toContain(`fits ${counts[0]} to a metre, ${counts[1]} to an A3 sheet and ${counts[2]} to an A4 sheet`);
});
