import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Kanban, MagnifyingGlass, Plus } from "@phosphor-icons/react";
import type { Lead, PipelineStage } from "../../contracts/crm";
import { useAuth } from "../../context/AuthContext";
import { day, groupPhone, money } from "../../ledger/format";
import { Banner, BoardCard, BoardColumn, Button, ConfirmDialog, EmptyState, Page, SearchInput, Select, Skeleton } from "../../ledger/ui";
import { DESKTOP, useMediaQuery } from "../../lib/useMediaQuery";

const nameOf = (lead: Lead) => lead.display_name ?? lead.company_name ?? groupPhone(lead.phone_number);
/** Soonest follow-up first (so overdue leads lead), then the most recent call. */
const byUrgency = (a: Lead, b: Lead) => (a.next_follow_up_at ?? "9").localeCompare(b.next_follow_up_at ?? "9") || (b.last_call_at ?? "").localeCompare(a.last_call_at ?? "");
const digits = (text: string) => text.replace(/\D/g, "");

/** What a person just did, shown for a few seconds with a way back. */
interface Moved { lead: Lead; from: string; to: PipelineStage }
const SHOWN_MS = 7000;

/** `leads` undefined = loading. `owners` empty hides the owner filter (an agent sees only their own leads). `onMove` gets a reason only for a lost stage.
 * The card moves at once. `onMove` may reject with a message: the card goes back and the message is shown. Resolve it once `leads` holds the new stage, or the card steps back for a moment. */
