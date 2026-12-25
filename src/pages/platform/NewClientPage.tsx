import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus, Trash, UploadSimple } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import type { ApiError, CompanyRole, ModuleKey } from "../../contracts/core";
import type { NewCompany, NewPerson, PersonResult, Plan, SetupStep, StepKey } from "../../contracts/platform";
import { groupPhone, money } from "../../ledger/format";
import { Banner, Button, CheckRow, ConfirmDialog, CopyLink, Facts, Field, IconButton, Page, Section, Select, SidePanel, Skeleton, Stepper, Table, TextArea, TextInput, type Column, type StepperState } from "../../ledger/ui";
import { MODULES } from "../../routes/access";
import { PersonPanel } from "./PersonPanel";
import { PlanPicker, planLine } from "./PlanPicker";
import { SetupSteps } from "./SetupSteps";
import { NEW_COMPANY_TEAMS, ROLES, checkPerson, cleanMobile, isEmail, listSummary, looksBinary, parseTeam, roleLabel, whole, type ParsedPerson, type PersonErrors } from "./team";
import { useRuns } from "./useRuns";

// The starting points in supabase/saas/seed.sql. ponytail: typed here because no route lists them; read them from the server once there are more.
const INDUSTRIES = [{ value: "general_sales", label: "Sales, any industry" }, { value: "professional_services", label: "Professional services" }, { value: "clinic", label: "Clinic or healthcare" }];
const TIMEZONE = "Asia/Kolkata"; // this release is India only
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const STEPS = ["company", "owner", "plan", "team", "review"] as const;
type Step = (typeof STEPS)[number];
const STEP_LABEL: Record<Step, string> = { company: "Company", owner: "Owner", plan: "Modules and plan", team: "Team", review: "Review" };

type TeamRow = ParsedPerson & { id: string };
interface Draft {
  name: string; industry: string; gstin: string;
  owner: { full_name: string; email: string; mobile: string };
  plan_id: string; seats: string; trial_days: string; modules: ModuleKey[];
  team: TeamRow[];
}
const blank = (person?: ParsedPerson): TeamRow => ({ full_name: "", email: "", mobile: "", role: "agent", team: NEW_COMPANY_TEAMS[0].key, ...person, id: crypto.randomUUID() });
const isBlank = (p: TeamRow) => !p.full_name.trim() && !p.email.trim() && !p.mobile.trim();

// What the person has typed survives a reload or a stray refresh, until the client exists. It holds no links: those only exist once Create has worked.
const STORE = "callflow.newclient.draft.v1";
interface Saved { key: string; step: Step; visited: Step[]; draft: Draft }
function restore(): Saved | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Saved | null;
    return saved && typeof saved.key === "string" && STEPS.includes(saved.step) && Array.isArray(saved.draft?.team) && saved.draft.owner ? saved : null;
  } catch { return null; }
}

/** Everything the result screen shows. `links` holds one entry per person, the owner first. */
export interface CreatedClient { id: string; steps: SetupStep[]; links: { name: string; email: string; role: CompanyRole; link: string | null; error: string | null }[] }

