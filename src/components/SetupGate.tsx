import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BatteryCharging, CheckCircle2, Contact, FolderOpen, Loader2, Mic, PhoneCall, Bell } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiUrl } from "../lib/apiUrl";
import { agentIdOf, ensureBackgroundSync, fetchCallPolicy, hasAgreed, recordAgreement, type CallPolicy } from "../lib/mobileBackground";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus } from "../lib/mobileCallSync";

// v2: phones that finished the older setup (no Contacts step) are asked once more.
const DONE_KEY = "callflow.setup.v2";

function setupAlreadyDone() {
  try { return localStorage.getItem(DONE_KEY) === "1"; } catch { return false; }
}

type StepKey = "microphone" | "callLog" | "contacts" | "notifications" | "folder" | "battery";

/**
 * For a salesperson on the Android app, after sign-in: first what their company collects (asked again whenever that
 * widens), then, once, every permission in one place. It lies over the app, never over the sign-in page.
 */
export function SetupGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const agentId = isMobileCallSyncAvailable() ? agentIdOf(user) : "";
  const [asked, setAsked] = useState<{ agentId: string; policy: CallPolicy; agreed: boolean } | null>(null);
  const [notNow, setNotNow] = useState("");
  const [done, setDone] = useState(setupAlreadyDone);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [busy, setBusy] = useState<StepKey | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false); // never trap someone who tapped "Don't allow": they can continue and fix it in Settings

  const refresh = useCallback(async () => {
    try { setStatus(await mobileCallSync.getSetupStatus()); } catch (err) { setError(err instanceof Error ? err.message : "Unable to read permission status."); }
  }, []);

  useEffect(() => { if (agentId && !done) void refresh(); }, [agentId, done, refresh]);

  // Read the company's setting at sign-in and every time the app comes back, so a wider setting is put to the agent.
  useEffect(() => {
    if (!agentId) return;
    let live = true;
    const check = async () => {
      const policy = await fetchCallPolicy();
      if (!live || !policy) return;
      const agreed = hasAgreed(agentId, policy);
      setAsked({ agentId, policy, agreed });
      // Not agreed: stops the phone's sync until they do. Agreed: switches it on if the connection dropped the first time.
      await ensureBackgroundSync(agentId).catch(() => undefined);
    };
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => { live = false; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("online", onVisible); };
  }, [agentId]);

  const current = asked && asked.agentId === agentId ? asked : null;
  const over = (screen: ReactNode) => <>{children}<div className="fixed inset-0 z-[1000] overflow-y-auto bg-canvas">{screen}</div></>;
  if (!current || notNow === agentId) return <>{children}</>;
  if (!current.agreed) {
    const { company, allCalls } = current.policy;
    const agree = () => {
      recordAgreement(agentId, current.policy);
      setAsked({ ...current, agreed: true });
      void ensureBackgroundSync(agentId, true).catch(() => undefined);
    };
    // Shown BEFORE any permission prompt: says exactly what is collected, why, and who sees it.
    return over(
      <div className="min-h-screen px-4 py-8 sm:px-6">
        <div className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Before you continue</p>
          <h1 className="mt-2 text-xl font-semibold text-primary">How {company} uses your phone's calls</h1>
          <p className="mt-2 text-sm leading-6 text-secondary">Callflow is {company}'s sales app. It reads this phone's call log and the call recordings in the folder you choose, and sends the calls described below, with their recordings, to <strong className="text-primary">{company}</strong>.</p>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-secondary">
            <li><strong className="text-primary">What is read:</strong> call log entries (the other number, time, length, direction and saved contact name) and the recording files you choose. For a WhatsApp call to someone saved in your phone, the number saved under that contact's name is looked up too; the rest of your contact list is not used or uploaded. Calls shorter than 10 seconds are ignored.</li>
            <li><strong className="text-primary">Which calls:</strong> {allCalls
              ? `every call on this phone, with its recording if there is one, including personal calls, because ${company} syncs every call from this phone. Only contacts you mark as personal are left out: their calls never leave your phone.`
              : `only calls with ${company}'s own business numbers, with their recordings. All other calls stay on your phone. If ${company} later starts syncing every call, you will be asked again first.`}</li>
            <li><strong className="text-primary">Why:</strong> so {company} can keep business call records, review sales calls, analyze them with AI (transcripts and call scores) and measure performance. This happens in the background, even when the app is closed.</li>
            <li><strong className="text-primary">Who sees it:</strong> you, and the people at {company} who manage you or your account (managers, administrators and owners). Colleagues who handle the same customer may see that customer's calls. It is not sold or used for advertising.</li>
            <li><strong className="text-primary">Third parties:</strong> GrowBro runs Callflow for {company}, using providers for database and file storage, hosting, speech-to-text (ElevenLabs) and AI analysis of the transcripts (OpenAI).</li>
          </ul>
          <p className="mt-4 text-xs leading-5 text-muted">Read the full <a href={apiUrl("/privacy.html")} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">privacy policy</a>. You can stop the sync at any time by signing out, and you can revoke access in Settings.</p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <button onClick={agree} className="flex-1 rounded-xl bg-cobalt px-4 py-3 text-sm font-semibold text-white">I understand and agree</button>
            <button onClick={() => setNotNow(agentId)} className="flex-1 rounded-xl border border-line bg-panel px-4 py-3 text-sm font-semibold text-primary">Not now</button>
          </div>
          <p className="mt-2 text-center text-[11px] text-muted">If you choose Not now, calls and recordings will not sync. You will be asked again next time.</p>
        </div>
      </div>,
    );
  }
  if (done) return <>{children}</>;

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

  return over(
    <div className="min-h-screen px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Callflow setup</p>
        <h1 className="mt-2 text-xl font-semibold text-primary">Allow everything once</h1>
        <p className="mt-1.5 text-sm leading-6 text-secondary">So business calls and recordings sync automatically in the background, with no more prompts later. {current.policy.allCalls ? `Every call on this phone syncs to ${current.policy.company}, except your personal contacts.` : `Only calls on ${current.policy.company}'s own numbers sync.`}</p>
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
    </div>,
  );
}
