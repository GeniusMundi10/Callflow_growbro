import { Fragment, useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowsClockwise, CaretDown, CloudArrowUp, DownloadSimple, Headset, MagnifyingGlass, PhoneCall, PhoneIncoming, PhoneOutgoing, PhoneSlash, PhoneX, Play, Sparkle, Waveform } from "@phosphor-icons/react";
import whatsappIcon from "../../assets/icons/whatsapp.png";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ZohoCallPanel, ZohoStatusBadge } from "../../components/ZohoCallPanel";
import { MinutesPanel } from "../../components/MinutesPanel";
import { CallIntelligence, isSkipped, type TaggingProps } from "../../components/CallIntelligence";
import { ROW_TAG_ORDER, TagChips, hasVisibleTags } from "../../components/CallTags";
import { DIMENSION_LABEL, defsFor, useCallTags, type CallTags, type TagDef, type TagDimension } from "../../lib/tags";
import { CallPlayer, nextSpeed, usePlayerState } from "../../components/CallPlayer";
import { type ZohoCallSync } from "../../lib/zohoSync";
import { useAuth } from "../../context/AuthContext";
import { useWebCall } from "../../context/WebCallContext";
import { Button, Collapse, Kpi, MonoLabel, Segmented, SearchInput, StatusChip } from "../../ledger/ui";
import { groupPhone } from "../../ledger/format";
import { TEAMS, TEAM_LABELS, type Team } from "../../lib/registration";
import {
  agentLabel,
  agentsQuery,
  cleanCallerName,
  createSignedRecordingUrl,
  fetchAnalysisDetail,
  type AnalysisDetail,
  formatDuration,
  type LiveCall,
} from "../../lib/telephony";
import { retryCallAnalysis, retryFailedToday } from "../../lib/operations";
import { queryClient } from "../../lib/liveData";
import { isCallHistoryComplete, loadOlderCalls, startBackgroundFill, useCallZoho, useCalls, zohoKey } from "../../lib/queries";
import { DESKTOP, useMediaQuery } from "../../lib/useMediaQuery";

const SIGNED_URL_SECONDS = 900;
const timeFormat = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });

