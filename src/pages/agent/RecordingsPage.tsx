import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Headphones, Loader2, RefreshCw, Search } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { callerInitials, callerLabel, cleanCallerName, createSignedRecordingUrl, fetchRecordings, formatDuration, formatPhone, mergeHistoricalRows, type LiveRecording } from "../../lib/telephony";

function dayLabel(value: string | null) {
  if (!value) return "Earlier";
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(date);
}

function dateLabel(value: string | null) {
  if (!value) return "Unknown time";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function avatarTone(value: string | null | undefined) {
  const tones = ["bg-cobalt text-white", "bg-emerald-500 text-white", "bg-violet-500 text-white", "bg-amber-400 text-white", "bg-rose-500 text-white"];
  const hash = Array.from(value ?? "?").reduce((total, character) => total + character.charCodeAt(0), 0);
  return tones[hash % tones.length];
}

export default function RecordingsPage() {
  const { user } = useAuth();
  const [records, setRecords] = useState<LiveRecording[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const refreshInFlight = useRef(false);
  const hasLoaded = useRef(false);

  const load = useCallback(async () => {
    if (!user) return;
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    if (!hasLoaded.current) setLoading(true);
    setError(null);
    try {
      const nextRecords = (await fetchRecordings()).filter((record) => record.agent_name === user.name && record.upload_status === "uploaded");
      setRecords((current) => mergeHistoricalRows(current, nextRecords));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load your recordings");
    } finally {
      hasLoaded.current = true;
      setLoading(false);
      setRefreshing(false);
      refreshInFlight.current = false;
    }
  }, [user]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [load]);

  const filtered = useMemo(() => records.filter((record) => [record.caller_number, record.caller_name, record.client_name, record.called_did, record.source_name, record.filename].join(" ").toLowerCase().includes(query.toLowerCase())), [records, query]);
  const grouped = useMemo(() => {
    const groups = new Map<string, LiveRecording[]>();
    filtered.forEach((record) => {
      const key = dayLabel(record.started_at ?? record.created_at);
      groups.set(key, [...(groups.get(key) ?? []), record]);
    });
    return Array.from(groups.entries());
  }, [filtered]);

  const toggle = async (record: LiveRecording) => {
    if (openId === record.id) {
      setOpenId(null);
      return;
    }
    setOpenId(record.id);
    if (urls[record.id]) return;
    setLoadingId(record.id);
    setError(null);
    try {
      const url = await createSignedRecordingUrl(record.storage_path);
      setUrls((current) => ({ ...current, [record.id]: url }));
    } catch (err) {
      setOpenId(null);
      setError(err instanceof Error ? err.message : "Unable to prepare the recording");
    } finally {
      setLoadingId(null);
    }
  };

  return <DashboardLayout title="My recordings">
    <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-sm text-slate-500">Your answered-call recordings in one place.</p><p className="mt-1 text-xs text-slate-400">Caller, route, talk time, and playback.</p></div><button onClick={() => void load()} className="mt-3 inline-flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 sm:mt-0"><RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> Refresh</button></div>
    <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"><div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search caller, website number or source" className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-cobalt focus:bg-white focus:ring-2 focus:ring-cobalt/10" /></div></div>
    {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    <div className="mt-5 flex items-center justify-between"><p className="text-sm font-medium text-slate-600">{filtered.length} {filtered.length === 1 ? "recording" : "recordings"}</p><p className="hidden text-xs text-slate-400 sm:block">Answered calls only</p></div>
    {loading && <div className="mt-3 rounded-2xl border border-slate-200 bg-white py-16 text-center text-sm text-slate-400">Loading recordings…</div>}
    {!loading && filtered.length === 0 && <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white py-16 text-center"><Headphones size={25} className="mx-auto text-slate-300" /><p className="mt-3 text-sm font-semibold text-slate-600">No recordings found</p><p className="mt-1 text-xs text-slate-400">Answered-call recordings will appear here.</p></div>}
    {!loading && grouped.map(([group, groupRecords]) => <section key={group} className="mt-6"><div className="mb-2 flex items-center gap-3"><span className="text-xs font-bold uppercase tracking-[0.14em] text-slate-400">{group}</span><div className="h-px flex-1 bg-slate-200" /></div><div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">{groupRecords.map((record, index) => <RecordingCard key={record.id} record={record} first={index === 0} expanded={openId === record.id} url={urls[record.id]} loading={loadingId === record.id} onToggle={() => void toggle(record)} />)}</div></section>)}
  </DashboardLayout>;
}

function RecordingCard({ record, first, expanded, url, loading, onToggle }: { record: LiveRecording; first: boolean; expanded: boolean; url?: string; loading: boolean; onToggle: () => void }) {
  const name = cleanCallerName(record.client_name) ?? cleanCallerName(record.caller_name);
  const number = formatPhone(record.caller_number);
  const identity = callerLabel(name, record.caller_number);
  return <div className={`${!first ? "border-t border-slate-100" : ""} transition-colors hover:bg-slate-50/70 ${expanded ? "bg-cobalt/[0.025]" : ""}`}><div className="flex gap-3 px-4 py-3 sm:gap-4 sm:px-5 sm:py-3.5"><div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold shadow-sm ${avatarTone(record.caller_number)}`}>{callerInitials(name, record.caller_number)}</div><div className="min-w-0 flex-1"><div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><p className="truncate text-[15px] font-semibold text-ink">{identity}</p>{name && <p className="mt-0.5 text-sm text-slate-500">{number}</p>}</div><span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700"><CheckCircle2 size={13} /> Answered</span></div><div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400"><span className="font-medium text-slate-600">{formatPhone(record.called_did)}</span><span>{record.source_name ?? "Direct line"}</span><span>{dateLabel(record.started_at ?? record.created_at)}</span></div><div className="mt-2.5 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-4 text-xs"><span><span className="text-slate-400">Talk time </span><strong className="font-semibold text-slate-700">{formatDuration(record.billable_seconds)}</strong></span><span className="inline-flex items-center gap-1.5 text-cobalt"><Headphones size={13} /> Recording ready</span></div><button disabled={loading} onClick={onToggle} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${expanded ? "bg-cobalt text-white" : "bg-ink text-white hover:bg-navy-800"} disabled:cursor-not-allowed disabled:opacity-50`}>{loading ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{loading ? "Loading" : expanded ? "Hide recording" : "Listen"}{expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button></div></div></div>{expanded && url && <div className="border-t border-cobalt/10 bg-cobalt/[0.025] px-4 pb-5 pt-4 sm:px-5"><div className="rounded-2xl border border-cobalt/15 bg-white p-4"><div className="mb-3 flex items-center gap-3"><span className="rounded-xl bg-cobalt/10 p-2 text-cobalt"><Headphones size={16} /></span><div><p className="text-sm font-semibold text-ink">Call recording</p><p className="text-xs text-slate-400">{number} · {formatDuration(record.billable_seconds)} talk time</p></div></div><audio className="h-10 w-full" controls autoPlay preload="metadata" src={url} /></div></div>}</div>;
}
