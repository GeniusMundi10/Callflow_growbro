import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowsClockwise, DownloadSimple, Pulse, Signpost, Warning, PhoneIncoming, PhoneOutgoing, PhoneSlash, PhoneX, Play } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { agentLabel, agentsQuery, callRangeBounds, cleanCallerName, formatDuration, type CallRange, type LiveCall, routesQuery as routesQueryOptions } from "../../lib/telephony";
import { hasModule, noCallsYet, type OperationsHealth } from "../../lib/operations";
import { useAuth } from "../../context/AuthContext";
import { isCallHistoryComplete, loadOlderCalls, oldestLoadedDay, opsHealthQuery, useCalls } from "../../lib/queries";
import { DESKTOP, useMediaQuery } from "../../lib/useMediaQuery";
import { Button, Segmented } from "../../ledger/ui";
import { groupPhone } from "../../ledger/format";

// The design also offers 30 days; that would load a month of calls (Supabase egress limits), so Yesterday is offered instead.
const RANGES: { value: CallRange; label: string }[] = [{ value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "week", label: "7 days" }];
const FIRST_HOUR = 9, LAST_HOUR = 23;
const IST = { timeZone: "Asia/Kolkata" } as const;
const hourFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", ...IST });
const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", ...IST });
const dayFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", ...IST });
const eyebrowFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", ...IST });

const answered = (call: LiveCall) => (call.disposition ?? "").toUpperCase() === "ANSWERED";
const failed = (call: LiveCall) => ["FAILED", "BUSY", "CONGESTION", "CHANUNAVAIL"].includes((call.disposition ?? "").toUpperCase()) || call.call_state === "failed";
const hourOf = (call: LiveCall) => Number(hourFmt.format(new Date(call.started_at ?? call.created_at)));
const short = (h: number) => `${h % 12 || 12}${h >= 12 ? "p" : "a"}`;
const mer = (h: number) => ((h % 24) < 12 ? "am" : "pm");
/** "12–1 pm", or "11 am–1 pm" when the window crosses noon/midnight. */
const span = (h: number, n = 1) => (mer(h) === mer(h + n) ? `${h % 12 || 12}–${(h + n) % 12 || 12} ${mer(h)}` : `${h % 12 || 12} ${mer(h)}–${(h + n) % 12 || 12} ${mer(h + n)}`);
const pct = (n: number, total: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : "0%");
const MONO = "var(--font-mono)";
const LABEL = { fontFamily: MONO, fontSize: 10.5, letterSpacing: ".08em", color: "var(--l-faint)", textTransform: "uppercase" } as const;
const FAILED_FILL = "repeating-linear-gradient(135deg,var(--l-faint) 0 3px,var(--disabled) 3px 6px)";

type Outcome = "answered" | "missed" | "failed";
const outcomeOf = (call: LiveCall): Outcome => (answered(call) ? "answered" : failed(call) ? "failed" : "missed");
const OUTCOME = { answered: ["Answered", "var(--ink)", "var(--ink)"], missed: ["Missed", "var(--accent-text)", "var(--accent)"], failed: ["Failed", "var(--l-muted)", "var(--disabled)"] } as const;

