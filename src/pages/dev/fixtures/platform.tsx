import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { CompanyStatus, ModuleKey } from "../../../contracts/core";
import type { CompanyAction, CompanyDetail, CompanyRow, NewPerson, Person, Plan, SetupStep } from "../../../contracts/platform";
import { ClientDetailView } from "../../platform/ClientDetailPage";
import { ClientsView } from "../../platform/ClientsPage";
import { NewClientView, type CreatedClient } from "../../platform/NewClientPage";
import type { Fixture } from ".";

// Every name here is made up.
const ago = (days: number, hours = 0) => new Date(Date.now() - days * 864e5 - hours * 36e5).toISOString();
const ahead = (days: number) => ago(-days);
const LONG = "Example International Import, Export and General Trading Company (Western Region) Private Limited";

const plans: Plan[] = [
  { id: "starter", name: "Starter", price_paise: 79900, included_minutes: 500, overage_paise: 300, modules: ["crm"], active: true, sort: 1 },
  { id: "growth", name: "Growth", price_paise: 129900, included_minutes: 2000, overage_paise: 250, modules: ["ai_insights", "crm"], active: true, sort: 2 },
  { id: "scale", name: "Scale", price_paise: 199900, included_minutes: 8000, overage_paise: 200, modules: ["ai_insights", "minutes", "crm", "browser_calling"], active: true, sort: 3 },
];

const company = (id: number, name: string, status: CompanyStatus, plan: 0 | 1 | 2 | null, people: number, seats: number, used: number, last: string | null, done = 5): CompanyRow => ({
  id: `c${id}`, name, status, access_until: status === "trial" ? ahead(9) : status === "past_due" ? ahead(6) : null, plan: plan === null ? null : { id: plans[plan].id, name: plans[plan].name },
  seats, people, minutes_used: used, minutes_included: plan === null ? 0 : plans[plan].included_minutes, last_call_at: last, calls_7d: last ? people * 41 : 0, steps_done: done, steps_total: 5, created_at: ago(40 + id * 9), timezone: "Asia/Kolkata",
});
const companies: CompanyRow[] = [
  company(1, "Demo Dental Care", "active", 1, 8, 10, 1240, ago(0, 1)),
  company(2, "Sample Spices", "trial", 0, 3, 5, 96, ago(0, 3), 4),
  company(3, "Example Exports", "active", 2, 22, 25, 6630, ago(0, 2)),
  company(4, "Placeholder Properties", "past_due", 1, 6, 8, 2140, ago(1, 2)),
  company(5, "Specimen Solar", "trial", 1, 1, 5, 0, null, 2),
  company(6, "Test Tutors", "active", 0, 5, 5, 431, ago(0, 5)),
  company(7, "Dummy Diagnostics", "suspended", 1, 7, 10, 380, ago(12)),
  company(8, "Mock Motors", "active", 1, 9, 12, 905, ago(1, 6)),
  company(9, "Trial Travels", "cancelled", null, 0, 5, 0, ago(63)),
];
const many = Array.from({ length: 60 }, (_, i) => ({ ...companies[i % 8], id: `m${i}`, name: i % 7 === 0 ? `${LONG} ${i + 1}` : `${companies[i % 8].name} ${i + 1}` }));

function Clients({ view }: { view: string | null }) {
  const navigate = useNavigate();
  return <ClientsView clients={view === "loading" || view === "error" ? undefined : view === "empty" ? [] : view === "long" ? many : companies} error={view === "error"} onRetry={() => {}} onOpen={(id) => navigate(`/platform/clients/${id}`)} onNew={() => navigate("/platform/new")} />;
}

