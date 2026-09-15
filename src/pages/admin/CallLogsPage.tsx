import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Headphones,
  Loader2,
  PhoneCall,
  PhoneMissed,
  RefreshCw,
  Search,
} from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import {
  createSignedRecordingUrl,
  fetchCalls,
  formatDuration,
  formatPhone,
  type LiveCall,
} from "../../lib/telephony";

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function answered(call: LiveCall) {
  return (call.disposition ?? "").toUpperCase() === "ANSWERED";
}

export default function CallLogsPage() {
  const [calls, setCalls] = useState<LiveCall[]>([]);
  const [query, setQuery] = useState("");
  const [agent, setAgent] = useState("all");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [audioLoading, setAudioLoading] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCalls(await fetchCalls());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load call history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const agents = useMemo(() => Array.from(new Set(calls.map((call) => call.agent_name).filter(Boolean))) as string[], [calls]);
  const filtered = useMemo(() => calls.filter((call) => {
    const haystack = [call.caller_number, call.client_name, call.did_e164, call.source_name, call.agent_name, call.disposition].join(" ").toLowerCase();
    const matchesStatus = status === "all" || (status === "answered" ? answered(call) : !answered(call));
    return (!query || haystack.includes(query.toLowerCase())) && (agent === "all" || call.agent_name === agent) && matchesStatus;
  }), [calls, query, agent, status]);

  const answeredCount = calls.filter(answered).length;
  const missedCount = calls.length - answeredCount;
  const totalTalkTime = calls.reduce((sum, call) => sum + (call.billable_seconds ?? 0), 0);

  const togglePlayer = async (call: LiveCall) => {
    const recording = call.recording;
    if (!recording || !answered(call) || recording.upload_status !== "uploaded") return;
    if (expandedId === call.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(call.id);
    if (audioUrls[call.id]) return;
    setAudioLoading(call.id);
    setError(null);
    try {
      const url = await createSignedRecordingUrl(recording.storage_path);
      setAudioUrls((current) => ({ ...current, [call.id]: url }));
    } catch (err) {
      setExpandedId(null);
      setError(err instanceof Error ? err.message : "Unable to prepare the recording");
    } finally {
      setAudioLoading(null);
    }
  };

  return (
    <DashboardLayout title="Call history">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-slate-500">Every inbound call, with the details your team needs to follow up.</p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="Total calls" value={calls.length} icon={<PhoneCall size={17} />} />
        <SummaryCard label="Answered" value={answeredCount} icon={<CheckCircle2 size={17} />} tone="green" />
        <SummaryCard label="Missed" value={missedCount} icon={<PhoneMissed size={17} />} tone="red" />
        <SummaryCard label="Talk time" value={formatDuration(totalTalkTime)} icon={<Clock3 size={17} />} />
      </div>

      <div className="mt-6 flex flex-col gap-3 xl:flex-row xl:items-center">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search caller, number, source or agent" className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-cobalt focus:ring-2 focus:ring-cobalt/10" />
        </div>
        <div className="flex gap-2 overflow-x-auto">
          <FilterSelect value={status} onChange={setStatus} ariaLabel="Call status">
            <option value="all">All calls</option>
            <option value="answered">Answered</option>
            <option value="missed">Missed</option>
          </FilterSelect>
          <FilterSelect value={agent} onChange={setAgent} ariaLabel="Sales agent">
            <option value="all">All agents</option>
            {agents.map((name) => <option key={name} value={name}>{name}</option>)}
          </FilterSelect>
          <button onClick={() => void load()} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50">
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
        <span>{filtered.length} {filtered.length === 1 ? "call" : "calls"}</span>
        <span className="hidden sm:inline">Recordings are available for answered calls only</span>
      </div>

      <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
              <tr><th className="px-5 py-3.5">Caller</th><th className="px-5 py-3.5">Route</th><th className="px-5 py-3.5">Agent</th><th className="px-5 py-3.5">Time</th><th className="px-5 py-3.5">Duration</th><th className="px-5 py-3.5">Status</th><th className="px-5 py-3.5 text-right">Recording</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((call) => {
                const isAnswered = answered(call);
                const recordingReady = isAnswered && call.recording?.upload_status === "uploaded";
                const isOpen = expandedId === call.id;
                return (
                  <Fragment key={call.id}>
                    <tr className={`transition-colors ${isOpen ? "bg-cobalt/[0.03]" : "hover:bg-slate-50/80"}`}>
                      <td className="px-5 py-4"><p className="font-semibold text-ink">{call.client_name ?? "Unknown caller"}</p><p className="mt-0.5 text-xs text-slate-500">{formatPhone(call.caller_number)}</p></td>
                      <td className="px-5 py-4"><p className="font-medium text-slate-700">{formatPhone(call.did_e164 ?? call.called_number)}</p><p className="mt-0.5 text-xs text-slate-400">{call.source_name ?? "Unassigned source"}</p></td>
                      <td className="px-5 py-4"><p className="font-medium text-slate-700">{call.agent_name ?? "Unassigned"}</p><p className="mt-0.5 text-xs text-slate-400">{formatPhone(call.agent_number)}</p></td>
                      <td className="px-5 py-4 whitespace-nowrap text-slate-600">{dateLabel(call.started_at)}</td>
                      <td className="px-5 py-4"><p className="font-medium text-slate-700">{formatDuration(call.duration_seconds)}</p><p className="mt-0.5 text-xs text-slate-400">{isAnswered ? `${formatDuration(call.billable_seconds)} talk` : "No answer"}</p></td>
                      <td className="px-5 py-4"><StatusBadge answered={isAnswered} /></td>
                      <td className="px-5 py-4 text-right">
                        {recordingReady ? <button disabled={audioLoading === call.id} onClick={() => void togglePlayer(call)} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${isOpen ? "bg-cobalt text-white" : "bg-ink text-white hover:bg-navy-800"} disabled:cursor-not-allowed disabled:opacity-50`}>{audioLoading === call.id ? <Loader2 size={13} className="animate-spin" /> : <Headphones size={13} />}{audioLoading === call.id ? "Loading" : isOpen ? "Hide" : "Listen"}{isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button> : <span className="text-xs text-slate-300">—</span>}
                      </td>
                    </tr>
                    {isOpen && audioUrls[call.id] && <tr className="bg-cobalt/[0.03]"><td colSpan={7} className="px-5 pb-5 pt-0"><div className="rounded-2xl border border-cobalt/15 bg-white p-4 shadow-sm"><div className="flex flex-col gap-3 md:flex-row md:items-center"><div className="flex min-w-0 flex-1 items-center gap-3"><div className="rounded-xl bg-cobalt/10 p-2.5 text-cobalt"><Headphones size={17} /></div><div className="min-w-0"><p className="truncate text-sm font-semibold text-ink">Call recording</p><p className="text-xs text-slate-400">{formatPhone(call.caller_number)} · {formatDuration(call.billable_seconds)} talk time</p></div></div><audio className="h-10 w-full md:max-w-xl" controls autoPlay preload="metadata" src={audioUrls[call.id]} /></div></div></td></tr>}
                  </Fragment>
                );
              })}
              {!loading && filtered.length === 0 && <tr><td colSpan={7} className="px-5 py-16 text-center"><div className="mx-auto flex max-w-xs flex-col items-center"><PhoneCall size={24} className="text-slate-300" /><p className="mt-3 text-sm font-medium text-slate-600">No calls found</p><p className="mt-1 text-xs text-slate-400">Try changing your filters or search.</p></div></td></tr>}
              {loading && <tr><td colSpan={7} className="px-5 py-16 text-center text-sm text-slate-400">Loading call history…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </DashboardLayout>
  );
}

function SummaryCard({ label, value, icon, tone = "blue" }: { label: string; value: string | number; icon: React.ReactNode; tone?: "blue" | "green" | "red" }) {
  const colors = { blue: "bg-cobalt/10 text-cobalt", green: "bg-emerald-50 text-emerald-600", red: "bg-red-50 text-red-500" };
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-medium text-slate-500">{label}</span><span className={`rounded-xl p-2 ${colors[tone]}`}>{icon}</span></div><p className="mt-3 text-2xl font-semibold tracking-tight text-ink">{value}</p></div>;
}

function FilterSelect({ value, onChange, ariaLabel, children }: { value: string; onChange: (value: string) => void; ariaLabel: string; children: React.ReactNode }) {
  return <select aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-600 outline-none focus:border-cobalt">{children}</select>;
}

function StatusBadge({ answered: isAnswered }: { answered: boolean }) {
  return isAnswered ? <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700"><CheckCircle2 size={13} /> Answered</span> : <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-600"><PhoneMissed size={13} /> Missed</span>;
}

void Clock3;
