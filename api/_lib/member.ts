import type { CompanyRole, CompanyStatus } from "../../src/contracts/core.js";
import { companyDb, HttpError, systemDb, type CompanyDb } from "./db.js";

export interface Member {
  userId: string; email: string; fullName: string;
  companyId: string; companyStatus: CompanyStatus;
  role: CompanyRole; agentId: string | null; team: string | null;
  /** This person's company, and nothing else. */
  db: CompanyDb;
}

export function bearer(req: any): string {
  const value = String(req.headers?.authorization ?? "");
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

async function signedIn(req: any) {
  const token = bearer(req);
  const user = token ? await systemDb.userOf(token) : null;
  if (!user) throw new HttpError(401, "Please sign in again.");
  return { ...user, token };
}

/**
 * The signed-in person and their company. The company always comes from here, never from the request.
 * `write` refuses while the company is suspended or cancelled.
 */
export async function requireMember(req: any, options: { roles?: CompanyRole[]; write?: boolean } = {}): Promise<Member> {
  const user = await signedIn(req);
  // The same function the database's own rules use, so a person the database refuses is refused here too.
  const [row] = await systemDb.rpc<Array<{ company_id: string; role: CompanyRole; agent_id: string | null; team: string | null; full_name: string; can_write: boolean; status: CompanyStatus }>>("membership_of", { p_user: user.id });
  if (!row) throw new HttpError(403, "This account has no access. Ask your administrator.");
  if (options.roles && !options.roles.includes(row.role)) throw new HttpError(403, "Your role can't do this.");
  if (options.write && !row.can_write) throw new HttpError(402, "Your company's account is paused. Ask the owner to renew it.");
  return { userId: user.id, email: user.email, fullName: row.full_name, companyId: row.company_id, companyStatus: row.status, role: row.role, agentId: row.agent_id, team: row.team, db: companyDb(row.company_id) };
}

/** May this person act on work that belongs to `agentId`? Owners and admins on all of it, a manager on their team's, an agent on their own. */
export async function mayActFor(member: Member, agentId: string | null | undefined): Promise<boolean> {
  if (member.role === "owner" || member.role === "admin") return true;
  if (!agentId) return false;
  if (agentId === member.agentId) return true;
  if (member.role !== "manager" || !member.team) return false;
  return (await member.db.query(`sales_agents?id=eq.${encodeURIComponent(agentId)}&team=eq.${encodeURIComponent(member.team)}&select=id`)).length > 0;
}

/** GrowBro staff, signed in with a second factor. */
export async function requirePlatform(req: any): Promise<{ userId: string; email: string; fullName: string }> {
  const user = await signedIn(req);
  const rows = await systemDb.query<Array<{ full_name: string }>>(`platform_admins?user_id=eq.${user.id}&active=eq.true&select=full_name&limit=1`);
  if (!rows[0]) throw new HttpError(403, "This area is for GrowBro staff.");
  // The token was just accepted by the auth server, so its contents can be read. aal2 = second factor used.
  const claims = JSON.parse(Buffer.from(user.token.split(".")[1] ?? "", "base64url").toString() || "{}") as { aal?: string };
  if (claims.aal !== "aal2") throw new HttpError(403, "Confirm your second sign-in step first.", "mfa");
  return { userId: user.id, email: user.email, fullName: rows[0].full_name };
}

/** Who changed what. `companyId` null = something about GrowBro itself. */
export async function audit(entry: { companyId: string | null; actorId: string | null; kind: "staff" | "member" | "system"; action: string; target?: string | null; detail?: Record<string, unknown> }) {
  await systemDb.query("audit_log", {
    method: "POST", headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ company_id: entry.companyId, actor_user_id: entry.actorId, actor_kind: entry.kind, action: entry.action, target: entry.target ?? null, detail: entry.detail ?? {} }),
  });
}
