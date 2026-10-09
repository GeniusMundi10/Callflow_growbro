import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Check, RefreshCw, ShieldCheck, ToggleLeft, ToggleRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useWebCall } from "../../context/WebCallContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { Modal } from "../../components/Modal";
import { DashboardPhone } from "../../components/DashboardPhone";
import { MobileCallSyncPanel } from "../../components/MobileCallSyncPanel";
import { ZohoDialBanner } from "../../components/ZohoDialBanner";
import { createAgentDeliveryRefreshRequests, fetchAgentCallPreference, fetchRoutes, formatPhone, setAgentCallPreference, type AgentCallPreference, type LiveRoute } from "../../lib/telephony";

export default function AgentDashboard() {
  const { user } = useAuth();
  const { refresh: refreshWebCall } = useWebCall();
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
      const [allRoutes, callPreference] = await Promise.all([
        fetchRoutes(),
        fetchAgentCallPreference(user.name),
      ]);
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
      await createAgentDeliveryRefreshRequests(user.id.replace(/^live-agent-/, ""), next);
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
          <div className="rounded-xl border border-brand/15 bg-cobalt/[0.04] p-4">
            <p className="text-sm font-semibold text-primary">Calls will ring in this browser</p>
            <p className="mt-1 text-sm leading-relaxed text-secondary">
              Your assigned website numbers will be switched from mobile delivery to WebRTC. The administrator-managed browser credential will be applied automatically; you will not need to enter a password.
            </p>
          </div>
          <p className="text-xs leading-relaxed text-secondary">
            Keep this browser tab signed in and allow microphone access. The setting stays active until you switch Web pickup off.
          </p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setConfirmWebPickup(false)} className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-secondary hover:bg-subtle">Cancel</button>
            <button disabled={savingPreference} onClick={() => void applyWebPickup(true)} className="rounded-lg bg-cobalt px-4 py-2 text-sm font-semibold text-white hover:bg-cobalt/90 disabled:opacity-50">{savingPreference ? "Enabling…" : "Enable Web pickup"}</button>
          </div>
        </div>
      </Modal>

      {error && <div className="mb-5 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</div>}
      <div className="flex items-center justify-between gap-3"><div><p className="text-sm text-secondary">Your calling workspace</p><p className="mt-1 text-xs text-muted">Dial customers, revisit conversations, and keep your next action clear.</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-secondary hover:bg-subtle"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh</button></div>
      <div className="mt-4 flex items-center gap-3 text-xs"><Link to="/agent/calls" className="inline-flex items-center gap-2 rounded-lg border border-brand/15 bg-brand/[.06] px-3 py-2 font-semibold text-brand">Call logs & insights <ArrowRight size={13} /></Link><Link to="/agent/contacts" className="font-medium text-secondary hover:text-brand">Contacts</Link></div>
      <div className="mt-5"><ZohoDialBanner /></div>
      <div className="mt-4 grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)]">
        <DashboardPhone />
        <div className="space-y-5">
        <section className="rounded-2xl border border-line bg-panel p-5 surface-card"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Browser pickup</p><h2 className="mt-2 text-lg font-semibold text-primary">Receive calls on the web</h2><p className="mt-2 text-sm leading-relaxed text-secondary">Choose where your assigned website calls should ring. Your saved choice applies to your assigned numbers.</p></div><ShieldCheck className="shrink-0 text-success" size={20} /></div><button disabled={savingPreference || !!pendingMode || !preference} onClick={toggleWebOnly} className={`mt-5 flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition ${preference?.web_only ? "border-brand/30 bg-cobalt/[0.06]" : "border-line bg-subtle"}`}><span><span className="block text-sm font-semibold text-primary">{pendingMode ? `Applying ${pendingMode === "web" ? "WebRTC" : "mobile"} pickup…` : preference?.web_only ? (deliveryMismatch ? "Web pickup applying…" : "Web pickup selected") : "Mobile pickup selected"}</span><span className="mt-0.5 block text-xs text-muted">{pendingMode ? "Please wait for the server to finish switching the route." : deliveryMismatch ? "The saved preference and server route differ — the next refresh will reconcile them." : preference?.web_only ? "Incoming calls will target your WebRTC endpoint" : "Incoming calls will target your mobile route"}</span></span>{preference?.web_only ? <ToggleRight className="text-brand" size={30} /> : <ToggleLeft className="text-muted" size={30} />}</button><div className="mt-4 rounded-xl bg-warning-soft px-3 py-2.5 text-xs leading-relaxed text-warning"><strong>{pendingMode ? "Applying route:" : preference?.web_only ? (deliveryMismatch ? "Route update needed:" : "Web pickup enabled:") : "Want to answer from the web?"}</strong> {pendingMode ? "The browser phone will connect automatically once the route is verified." : preference?.web_only ? (deliveryMismatch ? "The server route is being aligned with your saved Web pickup preference." : "Incoming calls ring across the app. Keep this browser open and allow microphone access.") : "Turn on Web pickup to confirm and reveal the browser phone controls."}</div></section>
        <section className="rounded-2xl border border-line bg-panel p-5 surface-card"><div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold text-primary">Your website numbers</h2><p className="mt-1 text-xs text-muted">Current routes assigned to you</p></div><Link to="/agent/calls" className="inline-flex items-center gap-1 text-xs font-semibold text-brand">View calls <ArrowRight size={13} /></Link></div><div className="mt-4 space-y-2">{routes.map((route) => <div key={route.id} className="flex items-center justify-between gap-3 rounded-xl border border-soft px-4 py-3"><div className="min-w-0"><p className="font-semibold text-primary">{formatPhone(route.did_e164)}</p><p className="truncate text-xs text-muted">{route.source_name}</p></div><span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success-soft px-2 py-1 text-xs text-success"><Check size={12} /> Active</span></div>)}{!loading && routes.length === 0 && <p className="rounded-xl bg-subtle px-4 py-8 text-center text-sm text-muted">No website numbers are currently routed to you.</p>}</div></section>
        </div>
      </div>
      <div className="mt-5"><MobileCallSyncPanel onSynced={handleMobileSynced} /></div>

    </DashboardLayout>
  );
}
