import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, Edit3, RefreshCw, Route, Search, ShieldCheck, X } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createRoutingChangeRequest, fetchAgents, fetchLatestRoutingRequest, fetchRoutes, formatPhone, type LiveAgent, type LiveRoute } from "../../lib/telephony";

const PILOT_DID = "+911144454640";

export default function NumbersPage() {
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [agents, setAgents] = useState<LiveAgent[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftAgentId, setDraftAgentId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [requestStates, setRequestStates] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [routeRows, agentRows] = await Promise.all([fetchRoutes(), fetchAgents()]);
      setRoutes(routeRows); setAgents(agentRows);
      const requests = await Promise.all(routeRows.map(async (route) => [route.did_e164, (await fetchLatestRoutingRequest(route.did_e164))?.status ?? ""] as const));
      setRequestStates(Object.fromEntries(requests));
    }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load routing"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const activeAgents = useMemo(() => agents.filter((agent) => agent.active), [agents]);
  const filtered = useMemo(() => routes.filter((route) => [route.did_e164, route.source_name, route.agent_name, route.agent_mobile].join(" ").toLowerCase().includes(query.toLowerCase())), [routes, query]);

  const startEdit = (route: LiveRoute) => { if (route.did_e164 !== PILOT_DID) return; setEditingId(route.id); setDraftAgentId(route.agent_id ?? agents.find((agent) => agent.full_name === route.agent_name)?.id ?? ""); setSaved(null); };
  const cancelEdit = () => { setEditingId(null); setDraftAgentId(""); };
  const saveRoute = async (route: LiveRoute) => {
    const agent = activeAgents.find((item) => item.id === draftAgentId);
    if (route.did_e164 !== PILOT_DID) { setError(`Only the pilot DID ${PILOT_DID} is enabled right now.`); return; }
    if (!agent) { setError("Choose an active sales agent before requesting the route change."); return; }
    setSavingId(route.id); setError(null); setSaved(null);
    try { await createRoutingChangeRequest(route, agent); setRequestStates((current) => ({ ...current, [route.did_e164]: "pending" })); setEditingId(null); setSaved(route.id); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to save route"); }
    finally { setSavingId(null); }
  };

  return <DashboardLayout title="Numbers & routing">
    <div className="rounded-2xl border border-cobalt/15 bg-gradient-to-br from-cobalt/[0.08] to-white p-5"><div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"><div><p className="flex items-center gap-2 text-sm font-semibold text-ink"><Route size={16} className="text-cobalt" /> Route calls to the right agent</p><p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">Choose an agent from the roster you manage in Agents. Changes are saved to Supabase as the Admin routing plan and marked pending server sync. No Asterisk or server code is changed in this app phase.</p></div><div className="flex shrink-0 items-center gap-2 rounded-xl border border-white bg-white px-3 py-2 text-xs text-slate-500 shadow-sm"><ShieldCheck size={15} className="text-emerald-600" /> Server protected</div></div></div>
    <div className="mt-5 flex flex-col gap-3 sm:flex-row"><div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search DID, source, agent or mobile" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" /></div><button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button></div>
    {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}{saved && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">Route-change request queued for {PILOT_DID}. The server worker will validate and apply it; the live telephone route is not changed until the request becomes Applied.</div>}
    <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">DID / source</th><th className="px-5 py-3">Current agent</th><th className="px-5 py-3">Recipient mobile</th><th className="px-5 py-3">Recording</th><th className="px-5 py-3">Sync state</th><th className="px-5 py-3 text-right">Manage</th></tr></thead><tbody className="divide-y divide-slate-100">{filtered.map((route) => { const isEditing = editingId === route.id; const currentAgent = agents.find((agent) => agent.id === (route.agent_id ?? "")) ?? agents.find((agent) => agent.full_name === route.agent_name); const status = requestStates[route.did_e164] || route.server_sync_status; const pilot = route.did_e164 === PILOT_DID; return <tr key={route.id} className={isEditing ? "bg-cobalt/[0.03]" : "hover:bg-slate-50"}><td className="px-5 py-4"><p className="font-semibold text-ink">{route.did_e164}</p><p className="text-xs text-slate-400">{route.source_name}</p></td><td className="px-5 py-4">{isEditing ? <div className="relative max-w-xs"><select value={draftAgentId} onChange={(event) => setDraftAgentId(event.target.value)} className="w-full appearance-none rounded-lg border border-cobalt/40 bg-white px-3 py-2 pr-8 text-sm font-medium text-ink"><option value="">Choose an active agent</option>{activeAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.full_name} · {formatPhone(agent.mobile)}</option>)}</select><ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" /></div> : <p className="font-medium text-slate-700">{currentAgent?.full_name ?? route.agent_name}</p>}</td><td className="px-5 py-4 text-slate-600">{formatPhone(isEditing ? activeAgents.find((agent) => agent.id === draftAgentId)?.mobile ?? route.agent_mobile : route.agent_mobile)}</td><td className="px-5 py-4"><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">{route.record_call ? "Enabled" : "Off"}</span></td><td className="px-5 py-4"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs ${status === "pending" || status === "applying" || status === "pending_server_sync" ? "bg-amber-50 text-amber-700" : status === "failed" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}><CheckCircle2 size={12} />{status === "pending" ? "Queued" : status === "applying" ? "Applying" : status === "failed" ? "Failed" : status === "applied" ? "Applied" : "Verified"}</span></td><td className="px-5 py-4 text-right">{isEditing ? <div className="inline-flex gap-2"><button disabled={savingId === route.id} onClick={() => void saveRoute(route)} className="rounded-lg bg-cobalt px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{savingId === route.id ? "Saving…" : "Request change"}</button><button onClick={cancelEdit} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"><X size={13} /></button></div> : pilot ? <button onClick={() => startEdit(route)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-cobalt/30 hover:text-cobalt"><Edit3 size={13} /> Change agent</button> : <span className="text-xs text-slate-400">Pilot locked</span>}</td></tr>; })}{!loading && filtered.length === 0 && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">No routing rows match this search.</td></tr>}{loading && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">Loading routing…</td></tr>}</tbody></table></div>
  </DashboardLayout>;
}
