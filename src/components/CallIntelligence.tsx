import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowsClockwise, CheckCircle, Sparkle } from "@phosphor-icons/react";
import { AutoHeight, Button, Segmented } from "../ledger/ui";
import { groupPhone } from "../ledger/format";
import { DESKTOP, useMediaQuery } from "../lib/useMediaQuery";
import type { LiveCall } from "../lib/telephony";
import type { CallTags, TagDef } from "../lib/tags";
import { TagEditor } from "./CallTags";
// Coaching is intentionally unchanged (not redesigned yet): it keeps its existing markup and data.
import { Flame, MessageCircleMore, ListChecks } from "lucide-react";

type Analysis = NonNullable<LiveCall["analysis"]>;
type Tab = "lead" | "efficacy" | "actions" | "details" | "transcript" | "summary";

const TABS: { value: Tab; label: string }[] = [
  { value: "lead", label: "Lead score" },
  { value: "efficacy", label: "Call efficacy" },
  { value: "actions", label: "Coaching" },
  { value: "details", label: "Call details" },
  { value: "transcript", label: "Transcript" },
  { value: "summary", label: "Summary" },
];

export function prettyLabel(value: string | null | undefined) {
  if (!value) return "Not detected";
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** A mono micro-label that reads differently on mobile (reference uses shorter names there). */
function Lab({ d, m }: { d: string; m?: string }) {
  return <><span className="cl-labelrow ci-dlab">{d}</span><span className="cl-labelrow ci-mlab">{m ?? d}</span></>;
}

function Cell({ d, m, children, dim }: { d: string; m?: string; children: ReactNode; dim?: boolean }) {
  return <div><Lab d={d} m={m} /><span className={`v${dim ? " muted" : ""}`}>{children}</span></div>;
}

const known = (v: string | null | undefined) => (v && v !== "unknown" ? prettyLabel(v) : "Unknown");

// Generic labels, or a real name ("Deepak Prasad: ..."): up to four words before a colon.
const SPEAKER = /^\s*(?:\[?(\d{1,2}:\d{2})\]?\s*)?(Agent|Customer|Caller|Client|Speaker\s?\d+|\p{L}[\p{L}.'’]*(?:\s\p{L}[\p{L}.'’]*){0,3}(?=\s*:))\s*[:\-–]\s*(.*)$/iu;
const GENERIC = /^(agent|customer|caller|client|speaker\s?\d+)$/i;
const speakerLabel = (s: string) => (GENERIC.test(s) ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);
function parseTranscript(text: string) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = SPEAKER.exec(line);
    return m ? { time: m[1] ?? "", speaker: m[2], text: m[3] } : { time: "", speaker: "", text: line };
  });
}
const isCustomer = (s: string) => /customer|caller|client|speaker\s?2/i.test(s);

/** What Reanalyze opens: redo the speech-to-text too, redo only the analysis on the saved transcript, or back out. */
export function ReanalyzeChoices({ onPick, onCancel, small, picked, canRetranscribe = true }: { onPick: (retranscribe: boolean) => void; onCancel: () => void; small?: boolean; picked?: boolean | null; canRetranscribe?: boolean }) {
  const s = small ? { height: 34, fontSize: 12.5, padding: "0 12px", borderRadius: 8, gap: 6 } : undefined;
  const busy = picked != null; // once an option is picked every button locks and the picked one shows the running state
  const spin = <ArrowsClockwise size={14} className="cl-spin" />;
  return <span className="ci-choices" role="group" aria-label="Reanalyze options" aria-busy={busy || undefined}>
    {canRetranscribe && <Button variant="outline" onClick={() => onPick(true)} disabled={busy} style={{ ...s, "--i": 0 } as CSSProperties}>{picked === true && spin}{picked === true ? "Retranscribing…" : "Retranscribe"}</Button>}
    <Button variant="outline" onClick={() => onPick(false)} disabled={busy} style={{ ...s, "--i": 1 } as CSSProperties}>{picked === false ? spin : <ArrowsClockwise size={14} />}{picked === false ? "Reanalyzing…" : "Reanalyze"}</Button>
    <Button variant="outline" onClick={onCancel} disabled={busy} style={{ ...s, "--i": 2 } as CSSProperties}>Cancel</Button>
  </span>;
}

