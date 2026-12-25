// What the console routes share. Every route calls requirePlatform() itself, before anything here.
import type { CompanyDetail, Person, StepKey, StepState } from "../../../src/contracts/platform.js";
import { companyDb, HttpError, systemDb } from "../../_lib/db.js";
import { linkFor, sentence, withLogin } from "../../_lib/people.js";

export const MODULES = ["ai_insights", "minutes", "crm", "browser_calling"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export function textOf(value: unknown, min: number, max: number, message: string, field: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < min || text.length > max) throw new HttpError(400, message, field);
  return text;
}
export function wholeOf(value: unknown, min: number, max: number, message: string, field: string): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new HttpError(400, message, field);
  return value as number;
}

/** The client named in the address. 404 for an unknown id; a badly formed one never reaches the database. */
export async function clientOf(req: any): Promise<CompanyDetail> {
  const id = req.query?.id;
  const detail = isUuid(id) ? await systemDb.rpc<CompanyDetail | null>("company_detail", { p_company: id }) : null;
  if (!detail) throw new HttpError(404, "There is no such client.");
  return detail;
}

export async function setStep(companyId: string, key: StepKey, state: StepState, detail: string | null = null, error: string | null = null) {
  await companyDb(companyId).query(`provisioning_steps?key=eq.${key}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ state, detail, error }) });
}

export interface CreatedWith { name: string; industry: string; owner: { full_name: string; email: string; mobile: string } }
/** What the client was created with: create_company() keeps it in the record. */
export async function createdWith(companyId: string): Promise<CreatedWith | undefined> {
  const [entry] = await companyDb(companyId).query<{ detail: CreatedWith }[]>("audit_log?action=eq.company_created&select=detail&order=id.asc&limit=1");
  return entry?.detail;
}

/**
 * Gives the client its owner, or carries on where that stopped. Returns a fresh link while the owner hasn't signed in.
 * A failure is written on the step, not thrown: the company stays and the step can be retried.
 */
export async function setUpOwner(companyId: string, owner: CreatedWith["owner"], req: any): Promise<string | null> {
  try {
    const people = await systemDb.rpc<Person[]>("company_people", { p_company: companyId });
    const current = people.find((p) => p.role === "owner" && p.active);
    const userId = current?.user_id
      ?? await withLogin(companyId, owner, (id) => companyDb(companyId).rpc("add_person", { p_user: id, p: { ...owner, role: "owner" } }));
    await setStep(companyId, "owner", "waiting", "Link ready to send");
    // Signed in already, or since replaced by somebody else: no link from here.
    if (current && (current.last_sign_in_at || current.email.toLowerCase() !== owner.email)) return null;
    return await linkFor(companyId, userId, owner.email, req);
  } catch (error) {
    await setStep(companyId, "owner", "failed", owner.email, sentence(error));
    return null;
  }
}
