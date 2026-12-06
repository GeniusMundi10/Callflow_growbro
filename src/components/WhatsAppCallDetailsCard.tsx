import { useCallback, useEffect, useState } from "react";
import { ChatCircleDots } from "@phosphor-icons/react";
import { mobileCallSync } from "../lib/mobileCallSync";
import { Button, MonoLabel } from "../ledger/ui";

// Optional: with Notification access, the phone reads WhatsApp's own call notification (who it is, incoming or outgoing) to put the
// direction and the number of an unsaved contact on a recorded WhatsApp call. Hidden on APKs that do not report it (older builds).
export function WhatsAppCallDetailsCard() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { const s = await mobileCallSync.getSetupStatus(); setOn(s.whatsappAccess === undefined ? null : s.whatsappAccess); } catch { /* old APK */ }
  }, []);
  useEffect(() => {
    void refresh();
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  if (on === null) return null;
  const enable = async () => {
    setBusy(true);
    try { await mobileCallSync.openNotificationAccess(); await refresh(); } catch { /* the user left the settings screen */ } finally { setBusy(false); }
  };
  return <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
    <MonoLabel style={{ fontSize: 10.5, letterSpacing: ".1em" }}>WhatsApp call details</MonoLabel>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 14px", background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: 10, fontSize: 13, lineHeight: 1.5 }}>
      <span style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><ChatCircleDots size={18} style={{ flex: "none", marginTop: 2 }} />{on ? "On. Callflow reads only WhatsApp's call notification to note who called and whether it was incoming or outgoing." : "Optional: turn on Notification access so WhatsApp calls show incoming or outgoing and the number of people not saved in your contacts. Only WhatsApp's call notification is read, and it stays on this phone."}</span>
      {!on && <Button variant="accent" onClick={() => void enable()} disabled={busy} style={{ flex: "none", height: 38, borderRadius: 10, fontSize: 13 }}>{busy ? "Opening…" : "Turn on"}</Button>}
    </div>
  </section>;
}
