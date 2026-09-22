import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, Edit3, ListOrdered, Plus, RefreshCw, Route, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createRoutingChangeRequest, fetchAgents, fetchLatestRoutingRequest, fetchRoutePriorityTargets, fetchRoutes, formatPhone, saveRoutePriorityTargets, type LiveAgent, type LiveRoute, type RoutePriorityTarget } from "../../lib/telephony";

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
  const [priorityRoute, setPriorityRoute] = useState<LiveRoute | null>(null);
  const [priorityDraft, setPriorityDraft] = useState<RoutePriorityTarget[]>([]);
  const [priorityLoading, setPriorityLoading] = useState(false);
  const [prioritySaving, setPrioritySaving] = useState(false);
  const [priorityAgentId, setPriorityAgentId] = useState("");
  const [priorityRingSeconds, setPriorityRingSeconds] = useState(15);
  const [priorityMode, setPriorityMode] = useState<"mobile" | "web">("mobile");
  const [priorityWebUsername, setPriorityWebUsername] = useState("");
  const [prioritySummaries, setPrioritySummaries] = useState<Record<string, RoutePriorityTarget[]>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [routeRows, agentRows] = await Promise.all([fetchRoutes(), fetchAgents()]);
      setRoutes(routeRows);
      setAgents(agentRows);
      const priorityRows = await Promise.all(routeRows.map(async (route) => [route.id, await fetchRoutePriorityTargets(route.id)] as const));
      setPrioritySummaries(Object.fromEntries(priorityRows));
      const requests = await Promise.all(routeRows.map(async (route) => [route.did_e164, (await fetchLatestRoutingRequest(route.did_e164))?.status ?? ""] as const));
      setRequestStates(Object.fromEntries(requests));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load routing");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const activeAgents = useMemo(() => agents.filter((agent) => agent.active), [agents]);
  const filtered = useMemo(
    () => routes.filter((route) => [route.did_e164, route.source_name, route.agent_name, route.agent_mobile].join(" ").toLowerCase().includes(query.toLowerCase())),
    [routes, query],
  );

  const startEdit = (route: LiveRoute) => {
    setEditingId(route.id);
    setDraftAgentId(route.agent_id ?? agents.find((agent) => agent.full_name === route.agent_name)?.id ?? "");
    setSaved(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftAgentId("");
  };

  const saveRoute = async (route: LiveRoute) => {
    const agent = activeAgents.find((item) => item.id === draftAgentId);
    if (!agent) {
      setError("Choose an active sales agent before requesting the route change.");
      return;
    }
    setSavingId(route.id);
    setError(null);
    setSaved(null);
    try {
      await createRoutingChangeRequest(route, agent);
      setRequestStates((current) => ({ ...current, [route.did_e164]: "pending" }));
      setEditingId(null);
      setSaved(route.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save route");
    } finally {
      setSavingId(null);
    }
  };

  const openPriority = async (route: LiveRoute) => {
    setPriorityRoute(route);
    setPriorityLoading(true);
    setError(null);
    try {
      const rows = await fetchRoutePriorityTargets(route.id);
      setPriorityDraft(rows.length ? rows : [{ route_id: route.id, priority: 1, agent_id: route.agent_id ?? "", agent_name: route.agent_name, agent_mobile: route.agent_mobile, ring_seconds: 15, delivery_mode: route.delivery_mode, web_username: route.web_username, enabled: true }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load priority routing");
      setPriorityRoute(null);
    } finally {
      setPriorityLoading(false);
    }
  };

  const closePriority = () => {
    setPriorityRoute(null);
    setPriorityDraft([]);
    setPriorityAgentId("");
  };

  const addPriorityAgent = () => {
    const agent = activeAgents.find((item) => item.id === priorityAgentId);
    if (!agent || priorityDraft.some((item) => item.agent_id === agent.id)) {
      setError(agent ? "That sales agent is already in this priority list." : "Choose an active sales agent first.");
      return;
    }
    if (priorityDraft.length >= 10) {
      setError("A DID can have up to 10 priority targets.");
      return;
    }
    if (priorityMode === "web" && !priorityWebUsername.trim()) {
      setError("Enter the WebRTC username for a browser target.");
      return;
    }
    setPriorityDraft((current) => [...current, { route_id: priorityRoute?.id ?? "", priority: current.length + 1, agent_id: agent.id, agent_name: agent.full_name, agent_mobile: agent.mobile, ring_seconds: priorityRingSeconds, delivery_mode: priorityMode, web_username: priorityMode === "web" ? priorityWebUsername.trim() : null, enabled: true }]);
    setPriorityAgentId("");
    setPriorityWebUsername("");
    setError(null);
  };

  const savePriority = async () => {
    if (!priorityRoute || !priorityDraft.length) return;
    setPrioritySaving(true);
    setError(null);
    try {
      await saveRoutePriorityTargets(priorityRoute.id, priorityDraft.map(({ agent_id, ring_seconds, delivery_mode, web_username, enabled }) => ({ agent_id, ring_seconds, delivery_mode, web_username, enabled })));
      setSaved(priorityRoute.id);
      closePriority();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save priority routing");
    } finally {
      setPrioritySaving(false);
    }
  };

  const routeStatus = (route: LiveRoute) => requestStates[route.did_e164] || route.server_sync_status;
  const statusLabel = (status: string) => status === "pending" ? "Queued" : status === "applying" ? "Applying" : status === "failed" ? "Failed" : status === "applied" ? "Applied" : "Verified";
  const statusClass = (status: string) => status === "pending" || status === "applying" || status === "pending_server_sync" ? "bg-amber-50 text-amber-700" : status === "failed" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700";

  return (
    <DashboardLayout title="Numbers & routing">
      <div className="rounded-2xl border border-cobalt/15 bg-gradient-to-br from-cobalt/[0.08] to-white p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-ink"><Route size={16} className="text-cobalt" /> Route calls to the right agent</p>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">Choose an active agent from the roster. Each change is securely applied, verified, and recorded in route history.</p>
          </div>
          <div className="flex shrink-0 items-center gap-2 rounded-xl border border-white bg-white px-3 py-2 text-xs text-slate-500 shadow-sm"><ShieldCheck size={15} className="text-emerald-600" /> Server protected</div>
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search DID, source, agent or mobile" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" /></div>
        <button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>

      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {saved && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">Route-change request queued. The server worker will validate and apply it.</div>}

      {priorityRoute && <PriorityEditor route={priorityRoute} agents={activeAgents} draft={priorityDraft} loading={priorityLoading} saving={prioritySaving} agentId={priorityAgentId} ringSeconds={priorityRingSeconds} mode={priorityMode} webUsername={priorityWebUsername} onAgentChange={setPriorityAgentId} onRingChange={setPriorityRingSeconds} onModeChange={setPriorityMode} onWebUsernameChange={setPriorityWebUsername} onItemRingChange={(agentId, value) => setPriorityDraft((current) => current.map((entry) => entry.agent_id === agentId ? { ...entry, ring_seconds: value } : entry))} onAdd={addPriorityAgent} onRemove={(agentId) => setPriorityDraft((current) => current.filter((item) => item.agent_id !== agentId).map((item, index) => ({ ...item, priority: index + 1 })))} onMove={(from, to) => setPriorityDraft((current) => { const next = [...current]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next.map((entry, index) => ({ ...entry, priority: index + 1 })); })} onSave={() => void savePriority()} onClose={closePriority} />}

      <div className="mt-5 hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">DID / source</th><th className="px-5 py-3">Current agent</th><th className="px-5 py-3">Recipient mobile</th><th className="px-5 py-3">Recording</th><th className="px-5 py-3">Sync state</th><th className="px-5 py-3 text-right">Manage</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((route) => {
              const isEditing = editingId === route.id;
              const currentAgent = agents.find((agent) => agent.id === (route.agent_id ?? "")) ?? agents.find((agent) => agent.full_name === route.agent_name);
              const priorityTargets = prioritySummaries[route.id] ?? [];
              const status = routeStatus(route);
              return <tr key={route.id} className={isEditing ? "bg-cobalt/[0.03]" : "hover:bg-slate-50"}>
                <td className="px-5 py-4"><p className="font-semibold text-ink">{route.did_e164}</p><p className="text-xs text-slate-400">{route.source_name}</p></td>
                <td className="px-5 py-4">{isEditing ? <AgentSelect agents={activeAgents} value={draftAgentId} onChange={setDraftAgentId} /> : <div><p className="font-medium text-slate-700">{currentAgent?.full_name ?? route.agent_name}</p>{priorityTargets.length > 0 && <p className="mt-1 max-w-[270px] text-[11px] leading-4 text-slate-400"><span className="font-semibold text-cobalt">Priority:</span> {priorityTargets.map((target, index) => `${index + 1}. ${target.agent_name}${target.delivery_mode === "web" ? " · Browser" : " · Mobile"}`).join("  →  ")}</p>}</div>}</td>
                <td className="px-5 py-4 text-slate-600">{formatPhone(isEditing ? activeAgents.find((agent) => agent.id === draftAgentId)?.mobile ?? route.agent_mobile : route.agent_mobile)}</td>
                <td className="px-5 py-4"><RecordBadge enabled={route.record_call} /></td>
                <td className="px-5 py-4"><SyncBadge label={statusLabel(status)} className={statusClass(status)} /></td>
                <td className="px-5 py-4 text-right"><div className="flex justify-end gap-2"><button onClick={() => void openPriority(route)} className="inline-flex items-center gap-1.5 rounded-lg border border-cobalt/20 bg-cobalt/[0.04] px-3 py-1.5 text-xs font-semibold text-cobalt hover:bg-cobalt/[0.08]"><ListOrdered size={13} /> Priority</button><ManageButtons isEditing={isEditing} saving={savingId === route.id} onSave={() => void saveRoute(route)} onCancel={cancelEdit} onEdit={() => startEdit(route)} /></div></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-5 space-y-3 md:hidden">
        {filtered.map((route) => {
            const isEditing = editingId === route.id;
            const currentAgent = agents.find((agent) => agent.id === (route.agent_id ?? "")) ?? agents.find((agent) => agent.full_name === route.agent_name);
            const priorityTargets = prioritySummaries[route.id] ?? [];
            const status = routeStatus(route);
            return <article key={route.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-base font-semibold text-ink">{route.did_e164}</p><p className="truncate text-xs text-slate-400">{route.source_name}</p></div><SyncBadge label={statusLabel(status)} className={statusClass(status)} /></div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3"><div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Current agent</p>{isEditing ? <div className="mt-1"><AgentSelect agents={activeAgents} value={draftAgentId} onChange={setDraftAgentId} /></div> : <><p className="mt-1 font-medium text-slate-700">{currentAgent?.full_name ?? route.agent_name}</p>{priorityTargets.length > 0 && <p className="mt-1 text-[11px] leading-4 text-slate-400"><span className="font-semibold text-cobalt">Priority:</span> {priorityTargets.map((target, index) => `${index + 1}. ${target.agent_name}${target.delivery_mode === "web" ? " · Browser" : " · Mobile"}`).join(" → ")}</p>}</>}</div><div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Recipient mobile</p><p className="mt-1 text-sm text-slate-600">{formatPhone(isEditing ? activeAgents.find((agent) => agent.id === draftAgentId)?.mobile ?? route.agent_mobile : route.agent_mobile)}</p></div></div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3"><RecordBadge enabled={route.record_call} /><div className="flex gap-2"><button onClick={() => void openPriority(route)} className="inline-flex items-center gap-1 rounded-lg border border-cobalt/20 px-2.5 py-1.5 text-xs font-semibold text-cobalt"><ListOrdered size={13} /> Priority</button><ManageButtons isEditing={isEditing} saving={savingId === route.id} onSave={() => void saveRoute(route)} onCancel={cancelEdit} onEdit={() => startEdit(route)} /></div></div>
          </article>;
        })}
      </div>

      {!loading && filtered.length === 0 && <p className="mt-6 rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-400">No routing rows match this search.</p>}
      {loading && <p className="mt-6 rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-400">Loading routing…</p>}
    </DashboardLayout>
  );
}

function PriorityEditor({ route, agents, draft, loading, saving, agentId, ringSeconds, mode, webUsername, onAgentChange, onRingChange, onModeChange, onWebUsernameChange, onItemRingChange, onAdd, onRemove, onMove, onSave, onClose }: { route: LiveRoute; agents: LiveAgent[]; draft: RoutePriorityTarget[]; loading: boolean; saving: boolean; agentId: string; ringSeconds: number; mode: "mobile" | "web"; webUsername: string; onAgentChange: (value: string) => void; onRingChange: (value: number) => void; onModeChange: (value: "mobile" | "web") => void; onWebUsernameChange: (value: string) => void; onItemRingChange: (agentId: string, value: number) => void; onAdd: () => void; onRemove: (agentId: string) => void; onMove: (from: number, to: number) => void; onSave: () => void; onClose: () => void }) {
  return <section className="mt-5 rounded-2xl border border-cobalt/20 bg-cobalt/[0.025] p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="flex items-center gap-2 text-sm font-semibold text-ink"><ListOrdered size={16} className="text-cobalt" /> Priority routing · {route.did_e164}</p><p className="mt-1 text-xs text-slate-500">Ring each target in order. If nobody answers within the target time, the call moves to the next agent.</p></div><button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"><X size={16} /></button></div>
    {loading ? <p className="mt-4 text-sm text-slate-500">Loading priority list…</p> : <>
      <div className="mt-4 space-y-2">{draft.map((item, index) => <div key={item.agent_id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-cobalt/10 text-xs font-bold text-cobalt">{index + 1}</span><div className="min-w-[150px] flex-1"><p className="text-sm font-semibold text-ink">{item.agent_name}</p><p className="text-xs text-slate-500">{formatPhone(item.agent_mobile)} · {item.delivery_mode === "web" ? `Browser${item.web_username ? ` · ${item.web_username}` : ""}` : "Mobile"}</p></div><label className="flex items-center gap-2 text-xs text-slate-500">Ring <input type="number" min={5} max={120} value={item.ring_seconds} onChange={(event) => onItemRingChange(item.agent_id, Math.max(5, Math.min(120, Number(event.target.value) || 15)))} className="w-16 rounded-lg border border-slate-200 px-2 py-1.5 text-center text-xs" /> sec</label><div className="flex items-center gap-1"><button disabled={index === 0} onClick={() => onMove(index, index - 1)} className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 disabled:opacity-30">↑</button><button disabled={index === draft.length - 1} onClick={() => onMove(index, index + 1)} className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 disabled:opacity-30">↓</button><button onClick={() => onRemove(item.agent_id)} className="rounded-md border border-red-100 px-2 py-1 text-red-500 hover:bg-red-50"><Trash2 size={13} /></button></div></div>)}</div>
      <div className="mt-4 grid gap-2 rounded-xl border border-dashed border-slate-300 bg-white p-3 md:grid-cols-[1.5fr_110px_130px_1.2fr_auto] md:items-center"><AgentSelect agents={agents.filter((agent) => !draft.some((item) => item.agent_id === agent.id))} value={agentId} onChange={onAgentChange} /><label className="flex items-center gap-2 text-xs text-slate-500"><input type="number" min={5} max={120} value={ringSeconds} onChange={(event) => onRingChange(Math.max(5, Math.min(120, Number(event.target.value) || 15)))} className="w-16 rounded-lg border border-slate-200 px-2 py-2 text-center text-xs" /> sec</label><select value={mode} onChange={(event) => onModeChange(event.target.value as "mobile" | "web")} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"><option value="mobile">Mobile</option><option value="web">Browser</option></select>{mode === "web" ? <input value={webUsername} onChange={(event) => onWebUsernameChange(event.target.value)} placeholder="WebRTC username" className="rounded-lg border border-slate-200 px-3 py-2 text-xs" /> : <span className="text-xs text-slate-400">Adds next fallback</span>}<button onClick={onAdd} className="inline-flex items-center justify-center gap-1 rounded-lg bg-cobalt px-3 py-2 text-xs font-semibold text-white"><Plus size={13} /> Add</button></div>
      <div className="mt-4 flex justify-end gap-2"><button onClick={onClose} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600">Cancel</button><button disabled={saving || !draft.length} onClick={onSave} className="rounded-lg bg-cobalt px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save priority order"}</button></div>
    </>}
  </section>;
}

function AgentSelect({ agents, value, onChange }: { agents: LiveAgent[]; value: string; onChange: (value: string) => void }) {
  return <div className="relative"><select value={value} onChange={(event) => onChange(event.target.value)} className="w-full appearance-none rounded-lg border border-cobalt/40 bg-white px-3 py-2 pr-8 text-sm font-medium text-ink"><option value="">Choose agent</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.full_name} · {formatPhone(agent.mobile)}</option>)}</select><ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" /></div>;
}

function RecordBadge({ enabled }: { enabled: boolean }) { return <span className={`rounded-full px-2 py-1 text-xs ${enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{enabled ? "Recording enabled" : "Recording off"}</span>; }
function SyncBadge({ label, className }: { label: string; className: string }) { return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs ${className}`}><CheckCircle2 size={12} />{label}</span>; }
function ManageButtons({ isEditing, saving, onSave, onCancel, onEdit }: { isEditing: boolean; saving: boolean; onSave: () => void; onCancel: () => void; onEdit: () => void }) { return isEditing ? <div className="flex gap-2"><button disabled={saving} onClick={onSave} className="rounded-lg bg-cobalt px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button><button onClick={onCancel} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"><X size={13} /></button></div> : <button onClick={onEdit} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-cobalt/30 hover:text-cobalt"><Edit3 size={13} /> Change</button>; }