/** Field names match the API's `field`, so an error from the server lands on the right step. */
function check(draft: Draft): Record<Step, Record<string, string>> {
  const company: Record<string, string> = {}, owner: Record<string, string> = {}, plan: Record<string, string> = {}, team: Record<string, string> = {};
  if (draft.name.trim().length < 2) company.name = "Enter the company's name";
  if (draft.gstin.trim() && !GSTIN.test(draft.gstin.trim().toUpperCase())) company.gstin = "A GSTIN has 15 characters, like 07AAAAA0000A1Z5";
  if (draft.owner.full_name.trim().length < 2) owner["owner.full_name"] = "Enter their full name";
  if (!isEmail(draft.owner.email)) owner["owner.email"] = "Enter a valid email";
  if (!cleanMobile(draft.owner.mobile)) owner["owner.mobile"] = "Enter a 10-digit mobile number";
  if (!draft.plan_id) plan.plan_id = "Choose a plan";
  if (!whole(draft.seats, 1, 1000)) plan.seats = "Enter 1 to 1,000";
  if (!whole(draft.trial_days, 0, 90)) plan.trial_days = "Enter 0 to 90";
  const people = draft.team.filter((p) => !isBlank(p));
  const bad = people.filter((p) => Object.keys(rowErrors(p, draft)).length).length;
  if (bad) team.team = `${bad} ${bad === 1 ? "person needs" : "people need"} fixing before you continue.`;
  if (whole(draft.seats, 1, 1000) && people.length + 1 > Number(draft.seats)) team.seats = `Not enough seats for everyone. Set seats to ${people.length + 1} to continue.`;
  return { company, owner, plan, team, review: {} };
}
const rowErrors = (row: TeamRow, draft: Draft): PersonErrors => checkPerson(row, [draft.owner, ...draft.team.filter((p) => p.id !== row.id && !isBlank(p))], NEW_COMPANY_TEAMS);

