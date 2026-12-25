import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowsClockwise, ArrowsLeftRight, Broadcast, CalendarBlank, CaretLeft, Clock, Headset, ListNumbers, MagnifyingGlass, PencilSimple, Phone,
  PhoneIncoming, PhoneList, PhoneOutgoing, PhoneSlash, Play, Pulse, Signpost, Sparkle, Tag, Timer, TrendUp, User, UsersThree,
} from "@phosphor-icons/react";
import { useAuth } from "../context/AuthContext";
import { useWebCall } from "../context/WebCallContext";
import { Modal } from "../components/Modal";
import { CallIntelligence, ReanalyzeChoices, prettyLabel } from "../components/CallIntelligence";
import { MinutesPanel } from "../components/MinutesPanel";
import { CallPlayer, usePlayerState } from "../components/CallPlayer";
import { Button, SearchInput } from "../ledger/ui";
import { groupPhone } from "../ledger/format";
import { DESKTOP, useMediaQuery } from "../lib/useMediaQuery";
import { MINUTES_ANALYST, canManage, hasModule, reassignTargets, retryCallAnalysis, visibleCalls } from "../lib/operations";
import { TagChips } from "../components/CallTags";
import { ClientStage } from "../components/ClientStage";
import { STAGES, STAGE_LABEL, stateForRecordings, type Stage } from "../lib/clientState";
import { clientOverridesQuery, defsFor, useCallTags, type CallTags } from "../lib/tags";
import {
  agentLabel, agentsQuery, callerInitials, createSignedRecordingUrl, fetchAnalysisDetail, formatDuration, priorityTargetsQuery, recordingSummariesQuery, routesQuery,
  type AnalysisDetail, type LiveAgent, type LiveCall,
} from "../lib/telephony";
import {
  buildLeadRows, connected, followUpDue, leadAssignmentsQuery, leadCallsQuery, leadHistoryQuery, leadSignalsQuery, reassignLead, summarizeLead, talkSeconds, visibleTo,
  type LeadRow, type Temperature,
} from "../lib/leads";

type Role = "admin" | "agent";
type ListFilter = "all" | "hot" | "warm" | "cold" | "due" | "unassigned";
type JourneyFilter = "all" | "connected" | "missed";

const SIGNED_URL_SECONDS = 900;
const NO_CALLS: LiveCall[] = [];
const dayFormat = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const day = { format: (at: Date) => dayFormat.format(at).replace(",", "") };
/** AI follow-up dates are free text; show a parseable one as "Fri 24 Oct", anything else as written. */
const followUpLabel = (value: string | null | undefined) => (!value ? null : Number.isFinite(Date.parse(value)) ? day.format(new Date(value)) : value);
const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const hhmm = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const timeOf = (call: LiveCall) => call.started_at ?? call.created_at;
const initials = (name: string | null, phone: string) => callerInitials(name, phone);

function listDate(iso: string) {
  const at = new Date(iso);
  const today = new Date();
  if (at.toDateString() === today.toDateString()) return `Today ${hhmm.format(at)}`;
  if (at.toDateString() === new Date(today.getTime() - 86_400_000).toDateString()) return "Yesterday";
  return day.format(at);
}

const STATUS: Record<Temperature, { label: string; tone?: "good" | "warn" }> = {
  hot: { label: "Hot lead", tone: "good" }, warm: { label: "Warm lead", tone: "warn" }, cold: { label: "Cold lead" }, unknown: { label: "New lead" },
};

function outcomeOf(call: LiveCall): { label: string; tone?: "good" | "warn" } {
  if (!connected(call)) return { label: "No answer" };
  const category = call.analysis?.revenue_category;
  if (category === "high_potential") return { label: "High potential", tone: "good" };
  if (category === "needs_followup") return { label: "Needs follow-up", tone: "warn" };
  if (category === "low_potential") return { label: "Low potential" };
  return { label: "Connected", tone: "good" };
}

