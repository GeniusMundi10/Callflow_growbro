import { useRef, useState } from "react";
import { CalendarBlank, Crown, Pause, Play, Plus, Swap, Users } from "@phosphor-icons/react";
import type { CompanyAction, CompanyDetail, NewPerson, Person, PersonResult, Plan } from "../../contracts/platform";
import type { ModuleKey } from "../../contracts/core";
import { Modal } from "../../components/Modal";
import { day, dayTime, endOfDay } from "../../ledger/format";
import { ActionsMenu, Banner, Button, CheckRow, ConfirmDialog, CopyLink, EmptyState, Facts, Field, Meter, Page, Section, SidePanel, Skeleton, StatusPill, Table, TextInput, Toggle, type Column } from "../../ledger/ui";
import { MODULES } from "../../routes/access";
import { endDateNote } from "./endDate";
import { PersonPanel, Problem } from "./PersonPanel";
import { PlanPicker } from "./PlanPicker";
import { SetupSteps } from "./SetupSteps";
import { roleLabel, whole } from "./team";
import { useRuns } from "./useRuns";

const PHONE: Record<CompanyDetail["phone"]["status"], string> = { not_connected: "Not connected", kyc_pending: "Waiting for Plivo's paper check (KYC)", connected: "Connected, not tested yet", ready: "Ready", error: "Needs attention" };
/** "module.switched_on" reads "Module switched on". */
const words = (action: string) => { const text = action.replace(/[._]+/g, " "); return text[0].toUpperCase() + text.slice(1); };

type Dialog = "extend" | "plan" | "suspend" | "resume" | "person" | "owner" | null;
/** A person the server refused, kept so they can be fixed and tried again. */
interface Refused { id: string; person: NewPerson; error: string }

/** `client` undefined = loading. `onAction` rejects with a message to show beside the control; for new_link and replace_owner it resolves to the link.
 * It should resolve once the new details are in `client`: a switch holds its new position until then. onAddPeople answers per person. */