/** The footer button: first click swaps it for the three choices; picking one keeps them on screen, locked, until the run ends. */
export function ReanalyzeFoot({ label, onReanalyze, reanalyzing, canRetranscribe }: { label: string; onReanalyze: (retranscribe: boolean) => void; reanalyzing?: boolean; canRetranscribe?: boolean }) {
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<boolean | null>(null);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !reanalyzing) { setPicked(null); setChoosing(false); }
    wasRunning.current = !!reanalyzing;
  }, [reanalyzing]);
  return <div className="ci-foot"><span>{label}</span>{choosing || picked != null
    ? <ReanalyzeChoices small picked={picked} canRetranscribe={canRetranscribe} onPick={(r) => { setPicked(r); onReanalyze(r); }} onCancel={() => setChoosing(false)} />
    : <Button variant="outline" onClick={() => setChoosing(true)} disabled={reanalyzing} style={{ height: 34, fontSize: 12.5, padding: "0 12px", borderRadius: 8, gap: 6 }}><ArrowsClockwise size={14} className={reanalyzing ? "cl-spin" : undefined} />{reanalyzing ? "Reanalyzing…" : "Reanalyze"}</Button>}</div>;
}

/** analyzed_by of a call the filter skipped (too short, silent, unclear, unreadable): its `summary` holds the reason and there are no scores. */
export const FILTER_ANALYST = "CallingFlow Filter";
export const isSkipped = (analysis: { analyzed_by?: string | null }) => analysis.analyzed_by === FILTER_ANALYST;
const SKIPPED_TABS = TABS.filter((t) => t.value === "summary" || t.value === "transcript");

/** Tags of this call; canEdit shows the edit controls (the server checks admin / the call's own agent again). */
export interface TaggingProps { recordingId: string; tags?: CallTags; defs: TagDef[]; canEdit: boolean }