/** Admin Clients and agent Contacts: one screen per lead with every call, its analysis and who has owned it. */
export default function LeadJourneyPage({ role }: { role: Role }) {
  const base = role === "admin" ? "/admin/clients" : "/agent/contacts";
  const { key } = useParams();
  const desktop = useMediaQuery(DESKTOP);
  const navigate = useNavigate();
  const { user } = useAuth();
  const recordings = useQuery(recordingSummariesQuery);
  // Lead temperature and follow-up dates are the sales analysis: none without that module.
  const scored = hasModule(user, "ai_insights");
  const signals = useQuery({ ...leadSignalsQuery, enabled: scored });
  const assignments = useQuery(leadAssignmentsQuery);
  const agentsResult = useQuery(agentsQuery);
  const agents = agentsResult.data ?? [];
  const me = role === "agent" && user ? { id: agents.find((agent) => agent.full_name.trim().toLowerCase() === user.name.trim().toLowerCase())?.id ?? null, name: user.name } : null;

  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => { const t = window.setTimeout(() => setSearch(query.trim().toLowerCase()), 200); return () => window.clearTimeout(t); }, [query]);
  const [filter, setFilter] = useState<ListFilter>("all");
  const [service, setService] = useState("");
  const [stageFilter, setStageFilter] = useState<Stage | "">("");
  const tagData = useCallTags();
  const overrides = useQuery(clientOverridesQuery).data;
  // Where each client stands in the funnel: derived from their calls, with a person's decisions on top.
  const stateOf = (row: LeadRow) => stateForRecordings(row.recordings, tagData.byRecording, (overrides ?? []).filter((o) => o.lead_key === row.key));
  // The services a lead has been tagged with, across all their calls.
  const servicesOf = (row: LeadRow) => [...new Set(row.recordings.flatMap((r) => tagData.byRecording.get(r.id)?.service_line ?? []))];

  const rows = useMemo(
    () => buildLeadRows(recordings.data ?? [], (scored && signals.data) || [], assignments.data ?? [], agents.map((agent) => agent.mobile)).filter((row) => visibleTo(row, me)),
    [recordings.data, signals.data, assignments.data, agentsResult.data, me?.id, me?.name, scored], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const filtered = rows.filter((row) => {
    if ((filter === "hot" || filter === "warm" || filter === "cold") && row.temperature !== filter) return false;
    if (filter === "due" && !followUpDue(row.followUp)) return false;
    if (filter === "unassigned" && row.assignedAgentId) return false;
    if (service && !servicesOf(row).includes(service)) return false;
    if (stageFilter && stateOf(row).stage !== stageFilter) return false;
    if (!search) return true;
    const digits = search.replace(/\D/g, "");
    return `${row.name ?? ""} ${row.company ?? ""}`.toLowerCase().includes(search) || (digits.length > 2 && row.key.includes(digits));
  });
  // Ownership failing (e.g. before the lead_assignment migration) must not hide the list; it just shows everyone as unassigned.
  const loading = recordings.isPending;
  const selectedKey = key ?? (desktop ? filtered[0]?.key : undefined);
  const selectedRow = rows.find((row) => row.key === selectedKey) ?? null;

  // Mobile pushes the detail over the list; coming back restores where the list was scrolled to.
  const listScroll = useRef(0);
  const scroller = () => document.querySelector("main");
  const open = (row: LeadRow) => { listScroll.current = scroller()?.scrollTop ?? 0; navigate(`${base}/${row.key}`); };
  useEffect(() => { const main = scroller(); if (!main) return; main.scrollTop = key ? 0 : listScroll.current; }, [key]);

  const chips: { value: ListFilter; label: string }[] = [
    { value: "all", label: "All" },
    ...(scored ? [{ value: "hot" as const, label: "Hot" }, { value: "warm" as const, label: "Warm" }, { value: "cold" as const, label: "Cold" }, { value: "due" as const, label: desktop ? "Follow-up due" : "Follow-up" }] : []),
    ...(role === "admin" ? [{ value: "unassigned" as const, label: "Unassigned" }] : []),
  ];
  const title = role === "admin" ? "Clients" : "Contacts";

  const list = <section className="lj-list" aria-label={title} style={desktop ? { position: "sticky", top: 0, alignSelf: "start", maxHeight: "100dvh", overflowY: "auto" } : undefined}>
    <div className="lj-listhead">
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}><h1>{title}</h1><span className="lj-count">{rows.length} total</span></div>
      <SearchInput icon={<MagnifyingGlass size={18} />} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, company or number" aria-label={`Search ${title.toLowerCase()}`} />
      <div className="lj-chips">{chips.filter((chip) => desktop || chip.value !== "all").map((chip) => <button key={chip.value} type="button" aria-pressed={filter === chip.value} onClick={() => setFilter(filter === chip.value && !desktop ? "all" : chip.value)}>{chip.label}</button>)}</div>
      {tagData.available && <select className="lj-svc" aria-label="Filter by service" value={service} onChange={(event) => setService(event.target.value)}><option value="">All services</option>{defsFor(tagData.defs, "service_line").map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select>}
      {tagData.available && <select className="lj-svc" aria-label="Filter by stage" value={stageFilter} onChange={(event) => setStageFilter(event.target.value as Stage | "")}><option value="">All stages</option>{STAGES.map((stage) => <option key={stage} value={stage}>{STAGE_LABEL[stage]}</option>)}</select>}
    </div>
    {loading && Array.from({ length: 6 }, (_, i) => <div key={i} className="lj-skel" />)}
    {!loading && recordings.error && <p className="lj-empty" role="alert">Unable to load {title.toLowerCase()}. {recordings.error.message}</p>}
    {assignments.error && <p className="lj-empty" role="alert" style={{ padding: "0 16px 12px", textAlign: "left" }}>Lead ownership is unavailable right now.</p>}
    {!loading && !filtered.length && !recordings.error && <p className="lj-empty">{rows.length === 0 ? `No ${title.toLowerCase()} yet. They appear after ${role === "admin" ? "the" : "your"} first call.` : <>No {title.toLowerCase()} match. {(search || filter !== "all" || service || stageFilter) && <button type="button" className="lj-link" onClick={() => { setQuery(""); setFilter("all"); setService(""); setStageFilter(""); }}>Clear filters</button>}</>}</p>}
    {!loading && filtered.map((row) => {
      const on = row.key === selectedKey;
      const status = STATUS[row.temperature];
      return <Link key={row.key} to={`${base}/${row.key}`} onClick={(event) => { event.preventDefault(); open(row); }} className="lj-row" aria-current={on || undefined}>
        <span className="lj-av" data-on={on} style={{ width: 38, height: 38, fontSize: 14 }}>{initials(row.name, row.phone)}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="t"><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name ?? groupPhone(row.phone)}</span><span>{listDate(row.lastCall)}</span></span>
          <span className="c" style={{ display: "block" }}>{row.company ?? (row.name ? groupPhone(row.phone) : " ")}</span>
          {tagData.available && servicesOf(row).length > 0 && <span style={{ display: "block", margin: "2px 0 3px" }}><TagChips tags={{ service_line: servicesOf(row) }} defs={tagData.defs} max={2} /></span>}
          <span className="m"><PhoneList size={13} />{row.calls} call{row.calls === 1 ? "" : "s"}{tagData.available && (() => { const st = stateOf(row); return st.history.length > 0 || st.stageSource === "manual" ? <><span className="lj-dot3" /><span className="lj-stage" data-stage={st.stage}>{STAGE_LABEL[st.stage]}</span></> : null; })()}{row.temperature !== "unknown" && <><span className="lj-dot3" /><span data-tone={status.tone}>{status.label}</span></>}</span>
        </span>
      </Link>;
    })}
  </section>;

  const detail = selectedKey
    ? <LeadDetail key={selectedKey} leadKey={selectedKey} row={selectedRow} role={role} base={base} me={me} agents={agents} desktop={desktop} ownerId={(assignments.data ?? []).find((a) => a.phone_number.endsWith(selectedKey))?.assigned_agent_id ?? null} />
    : desktop && rows.length > 0 ? <div className="lj-detail"><p className="lj-empty">Select a {role === "admin" ? "client" : "contact"} to see their calls.</p></div> : null;

  if (!desktop) return <div className="lj">{key ? detail : list}</div>;
  return <div className="lj">{list}{detail}</div>;
}

