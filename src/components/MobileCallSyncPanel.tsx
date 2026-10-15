import { useCallback, useEffect, useRef, useState } from "react";
import { BatteryCharging, CheckCircle2, FolderOpen, Loader2, PhoneCall, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { agentIdOf, ensureBackgroundSync } from "../lib/mobileBackground";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "../lib/mobileCallSync";

export function MobileCallSyncPanel({ onSynced }: { onSynced?: () => void }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [busy, setBusy] = useState<"folder" | "sync" | "battery" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastRun = useRef(0);

  const refresh = useCallback(async () => {
    if (!isMobileCallSyncAvailable()) return;
    try {
      const next = await mobileCallSync.getSetupStatus();
      setStatus(next);
      if (next.lastRunMs > lastRun.current) {
        if (lastRun.current > 0) onSynced?.();
        lastRun.current = next.lastRunMs;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read sync status.");
    }
  }, [onSynced]);

  useEffect(() => {
    if (!user || user.role !== "sales_agent" || !isMobileCallSyncAvailable()) return;
    void ensureBackgroundSync(agentIdOf(user)).then((next) => { if (next) setStatus(next); }).catch((err) => setError(err instanceof Error ? err.message : "Unable to enable background sync."));
    void refresh();
    // Reads local phone state only (no network): shows when the background job last ran.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 15000);
    return () => window.clearInterval(timer);
  }, [user, refresh]);

  if (!user || user.role !== "sales_agent" || !isMobileCallSyncAvailable()) return null;

  const run = async (kind: "folder" | "sync" | "battery") => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "folder") await mobileCallSync.pickRecordingFolder();
      else if (kind === "battery") await mobileCallSync.requestBatteryExemption();
      else setStatus(await mobileCallSync.syncNow());
      await refresh();
    } catch (err) {
      if (!(err instanceof Error && /cancel/i.test(err.message))) setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(null);
    }
  };

  const ready = !!status?.callLogGranted && !!status?.recordingFolderSelected && !!status?.tokenSaved;
  const lastRunText = status?.lastRunMs ? new Date(status.lastRunMs).toLocaleString() : "not yet";
  return (
    <section className="rounded-2xl border border-line bg-panel p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-cobalt/10 p-2.5 text-brand"><Smartphone size={18} /></span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Mobile call sync</p>
            <h2 className="mt-1.5 text-lg font-semibold text-primary">Automatic background sync</h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-secondary">{status?.syncAll ? "Calls on this company phone upload shortly after each call ends, even when the app is closed, and are sent for AI analysis." : "Calls made or received on ELT numbers upload shortly after each call ends, even when the app is closed, and are sent for AI analysis. Other calls never leave your phone."}</p>
          </div>
        </div>
        <ShieldCheck className="shrink-0 text-success" size={20} />
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Row icon={<PhoneCall size={15} />} label="Phone and call log" ready={!!status?.callLogGranted} />
        <Row icon={<FolderOpen size={15} />} label="Recording folder" ready={!!status?.recordingFolderSelected} />
        <Row icon={<ShieldCheck size={15} />} label="Background sync signed in" ready={!!status?.tokenSaved} />
        <Row icon={<BatteryCharging size={15} />} label="Unrestricted battery" ready={!!status?.batteryExempt} />
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button onClick={() => void run("folder")} disabled={busy !== null} className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 text-sm font-semibold text-secondary hover:text-brand disabled:opacity-50">{busy === "folder" ? <Loader2 size={15} className="animate-spin" /> : <FolderOpen size={15} />} {status?.recordingFolderSelected ? "Change recording folder" : "Choose recording folder"}</button>
        {!status?.batteryExempt && <button onClick={() => void run("battery")} disabled={busy !== null} className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 text-sm font-semibold text-secondary hover:text-brand disabled:opacity-50">{busy === "battery" ? <Loader2 size={15} className="animate-spin" /> : <BatteryCharging size={15} />} Open battery settings</button>}
        <button onClick={() => void run("sync")} disabled={busy !== null || !ready} className="inline-flex items-center gap-2 rounded-xl bg-cobalt px-3.5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy === "sync" ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Sync now</button>
      </div>
      {ready && <div className="mt-4 flex items-center gap-2 rounded-xl border border-success/20 bg-success-soft/70 px-3.5 py-2.5 text-xs font-medium text-success"><CheckCircle2 size={15} /> Background sync is active · last run {lastRunText}</div>}
      {status?.lastSummary && <p className="mt-3 text-xs font-medium text-success">{status.lastSummary}</p>}
      {(error || status?.lastError) && <p className="mt-3 whitespace-pre-line rounded-xl border border-warning/20 bg-warning-soft px-3.5 py-2.5 text-xs leading-5 text-warning">{error || status?.lastError}</p>}
    </section>
  );
}

function Row({ icon, label, ready }: { icon: React.ReactNode; label: string; ready: boolean }) {
  return <div className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 ${ready ? "border-success/20 bg-success-soft/60" : "border-line bg-subtle"}`}><span className={ready ? "text-success" : "text-muted"}>{ready ? <CheckCircle2 size={16} /> : icon}</span><p className="text-sm font-semibold text-primary">{label}</p><p className={`ml-auto text-xs ${ready ? "text-success" : "text-muted"}`}>{ready ? "Ready" : "Needed"}</p></div>;
}