const step = (key: SetupStep["key"], state: SetupStep["state"], detail: string | null = null, error: string | null = null): SetupStep => ({ key, state, detail, error, updated_at: ago(0, 1) });
const team: NewPerson[] = [
  { full_name: "Ravi Sample", email: "ravi@demo-dental.example", mobile: "9810000002", role: "manager", team: "sales" },
  { full_name: "Meera Example", email: "meera@demo-dental.example", mobile: "9810000003", role: "agent", team: "sales" },
  { full_name: "Kabir Test", email: "kabir@demo-dental.example", mobile: "98100", role: "agent", team: "front desk" },
];
// A person whose email starts with "taken@" is refused, like one that already has a login elsewhere; ?view=refused refuses everybody.
const addPeople = (view: string | null) => async (added: NewPerson[]) => {
  await new Promise((done) => window.setTimeout(done, 300));
  return added.map((p) => { const no = view === "refused" || p.email.startsWith("taken@"); return { email: p.email, ok: !no, link: no ? null : "https://callflow.example/set-password#t=sample-0a1b2c3d4e", error: no ? "This email already has a login." : null }; });
};
const filled = { name: "Demo Dental Care", industry: "clinic", owner: { full_name: "Asha Demo", email: "asha@demo-dental.example", mobile: "+91 98100 00001" }, plan_id: "growth", seats: "5", trial_days: "14", modules: ["ai_insights", "crm", "minutes"] as ModuleKey[], team };
const created = (failed: boolean): CreatedClient => ({
  id: "c1",
  steps: [step("company", "done", "Growth, 14-day trial"), step("owner", "done", "Link ready to send"), step("defaults", "done", "Clinic starting point"), failed ? step("team", "failed", null, "The email meera@demo-dental.example is already used by another client.") : step("team", "done", "2 of 2 logins"), step("phone", "skipped", "Needs a Plivo account")],
  links: [
    { name: "Asha Demo", email: "asha@demo-dental.example", role: "owner", link: "https://callflow.example/set-password#t=sample-1f0c2e7a9b", error: null },
    { name: "Ravi Sample", email: "ravi@demo-dental.example", role: "manager", link: "https://callflow.example/set-password#t=sample-7d3b51c0e4", error: null },
    { name: "Meera Example", email: "meera@demo-dental.example", role: "agent", link: failed ? null : "https://callflow.example/set-password#t=sample-c92a6f4e18", error: failed ? "This email already has a login" : null },
  ],
});

/** ?view=done | failed | refused show what comes after Create; ?step=owner|plan|team|review opens a later step, filled in; &clean=1 leaves out the one team row with a mistake. */
function NewClient({ view, at, clean }: { view: string | null; at: string | null; clean: boolean }) {
  const navigate = useNavigate();
  const [result, setResult] = useState<CreatedClient | null>(view === "done" || view === "failed" ? created(view === "failed") : null);
  const [creating, setCreating] = useState(false);
  const name = view === "long" ? LONG : filled.name;
  const good = { ...filled, name, team: view === "long" ? Array.from({ length: 24 }, (_, i) => ({ ...team[1], full_name: `Meera Example With A Rather Long Name ${i + 1}`, email: `a.very.long.address.${i + 1}@demo-dental.example`, mobile: `98200000${String(i + 10)}` })) : at === "review" || clean ? team.slice(0, 2) : team };
  return <NewClientView plans={view === "loading" || view === "error" ? undefined : view === "empty" ? [] : plans} error={view === "error"} onRetry={() => {}} creating={creating} created={result}
    createError={view === "refused" ? REFUSED : null} onAddPeople={addPeople(null)} initialDraft={at || view ? good : undefined} initialStep={(at as "owner" | null) ?? undefined}
    onCreate={() => { setCreating(true); window.setTimeout(() => { setCreating(false); setResult(created(false)); }, 700); }}
    onRetryStep={() => setResult(created(false))} onOpenClient={(id) => navigate(`/platform/clients/${id}`)} />;
}
const REFUSED = { error: "Another client already uses this owner's email.", field: "owner.email" };

