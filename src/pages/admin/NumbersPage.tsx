import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, RefreshCw, Route, Search } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { fetchRoutes, formatPhone, type LiveRoute } from "../../lib/telephony";

export default function NumbersPage() {
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setRoutes(await fetchRoutes()); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load routing"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => routes.filter((route) => [route.did_e164, route.source_name, route.agent_name, route.agent_mobile].join(" ").toLowerCase().includes(query.toLowerCase())), [routes, query]);

  return (
    <DashboardLayout title="Numbers & routing">
      <div className="flex flex-col gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="flex items-center gap-2 text-sm font-semibold text-amber-900"><Route size={16} /> Live server routing snapshot</p><p className="mt-1 text-xs text-amber-800">Read-only for now. These values are sourced from the routing currently configured on the telephony server. No Asterisk settings are changed from this screen.</p></div>
        <button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-amber-900 hover:bg-amber-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>
      <div className="relative mt-5"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search DID, source, agent or mobile" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" /></div>
      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm"><thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">DID</th><th className="px-5 py-3">Campaign / source</th><th className="px-5 py-3">Sales agent</th><th className="px-5 py-3">Recipient mobile</th><th className="px-5 py-3">Recording</th><th className="px-5 py-3">State</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{filtered.map((route) => <tr key={route.id} className="hover:bg-slate-50"><td className="px-5 py-4 font-medium text-ink">{route.did_e164}</td><td className="px-5 py-4 text-slate-600">{route.source_name}</td><td className="px-5 py-4 text-slate-600">{route.agent_name}</td><td className="px-5 py-4 text-slate-600">{formatPhone(route.agent_mobile)}</td><td className="px-5 py-4"><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">{route.record_call ? "Enabled" : "Off"}</span></td><td className="px-5 py-4"><span className={`inline-flex items-center gap-1 text-xs ${route.enabled ? "text-emerald-700" : "text-slate-400"}`}><CheckCircle2 size={14} />{route.enabled ? "Active" : "Disabled"}</span></td></tr>)}
          {!loading && filtered.length === 0 && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">No routing rows match this search.</td></tr>}
          {loading && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">Loading live routing…</td></tr>}</tbody>
        </table>
      </div>
    </DashboardLayout>
  );
}