export function CallIntelligence({ analysis, duration, onReanalyze, reanalyzing, canRetranscribe, tagging }: { analysis: Analysis; duration: string; onReanalyze?: (retranscribe: boolean) => void; reanalyzing?: boolean; canRetranscribe?: boolean; tagging?: TaggingProps }) {
  // The last tab sticks for the session, so moving between calls keeps you on the section you were reading.
  const [tabState, setTabState] = useState<Tab>(() => { try { return (sessionStorage.getItem("ci-tab") as Tab | null) ?? "lead"; } catch { return "lead"; } });
  const skipped = isSkipped(analysis);
  const tabs = skipped ? SKIPPED_TABS : TABS;
  const tab = tabs.some((t) => t.value === tabState) ? tabState : "summary"; // a skipped call opens on its reason, whatever tab was last used
  const setTab = (value: Tab) => { setTabState(value); try { sessionStorage.setItem("ci-tab", value); } catch { /* storage blocked: keep it in memory */ } };
  const desktop = useMediaQuery(DESKTOP);
  const metrics = analysis.metric_evaluations;
  const hits = (metrics ?? []).filter((m) => m.status === "hit").length;
  const na = (metrics ?? []).filter((m) => m.status === "not_applicable").length;
  const gate = analysis.passed_gate === null ? "—" : analysis.passed_gate ? "Pass" : "Review";
  const gateColor = analysis.passed_gate ? "var(--l-success)" : "var(--accent-text)";
  const composite = { label: "Composite", value: analysis.efficacy_composite_score ?? "—", unit: "/100" };
  const mandatory = { label: "Mandatory", value: analysis.mandatory_subscore ?? "—", unit: "%" };
  const optional = { label: "Optional", value: analysis.optional_subscore ?? "—", unit: "%" };
  const gateCell = { label: "Gate", value: gate, unit: "", color: gateColor };
  // Desktop shows five cells; the mobile reference shows four in a 2x2 grid (Gate second, no Penalty).
  const effCells: { label: string; value: string | number; unit: string; color?: string }[] = desktop
    ? [composite, mandatory, optional, { label: "Penalty", value: analysis.penalty_applied ?? 0, unit: "" }, gateCell]
    : [composite, gateCell, mandatory, optional];
  const lines = analysis.transcript ? parseTranscript(analysis.transcript) : [];
  const speakers = new Set(lines.filter((l) => l.speaker).map((l) => l.speaker.toLowerCase())).size;
  const fields: [string, string | null][] = [
    ["Customer name", analysis.customer_name], ["Company name", analysis.company_name], ["Phone number", analysis.phone_number],
    ["Product/service requirement", analysis.product_requirement], ["Budget range", analysis.budget_range], ["Timeline for purchase", analysis.timeline_for_purchase],
    ["Decision maker status", analysis.decision_maker_status], ["Key objections", analysis.key_objections], ["Next follow-up date", analysis.next_follow_up_date],
    ["Next action required", analysis.next_action_required],
  ];
  const temperature = analysis.lead_temperature ?? "unknown";

  return <div className="ci" data-busy={reanalyzing || undefined} aria-busy={reanalyzing || undefined}>
    <div className="ci-head">
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}><span className="ci-title">Call intelligence</span><span className="ci-subt">Lead quality, sales performance, and next actions from this recording</span></div>
      <span className="ci-ai">{reanalyzing ? <><ArrowsClockwise size={14} className="cl-spin" />Reanalyzing…</> : <><Sparkle size={14} />{skipped ? "Skipped" : "AI processed"}</>}</span>
    </div>
    <Segmented label="Call insight sections" options={tabs} value={tab} onChange={setTab} />
    <AutoHeight max={desktop ? 460 : 380}>
      {tab === "lead" && <div style={{ display: "flex", flexDirection: "column", gap: desktop ? 16 : 12 }}>
        <div className="ci-kpis" style={{ gridTemplateColumns: "repeat(4,minmax(0,1fr))" }}>
          <Cell d="Lead temperature" m="Temperature" dim={temperature === "unknown"}>{known(temperature)}</Cell>
          <Cell d="Lead score" m="Lead score">{analysis.lead_score ?? 0}<small>/100</small></Cell>
          <Cell d="Buying urgency" m="Urgency" dim={!analysis.buying_urgency || analysis.buying_urgency === "unknown"}>{known(analysis.buying_urgency)}</Cell>
          <Cell d="Potential revenue" m="Revenue" dim={!analysis.potential_revenue_band || analysis.potential_revenue_band === "unknown"}>{known(analysis.potential_revenue_band)}</Cell>
        </div>
        <p className="ci-p">{analysis.lead_score_reason || "Buying urgency or potential revenue was not detected."}</p>
        <div className="ci-signal"><Lab d="Revenue and follow-up signal" m="Follow-up signal" /><span>{analysis.next_action_required || prettyLabel(analysis.revenue_category)}</span></div>
      </div>}
      {tab === "efficacy" && <div style={{ display: "flex", flexDirection: "column", gap: desktop ? 16 : 12 }}>
        <div className="ci-kpis" data-eff="true" style={{ gridTemplateColumns: `repeat(${effCells.length},minmax(0,1fr))` }}>
          {effCells.map((c) => <div key={c.label}><span className="cl-labelrow">{c.label}</span><span className="v" style={c.color ? { color: c.color } : undefined}>{c.value}{c.unit && <small>{c.unit}</small>}</span></div>)}
        </div>
        <div className="ci-statline"><span className="ci-statchip">{prettyLabel(analysis.efficacy_status ?? "not scored")}</span>Optional hit rate {analysis.optional_hit_rate == null ? "—" : `${Math.round(analysis.optional_hit_rate * 100)}%`} · Negative flags {analysis.negative_flag_count ?? 0}</div>
        <p className="ci-p">{analysis.gate_reasoning || "Gate reasoning is not available."}</p>
        <div className="ci-card">
          <div className="ci-cardhead"><span className="cl-labelrow">Parameters · {metrics?.length ?? 0}</span><span className="cl-labelrow">{hits} hit{desktop ? ` · ${na} not applicable` : ""}</span></div>
          {metrics === null || metrics === undefined ? <div className="ci-param"><span className="e">Loading parameters…</span></div> : metrics.map((metric) => <div key={metric.metricId} className="ci-param">
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}><span className="n">{metric.label || prettyLabel(metric.metricId)}{metric.prefix && <b>{metric.prefix}</b>}</span><span className="e">{metric.evidence || metric.reasoning || "No evidence was returned."}</span></div>
            <span className="s" data-s={metric.status}>{metric.status === "hit" && <CheckCircle size={15} />}{metric.status === "hit" ? "Hit" : metric.status === "missed" ? "Missed" : metric.status === "negative" ? "Negative" : "Not applicable"}</span>
          </div>)}
        </div>
      </div>}
      {tab === "actions" && <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-soft bg-subtle/70 p-4"><div className="flex items-center gap-2"><MessageCircleMore size={16} className="text-insight" /><p className="text-xs font-semibold uppercase tracking-wide text-muted">Coaching summary</p></div><p className="mt-2 text-sm leading-6 text-primary">{analysis.coaching_summary || "No coaching summary is available."}</p></div>
        <div className="rounded-xl border border-soft bg-subtle/70 p-4"><div className="flex items-center gap-2"><ListChecks size={16} className="text-insight" /><p className="text-xs font-semibold uppercase tracking-wide text-muted">Recommended actionables</p></div><div className="mt-3 flex flex-wrap gap-2">{(analysis.recommended_actionables ?? []).length ? analysis.recommended_actionables!.map((action) => <span key={action} className="rounded-full bg-insight-soft px-2.5 py-1.5 text-xs font-semibold capitalize text-insight">{prettyLabel(action)}</span>) : <span className="text-sm text-muted">No actionables detected.</span>}</div></div>
        <div className="rounded-xl border border-soft bg-panel p-4 lg:col-span-2"><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><Flame size={14} className="text-insight" />Improvement areas</p><ul className="mt-3 space-y-2">{(analysis.improvement_areas ?? []).length ? analysis.improvement_areas!.map((area) => <li key={area} className="flex gap-2 text-sm leading-6 text-primary"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-insight" />{area}</li>) : <li className="text-sm text-muted">No specific improvement area was detected.</li>}</ul></div>
      </div>}
      {tab === "details" && <div>{tagging && <TagEditor {...tagging} />}<div className="ci-fields">{fields.map(([label, value]) => <div key={label} className="ci-field"><span className="cl-labelrow">{label}</span><span className="v" data-none={!value} data-phone={label === "Phone number" && !!value}>{value ? (label === "Phone number" ? groupPhone(value) : value) : "Not detected"}</span></div>)}</div></div>}
      {tab === "transcript" && <div className="ci-card">
        <div className="ci-cardhead" style={{ padding: desktop ? "12px 20px" : undefined }}><span className="cl-labelrow">Transcript · {duration}</span><span className="cl-labelrow">{speakers ? `${speakers} speakers` : analysis.transcript_language ?? ""}</span></div>
        {lines.length === 0 ? <div className="ci-param"><span className="e">Transcript not available for this recording.</span></div> : lines.map((l, i) => <div key={i} className="ci-trow">
          <span className="t">{l.time}</span><span className="w" data-c={isCustomer(l.speaker)}>{l.speaker && speakerLabel(l.speaker)}</span>
          <span className="m"><b data-c={isCustomer(l.speaker)}>{l.speaker && speakerLabel(l.speaker)}</b>{l.time && <i>{l.time}</i>}</span>
          <span className="x">{l.text}</span>
        </div>)}
      </div>}
      {tab === "summary" && <p className="ci-summary">{analysis.summary || "Summary not available for this recording."}</p>}
    </AutoHeight>
    {onReanalyze && <ReanalyzeFoot label="Analysis not right?" onReanalyze={onReanalyze} reanalyzing={reanalyzing} canRetranscribe={canRetranscribe} />}
  </div>;
}
