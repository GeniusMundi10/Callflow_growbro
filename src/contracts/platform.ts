import type { CompanyRole, CompanyStatus, ModuleKey } from "./core.js";

// GrowBro console. All routes need a platform admin signed in with two factors: 401 signed out, 403 anyone else.

export type StepKey = "company" | "owner" | "defaults" | "team" | "phone";
/** waiting = needs somebody outside (Plivo KYC, a person setting a password). */
export type StepState = "pending" | "running" | "done" | "failed" | "waiting" | "skipped";
export interface SetupStep { key: StepKey; state: StepState; detail: string | null; error: string | null; updated_at: string }

/** GET /api/platform/companies -> { companies: CompanyRow[] } */
export interface CompanyRow {
  id: string; name: string; status: CompanyStatus; access_until: string | null;
  plan: { id: string; name: string } | null;
  seats: number; people: number;
  minutes_used: number; minutes_included: number;
  last_call_at: string | null; calls_7d: number;
  steps_done: number; steps_total: number;
  created_at: string;
  timezone: string;
}

export interface NewPerson { full_name: string; email: string; mobile: string; role: CompanyRole; team: string }

/** POST /api/platform/companies. Repeating the same request_key returns the same company, never a second one. */
export interface NewCompany {
  request_key: string; name: string; industry: string; gstin: string | null; timezone: string;
  owner: { full_name: string; email: string; mobile: string };
  plan_id: string; seats: number; trial_days: number; modules: ModuleKey[];
}
/** 201. Passwords are never created or shown by staff: they send a link, `<site>/set-password#t=<token>`. It works once and stops working after
 * a while; staff can make a new one any time. The token sits after "#" so it reaches no server log. The page trades it for a session with
 * POST <supabase>/auth/v1/verify {type: "recovery", token_hash: <token>}, only when the person presses the button: chat apps open links by themselves. */
export interface NewCompanyResult { company_id: string; steps: SetupStep[]; owner_link: string | null }

export interface Person {
  user_id: string; agent_id: string | null; full_name: string; email: string; mobile: string | null;
  role: CompanyRole; team: string | null; active: boolean; last_sign_in_at: string | null;
}

/** GET /api/platform/companies/:id */
export interface CompanyDetail {
  company: CompanyRow & { industry: string; gstin: string | null; upload_all_calls: boolean };
  /** The teams a person can be put in. */
  teams: { key: string; name: string }[];
  steps: SetupStep[];
  people: Person[];
  modules: { key: ModuleKey; enabled: boolean; source: "plan" | "override" }[];
  phone: { provider: "none" | "plivo" | "asterisk"; status: "not_connected" | "kyc_pending" | "connected" | "ready" | "error"; numbers: number; extensions: number; last_checked_at: string | null; last_error: string | null };
  health: { failed_uploads_7d: number; failed_analyses_7d: number; waiting_analyses: number };
  audit: { id: number; at: string; actor: string; action: string; target: string | null }[];
}

/** POST /api/platform/companies/:id/people {people: NewPerson[]} -> { results: PersonResult[] }, in the same order. One bad row never blocks the others. */
export interface PersonResult { email: string; ok: boolean; link: string | null; error: string | null }

/** POST /api/platform/companies/:id/action -> { company: CompanyDetail, link?: string | null }. link: only for new_link, replace_owner and retry_step "owner". */
export type CompanyAction =
  | { action: "retry_step"; step: StepKey }
  | { action: "suspend" | "resume"; reason: string }
  /** until null = no end date. */
  | { action: "extend"; until: string | null; reason: string }
  | { action: "set_module"; module: ModuleKey; enabled: boolean }
  | { action: "set_plan"; plan_id: string; seats: number }
  | { action: "new_link"; user_id: string }
  | { action: "replace_owner"; full_name: string; email: string; mobile: string; reason: string };

/** price_paise is per seat per month, before GST. included_minutes is per company per month, whatever the seats.
 * GET /api/platform/plans -> { plans: Plan[] }; PUT the same shape to save one. Money is always whole paise. */
export interface Plan {
  id: string; name: string; price_paise: number; included_minutes: number; overage_paise: number;
  modules: ModuleKey[]; active: boolean; sort: number;
}
