import { useCallback, useEffect, useRef, useState } from "react";
import { BatteryCharging, CheckCircle, CloudArrowUp, FolderOpen, ShieldCheck } from "@phosphor-icons/react";
import { useAuth } from "../context/AuthContext";
import { agentIdOf, ensureBackgroundSync } from "../lib/mobileBackground";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "../lib/mobileCallSync";
import { Button, MonoLabel } from "../ledger/ui";

// Android-only section of the Calling desk (docs/04-call-sync-lifecycle.md). The native worker reports setup state and its last run,
// not a per-call queue, so the Queued/Uploading/Uploaded counters and rows are not shown (nothing real to drive them).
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

  return <SyncView status={status} busy={busy} error={error} onRun={(kind) => void run(kind)} />;
}

export function SyncView({ status, busy, error, onRun }: { status: SetupStatus | null; busy: "folder" | "sync" | "battery" | null; error: string | null; onRun: (kind: "folder" | "sync" | "battery") => void }) {
  const checks = [
    { label: "Call log", ok: !!status?.callLogGranted },
    { label: "Folder", ok: !!status?.recordingFolderSelected },
    { label: "Sign-in", ok: !!status?.tokenSaved },
    { label: "Battery", ok: !!status?.batteryExempt },
  ];
  const okCount = checks.filter((c) => c.ok).length;
  const ready = !!status?.callLogGranted && !!status?.recordingFolderSelected && !!status?.tokenSaved;
  const lastRunText = status?.lastRunMs ? new Date(status.lastRunMs).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "not yet";
  const message = error || status?.lastError;
  const btn = { flex: 1, height: 46, borderRadius: 12, fontSize: 14, gap: 8 } as const;

  return <section style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 6 }}>
    <div className="lg-sec-head">
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}><MonoLabel style={{ fontSize: 10.5, letterSpacing: ".1em" }}>Mobile call sync</MonoLabel><span style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>Automatic background sync</span></div>
      <span style={{ flex: "none", width: 36, height: 36, border: "1px solid var(--border)", borderRadius: 10, display: "grid", placeItems: "center" }}><ShieldCheck size={19} color="var(--l-success)" /></span>
    </div>
    <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--l-muted)" }}>{status?.syncAll ? "Calls on this company phone upload shortly after each call ends, even when the app is closed, and are sent for AI analysis." : "Calls made or received on ELT numbers upload shortly after each call ends, even when the app is closed, and are sent for AI analysis. Other calls never leave your phone."}</p>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: 10, fontSize: 13 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500, flex: "none", whiteSpace: "nowrap" }}><CheckCircle size={17} weight={okCount === 4 ? "fill" : "regular"} color={okCount === 4 ? "var(--l-success)" : "var(--l-faint)"} />{okCount === 4 ? "All 4 checks ready" : `${okCount} of 4 checks ready`}</span>
      <span style={{ fontSize: 12, color: "var(--l-faint)", textAlign: "right", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{okCount === 4 ? checks.map((c) => c.label).join(" · ") : `Needed: ${checks.filter((c) => !c.ok).map((c) => c.label).join(" · ")}`}</span>
    </div>
    <div style={{ display: "flex", gap: 10 }}>
      <Button variant="outline" onClick={() => onRun("folder")} disabled={busy !== null} style={{ ...btn, background: "var(--surface)", fontWeight: 500 }}><FolderOpen size={18} />{status?.recordingFolderSelected ? "Change folder" : "Choose folder"}</Button>
      <Button variant="accent" onClick={() => onRun("sync")} disabled={busy !== null || !ready} style={btn}><CloudArrowUp size={18} />{busy === "sync" ? "Syncing…" : "Sync now"}</Button>
    </div>
    {!status?.batteryExempt && <Button variant="outline" onClick={() => onRun("battery")} disabled={busy !== null} style={{ ...btn, flex: "none", background: "var(--surface)", fontWeight: 500 }}><BatteryCharging size={18} />Open battery settings</Button>}
    {ready && <div style={{ marginTop: 4 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9, paddingBottom: 10, borderBottom: "1px solid var(--rule)", fontSize: 13, fontWeight: 600 }}>
        <span className="lg-livedot" style={busy === "sync" ? { ["--dot" as string]: "var(--sync-amber)" } : undefined} />{busy === "sync" ? "Syncing now" : "Background sync is active"}
        <span style={{ marginLeft: "auto", fontWeight: 400, fontSize: 12, color: "var(--l-faint)" }}>last run {lastRunText}</span>
      </div>
      {status?.lastSummary && <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--l-faint)" }}>{status.lastSummary}</p>}
    </div>}
    {message && <p role="alert" style={{ margin: 0, whiteSpace: "pre-line", padding: "9px 12px", borderRadius: 8, background: "var(--sync-red-bg)", color: "var(--sync-red)", fontSize: 12, lineHeight: 1.5 }}>{message}</p>}
  </section>;
}
