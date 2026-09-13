import { useCallback, useEffect, useMemo, useState } from "react";
import { Headphones, RefreshCw, Search } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createSignedRecordingUrl, fetchRecordings, formatDuration, formatPhone, type LiveRecording } from "../../lib/telephony";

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
  const [playing, setPlaying] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRecords(await fetchRecordings());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load call recordings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const agents = useMemo(() => Array.from(new Set(records.map((r) => r.agent_name).filter(Boolean))) as string[], [records]);
  const filtered = useMemo(() => records.filter((record) => {
    const haystack = [record.filename, record.caller_number, record.called_did, record.source_name, record.agent_name].join(" ").toLowerCase();
    return (!query || haystack.includes(query.toLowerCase())) && (agent === "all" || record.agent_name === agent);
  }), [records, query, agent]);

  const play = async (record: LiveRecording) => {
    setPlaying(record.id);
    try {
      const url = await createSignedRecordingUrl(record.storage_path);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create a private playback URL");
    } finally {
      setPlaying(null);
    }
  };

  return (
    <DashboardLayout title="Call details & recordings">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search caller, DID, source, agent" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" />
        </div>
        <select value={agent} onChange={(e) => setAgent(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
          <option value="all">All sales agents</option>
          {agents.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <button onClick={() => void load()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>
      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">Agent</th><th className="px-5 py-3">Caller</th><th className="px-5 py-3">DID / source</th><th className="px-5 py-3">Duration</th><th className="px-5 py-3">Recorded</th><th className="px-5 py-3">Action</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((record) => <tr key={record.id} className="hover:bg-slate-50">
              <td className="px-5 py-4"><p className="font-medium text-ink">{record.agent_name ?? "Unassigned"}</p><p className="text-xs text-slate-400">{dateLabel(record.started_at)}</p></td>
              <td className="px-5 py-4 text-slate-600">{formatPhone(record.caller_number)}</td>
              <td className="px-5 py-4"><p className="text-slate-600">{formatPhone(record.called_did)}</p><p className="text-xs text-slate-400">{record.source_name ?? "Unknown source"}</p></td>
              <td className="px-5 py-4 text-slate-500">{formatDuration(record.duration_seconds)}</td>
              <td className="px-5 py-4"><span className={`rounded-full px-2 py-1 text-xs ${record.upload_status === "uploaded" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{record.upload_status}</span></td>
              <td className="px-5 py-4"><button disabled={record.upload_status !== "uploaded" || playing === record.id} onClick={() => void play(record)} className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><Headphones size={13} />{playing === record.id ? "Opening…" : "Play"}</button></td>
            </tr>)}
            {!loading && filtered.length === 0 && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">No live recording rows match these filters.</td></tr>}
            {loading && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">Loading live call data…</td></tr>}
          </tbody>
        </table>
      </div>
    </DashboardLayout>
  );
}
