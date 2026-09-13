import { useCallback, useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, Headphones, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { createSignedRecordingUrl, fetchRecordings, formatBytes, formatDuration, formatPhone, readWavDuration, type LiveRecording } from "../../lib/telephony";

export default function RecordingsPage() {
  const { user } = useAuth();
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [durations, setDurations] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true); setError(null);
    try { setRecords((await fetchRecordings()).filter((record) => record.agent_name === user.name)); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to load recordings"); }
    finally { setLoading(false); }
  }, [user]);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (record: LiveRecording) => {
    if (openId === record.id) { setOpenId(null); return; }
    setOpenId(record.id);
    if (urls[record.id]) return;
    setLoadingId(record.id); setError(null);
    try { const url = await createSignedRecordingUrl(record.storage_path); setUrls((current) => ({ ...current, [record.id]: url })); }
    catch (err) { setOpenId(null); setError(err instanceof Error ? err.message : "Unable to prepare private playback"); }
    finally { setLoadingId(null); }
  };

  return <DashboardLayout title="My recordings"><div className="flex items-center justify-between"><div><p className="text-sm text-slate-500">Private recordings assigned to {user?.name}.</p><p className="mt-1 text-xs text-slate-400">Ownership follows the route active when the call happened.</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button></div>{error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}<div className="mt-5 space-y-3">{records.map((record) => { const open = openId === record.id; const duration = durations[record.id] ?? record.duration_seconds; return <div key={record.id} className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div className="flex min-w-0 items-center gap-3"><div className="rounded-xl bg-cobalt/10 p-2.5 text-cobalt"><Headphones size={16} /></div><div className="min-w-0"><p className="font-semibold text-ink">{formatPhone(record.caller_number)}</p><p className="truncate text-xs text-slate-400">{formatPhone(record.called_did)} · {record.source_name ?? "Unknown source"} · {formatBytes(record.size_bytes)} · {formatDuration(duration)}</p></div></div><div className="flex items-center gap-3"><span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700"><Check size={12} /> uploaded</span><button onClick={() => void toggle(record)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white ${open ? "bg-cobalt" : "bg-ink"}`}>{loadingId === record.id ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{loadingId === record.id ? "Preparing…" : open ? "Hide" : "Listen"}{open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button></div></div>{open && urls[record.id] && <div className="mt-4 rounded-xl bg-slate-50 p-3"><audio className="w-full" controls autoPlay src={urls[record.id]} onLoadedMetadata={(event) => { const seconds = readWavDuration(event); if (seconds !== null) setDurations((current) => ({ ...current, [record.id]: seconds })); }} /></div>}</div>; })}{!loading && records.length === 0 && <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-14 text-center text-sm text-slate-400">No live recordings assigned to you yet.</div>}{loading && <div className="rounded-2xl border border-slate-200 bg-white py-14 text-center text-sm text-slate-400">Loading your recordings…</div>}</div></DashboardLayout>;
}
