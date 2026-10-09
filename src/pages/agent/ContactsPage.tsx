import { useCallback, useEffect, useMemo, useState } from "react";
import { History, Phone, RefreshCw, Search, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { DashboardLayout } from "../../components/DashboardLayout";
import { useAuth } from "../../context/AuthContext";
import { useWebCall } from "../../context/WebCallContext";
import { callerInitials, callerLabel, fetchCalls, type LiveCall } from "../../lib/telephony";
import { buildAgentContacts } from "../../lib/contacts";

export default function ContactsPage() {
  const { user } = useAuth();
  const { setDestination } = useWebCall();
  const navigate = useNavigate();
  const [calls, setCalls] = useState<LiveCall[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try { setCalls(await fetchCalls(user.name)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load contacts."); }
    finally { setLoading(false); }
  }, [user]);
  useEffect(() => { void load(); }, [load]);
  const contacts = useMemo(() => buildAgentContacts(calls, user?.name ?? ""), [calls, user]);
  const filtered = contacts.filter((contact) => `${contact.name ?? ""} ${contact.phone}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <DashboardLayout title="Contacts">
    <div className="flex items-center justify-between gap-3"><p className="text-xs text-slate-500">Customers from your browser and mobile call history.</p><button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 disabled:opacity-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""} />Refresh</button></div>
    <div className="relative mt-4"><Search size={15} className="absolute left-3 top-3 text-slate-400" /><input aria-label="Search contacts" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or number" className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/10" /></div>
    {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</p>}
    <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {filtered.map((contact) => <article key={contact.phone} className="flex items-center gap-3 border-b border-slate-100 p-4 last:border-0 sm:px-5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cobalt/10 text-xs font-semibold text-cobalt">{callerInitials(contact.name, contact.phone)}</div>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-ink">{callerLabel(contact.name, contact.phone)}</p>{contact.name && <p className="mt-0.5 text-xs text-slate-500">{contact.phone}</p>}<p className="mt-1 text-[11px] text-slate-400">{contact.calls} calls · {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(contact.lastCall))}</p></div>
        <div className="flex shrink-0 gap-2"><Link aria-label={`View history for ${callerLabel(contact.name, contact.phone)}`} title="Call history & insights" to={`/agent/calls?contact=${encodeURIComponent(contact.phone)}`} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"><History size={16} /></Link><button title="Open in dialer" aria-label={`Open ${contact.phone} in dialer`} onClick={() => { setDestination(contact.phone); navigate("/agent"); }} className="rounded-lg bg-cobalt/10 p-2 text-cobalt hover:bg-cobalt/20"><Phone size={16} /></button></div>
      </article>)}
      {loading && !contacts.length && <p className="p-10 text-center text-xs text-slate-400">Loading contacts…</p>}
      {!loading && !filtered.length && <div className="p-10 text-center"><UserRound className="mx-auto text-slate-300" size={24} /><p className="mt-2 text-sm text-slate-500">{query ? "No matching contacts." : "Your customer contacts will appear after your first call."}</p></div>}
    </div>
  </DashboardLayout>;
}
