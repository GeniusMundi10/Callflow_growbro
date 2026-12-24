// Creates one company, its owner, its team and its AI profile in the Supabase project named in .env.local.
//   npm run setup:company -- clients/dsk                       set up, or add who is missing and apply changed settings
//   npm run setup:company -- clients/dsk --link a@example.com  a new password link for one person; their old one stops working
// Safe to run again: links already sent keep working, and it never switches a company or its call upload back on.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { companyDb, systemDb } from "../api/_lib/db.js";
import { addPeople, contactOf, linkFor, sentence, withLogin } from "../api/_lib/people.js";
import { MODULES, setStep, setUpOwner } from "../api/platform/_lib/console.js";
import type { NewPerson, Person } from "../src/contracts/platform.js";

export interface CompanySetup {
  request_key: string; name: string; site: string; timezone: string; plan_id: string; seats: number; modules: string[];
  upload_all_calls: boolean;
  ai: { about: string; services: { key: string; name: string; description: string }[]; scoring_notes: string; key_terms: string[] };
}
/** A row of team.csv. The owner is in there too, because that file stays out of git. */
export type TeamRow = Omit<NewPerson, "role"> & { role: NewPerson["role"] | "owner" };
export type Outcome = { email: string; link: string | null; note: string };

const TEAMS = ["sales", "hr", "ops"]; // what seed.sql gives a new company

/** full_name,email,mobile,role,team. ponytail: plain commas only, no quoted fields; use a CSV reader if a name ever needs a comma. */
export function readTeam(csv: string): TeamRow[] {
  const [head, ...rows] = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim() && !line.startsWith("#")).map((line) => line.split(",").map((cell) => cell.trim()));
  if (head?.join() !== "full_name,email,mobile,role,team") throw new Error("team.csv must start with: full_name,email,mobile,role,team");
  return rows.map((row, i) => {
    if (row.length !== head.length) throw new Error(`team.csv, person ${i + 1}: expected ${head.length} columns`);
    return Object.fromEntries(head.map((key, k) => [key, row[k]])) as unknown as TeamRow;
  });
}

/** Everything that can be refused is refused here, before anything exists, naming the row. */
function check(setup: CompanySetup, rows: TeamRow[]) {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(setup.site ?? "")) throw new Error('Set "site" to the web address without https://, for example calls.example.com');
  const people = rows.map((row, i) => {
    const wrong = (why: string) => new Error(`team.csv, person ${i + 1} (${row.full_name || row.email || "no name"}): ${why}`);
    if (!["owner", "admin", "manager", "agent"].includes(row.role)) throw wrong("role must be owner, admin, manager or agent");
    if (row.team ? !TEAMS.includes(row.team) : row.role === "agent" || row.role === "manager") throw wrong(`team must be one of ${TEAMS.join(", ")}`);
    try { return { ...contactOf(row), role: row.role, team: row.team }; } catch (error) { throw wrong((error as Error).message); }
  });
  const owners = people.filter((p) => p.role === "owner");
  if (owners.length !== 1) throw new Error(`team.csv needs exactly one person with the role owner; it has ${owners.length}`);
  const emails = people.map((p) => p.email);
  const twice = emails.find((email, i) => emails.indexOf(email) !== i);
  if (twice) throw new Error(`${twice} is used for two people`);
  if (emails.length > setup.seats) throw new Error(`${emails.length} people need at least ${emails.length} seats`);
  const { full_name, email, mobile } = owners[0];
  return { owner: { full_name, email, mobile }, team: people.filter((p) => p.role !== "owner") as NewPerson[] };
}

const peopleOf = (companyId: string) => systemDb.rpc<Person[]>("company_people", { p_company: companyId });
const linksOpenAt = (setup: CompanySetup) => ({ headers: { host: setup.site } });

