import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, ChevronDown, ChevronUp, Copy, History, Loader2, RefreshCw, Settings2, Users } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout";
import { ZohoCallPanel, ZohoStatusBadge } from "../../components/ZohoCallPanel";
import { formatDuration, formatPhone } from "../../lib/telephony";
import {
  backfillZohoCalls,
  fetchZohoCalls,
  fetchZohoSettings,
  fetchZohoSyncLog,
  fetchZohoUserMap,
  fetchZohoUsers,
  saveZohoUserMap,
  updateZohoSettings,
  type ZohoCallSync,
  type ZohoSettings,
  type ZohoSyncLog,
  type ZohoUser,
  type ZohoUserMap,
} from "../../lib/zohoSync";

type Tab = "calls" | "agents" | "settings" | "log";

interface Health {
  zoho_oauth_configured?: boolean;
  recording_links_configured?: boolean;
  supabase_configured?: boolean;
}

function dateTime(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

const APP_URL = typeof window !== "undefined" ? window.location.origin : "https://grow-brow-calling-flow.vercel.app";

export default function ZohoSyncPage() {
  const [tab, setTab] = useState<Tab>("calls");
  const [calls, setCalls] = useState<ZohoCallSync[]>([]);
  const [settings, setSettings] = useState<ZohoSettings | null>(null);
  const [userMap, setUserMap] = useState<ZohoUserMap[]>([]);
  const [zohoUsers, setZohoUsers] = useState<ZohoUser[]>([]);
  const [log, setLog] = useState<ZohoSyncLog[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [status, setStatus] = useState("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextCalls, nextSettings, nextMap, nextUsers, nextLog] = await Promise.all([
        fetchZohoCalls(),
        fetchZohoSettings(),
        fetchZohoUserMap(),
        fetchZohoUsers(),
        fetchZohoSyncLog(),
      ]);
      setCalls(nextCalls);
      setSettings(nextSettings);
      setUserMap(nextMap);
      setZohoUsers(nextUsers);
      setLog(nextLog);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load Zoho sync data. Has the callflow_zoho migration been applied?");
    } finally {
      setLoading(false);
    }
    try {
      const response = await fetch("/api/zoho/health");
      setHealth(response.ok ? await response.json() : null);
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { void fetchZohoCalls().then(setCalls).catch(() => undefined); }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  const counts = useMemo(() => {
    const by = (value: string) => calls.filter((call) => call.sync_status === value).length;
    const compared = calls.filter((call) => call.smartdial_checked_at);
    return {
      synced: by("synced"),
      pending: calls.filter((call) => call.sync_status === "pending" || (call.needs_sync && call.sync_status !== "failed")).length,
      noMatch: by("no_match"),
      failed: by("failed"),
      smartdialOverlap: compared.filter((call) => (call.smartdial_matches ?? []).some((match) => match.source === "smartdial")).length,
      compared: compared.length,
    };
  }, [calls]);

  const filtered = useMemo(() => calls.filter((call) => status === "all" || call.sync_status === status), [calls, status]);

  return (
    <DashboardLayout title="Zoho CRM">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-slate-500">CallFlow → Zoho CRM call sync, running alongside SmartDial.</p>
          <p className="mt-1 text-xs text-slate-400">Every CallFlow call becomes a Zoho Call tagged “[CallFlow]”. SmartDial’s own calls are left untouched, so both can be compared on the same record.</p>
        </div>
        <button onClick={() => void load()} className="inline-flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Pushed to Zoho" value={counts.synced} tone="text-emerald-600" />
        <Stat label="Queued" value={counts.pending} />
        <Stat label="No CRM match" value={counts.noMatch} tone="text-amber-600" />
        <Stat label="Failed" value={counts.failed} tone="text-red-600" />
        <Stat label="Also in SmartDial" value={`${counts.smartdialOverlap}/${counts.compared}`} hint="Pushed calls whose number also has a SmartDial call within 24 h" />
      </div>

      <HealthStrip health={health} settings={settings} />

      <div className="mt-5 flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 text-sm">
        {([
          ["calls", "Calls", <History key="c" size={14} />],
          ["agents", "Agents ↔ Zoho users", <Users key="a" size={14} />],
          ["settings", "Settings & setup", <Settings2 key="s" size={14} />],
          ["log", "Activity log", <CheckCircle2 key="l" size={14} />],
        ] as const).map(([key, label, icon]) => (
          <button key={key} onClick={() => setTab(key)} className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 font-semibold transition ${tab === key ? "bg-white text-ink shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{icon}{label}</button>
        ))}
      </div>

      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {tab === "calls" && (
        <section className="mt-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-600">{filtered.length} calls</p>
            <select aria-label="Sync status" value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
              <option value="all">All statuses</option><option value="synced">In Zoho</option><option value="pending">Queued</option><option value="no_match">No CRM match</option><option value="failed">Failed</option><option value="skipped">Skipped</option>
            </select>
          </div>
          {!loading && filtered.length === 0 && <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-14 text-center text-sm text-slate-500">No CallFlow calls have been queued yet. New calls appear here automatically; use <strong>Settings → Queue today’s calls</strong> to push calls made earlier today.</div>}
          <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {filtered.map((call, index) => (
              <Fragment key={call.call_key}>
                <button onClick={() => setExpanded(expanded === call.call_key ? null : call.call_key)} className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50/70 ${index ? "border-t border-slate-100" : ""}`}>
                  {call.direction === "outbound" ? <ArrowUpRight size={16} className="shrink-0 text-cobalt" /> : <ArrowDownLeft size={16} className="shrink-0 text-emerald-600" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{call.zoho_record_name ?? formatPhone(call.customer_number)}</p>
                    <p className="truncate text-xs text-slate-400">{formatPhone(call.customer_number)} · {call.agent_name ?? "Unassigned"} · {dateTime(call.started_at)} · {call.disposition ?? call.call_status ?? "—"} · {formatDuration(call.billable_seconds)}</p>
                  </div>
                  {(call.smartdial_matches ?? []).some((match) => match.source === "smartdial") && <span className="hidden rounded-full bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-700 sm:inline">SmartDial too</span>}
                  <ZohoStatusBadge sync={call} />
                  {expanded === call.call_key ? <ChevronUp size={15} className="text-slate-400" /> : <ChevronDown size={15} className="text-slate-400" />}
                </button>
                {expanded === call.call_key && <div className="border-t border-orange-100 bg-orange-50/30 p-4"><ZohoCallPanel sync={call} onChanged={() => void load()} /></div>}
              </Fragment>
            ))}
          </div>
        </section>
      )}

      {tab === "agents" && <AgentMapping userMap={userMap} zohoUsers={zohoUsers} onSaved={() => void load()} />}
      {tab === "settings" && settings && <SettingsPanel settings={settings} onSaved={() => void load()} />}
      {tab === "log" && (
        <section className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-400"><tr><th className="px-4 py-2.5 font-semibold">When</th><th className="px-4 py-2.5 font-semibold">Action</th><th className="px-4 py-2.5 font-semibold">Call</th><th className="px-4 py-2.5 font-semibold">Result</th></tr></thead>
            <tbody>
              {log.map((row) => <tr key={row.id} className="border-t border-slate-100 align-top"><td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{dateTime(row.created_at)}</td><td className="px-4 py-2.5 font-medium text-slate-700">{row.action}</td><td className="px-4 py-2.5 text-xs text-slate-500">{row.call_key ?? "—"}</td><td className={`px-4 py-2.5 text-xs ${row.ok ? "text-emerald-700" : "text-red-600"}`}>{row.ok ? "OK" : "Error"}{row.zoho_call_id ? ` · Zoho ${row.zoho_call_id}` : ""}{row.message ? ` · ${row.message}` : ""}</td></tr>)}
              {!log.length && <tr><td colSpan={4} className="px-4 py-10 text-center text-sm text-slate-400">No activity yet.</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </DashboardLayout>
  );
}

function Stat({ label, value, tone = "text-ink", hint }: { label: string; value: string | number; tone?: string; hint?: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" title={hint}><p className="text-xs font-medium text-slate-500">{label}</p><p className={`mt-2 text-2xl font-semibold tracking-tight ${tone}`}>{value}</p></div>;
}

function HealthStrip({ health, settings }: { health: Health | null; settings: ZohoSettings | null }) {
  const items: Array<[string, boolean | undefined]> = [
    ["Sync switched on", settings?.sync_enabled],
    ["Zoho OAuth connected", health?.zoho_oauth_configured],
    ["Recording links", health?.recording_links_configured],
  ];
  return (
    <div className="mt-4 flex flex-wrap gap-2 text-xs">
      {items.map(([label, ok]) => (
        <span key={label} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 font-semibold ${ok === undefined ? "bg-slate-100 text-slate-500" : ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${ok === undefined ? "bg-slate-400" : ok ? "bg-emerald-500" : "bg-amber-500"}`} /> {label}{ok === undefined ? ": unknown" : ok ? "" : ": not yet"}
        </span>
      ))}
      {settings && <span className="rounded-full bg-slate-100 px-2.5 py-1.5 font-medium text-slate-500">Syncing calls since {dateTime(settings.sync_since)}</span>}
    </div>
  );
}

function AgentMapping({ userMap, zohoUsers, onSaved }: { userMap: ZohoUserMap[]; zohoUsers: ZohoUser[]; onSaved: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async (agentName: string, zohoUserId: string) => {
    setSaving(agentName);
    setError(null);
    try {
      const user = zohoUsers.find((candidate) => candidate.zoho_user_id === zohoUserId);
      await saveZohoUserMap(agentName, zohoUserId || null, user?.full_name ?? null);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save mapping");
    } finally {
      setSaving(null);
    }
  };
  return (
    <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm font-semibold text-ink">Who owns each agent’s calls in Zoho</p>
      <p className="mt-1 text-xs text-slate-400">Auto-matched by name/email — please check the rows marked “auto”. Unmapped agents’ calls are owned by the Zoho integration user.</p>
      {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
      <div className="mt-4 divide-y divide-slate-100">
        {userMap.map((row) => (
          <div key={row.agent_name} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div><p className="text-sm font-semibold text-ink">{row.agent_name}</p><p className="text-xs text-slate-400">{row.zoho_user_id ? (row.match_source === "manual" ? "Confirmed" : `Auto-matched (${row.match_source === "auto_email" ? "email" : "name"}) — please confirm`) : "Not mapped"}</p></div>
            <div className="flex items-center gap-2">
              <select aria-label={`Zoho user for ${row.agent_name}`} defaultValue={row.zoho_user_id ?? ""} onChange={(event) => void save(row.agent_name, event.target.value)} className="w-64 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
                <option value="">— Not mapped —</option>
                {zohoUsers.map((user) => <option key={user.zoho_user_id} value={user.zoho_user_id}>{user.full_name}</option>)}
              </select>
              {saving === row.agent_name && <Loader2 size={15} className="animate-spin text-slate-400" />}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function SettingsPanel({ settings, onSaved }: { settings: ZohoSettings; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const toggle = async (key: "sync_enabled" | "sync_missed_calls" | "create_lead_on_no_match") => {
    setBusy(true);
    setMessage(null);
    try {
      await updateZohoSettings({ [key]: !settings[key] });
      onSaved();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  const queueToday = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const start = new Date();
      const ist = new Date(start.getTime() + 330 * 60_000);
      const midnightIst = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
      const count = await backfillZohoCalls(midnightIst.toISOString());
      setMessage(`${count ?? 0} of today’s calls queued. They will appear in Zoho within a few minutes.`);
      onSaved();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not queue calls");
    } finally {
      setBusy(false);
    }
  };
  const button = (module: "Leads" | "Contacts") => {
    const idField = module === "Leads" ? "Lead Id" : "Contact Id";
    return `${APP_URL}/agent?dial=\${${module}.Mobile}&alt=\${${module}.Phone}&zoho_module=${module}&zoho_id=\${${module}.${idField}}&zoho_name=\${${module}.First Name} \${${module}.Last Name}`;
  };
  return (
    <section className="mt-4 grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold text-ink">Sync switches</p>
        <div className="mt-3 space-y-2">
          <Toggle label="Push CallFlow calls to Zoho" hint="Master switch. Off = calls are still logged in CallFlow, nothing is sent to Zoho." on={settings.sync_enabled} busy={busy} onClick={() => void toggle("sync_enabled")} />
          <Toggle label="Include missed / unanswered calls" hint="Logged as Missed (inbound) or 00:00 Outbound, like SmartDial." on={settings.sync_missed_calls} busy={busy} onClick={() => void toggle("sync_missed_calls")} />
          <Toggle label="Create a Lead for unknown numbers" hint="Off by default to avoid the ‘NA’/‘unknown’ leads SmartDial users create. When off, unmatched calls wait for you to link them." on={settings.create_lead_on_no_match} busy={busy} onClick={() => void toggle("create_lead_on_no_match")} />
        </div>
        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">Lookup order: {settings.lookup_modules.join(" → ")} (by last 10 digits of Phone/Mobile). Changes are debounced {settings.debounce_seconds}s after the call so all CDR legs are combined.</div>
        <button disabled={busy} onClick={() => void queueToday()} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? <Loader2 size={14} className="animate-spin" /> : <History size={14} />} Queue today’s calls</button>
        {message && <p className="mt-2 text-xs text-slate-600">{message}</p>}
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold text-ink">Zoho “Call via CallFlow” button</p>
        <p className="mt-1 text-xs text-slate-400">Zoho CRM → Setup → Customization → Modules and Fields → Leads (and Contacts) → Links and Buttons → New Button → “Open a URL”. Paste the URL for that module:</p>
        {(["Leads", "Contacts"] as const).map((module) => <CopyLine key={module} label={module} value={button(module)} />)}
        <p className="mt-3 text-xs text-slate-400">The agent’s browser opens CallFlow with a “Call now” banner. The call is then logged on that exact record, owned by the agent’s Zoho user. SmartDial’s phone icons keep working as before.</p>
      </div>
    </section>
  );
}

function Toggle({ label, hint, on, busy, onClick }: { label: string; hint: string; on: boolean; busy: boolean; onClick: () => void }) {
  return <button disabled={busy} onClick={onClick} className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60 ${on ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200 bg-white"}`}><span><span className="block text-sm font-semibold text-ink">{label}</span><span className="block text-xs text-slate-400">{hint}</span></span><span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-emerald-500" : "bg-slate-300"}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${on ? "left-[22px]" : "left-0.5"}`} /></span></button>;
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return <div className="mt-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p><div className="mt-1 flex gap-2"><code className="min-w-0 flex-1 break-all rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">{value}</code><button onClick={() => void copy()} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Copy size={12} />{copied ? "Copied" : "Copy"}</button></div></div>;
}