export function PipelineView({ stages, leads, owners, error, onRetry, onMove, onOpen, onAddLead, timeZone }: {
  stages?: PipelineStage[]; leads?: Lead[]; owners: { id: string; name: string }[]; error?: boolean; onRetry: () => void;
  onMove: (lead: Lead, stageKey: string, lostReason?: string) => void | Promise<void>; onOpen: (lead: Lead) => void; onAddLead: () => void; timeZone?: string;
}) {
  const desktop = useMediaQuery(DESKTOP);
  const [owner, setOwner] = useState("all");
  const [text, setText] = useState("");
  const [lateOnly, setLateOnly] = useState(false);
  const [mobileStage, setMobileStage] = useState<string | null>(null);
  const [losing, setLosing] = useState<{ lead: Lead; to: PipelineStage } | null>(null);
  const [said, setSaid] = useState("");
  const [placed, setPlaced] = useState<Record<string, string>>({}); // lead id -> the stage it was just moved to, until the move is saved
  const [note, setNote] = useState<Moved | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const moved = useRef<string | null>(null);

  const ordered = useMemo(() => [...(stages ?? [])].sort((a, b) => a.sort - b.sort), [stages]);
  const live = useMemo(() => (leads ?? []).map((lead) => (placed[lead.id] ? { ...lead, stage_key: placed[lead.id] } : lead)), [leads, placed]);
  // A stage that was deleted must not hide its leads: they show in the first column, and count as that stage.
  const stageOf = (lead: Lead) => ordered.find((stage) => stage.key === lead.stage_key) ?? ordered[0];
  // A won or a lost lead has nothing left to follow up.
  const isLate = (lead: Lead) => !!lead.next_follow_up_at && Date.parse(lead.next_follow_up_at) < Date.now() && stageOf(lead)?.kind !== "won" && stageOf(lead)?.kind !== "lost";
  const owned = useMemo(() => {
    const words = text.trim().toLowerCase(), numbers = digits(text);
    return live.filter((lead) => (owner === "all" || (lead.assigned_agent_id ?? "none") === owner)
      && (!words || nameOf(lead).toLowerCase().includes(words) || (lead.company_name ?? "").toLowerCase().includes(words) || (numbers.length >= 3 && digits(lead.phone_number).includes(numbers))));
  }, [live, owner, text]);
  const lateCount = owned.filter(isLate).length;
  const byStage = useMemo(() => {
    const map = new Map<string, Lead[]>(ordered.map((stage) => [stage.key, []]));
    for (const lead of owned) if (!lateOnly || isLate(lead)) (map.get(lead.stage_key) ?? map.get(ordered[0]?.key))?.push(lead);
    for (const list of map.values()) list.sort(byUrgency);
    return map;
  }, [ordered, owned, lateOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // The card is drawn again in its new column, so put the keyboard back on it (on a phone only one stage shows: the stage tabs).
  useEffect(() => {
    if (!moved.current) return;
    (document.getElementById(`card-${moved.current}`)?.querySelector<HTMLElement>("[data-move]") ?? document.querySelector<HTMLElement>(".lg-pills [aria-pressed=true]"))?.focus();
    moved.current = null;
  }, [placed, leads]);
  useEffect(() => {
    if (!note && !failure) return;
    const timer = window.setTimeout(() => { setNote(null); setFailure(null); }, SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [note, failure]);

  const label = (key: string | null) => ordered.find((stage) => stage.key === key)?.label;
  const move = (lead: Lead, key: string) => {
    const to = ordered.find((stage) => stage.key === key);
    if (!to || stageOf(lead)?.key === key) return;
    if (to.kind === "lost") return setLosing({ lead, to });
    void finish(lead, to);
  };
  const finish = async (lead: Lead, to: PipelineStage, reason?: string, undo?: boolean) => {
    const from = stageOf(lead)?.key ?? lead.stage_key;
    moved.current = lead.id;
    setPlaced((all) => ({ ...all, [lead.id]: to.key }));
    setSaid(`${nameOf(lead)} moved to ${to.label}`);
    setLosing(null);
    setFailure(null);
    setNote(undo ? null : { lead, from, to });
    try { await onMove(lead, to.key, reason); }
    catch (problem) {
      moved.current = lead.id;
      setNote(null);
      setFailure(problem instanceof Error && problem.message ? problem.message : `Couldn't move ${nameOf(lead)}. Try again.`);
    } finally { setPlaced((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== lead.id))); }
  };
  const undo = () => {
    if (!note) return;
    const back = ordered.find((stage) => stage.key === note.from), lead = leads?.find((l) => l.id === note.lead.id) ?? note.lead;
    if (back) void finish(lead, back, undefined, true);
  };

  const card = (lead: Lead) => {
    const late = isLate(lead), suggested = lead.suggested_stage && lead.suggested_stage !== lead.stage_key ? label(lead.suggested_stage) : undefined;
    return <BoardCard key={lead.id} id={lead.id} title={nameOf(lead)} onOpen={() => onOpen(lead)} onMove={(to) => move(lead, to)} moveTo={ordered.filter((s) => s.key !== stageOf(lead)?.key).map((s) => ({ value: s.key, label: s.label }))} suggested={suggested ? { value: lead.suggested_stage!, label: suggested } : undefined}>
      {lead.display_name && lead.company_name && <span className="lg-sub">{lead.company_name}</span>}
      <span className="lg-cardline"><span>{lead.assigned_agent_id ? owners.find((o) => o.id === lead.assigned_agent_id)?.name ?? "" : "Unassigned"}</span>{lead.value_paise != null && <span className="lg-num" style={{ color: "var(--ink)" }}>{money(lead.value_paise)}</span>}</span>
      {lead.next_follow_up_at && <span className={late ? "lg-cardline lg-late" : "lg-cardline"} style={{ justifyContent: "flex-start", alignItems: "center", gap: 6 }}><Clock size={14} aria-hidden />{late ? "Overdue since" : "Follow up"} {day(lead.next_follow_up_at, timeZone)}</span>}
    </BoardCard>;
  };
  const column = (stage: PipelineStage) => {
    const list = byStage.get(stage.key) ?? [];
    const total = list.reduce((sum, lead) => sum + (lead.value_paise ?? 0), 0);
    return <BoardColumn key={stage.key} title={stage.label} count={list.length} total={total ? money(total) : undefined} onDropCard={(id) => { const lead = live.find((l) => l.id === id); if (lead) move(lead, stage.key); }}>
      {list.length ? list.map(card) : <p className="lg-colnone">{lateOnly ? "Nothing overdue here" : "No leads here"}</p>}
    </BoardColumn>;
  };
  const current = ordered.find((stage) => stage.key === mobileStage) ?? ordered[0];
  const filtered = text.trim() || owner !== "all";

  return <Page title="Pipeline" eyebrow={leads ? `${owned.length} ${owned.length === 1 ? "lead" : "leads"} · ${lateCount} overdue` : "Every lead, by stage"} actions={<Button variant="accent" onClick={onAddLead}><Plus size={15} weight="bold" />Add lead</Button>}>
    {error && <Banner tone="danger" action={{ label: "Try again", onClick: onRetry }}>Couldn't load the pipeline. Check your connection and try again.</Banner>}
    <span role="status" className="sr-only">{said}</span>
    {!leads || !stages ? !error && (desktop ? <div className="lg-board" style={{ overflow: "hidden" }}>{Array.from({ length: 4 }, (_, i) => <div key={i} className="lg-col"><Skeleton rows={4 - (i % 2)} height={92} /></div>)}</div> : <Skeleton rows={5} height={92} />)
      : leads.length === 0 ? <EmptyState icon={Kanban} title="No leads yet" action={<Button variant="outline" onClick={onAddLead}>Add the first lead</Button>}>Every new caller becomes a lead here by itself. You can also add one by hand.</EmptyState>
      : <>
        <div className="lg-toolbar">
          <SearchInput type="search" icon={<MagnifyingGlass size={16} />} placeholder="Search name, company or number" aria-label="Search leads" value={text} onChange={(event) => setText(event.target.value)} />
          {owners.length > 0 && <Select aria-label="Owner" value={owner} onChange={setOwner} options={[{ value: "all", label: "All owners" }, { value: "none", label: "Unassigned" }, ...owners.map((o) => ({ value: o.id, label: o.name }))]} />}
          <button type="button" className="lg-filter" aria-pressed={lateOnly} onClick={() => setLateOnly(!lateOnly)}><Clock size={15} aria-hidden />Overdue<span className="lg-num">{lateCount}</span></button>
        </div>
        {owned.length === 0 && filtered ? <EmptyState icon={MagnifyingGlass} title="No lead matches" action={<Button variant="outline" onClick={() => { setText(""); setOwner("all"); }}>Clear search</Button>}>Try part of the name or the number, or another owner.</EmptyState>
          : desktop ? <div className="lg-board">{ordered.map(column)}</div> : <>
            <div className="lg-pills" role="group" aria-label="Stage">{ordered.map((stage) => <button key={stage.key} type="button" aria-pressed={stage === current} onClick={() => setMobileStage(stage.key)}>{stage.label}<span className="lg-num">{byStage.get(stage.key)?.length ?? 0}</span></button>)}</div>
            {current && column(current)}
          </>}
      </>}
    {(note || failure) && <div className="lg-toast" data-tone={failure ? "danger" : undefined} role={failure ? "alert" : "status"}>
      {failure ?? <>Moved to {note!.to.label}</>}
      {note && !failure && <><span aria-hidden>·</span><button type="button" onClick={undo}>Undo</button></>}
      {failure && <button type="button" onClick={() => setFailure(null)}>Close</button>}
    </div>}
    <ConfirmDialog open={!!losing} onClose={() => setLosing(null)} title={losing ? `Move ${nameOf(losing.lead)} to ${losing.to.label}?` : ""} confirmLabel={`Move to ${losing?.to.label ?? ""}`} reasonLabel="Why was it lost?" onConfirm={(reason) => { if (losing) void finish(losing.lead, losing.to, reason); }} />
  </Page>;
}

/** Shown in its loading state until stream 3C connects the leads. Used by company admins and by agents. */
export default function PipelinePage() {
  const { user } = useAuth();
  return <PipelineView owners={[]} timeZone={user?.workspace?.company?.timezone} onRetry={() => {}} onMove={() => {}} onOpen={() => {}} onAddLead={() => {}} />;
}
