import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BatteryCharging, CheckCircle2, Contact, FolderOpen, Loader2, Mic, PhoneCall, Bell } from "lucide-react";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "../lib/mobileCallSync";

// v2: phones that finished the older setup (no Contacts step) are asked once more.
const DONE_KEY = "salesflow.setup.v2";
const DISCLOSURE_KEY = "salesflow.disclosure.v1";
const PRIVACY_URL = "https://callflow.eltcorporate.com/privacy.html";

function disclosureAgreed() {
  try { return localStorage.getItem(DISCLOSURE_KEY) === "1"; } catch { return false; }
}

function setupAlreadyDone() {
  try { return localStorage.getItem(DONE_KEY) === "1"; } catch { return false; }
}

type StepKey = "microphone" | "callLog" | "contacts" | "notifications" | "folder" | "battery";

/**
 * Shown once, on the first launch of the Android app: every permission in one place, instead of prompts scattered
 * across the app. Android cannot ask at install time, so this is the earliest possible moment.
 */
export function SetupGate({ children }: { children: ReactNode }) {
  const native = isMobileCallSyncAvailable();
  const [done, setDone] = useState(() => !native || setupAlreadyDone());
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [busy, setBusy] = useState<StepKey | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(disclosureAgreed);
  const [attempted, setAttempted] = useState(false); // never trap someone who tapped "Don't allow": they can continue and fix it in Settings

  const refresh = useCallback(async () => {
    try { setStatus(await mobileCallSync.getSetupStatus()); } catch (err) { setError(err instanceof Error ? err.message : "Unable to read permission status."); }
  }, []);

  useEffect(() => { if (!done) void refresh(); }, [done, refresh]);
  if (done) return <>{children}</>;
  if (!agreed) {
    // Shown BEFORE any permission prompt: says exactly what is collected, why, and who sees it.
    return (
      <div className="min-h-screen bg-canvas px-4 py-8 sm:px-6">
        <div className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Before you continue</p>
          <h1 className="mt-2 text-xl font-semibold text-primary">How Callflow uses your phone's calls</h1>
          <p className="mt-2 text-sm leading-6 text-secondary">Callflow is ELT Corporate's sales app for employees. To keep ELT's business call records and recordings in one place, it reads this phone's call log and the call recordings in the folder you choose, and uploads them to ELT's servers.</p>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-secondary">
            <li><strong className="text-primary">What is read:</strong> call log entries (the other number, time, length, direction and saved contact name) and the recording files you choose. For a WhatsApp call to someone saved in your phone, the number saved under that contact's name is looked up too; the rest of your contact list is not used or uploaded. Calls shorter than 10 seconds are ignored.</li>
            <li><strong className="text-primary">Which calls:</strong> calls on ELT numbers and, on a company phone set up by your admin, all calls on this phone.</li>
            <li><strong className="text-primary">Why:</strong> so ELT can review sales calls, analyze them with AI (transcripts and call scores) and measure performance. This happens in the background, even when the app is closed.</li>
            <li><strong className="text-primary">Who sees it:</strong> you and ELT administrators. It is not sold or used for advertising.</li>
            <li><strong className="text-primary">Third parties:</strong> ELT's cloud providers store and process it (database and storage, hosting, and an AI transcription service).</li>
          </ul>
          <p className="mt-4 text-xs leading-5 text-muted">Read the full <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">privacy policy</a>. You can stop the sync at any time by signing out, and you can revoke access in Settings.</p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <button onClick={() => { try { localStorage.setItem(DISCLOSURE_KEY, "1"); } catch { /* ignore */ } setAgreed(true); }} className="flex-1 rounded-xl bg-cobalt px-4 py-3 text-sm font-semibold text-white">I understand and agree</button>
            <button onClick={() => setDone(true)} className="flex-1 rounded-xl border border-line bg-panel px-4 py-3 text-sm font-semibold text-primary">Not now</button>
          </div>
          <p className="mt-2 text-center text-[11px] text-muted">If you choose Not now, calls and recordings will not sync. You will be asked again next time.</p>
        </div>
      </div>
    );
  }

  const run = async (key: StepKey) => {
    setAttempted(true);
    setBusy(key);
    setError(null);
    try {
      if (key === "microphone" || key === "callLog" || key === "contacts" || key === "notifications") setStatus(await mobileCallSync.requestGroup({ group: key }));
      else if (key === "folder") { await mobileCallSync.pickRecordingFolder(); await refresh(); }
      else setStatus(await mobileCallSync.requestBatteryExemption());
    } catch (err) {
      // Cancelling a system dialog is normal; just show the current state.
      await refresh();
      if (err instanceof Error && !/cancel/i.test(err.message)) setError(err.message);
    } finally { setBusy(null); }
  };

  const steps: Array<{ key: StepKey; icon: ReactNode; title: string; text: string; ok: boolean; required: boolean }> = [
    { key: "microphone", icon: <Mic size={18} />, title: "Microphone", text: "To make and receive calls inside the app.", ok: !!status?.micGranted, required: true },
    { key: "callLog", icon: <PhoneCall size={18} />, title: "Phone and call log", text: "To find your calls and know when one ends.", ok: !!status?.callLogGranted, required: true },
    { key: "contacts", icon: <Contact size={18} />, title: "Contacts", text: "So a WhatsApp call to someone saved in your phone shows their number. Only the number saved under that name is used; your contacts are not uploaded.", ok: !!status?.contactsGranted, required: false },
    { key: "notifications", icon: <Bell size={18} />, title: "Notifications", text: "Shows a small message only while a recording uploads.", ok: !!status?.notificationsGranted, required: true },
    { key: "folder", icon: <FolderOpen size={18} />, title: "Call recordings folder", text: "Pick the folder where your phone saves call recordings (Samsung: Recordings > Call).", ok: !!status?.recordingFolderSelected, required: false },
    { key: "battery", icon: <BatteryCharging size={18} />, title: "Run in the background", text: "Open the battery settings and set Callflow to not optimized / unrestricted, so calls sync even when the app is closed. Samsung: Settings > Battery > Background usage limits > Never sleeping apps.", ok: !!status?.batteryExempt, required: false },
  ];
  const requiredReady = steps.filter((step) => step.required).every((step) => step.ok);

  const allowEverything = async () => {
    setAttempted(true);
    setBusy("all");
    setError(null);
    try {
      for (const step of steps) {
        const current = await mobileCallSync.getSetupStatus();
        const already = step.key === "microphone" ? current.micGranted : step.key === "callLog" ? current.callLogGranted : step.key === "contacts" ? current.contactsGranted : step.key === "notifications" ? current.notificationsGranted : step.key === "folder" ? current.recordingFolderSelected : current.batteryExempt;
        if (already) continue;
        try {
          if (step.key === "microphone" || step.key === "callLog" || step.key === "contacts" || step.key === "notifications") await mobileCallSync.requestGroup({ group: step.key });
          else if (step.key === "folder") await mobileCallSync.pickRecordingFolder();
          else await mobileCallSync.requestBatteryExemption();
        } catch { /* user cancelled this one; continue with the rest */ }
      }
    } finally { await refresh(); setBusy(null); }
  };

  const finish = () => { try { localStorage.setItem(DONE_KEY, "1"); } catch { /* ignore */ } setDone(true); };

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Callflow setup</p>
        <h1 className="mt-2 text-xl font-semibold text-primary">Allow everything once</h1>
        <p className="mt-1.5 text-sm leading-6 text-secondary">So business calls and recordings sync automatically in the background, with no more prompts later. Calls on ELT numbers sync; on a company phone enabled by your admin, all calls sync.</p>
        <ul className="mt-5 space-y-3">
          {steps.map((step) => (
            <li key={step.key} className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${step.ok ? "border-success/20 bg-success-soft/60" : "border-line bg-subtle"}`}>
              <span className={`mt-0.5 ${step.ok ? "text-success" : "text-muted"}`}>{step.ok ? <CheckCircle2 size={18} /> : step.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-primary">{step.title}{!step.required && <span className="ml-2 text-[11px] font-medium text-muted">recommended</span>}</p>
                <p className="mt-0.5 text-xs leading-5 text-secondary">{step.text}</p>
              </div>
              {!step.ok && <button onClick={() => void run(step.key)} disabled={busy !== null} className="shrink-0 rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-brand disabled:opacity-50">{busy === step.key ? <Loader2 size={13} className="animate-spin" /> : "Allow"}</button>}
            </li>
          ))}
        </ul>
        {error && <p className="mt-3 rounded-xl border border-warning/20 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">{error}</p>}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <button onClick={() => void allowEverything()} disabled={busy !== null} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-cobalt px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{busy === "all" && <Loader2 size={15} className="animate-spin" />} Allow everything</button>
          <button onClick={finish} disabled={(!requiredReady && !attempted) || busy !== null} className="flex-1 rounded-xl border border-line bg-panel px-4 py-3 text-sm font-semibold text-primary disabled:opacity-40">{requiredReady ? "Continue" : "Continue anyway"}</button>
        </div>
        {!requiredReady && <p className="mt-2 text-center text-[11px] text-muted">{attempted ? "Some permissions are still off. Calls and sync need them: turn them on later in Settings > Apps > Callflow > Permissions." : "Microphone, phone and notifications are needed for calls and sync."}</p>}
      </div>
    </div>
  );
}
