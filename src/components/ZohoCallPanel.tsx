import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, ExternalLink, Link2, Loader2, RefreshCw, Save } from "lucide-react";
import { formatDuration, formatPhone } from "../lib/telephony";
import {
  linkZohoRecord,
  parseZohoRecordInput,
  requestZohoResync,
  saveZohoCallNotes,
  zohoCallUrl,
  zohoRecordUrl,
  type ZohoCallSync,
  type ZohoModule,
  type ZohoSyncStatus,
} from "../lib/zohoSync";

const STATUS: Record<ZohoSyncStatus, { label: string; tone: string }> = {
  synced: { label: "In Zoho", tone: "bg-emerald-50 text-emerald-700" },
  pending: { label: "Queued", tone: "bg-slate-100 text-slate-600" },
  no_match: { label: "No CRM match", tone: "bg-amber-50 text-amber-700" },
  failed: { label: "Sync failed", tone: "bg-red-50 text-red-600" },
  skipped: { label: "Skipped", tone: "bg-slate-100 text-slate-500" },
  disabled: { label: "Sync off", tone: "bg-slate-100 text-slate-500" },
};

const MATCH_LABEL: Record<string, string> = {
  dial_intent: "Zoho click-to-call",
  phone_search: "Phone number lookup",
  manual: "Linked manually",
  created_lead: "New lead created",
  none: "Not matched",
};

