import { useState } from "react";
import { ExternalLink, Phone, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useWebCall } from "../context/WebCallContext";
import {
  clearPendingZohoDial,
  readPendingZohoDial,
  registerZohoDialIntent,
  zohoRecordUrl,
  type PendingZohoDial,
} from "../lib/zohoSync";

/**
 * Shown when an agent arrives from the "Call via CallFlow" button in Zoho CRM.
 * Registers a dial intent (so the call is logged against that exact Zoho
 * record) and dials through the browser phone. SmartDial is not involved.
 */
export function ZohoDialBanner() {
  const { user } = useAuth();
  const { state, dial } = useWebCall();
  const [pending, setPending] = useState<PendingZohoDial | null>(() => readPendingZohoDial());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!pending || !user) return null;
  const ready = state === "registered";

  const dismiss = () => {
    clearPendingZohoDial();
    setPending(null);
  };

  const call = async () => {
    setBusy(true);
    setNote(null);
    // In parallel with the dial, not before it: the sync worker accepts an intent created up to 60 s after the call starts.
    const intent = registerZohoDialIntent(user.name, pending.phone, pending.module, pending.recordId, pending.name).catch((error: unknown) => {
      setNote(`The call will still be placed, but it will be matched to Zoho by phone number (${error instanceof Error ? error.message : "link failed"}).`);
    });
    await Promise.all([dial(pending.phone), intent]);
    clearPendingZohoDial();
    setPending(null);
    setBusy(false);
  };

  const recordUrl = zohoRecordUrl(pending.module, pending.recordId);
  const singular = pending.module.replace(/s$/, "");

  return (
    <section className="mb-5 rounded-2xl border border-warning/20 bg-warning-soft/70 p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-warning">Call from Zoho CRM</p>
          <p className="mt-1 truncate text-base font-semibold text-primary">
            {pending.name ?? `${singular} ${pending.recordId}`} · {pending.phone}
          </p>
          <p className="mt-0.5 text-xs text-secondary">
            This call will be logged on the Zoho {singular.toLowerCase()} as a CallFlow call.
            {recordUrl && <> <a href={recordUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-warning hover:underline">Open record <ExternalLink size={11} /></a></>}
          </p>
          {!ready && <p className="mt-1 text-xs font-medium text-warning">Waiting for the browser phone to be ready — turn on Web pickup if it stays offline.</p>}
          {note && <p className="mt-1 text-xs text-warning">{note}</p>}
        </div>
        <div className="flex shrink-0 gap-2">
          <button onClick={dismiss} className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-panel px-3 py-2 text-sm font-medium text-secondary hover:bg-subtle"><X size={14} /> Dismiss</button>
          <button disabled={!ready || busy} onClick={() => void call()} className="inline-flex items-center gap-2 rounded-xl bg-cobalt px-4 py-2 text-sm font-semibold text-white hover:bg-cobalt-dark disabled:cursor-not-allowed disabled:opacity-40"><Phone size={15} /> {busy ? "Calling…" : "Call now"}</button>
        </div>
      </div>
    </section>
  );
}
