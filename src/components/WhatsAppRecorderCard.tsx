import { useCallback, useEffect, useState } from "react";
import { CheckCircle, WhatsappLogo } from "@phosphor-icons/react";
import { mobileCallSync, type RecorderStatus } from "../lib/mobileCallSync";
import { Button, MonoLabel } from "../ledger/ui";

// WhatsApp call recorder (embedded CallVault, android/recorder). Recordings land in the synced folder and upload like any other call.
// Setup is one-time: pair Wireless debugging, turn on USB debugging too (keeps recording alive when Wi-Fi changes), then "Start recorder".
export function WhatsAppRecorderCard({ onPickFolder }: { onPickFolder: () => void }) {
  const [status, setStatus] = useState<RecorderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try { setStatus(await mobileCallSync.getRecorderStatus()); } catch { /* old APK without the recorder: card stays hidden */ }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  if (!status) return null;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); await refresh(); } catch (err) { setError(err instanceof Error ? err.message : "Action failed."); } finally { setBusy(false); }
  };

  let step: { text: string; button?: string; run?: () => void };
  if (!status.supported) step = { text: "WhatsApp recording needs Android 11 or newer." };
  else if (!status.folderWritable) step = { text: "Choose the recording folder again so the recorder can save into it.", button: "Choose folder", run: onPickFolder };
  else if (!status.paired) step = { text: "Settings → Developer options → Wireless debugging → Pair device with pairing code. Then type the code into the notification that appears.", button: "Start pairing", run: () => void act(() => mobileCallSync.startRecorderPairing()) };
  else if (!status.usbDebugging) step = { text: "Also turn on USB debugging (Developer options). No cable needed. It keeps recording alive when Wi-Fi or mobile data changes." };
  else if (!status.ready) step = { text: "Almost there. Start the recorder.", button: "Start recorder", run: () => void act(() => mobileCallSync.ensureRecorder()) };
  else step = { text: "Ready. WhatsApp calls are recorded and upload automatically." };

  return <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <MonoLabel style={{ fontSize: 10.5, letterSpacing: ".1em" }}>WhatsApp calls</MonoLabel>
      {status.ready && <CheckCircle size={16} weight="fill" color="var(--l-success)" />}
    </div>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 14px", background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: 10, fontSize: 13, lineHeight: 1.5 }}>
      <span style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><WhatsappLogo size={18} style={{ flex: "none", marginTop: 2 }} />{step.text}</span>
      {step.button && <Button variant="accent" onClick={step.run} disabled={busy} style={{ flex: "none", height: 38, borderRadius: 10, fontSize: 13 }}>{busy ? "Working…" : step.button}</Button>}
    </div>
    {!status.ready && status.paired && <button type="button" onClick={() => { if (log !== null) setLog(null); else void mobileCallSync.getRecorderLog().then((r) => setLog(r.log || "The log is empty.")).catch(() => setLog("Could not read the log.")); }} style={{ alignSelf: "flex-start", font: "inherit", fontSize: 12, color: "var(--accent-text)", background: "none", border: 0, padding: 0, textDecoration: "underline" }}>{log === null ? "Not working? Show recorder log" : "Hide log"}</button>}
    {log !== null && <pre style={{ margin: 0, maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 10.5, lineHeight: 1.4, padding: 10, borderRadius: 8, background: "var(--surface)", border: "1px solid var(--hairline)" }}>{log}</pre>}
    {error && <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--sync-red)" }}>{error}</p>}
  </section>;
}
