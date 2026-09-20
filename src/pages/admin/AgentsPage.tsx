import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Check, Mail, Pencil, Phone, Plus, RefreshCw, Users, X } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createAgent, createRoutingChangeRequest, fetchAgents, fetchRecordings, fetchRoutes, formatPhone, updateAgent, type LiveAgent, type LiveRecording, type LiveRoute } from "../../lib/telephony";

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
  const [agents, setAgents] = useState<LiveAgent[]>([]);
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftMobile, setDraftMobile] = useState("");
  const [form, setForm] = useState({ full_name: "", mobile: "", email: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentRows, routeRows, recordingRows] = await Promise.all([fetchAgents(), fetchRoutes(), fetchRecordings()]);
      setAgents(agentRows);
      setRoutes(routeRows);
      setRecords(recordingRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load sales agents");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(
    () =>
      agents.map((agent, index) => {
        const assigned = routes.filter((route) => route.agent_id === agent.id || route.agent_name === agent.full_name);
        const calls = records.filter((record) => record.agent_name === agent.full_name);
        return {
          ...agent,
          didCount: assigned.length,
          callCount: calls.length,
          recordingCount: calls.filter((call) => call.upload_status === "uploaded").length,
          color: agentColors[index % agentColors.length],
        };
      }),
    [agents, routes, records],
  );

  const add = async () => {
    if (!form.full_name.trim() || !form.mobile.trim()) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const mobile = normalizeMobile(form.mobile);
      await createAgent({ full_name: form.full_name.trim(), mobile, email: form.email.trim() });
      setForm({ full_name: "", mobile: "", email: "" });
      setShowForm(false);
      setSaved("Sales agent added. The number is ready to select in Numbers & routing.");
      await load();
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
      await Promise.all(assignedRoutes.map((route) => createRoutingChangeRequest(route, updatedAgent)));
      await updateAgent(agent.id, { mobile });
      cancelMobileEdit();
      setSaved(
        assignedRoutes.length
          ? `${agent.full_name}'s number was saved. ${assignedRoutes.length} assigned route${assignedRoutes.length === 1 ? "" : "s"} queued for the new recipient.`
          : `${agent.full_name}'s number was saved.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update agent number and routes");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (agent: LiveAgent) => {
    setSaving(true);
    setError(null);
    try {
      await updateAgent(agent.id, { active: !agent.active });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update agent");
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout title="Sales agents">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm text-slate-500">Manage the agents available for call routing</p><p className="mt-1 text-xs text-slate-400">Only active agents appear as choices on the routing screen.</p></div><div className="flex gap-2"><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button><button onClick={() => setShowForm((value) => !value)} className="inline-flex items-center gap-2 rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white hover:bg-navy-800"><Plus size={15} /> Add agent</button></div></div>
      {showForm && <div className="mt-5 rounded-2xl border border-cobalt/20 bg-cobalt/[0.03] p-5"><div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold text-ink">Add sales agent</h2><p className="mt-1 text-xs text-slate-400">The number is normalized and becomes available in Numbers & routing.</p></div><button onClick={() => setShowForm(false)} className="rounded-lg p-2 text-slate-400 hover:bg-white"><X size={16} /></button></div><div className="mt-4 grid gap-3 md:grid-cols-3"><input value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} placeholder="Full name" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" /><input value={form.mobile} onChange={(event) => setForm({ ...form, mobile: event.target.value })} placeholder="Recipient mobile" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" /><input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="Email (optional)" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" /></div><button disabled={saving} onClick={() => void add()} className="mt-3 rounded-lg bg-cobalt px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Create agent"}</button></div>}
      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {saved && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{saved}</div>}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{stats.map((agent) => <div key={agent.id} className={`rounded-2xl border bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${agent.active ? "border-slate-200" : "border-dashed border-slate-300 opacity-70"}`}><div className="flex items-start justify-between"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-semibold text-white" style={{ backgroundColor: agent.color }}>{agent.full_name.split(" ").map((part) => part[0]).join("")}</div><div><p className="font-semibold text-ink">{agent.full_name}</p><p className={`mt-0.5 flex items-center gap-1.5 text-xs ${agent.active ? "text-emerald-600" : "text-slate-400"}`}><span className={`h-1.5 w-1.5 rounded-full ${agent.active ? "bg-emerald-500" : "bg-slate-400"}`} /> {agent.active ? "Available for routing" : "Inactive"}</p></div></div><span className="rounded-full bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-500">{agent.didCount} DID{agent.didCount !== 1 ? "s" : ""}</span></div><div className="mt-5 space-y-2 text-sm text-slate-600"><div className="flex items-center gap-2"><Phone size={14} className="text-cobalt" />{editingId === agent.id ? <div className="flex min-w-0 flex-1 gap-2"><input autoFocus value={draftMobile} onChange={(event) => setDraftMobile(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-cobalt/40 px-2 py-1.5 text-sm text-ink" aria-label={`Mobile number for ${agent.full_name}`} /><button disabled={saving} onClick={() => void saveMobile(agent)} className="rounded-lg bg-cobalt px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"><Check size={14} /></button><button disabled={saving} onClick={cancelMobileEdit} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-slate-500"><X size={14} /></button></div> : <><span>{formatPhone(agent.mobile)}</span><button onClick={() => startMobileEdit(agent)} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:border-cobalt/30 hover:text-cobalt"><Pencil size={12} /> Edit</button></>}</div>{agent.email && <div className="flex items-center gap-2 truncate"><Mail size={14} className="text-slate-400" /> {agent.email}</div>}</div><div className="mt-4 grid grid-cols-2 gap-2"><div className="rounded-xl border border-slate-100 p-3"><p className="text-lg font-semibold text-ink">{agent.callCount}</p><p className="text-[11px] uppercase tracking-wide text-slate-400">Call records</p></div><div className="rounded-xl border border-slate-100 p-3"><p className="text-lg font-semibold text-ink">{agent.recordingCount}</p><p className="text-[11px] uppercase tracking-wide text-slate-400">Recordings</p></div></div><button disabled={saving} onClick={() => void toggle(agent)} className={`mt-4 w-full rounded-lg py-2 text-xs font-semibold ${agent.active ? "bg-red-50 text-red-600 hover:bg-red-100" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"}`}>{agent.active ? "Set inactive" : "Reactivate agent"}</button></div>)}{!loading && stats.length === 0 && <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center"><Users className="mx-auto text-slate-300" size={28} /><p className="mt-3 text-sm text-slate-500">No sales agents configured.</p></div>}</div>
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center gap-2 text-sm font-semibold text-ink"><Activity size={16} className="text-emerald-600" /> How routing uses agents</div><p className="mt-2 text-sm leading-relaxed text-slate-500">Create or reactivate an agent here first. Edit a mobile number to validate and save it; every assigned DID is then queued with the new recipient before the agent roster refreshes. Numbers & routing will show the updated mobile after the server worker applies the requests.</p></div>
    </DashboardLayout>
  );
}
