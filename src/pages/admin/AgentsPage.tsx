import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, Check, Mail, Pencil, Phone, Plus, RefreshCw, Users, X } from "lucide-react";
import { agentsQuery, createAgent, createRoutingChangeRequest, formatPhone, recordingSummariesQuery, routesQuery, updateAgent, type LiveAgent, type LiveRoute, type RecordingSummary } from "../../lib/telephony";
import { patchQuery } from "../../lib/liveData";

const EMPTY_AGENTS: LiveAgent[] = [];
const EMPTY_ROUTES: LiveRoute[] = [];
const EMPTY_RECORDS: RecordingSummary[] = [];

const agentColors = ["#4E6BFF", "#3DDC97", "#F5A524", "#F45B69", "#9C6BFF"];

function normalizeMobile(value: string) {
  const digits = value.replace(/\D/g, "").replace(/^0+/, "");
  const national = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(national)) {
    throw new Error("Enter a valid 10-digit Indian mobile number.");
  }
  return `+91${national}`;
}

export default function AgentsPage() {
  const agentsResult = useQuery(agentsQuery);
  const routesResult = useQuery(routesQuery);
  const recordsResult = useQuery(recordingSummariesQuery);
  const agents = agentsResult.data ?? EMPTY_AGENTS;
  const routes = routesResult.data ?? EMPTY_ROUTES;
  const records = recordsResult.data ?? EMPTY_RECORDS;
  const loading = agentsResult.isFetching || routesResult.isFetching || recordsResult.isFetching;
  const [saving, setSaving] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const loadFailure = agentsResult.error ?? routesResult.error ?? recordsResult.error;
  const error = actionError ?? (loadFailure ? loadFailure.message || "Unable to load sales agents" : null);
  const [saved, setSaved] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftMobile, setDraftMobile] = useState("");
  const [form, setForm] = useState({ full_name: "", mobile: "", email: "" });

  const load = () => {
    setError(null);
    for (const result of [agentsResult, routesResult, recordsResult]) void result.refetch();
  };
  /** Optimistic agent edit: patch the cached row now, roll back if the write fails. */
  const patchAgent = (id: string, changes: Partial<LiveAgent>) =>
    patchQuery<LiveAgent[]>(agentsQuery.queryKey, (current) => current.map((row) => row.id === id ? { ...row, ...changes } : row));

  const stats = useMemo(() => {
    const byAgent = new Map<string, { calls: number; recordings: number }>();
    for (const record of records) {
      if (!record.agent_name) continue;
      const counts = byAgent.get(record.agent_name) ?? { calls: 0, recordings: 0 };
      counts.calls += 1;
      if (record.upload_status === "uploaded") counts.recordings += 1;
      byAgent.set(record.agent_name, counts);
    }
    return agents.map((agent, index) => ({
      ...agent,
      didCount: routes.filter((route) => route.agent_id === agent.id || route.agent_name === agent.full_name).length,
      callCount: byAgent.get(agent.full_name)?.calls ?? 0,
      recordingCount: byAgent.get(agent.full_name)?.recordings ?? 0,
      color: agentColors[index % agentColors.length],
    }));
  }, [agents, routes, records]);

  const add = async () => {
    if (!form.full_name.trim() || !form.mobile.trim()) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const mobile = normalizeMobile(form.mobile);
      const created = await createAgent({ full_name: form.full_name.trim(), mobile, email: form.email.trim() });
      if (created) patchQuery<LiveAgent[]>(agentsQuery.queryKey, (current) => [...current, created].sort((a, b) => a.full_name.localeCompare(b.full_name)));
      setForm({ full_name: "", mobile: "", email: "" });
      setShowForm(false);
      setSaved("Sales agent added. The number is ready to select in Numbers & routing.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add agent");
    } finally {
      setSaving(false);
    }
  };

  const startMobileEdit = (agent: LiveAgent) => {
    setEditingId(agent.id);
    setDraftMobile(agent.mobile);
    setSaved(null);
    setError(null);
  };

  const cancelMobileEdit = () => {
    setEditingId(null);
    setDraftMobile("");
  };

  const saveMobile = async (agent: LiveAgent) => {
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const mobile = normalizeMobile(draftMobile);
      if (mobile === agent.mobile) {
        cancelMobileEdit();
        return;
      }
      const updatedAgent = { ...agent, mobile };
      const assignedRoutes = routes.filter((route) => route.agent_id === agent.id || route.agent_name === agent.full_name);
      // Agent first: if queueing the routes then fails, restore the old number so the save can simply be retried.
      await updateAgent(agent.id, { mobile });
      try {
        await Promise.all(assignedRoutes.map((route) => createRoutingChangeRequest(route, updatedAgent)));
      } catch (routeError) {
        await updateAgent(agent.id, { mobile: agent.mobile }).catch(() => undefined);
        throw routeError;
      }
      patchAgent(agent.id, { mobile });
      cancelMobileEdit();
      setSaved(
        assignedRoutes.length
          ? `${agent.full_name}'s number was saved. ${assignedRoutes.length} assigned route${assignedRoutes.length === 1 ? "" : "s"} queued for the new recipient.`
          : `${agent.full_name}'s number was saved.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update agent number and routes");
    } finally {
      setSaving(false);
    }
  };

  const togglePhoneSync = async (agent: LiveAgent) => {
    setSaving(true);
    setError(null);
    const rollback = patchAgent(agent.id, { sync_all_calls: !agent.sync_all_calls });
    try {
      await updateAgent(agent.id, { sync_all_calls: !agent.sync_all_calls });
      setSaved(agent.sync_all_calls ? `${agent.full_name}'s phone now syncs only ELT-number calls.` : `${agent.full_name}'s phone now syncs all calls.`);
    } catch (err) {
      rollback();
      setError(err instanceof Error ? err.message : "Unable to update phone sync");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (agent: LiveAgent) => {
    setSaving(true);
    setError(null);
    const rollback = patchAgent(agent.id, { active: !agent.active });
    try {
      await updateAgent(agent.id, { active: !agent.active });
    } catch (err) {
      rollback();
      setError(err instanceof Error ? err.message : "Unable to update agent");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm text-secondary">Manage the agents available for call routing</p><p className="mt-1 text-xs text-muted">Only active agents appear as choices on the routing screen.</p></div><div className="flex gap-2"><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-secondary hover:bg-subtle"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button><button onClick={() => setShowForm((value) => !value)} className="inline-flex items-center gap-2 rounded-lg bg-action px-3 py-2 text-sm font-semibold text-white hover:bg-navy-800"><Plus size={15} /> Add agent</button></div></div>
      {showForm && <div className="mt-5 rounded-2xl border border-brand/20 bg-cobalt/[0.03] p-5"><div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold text-primary">Add sales agent</h2><p className="mt-1 text-xs text-muted">The number is normalized and becomes available in Numbers & routing.</p></div><button onClick={() => setShowForm(false)} className="rounded-lg p-2 text-muted hover:bg-panel"><X size={16} /></button></div><div className="mt-4 grid gap-3 md:grid-cols-3"><input value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} placeholder="Full name" className="rounded-lg border border-line bg-panel px-3 py-2 text-sm" /><input value={form.mobile} onChange={(event) => setForm({ ...form, mobile: event.target.value })} placeholder="Recipient mobile" className="rounded-lg border border-line bg-panel px-3 py-2 text-sm" /><input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="Email (optional)" className="rounded-lg border border-line bg-panel px-3 py-2 text-sm" /></div><button disabled={saving} onClick={() => void add()} className="mt-3 rounded-lg bg-cobalt px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Create agent"}</button></div>}
      {error && <div className="mt-4 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</div>}
      {saved && <div className="mt-4 rounded-xl border border-success/20 bg-success-soft px-4 py-3 text-sm text-success">{saved}</div>}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{stats.map((agent) => <div key={agent.id} className={`rounded-2xl border bg-panel p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${agent.active ? "border-line" : "border-dashed border-line opacity-70"}`}><div className="flex items-start justify-between"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-semibold text-white" style={{ backgroundColor: agent.color }}>{agent.full_name.split(" ").map((part) => part[0]).join("")}</div><div><p className="font-semibold text-primary">{agent.full_name}</p><p className={`mt-0.5 flex items-center gap-1.5 text-xs ${agent.active ? "text-success" : "text-muted"}`}><span className={`h-1.5 w-1.5 rounded-full ${agent.active ? "bg-emerald-500" : "bg-slate-400"}`} /> {agent.active ? "Available for routing" : "Inactive"}</p></div></div><span className="rounded-full bg-subtle px-2 py-1 text-[11px] font-medium text-secondary">{agent.didCount} DID{agent.didCount !== 1 ? "s" : ""}</span></div><div className="mt-5 space-y-2 text-sm text-secondary"><div className="flex items-center gap-2"><Phone size={14} className="text-brand" />{editingId === agent.id ? <div className="flex min-w-0 flex-1 gap-2"><input autoFocus value={draftMobile} onChange={(event) => setDraftMobile(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-brand/40 px-2 py-1.5 text-sm text-primary" aria-label={`Mobile number for ${agent.full_name}`} /><button disabled={saving} onClick={() => void saveMobile(agent)} className="rounded-lg bg-cobalt px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"><Check size={14} /></button><button disabled={saving} onClick={cancelMobileEdit} className="rounded-lg border border-line px-2.5 py-1.5 text-secondary"><X size={14} /></button></div> : <><span>{formatPhone(agent.mobile)}</span><button onClick={() => startMobileEdit(agent)} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-secondary hover:border-brand/30 hover:text-brand"><Pencil size={12} /> Edit</button></>}</div>{agent.email && <div className="flex items-center gap-2 truncate"><Mail size={14} className="text-muted" /> {agent.email}</div>}</div><div className="mt-4 grid grid-cols-2 gap-2"><div className="rounded-xl border border-soft p-3"><p className="text-lg font-semibold text-primary">{agent.callCount}</p><p className="text-[11px] uppercase tracking-wide text-muted">Call records</p></div><div className="rounded-xl border border-soft p-3"><p className="text-lg font-semibold text-primary">{agent.recordingCount}</p><p className="text-[11px] uppercase tracking-wide text-muted">Recordings</p></div></div><label className="mt-4 flex cursor-pointer items-start gap-2 rounded-xl border border-soft p-3 text-xs text-secondary"><input type="checkbox" className="mt-0.5" checked={agent.sync_all_calls === true} disabled={saving} onChange={() => void togglePhoneSync(agent)} /><span><span className="block font-semibold text-primary">Company phone: sync all calls</span>Off: only calls on ELT numbers are uploaded. On: every answered call and recording from this agent's phone is uploaded and analyzed. Only enable for company-owned phones.</span></label><button disabled={saving} onClick={() => void toggle(agent)} className={`mt-3 w-full rounded-lg py-2 text-xs font-semibold ${agent.active ? "bg-danger-soft text-danger hover:bg-danger-soft" : "bg-success-soft text-success hover:bg-success-soft"}`}>{agent.active ? "Set inactive" : "Reactivate agent"}</button></div>)}{!loading && stats.length === 0 && <div className="col-span-full rounded-2xl border border-dashed border-line bg-panel py-16 text-center"><Users className="mx-auto text-faint" size={28} /><p className="mt-3 text-sm text-secondary">No sales agents configured.</p></div>}</div>
      <div className="mt-6 rounded-2xl border border-line bg-panel p-5"><div className="flex items-center gap-2 text-sm font-semibold text-primary"><Activity size={16} className="text-success" /> How routing uses agents</div><p className="mt-2 text-sm leading-relaxed text-secondary">Create or reactivate an agent here first. Edit a mobile number to validate and save it; every assigned DID is then queued with the new recipient before the agent roster refreshes. Numbers & routing will show the updated mobile after the server worker applies the requests.</p></div>
    </>
  );
}
