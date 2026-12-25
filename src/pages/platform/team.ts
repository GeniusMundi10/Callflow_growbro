import type { CompanyRole } from "../../contracts/core";
import type { NewPerson } from "../../contracts/platform";

export const ROLES: { value: CompanyRole; label: string }[] = [
  { value: "agent", label: "Agent" }, { value: "manager", label: "Manager" }, { value: "admin", label: "Admin" }, { value: "owner", label: "Owner" },
];
export const roleLabel = (role: CompanyRole) => ROLES.find((r) => r.value === role)!.label;

export interface Team { key: string; name: string }
/** The teams every new company starts with (the starting points in supabase/saas/seed.sql). ponytail: typed here; an existing company sends its own list in CompanyDetail.teams. */
export const NEW_COMPANY_TEAMS: Team[] = [{ key: "sales", name: "Sales" }, { key: "hr", name: "HR" }, { key: "ops", name: "Operations" }];

/** A whole number in a range, written with digits only: "5" yes, "5.5", "1,000" and "" no. */
export const whole = (text: string, min: number, max: number) => /^\d+$/.test(text.trim()) && Number(text) >= min && Number(text) <= max;

/** "+91 98100-00001" and "9810000001" both become "9810000001"; null when it isn't an Indian mobile number. */
export function cleanMobile(value: string): string | null {
  const digits = value.replace(/[\s()+-]/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
export const isEmail = (value: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(value.trim());

/** Splits pasted rows (tab, from a spreadsheet) or a CSV file (comma or semicolon), with "quoted, cells". */
function cells(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0];
  const by = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i], row = rows[rows.length - 1];
    if (quoted) {
      if (char !== '"') row[row.length - 1] += char;
      else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; }
      else quoted = false;
    } else if (char === '"' && !row[row.length - 1].trim()) { row[row.length - 1] = ""; quoted = true; }
    else if (char === by) row.push("");
    else if (char === "\n") rows.push([""]);
    else if (char !== "\r") row[row.length - 1] += char;
  }
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

type Key = keyof NewPerson;
const ORDER: Key[] = ["full_name", "email", "mobile", "role", "team"];
// Several words can name a column. Earlier words win, so "Phone" beats "Employee number", and "Team name" belongs to team before name gets a look.
const HEADINGS: [Key, RegExp[]][] = [["email", [/e-?mail/i]], ["mobile", [/mobile|phone|cell/i, /\bnumber\b|\bno\b/i]], ["role", [/role|designation|position/i]], ["team", [/team|department|dept/i]], ["full_name", [/name/i]]];

/** Words people use for a role, as the role they mean. Owner is never given by a list. */
const ROLE_WORDS: Record<string, CompanyRole> = { agent: "agent", admin: "admin", administrator: "admin", manager: "manager", "sales manager": "manager", "team lead": "manager", "team leader": "manager", supervisor: "manager" };
const words = (text: string) => text.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();

export type ParsedPerson = NewPerson & { note?: string };

/** People from pasted text or a CSV. A header row (two or more known headings) may put the columns in any order; without one it is name, email, mobile, role, team.
 * `team` is turned into a team key when it matches a key or a name (any case); anything else is kept as written so the check can flag it. A role that isn't known becomes Agent, with a note saying so. */
export function parseTeam(text: string, teams: Team[] = NEW_COMPANY_TEAMS): ParsedPerson[] {
  const rows = cells(text.replace(/^\uFEFF/, ""));
  if (!rows.length) return [];
  const named = new Map<Key, number>();
  for (const [key, patterns] of HEADINGS) for (const pattern of patterns) {
    const at = rows[0].findIndex((cell, i) => pattern.test(cell) && ![...named.values()].includes(i));
    if (at >= 0) { named.set(key, at); break; }
  }
  const hasHeader = named.size >= 2 && !rows[0].some(isEmail);
  const at = (key: Key) => (hasHeader ? named.get(key) ?? -1 : ORDER.indexOf(key));
  return rows.slice(hasHeader ? 1 : 0).map((row) => {
    const get = (key: Key) => row[at(key)] ?? "";
    const said = get("role"), role = ROLE_WORDS[words(said)];
    const team = get("team"), found = teams.find((t) => t.key === team.toLowerCase() || t.name.toLowerCase() === team.toLowerCase());
    return {
      full_name: get("full_name"), email: get("email").toLowerCase(), mobile: get("mobile"), role: role ?? "agent", team: found?.key ?? (team || teams[0]?.key || ""),
      ...(said && !role ? { note: `Role "${said}" isn't known, set to Agent` } : {}),
    };
  });
}

/** A spreadsheet or another binary file read as text: it holds NUL bytes or many unreadable characters. */
export const looksBinary = (text: string) => text.includes("\u0000") || (text.match(/\uFFFD/g)?.length ?? 0) > Math.max(2, text.length / 100);

/** "Found 12 people, 3 need fixing", shown under the box before anyone is added. */
export function listSummary(found: number, bad: number) {
  if (!found) return "No people found yet. Each line needs a name, an email and a mobile number.";
  return `Found ${found} ${found === 1 ? "person" : "people"}${bad ? `, ${bad} ${bad === 1 ? "needs" : "need"} fixing` : ""}`;
}

export type PersonErrors = Partial<Record<"full_name" | "email" | "mobile" | "team", string>>;
const sameName = (a: string, b: string) => words(a) === words(b);
/** What is wrong with one row, given everybody else being created (the owner included). Names are unique in a company, ignoring case. `teams` null = no team to choose (an owner). */
export function checkPerson(person: Pick<NewPerson, "full_name" | "email" | "mobile" | "team">, others: { full_name: string; email: string; mobile: string }[], teams: Team[] | null): PersonErrors {
  const errors: PersonErrors = {};
  const email = person.email.trim().toLowerCase(), mobile = cleanMobile(person.mobile);
  if (person.full_name.trim().length < 2) errors.full_name = "Enter their full name";
  else if (others.some((o) => sameName(o.full_name, person.full_name))) errors.full_name = "Same name twice";
  if (!isEmail(email)) errors.email = "Enter a valid email";
  else if (others.some((o) => o.email.trim().toLowerCase() === email)) errors.email = "Same email twice";
  if (!mobile) errors.mobile = "Enter a 10-digit mobile number";
  else if (others.some((o) => cleanMobile(o.mobile) === mobile)) errors.mobile = "Same number twice";
  if (teams && !teams.some((t) => t.key === person.team)) errors.team = person.team.trim() ? `Team "${person.team.trim()}" isn't one of the teams` : "Choose a team";
  return errors;
}
