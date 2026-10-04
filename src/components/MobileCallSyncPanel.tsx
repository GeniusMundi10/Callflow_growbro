import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, FolderOpen, Loader2, PhoneCall, RefreshCw, ShieldCheck, Smartphone, UploadCloud } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { chooseMobileRecordingFolder, getMobileSyncStatus, requestMobileCallPermissions, syncMobileCalls, type MobileSyncStatus } from "../lib/mobileCallImport";
import { isMobileCallSyncAvailable } from "../lib/mobileCallSync";

export function MobileCallSyncPanel({ onSynced }: { onSynced?: () => void }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<MobileSyncStatus | null>(null);
  const [busy, setBusy] = useState<"permissions" | "folder" | "sync" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoSyncStarted = useRef(false);

  const refreshStatus = useCallback(async () => {
    if (!isMobileCallSyncAvailable()) return;
    try {
      setStatus(await getMobileSyncStatus());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to check mobile sync status.");
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!status?.callLogGranted || !status.recordingFolderSelected || autoSyncStarted.current) return;
    const lastSync = Number(localStorage.getItem("salesflow.mobile.lastSyncAt") ?? 0);
    if (Date.now() - lastSync < 5 * 60 * 1000) return;
    autoSyncStarted.current = true;
    setBusy("sync");
    setError(null);
    setMessage("Checking your phone calls for new records…");
    void syncMobileCalls((progress) => setMessage(progress), lastSync)
      .then((result) => {
        localStorage.setItem("salesflow.mobile.lastSyncAt", String(Date.now()));
        setMessage(`${result.imported} phone call${result.imported === 1 ? "" : "s"} synced · ${result.recordings} recording${result.recordings === 1 ? "" : "s"} uploaded.`);
        onSynced?.();
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to sync phone calls."))
      .finally(() => setBusy(null));
  }, [onSynced, status?.callLogGranted, status?.recordingFolderSelected]);

  if (!user || user.role !== "sales_agent" || !isMobileCallSyncAvailable()) return null;

  const requestAccess = async () => {
    setBusy("permissions");
    setError(null);
    setMessage(null);
    try {
      await requestMobileCallPermissions();
      await refreshStatus();
      setMessage("Call-log access updated. Choose the phone recording folder to continue.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to request call-log access.");
    } finally {
      setBusy(null);
    }
  };

  const chooseFolder = async () => {
    setBusy("folder");
    setError(null);
    setMessage(null);
    try {
      await chooseMobileRecordingFolder();
      await refreshStatus();
      setMessage("Recording folder saved. You can sync your phone calls now.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save the recording folder.");
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy("sync");
    setError(null);
    setMessage(null);
    try {
      const lastSync = Number(localStorage.getItem("salesflow.mobile.lastSyncAt") ?? 0);
      const result = await syncMobileCalls((progress) => setMessage(progress), lastSync);
      localStorage.setItem("salesflow.mobile.lastSyncAt", String(Date.now()));
      setMessage(`${result.imported} phone call${result.imported === 1 ? "" : "s"} synced · ${result.recordings} recording${result.recordings === 1 ? "" : "s"} uploaded.`);
      onSynced?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sync phone calls.");
    } finally {
      setBusy(null);
    }
  };

  const permissionsReady = status?.callLogGranted === true;
  const folderReady = status?.recordingFolderSelected === true;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-cobalt/10 p-2.5 text-cobalt"><Smartphone size={18} /></span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Mobile call sync</p>
            <h2 className="mt-1.5 text-lg font-semibold text-ink">Bring your phone calls into CallingFlow</h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-slate-500">Allow call-log access, then choose the folder where your phone saves recordings. CallingFlow will tag imported records as Mobile handset.</p>
          </div>
        </div>
        <ShieldCheck className="shrink-0 text-emerald-600" size={20} />
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <StatusRow icon={<PhoneCall size={15} />} label="Phone call details" ready={permissionsReady} />
        <StatusRow icon={<FolderOpen size={15} />} label="Phone recording folder" ready={folderReady} detail={folderReady ? "Folder access saved" : "Choose once on first sync"} />
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {!permissionsReady && <button onClick={() => void requestAccess()} disabled={busy !== null} className="inline-flex items-center gap-2 rounded-xl bg-cobalt px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800 disabled:opacity-50">{busy === "permissions" ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} Grant call access</button>}
        {permissionsReady && <button onClick={() => void chooseFolder()} disabled={busy !== null} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-600 transition hover:border-cobalt/30 hover:text-cobalt disabled:opacity-50">{busy === "folder" ? <Loader2 size={15} className="animate-spin" /> : <FolderOpen size={15} />} {folderReady ? "Change recording folder" : "Choose recording folder"}</button>}
        {permissionsReady && folderReady && <button onClick={() => void sync()} disabled={busy !== null} className="inline-flex items-center gap-2 rounded-xl bg-ink px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800 disabled:opacity-50">{busy === "sync" ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />} {busy === "sync" ? "Syncing…" : "Sync phone calls"}</button>}
        <button onClick={() => void refreshStatus()} disabled={busy !== null} aria-label="Refresh mobile sync status" className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-3 py-2.5 text-slate-500 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={15} /></button>
      </div>
      {message && <p className="mt-3 text-xs font-medium text-emerald-700">{message}</p>}
      {error && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-5 text-red-700">{error}</p>}
      <p className="mt-4 text-[11px] leading-5 text-slate-400">After setup, sync runs automatically when the app opens and can also be started manually. Only files available inside the selected Android folder can be matched and uploaded. Existing browser and server call records are not changed.</p>
    </section>
  );
}

function StatusRow({ icon, label, ready, detail }: { icon: React.ReactNode; label: string; ready: boolean; detail?: string }) {
  return <div className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 ${ready ? "border-emerald-100 bg-emerald-50/60" : "border-slate-200 bg-slate-50"}`}><span className={ready ? "text-emerald-600" : "text-slate-400"}>{ready ? <CheckCircle2 size={16} /> : icon}</span><div><p className="text-sm font-semibold text-ink">{label}</p><p className={`mt-0.5 text-xs ${ready ? "text-emerald-700" : "text-slate-400"}`}>{detail ?? (ready ? "Access granted" : "Access required")}</p></div></div>;
}