export default function AdminDashboard() {
  const desktop = useMediaQuery(DESKTOP);
  const { user } = useAuth();
  const ai = hasModule(user, "ai_insights") || hasModule(user, "minutes");
  const callsQuery = useCalls();
  const routesQuery = useQuery(routesQueryOptions);
  const agents = useQuery(agentsQuery).data;
  const healthQuery = useQuery(opsHealthQuery);
  const calls = useMemo(() => callsQuery.data ?? [], [callsQuery.data]);
  const routes = routesQuery.data ?? [];
  const loading = callsQuery.isPending;
  const failure = callsQuery.error ?? routesQuery.error;
  const error = failure ? failure.message || "Unable to load the operations overview" : null;
  const refresh = () => { void callsQuery.refetch(); void routesQuery.refetch(); void healthQuery.refetch(); };

  // Figures count a fixed IST period, not "whatever is loaded" (which grows as Call logs scrolls back).
  const [range, setRange] = useState<CallRange>("today");
  const { from, to } = callRangeBounds(range);
  const inRange = useMemo(() => calls.filter((call) => {
    const at = Date.parse(call.started_at ?? call.created_at);
    return at >= from && at < to;
  }), [calls, from, to]);
  // The background fill usually covers a week already; if it has not reached the period start yet, load older days until it does.
  const loadedSince = oldestLoadedDay();
  const covered = isCallHistoryComplete() || (loadedSince !== undefined && loadedSince <= from);
  useEffect(() => {
    if (!covered && loadedSince !== undefined) void loadOlderCalls().catch(() => undefined);
  }, [covered, loadedSince]);

  const stats = useMemo(() => {
    let answeredN = 0, failedN = 0, talk = 0, unassigned = 0;
    const byAgent = new Map<string, number>();
    const first = Math.min(FIRST_HOUR, ...inRange.map(hourOf)), last = Math.max(LAST_HOUR, ...inRange.map(hourOf));
    const hours = Array.from({ length: last - first + 1 }, (_, i) => ({ h: first + i, a: 0, m: 0, f: 0 }));
    for (const call of inRange) {
      const o = outcomeOf(call);
      if (o === "answered") answeredN += 1;
      if (o === "failed") failedN += 1;
      talk += call.billable_seconds ?? 0;
      if (call.agent_name) byAgent.set(call.agent_name, (byAgent.get(call.agent_name) ?? 0) + 1); else unassigned += 1;
      const slot = hours[hourOf(call) - first];
      if (slot) slot[o === "answered" ? "a" : o === "failed" ? "f" : "m"] += 1;
    }
    const agents = [...byAgent].sort((x, y) => y[1] - x[1]);
    const peak = hours.reduce((best, h) => (h.a + h.m + h.f > best.a + best.m + best.f ? h : best), hours[0]);
    let worst = hours[0].h, worstLost = -1;
    for (let i = 0; i < hours.length; i++) {
      const lost = hours[i].m + hours[i].f + (hours[i + 1] ? hours[i + 1].m + hours[i + 1].f : 0);
      if (lost > worstLost) { worstLost = lost; worst = hours[i].h; }
    }
    const everyLost = hours.filter((h) => h.a + h.m + h.f > 0).every((h) => h.m + h.f > h.a);
    return { answeredN, failedN, missedN: inRange.length - answeredN - failedN, talk, unassigned, agents, hours, peak, worst, worstLost, everyLost };
  }, [inRange]);

  const total = inRange.length;
  const peakTotal = stats.peak.a + stats.peak.m + stats.peak.f;
  const updated = callsQuery.dataUpdatedAt ? timeFmt.format(new Date(callsQuery.dataUpdatedAt)).toLowerCase() : "—";
  const exportCsv = () => {
    const rows = [["Time", "Caller", "Agent", "Outcome", "Talk (s)"], ...inRange.map((call) => [call.started_at ?? "", call.caller_number ?? "", agentLabel(call) ?? "", OUTCOME[outcomeOf(call)][0], String(call.billable_seconds ?? 0)])];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n")], { type: "text/csv" }));
    link.download = `operations-${range}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const recent = calls.slice(0, 8);
  const gap = desktop ? 36 : 28;
  const h2 = { margin: 0, fontSize: 16, fontWeight: 600 } as const;
  const link = { fontSize: 13, color: "var(--l-muted)", textDecoration: "none" } as const;
  const segOptions = RANGES;

  return <div style={{ display: "flex", flexDirection: "column", gap }}>
    <header style={desktop ? { display: "flex", justifyContent: "space-between", alignItems: "flex-end" } : undefined}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: MONO, fontSize: desktop ? 11 : 10.5, color: "var(--l-faint)", letterSpacing: ".04em", textTransform: "uppercase" }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--accent)" }} />{eyebrowFmt.format(new Date()).replace(/,/g, "")} · Updated {updated}</span>
        <h1 style={{ margin: 0, fontSize: desktop ? 34 : 28, fontWeight: 600, letterSpacing: "-0.025em" }}>Operations</h1>
      </div>
      {desktop ? <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <Segmented label="Period" options={segOptions} value={range} onChange={setRange} />
        <Button variant="outline" size={34} onClick={exportCsv}><DownloadSimple size={15} />Export</Button>
        <Button size={34} onClick={refresh}><ArrowsClockwise size={15} />Refresh</Button>
      </div> : null}
    </header>
    {!desktop && <div className="lg-seg" role="tablist" aria-label="Period" style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", borderRadius: 10, fontSize: 14, textAlign: "center" }}>
        {segOptions.map((o) => <button key={o.value} type="button" role="tab" aria-selected={o.value === range} onClick={() => setRange(o.value)} style={{ padding: "9px 0", borderRadius: 8 }}>{o.label}</button>)}
      </div>}
    {(error || !covered) && <p role={error ? "alert" : "status"} style={{ margin: 0, fontSize: 13, color: error ? "var(--l-danger)" : "var(--l-muted)" }}>{error ?? "Loading older days…"}</p>}

    <section style={desktop ? { display: "grid", gridTemplateColumns: "260px minmax(0,1fr)", gap: 56, alignItems: "end" } : { display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: desktop ? 4 : 2 }}>
        <span style={{ fontSize: 13, color: "var(--l-muted)" }}>Total calls</span>
        <span style={{ fontSize: desktop ? 104 : 80, lineHeight: desktop ? 0.9 : 0.95, fontWeight: 500, letterSpacing: "-0.05em" }}>{loading ? "—" : total}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: desktop ? 20 : 16, paddingBottom: desktop ? 6 : 0 }}>
        <div style={{ display: "flex", height: desktop ? 16 : 12, gap: 3 }} role="img" aria-label={`${stats.answeredN} answered, ${stats.missedN} missed, ${stats.failedN} failed`}>
          {[[stats.answeredN, "var(--ink)"], [stats.missedN, "var(--accent)"], [stats.failedN, FAILED_FILL]].map(([n, bg], i) => n ? <div key={i} style={{ width: `${(Number(n) / total) * 100}%`, background: String(bg), borderRadius: 3 }} /> : null)}
        </div>
        {/* Columns follow each outcome's share of the bar, but never shrink below their own label (a 0% column would overlap its neighbour). */}
        <div style={{ display: "grid", gridTemplateColumns: desktop ? [stats.answeredN, stats.missedN, stats.failedN].map((n) => `minmax(max-content, ${total ? n : 1}fr)`).join(" ") : "repeat(3,1fr)", gap: desktop ? "0 20px" : 8 }}>
          {([["Answered", stats.answeredN, undefined], ["Missed", stats.missedN, "var(--accent-text)"], ["Failed", stats.failedN, undefined]] as const).map(([label, n, color]) => <div key={label} style={{ display: "flex", flexDirection: "column", gap: desktop ? 4 : 2, whiteSpace: "nowrap" }}>
            <span style={{ fontSize: desktop ? 13 : 12.5, color: "var(--l-muted)" }}>{label}</span>
            <span style={{ fontSize: desktop ? 32 : 26, fontWeight: 500, letterSpacing: "-0.03em", color }}>{n}{desktop && <> <span style={{ fontFamily: MONO, fontSize: 13, color: "var(--l-faint)", letterSpacing: 0 }}>{pct(n, total)}</span></>}</span>
            {!desktop && <span style={{ fontFamily: MONO, fontSize: 11.5, color: "var(--l-faint)" }}>{pct(n, total)}</span>}
          </div>)}
        </div>
      </div>
    </section>

    <section style={desktop ? { display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", borderTop: "1px solid var(--hairline)", borderBottom: "1px solid var(--hairline)" } : { display: "grid", gridTemplateColumns: "1fr 1fr", borderTop: "1px solid var(--hairline)" }}>
      {[
        ["Talk time", formatDuration(stats.talk), desktop ? `${Math.floor(stats.talk / 3600)} h ${Math.floor((stats.talk % 3600) / 60)} m across ${stats.answeredN} calls` : `${Math.floor(stats.talk / 3600)} h ${Math.floor((stats.talk % 3600) / 60)} m`],
        [desktop ? "Avg. handle time" : "Avg. handle", stats.answeredN ? formatDuration(Math.round(stats.talk / stats.answeredN)) : "—", "per answered call"],
        ["Peak hour", peakTotal ? span(stats.peak.h) : "—", desktop ? `${peakTotal} calls, ${stats.peak.m + stats.peak.f} missed` : `${peakTotal} calls`],
        ["Unassigned", stats.unassigned, desktop ? "calls with no agent attached" : "no agent attached"],
      ].map(([label, value, sub], i) => <div key={String(label)} style={desktop ? { padding: i === 0 ? "20px 24px 20px 0" : "20px 24px", borderLeft: i ? "1px solid var(--hairline)" : undefined, display: "flex", flexDirection: "column", gap: 6 } : { padding: i % 2 ? "16px 0 16px 14px" : "16px 14px 16px 0", borderLeft: i % 2 ? "1px solid var(--hairline)" : undefined, borderBottom: "1px solid var(--hairline)", display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontSize: desktop ? 13 : 12.5, color: "var(--l-muted)" }}>{label}</span>
        <span style={{ fontSize: desktop ? 26 : 22, fontWeight: 500, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" }}>{value}</span>
        <span style={{ fontSize: desktop ? 12 : 11.5, color: "var(--l-faint)" }}>{sub}</span>
      </div>)}
    </section>

    <section style={desktop ? { display: "grid", gridTemplateColumns: "minmax(0,1.55fr) minmax(0,1fr)", gap: 56 } : { display: "flex", flexDirection: "column", gap }}>
      {desktop ? <HourChart stats={stats} h2={h2} /> : <MobileHours stats={stats} h2={h2} />}
      <div style={{ display: "flex", flexDirection: "column", gap: desktop ? 14 : 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: desktop ? 0 : 6 }}><h2 style={h2}>Agents</h2><Link to="/admin/agents" style={link}>Manage →</Link></div>
        {stats.agents.map(([name, n], i) => <div key={name} style={{ display: "grid", gridTemplateColumns: `${desktop ? 26 : 24}px 1fr auto`, gap: desktop ? "4px 10px" : "6px 10px", alignItems: "center", padding: desktop ? "6px 0" : "7px 0" }}>
          <span style={{ fontFamily: MONO, fontSize: 11, color: "var(--l-faint)" }}>{String(i + 1).padStart(2, "0")}</span>
          <span style={{ fontSize: desktop ? 14 : 15, fontWeight: 500 }}>{name}</span>
          <span style={{ fontFamily: MONO, fontSize: 13 }}>{n}</span>
          <span />
          <div style={{ gridColumn: "2 / 4", height: 4, background: "var(--hairline)", borderRadius: 2 }}><div style={{ width: `${(n / stats.agents[0][1]) * 100}%`, height: "100%", background: "var(--ink)", borderRadius: 2 }} /></div>
        </div>)}
        {!loading && stats.agents.length === 0 && <p style={{ margin: 0, fontSize: 13, color: "var(--l-muted)" }}>No calls in this period.</p>}
        {desktop && <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0 0 36px", borderTop: "1px dashed var(--border)", fontSize: 13, color: "var(--l-faint)" }}><span>Unassigned</span><span style={{ fontFamily: MONO }}>{stats.unassigned}</span></div>}
      </div>
    </section>

    <section style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: desktop ? 14 : 8 }}><h2 style={h2}>Recent calls</h2><Link to="/admin/calls" style={link}>{desktop ? "All call logs →" : "All →"}</Link></div>
      {desktop && <div style={{ display: "grid", gridTemplateColumns: "96px 28px minmax(0,1.5fr) minmax(0,1fr) 130px 70px 40px", gap: 12, padding: "10px 0", fontFamily: MONO, fontSize: 10.5, letterSpacing: ".06em", color: "var(--l-faint)", borderBottom: "1px solid var(--hairline)" }}><span>TIME</span><span /><span>CONTACT</span><span>AGENT</span><span>OUTCOME</span><span style={{ textAlign: "right" }}>DUR.</span><span /></div>}
      {recent.map((call) => <RecentRow key={call.id} call={call} desktop={desktop} />)}
      {!loading && !failure && recent.length === 0 && <p style={{ margin: "12px 0 0", fontSize: 13, color: "var(--l-muted)" }}>No calls yet. {noCallsYet(user, routesQuery.data, agents)}</p>}
    </section>

    <section style={{ display: "flex", alignItems: "center", gap: 16, padding: "18px 0", borderTop: "1px solid var(--hairline)", borderBottom: "1px solid var(--hairline)" }}>
      <span style={{ flex: "none", width: 40, height: 40, borderRadius: 10, background: "var(--success-bg)", display: "grid", placeItems: "center" }}><Pulse size={20} color="var(--l-success)" /></span>
      <div style={{ display: "flex", flexDirection: "column", gap: 3, flex: 1, minWidth: 0 }}><span style={{ fontSize: 16, fontWeight: 600 }}>Routing health</span><span style={{ fontSize: 13.5, color: "var(--l-muted)" }}>{routesQuery.isSuccess && routes.length === 0 ? "No numbers connected yet. Ask GrowBro to connect yours." : `${routes.filter((route) => route.enabled).length} active numbers are ready to receive calls`}</span></div>
      <Signpost size={20} color="var(--l-faint)" />
    </section>

    <PipelineCard ai={ai} health={healthQuery.data ?? null} loading={healthQuery.isFetching} error={healthQuery.error ? healthQuery.error.message || "Unable to load system health" : null} onRefresh={() => void healthQuery.refetch()} desktop={desktop} />
  </div>;
}

type Stats = { hours: { h: number; a: number; m: number; f: number }[]; peak: { h: number }; worst: number; worstLost: number; everyLost: boolean };

function HourChart({ stats, h2 }: { stats: Stats; h2: React.CSSProperties }) {
  const maxA = Math.max(1, ...stats.hours.map((x) => x.a));
  const maxL = Math.max(1, ...stats.hours.map((x) => x.m + x.f));
  const sub = stats.worstLost > 0 ? `${stats.everyLost ? "Lost calls outnumber answered every hour. " : ""}Worst stretch: ${span(stats.worst, 2)}.` : "No lost calls in this period.";
  const colBg = (h: number) => (h === stats.peak.h ? "var(--chip)" : "transparent");
  return <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}><h2 style={h2}>Picked up vs. lost, by hour</h2><span style={{ fontSize: 13, color: "var(--l-muted)" }}>{sub}</span></div>
      <Legend />
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "44px minmax(0,1fr)", gap: "0 10px" }}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: 84, fontFamily: MONO, fontSize: 10.5, color: "var(--l-faint)", textAlign: "right" }}><span>Answered</span><span>↑</span></div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 84 }}>
        {stats.hours.map((x) => <div key={x.h} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", gap: 4, background: colBg(x.h), borderRadius: "4px 4px 0 0" }}>
          <span style={{ fontFamily: MONO, fontSize: 10, color: "var(--l-muted)" }}>{x.a || ""}</span>
          <div style={{ width: "70%", height: (x.a / maxA) * 56, background: "var(--ink)", borderRadius: "2px 2px 0 0" }} />
        </div>)}
      </div>
      <span />
      <div style={{ height: 1, background: "var(--rule)" }} />
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: 112, fontFamily: MONO, fontSize: 10.5, color: "var(--l-faint)", textAlign: "right" }}><span>↓</span><span>Lost</span></div>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 6, height: 112 }}>
        {stats.hours.map((x) => <div key={x.h} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", alignItems: "center", background: colBg(x.h), borderRadius: "0 0 4px 4px" }}>
          <div style={{ width: "70%", height: (x.m / maxL) * 80, background: "var(--accent)" }} />
          <div style={{ width: "70%", height: (x.f / maxL) * 80, background: "var(--l-faint)", borderRadius: "0 0 2px 2px", opacity: 0.55 }} />
          <span style={{ marginTop: 4, fontFamily: MONO, fontSize: 10, color: "var(--accent-text)" }}>{x.m + x.f || ""}</span>
        </div>)}
      </div>
      <span />
      <div style={{ display: "flex", gap: 6, paddingTop: 8 }}>{stats.hours.map((x) => <span key={x.h} style={{ flex: 1, textAlign: "center", fontFamily: MONO, fontSize: 10.5, color: x.h === stats.peak.h ? "var(--ink)" : "var(--l-faint)", fontWeight: x.h === stats.peak.h ? 600 : 400 }}>{short(x.h)}</span>)}</div>
      <span style={{ fontFamily: MONO, fontSize: 10.5, color: "var(--l-faint)", textAlign: "right", paddingTop: 10 }}>Rate</span>
      <div style={{ display: "flex", gap: 6, paddingTop: 6 }}>{stats.hours.map((x) => { const t = x.a + x.m + x.f; const r = t ? x.a / t : 0; return <span key={x.h} style={{ flex: 1, height: 22, borderRadius: 4, background: !t ? "var(--chip)" : r < 0.3 ? "var(--accent)" : r < 0.36 ? "color-mix(in srgb, var(--accent) 45%, var(--chip))" : "var(--hairline)", color: r < 0.3 && t ? "var(--on-accent)" : "var(--ink)", display: "grid", placeItems: "center", fontFamily: MONO, fontSize: 10 }}>{t ? `${Math.round(r * 100)}%` : "—"}</span>; })}</div>
    </div>
  </div>;
}

function Legend() {
  return <div style={{ display: "flex", gap: 14, fontSize: 12, color: "var(--l-muted)" }}>{[["Answered", "var(--ink)"], ["Missed", "var(--accent)"], ["Failed", "var(--l-faint)"]].map(([label, bg]) => <span key={label} style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, background: bg, borderRadius: 2 }} />{label}</span>)}</div>;
}

function MobileHours({ stats, h2 }: { stats: Stats; h2: React.CSSProperties }) {
  const max = Math.max(1, ...stats.hours.map((x) => x.a + x.m + x.f));
  const first = stats.hours[0].h, last = stats.hours[stats.hours.length - 1].h;
  const ticks = [first, 12, 15, 18, 21, last].filter((h, i, all) => h >= first && h <= last && all.indexOf(h) === i);
  return <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><h2 style={h2}>Calls by hour</h2><span style={{ fontFamily: MONO, fontSize: 11, color: "var(--l-faint)" }}>{first % 12 || 12} {first < 12 ? "AM" : "PM"} – {last % 12 || 12} {last < 12 ? "AM" : "PM"}</span></div>
    <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 130, borderBottom: "1px solid var(--hairline)" }}>
      {stats.hours.map((x) => <div key={x.h} style={{ flex: 1, display: "flex", flexDirection: "column-reverse", gap: 2 }}>
        <div style={{ height: (x.a / max) * 120, background: "var(--ink)", borderRadius: 2 }} />
        <div style={{ height: (x.m / max) * 120, background: "var(--accent)", borderRadius: 2 }} />
        <div style={{ height: (x.f / max) * 120, background: "var(--l-faint)", opacity: 0.55, borderRadius: 2 }} />
      </div>)}
    </div>
    <div style={{ display: "flex", justifyContent: "space-between", marginTop: -6, fontFamily: MONO, fontSize: 10.5, color: "var(--l-faint)" }}>{ticks.map((h) => <span key={h}>{short(h)}</span>)}</div>
    <Legend />
  </section>;
}

function RecentRow({ call, desktop }: { call: LiveCall; desktop: boolean }) {
  const o = outcomeOf(call);
  const [label, text, dot] = OUTCOME[o];
  const name = cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name) ?? groupPhone(call.caller_number);
  const at = call.started_at ? new Date(call.started_at) : null;
  const today = at && dayFmt.format(at) === dayFmt.format(new Date());
  const time = at ? `${today ? "" : `${dayFmt.format(at)} · `}${timeFmt.format(at).toLowerCase()}` : "—";
  const Icon = o === "missed" ? PhoneX : o === "failed" ? PhoneSlash : call.direction === "outbound" ? PhoneOutgoing : PhoneIncoming;
  const color = o === "answered" ? "var(--ink)" : o === "missed" ? "var(--accent-text)" : "var(--l-muted)";
  const dur = o === "answered" ? formatDuration(call.billable_seconds) : "—";
  const rec = o === "answered" && call.recording?.upload_status === "uploaded";
  if (!desktop) return <div style={{ display: "grid", gridTemplateColumns: "36px minmax(0,1fr) auto", gap: "4px 12px", padding: "13px 0", borderTop: "1px solid var(--hairline)", alignItems: "center" }}>
    <span style={{ gridRow: "1 / 3", width: 36, height: 36, borderRadius: "50%", background: "var(--chip)", display: "grid", placeItems: "center" }}><Icon size={17} color={color} /></span>
    <span style={{ fontSize: 15, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
    <span style={{ fontSize: 13, color: text }}>{label}</span>
    <span style={{ fontSize: 12.5, color: "var(--l-faint)" }}>{[agentLabel(call), time].filter(Boolean).join(" · ")}</span>
    <span style={{ justifySelf: "end", fontFamily: MONO, fontSize: 12.5 }}>{dur}</span>
  </div>;
  return <div style={{ display: "grid", gridTemplateColumns: "96px 28px minmax(0,1.5fr) minmax(0,1fr) 130px 70px 40px", gap: 12, alignItems: "center", padding: "13px 0", borderBottom: "1px solid var(--hairline)", fontSize: 14 }}>
    <span style={{ fontFamily: MONO, fontSize: 12.5, color: "var(--l-muted)" }}>{time}</span>
    <Icon size={18} color={color} />
    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><span style={{ fontWeight: 500 }}>{name}</span><span style={{ fontFamily: MONO, fontSize: 12, color: "var(--l-faint)" }}>{groupPhone(call.caller_number)}</span></div>
    <span style={{ color: "var(--text-2)" }}>{agentLabel(call) ?? "Unassigned"}</span>
    <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, color: text }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: dot }} />{label}</span>
    <span style={{ textAlign: "right", fontFamily: MONO, fontSize: 12.5 }}>{dur}</span>
    {rec ? <Link to="/admin/calls" aria-label="Open recording in call logs" style={{ justifySelf: "end", width: 28, height: 28, border: "1px solid var(--border)", borderRadius: "50%", display: "grid", placeItems: "center", color: "var(--ink)" }}><Play size={11} weight="fill" /></Link> : <span />}
  </div>;
}

function PipelineCard({ ai, health, loading, error, onRefresh, desktop }: { ai: boolean; health: OperationsHealth | null; loading: boolean; error: string | null; onRefresh: () => void; desktop: boolean }) {
  const healthy = health?.healthy === true;
  const analysisFailed = health?.analytics.failed ?? 0;
  const recordingFailed = health?.recordings.failed ?? 0;
  const cells: [string, string | number, boolean][] = health ? [
    ["Active agents", `${health.agents.active}/${health.agents.total}`, false], ["Route failures", health.routes.failed, false],
    ["Recording queue", health.recordings.pending, false], ...(ai ? [["Analytics queue", health.analytics.pending, false] as [string, number, boolean]] : []),
  ] : [];
  const cols = desktop ? cells.length || 1 : 2;
  return <section style={{ display: "flex", flexDirection: "column" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, paddingBottom: 14, borderBottom: "1px solid var(--rule)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, minWidth: 0 }}>
        <span style={{ flex: "none", width: 40, height: 40, borderRadius: 10, background: healthy ? "var(--success-bg)" : "var(--accent-soft)", display: "grid", placeItems: "center" }}>{healthy ? <Pulse size={20} color="var(--l-success)" /> : <Warning size={20} color="var(--accent-text)" />}</span>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}><span style={{ fontSize: 16, fontWeight: 600 }}>Production data pipeline</span><span style={{ fontSize: 13.5, color: "var(--l-muted)" }}>{ai ? "Recording, analytics, and routing readiness" : "Recording and routing readiness"}</span></div>
      </div>
      {desktop ? <Button variant="outline" onClick={onRefresh} disabled={loading} style={{ height: 36 }}><ArrowsClockwise size={15} />Refresh</Button>
        : <button type="button" aria-label="Refresh system health" onClick={onRefresh} disabled={loading} style={{ flex: "none", width: 36, height: 36, border: "1px solid var(--border)", borderRadius: 8, display: "grid", placeItems: "center", background: "transparent", color: "var(--ink)", cursor: "pointer" }}><ArrowsClockwise size={16} /></button>}
    </div>
    {error && <p role="alert" style={{ margin: "12px 0 0", fontSize: 13, color: "var(--accent-text)" }}>{error}</p>}
    {health && <>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols},minmax(0,1fr))`, borderBottom: "1px solid var(--hairline)" }}>
        {cells.map(([label, value, warn], i) => <div key={label} style={{ padding: desktop ? (i === 0 ? "18px 20px 18px 0" : "18px 20px") : "14px 14px", borderLeft: i % cols ? "1px solid var(--hairline)" : undefined, borderTop: !desktop && i >= 2 ? "1px solid var(--hairline)" : undefined, display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={LABEL}>{label}</span><span style={{ fontSize: desktop ? 28 : 24, fontWeight: 500, letterSpacing: "-0.02em", color: warn ? "var(--accent-text)" : "var(--ink)" }}>{value}</span>
        </div>)}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: desktop ? "10px 32px" : "6px 20px", paddingTop: 14, fontSize: 13, color: "var(--l-muted)" }}>
        <span>{recordingFailed} recording failure{recordingFailed === 1 ? "" : "s"}</span>
        {ai && <><span>{analysisFailed} analytics failure{analysisFailed === 1 ? "" : "s"}</span>
        <span>{health.analytics.scheduled_retries} scheduled analytics {health.analytics.scheduled_retries === 1 ? "retry" : "retries"}</span>
        <span style={health.analytics.parked ? { color: "var(--accent-text)", fontWeight: 600 } : undefined}>{health.analytics.parked} need attention (3 tries used)</span>
        <span>{health.analytics.skipped} skipped (nothing to analyse)</span></>}
        <span>Last call {health.freshness.last_call_at ? new Date(health.freshness.last_call_at).toLocaleString("en-IN") : "not available"}</span>
      </div>
    </>}
  </section>;
}
