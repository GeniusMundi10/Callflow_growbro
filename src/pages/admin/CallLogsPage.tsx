import { Fragment, useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Flame,
  Gauge,
  Headphones,
  ListChecks,
  Loader2,
  MessageCircleMore,
  PhoneCall,
  PhoneMissed,
  RefreshCw,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { ZohoCallPanel, ZohoStatusBadge } from "../../components/ZohoCallPanel";
import { MinutesPanel } from "../../components/MinutesPanel";
import { type ZohoCallSync } from "../../lib/zohoSync";
import { useAuth } from "../../context/AuthContext";
import {
  callerInitials,
  callerLabel,
  cleanCallerName,
  createSignedRecordingUrl,
  fetchAnalysisDetail,
  type AnalysisDetail,
  formatDuration,
  formatPhone,
  type LiveCall,
} from "../../lib/telephony";
import { retryCallAnalysis, retryFailedToday } from "../../lib/operations";
import { queryClient } from "../../lib/liveData";
import { isCallHistoryComplete, loadOlderCalls, useCallZoho, useCalls, zohoKey } from "../../lib/queries";
import { dateTimeFormat, dateFormat } from "../../lib/telephony";

function dateLabel(value: string | null) {
  if (!value) return "Unknown time";
  return dateTimeFormat.format(new Date(value));
}

function dayLabel(value: string | null) {
  if (!value) return "Earlier";
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return dateFormat.format(date);
}

const SIGNED_URL_SECONDS = 900;

function answered(call: LiveCall) {
  return (call.disposition ?? "").toUpperCase() === "ANSWERED";
}

function failed(call: LiveCall) {
  return ["FAILED", "BUSY", "CONGESTION", "CHANUNAVAIL"].includes((call.disposition ?? "").toUpperCase()) || call.call_state === "failed";
}

function missed(call: LiveCall) {
  return !answered(call) && !failed(call);
}

function avatarTone(value: string | null | undefined) {
  const tones = ["bg-cobalt text-white", "bg-emerald-500 text-white", "bg-violet-500 text-white", "bg-amber-400 text-white", "bg-rose-500 text-white"];
  const hash = Array.from(value ?? "?").reduce((total, character) => total + character.charCodeAt(0), 0);
  return tones[hash % tones.length];
}

export default function CallLogsPage({ agentOnly = false }: { agentOnly?: boolean }) {
  const { user } = useAuth();
  const agentName = agentOnly ? user?.name : undefined;
  const callsQuery = useCalls(agentName);
  const calls = useMemo(() => callsQuery.data ?? [], [callsQuery.data]);
  const zohoByKey: Record<string, ZohoCallSync> = useCallZoho(agentName, callsQuery.data, callsQuery.dataUpdatedAt).data ?? {};
  const loading = callsQuery.isPending;
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("contact") ?? "");
  const [olderLoading, setOlderLoading] = useState(false);
  const [analysisDetail, setAnalysisDetail] = useState<Record<string, AnalysisDetail>>({});
  // One day is rendered at a time; scrolling near the end reveals the previous day (fetching it if not loaded yet).
  const [shownDays, setShownDays] = useState(1);
  const [agent, setAgent] = useState("all");
  const [status, setStatus] = useState("all");
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? (callsQuery.error ? callsQuery.error.message || "Unable to load call history" : null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Signed URLs live 15 min; reuse one only while it still has a minute left, else sign again.
  const [audioUrls, setAudioUrls] = useState<Record<string, { url: string; expiresAt: number }>>({});
  const [audioLoading, setAudioLoading] = useState<string | null>(null);
  const [analysisId, setAnalysisId] = useState<string | null>(null);
  const [zohoId, setZohoId] = useState<string | null>(null);
  const [retryingAnalysisId, setRetryingAnalysisId] = useState<string | null>(null);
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

  // Transcript and per-metric evidence are not in the list payload (egress); fetch them when a panel opens.
  const withDetail = (call: LiveCall): LiveCall => {
    const detail = call.recording ? analysisDetail[call.recording.id] : undefined;
    return call.analysis && detail ? { ...call, analysis: { ...call.analysis, ...detail } } : call;
  };
  const openAnalysis = (call: LiveCall) => {
    const opening = analysisId !== call.id;
    setAnalysisId(opening ? call.id : null);
    const recordingId = call.recording?.id;
    if (opening && recordingId && call.analysis && !analysisDetail[recordingId]) {
      void fetchAnalysisDetail(recordingId)
        .then((detail) => setAnalysisDetail((current) => ({ ...current, [recordingId]: detail })))
        .catch(() => undefined);
    }
  };

  const agents = useMemo(() => Array.from(new Set(calls.map((call) => call.agent_name).filter(Boolean))) as string[], [calls]);
  // Typing stays instant; the list re-filters a beat later at lower priority.
  const search = useDeferredValue(query.toLowerCase());
  const filtered = useMemo(() => calls.filter((call) => {
    const haystack = [call.caller_number, call.client_name, call.caller_name, call.did_e164, call.source_name, call.agent_name].join(" ").toLowerCase();
    const matchesStatus = status === "all" || (status === "answered" ? answered(call) : status === "failed" ? failed(call) : missed(call));
    return (!search || haystack.includes(search)) && (agent === "all" || call.agent_name === agent) && matchesStatus;
  }), [calls, search, agent, status]);

  const { answeredCount, analyzedCount, failedCount, missedCount, totalTalkTime } = useMemo(() => {
    const totals = { answeredCount: 0, analyzedCount: 0, failedCount: 0, missedCount: 0, totalTalkTime: 0 };
    for (const call of calls) {
      if (answered(call)) totals.answeredCount += 1;
      if (failed(call)) totals.failedCount += 1;
      if (missed(call)) totals.missedCount += 1;
      if (call.analysis?.analysis_status === "completed" && call.analysis.analyzed_by !== FILTER_ANALYST) totals.analyzedCount += 1;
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
  const filtering = Boolean(search) || agent !== "all" || status !== "all";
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

  const togglePlayer = async (call: LiveCall) => {
    const recording = call.recording;
    if (!recording || !answered(call) || recording.upload_status !== "uploaded") return;
    if (expandedId === call.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(call.id);
    if ((audioUrls[call.id]?.expiresAt ?? 0) > Date.now()) return;
    setAudioLoading(call.id);
    setError(null);
    try {
      const url = await createSignedRecordingUrl(recording.storage_path, SIGNED_URL_SECONDS);
      setAudioUrls((current) => ({ ...current, [call.id]: { url, expiresAt: Date.now() + (SIGNED_URL_SECONDS - 60) * 1000 } }));
    } catch (err) {
      setExpandedId(null);
      setError(err instanceof Error ? err.message : "Unable to prepare the recording");
    } finally {
      setAudioLoading(null);
    }
  };

  const retryAnalysis = async (recordingId: string, force = false, retranscribe = false) => {
    setRetryingAnalysisId(recordingId);
    setError(null);
    try {
      await retryCallAnalysis(recordingId, force, retranscribe); // the analysis row's realtime event refreshes just this call
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to retry call analysis");
    } finally {
      setRetryingAnalysisId(null);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-sm text-secondary">A focused view of every customer call.</p><p className="mt-1 text-xs text-muted">Caller identity, route, outcome, and recording in one place.</p></div>
        <div className="mt-3 flex flex-wrap items-center gap-2 sm:mt-0">
          {!agentOnly && failedToday > 0 && <button disabled={bulkBusy} onClick={() => setConfirmBulk((open) => !open)} aria-expanded={confirmBulk} className="inline-flex w-fit items-center gap-2 rounded-xl border border-warning/20 bg-warning-soft px-3.5 py-2.5 text-sm font-semibold text-warning transition hover:bg-warning-soft disabled:opacity-50">{bulkBusy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Process {failedToday} failed today</button>}
          <button onClick={() => { setError(null); void callsQuery.refetch(); }} className="inline-flex w-fit items-center gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 text-sm font-medium text-secondary transition hover:bg-subtle"><RefreshCw size={15} className={callsQuery.isFetching ? "animate-spin" : ""} /> Refresh</button>
        </div>
      </div>
      {confirmBulk && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-warning/20 bg-warning-soft px-3 py-2"><span className="min-w-0 flex-1 basis-60 text-xs text-warning">Queue all of today's failed calls for analysis? Each gets a fresh round of 3 tries. Saved transcripts are reused, so only calls with no transcript are transcribed again.</span><button onClick={() => setConfirmBulk(false)} className="whitespace-nowrap rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-secondary">Cancel</button><button disabled={bulkBusy} onClick={() => void processFailedToday()} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-warning px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"><RefreshCw size={13} /> Process now</button></div>}
      {notice && <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-success/20 bg-success-soft px-4 py-3 text-sm text-success"><span>{notice}</span><button onClick={() => setNotice(null)} className="text-xs font-semibold underline">Dismiss</button></div>}

      <div className="surface-card mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-line bg-panel px-4 py-3"><SummaryCard label="All calls" value={calls.length} icon={<PhoneCall size={17} />} /><SummaryCard label="Answered" value={answeredCount} icon={<CheckCircle2 size={17} />} tone="green" /><SummaryCard label="Missed" value={missedCount} icon={<PhoneMissed size={17} />} tone="red" /><SummaryCard label="Failed" value={failedCount} icon={<AlertTriangle size={17} />} tone="red" /><SummaryCard label="Talk time" value={formatDuration(totalTalkTime)} icon={<Clock3 size={17} />} /><SummaryCard label="Analyzed" value={analyzedCount} icon={<Sparkles size={17} />} tone="violet" /></div>

      <div className="mt-5 rounded-xl border border-line bg-panel p-3 sm:p-3.5"><div className="flex flex-col gap-3 lg:flex-row"><div className="relative min-w-0 flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search call logs" placeholder="Search by caller, number, source or agent" className="w-full rounded-xl border border-line bg-subtle/70 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-brand focus:bg-panel focus:ring-2 focus:ring-cobalt/10" /></div><div className="flex gap-2"><FilterSelect value={status} onChange={setStatus} ariaLabel="Call status"><option value="all">All calls</option><option value="answered">Answered</option><option value="missed">Missed</option><option value="failed">Failed</option></FilterSelect><FilterSelect value={agent} onChange={setAgent} ariaLabel="Sales agent"><option value="all">All agents</option>{agents.map((name) => <option key={name} value={name}>{name}</option>)}</FilterSelect></div></div></div>

      {error && <div className="mt-4 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</div>}
      <div className="mt-5 flex items-center justify-between"><p className="text-sm font-medium text-secondary">{visibleCount} {visibleCount === 1 ? "call" : "calls"}</p><p className="hidden text-xs text-muted sm:block">Recordings appear for answered calls</p></div>

      {loading && <div className="mt-3 rounded-2xl border border-line bg-panel py-16 text-center text-sm text-muted">Loading call history…</div>}
      {!loading && filtered.length === 0 && <div className="mt-3 rounded-2xl border border-dashed border-line bg-panel py-16 text-center"><PhoneCall size={25} className="mx-auto text-faint" /><p className="mt-3 text-sm font-semibold text-secondary">No calls found</p><p className="mt-1 text-xs text-muted">Try a different search or filter.</p></div>}

      {!loading && grouped.map(([group, groupCalls]) => <section key={group} className="mt-6"><div className="mb-2 flex items-center gap-3"><span className="text-xs font-bold uppercase tracking-[0.14em] text-muted">{group}</span><div className="h-px flex-1 bg-line" /></div><div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-sm">{groupCalls.map((call, index) => <Fragment key={call.id}><CallCard call={withDetail(call)} expanded={expandedId === call.id} analysisExpanded={analysisId === call.id} audioUrl={audioUrls[call.id]?.url} audioLoading={audioLoading === call.id} onToggle={() => void togglePlayer(call)} onAnalysis={() => openAnalysis(call)} onRetryAnalysis={(recordingId, force, retranscribe) => void retryAnalysis(recordingId, force, retranscribe)} retryingAnalysis={retryingAnalysisId === call.recording?.id} isAdmin={!agentOnly} first={index === 0} zoho={zohoByKey[zohoKey(call) ?? ""] ?? null} zohoExpanded={zohoId === call.id} onZoho={() => setZohoId(zohoId === call.id ? null : call.id)} onZohoChanged={() => void queryClient.invalidateQueries({ queryKey: ["zohoCalls"] })} /></Fragment>)}</div></section>)}
      {!loading && (moreDays || !isCallHistoryComplete(agentName)) && <div ref={sentinel}><button disabled={olderLoading} onClick={() => void showMore()} className="mt-5 w-full rounded-xl border border-line bg-panel py-3 text-xs font-semibold text-secondary disabled:opacity-50">{olderLoading ? "Loading older calls…" : filtering ? "Search the previous day too" : "Show previous day"}</button></div>}
    </>
  );
}

function CallCard({ call, expanded, analysisExpanded, audioUrl, audioLoading, onToggle, onAnalysis, onRetryAnalysis, retryingAnalysis, isAdmin, first, zoho, zohoExpanded, onZoho, onZohoChanged }: { call: LiveCall; expanded: boolean; analysisExpanded: boolean; audioUrl?: string; audioLoading: boolean; onToggle: () => void; onAnalysis: () => void; onRetryAnalysis: (recordingId: string, force?: boolean, retranscribe?: boolean) => void; retryingAnalysis: boolean; isAdmin: boolean; first: boolean; zoho: ZohoCallSync | null; zohoExpanded: boolean; onZoho: () => void; onZohoChanged: () => void }) {
  const [confirmReanalyze, setConfirmReanalyze] = useState(false);
  const isAnswered = answered(call);
  const isFailed = failed(call);
  const state = call.analysis ? analysisState(call.analysis) : null;
  const outbound = call.direction === "outbound";
  const ready = isAnswered && call.recording?.upload_status === "uploaded";
  const name = cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name);
  const number = formatPhone(call.caller_number);
  const identity = callerLabel(name, call.caller_number);
  const initials = callerInitials(name, call.caller_number);
  const tone = avatarTone(call.caller_number);
  return <div className={`call-row ${!first ? "border-t border-soft" : ""} transition-colors hover:bg-subtle/70 ${expanded ? "bg-cobalt/[0.025]" : ""}`}>
    <div className="flex gap-3 px-4 py-3 sm:gap-4 sm:px-5 sm:py-3.5">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold ${tone}`}>{initials}</div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><p className="truncate text-sm font-semibold text-primary">{identity}</p>{name && <p className="mt-0.5 text-sm text-secondary">{number}</p>}</div><div className="flex items-center gap-2 sm:pl-3"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold ${isAnswered ? "bg-success-soft text-success" : isFailed ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger"}`}>{isAnswered ? <CheckCircle2 size={13} /> : isFailed ? <XCircle size={13} /> : <PhoneMissed size={13} />}{isAnswered ? "Answered" : isFailed ? (call.failure_code ?? call.disposition ?? "Failed") : "Missed"}</span>{outbound ? <ArrowUpRight size={15} className={isAnswered ? "text-brand" : "text-danger"} /> : <ArrowDownLeft size={15} className={isAnswered ? "text-success" : "text-danger"} />}</div></div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"><span className="font-medium text-secondary">{call.context === "mobile-import" ? "Mobile sync" : outbound ? "Outbound" : formatPhone(call.did_e164 ?? call.called_number)}</span><span>{outbound ? `From ${formatPhone(call.did_e164)}` : (call.source_name ?? "Direct line")}</span><span>{call.agent_name ?? "Unassigned"}</span><span>{dateLabel(call.started_at)}</span></div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-4 text-xs">{isAnswered && <span><span className="text-muted">Talk time </span><strong className="font-semibold text-primary">{formatDuration(call.billable_seconds)}</strong></span>}{isFailed && <span className="inline-flex items-center gap-1 text-warning"><AlertTriangle size={13} /> {call.failure_message ?? "The call leg failed"}</span>}{ready && <span className="inline-flex items-center gap-1.5 text-brand"><Headphones size={13} /> Recording ready</span>}{state && <span className={`inline-flex items-center gap-1.5 ${state.tone}`}>{state.kind === "ready" && <Sparkles size={13} />}{state.kind === "attention" && <AlertTriangle size={13} />}{state.label}</span>}</div><div className="flex min-w-0 flex-wrap items-center gap-4">{zoho && <button onClick={onZoho} aria-expanded={zohoExpanded} className="rounded-full transition hover:opacity-80"><ZohoStatusBadge sync={zoho} /></button>}{call.analysis && <button aria-expanded={analysisExpanded} onClick={onAnalysis} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${analysisExpanded ? "bg-violet-600 text-white" : "border border-insight/20 bg-insight-soft text-insight hover:bg-insight-soft"}`}><BarChart3 size={13} />{analysisExpanded ? "Hide insights" : "Insights"}</button>}{call.analysis?.analysis_status === "failed" && call.recording?.id && <button disabled={retryingAnalysis} onClick={() => onRetryAnalysis(call.recording!.id)} className="inline-flex items-center gap-1.5 rounded-xl border border-warning/20 bg-warning-soft px-3 py-1.5 text-xs font-semibold text-warning hover:bg-warning-soft disabled:opacity-50">{retryingAnalysis ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} {state?.kind === "attention" ? "Retry analysis" : "Retry now"}</button>}{call.analysis?.analysis_status === "completed" && call.recording?.id && <>{confirmReanalyze && <span className="order-last flex w-full flex-wrap items-center gap-2 rounded-xl border border-warning/20 bg-warning-soft px-3 py-2"><span className="min-w-0 flex-1 basis-40 text-xs text-warning">Re-run the analysis for this call only? The saved transcript is reused (the audio is not processed again) and current insights will be replaced.</span>{isAdmin && <button disabled={retryingAnalysis} onClick={() => { setConfirmReanalyze(false); onRetryAnalysis(call.recording!.id, true, true); }} className="whitespace-nowrap rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-secondary">Re-transcribe</button>}<button onClick={() => setConfirmReanalyze(false)} className="whitespace-nowrap rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-secondary">Cancel</button><button disabled={retryingAnalysis} onClick={() => { setConfirmReanalyze(false); onRetryAnalysis(call.recording!.id, true); }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-warning px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"><RefreshCw size={13} /> Reanalyze</button></span>}<button disabled={retryingAnalysis} aria-expanded={confirmReanalyze} aria-label="Reanalyze this call" onClick={() => setConfirmReanalyze((open) => !open)} title="Re-run the AI analysis for this call only" className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-secondary hover:bg-subtle disabled:opacity-50">{retryingAnalysis ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}<span className="hidden sm:inline">Reanalyze</span></button></>}{ready && <button aria-expanded={expanded} disabled={audioLoading} onClick={onToggle} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${expanded ? "bg-cobalt text-white" : "bg-action text-white hover:bg-navy-800"} disabled:cursor-not-allowed disabled:opacity-50`}>{audioLoading ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{audioLoading ? "Loading" : expanded ? "Hide recording" : "Listen"}{expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>}</div></div>
      </div>
    </div>
    {expanded && audioUrl && <div className="border-t border-brand/10 bg-cobalt/[0.025] px-4 pb-5 pt-4 sm:px-5"><div className="rounded-2xl border border-brand/15 bg-panel p-4"><div className="mb-3 flex items-center gap-3"><span className="rounded-xl bg-cobalt/10 p-2 text-brand"><Headphones size={16} /></span><div><p className="text-sm font-semibold text-primary">Call recording</p><p className="text-xs text-muted">{number} · {formatDuration(call.billable_seconds)} talk time</p></div></div><audio className="h-10 w-full" controls autoPlay preload="metadata" src={audioUrl} /></div></div>}
    {analysisExpanded && call.analysis && (call.analysis.analyzed_by === "CallingFlow MoM" && call.recording?.id ? <MinutesPanel recordingId={call.recording.id} /> : <AnalysisPanel analysis={call.analysis} />)}
    {zohoExpanded && zoho && <div className="border-t border-warning/20 bg-warning-soft/30 px-4 pb-5 pt-4 sm:px-5"><ZohoCallPanel sync={zoho} onChanged={onZohoChanged} /></div>}
  </div>;
}

function AnalysisPanel({ analysis }: { analysis: NonNullable<LiveCall["analysis"]> }) {
  const skipped = analysis.analyzed_by === FILTER_ANALYST;
  const [tab, setTab] = useState<"details" | "transcript" | "summary" | "lead" | "efficacy" | "actions">(skipped ? "summary" : "lead");
  const fields = [
    ["Customer name", analysis.customer_name], ["Company name", analysis.company_name], ["Phone number", analysis.phone_number],
    ["Product/service requirement", analysis.product_requirement], ["Budget range", analysis.budget_range], ["Timeline for purchase", analysis.timeline_for_purchase],
    ["Decision maker status", analysis.decision_maker_status], ["Key objections", analysis.key_objections], ["Next follow-up date", analysis.next_follow_up_date],
    ["Next action required", analysis.next_action_required],
  ];
  const allTabs = [["lead", "Lead score"], ["efficacy", "Call efficacy"], ["actions", "Coaching"], ["details", "Call details"], ["transcript", "Transcript"], ["summary", "Summary"]] as const;
  const tabs = skipped ? allTabs.filter(([key]) => key === "summary" || key === "transcript") : allTabs; // a skipped call has no scores to show
  const temperature = analysis.lead_temperature ?? "unknown";
  const temperatureClass = temperature === "hot" ? "bg-danger-soft text-danger" : temperature === "warm" ? "bg-warning-soft text-warning" : temperature === "cold" ? "bg-info-soft text-info" : "bg-raised text-secondary";
  const metricStatusClass = (status: string) => status === "hit" ? "bg-success-soft text-success" : status === "missed" ? "bg-warning-soft text-warning" : status === "negative" ? "bg-danger-soft text-danger" : "bg-raised text-secondary";
  return <div className="border-t border-insight/20 bg-insight-soft/40 px-4 pb-5 pt-4 sm:px-5"><div className="rounded-2xl border border-insight/20 bg-panel p-4"><div className="flex flex-col gap-3"><div className="flex items-start justify-between gap-3"><div><p className="text-sm font-semibold text-primary">Call intelligence</p><p className="mt-0.5 text-xs text-muted">Lead quality, sales performance, and next actions from this recording</p></div><span className="inline-flex items-center gap-1.5 rounded-full bg-insight-soft px-2.5 py-1.5 text-xs font-semibold text-insight"><Sparkles size={13} /> AI processed</span></div><div role="tablist" aria-label="Call insight sections" className="insight-tabs flex max-w-full gap-1 overflow-x-auto rounded-xl bg-subtle p-1">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${tab === key ? "bg-panel text-primary shadow-sm" : "text-secondary hover:text-primary"}`}>{label}</button>)}</div></div>{tab === "lead" && <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div className="rounded-xl border border-soft bg-subtle/70 p-4 sm:col-span-2 lg:col-span-1"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Lead temperature</p><div className="mt-2 flex items-center gap-2"><Flame size={18} className={temperature === "hot" ? "text-danger" : temperature === "warm" ? "text-warning" : "text-info"} /><span className={`rounded-full px-2.5 py-1 text-sm font-bold capitalize ${temperatureClass}`}>{temperature}</span></div><p className="mt-2 text-xs leading-5 text-secondary">{analysis.lead_score_reason || "Lead temperature is not available yet."}</p></div><ScoreTile label="Lead score" value={analysis.lead_score ?? "—"} suffix="/100" icon={<Gauge size={16} />} /><ScoreTile label="Buying urgency" value={prettyLabel(analysis.buying_urgency)} icon={<Clock3 size={16} />} /><ScoreTile label="Potential revenue" value={prettyLabel(analysis.potential_revenue_band)} icon={<TrendingIcon />} /><div className="rounded-xl border border-soft bg-panel p-4 sm:col-span-2 lg:col-span-4"><div className="flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Revenue and follow-up signal</p><span className="text-xs font-semibold capitalize text-secondary">{prettyLabel(analysis.revenue_category)}</span></div><p className="mt-2 text-sm leading-6 text-primary">{analysis.next_action_required || analysis.summary || "No follow-up signal was detected."}</p></div></div>}{tab === "efficacy" && <div className="mt-4"><div className="grid grid-cols-2 gap-3 sm:grid-cols-5"><ScoreTile label="Composite" value={analysis.efficacy_composite_score ?? "—"} suffix="/100" icon={<Gauge size={16} />} /><ScoreTile label="Mandatory" value={analysis.mandatory_subscore ?? "—"} suffix="%" icon={<ListChecks size={16} />} /><ScoreTile label="Optional" value={analysis.optional_subscore ?? "—"} suffix="%" icon={<CheckCircle2 size={16} />} /><ScoreTile label="Penalty" value={analysis.penalty_applied ?? "—"} icon={<XCircle size={16} />} /><ScoreTile label="Gate" value={analysis.passed_gate === null ? "—" : analysis.passed_gate ? "Pass" : "Review"} icon={analysis.passed_gate ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />} /></div><div className="mt-4 flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${analysis.passed_gate ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>{prettyLabel(analysis.efficacy_status ?? "not scored")}</span><span className="text-xs text-secondary">Optional hit rate {analysis.optional_hit_rate === null ? "—" : `${Math.round(analysis.optional_hit_rate * 100)}%`}</span><span className="text-xs text-secondary">Negative flags {analysis.negative_flag_count ?? 0}</span></div><p className="mt-3 rounded-xl bg-subtle p-3 text-xs leading-5 text-secondary">{analysis.gate_reasoning || "Gate reasoning is not available."}</p><div className="mt-4 space-y-2">{(analysis.metric_evaluations ?? []).map((metric) => <div key={metric.metricId} className="rounded-xl border border-soft bg-panel p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><span className="text-sm font-semibold text-primary">{metric.label || prettyLabel(metric.metricId)}</span>{metric.prefix && <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-muted">{metric.prefix}</span>}</div><span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${metricStatusClass(metric.status)}`}>{prettyLabel(metric.status)}</span></div>{(metric.evidence || metric.reasoning) && <p className="mt-2 text-xs leading-5 text-secondary">{metric.evidence || metric.reasoning}</p>}</div>)}</div></div>}{tab === "actions" && <div className="mt-4 grid gap-3 lg:grid-cols-2"><div className="rounded-xl border border-soft bg-subtle/70 p-4"><div className="flex items-center gap-2"><MessageCircleMore size={16} className="text-insight" /><p className="text-xs font-semibold uppercase tracking-wide text-muted">Coaching summary</p></div><p className="mt-2 text-sm leading-6 text-primary">{analysis.coaching_summary || "No coaching summary is available."}</p></div><div className="rounded-xl border border-soft bg-subtle/70 p-4"><div className="flex items-center gap-2"><ListChecks size={16} className="text-insight" /><p className="text-xs font-semibold uppercase tracking-wide text-muted">Recommended actionables</p></div><div className="mt-3 flex flex-wrap gap-2">{(analysis.recommended_actionables ?? []).length ? analysis.recommended_actionables!.map((action) => <span key={action} className="rounded-full bg-insight-soft px-2.5 py-1.5 text-xs font-semibold capitalize text-insight">{prettyLabel(action)}</span>) : <span className="text-sm text-muted">No actionables detected.</span>}</div></div><div className="rounded-xl border border-soft bg-panel p-4 lg:col-span-2"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Improvement areas</p><ul className="mt-3 space-y-2">{(analysis.improvement_areas ?? []).length ? analysis.improvement_areas!.map((area) => <li key={area} className="flex gap-2 text-sm leading-6 text-primary"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />{area}</li>) : <li className="text-sm text-muted">No specific improvement area was detected.</li>}</ul></div></div>}{tab === "details" && <div className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(([label, value]) => <div key={label} className="rounded-xl border border-soft bg-subtle/70 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p><p className={`mt-1 text-sm leading-5 ${value ? "text-primary" : "italic text-muted"}`}>{value || "Not detected"}</p></div>)}</div>}{tab === "transcript" && <div className="mt-4"><div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wide text-muted">{analysis.transcript_language ? `Language · ${analysis.transcript_language}` : "Transcript"}</p><span className="text-xs text-muted">{analysis.transcript ? "Transcribed" : "Not available"}</span></div><div className="max-h-96 overflow-y-auto rounded-xl bg-subtle p-4 text-sm leading-6 text-primary">{analysis.transcript ? <TranscriptLines text={analysis.transcript} /> : "Transcript not available for this recording."}</div></div>}{tab === "summary" && <div className="mt-4"><p className="rounded-xl bg-subtle p-4 text-sm leading-6 text-primary">{analysis.summary || "Summary not available for this recording."}</p></div>}</div></div>;
}

const MAX_TRIES = 3; // keep in sync with MAX_ANALYTICS_ATTEMPTS in api/analytics/_lib/callAnalytics.ts
const FILTER_ANALYST = "CallingFlow Filter"; // analyzed_by of a call that was skipped as too short / silent / unclear
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

/** What to tell the user about a call's analysis. "attention" = parked after 3 tries; only a manual retry moves it. */
function analysisState(analysis: NonNullable<LiveCall["analysis"]>) {
  if (analysis.analysis_status === "completed") return analysis.analyzed_by === FILTER_ANALYST ? { kind: "skipped", label: analysis.summary || "Skipped", tone: "text-muted" } : { kind: "ready", label: "Insights ready", tone: "text-insight" };
  if (analysis.analysis_status === "processing") return { kind: "working", label: "Analysing…", tone: "text-warning" };
  if (analysis.analysis_status === "pending") return { kind: "waiting", label: "Waiting to be analysed", tone: "text-warning" };
  const failures = analysis.consecutive_failures ?? 0;
  if (analysis.next_attempt_at && failures < MAX_TRIES) return { kind: "retrying", label: failures ? `Retrying (try ${failures + 1} of ${MAX_TRIES}) at ${clock(analysis.next_attempt_at)}` : `Waiting to retry at ${clock(analysis.next_attempt_at)}`, tone: "text-warning" };
  return { kind: "attention", label: "Needs attention", tone: "text-danger" };
}

/** Transcript with speaker labels ("Priya Nair: ...", "Customer: ...", "Speaker 1: ...") picked out. A label only counts if it opens at least 2 lines, so a stray "Note: ..." sentence or a plain transcript renders as before. */
function TranscriptLines({ text }: { text: string }) {
  // Lines may start with a "[m:ss] " time (OpenAI diarized transcripts).
  const lines = text.split("\n").map((line) => /^(\[\d+:\d{2}\]\s*)?([^:\n]{1,40}):\s*(.*)$/.exec(line));
  const counts = new Map<string, number>();
  for (const match of lines) if (match) counts.set(match[2], (counts.get(match[2]) ?? 0) + 1);
  const labels = new Set([...counts].filter(([, count]) => count >= 2).map(([label]) => label));
  return <>{text.split("\n").map((line, index) => {
    const match = lines[index];
    return <p key={index} className="whitespace-pre-wrap">{match && labels.has(match[2]) ? <>{match[1] && <span className="text-xs text-muted">{match[1]}</span>}<span className={`font-semibold ${match[2] === "Customer" ? "text-secondary" : "text-brand"}`}>{match[2]}</span> {match[3]}</> : line}</p>;
  })}</>;
}

function prettyLabel(value: string | null | undefined) {
  if (!value) return "Not detected";
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function ScoreTile({ label, value, suffix, icon }: { label: string; value: string | number; suffix?: string; icon: ReactNode }) {
  return <div className="rounded-xl border border-soft bg-subtle/70 p-3"><div className="flex items-center justify-between"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p><span className="text-insight">{icon}</span></div><p className="mt-2 text-xl font-semibold tracking-tight text-primary">{value}{suffix && <span className="ml-0.5 text-xs font-medium text-muted">{suffix}</span>}</p></div>;
}

function TrendingIcon() {
  return <span className="text-sm font-bold text-insight">₹</span>;
}

function SummaryCard({ label, value, icon, tone = "blue" }: { label: string; value: string | number; icon: ReactNode; tone?: "blue" | "green" | "red" | "violet" }) {
  const colors = { blue: "bg-cobalt/10 text-brand", green: "bg-success-soft text-success", red: "bg-danger-soft text-danger", violet: "bg-insight-soft text-insight" };
  return <div className="flex items-center gap-2"><span className={`rounded-lg p-1.5 ${colors[tone]}`}>{icon}</span><span className="text-xs text-secondary">{label}</span><strong className="text-sm font-semibold text-primary">{value}</strong></div>;
}

function FilterSelect({ value, onChange, ariaLabel, children }: { value: string; onChange: (value: string) => void; ariaLabel: string; children: ReactNode }) {
  return <select aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} className="min-w-0 rounded-xl border border-line bg-panel px-3 py-2.5 text-sm font-medium text-secondary outline-none focus:border-brand">{children}</select>;
}
