import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Broadcast, CheckCircle, CloudArrowUp, WifiHigh, PhoneCall, PhoneIncoming, PhoneOutgoing, PhoneX, WarningCircle } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useWebCall } from "../../context/WebCallContext";
import { Modal } from "../../components/Modal";
import { DashboardPhone, STATUS } from "../../components/DashboardPhone";
import { MobileCallSyncPanel } from "../../components/MobileCallSyncPanel";
import { Button, MonoLabel, StatusChip } from "../../ledger/ui";
import { patchQuery } from "../../lib/liveData";
import { groupPhone } from "../../ledger/format";
import { useCalls } from "../../lib/queries";
import { hasModule, noCallsYet } from "../../lib/operations";
import { agentsQuery, callPreferenceQuery, createAgentDeliveryRefreshRequests, formatDuration, formatPhone, routesQuery, setAgentCallPreference, type AgentCallPreference } from "../../lib/telephony";

const link = { fontSize: 12.5, color: "var(--accent-text)", display: "flex", alignItems: "center", gap: 5, textDecoration: "none" } as const;

export default function AgentDashboard() {
  const { user } = useAuth();
  const { refresh: refreshWebCall, dial, state: phoneState } = useWebCall();
  const agentName = user?.name ?? "";
  // Without browser calling there is no browser phone to switch on, dial from or call back with.
  const browser = hasModule(user, "browser_calling");
  const routesResult = useQuery(routesQuery);
  const agents = useQuery(agentsQuery).data;
  const preferenceOptions = callPreferenceQuery(agentName);
  const preferenceResult = useQuery({ ...preferenceOptions, enabled: browser });
  const callsResult = useCalls(agentName);
  const routes = useMemo(() => (routesResult.data ?? []).filter((route) => route.agent_name === agentName), [routesResult.data, agentName]);
  const preference = preferenceResult.data ?? null;
  const loading = routesResult.isFetching || preferenceResult.isFetching;
  const [savingPreference, setSavingPreference] = useState(false);
  const [requestedMode, setPendingMode] = useState<"web" | "mobile" | null>(null);
  // "Applying" lasts until every assigned route reports the requested mode (realtime refreshes the routes).
  const pendingMode = requestedMode && !(routes.length > 0 && routes.every((route) => route.delivery_mode === requestedMode)) ? requestedMode : null;
  const [confirmWebPickup, setConfirmWebPickup] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const loadFailure = routesResult.error ?? preferenceResult.error;
  const error = actionError ?? (loadFailure ? loadFailure.message || "Unable to load your live telephony data" : null);
  // refetch is stable; the result objects are new on every render, which used to give `load` a new identity each render and re-run the sync panel's effect (a loop on Android).
  const refetchRoutes = routesResult.refetch;
  const refetchPreference = preferenceResult.refetch;
  const load = useCallback(() => { setError(null); void refetchRoutes(); void refetchPreference(); }, [refetchRoutes, refetchPreference]);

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
    const rollback = patchQuery<AgentCallPreference>(preferenceOptions.queryKey, (current) => ({ ...current, web_only: next }));
    try {
      await setAgentCallPreference(user.name, next);
      try {
        await createAgentDeliveryRefreshRequests(user.id.replace(/^live-agent-/, ""), next);
      } catch (refreshError) {
        // The saved preference must not disagree with the routes: undo it when the routes cannot be queued.
        await setAgentCallPreference(user.name, preference.web_only).catch(() => undefined);
        throw refreshError;
      }
      setConfirmWebPickup(false);
      load(); // the change is applied at once
      await refreshWebCall();
    } catch (err) {
      rollback();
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

  const recent = (callsResult.data ?? []).slice(0, 4);
  const switchLabel = pendingMode ? `Applying ${pendingMode === "web" ? "WebRTC" : "mobile"} pickup…` : preference?.web_only ? (deliveryMismatch ? "Web pickup applying…" : "Web pickup selected") : "Mobile pickup selected";
  const switchHint = pendingMode ? "Please wait for the server to finish switching the route." : deliveryMismatch ? "The saved preference and server route differ — the next refresh will reconcile them." : preference?.web_only ? "Incoming calls will target your WebRTC endpoint" : "Incoming calls will target your mobile route";
  const noteTitle = pendingMode ? "Applying route:" : preference?.web_only ? (deliveryMismatch ? "Route update needed:" : "Web pickup enabled:") : "Want to answer from the web?";
  const noteBody = pendingMode ? "The browser phone will connect automatically once the route is verified." : preference?.web_only ? (deliveryMismatch ? "The server route is being aligned with your saved Web pickup preference." : "Incoming calls ring across the app. Keep this browser open and allow microphone access.") : "Turn on Web pickup to confirm and reveal the browser phone controls.";
  const first = routes[0];

  return (
    <>
      {browser && <Modal open={confirmWebPickup} onClose={() => setConfirmWebPickup(false)} title="Use browser calling?">
        <div className="space-y-4">
          <div style={{ padding: 16, background: "var(--warn-bg)", borderRadius: 10, color: "var(--warn-text)" }}>
            <p className="text-sm font-semibold">Calls will ring in this browser</p>
            <p className="mt-1 text-sm leading-relaxed">Your assigned website numbers will be switched from mobile delivery to WebRTC. The administrator-managed browser credential will be applied automatically; you will not need to enter a password.</p>
          </div>
          <p className="text-xs leading-relaxed text-secondary">Keep this browser tab signed in and allow microphone access. The setting stays active until you switch Web pickup off.</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmWebPickup(false)}>Cancel</Button>
            <Button variant="accent" disabled={savingPreference} onClick={() => void applyWebPickup(true)}>{savingPreference ? "Enabling…" : "Enable Web pickup"}</Button>
          </div>
        </div>
      </Modal>}

      {error && <div role="alert" style={{ marginBottom: 20, padding: "12px 16px", borderRadius: 10, background: "var(--danger-bg)", border: "1px solid var(--danger-border)", color: "var(--l-danger)", fontSize: 13 }}>{error}</div>}
      <div className="lg-m-only" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}><span style={{ fontSize: 13, color: "var(--l-muted)" }}>Welcome back, {user.name.split(" ")[0]}</span>{browser && <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--l-success)" }}><WifiHigh size={14} />{STATUS[phoneState] ?? "Offline"}</span>}</div>
      <div className="lg-d-only" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, marginBottom: 30 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}><MonoLabel style={{ letterSpacing: ".04em" }}>Your calling workspace</MonoLabel><h1 style={{ margin: 0, fontSize: 34, fontWeight: 600, letterSpacing: "-0.025em" }}>Calling desk</h1></div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {user.presence === "available" && <StatusChip>Available</StatusChip>}
          <Button size={34} onClick={() => void load()} disabled={loading}><CloudArrowUp size={15} />{loading ? "Refreshing…" : "Refresh"}</Button>
        </div>
      </div>
      <div className={browser ? "lg-desk" : undefined}>
        {browser && <DashboardPhone callingFrom={first ? { number: groupPhone(first.did_e164), name: first.source_name ?? "" } : null} />}
        <aside className="lg-aside">
          {browser && <section className="lg-pickup">
            <div className="lg-sec-head lg-d-only"><span style={{ fontSize: 14, fontWeight: 600 }}>Receive calls on the web</span><Broadcast size={20} color="var(--accent-text)" /></div>
            <div className="lg-sec-head lg-m-only"><div style={{ display: "flex", flexDirection: "column", gap: 6 }}><MonoLabel style={{ fontSize: 10.5, letterSpacing: ".1em" }}>Browser pickup</MonoLabel><span style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>Receive calls on the web</span></div><span style={{ flex: "none", width: 36, height: 36, border: "1px solid var(--border)", borderRadius: 10, display: "grid", placeItems: "center" }}><Broadcast size={19} color="var(--accent-text)" /></span></div>
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--text-2)" }}>Choose where your assigned website calls should ring. Your saved choice applies to your assigned numbers.</p>
            <button type="button" role="switch" className="lg-pickup-card" aria-checked={!!preference?.web_only} disabled={savingPreference || !!pendingMode || !preference} onClick={toggleWebOnly} style={{ font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, background: "var(--surface)", border: `1px solid ${preference?.web_only ? "var(--rule)" : "var(--hairline)"}`, borderRadius: 12 }}>
              <span style={{ display: "flex", flexDirection: "column", gap: 3 }}><span style={{ fontSize: 14.5, fontWeight: 500 }}>{switchLabel}</span><span className="lg-hint">{switchHint}</span></span>
              <span aria-hidden style={{ flex: "none", position: "relative", width: 34, height: 20, borderRadius: 99, background: preference?.web_only ? "var(--ink)" : "var(--border)" }}><span style={{ position: "absolute", top: 2, left: preference?.web_only ? 16 : 2, width: 16, height: 16, borderRadius: "50%", background: preference?.web_only ? "var(--accent)" : "var(--surface)", transition: "left 200ms var(--ease)" }} /></span>
            </button>
            <div style={{ display: "flex", gap: 10, padding: "14px 16px", background: "var(--warn-bg)", borderRadius: 10, fontSize: 12.5, lineHeight: 1.5, color: "var(--warn-text)" }}><WarningCircle size={17} style={{ flex: "none", marginTop: 1 }} /><span><b style={{ fontWeight: 600 }}>{noteTitle}</b> {noteBody}</span></div>
          </section>}
          {(browser || routes.length > 0) && <section className="lg-nums" style={{ display: "flex", flexDirection: "column" }}>
            <div className="lg-sec-head"><span style={{ fontSize: 14, fontWeight: 600 }}>Your website numbers</span><Link to="/agent/calls" style={link}>View calls<ArrowRight size={13} /></Link></div>
            {routes.map((route) => <div key={route.id} className="lg-row lg-numrow" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 0" }}><div style={{ display: "flex", flexDirection: "column", gap: 3 }}><span style={{ fontFamily: "var(--font-mono)", fontSize: 14, fontWeight: 500 }}>{formatPhone(route.did_e164)}</span><span style={{ fontSize: 12.5, color: "var(--l-muted)" }}>{route.source_name}</span></div><span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--success-text)" }}><CheckCircle size={16} />Active</span></div>)}
            {!loading && routes.length === 0 && <p style={{ margin: 0, padding: "24px 0", fontSize: 13, color: "var(--l-muted)" }}>No website numbers are currently routed to you.</p>}
          </section>}
          <section className="lg-d-only" style={{ display: "flex", flexDirection: "column" }}>
            <div className="lg-sec-head"><span style={{ fontSize: 14, fontWeight: 600 }}>Recent calls</span><Link to="/agent/calls" style={link}>View all<ArrowRight size={13} /></Link></div>
            {recent.map((call) => {
              const ok = (call.disposition ?? "").toUpperCase() === "ANSWERED";
              const out = (call.direction ?? "").toLowerCase().startsWith("out");
              const number = call.caller_number ?? call.called_number;
              const time = call.started_at ? new Date(call.started_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "";
              const Icon = !ok ? PhoneX : out ? PhoneOutgoing : PhoneIncoming;
              return <div key={call.id} className="lg-callrow">
                <Icon size={18} color={ok ? "var(--ink)" : "var(--accent-text)"} />
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}><span style={{ fontFamily: "var(--font-mono)", fontSize: 14, fontWeight: 500 }}>{groupPhone(number)}</span><span style={{ fontSize: 12.5, color: "var(--l-muted)" }}>{ok ? `Answered · ${formatDuration(call.duration_seconds)} · ${time}` : `Missed · ${time}`}</span></div>
                {browser && <Button variant={ok ? "outline" : "accent-outline"} sm disabled={!number} onClick={() => void dial(number ?? undefined)}><PhoneCall size={14} />{ok ? "Call" : "Call back"}</Button>}
              </div>;
            })}
            {!callsResult.isLoading && recent.length === 0 && <p style={{ margin: 0, padding: "24px 0", fontSize: 13, color: "var(--l-muted)" }}>No calls yet. {noCallsYet(user, routesResult.data, agents)}</p>}
          </section>
        </aside>
      </div>
      <div className="lg-sync" style={{ marginTop: 30 }}><MobileCallSyncPanel onSynced={handleMobileSynced} /></div>
    </>
  );
}