export function ZohoStatusBadge({ sync }: { sync: ZohoCallSync | null | undefined }) {
  if (!sync) return null;
  const status = STATUS[sync.sync_status] ?? STATUS.pending;
  const queued = sync.needs_sync && sync.sync_status !== "failed";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${status.tone}`} title={sync.last_error ?? undefined}>
      <ZohoGlyph /> {status.label}{queued && sync.sync_status === "synced" ? " · updating" : ""}
    </span>
  );
}

function ZohoGlyph() {
  return <span aria-hidden className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[4px] bg-orange-500 text-[8px] font-bold leading-none text-white">Z</span>;
}

function dateTime(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function ZohoCallPanel({ sync, onChanged }: { sync: ZohoCallSync; onChanged?: () => void }) {
  const [notes, setNotes] = useState(sync.call_notes ?? "");
  const [linkInput, setLinkInput] = useState("");
  const [linkModule, setLinkModule] = useState<ZohoModule>("Leads");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (key: string, action: () => Promise<unknown>, success: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await action();
      setMessage({ ok: true, text: success });
      onChanged?.();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "Something went wrong" });
    } finally {
      setBusy(null);
    }
  };

  const recordUrl = zohoRecordUrl(sync.zoho_module, sync.zoho_record_id);
  const callUrl = zohoCallUrl(sync.zoho_call_id);
  const smartdial = (sync.smartdial_matches ?? []).filter((match) => match.source === "smartdial");
  const callflowInZoho = (sync.smartdial_matches ?? []).filter((match) => match.source === "callflow");

  const submitLink = () => {
    const parsed = parseZohoRecordInput(linkInput, linkModule);
    if (!parsed) {
      setMessage({ ok: false, text: "Paste a Zoho Lead/Contact/Account URL or a numeric record id." });
      return;
    }
    void run("link", () => linkZohoRecord(sync.call_key, parsed.module, parsed.id), `Linked to ${parsed.module} ${parsed.id}. It will be pushed to Zoho within a minute.`);
  };

  return (
    <div className="rounded-2xl border border-orange-100 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-ink"><ZohoGlyph /> Zoho CRM (CallFlow integration)</p>
          <p className="mt-0.5 text-xs text-slate-400">Separate from SmartDial — tagged with CallFlow Call ID <code className="rounded bg-slate-100 px-1">{sync.call_key}</code></p>
        </div>
        <ZohoStatusBadge sync={sync} />
      </div>

      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Field label="CRM record">
          {recordUrl ? <a href={recordUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-cobalt hover:underline">{sync.zoho_record_name ?? sync.zoho_record_id} <ExternalLink size={12} /></a> : <span className="italic text-slate-400">Not linked</span>}
          {sync.zoho_module && <span className="block text-xs text-slate-400">{sync.zoho_module} · {MATCH_LABEL[sync.match_source ?? "none"] ?? sync.match_source}</span>}
        </Field>
        <Field label="Zoho call">
          {callUrl ? <a href={callUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-cobalt hover:underline">Open call <ExternalLink size={12} /></a> : <span className="italic text-slate-400">Not created yet</span>}
          <span className="block text-xs text-slate-400">Last push {dateTime(sync.last_synced_at)}</span>
        </Field>
        <Field label="Numbers">
          <span className="text-slate-700">{formatPhone(sync.caller_number)} → {formatPhone(sync.receiver_number)}</span>
          <span className="block text-xs text-slate-400">{sync.direction ?? "—"} · {sync.disposition ?? sync.call_status ?? "—"} · {formatDuration(sync.billable_seconds)}</span>
        </Field>
        <Field label="Recording in Zoho">
          {sync.recording_url ? <a href={sync.recording_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-cobalt hover:underline">CallFlow recording <ExternalLink size={12} /></a> : <span className="italic text-slate-400">{sync.recording_id ? "Link pending" : "No recording"}</span>}
          <span className="block text-xs text-slate-400">{sync.ai_summary ? "AI summary included" : "No AI summary yet"}</span>
        </Field>
      </dl>

      {sync.last_error && sync.sync_status !== "synced" && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {sync.last_error}</p>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <label className="text-xs font-semibold uppercase tracking-wide text-slate-400" htmlFor={`notes-${sync.call_key}`}>Call notes (synced to Zoho)</label>
          <textarea id={`notes-${sync.call_key}`} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} rows={3} placeholder="What was discussed, next step…" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm outline-none focus:border-cobalt focus:bg-white" />
          <div className="mt-2 flex flex-wrap gap-2">
            <button disabled={busy !== null || notes === (sync.call_notes ?? "")} onClick={() => void run("notes", () => saveZohoCallNotes(sync.call_key, notes), "Notes saved. Zoho will be updated within a minute.")} className="inline-flex items-center gap-1.5 rounded-xl bg-ink px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">{busy === "notes" ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save notes</button>
            <button disabled={busy !== null} onClick={() => void run("resync", () => requestZohoResync(sync.call_key), "Queued for re-sync.")} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">{busy === "resync" ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Re-sync now</button>
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{sync.zoho_record_id ? "Change CRM record" : "Link to a CRM record"}</p>
          <div className="mt-1.5 flex gap-2">
            <select aria-label="Zoho module" value={linkModule} onChange={(event) => setLinkModule(event.target.value as ZohoModule)} className="rounded-xl border border-slate-200 bg-white px-2 text-sm">
              <option>Leads</option><option>Contacts</option><option>Accounts</option><option>Deals</option>
            </select>
            <input value={linkInput} onChange={(event) => setLinkInput(event.target.value)} placeholder="Paste Zoho record URL or ID" className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm outline-none focus:border-cobalt focus:bg-white" />
            <button disabled={busy !== null || !linkInput.trim()} onClick={submitLink} className="inline-flex items-center gap-1.5 rounded-xl border border-cobalt/30 bg-cobalt/5 px-3 py-2 text-xs font-semibold text-cobalt disabled:opacity-40">{busy === "link" ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Link</button>
          </div>
        </div>
      </div>

      {message && <p className={`mt-3 text-xs font-medium ${message.ok ? "text-emerald-700" : "text-red-600"}`}>{message.text}</p>}

      <div className="mt-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Same number in Zoho (±24 h) — SmartDial vs CallFlow</p>
        {!sync.smartdial_checked_at && <p className="mt-2 text-xs italic text-slate-400">Compared after the call is pushed to Zoho.</p>}
        {sync.smartdial_checked_at && (sync.smartdial_matches ?? []).length === 0 && <p className="mt-2 text-xs italic text-slate-400">No other calls for this number in Zoho.</p>}
        {(sync.smartdial_matches ?? []).length > 0 && (
          <div className="mt-2 overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-400"><tr><th className="px-3 py-2 font-semibold">Logged by</th><th className="px-3 py-2 font-semibold">Subject</th><th className="px-3 py-2 font-semibold">When</th><th className="px-3 py-2 font-semibold">Duration</th><th className="px-3 py-2 font-semibold">Recording</th><th className="px-3 py-2 font-semibold">Owner</th></tr></thead>
              <tbody>
                {(sync.smartdial_matches ?? []).map((match) => (
                  <tr key={match.id} className={`border-t border-slate-100 ${match.id === sync.zoho_call_id ? "bg-emerald-50/50" : ""}`}>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 font-semibold ${match.source === "smartdial" ? "bg-sky-50 text-sky-700" : "bg-orange-50 text-orange-700"}`}>{match.source === "smartdial" ? "SmartDial" : match.id === sync.zoho_call_id ? "CallFlow (this call)" : "CallFlow"}</span></td>
                    <td className="max-w-[260px] truncate px-3 py-2"><a href={zohoCallUrl(match.id) ?? undefined} target="_blank" rel="noreferrer" className="text-slate-700 hover:text-cobalt hover:underline">{match.subject ?? match.type}</a></td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{dateTime(match.start)}</td>
                    <td className="px-3 py-2 text-slate-500">{formatDuration(match.duration_seconds)}</td>
                    <td className="px-3 py-2">{match.has_recording ? <CheckCircle2 size={14} className="text-emerald-600" /> : <Clock3 size={14} className="text-slate-300" />}</td>
                    <td className="px-3 py-2 text-slate-500">{match.owner ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">{smartdial.length} SmartDial · {callflowInZoho.length} CallFlow · checked {dateTime(sync.smartdial_checked_at)}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3"><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt><dd className="mt-1">{children}</dd></div>;
}
