import type { CompanyRole, ModuleKey } from "../contracts/core";
import type { Role, User } from "../types";

const HOME: Record<Role, string> = { admin: "/admin", sales_agent: "/agent", platform: "/platform" };
export const homeOf = (role: Role) => HOME[role];
/** What the home page is called, for the button on a page that is closed. */
export const HOME_LABEL: Record<Role, string> = { admin: "Overview", sales_agent: "Calling desk", platform: "Clients" };

/** The switchable modules, in the words people see. */
export const MODULES: { key: ModuleKey; label: string; hint: string }[] = [
  { key: "ai_insights", label: "AI call insights", hint: "Summaries, lead scores and coaching for recorded calls" },
  { key: "minutes", label: "Meeting minutes", hint: "Decisions and action items for teams that don't sell" },
  { key: "crm", label: "Pipeline and follow-ups", hint: "Deal stages, notes and a list of who to call today" },
  { key: "browser_calling", label: "Browser calling", hint: "Make and take calls on the company's own numbers" },
];

/** What a page or a menu item asks for. */
export interface Needs { module?: ModuleKey; roles?: CompanyRole[] }
/** Numbers & routing: the menu item and the page ask for the same things. */
export const NUMBERS_NEEDS: Needs = { module: "browser_calling", roles: ["owner", "admin"] };

/**
 * Why this person can't open something, or null when they can. This only decides what is shown: the database rules are what protects the data.
 * No workspace means closed.
 */
export function blockedBy(user: User, needs: Needs): "role" | "module" | "closed" | null {
  const workspace = user.workspace;
  if (!workspace) return "closed";
  if (needs.roles && !(workspace.role && needs.roles.includes(workspace.role))) return "role";
  if (needs.module && !workspace.modules.includes(needs.module)) return "module";
  return null;
}
