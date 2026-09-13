import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, CheckCircle2, Headphones, PhoneCall, Route, Timer } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { fetchRecordings, fetchRoutes, formatDuration, formatPhone, type LiveRecording, type LiveRoute } from "../../lib/telephony";

export default function AdminDashboard() {
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { const [recordingRows, routeRows] = await Promise.all([fetchRecordings(), fetchRoutes()]); setRecords(recordingRows); setRoutes(routeRows); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load live telephony data"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const averageDuration = useMemo(() => {
    const durations = records.map((record) => record.duration_seconds).filter((value): value is number => typeof value === "number" && value > 0);
    return durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0;
  }, [records]);
  const agentCounts = useMemo(() => Array.from(new Set(routes.map((route) => route.agent_name))).map((agentName) => ({ agentName, calls: records.filter((record) => record.agent_name === agentName).length })), [records, routes]);

  return <DashboardLayout title="Overview">
    {error && <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Metric icon={<PhoneCall size={17} />} label="Recorded calls" value={records.length} sub="from Supabase" />
      <Metric icon={<Route size={17} />} label="Active routes" value={routes.filter((route) => route.enabled).length} sub="verified server routes" />
      <Metric icon={<Timer size={17} />} label="Avg. duration" value={averageDuration ? formatDuration(averageDuration) : "—"} sub="open a recording to detect duration" />
      <Metric icon={<CheckCircle2 size={17} />} label="Uploaded" value={records.filter((record) => record.upload_status === "uploaded").length} sub="private bucket objects" />
    </div>
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3"><div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-ink">Latest call recordings</h3><p className="mt-1 text-xs text-slate-400">Live rows from the telephony uploader</p></div><button onClick={() => void load()} className="text-xs font-semibold text-cobalt hover:underline">Refresh</button></div><div className="mt-4 divide-y divide-slate-100">{records.slice(0, 6).map((record) => <div key={record.id} className="flex items-center gap-3 py-3"><div className="rounded-xl bg-cobalt/10 p-2 text-cobalt"><Headphones size={15} /></div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink">{record.agent_name ?? "Unassigned"} · {formatPhone(record.caller_number)}</p><p className="text-xs text-slate-400">{record.source_name ?? "Unknown source"} · {formatDuration(record.duration_seconds)}</p></div><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">{record.upload_status}</span></div>)}{!loading && records.length === 0 && <p className="py-8 text-center text-sm text-slate-400">No recordings yet.</p>}</div></div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-2"><h3 className="text-sm font-semibold text-ink">Calls by sales agent</h3><p className="mt-1 text-xs text-slate-400">Based on recording metadata</p><div className="mt-5 space-y-4">{agentCounts.map(({ agentName, calls }) => <div key={agentName}><div className="mb-1 flex justify-between text-sm"><span className="font-medium text-ink">{agentName}</span><span className="text-slate-400">{calls}</span></div><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-cobalt" style={{ width: `${records.length ? Math.max(6, (calls / records.length) * 100) : 0}%` }} /></div></div>)}{!loading && agentCounts.length === 0 && <p className="py-8 text-center text-sm text-slate-400">No agent data yet.</p>}</div></div>
    </div>
    <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center gap-2"><Activity size={16} className="text-emerald-600" /><h3 className="text-sm font-semibold text-ink">Server connection</h3></div><p className="mt-2 text-sm text-slate-500">Live recording rows and the verified routing snapshot are being read from Supabase. Asterisk configuration is not modified by this application view.</p></div>
  </DashboardLayout>;
}

function Metric({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string | number; sub: string }) { return <div className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center justify-between"><span className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</span><span className="rounded-xl bg-slate-50 p-2 text-cobalt">{icon}</span></div><p className="mt-3 text-2xl font-semibold tracking-tight text-ink">{value}</p><p className="mt-1 text-xs text-slate-400">{sub}</p></div>; }
