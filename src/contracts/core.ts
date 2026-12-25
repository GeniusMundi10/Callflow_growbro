// Shared by the screens, the API and the database tests. Owned by the lead: builders import it and never edit it.

export type CompanyRole = "owner" | "admin" | "manager" | "agent";
/** Always on: people, call log, contacts, phone sync. These are the switchable ones. */
export type ModuleKey = "ai_insights" | "minutes" | "crm" | "browser_calling";
export type CompanyStatus = "trial" | "active" | "past_due" | "suspended" | "cancelled";

export interface CompanySummary {
  id: string;
  name: string;
  status: CompanyStatus;
  /** Trial end, or the date staff extended access to. ISO, null = no end. */
  access_until: string | null;
  /** Off by default: only calls on the company's own numbers or company phones are stored. */
  upload_all_calls: boolean;
  /** Every date and time in the company's screens is shown in this zone. */
  timezone: string;
}

/** RPC my_context(): everything the app needs to know about the signed-in person. null = no access. */
export interface Workspace {
  /** GrowBro staff. They have no company and use /platform. */
  platform: boolean;
  company: CompanySummary | null;
  role: CompanyRole | null;
  agent_id: string | null;
  full_name: string;
  /** Team key; for a manager this is the team they see. */
  team: string | null;
  modules: ModuleKey[];
}

/** Every API error has this body. `message` is shown to people as it is. */
export interface ApiError { error: string; field?: string }
