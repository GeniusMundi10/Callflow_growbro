import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Headphones, Loader2, RefreshCw, Search } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createSignedRecordingUrl, fetchRecordings, formatDuration, formatPhone, mergeHistoricalRows, readWavDuration, type LiveRecording } from "../../lib/telephony";

export default function MyCallsPage() {
  const { user } = useAuth();
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [audioLoading, setAudioLoading] = useState<string | null>(null);
  const [durations, setDurations] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true); setError(null);
    try {
      const nextRecords = (await fetchRecordings()).filter((record) => record.agent_name === user.name);
      setRecords((current) => mergeHistoricalRows(current, nextRecords));
    }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load your calls"); }
    finally { setLoading(false); }
  }, [user]);
  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => records.filter((record) => [record.caller_number, record.called_did, record.source_name, record.filename].join(" ").toLowerCase().includes(query.toLowerCase())), [records, query]);
  const togglePlayer = async (record: LiveRecording) => {
    if (expandedId === record.id) { setExpandedId(null); return; }
    setExpandedId(record.id);
    if (audioUrls[record.id]) return;
    setAudioLoading(record.id); setError(null);
    try { const url = await createSignedRecordingUrl(record.storage_path); setAudioUrls((current) => ({ ...current, [record.id]: url })); }
    catch (err) { setExpandedId(null); setError(err instanceof Error ? err.message : "Unable to prepare secure playback"); }
    finally { setAudioLoading(null); }
  };

  return <DashboardLayout title="My call logs">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center"><div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search caller, website number or source" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" /></div><button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button></div>
    {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    <div className="mt-4 flex items-center justify-between text-xs text-slate-400"><span>{filtered.length} call record{filtered.length === 1 ? "" : "s"}</span><span>Historical agent ownership preserved</span></div>
    <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">Caller</th><th className="px-5 py-3">Website number / source</th><th className="px-5 py-3">Duration</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Recording</th></tr></thead><tbody className="divide-y divide-slate-100">{filtered.map((record) => { const open = expandedId === record.id; const duration = durations[record.id] ?? record.duration_seconds; return <tr key={record.id} className={open ? "bg-cobalt/[0.03]" : "hover:bg-slate-50"}><td className="px-5 py-4"><p className="font-medium text-ink">{formatPhone(record.caller_number)}</p><p className="text-xs text-slate-400">Inbound · {record.started_at ? new Date(record.started_at).toLocaleString("en-IN") : "Time unavailable"}</p></td><td className="px-5 py-4"><p className="text-slate-600">{formatPhone(record.called_did)}</p><p className="text-xs text-slate-400">{record.source_name ?? "Unknown source"}</p></td><td className="px-5 py-4 text-slate-600">{formatDuration(duration)}</td><td className="px-5 py-4"><span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700"><Check size={12} /> {record.upload_status}</span></td><td className="px-5 py-4 text-right"><button disabled={record.upload_status !== "uploaded" || audioLoading === record.id} onClick={() => void togglePlayer(record)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white ${open ? "bg-cobalt" : "bg-ink"} disabled:opacity-40`}>{audioLoading === record.id ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{audioLoading === record.id ? "Preparing…" : open ? "Hide" : "Listen"}{open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button></td></tr>; })}{!loading && filtered.length === 0 && <tr><td colSpan={5} className="px-5 py-12 text-center text-sm text-slate-400">No live call records match your search.</td></tr>}{loading && <tr><td colSpan={5} className="px-5 py-12 text-center text-sm text-slate-400">Loading your calls…</td></tr>}</tbody></table></div>
    {expandedId && audioUrls[expandedId] && <div className="mt-3 rounded-2xl border border-cobalt/15 bg-cobalt/[0.03] p-4"><audio className="w-full" controls autoPlay src={audioUrls[expandedId]} onLoadedMetadata={(event) => { const seconds = readWavDuration(event); if (seconds !== null) setDurations((current) => ({ ...current, [expandedId]: seconds })); }} /></div>}
  </DashboardLayout>;
}
