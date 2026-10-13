import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Activity, AlertTriangle, ArrowDownLeft, CheckCircle2, Clock3, Headphones, PhoneCall, PhoneMissed, RefreshCw, Route, XCircle } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { applyCallChanges, callerInitials, callerLabel, cleanCallerName, fetchCalls, fetchCallsForChanges, fetchRoutes, formatDuration, formatPhone, mergeHistoricalRows, type LiveCall, type LiveRoute } from "../../lib/telephony";
import { fetchOperationsHealth, type OperationsHealth } from "../../lib/operations";
import { peekCalls, rememberCalls, useLiveCalls, useLiveReload, type CallChangeKeys } from "../../lib/liveData";

function answered(call: LiveCall) {
  return (call.disposition ?? "").toUpperCase() === "ANSWERED";
}

function failed(call: LiveCall) {
  return ["FAILED", "BUSY", "CONGESTION", "CHANUNAVAIL"].includes((call.disposition ?? "").toUpperCase()) || call.call_state === "failed";
}

function dateLabel(value: string | null) {
  if (!value) return "Unknown time";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function avatarTone(value: string | null | undefined) {
  const tones = ["bg-cobalt text-white", "bg-emerald-500 text-white", "bg-violet-500 text-white", "bg-amber-400 text-white", "bg-rose-500 text-white"];
  const hash = Array.from(value ?? "?").reduce((total, character) => total + character.charCodeAt(0), 0);
  return tones[hash % tones.length];
}

export default function AdminDashboard() {
  const [calls, setCalls] = useState<LiveCall[]>(() => peekCalls<LiveCall>());
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [health, setHealth] = useState<OperationsHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => peekCalls<LiveCall>().length === 0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [callRows, routeRows] = await Promise.all([fetchCalls(), fetchRoutes()]);
      setCalls((current) => mergeHistoricalRows(current, callRows));
      rememberCalls(undefined, callRows);
      setRoutes(routeRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the operations overview");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      setHealth(await fetchOperationsHealth());
      setHealthError(null);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : "Unable to load system health");
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);
  const applyChanges = useCallback(async (keys: CallChangeKeys) => {
    try {
      const changed = await fetchCallsForChanges(keys);
      if (changed.length) setCalls((current) => applyCallChanges(current, changed));
    } catch {
      void load();
    }
  }, [load]);
  useLiveCalls(applyChanges, () => { void load(); void loadHealth(); });
  useLiveReload(() => void load(), ["routes"]);

  const answeredCalls = calls.filter(answered);
  const failedCalls = calls.filter(failed);
  const missedCalls = calls.length - answeredCalls.length - failedCalls.length;
  const talkTime = calls.reduce((sum, call) => sum + (call.billable_seconds ?? 0), 0);
  const agentCounts = useMemo(() => Array.from(new Set(calls.map((call) => call.agent_name).filter(Boolean))).map((agentName) => ({ agentName, calls: calls.filter((call) => call.agent_name === agentName).length })), [calls]);

  return <DashboardLayout title="Operations overview">
    <div className="flex items-center justify-between gap-4"><div><p className="text-sm text-secondary">A clear view of today’s call activity and team performance.</p></div><button onClick={() => void load()} className="hidden rounded-xl border border-line bg-panel px-3.5 py-2 text-sm font-medium text-secondary hover:bg-subtle sm:inline-flex">Refresh</button></div>
    {error && <div className="mt-5 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</div>}
    <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5"><Metric icon={<PhoneCall size={17} />} label="Total calls" value={calls.length} /><Metric icon={<CheckCircle2 size={17} />} label="Answered" value={answeredCalls.length} tone="green" /><Metric icon={<PhoneMissed size={17} />} label="Missed" value={missedCalls} tone="red" /><Metric icon={<XCircle size={17} />} label="Failed" value={failedCalls.length} tone="red" /><Metric icon={<Clock3 size={17} />} label="Talk time" value={formatDuration(talkTime)} /></div>
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
      <div className="rounded-2xl border border-line bg-panel p-5 lg:col-span-3"><div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-primary">Recent calls</h3><p className="mt-1 text-xs text-muted">The latest activity across your numbers</p></div><a href="/admin/calls" className="text-xs font-semibold text-brand hover:underline">View all</a></div><div className="mt-4 divide-y divide-soft">{calls.slice(0, 7).map((call) => <RecentCall key={call.id} call={call} />)}{!loading && calls.length === 0 && <p className="py-8 text-center text-sm text-muted">No call activity yet.</p>}</div></div>
      <div className="rounded-2xl border border-line bg-panel p-5 lg:col-span-2"><div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-primary">Agent activity</h3><p className="mt-1 text-xs text-muted">Calls handled by each agent</p></div><a href="/admin/agents" className="text-xs font-semibold text-brand hover:underline">Manage</a></div><div className="mt-5 space-y-4">{agentCounts.map(({ agentName, calls: count }) => <div key={agentName}><div className="mb-1 flex justify-between text-sm"><span className="font-medium text-primary">{agentName}</span><span className="text-muted">{count}</span></div><div className="h-2 rounded-full bg-raised"><div className="h-2 rounded-full bg-cobalt" style={{ width: `${calls.length ? Math.max(8, (count / calls.length) * 100) : 0}%` }} /></div></div>)}{!loading && agentCounts.length === 0 && <p className="py-8 text-center text-sm text-muted">No agent activity yet.</p>}</div></div>
    </div>
    <div className="mt-6 rounded-2xl border border-line bg-panel p-5"><div className="flex items-center gap-3"><span className="rounded-xl bg-success-soft p-2 text-success"><Activity size={16} /></span><div><h3 className="text-sm font-semibold text-primary">Routing health</h3><p className="mt-1 text-xs text-muted">{routes.filter((route) => route.enabled).length} active numbers are ready to receive calls</p></div><Route size={18} className="ml-auto text-faint" /></div></div>
    <OperationsHealthCard health={health} loading={healthLoading} error={healthError} onRefresh={() => void loadHealth()} />
  </DashboardLayout>;
}

function OperationsHealthCard({ health, loading, error, onRefresh }: { health: OperationsHealth | null; loading: boolean; error: string | null; onRefresh: () => void }) {
  const healthy = health?.healthy === true;
  const analysisFailed = health?.analytics.failed ?? 0;
  const recordingFailed = health?.recordings.failed ?? 0;
  const identityGaps = health?.identities.gaps ?? 0;
    return <section className="mt-6 rounded-2xl border border-line bg-panel p-5 shadow-sm"><div className="flex items-start justify-between gap-4"><div className="flex items-start gap-3"><span className={`rounded-xl p-2 ${healthy ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>{healthy ? <Activity size={16} /> : <AlertTriangle size={16} />}</span><div><h3 className="text-sm font-semibold text-primary">Production data pipeline</h3><p className="mt-1 text-xs text-muted">Identity, recording, analytics, and routing readiness</p></div></div><button onClick={onRefresh} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-secondary hover:bg-subtle disabled:opacity-50"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh</button></div>{error && <p className="mt-4 rounded-xl border border-warning/20 bg-warning-soft px-3 py-2.5 text-xs text-warning">{error}</p>}{health && <><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"><HealthMetric label="Active agents" value={`${health.agents.active}/${health.agents.total}`} /><HealthMetric label="Identity gaps" value={identityGaps} tone={identityGaps ? "danger" : "default"} /><HealthMetric label="Route failures" value={health.routes.failed} tone={health.routes.failed ? "danger" : "default"} /><HealthMetric label="Recording queue" value={health.recordings.pending} tone={health.recordings.pending ? "warning" : "default"} /><HealthMetric label="Analytics queue" value={health.analytics.pending} tone={health.analytics.pending ? "warning" : "default"} /><HealthMetric label="Failed calls" value={health.identities.failed_calls} tone={health.identities.failed_calls ? "warning" : "default"} /></div><div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-secondary"><span>{recordingFailed} recording failure{recordingFailed === 1 ? "" : "s"}</span><span>{analysisFailed} analytics failure{analysisFailed === 1 ? "" : "s"}</span><span>{health.analytics.scheduled_retries} scheduled analytics {health.analytics.scheduled_retries === 1 ? "retry" : "retries"}</span><span>Last call {health.freshness.last_call_at ? new Date(health.freshness.last_call_at).toLocaleString("en-IN") : "not available"}</span></div></>}</section>;
}

function HealthMetric({ label, value, tone = "default" }: { label: string; value: string | number; tone?: "default" | "warning" | "danger" }) {
  const valueClass = tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-primary";
  return <div className="rounded-xl border border-soft bg-subtle/70 px-3 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p><p className={`mt-1 text-lg font-semibold ${valueClass}`}>{value}</p></div>;
}

function RecentCall({ call }: { call: LiveCall }) {
  const isAnswered = answered(call);
  const isFailed = failed(call);
  const name = cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name);
  const identity = callerLabel(name, call.caller_number);
  return <div className="flex items-center gap-3 py-3"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarTone(call.caller_number)}`}>{callerInitials(name, call.caller_number)}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-primary">{identity}</p><p className="truncate text-xs text-muted">{formatPhone(call.did_e164)} · {call.agent_name ?? "Unassigned"} · {dateLabel(call.started_at)}</p></div><div className="flex items-center gap-2"><span className={`hidden items-center gap-1 text-xs font-medium sm:inline-flex ${isAnswered ? "text-success" : isFailed ? "text-warning" : "text-danger"}`}>{isAnswered ? <CheckCircle2 size={13} /> : isFailed ? <XCircle size={13} /> : <PhoneMissed size={13} />}{isAnswered ? formatDuration(call.billable_seconds) : isFailed ? "Failed" : "Missed"}</span><ArrowDownLeft size={14} className={isAnswered ? "text-success" : isFailed ? "text-warning" : "text-danger"} />{isAnswered && call.recording?.upload_status === "uploaded" && <Headphones size={13} className="text-brand" />}</div></div>;
}

function Metric({ icon, label, value, tone = "blue" }: { icon: ReactNode; label: string; value: string | number; tone?: "blue" | "green" | "red" }) { const colors = { blue: "bg-cobalt/10 text-brand", green: "bg-success-soft text-success", red: "bg-danger-soft text-danger" }; return <div data-tone={tone} className="metric-card rounded-xl border border-line bg-panel p-4"><div className="flex items-center justify-between"><span className="text-xs font-medium text-secondary">{label}</span><span className={`rounded-xl p-2 ${colors[tone]}`}>{icon}</span></div><p className="metric-value mt-3 text-2xl font-semibold text-primary">{value}</p></div>; }