export async function setUpCompany(setup: CompanySetup, rows: TeamRow[]): Promise<{ companyId: string; people: Outcome[]; notes: string[] }> {
  const { owner, team } = check(setup, rows);
  const req = linksOpenAt(setup);
  const { company_id: companyId } = await systemDb.rpc<{ company_id: string }>("create_company", { p: {
    request_key: setup.request_key, name: setup.name, industry: "general_sales", timezone: setup.timezone, owner,
    plan_id: setup.plan_id, seats: setup.seats, trial_days: 0, modules: setup.modules,
  } });
  const db = companyDb(companyId);
  const save = (path: string, method: string, body: unknown, prefer = "return=minimal") => db.query(path, { method, headers: { Prefer: prefer }, body: JSON.stringify(body) });

  // create_company() leaves a company that already exists as it is, so changed settings are applied here.
  const [now] = await systemDb.query<{ status: string; access_until: string | null; upload_all_calls: boolean }[]>(`companies?id=eq.${companyId}&select=status,access_until,upload_all_calls`);
  const notes: string[] = [];
  // Opened once. No billing here, so no end date: AI would stop at one. Later, a pause or a changed upload setting is somebody's decision and stays.
  const opened = !(now.status === "trial" && now.access_until);
  if (opened && now.status !== "active") notes.push(`The company is "${now.status}" and was left that way.`);
  if (opened && now.upload_all_calls !== setup.upload_all_calls) notes.push(`upload_all_calls is ${now.upload_all_calls} in the database and ${setup.upload_all_calls} in company.json. It was left as ${now.upload_all_calls}: change it in the database if that is what the company wants.`);
  await db.rpc("set_company_plan", { p_plan: setup.plan_id, p_seats: setup.seats });
  await save("company_modules?on_conflict=module", "POST", MODULES.map((module) => ({ module, enabled: setup.modules.includes(module), source: "override" })), "resolution=merge-duplicates,return=minimal");
  const { about, services, scoring_notes, key_terms } = setup.ai;
  await save("company_ai_profile", "PATCH", { about, scoring_notes, key_terms, services: services.map(({ key, name }) => ({ key, name })) });
  // The company's own services replace the general ones; "other" stays.
  await save("call_tag_defs?dimension=eq.service_line&key=neq.other", "PATCH", { active: false });
  await save("call_tag_defs?on_conflict=dimension,key", "POST", services.map((s, i) => ({ dimension: "service_line", key: s.key, label: s.name, description: s.description, sort: (i + 1) * 10, active: true })), "resolution=merge-duplicates,return=minimal");
  await systemDb.query(`companies?id=eq.${companyId}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ name: setup.name, timezone: setup.timezone, ...(opened ? {} : { status: "active", access_until: null, upload_all_calls: setup.upload_all_calls }) }) });

  const known = new Map((await peopleOf(companyId)).map((p) => [p.email.toLowerCase(), p]));
  const there = (p: Person): Outcome => ({ email: p.email, link: null, note: p.last_sign_in_at ? "already signed in" : "already added; the link sent before still works" });
  const people: Outcome[] = [await ownerOutcome(companyId, owner, [...known.values()].find((p) => p.role === "owner" && p.active), req, there)];
  const missing = team.filter((p) => !known.has(p.email));
  for (const r of missing.length ? await addPeople(companyId, missing, req) : []) people.push({ email: r.email, link: r.link, note: r.ok ? "" : `FAILED: ${r.error}` });
  for (const { email } of team) if (known.has(email)) people.push(there(known.get(email)!));
  return { companyId, people, notes };
}

async function ownerOutcome(companyId: string, owner: { full_name: string; email: string; mobile: string }, current: Person | undefined, req: unknown, there: (p: Person) => Outcome): Promise<Outcome> {
  if (!current) {
    const link = await setUpOwner(companyId, owner, req);
    if (link) return { email: owner.email, link, note: "" };
    const [step] = await companyDb(companyId).query<{ error: string | null }[]>("provisioning_steps?key=eq.owner&select=error");
    return { email: owner.email, link: null, note: `FAILED: ${step?.error ?? "run this again"}` };
  }
  if (current.email.toLowerCase() === owner.email) return there(current);
  if (current.last_sign_in_at) return { email: owner.email, link: null, note: `FAILED: ${current.email} is the owner and has signed in, so they were not replaced` };
  // The address in the file was corrected before anybody used the wrong one.
  try {
    const userId = await withLogin(companyId, owner, (id) => companyDb(companyId).rpc("replace_owner", { p_user: id, p: owner }));
    await setStep(companyId, "owner", "waiting", "Link ready to send");
    return { email: owner.email, link: await linkFor(companyId, userId, owner.email, req), note: `replaces ${current.email}, whose link no longer opens this company` };
  } catch (error) { return { email: owner.email, link: null, note: `FAILED: ${sentence(error)}` }; }
}

/** A new link for one person, whether or not they ever signed in: a lost link, an unfinished or a forgotten password. */
export async function newLink(setup: CompanySetup, email: string): Promise<string> {
  const [company] = await systemDb.query<{ id: string }[]>(`companies?request_key=eq.${encodeURIComponent(setup.request_key)}&select=id`);
  const person = company && (await peopleOf(company.id)).find((p) => p.active && p.email.toLowerCase() === email.trim().toLowerCase());
  if (!person) throw new Error(`Nobody active here has the email ${email}`);
  return linkFor(company.id, person.user_id, person.email, linksOpenAt(setup));
}

async function main([folder, option, email]: string[]) {
  if (!folder || !existsSync(join(folder, "company.json"))) throw new Error("Name the client's folder, for example: npm run setup:company -- clients/dsk");
  if (option && (option !== "--link" || !email)) throw new Error("The only option is: --link their@email");
  const setup = JSON.parse(readFileSync(join(folder, "company.json"), "utf8")) as CompanySetup;
  if (option) return console.log(`${email}\n  ${await newLink(setup, email)}`);
  const teamFile = join(folder, "team.csv");
  if (!existsSync(teamFile)) throw new Error(`${teamFile} is missing`);
  const { companyId, people, notes } = await setUpCompany(setup, readTeam(readFileSync(teamFile, "utf8")));
  console.log(`Company ${companyId} is ready. Each link opens one person's account once: send it only to them.\n`);
  for (const p of people) console.log([p.email, p.link, p.note].filter(Boolean).join("\n  "));
  for (const note of notes) console.log(`\nNOTE: ${note}`);
  if (people.some((p) => p.note.startsWith("FAILED"))) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((error) => { console.error(error.cause ?? error.message); process.exitCode = 1; });
