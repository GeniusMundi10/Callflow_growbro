import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Phone, RefreshCw, Users } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { fetchRecordings, fetchRoutes, formatPhone, type LiveRecording, type LiveRoute } from "../../lib/telephony";

const agentColors = ["#4E6BFF", "#3DDC97", "#F5A524", "#F45B69", "#9C6BFF"];

export default function AgentsPage() {
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { const [routeRows, recordingRows] = await Promise.all([fetchRoutes(), fetchRecordings()]); setRoutes(routeRows); setRecords(recordingRows); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load sales agents"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const agents = useMemo(() => Array.from(new Set(routes.map((route) => route.agent_name))).map((name, index) => {
    const assigned = routes.filter((route) => route.agent_name === name);
    const calls = records.filter((record) => record.agent_name === name);
    return { name, mobile: assigned[0]?.agent_mobile ?? null, didCount: assigned.length, callCount: calls.length, recordingCount: calls.filter((call) => call.upload_status === "uploaded").length, color: agentColors[index % agentColors.length] };
  }), [routes, records]);

  return <DashboardLayout title="Sales agents">
    <div className="flex items-center justify-between"><div><p className="text-sm text-slate-500">Live roster from the telephony routing configuration</p><p className="mt-1 text-xs text-slate-400">Agent records are derived from the current server-verified route snapshot.</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button></div>
    {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {agents.map((agent) => <div key={agent.name} className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"><div className="flex items-start justify-between"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-semibold text-white" style={{ backgroundColor: agent.color }}>{agent.name.split(" ").map((part) => part[0]).join("")}</div><div><p className="font-semibold text-ink">{agent.name}</p><p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Active in routing</p></div></div><span className="rounded-full bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-500">{agent.didCount} DID{agent.didCount !== 1 ? "s" : ""}</span></div><div className="mt-5 flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600"><Phone size={14} className="text-cobalt" /> {formatPhone(agent.mobile)}</div><div className="mt-4 grid grid-cols-2 gap-2"><div className="rounded-xl border border-slate-100 p-3"><p className="text-lg font-semibold text-ink">{agent.callCount}</p><p className="text-[11px] uppercase tracking-wide text-slate-400">Call records</p></div><div className="rounded-xl border border-slate-100 p-3"><p className="text-lg font-semibold text-ink">{agent.recordingCount}</p><p className="text-[11px] uppercase tracking-wide text-slate-400">Recordings</p></div></div><div className="mt-4 flex items-center gap-2 text-xs text-slate-400"><Activity size={13} className="text-emerald-500" /> Recording and route coverage active</div></div>)}
      {!loading && agents.length === 0 && <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center"><Users className="mx-auto text-slate-300" size={28} /><p className="mt-3 text-sm text-slate-500">No routed sales agents found.</p></div>}
    </div>
  </DashboardLayout>;
}
