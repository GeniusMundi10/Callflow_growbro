import { useMemo, useState } from "react";
import { History, Phone, RefreshCw, Search, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useDialDestination } from "../../context/WebCallContext";
import { callerInitials, callerLabel } from "../../lib/telephony";
import { useCalls } from "../../lib/queries";
import { buildAgentContacts } from "../../lib/contacts";
import { dateFormat } from "../../lib/telephony";

export default function ContactsPage() {
  const { user } = useAuth();
  const { setDestination } = useDialDestination();
  const navigate = useNavigate();
  const callsQuery = useCalls(user?.name);
  const [query, setQuery] = useState("");
  const loading = callsQuery.isFetching;
  const error = callsQuery.error ? callsQuery.error.message || "Unable to load contacts." : null;
  const load = () => callsQuery.refetch();
  const contacts = useMemo(() => buildAgentContacts(callsQuery.data ?? [], user?.name ?? ""), [callsQuery.data, user]);
  const filtered = contacts.filter((contact) => `${contact.name ?? ""} ${contact.phone}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="flex items-center justify-between gap-3"><p className="text-xs text-secondary">Customers from your browser and mobile call history.</p><button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs font-medium text-secondary disabled:opacity-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""} />Refresh</button></div>
    <div className="relative mt-4"><Search size={15} className="absolute left-3 top-3 text-muted" /><input aria-label="Search contacts" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or number" className="w-full rounded-xl border border-line bg-panel py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-cobalt/10" /></div>
    {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-xs text-danger">{error}</p>}
    <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-panel">
      {filtered.map((contact) => <article key={contact.phone} className="call-row flex items-center gap-3 border-b border-soft p-4 transition-colors last:border-0 sm:px-5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cobalt/10 text-xs font-semibold text-brand">{callerInitials(contact.name, contact.phone)}</div>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-primary">{callerLabel(contact.name, contact.phone)}</p>{contact.name && <p className="mt-0.5 text-xs text-secondary">{contact.phone}</p>}<p className="mt-1 text-[11px] text-muted">{contact.calls} calls · {dateFormat.format(new Date(contact.lastCall))}</p></div>
        <div className="flex shrink-0 gap-2"><Link aria-label={`View history for ${callerLabel(contact.name, contact.phone)}`} title="Call history & insights" to={`/agent/calls?contact=${encodeURIComponent(contact.phone)}`} className="rounded-lg border border-line p-2 text-secondary hover:bg-subtle"><History size={16} /></Link><button title="Open in dialer" aria-label={`Open ${contact.phone} in dialer`} onClick={() => { setDestination(contact.phone); navigate("/agent"); }} className="rounded-lg bg-cobalt/10 p-2 text-brand hover:bg-cobalt/20"><Phone size={16} /></button></div>
      </article>)}
      {loading && !contacts.length && <p className="p-10 text-center text-xs text-muted">Loading contacts…</p>}
      {!loading && !filtered.length && <div className="p-10 text-center"><UserRound className="mx-auto text-faint" size={24} /><p className="mt-2 text-sm text-secondary">{query ? "No matching contacts." : "Your customer contacts will appear after your first call."}</p></div>}
    </div>
  </>;
}