const person = (i: number, full_name: string, role: Person["role"], seen: string | null, active = true): Person => ({ user_id: `u${i}`, agent_id: null, full_name, email: `${full_name.split(" ")[0].toLowerCase()}@demo-dental.example`, mobile: `98100000${10 + i}`, role, team: "sales", active, last_sign_in_at: seen });
function detail(id: string, long: boolean): CompanyDetail {
  const row = companies.find((c) => c.id === id) ?? many.find((c) => c.id === id) ?? companies[0];
  const waiting = row.steps_done < 5;
  return {
    company: { ...row, people: long ? 40 : 5, seats: long ? 40 : row.seats, steps_done: waiting ? 3 : 4, name: long ? LONG : row.name, industry: "clinic", gstin: null, upload_all_calls: false },
    teams: [{ key: "sales", name: "Sales" }, { key: "hr", name: "HR" }, { key: "ops", name: "Operations" }],
    steps: [step("company", "done", `${row.plan?.name ?? "No"} plan`), step("owner", "done", "Signed in for the first time"), step("defaults", "done", "Clinic starting point"), waiting ? step("team", "failed", null, "1 of 3 logins failed: the mobile number is already in use.") : step("team", "done", "4 logins"), step("phone", "waiting", "Waiting for Plivo's paper check (KYC)")],
    people: long ? Array.from({ length: 40 }, (_, i) => person(i, `Person With A Rather Long Name Number ${i + 1}`, i ? "agent" : "owner", i % 3 ? ago(i) : null))
      : [person(1, "Asha Demo", "owner", ago(0, 4)), person(2, "Ravi Sample", "manager", ago(1)), person(3, "Meera Example", "agent", ago(0, 2)), person(4, "Kabir Test", "agent", null), person(5, "Nila Trial", "agent", ago(30), false)],
    modules: [{ key: "ai_insights", enabled: true, source: "plan" }, { key: "minutes", enabled: true, source: "override" }, { key: "crm", enabled: true, source: "plan" }, { key: "browser_calling", enabled: false, source: "plan" }],
    phone: { provider: "plivo", status: "kyc_pending", numbers: 0, extensions: 0, last_checked_at: ago(0, 6), last_error: null },
    health: { failed_uploads_7d: 3, failed_analyses_7d: 0, waiting_analyses: 2 },
    audit: [
      { id: 5, at: ago(0, 6), actor: "Staff One", action: "module.switched_on", target: "Meeting minutes" }, { id: 4, at: ago(3, 2), actor: "Staff One", action: "access.extended", target: "14 days, paid by bank transfer" },
      { id: 3, at: ago(8), actor: "Asha Demo", action: "person.added", target: "Kabir Test" }, { id: 2, at: ago(49), actor: "Staff Two", action: "person.link_created", target: "Asha Demo" }, { id: 1, at: ago(49, 1), actor: "Staff Two", action: "company.created", target: null },
    ],
  };
}
/** ?slow=1 makes every save take a while, to see what the screen does meanwhile. ?view=refused turns every save down. */
function Detail({ view, slow }: { view: string | null; slow: boolean }) {
  const { id = "c1" } = useParams();
  const [client, setClient] = useState<CompanyDetail | undefined>(() => (view === "loading" || view === "error" ? undefined : view === "empty" ? { ...detail("c5", false), people: [], audit: [], phone: { ...detail("c5", false).phone, provider: "none", status: "not_connected" } } : detail(id, view === "long")));
  const act = async (action: CompanyAction) => {
    await new Promise((done) => window.setTimeout(done, slow ? 1500 : 0));
    if (view === "refused") throw new Error("Couldn't save that. Try again.");
    if (action.action === "new_link" || action.action === "replace_owner") return { link: "https://callflow.example/set-password#t=sample-0a1b2c3d4e" };
    setClient((c) => c && (action.action === "set_module" ? { ...c, modules: c.modules.map((m) => (m.key === action.module ? { ...m, enabled: action.enabled, source: "override" as const } : m)) }
      : action.action === "suspend" || action.action === "resume" ? { ...c, company: { ...c.company, status: action.action === "suspend" ? "suspended" : "active" } }
      : action.action === "extend" ? { ...c, company: { ...c.company, access_until: action.until } } : action.action === "retry_step" ? { ...c, steps: c.steps.map((s) => (s.key === action.step ? { ...s, state: "done", error: null, detail: "3 logins" } : s)) } : c));
  };
  return <ClientDetailView client={client} plans={plans} error={view === "error"} onRetry={() => {}} onAction={act} onAddPeople={addPeople(view)} />;
}

const platform: Fixture = {
  screens: {
    "/platform": (query) => <Clients view={query.get("view")} />,
    "/platform/new": (query) => <NewClient view={query.get("view")} at={query.get("step")} clean={query.get("clean") === "1"} />,
    "/platform/clients/:id": (query) => <Detail view={query.get("view")} slow={query.get("slow") === "1"} />,
  },
};
export default platform;
