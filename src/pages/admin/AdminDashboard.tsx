import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, CheckCircle2, Clock3, Headphones, PhoneCall, PhoneMissed, Route } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { fetchCalls, fetchRoutes, formatDuration, formatPhone, type LiveCall, type LiveRoute } from "../../lib/telephony";

function answered(call: LiveCall) {
  return (call.disposition ?? "").toUpperCase() === "ANSWERED";
}

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function AdminDashboard() {
  const [calls, setCalls] = useState<LiveCall[]>([]);
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [callRows, routeRows] = await Promise.all([fetchCalls(), fetchRoutes()]);
      setCalls(callRows);
      setRoutes(routeRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the operations overview");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const answeredCalls = calls.filter(answered);
  const missedCalls = calls.length - answeredCalls.length;
  const talkTime = calls.reduce((sum, call) => sum + (call.billable_seconds ?? 0), 0);
  const agentCounts = useMemo(() => Array.from(new Set(calls.map((call) => call.agent_name).filter(Boolean))).map((agentName) => ({ agentName, calls: calls.filter((call) => call.agent_name === agentName).length })), [calls]);

  return <DashboardLayout title="Operations overview">
    <div className="flex items-center justify-between gap-4"><div><p className="text-sm text-slate-500">A clear view of today’s call activity and team performance.</p></div><button onClick={() => void load()} className="hidden rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 sm:inline-flex">Refresh</button></div>
    {error && <div className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4"><Metric icon={<PhoneCall size={17} />} label="Total calls" value={calls.length} /><Metric icon={<CheckCircle2 size={17} />} label="Answered" value={answeredCalls.length} tone="green" /><Metric icon={<PhoneMissed size={17} />} label="Missed" value={missedCalls} tone="red" /><Metric icon={<Clock3 size={17} />} label="Talk time" value={formatDuration(talkTime)} /></div>
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3"><div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-ink">Recent calls</h3><p className="mt-1 text-xs text-slate-400">The latest activity across your numbers</p></div><a href="/admin/calls" className="text-xs font-semibold text-cobalt hover:underline">View all</a></div><div className="mt-4 divide-y divide-slate-100">{calls.slice(0, 7).map((call) => <div key={call.id} className="flex items-center gap-3 py-3"><div className={`rounded-xl p-2 ${answered(call) ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-500"}`}>{answered(call) ? <PhoneCall size={15} /> : <PhoneMissed size={15} />}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink">{call.client_name ?? formatPhone(call.caller_number)}</p><p className="truncate text-xs text-slate-400">{formatPhone(call.did_e164)} · {call.agent_name ?? "Unassigned"} · {dateLabel(call.started_at)}</p></div><div className="text-right"><p className="text-xs font-medium text-slate-600">{answered(call) ? formatDuration(call.billable_seconds) : "Missed"}</p>{answered(call) && call.recording?.upload_status === "uploaded" && <Headphones size={13} className="ml-auto mt-1 text-cobalt" />}</div></div>)}{!loading && calls.length === 0 && <p className="py-8 text-center text-sm text-slate-400">No call activity yet.</p>}</div></div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-2"><div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-ink">Agent activity</h3><p className="mt-1 text-xs text-slate-400">Calls handled by each agent</p></div><a href="/admin/agents" className="text-xs font-semibold text-cobalt hover:underline">Manage</a></div><div className="mt-5 space-y-4">{agentCounts.map(({ agentName, calls: count }) => <div key={agentName}><div className="mb-1 flex justify-between text-sm"><span className="font-medium text-ink">{agentName}</span><span className="text-slate-400">{count}</span></div><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-cobalt" style={{ width: `${calls.length ? Math.max(8, (count / calls.length) * 100) : 0}%` }} /></div></div>)}{!loading && agentCounts.length === 0 && <p className="py-8 text-center text-sm text-slate-400">No agent activity yet.</p>}</div></div>
    </div>
    <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center gap-3"><span className="rounded-xl bg-emerald-50 p-2 text-emerald-600"><Activity size={16} /></span><div><h3 className="text-sm font-semibold text-ink">Routing health</h3><p className="mt-1 text-xs text-slate-400">{routes.filter((route) => route.enabled).length} active numbers are ready to receive calls</p></div><Route size={18} className="ml-auto text-slate-300" /></div></div>
  </DashboardLayout>;
}

function Metric({ icon, label, value, tone = "blue" }: { icon: React.ReactNode; label: string; value: string | number; tone?: "blue" | "green" | "red" }) { const colors = { blue: "bg-cobalt/10 text-cobalt", green: "bg-emerald-50 text-emerald-600", red: "bg-red-50 text-red-500" }; return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-medium text-slate-500">{label}</span><span className={`rounded-xl p-2 ${colors[tone]}`}>{icon}</span></div><p className="mt-3 text-2xl font-semibold tracking-tight text-ink">{value}</p></div>; }