/** `plans` undefined = loading. Creating is one call; `created` appears as soon as the company exists and its steps update live. */
export function NewClientView({ plans, error, onRetry, onCreate, creating, createError, created, onRetryStep, onAddPeople, onOpenClient, initialStep = "company", initialDraft }: {
  plans?: Plan[]; error?: boolean; onRetry: () => void;
  onCreate: (company: NewCompany, team: NewPerson[]) => void; creating?: boolean; createError?: ApiError | null;
  created?: CreatedClient | null; onRetryStep: (step: StepKey) => void; onAddPeople: (people: NewPerson[]) => Promise<PersonResult[]>; onOpenClient: (id: string) => void;
  initialStep?: Step; initialDraft?: Partial<Omit<Draft, "team">> & { team?: NewPerson[] };
}) {
  const [saved] = useState(() => (initialDraft || initialStep !== "company" ? null : restore())); // sample screens in the dev shell don't read or write the draft
  const [draft, setDraft] = useState<Draft>(() => saved?.draft ?? {
    name: "", industry: INDUSTRIES[0].value, gstin: "", owner: { full_name: "", email: "", mobile: "" }, plan_id: "", seats: "5", trial_days: "14", modules: [],
    ...initialDraft, team: initialDraft?.team?.map(blank) ?? [blank()],
  });
  const [requestKey] = useState(() => saved?.key ?? crypto.randomUUID()); // the same key on every try, even after a reload: pressing Create twice can't make two companies
  const [step, setStep] = useState<Step>(saved?.step ?? initialStep);
  const [visited, setVisited] = useState<Step[]>(() => saved?.visited ?? STEPS.slice(0, STEPS.indexOf(initialStep)));
  const [tried, setTried] = useState<Step[]>([]);
  const [adding, setAdding] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const errors = check(draft);
  // Every change of step starts at the top, on the step's heading: a screen reader says where it is, and Enter can't land on the button that took its place.
  const [moved, setMoved] = useState(0);
  const [toField, setToField] = useState(false);
  // A step that was left in good order counts as finished, so it can be opened from the steps at the top (Review included, once it has been seen).
  const go = (to: Step, field = false) => { if (!Object.keys(errors[step]).length) setVisited((v) => (v.includes(step) ? v : [...v, step])); setStep(to); setToField(field); setMoved((n) => n + 1); };
  useEffect(() => {
    if (!moved) return;
    form.current?.closest("main")?.scrollTo(0, 0);
    window.scrollTo(0, 0);
    ((toField ? form.current?.querySelector<HTMLElement>("[aria-invalid=true]") : null) ?? heading.current)?.focus({ preventScroll: true });
  }, [moved]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (created) sessionStorage.removeItem(STORE);
    else if (!initialDraft && initialStep === "company") sessionStorage.setItem(STORE, JSON.stringify({ key: requestKey, step, visited, draft } satisfies Saved));
  }, [created, draft, step, visited, requestKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the server refused shows on its field until that field changes.
  const [refused, setRefused] = useState<{ field: string; message: string; was: string } | null>(null);
  const valueOf = (field: string) => { const [a, b] = field.split("."); return String(b ? draft.owner[b as "email"] : draft[a as "name"]); };
  useEffect(() => {
    if (!createError?.field) return;
    const owner = /^owner\./.test(createError.field), at: Step | undefined = owner ? "owner" : ["name", "gstin", "industry"].includes(createError.field) ? "company" : ["plan_id", "seats", "trial_days"].includes(createError.field) ? "plan" : undefined;
    if (!at) return;
    setRefused({ field: createError.field, message: createError.error, was: valueOf(createError.field) });
    go(at, true);
    // Only a new answer from the server moves the person; typing must not.
  }, [createError]); // eslint-disable-line react-hooks/exhaustive-deps
  const stillRefused = !!refused && refused.was === valueOf(refused.field);
  const err = (field: string) => (tried.includes(step) ? errors[step][field] : undefined) ?? (refused?.field === field && stillRefused ? refused.message : undefined);

  const people = draft.team.filter((p) => !isBlank(p));
  const over = whole(draft.seats, 1, 1000) && people.length + 1 > Number(draft.seats);
  const plan = plans?.find((p) => p.id === draft.plan_id);
  const at = STEPS.indexOf(step);
  const known = useMemo(() => [{ ...blank({ ...draft.owner, role: "owner", team: "" }), id: "owner" }, ...people], [draft.owner, draft.team]); // eslint-disable-line react-hooks/exhaustive-deps

  if (created) return <Result name={draft.name} created={created} busy={creating} onRetryStep={onRetryStep} onAddPeople={onAddPeople} onOpenClient={onOpenClient} known={known} />;

  const next = (event: FormEvent) => {
    event.preventDefault();
    if (step === "review") {
      const firstBad = STEPS.find((s) => Object.keys(errors[s]).length);
      if (firstBad) { setTried([...STEPS]); go(firstBad, true); return; }
      const tidy = ({ full_name, email, mobile }: Draft["owner"]) => ({ full_name: full_name.trim(), email: email.trim().toLowerCase(), mobile: cleanMobile(mobile)! });
      onCreate({
        request_key: requestKey, name: draft.name.trim(), industry: draft.industry, gstin: draft.gstin.trim().toUpperCase() || null, timezone: TIMEZONE,
        owner: tidy(draft.owner), plan_id: draft.plan_id, seats: Number(draft.seats), trial_days: Number(draft.trial_days), modules: draft.modules,
      }, people.map((p) => ({ ...tidy(p), role: p.role, team: p.team.trim() })));
      return;
    }
    setTried((t) => [...t, step]);
    if (Object.keys(errors[step]).length) {
      // The first wrong field, or for too few seats the button that fixes it.
      window.setTimeout(() => (form.current?.querySelector<HTMLElement>("[aria-invalid=true]") ?? form.current?.querySelector<HTMLElement>(".lg-banner button"))?.focus());
      return;
    }
    go(STEPS[at + 1]);
  };
  const states = (s: Step, i: number): StepperState => (i === at ? "current" : visited.includes(s) ? (Object.keys(errors[s]).length ? "failed" : "done") : "todo");
  const open = (key: string) => { const to = key as Step; if (Object.keys(errors[to]).length) setTried((t) => (t.includes(to) ? t : [...t, to])); go(to); };

  return <Page title="New client" back={{ to: "/platform", label: "Clients" }}>
    <Stepper label="New client steps" steps={STEPS.map((s, i) => ({ key: s, label: STEP_LABEL[s], state: states(s, i) }))} onSelect={open} />
    <span role="status" className="sr-only">Step {at + 1} of {STEPS.length}: {STEP_LABEL[step]}</span>
    {error && <Banner tone="danger" action={{ label: "Try again", onClick: onRetry }}>Couldn't load the plans. Try again.</Banner>}
    {createError && (!refused || stillRefused) && <Banner tone="danger">{createError.error}</Banner>}
    {!plans ? !error && <Skeleton rows={5} height={68} /> : <form ref={form} noValidate onSubmit={next} className="lg-form lg-wizard" data-wide={step === "team"}>
      <h2 ref={heading} tabIndex={-1} className="lg-stephead">{STEP_LABEL[step]}</h2>
      {step === "company" && <>
        <Field label="Company name" error={err("name")}><TextInput value={draft.name} autoComplete="off" maxLength={120} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Industry" hint="Sets the first tags and what the AI listens for" error={err("industry")}><Select value={draft.industry} onChange={(industry) => set({ industry })} options={INDUSTRIES} /></Field>
        <Field label="GSTIN (optional)" hint="Printed on invoices. The owner can add it later." error={err("gstin")}><TextInput mono value={draft.gstin} autoComplete="off" maxLength={15} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} /></Field>
      </>}

      {step === "owner" && <>
        <Field label="Owner's full name" error={err("owner.full_name")}><TextInput value={draft.owner.full_name} autoComplete="off" maxLength={100} onChange={(e) => set({ owner: { ...draft.owner, full_name: e.target.value } })} /></Field>
        <Field label="Email" hint="They sign in with this. You'll get a link to send them; they choose their own password." error={err("owner.email")}><TextInput type="email" value={draft.owner.email} autoComplete="off" onChange={(e) => set({ owner: { ...draft.owner, email: e.target.value } })} /></Field>
        <Field label="Mobile" error={err("owner.mobile")}><TextInput type="tel" mono value={draft.owner.mobile} autoComplete="off" onChange={(e) => set({ owner: { ...draft.owner, mobile: e.target.value } })} /></Field>
      </>}

      {step === "plan" && <>
        <PlanPicker plans={plans} value={draft.plan_id} error={err("plan_id")} onChange={(p) => set({ plan_id: p.id, modules: p.modules })} />
        <div className="pair">
          <Field label="Seats" hint="One for each person who signs in, the owner included" error={err("seats")}><TextInput mono inputMode="numeric" value={draft.seats} onChange={(e) => set({ seats: e.target.value })} /></Field>
          <Field label="Free trial, in days" hint="0 starts billing straight away" error={err("trial_days")}><TextInput mono inputMode="numeric" value={draft.trial_days} onChange={(e) => set({ trial_days: e.target.value })} /></Field>
        </div>
        <fieldset className="lg-fieldset"><legend>Modules</legend>
          {MODULES.map((m) => { const on = draft.modules.includes(m.key); return <CheckRow key={m.key} label={m.label} hint={m.hint} aside={plan && on !== plan.modules.includes(m.key) ? <span className="lg-sub">{on ? "On top of the plan" : "In the plan, switched off"}</span> : undefined} checked={on} onChange={(value) => set({ modules: value ? [...draft.modules, m.key] : draft.modules.filter((k) => k !== m.key) })} />; })}
        </fieldset>
      </>}

      {step === "team" && <TeamStep draft={draft} setTeam={(team) => set({ team })} tried={tried.includes("team")} onAddList={() => setAdding(true)} error={err("team") ?? (tried.includes("team") ? errors.team.seats : undefined)} />}

      {step === "review" && <Review draft={draft} people={people} plan={plan} onEdit={open} />}

      {over && (step === "team" || step === "review") && <Banner tone="warn" action={{ label: `Set seats to ${people.length + 1}`, onClick: () => set({ seats: String(people.length + 1) }) }}>{people.length + 1} people with the owner, but only {draft.seats} seats. Everyone who signs in needs one.</Banner>}

      <div className="lg-formactions" style={{ justifyContent: "space-between" }}>
        {at > 0 ? <Button variant="outline" disabled={creating} onClick={() => go(STEPS[at - 1])}>Back</Button> : <span />}
        {/* Two different buttons: the one that was just pressed to continue must not turn into Create under the same finger. */}
        {step === "review" ? <Button key="create" type="submit" variant="accent" busy={creating}>{creating ? "Creating…" : "Create client"}</Button> : <Button key="continue" type="submit">Continue</Button>}
      </div>
    </form>}
    <AddList open={adding} onClose={() => setAdding(false)} existing={[draft.owner, ...people]} onAdd={(found) => { set({ team: [...draft.team.filter((p) => !isBlank(p)), ...found.map((p) => blank(p))] }); setAdding(false); }} />
  </Page>;
}

function TeamStep({ draft, setTeam, tried, onAddList, error }: { draft: Draft; setTeam: (team: TeamRow[]) => void; tried: boolean; onAddList: () => void; error?: string }) {
  const edit = (id: string, patch: Partial<TeamRow>) => setTeam(draft.team.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const box = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const removed = useRef<number | null>(null);
  // The row under the keyboard is gone: put it on the next one's Remove button (or the last, or Add person), not on the page.
  useEffect(() => {
    if (removed.current === null) return;
    const buttons = box.current?.querySelectorAll<HTMLElement>("button[aria-label^='Remove person']") ?? [];
    (buttons[Math.min(removed.current, buttons.length - 1)] ?? add.current)?.focus();
    removed.current = null;
  }, [draft.team.length]);
  // A row being typed for the first time isn't marked wrong until the person tries to go on; the last column still says what is missing.
  const input = (key: "full_name" | "email" | "mobile", label: string, props: { type?: string; mono?: boolean }) => (row: TeamRow) => {
    const wrong = !isBlank(row) && (tried || !!row[key].trim()) && !!rowErrors(row, draft)[key];
    return <TextInput {...props} aria-label={`${label}, person ${draft.team.indexOf(row) + 1}`} aria-invalid={wrong || undefined} value={row[key]} autoComplete="off" onChange={(e) => edit(row.id, { [key]: e.target.value })} />;
  };
  const teams = (row: TeamRow) => NEW_COMPANY_TEAMS.some((t) => t.key === row.team) ? NEW_COMPANY_TEAMS : [{ key: row.team, name: `${row.team} (not a team)` }, ...NEW_COMPANY_TEAMS];
  const columns: Column<TeamRow>[] = [
    { key: "name", header: "Full name", width: "17%", cell: input("full_name", "Full name", {}), mobile: "wide" },
    { key: "email", header: "Email", width: "23%", cell: input("email", "Email", { type: "email" }), mobile: "wide" },
    { key: "mobile", header: "Mobile", width: "13%", cell: input("mobile", "Mobile", { type: "tel", mono: true }), mobile: "wide" },
    { key: "role", header: "Role", width: "14%", cell: (row) => <Select aria-label={`Role, person ${draft.team.indexOf(row) + 1}`} value={row.role} onChange={(role) => edit(row.id, { role, note: undefined })} options={ROLES.filter((r) => r.value !== "owner")} />, mobile: "half" },
    { key: "team", header: "Team", width: "14%", cell: (row) => <Select aria-label={`Team, person ${draft.team.indexOf(row) + 1}`} value={row.team} onChange={(team) => edit(row.id, { team })} options={teams(row).map((t) => ({ value: t.key, label: t.name }))} />, mobile: "half" },
    { key: "check", header: "Check", cell: (row) => { const problem = Object.values(rowErrors(row, draft))[0]; return isBlank(row) ? <span className="lg-sub">Empty</span> : problem ? <span className="lg-fielderr">{problem}</span> : <><span className="lg-status" data-is="good"><i aria-hidden />Ready</span>{row.note && <span className="lg-sub">{row.note}</span>}</>; }, mobile: "title" },
    { key: "remove", header: "", width: "32px", align: "right", cell: (row) => <IconButton label={`Remove person ${draft.team.indexOf(row) + 1}`} onClick={() => { removed.current = draft.team.indexOf(row); setTeam(draft.team.filter((p) => p.id !== row.id)); }}><Trash size={15} /></IconButton>, mobile: "aside" },
  ];
  return <Section title="People" aside={<Button variant="outline" size={34} onClick={onAddList}><UploadSimple size={15} />Paste or upload a list</Button>}>
    <div ref={box}>{draft.team.length > 0 ? <Table label="Team" columns={columns} rows={draft.team} rowKey={(p) => p.id} /> : <p className="lg-colnone">Nobody yet. You can also add people later.</p>}</div>
    <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginTop: 16 }}>
      <Button ref={add} variant="outline" size={34} onClick={() => setTeam([...draft.team, blank()])}><Plus size={14} />Add person</Button>
      {error && <span role="alert" className="lg-fielderr">{error}</span>}
    </div>
  </Section>;
}