function dayLabel(value: string | null) {
  if (!value) return "Earlier";
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return `Today · ${dayMonth.format(date)}`;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday · ${dayMonth.format(date)}`;
  return dayMonth.format(date);
}

function answered(call: LiveCall) {
  return (call.disposition ?? "").toUpperCase() === "ANSWERED";
}

function failed(call: LiveCall) {
  return ["FAILED", "BUSY", "CONGESTION", "CHANUNAVAIL"].includes((call.disposition ?? "").toUpperCase()) || call.call_state === "failed";
}

function missed(call: LiveCall) {
  return !answered(call) && !failed(call);
}

const outcomeOf = (call: LiveCall) => (answered(call) ? "answered" : failed(call) ? "failed" : "missed") as "answered" | "missed" | "failed";
const OUTCOME = {
  answered: { label: "Answered", text: "var(--ink)", dot: "var(--ink)" },
  missed: { label: "Missed", text: "var(--accent-text)", dot: "var(--accent)" },
  failed: { label: "Failed", text: "var(--l-muted)", dot: "var(--disabled)" },
};
const talkOf = (call: LiveCall) => (answered(call) ? formatDuration(call.billable_seconds) : "—");
// Phone sync names every file <time>_<whatsapp|whatsappbusiness|phone|other>_…; only WhatsApp calls carry the app token.
const mobileSourceOf = (call: LiveCall) => {
  const name = (call.recording?.filename ?? "").toLowerCase();
  return name.includes("whatsappbusiness") ? "WhatsApp Business" : name.includes("whatsapp") ? "WhatsApp" : "Phone call";
};
const sourceOf = (call: LiveCall) => (call.context === "mobile-import" ? mobileSourceOf(call) : call.direction === "outbound" ? "Outbound" : call.source_name ?? "Direct line");

type Open = { id: string | null; rec: boolean; ins: boolean; play: boolean };

export default function CallLogsPage({ agentOnly = false }: { agentOnly?: boolean }) {
  const { user } = useAuth();
  const { dial, state: phoneState } = useWebCall();
  const navigate = useNavigate();
  const desktop = useMediaQuery(DESKTOP);
  const agentName = agentOnly ? user?.name : undefined;
  const tagData = useCallTags();
  // Department = the calling agent's team (Sales, HR, Operations, ...). Admin view only; an agent who is not in the agents list has none.
  const agentTeams = useQuery({ ...agentsQuery, enabled: !agentOnly }).data;
  const teamOfAgent = useMemo(() => new Map((agentTeams ?? []).map((a) => [a.full_name, (a.team ?? "sales") as Team])), [agentTeams]);
  const teamOf = (call: LiveCall) => (!agentOnly && call.agent_name ? teamOfAgent.get(call.agent_name) : undefined);
  const departmentOf = (call: LiveCall) => { const team = teamOf(call); return team ? TEAM_LABELS[team] : null; };
  const callsQuery = useCalls(agentName);
  const calls = useMemo(() => callsQuery.data ?? [], [callsQuery.data]);
  const zohoByKey: Record<string, ZohoCallSync> = useCallZoho(agentName, callsQuery.data, callsQuery.dataUpdatedAt).data ?? {};
  const loading = callsQuery.isPending;
  // Only this page shows older days, so the quiet one-day pre-load starts here (once per scope), after the first page.
  useEffect(() => { if (callsQuery.isSuccess) startBackgroundFill(agentName); }, [callsQuery.isSuccess, agentName]);
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("contact") ?? "");
  const [olderLoading, setOlderLoading] = useState(false);
  const [analysisDetail, setAnalysisDetail] = useState<Record<string, AnalysisDetail>>({});
  // One day is rendered at a time; scrolling near the end reveals the previous day (fetching it if not loaded yet).
  const [shownDays, setShownDays] = useState(1);
  const [agent, setAgent] = useState("all");
  const [dept, setDept] = useState<"all" | Team>("all");
  const [status, setStatus] = useState<"all" | "answered" | "missed" | "failed">("all");
  // Tag filters (also reachable from the tag analytics page via ?type= / ?service= / ?objection=).
  const [tagFilter, setTagFilter] = useState<Partial<Record<TagDimension, string>>>(() => ({ call_type: searchParams.get("type") ?? undefined, service_line: searchParams.get("service") ?? undefined, objection: searchParams.get("objection") ?? undefined, lead_action: searchParams.get("action") ?? undefined }));
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? (callsQuery.error ? callsQuery.error.message || "Unable to load call history" : null);
  // One call is open at a time; its recording and insights toggle together (row click) or alone (their buttons).
  const [open, setOpen] = useState<Open>({ id: null, rec: false, ins: false, play: false });
  // Signed URLs live 15 min; reuse one only while it still has a minute left, else sign again.
  const [audioUrls, setAudioUrls] = useState<Record<string, { url: string; expiresAt: number }>>({});
  const [zohoId, setZohoId] = useState<string | null>(null);
  // The row that was open stays mounted while it collapses, instead of vanishing the moment another row opens.
  const [closingId, setClosingId] = useState<string | null>(null);
  const lastOpenId = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastOpenId.current;
    lastOpenId.current = open.id;
    if (!previous || previous === open.id) return;
    const t = window.setTimeout(() => setClosingId((c) => (c === previous ? null : c)), 600);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClosingId(previous);
    return () => window.clearTimeout(t);
  }, [open.id]);
  const [retryingAnalysisId, setRetryingAnalysisId] = useState<string | null>(null);
  const retryGuard = useRef(new Set<string>());

  // Transcript and per-metric evidence are not in the list payload (egress); fetch them when a panel opens.
  const withDetail = (call: LiveCall): LiveCall => {
    const detail = call.recording ? analysisDetail[call.recording.id] : undefined;
    return call.analysis && detail ? { ...call, analysis: { ...call.analysis, ...detail } } : call;
  };
  const loadDetail = (call: LiveCall) => {
    const recordingId = call.recording?.id;
    if (recordingId && call.analysis && !analysisDetail[recordingId]) {
      void fetchAnalysisDetail(recordingId)
        .then((detail) => setAnalysisDetail((current) => ({ ...current, [recordingId]: detail })))
        .catch(() => undefined);
    }
  };
  const loadAudio = async (call: LiveCall) => {
    const recording = call.recording;
    if (!recording || (audioUrls[call.id]?.expiresAt ?? 0) > Date.now()) return;
    setError(null);
    try {
      const url = await createSignedRecordingUrl(recording.storage_path, SIGNED_URL_SECONDS);
      setAudioUrls((current) => ({ ...current, [call.id]: { url, expiresAt: Date.now() + (SIGNED_URL_SECONDS - 60) * 1000 } }));
    } catch (err) {
      setOpen((current) => (current.id === call.id ? { ...current, rec: false } : current));
      setError(err instanceof Error ? err.message : "Unable to prepare the recording");
    }
  };

  const hasRecording = (call: LiveCall) => answered(call) && call.recording?.upload_status === "uploaded";
  // A re-run flips the status to pending/processing; keep the previous insights mounted while it works.
  const hasInsights = (call: LiveCall) => call.analysis?.analysis_status === "completed" || (isRunning(call.analysis?.analysis_status) && !!call.analysis?.summary);
  const isOpen = (call: LiveCall) => open.id === call.id && (open.rec || open.ins);
  const toggleRow = (call: LiveCall) => {
    if (isOpen(call)) { setOpen({ id: call.id, rec: false, ins: false, play: false }); return; }
    const rec = hasRecording(call), ins = hasInsights(call);
    if (!rec && !ins) return;
    setOpen({ id: call.id, rec, ins, play: false });
    if (rec) void loadAudio(call);
    if (ins) loadDetail(call);
  };
  const toggleRec = (call: LiveCall) => {
    const on = open.id === call.id && open.rec;
    setOpen((current) => ({ id: call.id, rec: !on, ins: current.id === call.id && current.ins, play: !on }));
    if (!on) void loadAudio(call);
  };

  const agents = useMemo(() => Array.from(new Set(calls.map((call) => call.agent_name).filter(Boolean))) as string[], [calls]);
  const departments = useMemo(() => TEAMS.filter((team) => calls.some((call) => call.agent_name && teamOfAgent.get(call.agent_name) === team)), [calls, teamOfAgent]);
  // Typing stays instant; the list re-filters a beat later at lower priority.
  const search = useDeferredValue(query.toLowerCase());
  const filtered = useMemo(() => calls.filter((call) => {
    const haystack = [call.caller_number, call.client_name, call.caller_name, call.did_e164, call.source_name, sourceOf(call), call.agent_name, call.matched_agent, departmentOf(call)].join(" ").toLowerCase();
    const matchesStatus = status === "all" || (status === "answered" ? answered(call) : status === "failed" ? failed(call) : missed(call));
    const callTags = call.recording?.id ? tagData.byRecording.get(call.recording.id) : undefined;
    const matchesTags = (Object.keys(tagFilter) as TagDimension[]).every((dimension) => !tagFilter[dimension] || callTags?.[dimension]?.includes(tagFilter[dimension]!));
    return (!search || haystack.includes(search)) && (agent === "all" || call.agent_name === agent) && (dept === "all" || teamOf(call) === dept) && matchesStatus && matchesTags;
  }), [calls, search, agent, dept, status, tagFilter, tagData.byRecording, teamOfAgent]); // eslint-disable-line react-hooks/exhaustive-deps

  const { answeredCount, analyzedCount, failedCount, missedCount, totalTalkTime } = useMemo(() => {
    const totals = { answeredCount: 0, analyzedCount: 0, failedCount: 0, missedCount: 0, totalTalkTime: 0 };
    for (const call of calls) {
      if (answered(call)) totals.answeredCount += 1;
      if (failed(call)) totals.failedCount += 1;
      if (missed(call)) totals.missedCount += 1;
      if (call.analysis?.analysis_status === "completed" && !isSkipped(call.analysis)) totals.analyzedCount += 1;
      totals.totalTalkTime += call.billable_seconds ?? 0;
    }
    return totals;
  }, [calls]);
  const days = useMemo(() => {
    const groups = new Map<string, LiveCall[]>();
    for (const call of filtered) {
      const key = dayLabel(call.started_at);
      const group = groups.get(key);
      if (group) group.push(call); else groups.set(key, [call]);
    }
    return Array.from(groups.entries());
  }, [filtered]);
  // A search or filter looks across every loaded day; browsing shows one day at a time.
  const tagFiltering = Object.values(tagFilter).some(Boolean);
  const filtering = Boolean(search) || agent !== "all" || dept !== "all" || status !== "all" || tagFiltering;
  const grouped = filtering ? days : days.slice(0, shownDays);
  const visibleCount = grouped.reduce((sum, [, dayCalls]) => sum + dayCalls.length, 0);
  const moreDays = shownDays < days.length && !filtering;

  const showMore = async () => {
    if (olderLoading) return;
    if (moreDays) { setShownDays((count) => count + 1); return; }
    if (isCallHistoryComplete(agentName)) return;
    setOlderLoading(true);
    try {
      if (await loadOlderCalls(agentName)) setShownDays((count) => count + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load older calls."); }
    finally { setOlderLoading(false); }
  };
  // While filtering, scrolling never walks back through history on its own (a rare match could mean hundreds of days): the button does.
  const onSentinelVisible = useEffectEvent(() => { if (!filtering) void showMore(); });
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = sentinel.current;
    if (!target) return;
    const observer = new IntersectionObserver((entries) => { if (entries[0]?.isIntersecting) onSentinelVisible(); }, { rootMargin: "600px" });
    observer.observe(target);
    return () => observer.disconnect();
    // Re-observe as the list grows: if the sentinel is still on screen, the next page follows straight away.
  }, [loading, shownDays, days.length]);

  const retryAnalysis = async (recordingId: string, force = false, retranscribe = false) => {
    if (retryGuard.current.has(recordingId)) return; // synchronous: a second tap lands before state re-renders
    retryGuard.current.add(recordingId);
    setRetryingAnalysisId(recordingId);
    setError(null);
    try {
      await retryCallAnalysis(recordingId, force, retranscribe); // the analysis row's realtime event refreshes just this call
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to retry call analysis");
    } finally {
      retryGuard.current.delete(recordingId);
      setRetryingAnalysisId(null);
    }
  };

  const [confirmBulk, setConfirmBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Calls of today whose analysis failed: what the admin button re-queues.
  const failedToday = useMemo(() => {
    const today = new Date().toDateString();
    return calls.filter((call) => call.analysis?.analysis_status === "failed" && call.started_at != null && new Date(call.started_at).toDateString() === today).length;
  }, [calls]);
  const processFailedToday = async () => {
    setConfirmBulk(false);
    setBulkBusy(true);
    setError(null);
    try {
      const result = await retryFailedToday();
      setNotice(result.found === 0 ? "No failed calls from today." : result.queued ? `${result.queued} failed call${result.queued === 1 ? "" : "s"} queued for analysis. Status updates here as each one finishes.` : `${result.processed ?? 0} of ${result.found} failed calls processed (local test run).`);
      void callsQuery.refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to queue the failed calls");
    } finally {
      setBulkBusy(false);
    }
  };

  const callBack = (call: LiveCall) => {
    const number = call.direction === "outbound" ? call.called_number : call.caller_number;
    if (!number) return;
    void dial(number);
    if (agentOnly) navigate("/agent");
  };
  const canCall = phoneState === "registered";

  const exportCsv = () => {
    const rows = [["Time", "Caller", "Source", "Agent", "Department", "Outcome", "Talk (s)"], ...filtered.map((call) => [call.started_at ?? "", call.caller_number ?? "", sourceOf(call), agentLabel(call) ?? "", departmentOf(call) ?? "", OUTCOME[outcomeOf(call)].label, String(call.billable_seconds ?? 0)])];
    const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "call-logs.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const pct = (n: number) => (calls.length ? `${((n / calls.length) * 100).toFixed(1)}%` : "—");
  const talkSub = totalTalkTime >= 3600 ? `${Math.floor(totalTalkTime / 3600)} h ${Math.floor((totalTalkTime % 3600) / 60)} m` : `${Math.round(totalTalkTime / 60)} min`;
  const refresh = () => { setError(null); void callsQuery.refetch(); };
  const statusOptions = [{ value: "all" as const, label: "All" }, { value: "answered" as const, label: "Answered" }, { value: "missed" as const, label: "Missed" }, { value: "failed" as const, label: "Failed" }];

  return (
    <>
      {desktop ? <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 30 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: agentOnly ? 8 : 6 }}><MonoLabel style={{ letterSpacing: ".04em" }}>Caller, route, outcome and recording in one place</MonoLabel><h1 style={{ margin: 0, fontSize: 34, fontWeight: 600, letterSpacing: "-0.025em" }}>Call logs</h1></div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {!agentOnly && failedToday > 0 && <Button variant="outline" size={34} disabled={bulkBusy} aria-expanded={confirmBulk} onClick={() => setConfirmBulk((open) => !open)}><ArrowsClockwise size={15} className={bulkBusy ? "cl-spin" : undefined} />{bulkBusy ? "Queuing…" : `Process ${failedToday} failed today`}</Button>}
          {agentOnly ? user?.presence === "available" && <StatusChip>Available</StatusChip> : <Button variant="outline" size={34} onClick={exportCsv}><DownloadSimple size={15} />Export CSV</Button>}
          <Button size={34} onClick={refresh}>{agentOnly ? <CloudArrowUp size={15} /> : <ArrowsClockwise size={15} />}Refresh</Button>
        </div>
      </header> : <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: "-0.025em" }}>Call logs</h1>
        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>{!agentOnly && failedToday > 0 && <button type="button" aria-label={`Process ${failedToday} failed today`} aria-expanded={confirmBulk} disabled={bulkBusy} onClick={() => setConfirmBulk((open) => !open)} style={{ height: 42, padding: "0 14px", border: "1px solid var(--border)", borderRadius: 21, background: "transparent", color: "var(--ink)", font: "inherit", fontSize: 13, cursor: "pointer" }}>{bulkBusy ? "Queuing…" : `${failedToday} failed`}</button>}<button type="button" aria-label="Refresh" onClick={refresh} style={{ width: 42, height: 42, border: "1px solid var(--border)", borderRadius: "50%", display: "grid", placeItems: "center", background: "transparent", color: "var(--ink)", cursor: "pointer", padding: 0 }}><ArrowsClockwise size={17} /></button></span>
      </div>}

      {desktop ? <Kpi items={[
        { label: "All calls", value: calls.length, sub: agentOnly ? "your calls" : `${days.length} day${days.length === 1 ? "" : "s"} loaded` },
        { label: "Answered", value: answeredCount, sub: pct(answeredCount) },
        { label: "Missed", value: missedCount, sub: pct(missedCount), accent: true },
        { label: "Failed", value: failedCount, sub: pct(failedCount) },
        { label: "Talk time", value: formatDuration(totalTalkTime), sub: talkSub },
        { label: "Analyzed", value: analyzedCount, sub: answeredCount ? `${((analyzedCount / answeredCount) * 100).toFixed(1)}% of answered` : "—" },
      ]} /> : <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", borderTop: "1px solid var(--hairline)", borderBottom: "1px solid var(--hairline)" }}>
        {[["All", calls.length], ["Answered", answeredCount], ["Missed", missedCount], ["Failed", failedCount]].map(([label, value], i) => <div key={label} style={{ padding: i ? "14px 0 14px 10px" : "14px 0", borderLeft: i ? "1px solid var(--hairline)" : undefined, display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 11.5, color: "var(--l-muted)" }}>{label}</span><span style={{ fontSize: 20, fontWeight: 500, color: label === "Missed" ? "var(--accent-text)" : undefined }}>{value}</span></div>)}
      </div>}

      <div className="cl-toolbar" style={{ marginTop: desktop ? 30 : 20 }}>
        <SearchInput value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search call logs" placeholder={desktop ? (agentOnly ? "Search by caller, number or source" : "Search by caller, number, source or agent") : "Search caller, number, agent"} icon={<MagnifyingGlass size={17} />} />
        <Segmented label="Call status" options={statusOptions} value={status} onChange={setStatus} />
        {!agentOnly && departments.length > 1 && <FilterSelect value={dept} onChange={(value) => setDept(value as "all" | Team)} ariaLabel="Department" label={dept === "all" ? "All departments" : TEAM_LABELS[dept]}><option value="all">All departments</option>{departments.map((team) => <option key={team} value={team}>{TEAM_LABELS[team]}</option>)}</FilterSelect>}
        {!agentOnly && <FilterSelect value={agent} onChange={setAgent} ariaLabel="Sales agent" label={agent === "all" ? "All agents" : agent}><option value="all">All agents</option>{agents.map((name) => <option key={name} value={name}>{name}</option>)}</FilterSelect>}
        <div className="cl-pills" role="tablist" aria-label="Call status">{statusOptions.map((o) => <button key={o.value} type="button" role="tab" aria-selected={status === o.value} onClick={() => setStatus(o.value)}>{o.label}</button>)}</div>
      </div>
      {tagData.available && <div className="cl-tagrow" role="group" aria-label="Filter by tag">
        {(["call_type", "service_line", "objection", "lead_action"] as const).filter((dimension) => defsFor(tagData.defs, dimension).length > 0).map((dimension) => <select key={dimension} aria-label={`Filter by ${DIMENSION_LABEL[dimension].toLowerCase()}`} value={tagFilter[dimension] ?? ""} onChange={(event) => setTagFilter((current) => ({ ...current, [dimension]: event.target.value || undefined }))}>
          <option value="">{`All ${dimension === "call_type" ? "call types" : dimension === "service_line" ? "services" : dimension === "objection" ? "objections" : "actions"}`}</option>
          {defsFor(tagData.defs, dimension).map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
        </select>)}
        {tagFiltering && <button type="button" className="clear" onClick={() => setTagFilter({})}>Clear tag filters</button>}
      </div>}
      {confirmBulk && <div role="alert" style={{ marginTop: 20, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "10px 14px", background: "var(--warn-bg)", color: "var(--warn-text)", borderRadius: 10, fontSize: 12.5 }}><span style={{ flex: "1 1 240px", minWidth: 0 }}>Queue all of today's failed calls for analysis? Each gets a fresh round of 3 tries. Saved transcripts are reused, so only calls with no transcript are transcribed again.</span><Button variant="outline" sm onClick={() => setConfirmBulk(false)}>Cancel</Button><Button sm disabled={bulkBusy} onClick={() => void processFailedToday()}><ArrowsClockwise size={14} />Process now</Button></div>}
      {notice && <div role="status" style={{ marginTop: 20, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 16px", borderRadius: 10, background: "var(--success-bg)", color: "var(--l-success)", fontSize: 13 }}><span>{notice}</span><button type="button" onClick={() => setNotice(null)} style={{ border: 0, background: "none", color: "inherit", font: "inherit", fontSize: 12, fontWeight: 600, textDecoration: "underline", cursor: "pointer" }}>Dismiss</button></div>}

      {error && <div role="alert" style={{ marginTop: 20, padding: "12px 16px", borderRadius: 10, background: "var(--danger-bg)", border: "1px solid var(--danger-border)", color: "var(--l-danger)", fontSize: 13 }}>{error}</div>}

      {loading && <p style={{ margin: "30px 0", fontSize: 13, color: "var(--l-muted)" }}>Loading call history…</p>}
      {!loading && filtered.length === 0 && <div style={{ margin: "30px 0", textAlign: "center", padding: "48px 0", color: "var(--l-muted)", fontSize: 13 }}><PhoneCall size={25} /><p style={{ margin: "12px 0 0", fontWeight: 600 }}>No calls found</p><p style={{ margin: "4px 0 0" }}>Try a different search or filter.</p></div>}

      {!loading && grouped.map(([group, groupCalls]) => <section key={group} style={{ display: "flex", flexDirection: "column", marginTop: desktop ? 30 : 20 }}>
        <div className="cl-dayhead"><span className="t">{group}<span className="n">{`${groupCalls.length} ${groupCalls.length === 1 ? "call" : "calls"}`}</span></span><span className="h">Recordings appear for answered calls</span></div>
        {desktop && <div className="cl-cols" data-agent={agentOnly}><span>TIME</span><span /><span>CALLER</span><span>{agentOnly ? "SOURCE" : "AGENT"}</span><span style={{ textAlign: "right" }}>TALK</span><span style={{ paddingLeft: 28 }}>AVAILABLE</span><span /></div>}
        {groupCalls.map((call) => {
          const c = withDetail(call);
          const rowProps = { admin: !agentOnly, department: departmentOf(c), tags: c.recording?.id ? tagData.byRecording.get(c.recording.id) : undefined, defs: tagData.defs, call: c, agentOnly, shown: open.id === call.id || closingId === call.id, isOpen: isOpen(call), rec: open.id === call.id && open.rec, ins: open.id === call.id && open.ins, autoPlay: open.id === call.id && open.play, audioUrl: audioUrls[call.id]?.url, hasRec: hasRecording(call), hasIns: hasInsights(call), retrying: retryingAnalysisId === call.recording?.id, zoho: zohoByKey[zohoKey(call) ?? ""] ?? null, zohoOpen: zohoId === call.id, canCall };
          const handlers = { onRow: () => toggleRow(call), onRec: () => toggleRec(call), onReanalyze: (force: boolean, retranscribe = false) => { if (call.recording?.id) void retryAnalysis(call.recording.id, force, retranscribe); }, onZoho: () => setZohoId(zohoId === call.id ? null : call.id), onZohoChanged: () => void queryClient.invalidateQueries({ queryKey: ["zohoCalls"] }), onCall: () => callBack(call) };
          return <Fragment key={call.id}>{desktop ? <DesktopRow {...rowProps} {...handlers} /> : <MobileRow {...rowProps} {...handlers} />}</Fragment>;
        })}
      </section>)}
      {!loading && (moreDays || !isCallHistoryComplete(agentName)) && <div ref={sentinel} className="cl-more"><span>Showing {visibleCount} {visibleCount === 1 ? "call" : "calls"}</span><Button variant="outline" size={34} disabled={olderLoading} onClick={() => void showMore()}>{olderLoading ? "Loading…" : "Load more"}</Button></div>}
    </>
  );
}

type RowProps = {
  admin: boolean; department: string | null; tags?: CallTags; defs: TagDef[]; call: LiveCall; agentOnly: boolean; shown: boolean; isOpen: boolean; rec: boolean; ins: boolean; autoPlay: boolean; audioUrl?: string; hasRec: boolean; hasIns: boolean; retrying: boolean;
  zoho: ZohoCallSync | null; zohoOpen: boolean; canCall: boolean;
  onRow: () => void; onRec: () => void; onReanalyze: (force: boolean, retranscribe?: boolean) => void; onZoho: () => void; onZohoChanged: () => void; onCall: () => void;
};

// The icon is the outcome (no separate column): colour + shape say answered / missed / failed, and WhatsApp calls show their app.
function Direction({ call, size }: { call: LiveCall; size: number }) {
  const outcome = outcomeOf(call);
  const color = outcome === "answered" ? "var(--ink)" : outcome === "missed" ? "var(--accent-text)" : "var(--l-muted)";
  const source = call.context === "mobile-import" ? mobileSourceOf(call) : null;
  const label = `${source && source !== "Phone call" ? `${source} · ` : ""}${OUTCOME[outcome].label}`;
  const title = outcome === "failed" ? call.failure_message ?? call.failure_code ?? label : label;
  // The WhatsApp glyph draws smaller than the phone glyphs at the same size; one step up (as in the handoff: 18 vs 16) evens them out.
  const wa = size + 2;
  // WhatsApp calls are always answered (only recordings exist), so the fixed-ink artwork never has to show an outcome colour.
  // Business calls use the same WhatsApp logo; the source label still says "WhatsApp Business".
  if (source === "WhatsApp" || source === "WhatsApp Business") {
    return <span role="img" aria-label={label} title={title} style={{ display: "inline-block", width: wa, height: wa }}><img className="cl-wa" src={whatsappIcon} alt="" style={{ display: "block", width: wa, height: wa }} /></span>;
  }
  const Icon = outcome === "missed" ? PhoneX : outcome === "failed" ? PhoneSlash : call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
  return <span role="img" aria-label={label} title={title} style={{ display: "inline-flex", color }}><Icon size={size} /></span>;
}

const MAX_TRIES = 3; // keep in sync with MAX_ANALYTICS_ATTEMPTS in api/analytics/_lib/callAnalytics.ts
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
/** A failed analysis is either waiting for its next automatic try or parked ("attention"): only a person's Retry moves a parked one. */
function failureNote(analysis: NonNullable<LiveCall["analysis"]>) {
  if (analysis.analysis_status !== "failed") return null;
  const failures = analysis.consecutive_failures ?? 0;
  if (analysis.next_attempt_at && failures < MAX_TRIES) return { parked: false, text: failures ? `Retrying (try ${failures + 1} of ${MAX_TRIES}) at ${clock(analysis.next_attempt_at)}` : `Waiting to retry at ${clock(analysis.next_attempt_at)}` };
  return { parked: true, text: "Needs attention" };
}

const isRunning = (status?: string | null) => status === "pending" || status === "processing";

function Analysis({ call, onRetry, retrying, admin, tags, defs }: { call: LiveCall; onRetry?: (force: boolean, retranscribe?: boolean) => void; retrying?: boolean; admin?: boolean; tags?: CallTags; defs: TagDef[] }) {
  const tagging: TaggingProps | undefined = call.recording?.id && defs.length ? { recordingId: call.recording.id, tags, defs, canEdit: true } : undefined; // the server allows an admin or the call's own agent
  const analysis = call.analysis!;
  if (analysis.analyzed_by === "CallingFlow MoM" && call.recording?.id) return <MinutesPanel recordingId={call.recording.id} onReanalyze={onRetry ? (r) => onRetry(true, r) : undefined} reanalyzing={!!retrying || isRunning(analysis.analysis_status)} canRetranscribe={admin} tagging={tagging} />;
  return <CallIntelligence analysis={analysis} duration={formatDuration(call.billable_seconds)} onReanalyze={onRetry ? (r) => onRetry(true, r) : undefined} reanalyzing={!!retrying || isRunning(analysis.analysis_status)} canRetranscribe={admin} tagging={tagging} />;
}

function DesktopRow({ admin, department, tags, defs, call, agentOnly, shown, isOpen, rec, ins, autoPlay, audioUrl, hasRec, hasIns, retrying, zoho, zohoOpen, canCall, onRow, onReanalyze, onZoho, onZohoChanged, onCall }: RowProps) {
  const ps = usePlayerState();
  const outcome = outcomeOf(call);
  const name = cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name);
  const clickable = hasRec || hasIns;
  const analysisState = call.analysis && !hasIns ? call.analysis.analysis_status : null;
  const sub = name ? `${name} · ${sourceOf(call)}` : sourceOf(call);
  return <div className="cl-row" data-desk="true" data-open={isOpen}>
    <div className="cl-line" data-agent={agentOnly} data-click={clickable} onClick={clickable ? onRow : undefined}>
      <span className="cl-time">{call.started_at ? timeFormat.format(new Date(call.started_at)).toLowerCase() : "—"}</span>
      <Direction call={call} size={18} />
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><span className="cl-num">{groupPhone(call.caller_number)}</span><span className="cl-sub">{sub}</span></div>
      <span style={{ color: "var(--text-2)", fontSize: agentOnly ? 13 : 14, minWidth: 0 }}>{agentOnly ? (call.context === "mobile-import" ? "Mobile handset" : call.source_name ?? "Direct line") : agentLabel(call) ?? "Unassigned"}{department && <span className="cl-sub" style={{ display: "block" }}>{department}</span>}</span>
      <span className="cl-time" style={{ textAlign: "right", color: "var(--ink)" }}>{talkOf(call)}</span>
      <div className="cl-avail" data-agent={agentOnly}>
        {hasRec && <span><Waveform size={15} />Recording</span>}
        {call.analysis && isSkipped(call.analysis) && <span title={call.analysis.summary ?? undefined} style={{ color: "var(--l-muted)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{call.analysis.summary || "Skipped"}</span>}
        {call.analysis && !hasIns && failureNote(call.analysis) && <span style={{ color: failureNote(call.analysis)!.parked ? "var(--l-danger)" : "var(--accent-text)", minWidth: 0 }}>{failureNote(call.analysis)!.text}</span>}
        {!hasRec && !(call.analysis && (isSkipped(call.analysis) || failureNote(call.analysis))) && <span style={{ color: "var(--disabled)" }}>—</span>}
      </div>
      <div className="cl-actions" onClick={(event) => event.stopPropagation()}>
        {zoho && <button type="button" onClick={onZoho} aria-expanded={zohoOpen} style={{ border: 0, background: "transparent", padding: 0, cursor: "pointer" }}><ZohoStatusBadge sync={zoho} /></button>}
        {/* One button: it opens the recording and every insight together, same as clicking the row. Reanalyze lives at the panel's foot. */}
        {hasIns && <Button variant="outline" sm aria-expanded={isOpen} onClick={onRow}><Sparkle size={14} color="var(--accent-text)" />{isOpen ? "Hide insights" : "Insights"}</Button>}
        {/* Until the first analysis finishes, its status sits where the Insights button will appear. */}
        {isRunning(analysisState) && <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--accent-text)" }}><ArrowsClockwise size={14} className="cl-spin" />Analysis running</span>}
        {analysisState === "failed" && call.recording?.id && <Button variant="outline" sm disabled={retrying} onClick={() => onReanalyze(false)}><ArrowsClockwise size={14} />{call.analysis && failureNote(call.analysis)?.parked === false ? "Retry now" : "Retry analysis"}</Button>}
        {!hasRec && !hasIns && outcome !== "answered" && <Button variant="accent-outline" sm disabled={!canCall} title={canCall ? undefined : "Browser phone is not active"} onClick={onCall} style={{ padding: "6px 11px" }}><PhoneCall size={14} />Call back</Button>}
      </div>
    </div>
    {hasVisibleTags(tags) && <div className="cl-tagline" onClick={clickable ? onRow : undefined} data-click={clickable}><TagChips tags={tags} defs={defs} max={3} dims={ROW_TAG_ORDER} /></div>}
    {hasRec && shown && <Collapse open={rec}>{audioUrl ? <CallPlayer state={ps} url={audioUrl} fallbackSeconds={call.billable_seconds ?? 0} autoPlay={autoPlay} filename={call.recording?.filename} /> : <p style={{ margin: 0, height: 44, boxSizing: "border-box", padding: "0 0 16px 120px", fontSize: 12.5, color: "var(--l-muted)" }}>Preparing recording…</p>}</Collapse>}
    {hasIns && shown && call.analysis && <Collapse open={ins}><Analysis call={call} retrying={retrying} admin={admin} tags={tags} defs={defs} onRetry={call.recording?.id ? onReanalyze : undefined} /></Collapse>}
    {zohoOpen && zoho && <div style={{ padding: "0 0 20px" }}><ZohoCallPanel sync={zoho} onChanged={onZohoChanged} /></div>}
  </div>;
}

function MobileRow({ admin, department, tags, defs, call, shown, rec, ins, autoPlay, audioUrl, hasRec, hasIns, retrying, zoho, zohoOpen, canCall, onRow, onRec, onReanalyze, onZoho, onZohoChanged, onCall }: RowProps) {
  const ps = usePlayerState();
  const spd = rec && ps.playing;
  const outcome = outcomeOf(call);
  const clickable = hasRec || hasIns;
  const time = call.started_at ? timeFormat.format(new Date(call.started_at)).toLowerCase() : "—";
  const note = call.analysis && !hasIns ? failureNote(call.analysis)?.text : null;
  const meta = [agentLabel(call), department, sourceOf(call), time, note].filter(Boolean).join(" · ");
  return <div className="cl-mrow">
    <div className="cl-mline" data-click={clickable} onClick={clickable ? onRow : undefined}>
      <span className="cl-mico"><Direction call={call} size={17} /></span>
      <span className="cl-num">{groupPhone(call.caller_number)}</span>
      <span className="cl-mmeta">{meta}</span>
      <TagChips tags={tags} defs={defs} max={3} dims={ROW_TAG_ORDER} />
      {hasRec ? <span className="cl-mplay" onClick={(event) => event.stopPropagation()}><span style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>{talkOf(call)}</span><button type="button" className="cl-mbtn" data-spd={spd ? String(ps.speed).length : undefined} aria-label={spd ? `Playback speed ${ps.speed}x, tap to change` : rec ? "Hide recording" : "Play recording"} aria-expanded={rec} onClick={spd ? () => ps.setSpeed(nextSpeed(ps.speed)) : onRec}>{spd ? <span key={ps.speed} className="cl-spd-pop">{ps.speed}x</span> : <Play size={11} weight="fill" />}</button></span>
        : outcome !== "answered" ? <button type="button" className="cl-mbtn" data-v="call" aria-label="Call back" disabled={!canCall} onClick={(event) => { event.stopPropagation(); onCall(); }} style={{ justifySelf: "end" }}><PhoneCall size={14} /></button> : <span />}
    </div>
    {hasRec && shown && <Collapse open={rec}><div style={{ padding: "2px 0 14px" }}>{audioUrl ? <CallPlayer state={ps} compact url={audioUrl} fallbackSeconds={call.billable_seconds ?? 0} autoPlay={autoPlay} filename={call.recording?.filename} /> : <p style={{ margin: 0, height: 30, fontSize: 12.5, color: "var(--l-muted)" }}>Preparing recording…</p>}</div></Collapse>}
    {hasIns && shown && call.analysis && <Collapse open={ins}><div style={{ padding: "2px 0 16px" }}><Analysis call={call} retrying={retrying} admin={admin} tags={tags} defs={defs} onRetry={call.recording?.id ? onReanalyze : undefined} /></div></Collapse>}
    {shown && (zoho || zohoOpen) && zoho && <div className="cl-mbody">
      <button type="button" onClick={onZoho} aria-expanded={zohoOpen} style={{ border: 0, background: "transparent", padding: 0, textAlign: "left" }}><ZohoStatusBadge sync={zoho} /></button>
      {zohoOpen && <ZohoCallPanel sync={zoho} onChanged={onZohoChanged} />}
    </div>}
  </div>;
}

function FilterSelect({ value, onChange, ariaLabel, label, children }: { value: string; onChange: (value: string) => void; ariaLabel: string; label: string; children: ReactNode }) {
  return <label className="cl-selbox"><Headset size={16} />{label}<CaretDown size={13} color="var(--l-faint)" /><select aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select></label>;
}