function LeadDetail({ leadKey, row, role, base, me, agents, desktop, ownerId }: {
  leadKey: string; row: LeadRow | null; role: Role; base: string; me: { id: string | null; name: string } | null; agents: LiveAgent[]; desktop: boolean; ownerId: string | null;
}) {
  const navigate = useNavigate();
  const callsResult = useQuery(leadCallsQuery(leadKey));
  const tagData = useCallTags();
  const history = useQuery(leadHistoryQuery(leadKey)).data ?? [];
  const routes = useQuery({ ...routesQuery, enabled: role === "admin" }).data ?? [];
  const targets = useQuery({ ...priorityTargetsQuery, enabled: role === "admin" }).data ?? {};
  const { dial, state: phoneState } = useWebCall();
  const { user } = useAuth();
  const scored = hasModule(user, "ai_insights");
  const ai = scored || hasModule(user, "minutes");
  const browser = hasModule(user, "browser_calling");
  const manage = canManage(user);
  const reassignable = reassignTargets(user, agents, ownerId);
  const calls = useMemo(() => visibleCalls(callsResult.data ?? NO_CALLS, user), [callsResult.data, user]);
  const overrides = useQuery(clientOverridesQuery).data;
  // The client's current state: stage, services, open objections and what is next, derived from every call in date order.
  const clientState = useMemo(() => stateForRecordings(calls.filter((c) => c.recording?.id).map((c) => ({ id: c.recording!.id, at: timeOf(c), agent: c.agent_name })), tagData.byRecording, (overrides ?? []).filter((o) => o.lead_key === leadKey)), [calls, tagData.byRecording, overrides, leadKey]);
  const topics = useMemo<CallTags | null>(() => {
    const merged: CallTags = { service_line: clientState.services, objection: clientState.openObjections, next_step: clientState.nextSteps, lead_action: clientState.actions };
    return Object.values(merged).some((keys) => keys?.length) ? merged : null;
  }, [clientState]);
  const summary = useMemo(() => summarizeLead(calls), [calls]);
  const agentName = (id: string | null) => agents.find((agent) => agent.id === id)?.full_name ?? null;
  const owner = agentName(ownerId);

  const [journeyFilter, setJourneyFilter] = useState<JourneyFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<"journey" | "insights">("journey");
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<boolean | null>(null); // the option running now: keeps the choices on screen, locked
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, AnalysisDetail>>({});
  const [audio, setAudio] = useState<Record<string, string>>({});
  const selected = calls.find((call) => call.id === selectedId) ?? calls[0] ?? null;
  // An agent also sees colleagues' calls with this lead, but the server lets them redo only their own.
  const mayRedo = (call: LiveCall | null) => role !== "agent" || (!!me && call?.agent_name?.trim().toLowerCase() === me.name.trim().toLowerCase());

  // Transcript and metric evidence are fetched lazily, and the recording is signed, only for the open call.
  useEffect(() => {
    const recording = selected?.recording;
    if (!recording) return;
    if (selected.analysis && !details[recording.id]) void fetchAnalysisDetail(recording.id).then((detail) => setDetails((current) => ({ ...current, [recording.id]: detail }))).catch(() => undefined);
    if (connected(selected) && recording.upload_status === "uploaded" && !audio[recording.id]) {
      void createSignedRecordingUrl(recording.storage_path, SIGNED_URL_SECONDS).then((url) => setAudio((current) => ({ ...current, [recording.id]: url }))).catch((err: Error) => setError(err.message));
    }
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // An agent only opens leads they own, or unowned leads they have spoken to.
  const forbidden = role === "agent" && !callsResult.isPending && (ownerId ? ownerId !== me?.id : !summary.agents.some((agent) => agent.name.toLowerCase() === me?.name.trim().toLowerCase()));
  if (forbidden) return <div className="lj-detail"><p className="lj-empty">This contact is assigned to another agent.</p></div>;

  const name = summary.name ?? row?.name ?? null;
  const phone = `+91${leadKey}`;
  const firstName = name?.split(/\s+/)[0] ?? "lead";
  const latest = summary.latest;
  const status = STATUS[(latest?.lead_temperature as Temperature | undefined) ?? row?.temperature ?? "unknown"] ?? STATUS.unknown;
  const company = summary.company ?? row?.company ?? null;
  const canCall = phoneState === "registered";
  const call = () => { void dial(phone); if (role === "agent") navigate("/agent"); };

  const reanalyze = async (retranscribe: boolean) => {
    const recordingId = selected?.recording?.id;
    if (!recordingId || reanalyzing) { setChoosing(false); return; }
    setPicked(retranscribe);
    setReanalyzing(true);
    setError(null);
    try { await retryCallAnalysis(recordingId, true, retranscribe); await callsResult.refetch(); } catch (err) { setError(err instanceof Error ? err.message : "Unable to reanalyze this call"); } finally { setReanalyzing(false); setPicked(null); setChoosing(false); }
  };

  // "Reassigned from X" sits on the first call after each reassignment.
  const reassignedAt = new Map<string, string>();
  for (const change of history) {
    const next = [...calls].reverse().find((c) => timeOf(c) >= change.created_at);
    const from = agentName(change.from_agent_id);
    if (next && from) reassignedAt.set(next.id, from);
  }
  const shown = calls.filter((c) => journeyFilter === "all" || (journeyFilter === "connected") === connected(c));
  const first = calls[calls.length - 1];
  const journeyDays = summary.first && summary.last ? Math.max(1, Math.round((Date.parse(summary.last) - Date.parse(summary.first)) / 86_400_000)) : 0;
  const route = first?.did_e164 ? routes.find((r) => r.did_e164 === first.did_e164) : undefined;
  const currentAgent = owner ?? summary.agents[0]?.name ?? null;

  const stats = [
    { icon: <PhoneList size={14} />, label: "Calls", value: summary.calls, sub: `${summary.connected} connected, ${summary.missed} missed` },
    { icon: <Timer size={14} />, label: "Talk time", value: clock(summary.talk), sub: `Avg ${clock(summary.connected ? summary.talk / summary.connected : 0)} per call` },
    { icon: <CalendarBlank size={14} />, label: "Journey", value: `${journeyDays} day${journeyDays === 1 ? "" : "s"}`, sub: summary.first && summary.last ? `${dayMonth.format(new Date(summary.first))} to ${dayMonth.format(new Date(summary.last))}` : "—" },
    { icon: <UsersThree size={14} />, label: "Agents", value: summary.agents.length, sub: summary.agents.map((a) => a.name).join(", ") || "—" },
    ...(scored ? [{ icon: <Clock size={14} />, label: "Follow-up", value: followUpLabel(latest?.next_follow_up_date) ?? "—", sub: latest?.next_action_required ?? "Not scheduled" }] : []),
  ];

  const facts: [string, string | null][] = latest ? [
    ["Requirement", latest.product_requirement], ["Budget", latest.budget_range], ["Timeline", latest.timeline_for_purchase],
    ["Decision maker", latest.decision_maker_status], ["Objections", latest.key_objections],
  ].filter((fact): fact is [string, string] => !!fact[1]) : [];

  const rail = <aside className="lj-side">
    {tagData.available && <div className="lj-box"><h3><TrendUp size={16} />Stage<span className="lj-lab">{STAGE_LABEL[clientState.stage]}</span></h3><ClientStage leadKey={leadKey} state={clientState} canEdit labelOf={(_, key) => tagData.labelOf("objection", key)} /></div>}
    {topics && <div className="lj-box"><h3><Tag size={16} />Where they stand</h3><TagChips tags={topics} defs={tagData.defs} max={12} /></div>}
    {(latest?.next_action_required || latest?.next_follow_up_date) && <div className="lj-box"><h3><ListNumbers size={16} />Next best action</h3>
      {latest.next_action_required && <div className="lj-nba"><CalendarBlank size={16} />{latest.next_action_required}</div>}
      {latest.next_follow_up_date && <div className="lj-nba"><Clock size={16} />Follow up on {followUpLabel(latest.next_follow_up_date)}</div>}
    </div>}
    {facts.length > 0 && <div className="lj-box"><h3><User size={16} />Key facts</h3><div>{facts.map(([label, value]) => <div key={label} className="lj-fact"><span>{label}</span><span>{value}</span></div>)}</div></div>}
    {summary.agents.length > 0 && <div className="lj-box"><h3><Headset size={16} />{role === "agent" ? "Reassignment history" : "Agents on this lead"}</h3>
      {summary.agents.map((agent) => {
        const current = agent.name.toLowerCase() === currentAgent?.toLowerCase();
        return <div key={agent.name} className="lj-agent"><span className="lj-av" data-on={current} style={{ width: 30, height: 30, fontSize: 11 }}>{initials(agent.name, "")}</span><span><b>{agent.name}</b><small>{current ? "Current owner" : "Previous"} · {agent.calls} call{agent.calls === 1 ? "" : "s"}</small></span></div>;
      })}
    </div>}
    {role === "admin" && route && <div className="lj-box"><h3><Signpost size={16} />Routing</h3><div className="lj-route"><span className="lj-mono">{groupPhone(route.did_e164)}</span><span>{(targets[route.id] ?? []).length ? `Priority list · ${(targets[route.id] ?? []).map((t) => t.agent_name.split(/\s+/)[0]).join(", ")}` : `Primary · ${route.agent_name}`}</span></div></div>}
  </aside>;

  const journey = <section aria-label="Call journey">
    <div className="lj-jhead"><h2>Call journey</h2><div className="lj-jf">{(["all", "connected", "missed"] as const).map((value) => <button key={value} type="button" aria-pressed={journeyFilter === value} onClick={() => setJourneyFilter(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div></div>
    {callsResult.isPending && <div className="lj-skel" style={{ margin: 0, height: 120 }} />}
    {callsResult.error && <p className="lj-empty" role="alert">Unable to load calls. {callsResult.error.message}</p>}
    <div className="lj-rail">
      {shown.map((c) => <CallEntry key={c.id} call={c} on={c.id === selected?.id} onSelect={() => setSelectedId(c.id)} reassignedFrom={reassignedAt.get(c.id)} audioUrl={c.recording ? audio[c.recording.id] : undefined}
        ai={ai} analysis={c.analysis && c.recording && details[c.recording.id] ? { ...c.analysis, ...details[c.recording.id] } : c.analysis} reanalyzing={reanalyzing && c.id === selected?.id} canRetranscribe={manage} mine={mayRedo(c)} callTags={tagData.byRecording.get(c.recording?.id ?? "")} defs={tagData.defs} onReanalyze={(r) => void reanalyze(r)} />)}
      {first && journeyFilter === "all" && <div className="lj-entry"><span className="lj-node" data-created="true"><Broadcast size={15} /></span><span className="lj-when">Lead created · {day.format(new Date(timeOf(first)))}{first.source_name ? ` · ${first.source_name}` : ""}{first.did_e164 ? ` → ${groupPhone(first.did_e164)}` : ""}</span></div>}
    </div>
  </section>;

  const reassign = reassignable && reassignOpen && <ReassignDialog onClose={() => setReassignOpen(false)} agents={reassignable} currentId={ownerId} leadKey={leadKey} name={name ?? groupPhone(phone)} />;

  if (!desktop) return <div className="lj-detail">
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      <Link to={base} className="lj-back"><CaretLeft size={14} />{role === "admin" ? "Clients" : "Contacts"}</Link>
      <span style={{ display: "flex", gap: 14 }}>
        {reassignable && <button type="button" className="lj-dl" style={{ border: 0, background: "none", cursor: "pointer" }} aria-label="Reassign" onClick={() => setReassignOpen(true)}><PencilSimple size={20} /></button>}
        {ai && mayRedo(selected) && <button type="button" className="lj-dl" style={{ border: 0, background: "none", cursor: "pointer" }} aria-label="Reanalyze" disabled={!selected?.analysis || reanalyzing} onClick={() => setChoosing(true)}><ArrowsClockwise size={20} className={reanalyzing ? "cl-spin" : undefined} /></button>}
      </span>
    </div>
    <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
      <span className="lj-av" data-on="true" style={{ width: 52, height: 52, fontSize: 19 }}>{initials(name, phone)}</span>
      <div style={{ minWidth: 0 }}><h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em" }}>{name ?? groupPhone(phone)}</h1><span style={{ fontSize: 13, color: "var(--l-muted)" }}>{[company, groupPhone(phone)].filter(Boolean).join(" · ")}</span></div>
    </div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{scored && <span className="lj-pill" data-tone={status.tone}><Pulse size={13} />{status.label}</span>}{tagData.available && clientState.history.length > 0 && <span className="lj-stage" data-stage={clientState.stage}>{STAGE_LABEL[clientState.stage]}</span>}<span className="lj-pill"><Headset size={13} />{owner ?? currentAgent ?? "Unassigned"}</span></div>
    {mayRedo(selected) && (choosing || picked != null) && <ReanalyzeChoices small picked={picked} canRetranscribe={manage} onPick={(r) => void reanalyze(r)} onCancel={() => setChoosing(false)} />}
    {error && <p className="lj-empty" role="alert" style={{ padding: 0 }}>{error}</p>}
    <div className="lj-stats">{stats.slice(0, 3).map((s) => <div key={s.label}><span className="lj-lab">{s.label}</span><span className="v">{s.value}</span><span className="s">{s.sub}</span></div>)}</div>
    <div className="lj-mtabs" role="tablist" aria-label="Lead sections">{(["journey", "insights"] as const).map((tab) => <button key={tab} type="button" role="tab" aria-selected={mobileTab === tab} onClick={() => setMobileTab(tab)}>{tab === "journey" ? "Journey" : "Insights"}</button>)}</div>
    {mobileTab === "journey" ? journey : rail}
    {browser && <div className="lj-mfoot"><Button variant="accent" onClick={call} disabled={!canCall} title={canCall ? undefined : "Browser phone is not connected"}><Phone size={19} weight="fill" />Call {firstName}</Button></div>}
    {reassign}
  </div>;

  return <div className="lj-detail">
    <header className="lj-head">
      <span className="lj-av" data-on="true" style={{ width: 56, height: 56, fontSize: 20 }}>{initials(name, phone)}</span>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}><h1>{name ?? groupPhone(phone)}</h1>{scored && <span className="lj-pill" data-tone={status.tone}><Pulse size={13} />{status.label}</span>}{tagData.available && clientState.history.length > 0 && <span className="lj-stage" data-stage={clientState.stage}>{STAGE_LABEL[clientState.stage]}</span>}</div>
        <div className="lj-meta">
          {company && <span><User size={15} />{company}</span>}
          <span className="lj-mono" style={{ fontSize: 12.5 }}><Phone size={15} />{groupPhone(phone)}</span>
          <span><Headset size={15} />Assigned to {owner ?? (role === "admin" ? "nobody yet" : currentAgent ?? "you")}</span>
        </div>
      </div>
      <div className="lj-actions">
        {reassignable && <Button variant="outline" onClick={() => setReassignOpen(true)}><PencilSimple size={16} />Reassign</Button>}
        {!ai || !mayRedo(selected) ? null : choosing || picked != null
          ? <ReanalyzeChoices picked={picked} canRetranscribe={manage} onPick={(r) => void reanalyze(r)} onCancel={() => setChoosing(false)} />
          : <Button variant="outline" onClick={() => setChoosing(true)} disabled={!selected?.analysis || reanalyzing}><ArrowsClockwise size={16} className={reanalyzing ? "cl-spin" : undefined} />Reanalyze</Button>}
        {browser && <Button variant="accent" onClick={call} disabled={!canCall} title={canCall ? undefined : "Browser phone is not connected"}><Phone size={16} weight="fill" />Call {firstName}</Button>}
      </div>
    </header>
    {error && <p className="lj-empty" role="alert" style={{ padding: 0, textAlign: "left" }}>{error}</p>}
    <div className="lj-stats">{stats.map((s) => <div key={s.label}><span className="lj-lab">{s.icon}{s.label}</span><span className="v" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.value}</span><span className="s">{s.sub}</span></div>)}</div>
    <div className="lj-body">{journey}{rail}</div>
    {reassign}
  </div>;
}

function CallEntry({ call, on, onSelect, reassignedFrom, audioUrl, ai, analysis, reanalyzing, canRetranscribe, mine, onReanalyze, callTags, defs }: {
  ai: boolean; callTags?: CallTags; defs: import("../lib/tags").TagDef[]; call: LiveCall; on: boolean; onSelect: () => void; reassignedFrom?: string; audioUrl?: string; analysis: LiveCall["analysis"]; reanalyzing: boolean; canRetranscribe: boolean; mine: boolean; onReanalyze: (retranscribe: boolean) => void;
}) {
  const player = usePlayerState();
  const ok = connected(call);
  const outbound = call.direction === "outbound";
  const outcome = outcomeOf(call);
  const done = analysis?.analysis_status === "completed" || (!!analysis?.summary && reanalyzing);
  const tags = [...(analysis?.buying_signals ?? []), ...(analysis?.pain_points ?? [])].slice(0, 4);
  const hasRecording = ok && call.recording?.upload_status === "uploaded";
  const at = new Date(timeOf(call));
  const NodeIcon = !ok ? PhoneSlash : outbound ? PhoneOutgoing : PhoneIncoming;
  return <div className="lj-entry" data-on={on} data-missed={!ok}>
    <span className="lj-node"><NodeIcon size={15} /></span>
    <span className="lj-when">{day.format(at)} · {hhmm.format(at)}{reassignedFrom && <span className="lj-reassigned"><ArrowsLeftRight size={12} />Reassigned from {reassignedFrom}</span>}</span>
    <div className="lj-card" role={on ? undefined : "button"} tabIndex={on ? undefined : 0} aria-expanded={on ? undefined : false} onClick={on ? undefined : onSelect} onKeyDown={on ? undefined : (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } }}>
      <div className="lj-chead">
        <b>{outbound ? "Outgoing call" : "Incoming call"}</b>
        {ok && <span className="lj-mono" style={{ fontSize: 12, color: "var(--l-muted)" }}>{formatDuration(talkSeconds(call))}</span>}
        <span className="lj-pill" data-tone={outcome.tone}>{outcome.label}</span>
        {call.agent_name && <span className="who"><span className="lj-av" style={{ width: 22, height: 22, fontSize: 9 }}>{initials(call.matched_agent ?? call.agent_name, "")}</span>{agentLabel(call)}</span>}
      </div>
      {!ok && <p className="lj-note">Rang out. No recording or analysis.</p>}
      {ok && analysis?.summary && <p className={`lj-sum${reanalyzing ? " lj-shimmer" : ""}`}><Sparkle size={15} />{analysis.summary}</p>}
      {ok && callTags && <TagChips tags={callTags} defs={defs} max={6} />}
      {ok && (tags.length > 0 || analysis?.sentiment) && <div className="lj-tags">{tags.map((tag) => <span key={tag}>{tag}</span>)}{analysis?.sentiment && <span className="lj-sent" data-s={analysis.sentiment}><i />{prettyLabel(analysis.sentiment)}</span>}</div>}
      {hasRecording && (on && audioUrl
        ? <div onClick={(e) => e.stopPropagation()}><CallPlayer card state={player} url={audioUrl} fallbackSeconds={talkSeconds(call)} filename={call.recording?.filename} /></div>
        : <div className="lj-player" aria-hidden={!on}><span className="lj-play"><Play size={14} weight="fill" /></span><span className="cl-wave">{Array.from({ length: 64 }, (_, i) => <span key={i} style={{ height: 4, background: "var(--wave)" }} />)}</span><span className="lj-mono" style={{ fontSize: 12, color: "var(--l-muted)" }}>{formatDuration(talkSeconds(call))}</span></div>)}
      {on && ok && done && analysis && <div className="lj-intel" onClick={(e) => e.stopPropagation()}>{analysis.analyzed_by === MINUTES_ANALYST && call.recording
        ? <MinutesPanel recordingId={call.recording.id} onReanalyze={mine ? onReanalyze : undefined} reanalyzing={reanalyzing} canRetranscribe={canRetranscribe} tagging={defs.length ? { recordingId: call.recording.id, tags: callTags, defs, canEdit: mine } : undefined} />
        : <CallIntelligence analysis={analysis} duration={formatDuration(talkSeconds(call))} onReanalyze={mine ? onReanalyze : undefined} reanalyzing={reanalyzing} canRetranscribe={canRetranscribe} tagging={call.recording?.id && defs.length ? { recordingId: call.recording.id, tags: callTags, defs, canEdit: mine } : undefined} />}</div>}
      {ai && on && ok && !done && call.recording && <p className="lj-note">{analysis ? "Analysis is in progress." : "This call has not been analysed yet."}</p>}
    </div>
  </div>;
}


function ReassignDialog({ onClose, agents, currentId, leadKey, name }: { onClose: () => void; agents: LiveAgent[]; currentId: string | null; leadKey: string; name: string }) {
  const [pick, setPick] = useState<string | null>(currentId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!pick || pick === currentId) return onClose();
    setSaving(true);
    setError(null);
    try { await reassignLead(leadKey, pick); onClose(); } catch (err) { setError(err instanceof Error ? err.message : "Unable to reassign this lead"); } finally { setSaving(false); }
  };
  return <Modal open onClose={onClose} title={`Reassign ${name}`}>
    <div className="lj-pick" role="group" aria-label="Agents">{agents.map((agent) => <button key={agent.id} type="button" aria-pressed={pick === agent.id} onClick={() => setPick(agent.id)}>
      <span className="lj-av" data-on={pick === agent.id} style={{ width: 30, height: 30, fontSize: 11 }}>{initials(agent.full_name, "")}</span>{agent.full_name}{agent.id === currentId && <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--l-muted)" }}>Current</span>}
    </button>)}</div>
    {error && <p role="alert" style={{ marginTop: 12, fontSize: 13, color: "var(--l-danger)" }}>{error}</p>}
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
      <Button variant="outline" onClick={onClose}>Cancel</Button>
      <Button variant="ink" onClick={() => void save()} disabled={saving || !pick || pick === currentId}>{saving ? "Saving…" : "Reassign"}</Button>
    </div>
  </Modal>;
}