export function ClientDetailView({ client, plans, error, onRetry, onAction, onAddPeople }: { client?: CompanyDetail; plans?: Plan[]; error?: boolean; onRetry: () => void; onAction: (action: CompanyAction) => Promise<{ link?: string | null } | void>; onAddPeople: (people: NewPerson[]) => Promise<PersonResult[]> }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const runs = useRuns();
  const [link, setLink] = useState<{ person: Pick<Person, "full_name" | "email">; url: string } | null>(null);
  const [want, setWant] = useState<Partial<Record<ModuleKey, boolean>>>({}); // where a switch is going while its change is being saved
  const [refused, setRefused] = useState<Refused[]>([]);
  const [fixFrom, setFixFrom] = useState<Refused | null>(null); // the refused person the open panel started from, if any
  const trying = useRef<string | null>(null); // the Refused entry the open panel is working on, readable inside a reply that arrives later

  const back = { to: "/platform", label: "Clients" };
  if (!client) return <Page title="Client" back={back}>{error ? <Banner tone="danger" action={{ label: "Try again", onClick: onRetry }}>Couldn't load this client. Try again.</Banner> : <Skeleton rows={8} />}</Page>;

  const { company, steps, people, modules, phone, health, audit, teams } = client;
  const zone = company.timezone;
  const open = (next: Dialog) => { if (next) runs.clear(next); trying.current = null; setFixFrom(null); setDialog(next); };
  // A late answer closes only the dialog that asked, never one opened since.
  const act = async (key: string, action: CompanyAction, closes?: Dialog) => {
    const outcome = await runs.run(key, async () => (await onAction(action)) ?? {});
    if (outcome.ok && closes) setDialog((now) => (now === closes ? null : now));
    return outcome.ok ? outcome.value : undefined;
  };
  const newLink = async (person: Person) => { const url = (await act(`link:${person.user_id}`, { action: "new_link", user_id: person.user_id }))?.link; if (url) setLink({ person, url }); };
  const setModule = async (module: ModuleKey, enabled: boolean) => {
    setWant((all) => ({ ...all, [module]: enabled }));
    await act(`module:${module}`, { action: "set_module", module, enabled }); // on failure the switch goes back by itself and the message stays beside it
  };

  const addPerson = async (person: NewPerson) => {
    const was = trying.current;
    const outcome = await runs.run("person", async () => {
      const [result] = await onAddPeople([person]);
      if (!result?.ok) throw new Error(result?.error ?? "That didn't work. Try again.");
      return result;
    });
    if (outcome.ok) {
      setRefused((all) => all.filter((r) => r.id !== was));
      setDialog((now) => (now === "person" ? null : now));
      if (outcome.value.link) setLink({ person, url: outcome.value.link });
    } else {
      const id = was ?? crypto.randomUUID();
      trying.current = id;
      setRefused((all) => (all.some((r) => r.id === id) ? all.map((r) => (r.id === id ? { id, person, error: outcome.message } : r)) : [...all, { id, person, error: outcome.message }]));
    }
  };
  const replaceOwner = async (owner: NewPerson, reason: string) => {
    const url = (await act("owner", { action: "replace_owner", full_name: owner.full_name, email: owner.email, mobile: owner.mobile, reason }, "owner"))?.link;
    if (url) setLink({ person: owner, url });
  };

  const setupDone = steps.every((s) => s.state === "done" || s.state === "skipped");
  const trouble = health.failed_uploads_7d + health.failed_analyses_7d > 0;
  const stepKey = (key: string) => `step:${key}`;
  const stepProblem = steps.map((s) => runs.problem(stepKey(s.key))).find(Boolean);
  const columns: Column<Person>[] = [
    { key: "name", header: "Name", width: "44%", cell: (p) => <><span style={{ fontWeight: 500 }}>{p.full_name}</span><span className="lg-sub">{p.email}</span></>, mobile: "title" },
    { key: "role", header: "Role", cell: (p) => <>{roleLabel(p.role)}{!p.active && <span className="lg-sub">Login off</span>}</>, mobile: "aside" },
    { key: "seen", header: "Last sign-in", align: "right", cell: (p) => <span className="lg-num">{p.last_sign_in_at ? day(p.last_sign_in_at, zone) : "Never"}</span> },
    { key: "link", header: "", align: "right", cell: (p) => p.active && <div className="lg-cellstack"><Button variant="outline" sm busy={runs.busy(`link:${p.user_id}`)} aria-label={`New link for ${p.full_name}`} onClick={() => void newLink(p)}>{runs.busy(`link:${p.user_id}`) ? "Making…" : "New link"}</Button>{runs.problem(`link:${p.user_id}`) && <Problem text={runs.problem(`link:${p.user_id}`)!} />}</div>, mobile: "bare" },
  ];
  const others = people.map((p) => ({ full_name: p.full_name, email: p.email, mobile: p.mobile ?? "" }));

  return <Page title={company.name} eyebrow={`Client since ${day(company.created_at, zone)}`} badge={<StatusPill status={company.status} />} back={back} actions={<ActionsMenu label="Actions" items={[
    { label: "Change end date", icon: CalendarBlank, onClick: () => open("extend") },
    { label: "Change plan", icon: Swap, onClick: () => open("plan") },
    { label: "Replace owner", icon: Crown, onClick: () => open("owner") },
    company.status === "suspended" ? { label: "Resume", icon: Play, onClick: () => open("resume") } : { label: "Suspend", icon: Pause, danger: true, onClick: () => open("suspend") },
  ]} />}>
    {error && <Banner tone="warn" action={{ label: "Try again", onClick: onRetry }}>Couldn't refresh. You may be looking at older details.</Banner>}
    {company.status === "suspended" && <Banner tone="warn" action={{ label: "Resume", onClick: () => open("resume") }}>Suspended. People can still read their calls, but nothing new is saved or analysed.</Banner>}
    {company.status === "past_due" && <Banner tone="warn" action={{ label: "Change end date", onClick: () => open("extend") }}>Payment is due{company.access_until ? `. Access ends on ${day(company.access_until, zone)}` : ""}.</Banner>}

    <div className="lg-two">
      <div>
        <Section title="Setup" aside={setupDone ? "Finished" : `${company.steps_done} of ${company.steps_total} done`}>
          <SetupSteps steps={steps} busy={steps.some((s) => runs.busy(stepKey(s.key)))} onRetry={(step) => void act(stepKey(step), { action: "retry_step", step })} />
          {stepProblem && <Problem text={stepProblem} />}
        </Section>
        <Section title="People" aside={<span className="lg-count">{company.people} of {company.seats} seats</span>}>
          {people.length ? <Table label="People" columns={columns} rows={people} rowKey={(p) => p.user_id} /> : <EmptyState icon={Users} title="No logins yet">They appear here once the owner's login is created.</EmptyState>}
          {refused.length > 0 && <>
            <p className="lg-sub" style={{ margin: "18px 0 0" }}>Not added yet</p>
            <ul className="lg-list">{refused.map((r) => <li key={r.id}><div className="grow"><span>{r.person.full_name}</span><span className="lg-sub">{r.person.email}</span><span className="lg-fielderr">{r.error}</span></div>
              <Button variant="outline" size={34} aria-label={`Fix and try again: ${r.person.full_name}`} onClick={() => { runs.clear("person"); trying.current = r.id; setFixFrom(r); setDialog("person"); }}>Fix and try again</Button></li>)}</ul>
          </>}
          <div style={{ marginTop: 14 }}><Button variant="outline" onClick={() => open("person")}><Plus size={16} />Add person</Button></div>
        </Section>
        <Section title="Recent changes">
          {audit.length ? <ul className="lg-list">{audit.map((entry) => <li key={entry.id}><div className="grow"><span>{words(entry.action)}{entry.target && `: ${entry.target}`}</span><span className="lg-sub">{entry.actor}</span></div><span className="lg-num lg-sub">{dayTime(entry.at, zone)}</span></li>)}</ul> : <p className="lg-colnone">Nothing yet.</p>}
        </Section>
      </div>
      <div>
        <Section title="Usage" aside="This month">
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0 14px", borderBottom: "1px solid var(--hairline)" }}><span className="lg-sub">AI minutes</span><Meter used={company.minutes_used} included={company.minutes_included} label="AI minutes used" /></div>
          <Facts items={[
            { label: "Plan", value: company.plan?.name ?? "No plan" },
            { label: "Access until", value: company.access_until ? <span className="lg-num">{day(company.access_until, zone)}</span> : "No end date" },
            { label: "Calls, last 7 days", value: <span className="lg-num">{company.calls_7d.toLocaleString("en-IN")}</span> },
            { label: "Last call", value: <span className="lg-num">{company.last_call_at ? dayTime(company.last_call_at, zone) : "None yet"}</span> },
          ]} />
        </Section>
        <Section title="Modules">
          <ul className="lg-list">{MODULES.map((info) => {
            const module = modules.find((m) => m.key === info.key), key = `module:${info.key}`, busy = runs.busy(key);
            return <li key={info.key}><div className="grow"><span>{info.label}</span>{module?.source === "override" && <span className="lg-sub">Set by GrowBro, not by the plan</span>}{runs.problem(key) && <Problem text={runs.problem(key)!} />}</div>
              <Toggle label={info.label} busy={busy} checked={busy ? want[info.key] ?? !!module?.enabled : !!module?.enabled} onChange={(enabled) => void setModule(info.key, enabled)} /></li>;
          })}</ul>
        </Section>
        <Section title="Phone">
          {phone.provider === "none" ? <p className="lg-para">No phone service yet. Calls still arrive from people's own phones through phone sync.</p> : <Facts items={[
            { label: "Service", value: phone.provider === "plivo" ? "Plivo" : "Asterisk" }, { label: "Status", value: <span className={phone.status === "error" ? "lg-late" : undefined}>{PHONE[phone.status]}</span> },
            { label: "Numbers", value: <span className="lg-num">{phone.numbers}</span> }, { label: "Browser lines", value: <span className="lg-num">{phone.extensions}</span> }, { label: "Last checked", value: <span className="lg-num">{dayTime(phone.last_checked_at, zone)}</span> },
          ]} />}
          {phone.last_error && <p className="lg-fielderr" style={{ margin: "12px 0 0" }}>{phone.last_error}</p>}
        </Section>
        <Section title="Health" aside={trouble ? undefined : "No problems"}><Facts items={[
          { label: "Failed uploads, 7 days", value: <span className={`lg-num ${health.failed_uploads_7d ? "lg-late" : ""}`}>{health.failed_uploads_7d}</span> },
          { label: "Failed analyses, 7 days", value: <span className={`lg-num ${health.failed_analyses_7d ? "lg-late" : ""}`}>{health.failed_analyses_7d}</span> },
          { label: "Waiting for analysis", value: <span className="lg-num">{health.waiting_analyses}</span> },
        ]} /></Section>
      </div>
    </div>

    <ConfirmDialog open={dialog === "suspend"} onClose={() => open(null)} title={`Suspend ${company.name}?`} confirmLabel="Suspend" busyLabel="Suspending…" danger busy={runs.busy("suspend")} reasonLabel="Reason (kept in the record)" onConfirm={(reason) => void act("suspend", { action: "suspend", reason }, "suspend")}>
      Its {company.people} people can still read their calls, but new calls aren't saved or analysed until you resume.{runs.problem("suspend") && <Problem text={runs.problem("suspend")!} />}
    </ConfirmDialog>
    <ConfirmDialog open={dialog === "resume"} onClose={() => open(null)} title={`Resume ${company.name}?`} confirmLabel="Resume" busyLabel="Resuming…" busy={runs.busy("resume")} reasonLabel="Reason (kept in the record)" onConfirm={(reason) => void act("resume", { action: "resume", reason }, "resume")}>
      New calls are saved and analysed again straight away.{runs.problem("resume") && <Problem text={runs.problem("resume")!} />}
    </ConfirmDialog>
    {dialog === "extend" && <EndDatePanel zone={zone} until={company.access_until} busy={runs.busy("extend")} problem={runs.problem("extend")} onClose={() => open(null)} onSave={(until, reason) => void act("extend", { action: "extend", until, reason }, "extend")} />}
    {dialog === "plan" && <PlanPanel plans={plans} company={company} busy={runs.busy("plan")} problem={runs.problem("plan")} onClose={() => open(null)} onSave={(plan_id, seats) => void act("plan", { action: "set_plan", plan_id, seats }, "plan")} />}
    {dialog === "person" && <PersonPanel initial={fixFrom?.person} others={others} teams={teams} full={company.people >= company.seats && !fixFrom ? company.seats : null} busy={runs.busy("person")} problem={runs.problem("person") ?? fixFrom?.error ?? null} onClose={() => open(null)} onSave={(person) => void addPerson(person)} />}
    {dialog === "owner" && <PersonPanel owner others={others} teams={teams} full={null} busy={runs.busy("owner")} problem={runs.problem("owner")} onClose={() => open(null)} onSave={(person, reason) => void replaceOwner(person, reason)} />}
    <Modal open={!!link} onClose={() => setLink(null)} title="New sign-in link" wide>
      {link && <><p className="lg-dialogtext" style={{ margin: 0 }}>Send this to {link.person.full_name}. It opens a page where they choose a password. It's shown only once.</p><CopyLink name={link.person.full_name} note={link.person.email} url={link.url} /></>}
    </Modal>
  </Page>;
}

function EndDatePanel({ zone, until, busy, problem, onClose, onSave }: { zone: string; until: string | null; busy: boolean; problem: string | null; onClose: () => void; onSave: (until: string | null, reason: string) => void }) {
  const [none, setNone] = useState(false);
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: zone });
  const note = endDateNote(until, none ? null : date || undefined, zone);
  const changes = none ? until !== null : !!date && date >= today && note !== "The same day as now";
  return <SidePanel open locked={busy} onClose={onClose} title="Change end date" footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button busy={busy} disabled={!changes || !reason.trim()} onClick={() => onSave(none ? null : endOfDay(date, zone), reason.trim())}>{busy ? "Saving…" : "Save end date"}</Button></>}>
    <div className="lg-form">
      <Field label="Access until the end of" hint={until ? `Now ends on ${day(until, zone)}` : "This client has no end date now"}><TextInput type="date" mono min={today} disabled={none || busy} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <CheckRow label="No end date" hint="Access carries on until you set one" checked={none} disabled={busy} onChange={setNone} />
      {note && <p role="status" className="lg-dialogtext" style={{ margin: 0 }}>{note}</p>}
      <Field label="Reason" hint="For example, paid by bank transfer. It's kept in the record."><TextInput value={reason} maxLength={300} readOnly={busy} onChange={(e) => setReason(e.target.value)} /></Field>
      {problem && <Problem text={problem} />}
    </div>
  </SidePanel>;
}

