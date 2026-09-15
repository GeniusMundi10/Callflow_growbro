import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Headphones, Loader2, RefreshCw, Search, Volume2 } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createSignedRecordingUrl, fetchRecordings, formatBytes, formatDuration, formatPhone, readWavDuration, type LiveRecording } from "../../lib/telephony";

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function CallLogsPage() {
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [query, setQuery] = useState("");
  const [agent, setAgent] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [audioLoading, setAudioLoading] = useState<string | null>(null);
  const [detectedDurations, setDetectedDurations] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setRecords(await fetchRecordings()); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load call recordings"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const agents = useMemo(() => Array.from(new Set(records.map((r) => r.agent_name).filter(Boolean))) as string[], [records]);
  const filtered = useMemo(() => records.filter((record) => {
    const haystack = [record.filename, record.caller_number, record.client_name, record.called_did, record.source_name, record.agent_name].join(" ").toLowerCase();
    return (!query || haystack.includes(query.toLowerCase())) && (agent === "all" || record.agent_name === agent);
  }), [records, query, agent]);

  const togglePlayer = async (record: LiveRecording) => {
    if (expandedId === record.id) { setExpandedId(null); return; }
    setExpandedId(record.id);
    if (audioUrls[record.id]) return;
    setAudioLoading(record.id); setError(null);
    try {
      const url = await createSignedRecordingUrl(record.storage_path);
      setAudioUrls((current) => ({ ...current, [record.id]: url }));
    } catch (err) {
      setExpandedId(null);
      setError(err instanceof Error ? err.message : "Unable to prepare the private recording player");
    } finally { setAudioLoading(null); }
  };

  return <DashboardLayout title="Call details & recordings">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search caller, DID, source, agent" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" /></div>
      <select value={agent} onChange={(e) => setAgent(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="all">All sales agents</option>{agents.map((name) => <option key={name} value={name}>{name}</option>)}</select>
      <button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
    </div>
    <div className="mt-4 flex items-center justify-between text-xs text-slate-400"><span>{filtered.length} call record{filtered.length === 1 ? "" : "s"}</span><span className="inline-flex items-center gap-1"><Volume2 size={13} /> Click a row to listen inline</span></div>
    {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm"><thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">Agent / time</th><th className="px-5 py-3">Caller</th><th className="px-5 py-3">DID / source</th><th className="px-5 py-3">Duration</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Recording</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {filtered.map((record) => {
            const duration = detectedDurations[record.id] ?? record.duration_seconds;
            const isOpen = expandedId === record.id;
            return <Fragment key={record.id}>
              <tr className={`transition-colors ${isOpen ? "bg-cobalt/[0.03]" : "hover:bg-slate-50"}`}>
                <td className="px-5 py-4"><p className="font-medium text-ink">{record.agent_name ?? "Unassigned"}</p><p className="text-xs text-slate-400">{dateLabel(record.started_at)}</p></td>
                <td className="px-5 py-4"><p className="font-medium text-ink">{record.client_name ?? "Unknown client"}</p><p className="text-xs text-slate-500">{formatPhone(record.caller_number)}</p></td>
                <td className="px-5 py-4"><p className="text-slate-600">{formatPhone(record.called_did)}</p><p className="text-xs text-slate-400">{record.source_name ?? "Unknown source"}</p></td>
                <td className="px-5 py-4"><p className="text-slate-600">{formatDuration(duration)}</p>{record.duration_seconds === null && duration !== null && <p className="text-[10px] text-emerald-600">detected from audio</p>}</td>
                <td className="px-5 py-4"><span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700"><Check size={12} /> {record.call_status ?? record.disposition ?? record.upload_status}</span></td>
                <td className="px-5 py-4 text-right"><button disabled={record.upload_status !== "uploaded" || audioLoading === record.id} onClick={() => void togglePlayer(record)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${isOpen ? "bg-cobalt text-white" : "bg-ink text-white hover:bg-navy-800"} disabled:cursor-not-allowed disabled:opacity-40`}>{audioLoading === record.id ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{audioLoading === record.id ? "Preparing…" : isOpen ? "Hide player" : "Listen"}{isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button></td>
              </tr>
              {isOpen && <tr key={`${record.id}-player`} className="bg-cobalt/[0.03]"><td colSpan={6} className="px-5 pb-5 pt-0"><div className="rounded-2xl border border-cobalt/15 bg-white p-4 shadow-sm"><div className="flex flex-col gap-3 lg:flex-row lg:items-center"><div className="flex min-w-0 flex-1 items-center gap-3"><div className="rounded-xl bg-cobalt/10 p-2.5 text-cobalt"><Headphones size={17} /></div><div className="min-w-0"><p className="truncate text-sm font-semibold text-ink">Recording · {record.agent_name ?? "Unassigned"}</p><p className="text-xs text-slate-400">{formatBytes(record.size_bytes)} · private Supabase storage · link expires in 15 minutes</p></div></div>{audioUrls[record.id] ? <audio className="h-10 w-full max-w-xl" controls autoPlay preload="metadata" src={audioUrls[record.id]} onLoadedMetadata={(event) => { const seconds = readWavDuration(event); if (seconds !== null) setDetectedDurations((current) => ({ ...current, [record.id]: seconds })); }} /> : <div className="text-xs text-slate-400">Preparing secure player…</div>}</div></div></td></tr>}
            </Fragment>;
          })}
          {!loading && filtered.length === 0 && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">No live recording rows match these filters.</td></tr>}
          {loading && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">Loading live call data…</td></tr>}
        </tbody>
      </table>
    </div>
  </DashboardLayout>;
}
