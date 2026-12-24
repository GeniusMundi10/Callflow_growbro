// Logins: making them, putting them into a company, and their password links. Used by the GrowBro console, and by company
// owners later. Nothing here returns or logs a password or Supabase's own action link.
import type { CompanyRole } from "../../src/contracts/core.js";
import type { NewPerson, PersonResult } from "../../src/contracts/platform.js";
import { companyDb, HttpError, systemDb } from "./db.js";

/** Removes a sign-in for good. Their membership goes with it; calls, recordings and their agent row stay with the company. */
export async function deleteLogin(userId: string): Promise<void> {
  await systemDb.auth(`admin/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

const LIST_ROLES: CompanyRole[] = ["admin", "manager", "agent"];

/** Name, email and mobile, tidied. The same rules as the screens (src/pages/platform/team.ts). */
export function contactOf(value: unknown): { full_name: string; email: string; mobile: string } {
  const given = (value ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof given[key] === "string" ? (given[key] as string).trim() : "");
  const full_name = text("full_name").replace(/\s+/g, " ");
  const email = text("email").toLowerCase();
  const mobile = text("mobile").replace(/[\s()+-]/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "");
  if (full_name.length < 2 || full_name.length > 100) throw new HttpError(400, "Enter a name of 2 to 100 characters.", "full_name");
  if (email.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(email)) throw new HttpError(400, "Enter a valid email.", "email");
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new HttpError(400, "Enter a 10-digit mobile number.", "mobile");
  return { full_name, email, mobile };
}

/** One row of a team list. An owner is never given by a list. */
function personOf(value: unknown): NewPerson {
  const contact = contactOf(value);
  const { role, team } = value as Record<string, unknown>;
  if (!LIST_ROLES.includes(role as CompanyRole)) throw new HttpError(400, "Choose agent, manager or admin.", "role");
  return { ...contact, role: role as CompanyRole, team: typeof team === "string" ? team.trim() : "" };
}

interface Login { user_id: string; company_id: string | null; is_staff: boolean }
async function loginOf(email: string): Promise<Login | undefined> {
  const [login] = await systemDb.rpc<Login[]>("login_of", { p_email: email });
  return login;
}

const taken = () => new HttpError(409, "This email already has a login.", "email");

/** Refuses staff, and a login that belongs to a company other than `companyId` (null = any company). */
export async function checkEmailFree(email: string, companyId: string | null = null) {
  const login = await loginOf(email);
  if (login && (login.is_staff || (login.company_id && login.company_id !== companyId))) throw taken();
  return login;
}

/** The login this email may use in `companyId`: the one it has if that is free or already theirs, else a new one. */
export async function loginFor(email: string, name: string, companyId: string | null = null): Promise<{ userId: string; made: boolean }> {
  const login = await checkEmailFree(email, companyId);
  if (login) return { userId: login.user_id, made: false };
  try {
    const user = await systemDb.auth<{ id: string }>("admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true, user_metadata: { full_name: name } }) });
    return { userId: user.id, made: true };
  } catch (error) {
    // Somebody may have made it a moment ago.
    const other = await checkEmailFree(email, companyId);
    if (other) return { userId: other.user_id, made: false };
    throw error;
  }
}

/** A one-time "choose your password" link on our own site. The token is after "#", so it reaches no server log. */
export async function passwordLink(email: string, req: any): Promise<string> {
  const host = String(req.headers?.host ?? "");
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new HttpError(400, "The request wasn't understood.");
  const { hashed_token } = await systemDb.auth<{ hashed_token?: string }>("admin/generate_link", { method: "POST", body: JSON.stringify({ type: "recovery", email }) });
  if (!hashed_token) throw new HttpError(502, "The sign-in link couldn't be made. Try again.");
  return `https://${host}/set-password#t=${encodeURIComponent(hashed_token)}`;
}

/**
 * A password link for this person of this company. The link is made by email, so first make sure the email still opens
 * their login and not somebody else's, and that they haven't since become GrowBro staff.
 */
export async function linkFor(companyId: string, userId: string, email: string, req: any): Promise<string> {
  const login = await loginOf(email);
  if (!login || login.user_id !== userId || login.company_id !== companyId || login.is_staff) throw new HttpError(409, "This login can't be given a link. Check their email address.");
  return passwordLink(email, req);
}

/** True when the database answered "no", so nothing was saved. A lost connection or a server fault may have saved it. */
function refused(error: unknown) {
  const { statusCode, dbStatus } = error as { statusCode?: number; dbStatus?: number };
  return statusCode === 400 || (!!dbStatus && dbStatus >= 400 && dbStatus < 500);
}

/** Runs `join` with a login for this person. A login made just for it is removed again if the database refuses them. */
export async function withLogin(companyId: string, person: { email: string; full_name: string }, join: (userId: string) => Promise<unknown>): Promise<string> {
  const { userId, made } = await loginFor(person.email, person.full_name, companyId);
  try {
    await join(userId);
  } catch (error) {
    if (made && refused(error)) {
      try {
        // Another request may have put this login into a company meanwhile: then it is theirs, leave it.
        const login = await loginOf(person.email);
        if (login?.user_id === userId && !login.company_id && !login.is_staff) await deleteLogin(userId);
      } catch (cleanup) { sentence(cleanup); } // the reason they were refused matters more; a spare login is reused next time
    }
    throw error;
  }
  return userId;
}

export const addPerson = (companyId: string, person: NewPerson) =>
  withLogin(companyId, person, (userId) => companyDb(companyId).rpc("add_person", { p_user: userId, p: person }));

/** What a person may read about a failure. Anything that isn't written for them goes to our log instead. */
export function sentence(error: unknown): string {
  if (error instanceof HttpError && error.statusCode < 500) return error.message;
  const known = error as { dbStatus?: number; dbCode?: string; cause?: unknown; message?: string };
  console.error("people error", known.dbStatus ?? "", known.dbCode ?? "", known.cause ?? known.message);
  return error instanceof HttpError ? error.message : "Something went wrong on our side. Try again.";
}

/** Adds a team list one after another, answering per row in the same order. */
export async function addPeople(companyId: string, people: unknown, req: any): Promise<PersonResult[]> {
  if (!Array.isArray(people) || !people.length || people.length > 200) throw new HttpError(400, "Add 1 to 200 people at a time.", "people");
  const results: PersonResult[] = [];
  const seen = new Set<string>(); // a second link for the same person would stop the first one working
  // ponytail: one at a time, about 4 calls a person; 200 people needs a longer function time limit than the default.
  for (const row of people) {
    const given = (row as { email?: unknown } | null)?.email;
    let email = typeof given === "string" ? given.trim().toLowerCase() : "";
    let userId = "";
    try {
      const person = personOf(row);
      email = person.email;
      if (seen.has(email)) throw new HttpError(409, "This email is in the list twice.", "email");
      seen.add(email);
      userId = await addPerson(companyId, person);
      results.push({ email, ok: true, link: await linkFor(companyId, userId, email, req), error: null });
    } catch (error) {
      const why = sentence(error);
      results.push({ email, ok: false, link: null, error: userId ? `Their login was made, but not the link: make one from the client's page. ${why}` : why });
    }
  }
  return results;
}
