import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, Check, Mail, Pencil, Phone, RefreshCw, Users, X } from "lucide-react";
import { agentsQuery, formatPhone, recordingSummariesQuery, renameAgent, routesQuery, teamsQuery, updateAgent, type LiveAgent, type LiveRoute, type RecordingSummary } from "../../lib/telephony";
import { patchQuery } from "../../lib/liveData";
import { canManage, hasModule } from "../../lib/operations";
import { useAuth } from "../../context/AuthContext";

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
  const { user } = useAuth();
  const manage = canManage(user); // a manager sees the list only
  const teams = useQuery(teamsQuery).data ?? [];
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ full_name: "", mobile: "", team: "" });

  const load = () => {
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

  const startEdit = (agent: LiveAgent) => {
    setEditingId(agent.id);
    setDraft({ full_name: agent.full_name, mobile: agent.mobile, team: agent.team ?? "sales" });
    setSaved(null);
    setError(null);
  };

  const saveEdit = async (agent: LiveAgent) => {
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const name = draft.full_name.trim();
      const changes: Partial<LiveAgent> = {};
      // The database moves a new mobile onto the person's lines itself.
      if (draft.mobile !== agent.mobile) changes.mobile = normalizeMobile(draft.mobile);
      if (draft.team !== (agent.team ?? "sales")) changes.team = draft.team;
      // Name first: it is the one that can be refused for being taken.
      if (name !== agent.full_name) await renameAgent(agent.id, name);
      if (Object.keys(changes).length) await updateAgent(agent.id, changes);
      setEditingId(null);
      setSaved(`${name}'s details were saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save these details");
    } finally {
      load();
      setSaving(false);
    }
  };

  const togglePhoneSync = async (agent: LiveAgent) => {
    setSaving(true);
    setError(null);
    const rollback = patchAgent(agent.id, { sync_all_calls: !agent.sync_all_calls });
    try {
      await updateAgent(agent.id, { sync_all_calls: !agent.sync_all_calls });
      setSaved(agent.sync_all_calls ? `${agent.full_name}'s phone now syncs only calls on your company's lines.` : `${agent.full_name}'s phone now syncs every call.`);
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

  const field = "w-full min-w-0 rounded-lg border border-brand/40 px-2 py-1.5 text-sm text-primary";
  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="text-sm text-secondary">The people in your company who take and make calls</p>{manage && <p className="mt-1 text-xs text-muted">To add someone, ask GrowBro.</p>}</div>
        <button onClick={() => { setError(null); load(); }} className="inline-flex items-center gap-2 self-start rounded-lg border border-line bg-panel px-3 py-2 text-sm text-secondary hover:bg-subtle"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>
      {error && <div role="alert" className="mt-4 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</div>}
      {saved && <div role="status" className="mt-4 rounded-xl border border-success/20 bg-success-soft px-4 py-3 text-sm text-success">{saved}</div>}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stats.map((agent) => <div key={agent.id} className={`rounded-2xl border bg-panel p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${agent.active ? "border-line" : "border-dashed border-line opacity-70"}`}>
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-semibold text-white" style={{ backgroundColor: agent.color }}>{agent.full_name.split(" ").map((part) => part[0]).join("")}</div>
              <div><p className="font-semibold text-primary">{agent.full_name}</p><p className={`mt-0.5 flex items-center gap-1.5 text-xs ${agent.active ? "text-success" : "text-muted"}`}><span className={`h-1.5 w-1.5 rounded-full ${agent.active ? "bg-emerald-500" : "bg-slate-400"}`} /> {agent.active ? "Active" : "Inactive"}{teams.length > 0 && ` · ${teams.find((team) => team.key === (agent.team ?? "sales"))?.name ?? agent.team}`}</p></div>
            </div>
            <span className="rounded-full bg-subtle px-2 py-1 text-[11px] font-medium text-secondary">{agent.didCount} DID{agent.didCount !== 1 ? "s" : ""}</span>
          </div>
          {editingId === agent.id ? <div className="mt-4 space-y-2">
            <input autoFocus value={draft.full_name} onChange={(event) => setDraft({ ...draft, full_name: event.target.value })} className={field} aria-label={`Name of ${agent.full_name}`} />
            <input value={draft.mobile} onChange={(event) => setDraft({ ...draft, mobile: event.target.value })} className={field} aria-label={`Mobile number for ${agent.full_name}`} />
            <select value={draft.team} onChange={(event) => setDraft({ ...draft, team: event.target.value })} className={`${field} bg-panel`} aria-label={`Team of ${agent.full_name}`}>{teams.map((team) => <option key={team.key} value={team.key}>{team.name}</option>)}</select>
            <div className="flex gap-2"><button aria-label="Save" disabled={saving} onClick={() => void saveEdit(agent)} className="rounded-lg bg-cobalt px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"><Check size={14} /></button><button aria-label="Cancel" disabled={saving} onClick={() => setEditingId(null)} className="rounded-lg border border-line px-2.5 py-1.5 text-secondary"><X size={14} /></button></div>
          </div> : <div className="mt-5 space-y-2 text-sm text-secondary">
            <div className="flex items-center gap-2"><Phone size={14} className="text-brand" /><span>{formatPhone(agent.mobile)}</span>{manage && <button onClick={() => startEdit(agent)} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-secondary hover:border-brand/30 hover:text-brand"><Pencil size={12} /> Edit</button>}</div>
            {agent.email && <div className="flex items-center gap-2 truncate"><Mail size={14} className="text-muted" /> {agent.email}</div>}
          </div>}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-soft p-3"><p className="text-lg font-semibold text-primary">{agent.callCount}</p><p className="text-[11px] uppercase tracking-wide text-muted">Call records</p></div>
            <div className="rounded-xl border border-soft p-3"><p className="text-lg font-semibold text-primary">{agent.recordingCount}</p><p className="text-[11px] uppercase tracking-wide text-muted">Recordings</p></div>
          </div>
          {manage && <label className="mt-4 flex cursor-pointer items-start gap-2 rounded-xl border border-soft p-3 text-xs text-secondary"><input type="checkbox" className="mt-0.5" checked={agent.sync_all_calls === true} disabled={saving} onChange={() => void togglePhoneSync(agent)} /><span><span className="block font-semibold text-primary">Company phone</span>On: every call on this phone. Off: only calls on your company's lines. Turn on for company-owned phones only.</span></label>}
          {manage && <button disabled={saving} onClick={() => void toggle(agent)} className={`mt-3 w-full rounded-lg py-2 text-xs font-semibold ${agent.active ? "bg-danger-soft text-danger hover:bg-danger-soft" : "bg-success-soft text-success hover:bg-success-soft"}`}>{agent.active ? "Set inactive" : "Reactivate"}</button>}
        </div>)}
        {!loading && !loadFailure && stats.length === 0 && <div className="col-span-full rounded-2xl border border-dashed border-line bg-panel py-16 text-center"><Users className="mx-auto text-faint" size={28} /><p className="mt-3 text-sm text-secondary">No one here yet. To add someone, ask GrowBro.</p></div>}
      </div>
      {hasModule(user, "browser_calling") && <div className="mt-6 rounded-2xl border border-line bg-panel p-5"><div className="flex items-center gap-2 text-sm font-semibold text-primary"><Activity size={16} className="text-success" /> How routing uses people</div><p className="mt-2 text-sm leading-relaxed text-secondary">Only active people can be chosen on Numbers & routing. A new mobile number applies to their lines at once.</p></div>}
    </>
  );
}
