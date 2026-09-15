import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Loader2, Phone, RefreshCw, Search, UserRound } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { fetchClients, fetchRecordings, formatPhone, upsertTelephonyClient, type LiveRecording, type TelephonyClient } from "../../lib/telephony";

function key(value: string | null | undefined) { return (value ?? "").replace(/\D/g, "").replace(/^0+/, "").replace(/^91/, ""); }
function dateLabel(value: string | null) { if (!value) return "—"; return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
type ClientRow = TelephonyClient & { calls: number; lastCall: string | null; latestRecording: LiveRecording | null };

export default function ClientsPage() {
  const [clients, setClients] = useState<TelephonyClient[]>([]);
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [clientRows, recordingRows] = await Promise.all([fetchClients(), fetchRecordings()]);
      setClients(clientRows);
      setRecords(recordingRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load caller directory");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const rows = useMemo<ClientRow[]>(() => {
    const byPhone = new Map<string, ClientRow>();
    clients.forEach((client) => byPhone.set(key(client.phone_number), { ...client, calls: 0, lastCall: null, latestRecording: null }));
    records.forEach((record) => {
      const phoneKey = key(record.caller_number);
      if (!phoneKey) return;
      const current = byPhone.get(phoneKey) ?? {
        id: `caller-${phoneKey}`, phone_number: record.caller_number ?? phoneKey, display_name: record.client_name ?? record.caller_name ?? null,
        name_source: record.client_name ? "manual" : "imported", lookup_status: "not_requested", notes: null,
        created_at: record.created_at ?? new Date().toISOString(), updated_at: record.created_at ?? new Date().toISOString(), calls: 0, lastCall: null, latestRecording: null,
      };
      current.calls += 1;
      if (!current.lastCall || (record.started_at ?? "") > current.lastCall) { current.lastCall = record.started_at; current.latestRecording = record; }
      byPhone.set(phoneKey, current);
    });
    return [...byPhone.values()].sort((a, b) => (b.lastCall ?? "").localeCompare(a.lastCall ?? ""));
  }, [clients, records]);

  const filtered = rows.filter((row) => `${row.phone_number} ${row.display_name ?? ""}`.toLowerCase().includes(query.toLowerCase()));

  const save = async (row: ClientRow) => {
    setSaving(row.phone_number);
    setSaved(null);
    setError(null);
    try {
      const updated = await upsertTelephonyClient({ phone_number: row.phone_number, display_name: drafts[row.phone_number] ?? row.display_name ?? null, notes: row.notes });
      setClients((current) => [...current.filter((client) => key(client.phone_number) !== key(row.phone_number)), updated]);
      setSaved(row.phone_number);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save client name");
    } finally {
      setSaving(null);
    }
  };

  return (
    <DashboardLayout title="Clients & caller identity">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center"><div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search client name or caller number" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" /></div><button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button></div>
      <div className="mt-4 rounded-2xl border border-cobalt/15 bg-cobalt/[0.04] px-4 py-3 text-sm text-slate-600"><span className="font-semibold text-ink">Client identity</span> is separate from call routing. Numbers are captured from CDR; add a name manually or connect an approved lookup provider later.</div>
      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {saved && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">Client name saved.</div>}

      <div className="mt-4 hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block"><table className="w-full text-left text-sm"><thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">Client</th><th className="px-5 py-3">Caller number</th><th className="px-5 py-3">Calls</th><th className="px-5 py-3">Last call</th><th className="px-5 py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-slate-100">{filtered.map((row) => <DesktopClientRow key={row.phone_number} row={row} draft={drafts[row.phone_number] ?? row.display_name ?? ""} setDraft={(value) => setDrafts((current) => ({ ...current, [row.phone_number]: value }))} saving={saving === row.phone_number} saved={saved === row.phone_number} onSave={() => void save(row)} />)}</tbody></table></div>

      <div className="mt-4 space-y-3 md:hidden">{filtered.map((row) => <MobileClientCard key={row.phone_number} row={row} draft={drafts[row.phone_number] ?? row.display_name ?? ""} setDraft={(value) => setDrafts((current) => ({ ...current, [row.phone_number]: value }))} saving={saving === row.phone_number} saved={saved === row.phone_number} onSave={() => void save(row)} />)}</div>
      {!loading && filtered.length === 0 && <p className="mt-6 rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-400">No caller records yet.</p>}
      {loading && <p className="mt-6 rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-400">Loading caller directory…</p>}
    </DashboardLayout>
  );
}

function ClientNameInput({ row, draft, setDraft }: { row: ClientRow; draft: string; setDraft: (value: string) => void }) {
  return <div className="flex min-w-0 items-center gap-3"><div className="rounded-xl bg-cobalt/10 p-2 text-cobalt"><UserRound size={16} /></div><div className="min-w-0 flex-1"><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add client name" className="w-full max-w-full rounded-md border border-transparent bg-transparent px-1 py-1 font-medium text-ink outline-none focus:border-cobalt/30 focus:bg-white" /><p className="truncate px-1 text-xs text-slate-400">{row.display_name ? `${row.name_source} name` : "Name not available from network"}</p></div></div>;
}

function SaveButton({ saving, saved, onSave }: { saving: boolean; saved: boolean; onSave: () => void }) { return <button disabled={saving} onClick={onSave} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{saving ? <Loader2 size={13} className="animate-spin" /> : saved ? <Check size={13} /> : null}{saving ? "Saving…" : saved ? "Saved" : "Save name"}</button>; }

function DesktopClientRow({ row, draft, setDraft, saving, saved, onSave }: { row: ClientRow; draft: string; setDraft: (value: string) => void; saving: boolean; saved: boolean; onSave: () => void }) {
  return <tr className="hover:bg-slate-50"><td className="px-5 py-4"><ClientNameInput row={row} draft={draft} setDraft={setDraft} /></td><td className="px-5 py-4 text-slate-600"><span className="inline-flex items-center gap-1.5"><Phone size={14} />{formatPhone(row.phone_number)}</span></td><td className="px-5 py-4 text-slate-600">{row.calls}</td><td className="px-5 py-4 text-slate-500">{dateLabel(row.lastCall)}</td><td className="px-5 py-4 text-right"><SaveButton saving={saving} saved={saved} onSave={onSave} /></td></tr>;
}

function MobileClientCard({ row, draft, setDraft, saving, saved, onSave }: { row: ClientRow; draft: string; setDraft: (value: string) => void; saving: boolean; saved: boolean; onSave: () => void }) {
  return <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><ClientNameInput row={row} draft={draft} setDraft={setDraft} /><div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3"><div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Caller number</p><p className="mt-1 inline-flex items-center gap-1.5 text-sm text-slate-700"><Phone size={14} />{formatPhone(row.phone_number)}</p></div><div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Calls</p><p className="mt-1 text-sm font-semibold text-slate-700">{row.calls}</p></div></div><div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3"><p className="text-xs text-slate-500">Last call: {dateLabel(row.lastCall)}</p><SaveButton saving={saving} saved={saved} onSave={onSave} /></div></article>;
}