function PlanPanel({ plans, company, busy, problem, onClose, onSave }: { plans?: Plan[]; company: CompanyDetail["company"]; busy: boolean; problem: string | null; onClose: () => void; onSave: (planId: string, seats: number) => void }) {
  const [planId, setPlanId] = useState(company.plan?.id ?? "");
  const [seats, setSeats] = useState(String(company.seats));
  const valid = whole(seats, 1, 1000), count = valid ? Number(seats) : 0;
  const least = Math.max(1, company.people);
  const mistake = !valid ? "Enter 1 to 1,000" : count < least ? `${company.people} people have a login, so at least ${least} seats` : null;
  return <SidePanel open locked={busy} onClose={onClose} title="Change plan" footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button busy={busy} disabled={!planId || !!mistake || (planId === company.plan?.id && count === company.seats)} onClick={() => onSave(planId, count)}>{busy ? "Saving…" : "Save plan"}</Button></>}>
    <div className="lg-form">
      {plans ? <PlanPicker plans={plans} value={planId} onChange={(plan) => setPlanId(plan.id)} /> : <Skeleton rows={3} />}
      <Field label="Seats" error={mistake}><TextInput mono inputMode="numeric" readOnly={busy} value={seats} onChange={(e) => setSeats(e.target.value)} /></Field>
      {problem && <Problem text={problem} />}
    </div>
  </SidePanel>;
}

/** Shown in its loading state until stream 3A connects GET /api/platform/companies/:id. */
export default function ClientDetailPage() {
  return <ClientDetailView onRetry={() => {}} onAction={async () => {}} onAddPeople={async () => []} />;
}