function AddList({ open, onClose, onAdd, existing }: { open: boolean; onClose: () => void; onAdd: (people: ParsedPerson[]) => void; existing: { full_name: string; email: string; mobile: string }[] }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const found = useMemo(() => parseTeam(text, NEW_COMPANY_TEAMS), [text]);
  const bad = found.filter((p, i) => Object.keys(checkPerson(p, [...existing, ...found.filter((_, j) => j !== i)], NEW_COMPANY_TEAMS)).length).length;
  const read = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1e6) return setProblem("That file is too big for a team list. Use a CSV under 1 MB.");
    const content = await file.text();
    if (looksBinary(content)) return setProblem("That isn't a text list, so it can't be read. In your spreadsheet choose Save as, then CSV, and pick that file.");
    setProblem(null);
    setText(content);
  };
  return <SidePanel open={open} onClose={onClose} title="Paste or upload a list" footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!found.length} onClick={() => { onAdd(found); setText(""); }}>{found.length ? `Add ${found.length} ${found.length === 1 ? "person" : "people"}` : "Add people"}</Button></>}>
    <div className="lg-form">
      <Field label="People, one per line" hint="Name, email, mobile, role, team. Copy straight from a spreadsheet, or use a CSV with a heading row. Role is agent, manager or admin. Team is sales, hr or ops." error={problem}>
        <TextArea mono rows={10} wrap="off" value={text} spellCheck={false} placeholder={"Full name, email, mobile, agent, sales"} onChange={(e) => setText(e.target.value)} />
      </Field>
      {text.trim() && <p role="status" className="lg-para" style={{ padding: 0 }}>{listSummary(found.length, bad)}</p>}
      <label className="lg-btn lg-filebtn" data-v="outline" data-size={38}><UploadSimple size={15} />Choose a CSV file<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ""; }} /></label>
    </div>
  </SidePanel>;
}

