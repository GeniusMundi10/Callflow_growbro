import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { DashboardLayout } from "../../components/DashboardLayout";
import { ZohoCallPanel, ZohoStatusBadge } from "../../components/ZohoCallPanel";
import { fetchZohoCallsByKeys, type ZohoCallSync } from "../../lib/zohoSync";
import { useAuth } from "../../context/AuthContext";
import {
  callerInitials,
  callerLabel,
  cleanCallerName,
  createSignedRecordingUrl,
  fetchCalls,
  formatDuration,
  formatPhone,
  mergeHistoricalRows,
  type LiveCall,
} from "../../lib/telephony";
import { retryCallAnalysis } from "../../lib/operations";

function dateLabel(value: string | null) {
  if (!value) return "Unknown time";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function dayLabel(value: string | null) {
  if (!value) return "Earlier";
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(date);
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

function avatarTone(value: string | null | undefined) {
  const tones = ["bg-cobalt text-white", "bg-emerald-500 text-white", "bg-violet-500 text-white", "bg-amber-400 text-white", "bg-rose-500 text-white"];
  const hash = Array.from(value ?? "?").reduce((total, character) => total + character.charCodeAt(0), 0);
  return tones[hash % tones.length];
}

export default function CallLogsPage({ agentOnly = false }: { agentOnly?: boolean }) {
  const { user } = useAuth();
  const [calls, setCalls] = useState<LiveCall[]>([]);
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("contact") ?? "");
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderOffset, setOlderOffset] = useState(1000);
  const [historyComplete, setHistoryComplete] = useState(false);
  const [agent, setAgent] = useState("all");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [audioLoading, setAudioLoading] = useState<string | null>(null);
  const [analysisId, setAnalysisId] = useState<string | null>(null);
  const [zohoByKey, setZohoByKey] = useState<Record<string, ZohoCallSync>>({});
  const [zohoId, setZohoId] = useState<string | null>(null);
  const [retryingAnalysisId, setRetryingAnalysisId] = useState<string | null>(null);
  const refreshInFlight = useRef(false);
  const hasLoaded = useRef(false);

  const load = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    if (!hasLoaded.current) setLoading(true);
    setError(null);
    try {
      const visible = await fetchCalls(agentOnly ? user?.name : undefined);
      setCalls((current) => mergeHistoricalRows(current, visible));
      try {
        const syncs = await fetchZohoCallsByKeys(visible.map(zohoKey).filter((key): key is string => Boolean(key)));
        setZohoByKey((current) => ({ ...current, ...Object.fromEntries(syncs.map((sync) => [sync.call_key, sync])) }));
      } catch {
        // The Zoho integration is optional; call logs still load without it.
        setZohoByKey({});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load call history");
    } finally {
      hasLoaded.current = true;
      setLoading(false);
      setRefreshing(false);
      refreshInFlight.current = false;
    }
  }, [agentOnly, user]);

  useEffect(() => { setCalls([]); hasLoaded.current = false; setOlderOffset(1000); setHistoryComplete(false); void load(); }, [load]);

  const loadOlder = async () => {
    setOlderLoading(true);
    try {
      const older = await fetchCalls(agentOnly ? user?.name : undefined, olderOffset);
      setCalls((current) => mergeHistoricalRows(current, older).sort((left, right) => (right.started_at ?? right.created_at).localeCompare(left.started_at ?? left.created_at)));
      setOlderOffset((offset) => offset + 1000);
      if (!older.length) setHistoryComplete(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load older calls."); }
    finally { setOlderLoading(false); }
  };

  useEffect(() => {
    const callEnded = () => { void load(); };
    const onFocus = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("callingflow:call-ended", callEnded);
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30000);
    return () => { window.clearInterval(timer); window.removeEventListener("callingflow:call-ended", callEnded); window.removeEventListener("focus", onFocus); };
  }, [load]);

  const agents = useMemo(() => Array.from(new Set(calls.map((call) => call.agent_name).filter(Boolean))) as string[], [calls]);
  const filtered = useMemo(() => calls.filter((call) => {
    const haystack = [call.caller_number, call.client_name, call.caller_name, call.did_e164, call.source_name, call.agent_name].join(" ").toLowerCase();
    const matchesStatus = status === "all" || (status === "answered" ? answered(call) : status === "failed" ? failed(call) : missed(call));
    return (!query || haystack.includes(query.toLowerCase())) && (agent === "all" || call.agent_name === agent) && matchesStatus;
  }), [calls, query, agent, status]);

  const answeredCount = calls.filter(answered).length;
  const analyzedCount = calls.filter((call) => call.analysis?.analysis_status === "completed").length;
  const failedCount = calls.filter(failed).length;
  const missedCount = calls.filter(missed).length;
  const totalTalkTime = calls.reduce((sum, call) => sum + (call.billable_seconds ?? 0), 0);
  const grouped = useMemo(() => {
    const groups = new Map<string, LiveCall[]>();
    filtered.forEach((call) => {
      const key = dayLabel(call.started_at);
      groups.set(key, [...(groups.get(key) ?? []), call]);
    });
    return Array.from(groups.entries());
  }, [filtered]);

  const togglePlayer = async (call: LiveCall) => {
    const recording = call.recording;
    if (!recording || !answered(call) || recording.upload_status !== "uploaded") return;
    if (expandedId === call.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(call.id);
    if (audioUrls[call.id]) return;
    setAudioLoading(call.id);
    setError(null);
    try {
      const url = await createSignedRecordingUrl(recording.storage_path);
      setAudioUrls((current) => ({ ...current, [call.id]: url }));
    } catch (err) {
      setExpandedId(null);
      setError(err instanceof Error ? err.message : "Unable to prepare the recording");
    } finally {
      setAudioLoading(null);
    }
  };

  const retryAnalysis = async (recordingId: string) => {
    setRetryingAnalysisId(recordingId);
    setError(null);
    try {
      await retryCallAnalysis(recordingId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to retry call analysis");
    } finally {
      setRetryingAnalysisId(null);
    }
  };

  return (
    <DashboardLayout title="Call logs">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-sm text-slate-500">A focused view of every customer call.</p><p className="mt-1 text-xs text-slate-400">Caller identity, route, outcome, and recording in one place.</p></div>
        <button onClick={() => void load()} className="mt-3 inline-flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 sm:mt-0"><RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> Refresh</button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3"><SummaryCard label="All calls" value={calls.length} icon={<PhoneCall size={17} />} /><SummaryCard label="Answered" value={answeredCount} icon={<CheckCircle2 size={17} />} tone="green" /><SummaryCard label="Missed" value={missedCount} icon={<PhoneMissed size={17} />} tone="red" /><SummaryCard label="Failed" value={failedCount} icon={<AlertTriangle size={17} />} tone="red" /><SummaryCard label="Talk time" value={formatDuration(totalTalkTime)} icon={<Clock3 size={17} />} /><SummaryCard label="Analyzed" value={analyzedCount} icon={<Sparkles size={17} />} tone="violet" /></div>

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"><div className="flex flex-col gap-3 lg:flex-row"><div className="relative min-w-0 flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by caller, number, source or agent" className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-cobalt focus:bg-white focus:ring-2 focus:ring-cobalt/10" /></div><div className="flex gap-2"><FilterSelect value={status} onChange={setStatus} ariaLabel="Call status"><option value="all">All calls</option><option value="answered">Answered</option><option value="missed">Missed</option><option value="failed">Failed</option></FilterSelect><FilterSelect value={agent} onChange={setAgent} ariaLabel="Sales agent"><option value="all">All agents</option>{agents.map((name) => <option key={name} value={name}>{name}</option>)}</FilterSelect></div></div></div>

      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <div className="mt-5 flex items-center justify-between"><p className="text-sm font-medium text-slate-600">{filtered.length} {filtered.length === 1 ? "call" : "calls"}</p><p className="hidden text-xs text-slate-400 sm:block">Recordings appear for answered calls</p></div>

      {loading && <div className="mt-3 rounded-2xl border border-slate-200 bg-white py-16 text-center text-sm text-slate-400">Loading call history…</div>}
      {!loading && filtered.length === 0 && <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white py-16 text-center"><PhoneCall size={25} className="mx-auto text-slate-300" /><p className="mt-3 text-sm font-semibold text-slate-600">No calls found</p><p className="mt-1 text-xs text-slate-400">Try a different search or filter.</p></div>}

      {!loading && grouped.map(([group, groupCalls]) => <section key={group} className="mt-6"><div className="mb-2 flex items-center gap-3"><span className="text-xs font-bold uppercase tracking-[0.14em] text-slate-400">{group}</span><div className="h-px flex-1 bg-slate-200" /></div><div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">{groupCalls.map((call, index) => <Fragment key={call.id}><CallCard call={call} expanded={expandedId === call.id} analysisExpanded={analysisId === call.id} audioUrl={audioUrls[call.id]} audioLoading={audioLoading === call.id} onToggle={() => void togglePlayer(call)} onAnalysis={() => setAnalysisId(analysisId === call.id ? null : call.id)} onRetryAnalysis={(recordingId) => void retryAnalysis(recordingId)} retryingAnalysis={retryingAnalysisId === call.recording?.id} first={index === 0} zoho={zohoByKey[zohoKey(call) ?? ""] ?? null} zohoExpanded={zohoId === call.id} onZoho={() => setZohoId(zohoId === call.id ? null : call.id)} onZohoChanged={() => void load()} /></Fragment>)}</div></section>)}
      {!loading && !historyComplete && <button disabled={olderLoading} onClick={() => void loadOlder()} className="mt-5 w-full rounded-xl border border-slate-200 bg-white py-3 text-xs font-semibold text-slate-600 disabled:opacity-50">{olderLoading ? "Loading older calls…" : "Load older calls"}</button>}
    </DashboardLayout>
  );
}

function zohoKey(call: LiveCall) {
  return call.linked_id ?? call.unique_id ?? call.recording?.linked_id ?? null;
}

function CallCard({ call, expanded, analysisExpanded, audioUrl, audioLoading, onToggle, onAnalysis, onRetryAnalysis, retryingAnalysis, first, zoho, zohoExpanded, onZoho, onZohoChanged }: { call: LiveCall; expanded: boolean; analysisExpanded: boolean; audioUrl?: string; audioLoading: boolean; onToggle: () => void; onAnalysis: () => void; onRetryAnalysis: (recordingId: string) => void; retryingAnalysis: boolean; first: boolean; zoho: ZohoCallSync | null; zohoExpanded: boolean; onZoho: () => void; onZohoChanged: () => void }) {
  const isAnswered = answered(call);
  const isFailed = failed(call);
  const outbound = call.direction === "outbound";
  const ready = isAnswered && call.recording?.upload_status === "uploaded";
  const name = cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name);
  const number = formatPhone(call.caller_number);
  const identity = callerLabel(name, call.caller_number);
  const initials = callerInitials(name, call.caller_number);
  const tone = avatarTone(call.caller_number);
  return <div className={`${!first ? "border-t border-slate-100" : ""} transition-colors hover:bg-slate-50/70 ${expanded ? "bg-cobalt/[0.025]" : ""}`}>
    <div className="flex gap-3 px-4 py-3 sm:gap-4 sm:px-5 sm:py-3.5">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold shadow-sm ${tone}`}>{initials}</div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><p className="truncate text-[15px] font-semibold text-ink">{identity}</p>{name && <p className="mt-0.5 text-sm text-slate-500">{number}</p>}</div><div className="flex items-center gap-2 sm:pl-3"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold ${isAnswered ? "bg-emerald-50 text-emerald-700" : isFailed ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-600"}`}>{isAnswered ? <CheckCircle2 size={13} /> : isFailed ? <XCircle size={13} /> : <PhoneMissed size={13} />}{isAnswered ? "Answered" : isFailed ? (call.failure_code ?? call.disposition ?? "Failed") : "Missed"}</span>{outbound ? <ArrowUpRight size={15} className={isAnswered ? "text-cobalt" : "text-red-400"} /> : <ArrowDownLeft size={15} className={isAnswered ? "text-emerald-500" : "text-red-400"} />}</div></div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400"><span className="font-medium text-slate-600">{call.context === "mobile-import" ? "Mobile sync" : outbound ? "Outbound" : formatPhone(call.did_e164 ?? call.called_number)}</span><span>{outbound ? `From ${formatPhone(call.did_e164)}` : (call.source_name ?? "Direct line")}</span><span>{call.agent_name ?? "Unassigned"}</span><span>{dateLabel(call.started_at)}</span></div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-4 text-xs">{isAnswered && <span><span className="text-slate-400">Talk time </span><strong className="font-semibold text-slate-700">{formatDuration(call.billable_seconds)}</strong></span>}{isFailed && <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle size={13} /> {call.failure_message ?? "The call leg failed"}</span>}{ready && <span className="inline-flex items-center gap-1.5 text-cobalt"><Headphones size={13} /> Recording ready</span>}{call.analysis?.analysis_status === "completed" && <span className="inline-flex items-center gap-1.5 text-violet-600"><Sparkles size={13} /> Insights ready</span>}{call.analysis && call.analysis.analysis_status !== "completed" && <span className="text-amber-600">Analysis {call.analysis.analysis_status}</span>}</div><div className="flex items-center gap-2">{zoho && <button onClick={onZoho} aria-expanded={zohoExpanded} className="rounded-full transition hover:opacity-80"><ZohoStatusBadge sync={zoho} /></button>}{call.analysis && <button onClick={onAnalysis} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${analysisExpanded ? "bg-violet-600 text-white" : "border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100"}`}><BarChart3 size={13} />{analysisExpanded ? "Hide insights" : "Insights"}</button>}{call.analysis?.analysis_status === "failed" && call.recording?.id && <button disabled={retryingAnalysis} onClick={() => onRetryAnalysis(call.recording!.id)} className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-100 disabled:opacity-50">{retryingAnalysis ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Retry analysis</button>}{ready && <button disabled={audioLoading} onClick={onToggle} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${expanded ? "bg-cobalt text-white" : "bg-ink text-white hover:bg-navy-800"} disabled:cursor-not-allowed disabled:opacity-50`}>{audioLoading ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{audioLoading ? "Loading" : expanded ? "Hide recording" : "Listen"}{expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>}</div></div>
      </div>
    </div>
    {expanded && audioUrl && <div className="border-t border-cobalt/10 bg-cobalt/[0.025] px-4 pb-5 pt-4 sm:px-5"><div className="rounded-2xl border border-cobalt/15 bg-white p-4"><div className="mb-3 flex items-center gap-3"><span className="rounded-xl bg-cobalt/10 p-2 text-cobalt"><Headphones size={16} /></span><div><p className="text-sm font-semibold text-ink">Call recording</p><p className="text-xs text-slate-400">{number} · {formatDuration(call.billable_seconds)} talk time</p></div></div><audio className="h-10 w-full" controls autoPlay preload="metadata" src={audioUrl} /></div></div>}
    {analysisExpanded && call.analysis && <AnalysisPanel analysis={call.analysis} />}
    {zohoExpanded && zoho && <div className="border-t border-orange-100 bg-orange-50/30 px-4 pb-5 pt-4 sm:px-5"><ZohoCallPanel sync={zoho} onChanged={onZohoChanged} /></div>}
  </div>;
}

function AnalysisPanel({ analysis }: { analysis: NonNullable<LiveCall["analysis"]> }) {
  const [tab, setTab] = useState<"details" | "transcript" | "summary" | "lead" | "efficacy" | "actions">("lead");
  const fields = [
    ["Customer name", analysis.customer_name], ["Company name", analysis.company_name], ["Phone number", analysis.phone_number],
    ["Product/service requirement", analysis.product_requirement], ["Budget range", analysis.budget_range], ["Timeline for purchase", analysis.timeline_for_purchase],
    ["Decision maker status", analysis.decision_maker_status], ["Key objections", analysis.key_objections], ["Next follow-up date", analysis.next_follow_up_date],
    ["Next action required", analysis.next_action_required],
  ];
  const tabs = [["lead", "Lead score"], ["efficacy", "Call efficacy"], ["actions", "Coaching"], ["details", "Call details"], ["transcript", "Transcript"], ["summary", "Summary"]] as const;
  const temperature = analysis.lead_temperature ?? "unknown";
  const temperatureClass = temperature === "hot" ? "bg-red-50 text-red-700" : temperature === "warm" ? "bg-amber-50 text-amber-700" : temperature === "cold" ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-600";
  const metricStatusClass = (status: string) => status === "hit" ? "bg-emerald-50 text-emerald-700" : status === "missed" ? "bg-amber-50 text-amber-700" : status === "negative" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-500";
  return <div className="border-t border-violet-100 bg-violet-50/40 px-4 pb-5 pt-4 sm:px-5"><div className="rounded-2xl border border-violet-100 bg-white p-4"><div className="flex flex-col gap-3"><div className="flex items-start justify-between gap-3"><div><p className="text-sm font-semibold text-ink">Call intelligence</p><p className="mt-0.5 text-xs text-slate-400">Lead quality, sales performance, and next actions from this recording</p></div><span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-700"><Sparkles size={13} /> AI processed</span></div><div className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">{tabs.map(([key, label]) => <button key={key} onClick={() => setTab(key)} className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${tab === key ? "bg-white text-ink shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>)}</div></div>{tab === "lead" && <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:col-span-2 lg:col-span-1"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Lead temperature</p><div className="mt-2 flex items-center gap-2"><Flame size={18} className={temperature === "hot" ? "text-red-500" : temperature === "warm" ? "text-amber-500" : "text-sky-500"} /><span className={`rounded-full px-2.5 py-1 text-sm font-bold capitalize ${temperatureClass}`}>{temperature}</span></div><p className="mt-2 text-xs leading-5 text-slate-500">{analysis.lead_score_reason || "Lead temperature is not available yet."}</p></div><ScoreTile label="Lead score" value={analysis.lead_score ?? "—"} suffix="/100" icon={<Gauge size={16} />} /><ScoreTile label="Buying urgency" value={prettyLabel(analysis.buying_urgency)} icon={<Clock3 size={16} />} /><ScoreTile label="Potential revenue" value={prettyLabel(analysis.potential_revenue_band)} icon={<TrendingIcon />} /><div className="rounded-xl border border-slate-100 bg-white p-4 sm:col-span-2 lg:col-span-4"><div className="flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Revenue and follow-up signal</p><span className="text-xs font-semibold capitalize text-slate-600">{prettyLabel(analysis.revenue_category)}</span></div><p className="mt-2 text-sm leading-6 text-slate-700">{analysis.next_action_required || analysis.summary || "No follow-up signal was detected."}</p></div></div>}{tab === "efficacy" && <div className="mt-4"><div className="grid grid-cols-2 gap-3 sm:grid-cols-5"><ScoreTile label="Composite" value={analysis.efficacy_composite_score ?? "—"} suffix="/100" icon={<Gauge size={16} />} /><ScoreTile label="Mandatory" value={analysis.mandatory_subscore ?? "—"} suffix="%" icon={<ListChecks size={16} />} /><ScoreTile label="Optional" value={analysis.optional_subscore ?? "—"} suffix="%" icon={<CheckCircle2 size={16} />} /><ScoreTile label="Penalty" value={analysis.penalty_applied ?? "—"} icon={<XCircle size={16} />} /><ScoreTile label="Gate" value={analysis.passed_gate === null ? "—" : analysis.passed_gate ? "Pass" : "Review"} icon={analysis.passed_gate ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />} /></div><div className="mt-4 flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${analysis.passed_gate ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{prettyLabel(analysis.efficacy_status ?? "not scored")}</span><span className="text-xs text-slate-500">Optional hit rate {analysis.optional_hit_rate === null ? "—" : `${Math.round(analysis.optional_hit_rate * 100)}%`}</span><span className="text-xs text-slate-500">Negative flags {analysis.negative_flag_count ?? 0}</span></div><p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">{analysis.gate_reasoning || "Gate reasoning is not available."}</p><div className="mt-4 space-y-2">{(analysis.metric_evaluations ?? []).map((metric) => <div key={metric.metricId} className="rounded-xl border border-slate-100 bg-white p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><span className="text-sm font-semibold text-slate-700">{metric.label || prettyLabel(metric.metricId)}</span>{metric.prefix && <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">{metric.prefix}</span>}</div><span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${metricStatusClass(metric.status)}`}>{prettyLabel(metric.status)}</span></div>{(metric.evidence || metric.reasoning) && <p className="mt-2 text-xs leading-5 text-slate-500">{metric.evidence || metric.reasoning}</p>}</div>)}</div></div>}{tab === "actions" && <div className="mt-4 grid gap-3 lg:grid-cols-2"><div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"><div className="flex items-center gap-2"><MessageCircleMore size={16} className="text-violet-600" /><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Coaching summary</p></div><p className="mt-2 text-sm leading-6 text-slate-700">{analysis.coaching_summary || "No coaching summary is available."}</p></div><div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"><div className="flex items-center gap-2"><ListChecks size={16} className="text-violet-600" /><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Recommended actionables</p></div><div className="mt-3 flex flex-wrap gap-2">{(analysis.recommended_actionables ?? []).length ? analysis.recommended_actionables!.map((action) => <span key={action} className="rounded-full bg-violet-50 px-2.5 py-1.5 text-xs font-semibold capitalize text-violet-700">{prettyLabel(action)}</span>) : <span className="text-sm text-slate-400">No actionables detected.</span>}</div></div><div className="rounded-xl border border-slate-100 bg-white p-4 lg:col-span-2"><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Improvement areas</p><ul className="mt-3 space-y-2">{(analysis.improvement_areas ?? []).length ? analysis.improvement_areas!.map((area) => <li key={area} className="flex gap-2 text-sm leading-6 text-slate-700"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />{area}</li>) : <li className="text-sm text-slate-400">No specific improvement area was detected.</li>}</ul></div></div>}{tab === "details" && <div className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(([label, value]) => <div key={label} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p><p className={`mt-1 text-sm leading-5 ${value ? "text-slate-700" : "italic text-slate-400"}`}>{value || "Not detected"}</p></div>)}</div>}{tab === "transcript" && <div className="mt-4"><div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{analysis.transcript_language ? `Language · ${analysis.transcript_language}` : "Transcript"}</p><span className="text-xs text-slate-400">{analysis.transcript ? "Transcribed" : "Not available"}</span></div><p className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">{analysis.transcript || "Transcript not available for this recording."}</p></div>}{tab === "summary" && <div className="mt-4"><p className="rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">{analysis.summary || "Summary not available for this recording."}</p></div>}</div></div>;
}

function prettyLabel(value: string | null | undefined) {
  if (!value) return "Not detected";
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function ScoreTile({ label, value, suffix, icon }: { label: string; value: string | number; suffix?: string; icon: ReactNode }) {
  return <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"><div className="flex items-center justify-between"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p><span className="text-violet-600">{icon}</span></div><p className="mt-2 text-xl font-semibold tracking-tight text-ink">{value}{suffix && <span className="ml-0.5 text-xs font-medium text-slate-400">{suffix}</span>}</p></div>;
}

function TrendingIcon() {
  return <span className="text-sm font-bold text-violet-600">₹</span>;
}

function SummaryCard({ label, value, icon, tone = "blue" }: { label: string; value: string | number; icon: ReactNode; tone?: "blue" | "green" | "red" | "violet" }) {
  const colors = { blue: "bg-cobalt/10 text-cobalt", green: "bg-emerald-50 text-emerald-600", red: "bg-red-50 text-red-500", violet: "bg-violet-50 text-violet-600" };
  return <div className="flex items-center gap-2"><span className={`rounded-lg p-1.5 ${colors[tone]}`}>{icon}</span><span className="text-xs text-slate-500">{label}</span><strong className="text-sm font-semibold text-ink">{value}</strong></div>;
}

function FilterSelect({ value, onChange, ariaLabel, children }: { value: string; onChange: (value: string) => void; ariaLabel: string; children: ReactNode }) {
  return <select aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-600 outline-none focus:border-cobalt">{children}</select>;
}
