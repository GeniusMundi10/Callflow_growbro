import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Globe2, Headphones, History, RefreshCw, ShieldCheck, ToggleLeft, ToggleRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useWebCall } from "../../context/WebCallContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { Modal } from "../../components/Modal";
import { DashboardPhone } from "../../components/DashboardPhone";
import { MobileCallSyncPanel } from "../../components/MobileCallSyncPanel";
import { ZohoDialBanner } from "../../components/ZohoDialBanner";
import { createAgentDeliveryRefreshRequests, fetchAgentCallPreference, fetchRecordings, fetchRoutes, formatDuration, formatPhone, setAgentCallPreference, type AgentCallPreference, type LiveRecording, type LiveRoute } from "../../lib/telephony";

export default function AgentDashboard() {
  const { user } = useAuth();
  const { refresh: refreshWebCall } = useWebCall();
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [preference, setPreference] = useState<AgentCallPreference | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingPreference, setSavingPreference] = useState(false);
  const [pendingMode, setPendingMode] = useState<"web" | "mobile" | null>(null);
  const [confirmWebPickup, setConfirmWebPickup] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [allRecords, allRoutes, callPreference] = await Promise.all([
        fetchRecordings(),
        fetchRoutes(),
        fetchAgentCallPreference(user.name),
      ]);
      setRecords(allRecords.filter((record) => record.agent_name === user.name));
      setRoutes(allRoutes.filter((route) => route.agent_name === user.name));
      setPreference(callPreference);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load your live telephony data");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(async () => {
      try {
        const [allRoutes, callPreference] = await Promise.all([
          fetchRoutes(),
          fetchAgentCallPreference(user.name),
        ]);
        const agentRoutes = allRoutes.filter((route) => route.agent_name === user.name);
        setRoutes(agentRoutes);
        setPreference(callPreference);
        const desiredMode = callPreference.web_only ? "web" : "mobile";
        if (agentRoutes.length > 0 && agentRoutes.every((route) => route.delivery_mode === desiredMode)) {
          setPendingMode(null);
        }
      } catch {
        // The main load path surfaces errors; background status refresh stays quiet.
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [user]);

  const averageDuration = useMemo(() => {
    const durations = records
      .map((record) => record.duration_seconds)
      .filter((value): value is number => value !== null && value >= 0);
    return durations.length
      ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
      : null;
  }, [records]);
  const deliveryMismatch =
    !!preference && routes.some((route) => route.delivery_mode !== (preference.web_only ? "web" : "mobile"));
  const handleMobileSynced = useCallback(() => {
    void load();
  }, [load]);

  const applyWebPickup = async (next: boolean) => {
    if (!user || !preference) return;
    setSavingPreference(true);
    setPendingMode(next ? "web" : "mobile");
    setError(null);
    try {
      const nextPreference = await setAgentCallPreference(user.name, next);
      await createAgentDeliveryRefreshRequests(user.id, next);
      setPreference(nextPreference);
      setConfirmWebPickup(false);
      await Promise.all([load(), refreshWebCall()]);
    } catch (err) {
      setPendingMode(null);
      setError(err instanceof Error ? err.message : "Unable to save browser pickup preference");
    } finally {
      setSavingPreference(false);
    }
  };

  const toggleWebOnly = () => {
    if (!preference || pendingMode) return;
    if (!preference.web_only) {
      setConfirmWebPickup(true);
      return;
    }
    if (deliveryMismatch) {
      void applyWebPickup(true);
      return;
    }
    void applyWebPickup(false);
  };

  if (!user) return null;

  return (
    <DashboardLayout title={`Welcome back, ${user.name.split(" ")[0]}`}>
      <Modal open={confirmWebPickup} onClose={() => setConfirmWebPickup(false)} title="Use browser calling?">
        <div className="space-y-4">
          <div className="rounded-xl border border-cobalt/15 bg-cobalt/[0.04] p-4">
            <p className="text-sm font-semibold text-ink">Calls will ring in this browser</p>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              Your assigned website numbers will be switched from mobile delivery to WebRTC. The administrator-managed browser credential will be applied automatically; you will not need to enter a password.
            </p>
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            Keep this browser tab signed in and allow microphone access. The setting stays active until you switch Web pickup off.
          </p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setConfirmWebPickup(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button disabled={savingPreference} onClick={() => void applyWebPickup(true)} className="rounded-lg bg-cobalt px-4 py-2 text-sm font-semibold text-white hover:bg-cobalt/90 disabled:opacity-50">{savingPreference ? "Enabling…" : "Enable Web pickup"}</button>
          </div>
        </div>
      </Modal>

      {error && <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <div className="flex items-center justify-between gap-3"><div><p className="text-sm text-slate-500">Your live telephony workspace</p><p className="mt-1 text-xs text-slate-400">Call records and website routes assigned to {user.name}.</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh</button></div>
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3"><Metric label="Recorded calls" value={records.length} icon={<History size={16} />} /><Metric label="Website numbers" value={routes.length} icon={<Globe2 size={16} />} /><Metric label="Avg. duration" value={averageDuration === null ? "—" : formatDuration(averageDuration)} icon={<Headphones size={16} />} /></div>
      <div className="mt-6"><ZohoDialBanner /><DashboardPhone /></div>
      <div className="mt-6"><MobileCallSyncPanel onSynced={handleMobileSynced} /></div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Browser pickup</p><h2 className="mt-2 text-lg font-semibold text-ink">Receive calls on the web</h2><p className="mt-2 text-sm leading-relaxed text-slate-500">Choose where your assigned website calls should ring. The protected server worker applies the choice to your current DIDs.</p></div><ShieldCheck className="shrink-0 text-emerald-600" size={20} /></div><button disabled={savingPreference || !!pendingMode || !preference} onClick={toggleWebOnly} className={`mt-5 flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition ${preference?.web_only ? "border-cobalt/30 bg-cobalt/[0.06]" : "border-slate-200 bg-slate-50"}`}><span><span className="block text-sm font-semibold text-ink">{pendingMode ? `Applying ${pendingMode === "web" ? "WebRTC" : "mobile"} pickup…` : preference?.web_only ? (deliveryMismatch ? "Web pickup applying…" : "Web pickup selected") : "Mobile pickup selected"}</span><span className="mt-0.5 block text-xs text-slate-400">{pendingMode ? "Please wait for the server to finish switching the route." : deliveryMismatch ? "The saved preference and server route differ — the next refresh will reconcile them." : preference?.web_only ? "Incoming calls will target your WebRTC endpoint" : "Incoming calls will target your mobile route"}</span></span>{preference?.web_only ? <ToggleRight className="text-cobalt" size={30} /> : <ToggleLeft className="text-slate-400" size={30} />}</button><div className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800"><strong>{pendingMode ? "Applying route:" : preference?.web_only ? (deliveryMismatch ? "Route update needed:" : "Browser phone ready:") : "Want to answer from the web?"}</strong> {pendingMode ? "The browser phone will connect automatically once the route is verified." : preference?.web_only ? (deliveryMismatch ? "The server route is being aligned with your saved Web pickup preference." : "The administrator-managed credential will connect automatically. Incoming calls will show a ring notification across the app.") : "Turn on Web pickup to confirm and reveal the browser phone controls."}</div></section>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-3"><div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold text-ink">Your website numbers</h2><p className="mt-1 text-xs text-slate-400">Current routes assigned to you</p></div><Link to="/agent/calls" className="inline-flex items-center gap-1 text-xs font-semibold text-cobalt">View calls <ArrowRight size={13} /></Link></div><div className="mt-4 space-y-2">{routes.map((route) => <div key={route.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-4 py-3"><div className="min-w-0"><p className="font-semibold text-ink">{formatPhone(route.did_e164)}</p><p className="truncate text-xs text-slate-400">{route.source_name}</p></div><span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700"><Check size={12} /> Active</span></div>)}{!loading && routes.length === 0 && <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-400">No website numbers are currently routed to you.</p>}</div></section>
      </div>
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold text-ink">Latest call records</h2><p className="mt-1 text-xs text-slate-400">Historical ownership is preserved when routes change.</p></div><Link to="/agent/calls" className="inline-flex items-center gap-1 text-xs font-semibold text-cobalt">Call logs <ArrowRight size={13} /></Link></div><div className="mt-4 divide-y divide-slate-100">{records.slice(0, 6).map((record) => <div key={record.id} className="flex items-center justify-between gap-4 py-3"><div className="min-w-0"><p className="font-medium text-ink">{formatPhone(record.caller_number)}</p><p className="text-xs text-slate-400">{formatPhone(record.called_did)} · {record.source_name ?? "Unknown source"}</p></div><span className="text-xs text-slate-500">{record.upload_status === "uploaded" ? "Recording ready" : record.upload_status}</span></div>)}{!loading && records.length === 0 && <p className="py-8 text-center text-sm text-slate-400">No recorded calls assigned to you yet.</p>}</div></section>
    </DashboardLayout>
  );
}

function Metric({ label, value, icon }: { label: string; value: string | number; icon: React.ReactNode }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center justify-between text-slate-400"><p className="text-xs font-semibold uppercase tracking-wide">{label}</p>{icon}</div><p className="mt-3 text-2xl font-semibold text-ink">{value}</p></div>;
}