function Review({ draft, people, plan, onEdit }: { draft: Draft; people: TeamRow[]; plan?: Plan; onEdit: (step: Step) => void }) {
  const edit = (step: Step) => <Button variant="outline" size={34} aria-label={`Edit ${STEP_LABEL[step].toLowerCase()}`} onClick={() => onEdit(step)}>Edit</Button>;
  const mobile = (value: string) => <span className="lg-num">{groupPhone(cleanMobile(value) ?? value)}</span>;
  const seats = whole(draft.seats, 1, 1000) ? Number(draft.seats) : 0;
  return <>
    <Section title="Company" aside={edit("company")}><Facts items={[
      { label: "Name", value: draft.name || "Missing" }, { label: "Industry", value: INDUSTRIES.find((i) => i.value === draft.industry)?.label }, { label: "GSTIN", value: draft.gstin ? <span className="lg-num">{draft.gstin}</span> : "Not given" },
    ]} /></Section>
    <Section title="Owner" aside={edit("owner")}><Facts items={[{ label: "Name", value: draft.owner.full_name || "Missing" }, { label: "Email", value: draft.owner.email || "Missing" }, { label: "Mobile", value: mobile(draft.owner.mobile) }]} /></Section>
    <Section title="Modules and plan" aside={edit("plan")}><Facts items={[
      { label: "Plan", value: plan ? <>{plan.name}<span className="lg-sub lg-num" style={{ display: "block", marginTop: 2 }}>{planLine(plan)}</span></> : "Missing" }, { label: "Seats", value: <span className="lg-num">{draft.seats}</span> },
      { label: "Monthly total", value: plan?.price_paise && seats ? <><span className="lg-num">{money(plan.price_paise * seats)}</span> a month, before GST</> : "Price not set" },
      { label: "Free trial", value: Number(draft.trial_days) ? `${draft.trial_days} days` : "None" },
      { label: "Modules", value: MODULES.filter((m) => draft.modules.includes(m.key)).map((m) => m.label).join(", ") || "None" },
    ]} /></Section>
    <Section title="Team" aside={edit("team")}>
      {people.length ? <ul className="lg-list">{people.map((p) => <li key={p.id}><div className="grow"><span>{p.full_name}</span><span className="lg-sub">{p.email}</span></div><span className="lg-sub">{roleLabel(p.role)}</span></li>)}</ul> : <p className="lg-colnone">Nobody besides the owner. You can add people later.</p>}
    </Section>
    <Section title="Phone" aside="Set up later"><p className="lg-para">Plivo checks the company's business papers (KYC) before it gives out Indian numbers, which can take a few days. Phone sync and AI work without it.</p></Section>
  </>;
}

type Shown = CreatedClient["links"][number];
function Result({ name, created, busy, onRetryStep, onAddPeople, onOpenClient, known }: { name: string; created: CreatedClient; busy?: boolean; onRetryStep: (step: StepKey) => void; onAddPeople: (people: NewPerson[]) => Promise<PersonResult[]>; onOpenClient: (id: string) => void; known: TeamRow[] }) {
  const navigate = useNavigate();
  const runs = useRuns();
  const [fixed, setFixed] = useState<Record<string, Shown>>({}); // a refused person who was fixed here, by the email first tried
  const [fixing, setFixing] = useState<Shown | null>(null);
  const [copied, setCopied] = useState<string[]>([]);
  const [copyFailed, setCopyFailed] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null); // where the person was going: a path, or "client"
  const all = created.links.map((l) => fixed[l.email] ?? l);
  const failed = created.steps.some((s) => s.state === "failed");
  const working = created.steps.some((s) => s.state === "running" || s.state === "pending");
  const links = all.filter((l) => l.link), refused = all.filter((l) => !l.link);
  const waiting = links.filter((l) => !copied.includes(l.email)).length;

  // Links are shown once. Any way out of this page (the menu, the back link, the tab) asks first while one hasn't been copied.
  useEffect(() => {
    if (!waiting) return;
    const click = (event: MouseEvent) => {
      const link = (event.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || link.target === "_blank" || link.origin !== location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      setLeaving(link.pathname + link.search + link.hash);
    };
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    document.addEventListener("click", click, true);
    window.addEventListener("beforeunload", unload);
    return () => { document.removeEventListener("click", click, true); window.removeEventListener("beforeunload", unload); };
  }, [waiting > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const copyAll = async () => {
    try { await navigator.clipboard.writeText(links.map((l) => `${l.name}, ${l.email}, ${l.link}`).join("\n")); setCopied(links.map((l) => l.email)); setCopyFailed(false); }
    catch { setCopyFailed(true); }
  };
  const openClient = () => (waiting ? setLeaving("client") : onOpenClient(created.id));
  const leave = () => { const to = leaving; setLeaving(null); setCopied(links.map((l) => l.email)); if (to === "client") onOpenClient(created.id); else if (to) navigate(to); };
  const fix = async (person: NewPerson) => {
    const outcome = await runs.run("fix", async () => {
      const [result] = await onAddPeople([person]);
      if (!result?.ok) throw new Error(result?.error ?? "That didn't work. Try again.");
      return result;
    });
    if (!outcome.ok || !fixing) return;
    setFixed((all) => ({ ...all, [fixing.email]: { name: person.full_name, email: person.email, role: person.role, link: outcome.value.link, error: null } }));
    setFixing(null);
  };
  const person = fixing && known.find((p) => p.email === fixing.email);

  return <Page title={failed ? `${name} needs one more try` : working ? `Setting up ${name}` : `${name} is ready`} back={{ to: "/platform", label: "Clients" }} actions={<Button variant={links.length ? "outline" : "ink"} onClick={openClient}>Open client</Button>}>
    <div className="lg-form lg-wizard" data-wide>
      {failed && <Banner tone="danger">One step didn't finish. Nothing is lost: retry it here, or later from the client's page.</Banner>}
      <Section title="Setup"><SetupSteps steps={created.steps} busy={busy} onRetry={onRetryStep} /></Section>
      {links.length > 0 && <Section title="Sign-in links" aside={<><span className="lg-count">{links.length}</span><Button variant="outline" size={34} onClick={() => void copyAll()}>Copy all links</Button></>}>
        <p className="lg-para">Send each person their own link. It opens a page where they choose a password. The links are shown only once, so copy them before you leave.{waiting > 0 && ` ${waiting} not copied yet.`}</p>
        {copyFailed && <span role="alert" className="lg-fielderr" style={{ marginTop: 10 }}>Couldn't copy them all. Copy each link instead.</span>}
        {links.map((l) => <CopyLink key={l.email} name={l.name} note={`${roleLabel(l.role)} · ${l.email}`} url={l.link!} onCopied={() => setCopied((c) => [...c, l.email])} />)}
      </Section>}
      {refused.length > 0 && <Section title="No login yet" aside={<span className="lg-count">{refused.length}</span>}>
        <ul className="lg-list">{refused.map((l) => <li key={l.email}><div className="grow"><span>{l.name}</span><span className="lg-sub">{l.email}</span><span className={l.error ? "lg-fielderr" : "lg-sub"}>{l.error ?? "Waiting"}</span></div>
          {l.error && l.role !== "owner" && known.some((p) => p.email === l.email) && <Button variant="outline" size={34} aria-label={`Fix and try again: ${l.name}`} onClick={() => setFixing(l)}>Fix and try again</Button>}</li>)}</ul>
      </Section>}
    </div>
    {fixing && person && <PersonPanel initial={{ full_name: person.full_name, email: person.email, mobile: person.mobile, role: person.role, team: person.team }} others={known.filter((p) => p.id !== person.id)} teams={NEW_COMPANY_TEAMS} full={null}
      busy={runs.busy("fix")} problem={runs.problem("fix") ?? fixing.error} onClose={() => setFixing(null)} onSave={(p) => void fix(p)} />}
    <ConfirmDialog open={!!leaving} onClose={() => setLeaving(null)} title="Leave without copying every link?" confirmLabel="Leave anyway" danger onConfirm={leave}>
      {waiting} {waiting === 1 ? "link hasn't" : "links haven't"} been copied. They're shown only once. If you leave, make a new link from the client's page.
    </ConfirmDialog>
  </Page>;
}

/** Shown in its loading state until stream 3A connects the plans and POST /api/platform/companies. */
export default function NewClientPage() {
  const navigate = useNavigate();
  return <NewClientView onRetry={() => {}} onCreate={() => {}} onRetryStep={() => {}} onAddPeople={async () => []} onOpenClient={(id) => navigate(`/platform/clients/${id}`)} />;
}
