import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Sparkles, User } from "lucide-react";
import { fetchCallMinutes, type CallMinutes } from "../lib/telephony";

const TABS = [["overview", "Minutes & attendees"], ["topics", "Topics"], ["decisions", "Decisions"], ["actions", "Action items"], ["next", "Next steps"]] as const;
type Tab = typeof TABS[number][0];

const Empty = ({ children }: { children: string }) => <p className="rounded-xl bg-subtle p-4 text-sm text-muted">{children}</p>;
const Label = ({ children }: { children: string }) => <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{children}</p>;
const Bullets = ({ items, empty }: { items: string[]; empty: string }) => items.length
  ? <ul className="space-y-2">{items.map((item, index) => <li key={index} className="flex gap-2 rounded-xl border border-soft bg-subtle/70 p-3 text-sm leading-6 text-primary"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-insight" />{item}</li>)}</ul>
  : <Empty>{empty}</Empty>;

/** Minutes of Meeting, shown instead of the sales insights for HR/Ops calls. Same tabbed layout as the sales AnalysisPanel. */
export function MinutesPanel({ recordingId }: { recordingId: string }) {
  const [tab, setTab] = useState<Tab>("overview");
  const { data, isPending, error } = useQuery<CallMinutes | null>({ queryKey: ["callMinutes", recordingId], queryFn: () => fetchCallMinutes(recordingId), staleTime: 5 * 60_000 });
  const counts: Partial<Record<Tab, number>> = data ? { overview: data.attendees.length, topics: data.topics.length, decisions: data.decisions.length, actions: data.action_items.length } : {};
  return <div className="border-t border-insight/20 bg-insight-soft/40 px-4 pb-5 pt-4 sm:px-5"><div className="rounded-2xl border border-insight/20 bg-panel p-4">
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div><p className="text-sm font-semibold text-primary">{data?.meeting_title ?? "Minutes of Meeting"}</p><p className="mt-0.5 text-xs text-muted">Summary, decisions and follow-ups from this recording</p></div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-insight-soft px-2.5 py-1.5 text-xs font-semibold text-insight"><Sparkles size={13} /> AI processed</span>
      </div>
      <div role="tablist" aria-label="Minutes sections" className="insight-tabs flex max-w-full gap-1 overflow-x-auto rounded-xl bg-subtle p-1">
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${tab === key ? "bg-panel text-primary shadow-sm" : "text-secondary hover:text-primary"}`}>{label}{counts[key] ? <span className="ml-1.5 rounded-full bg-insight-soft px-1.5 text-[10px] text-insight">{counts[key]}</span> : null}</button>)}
      </div>
    </div>
    <div className="mt-4">
      {isPending && <p className="text-sm text-muted">Loading minutes…</p>}
      {error && <p className="text-sm text-danger">Unable to load the minutes.</p>}
      {!isPending && !error && !data && <Empty>Minutes are not available for this call.</Empty>}
      {data && tab === "overview" && <div className="space-y-4">
        <div><Label>Summary</Label><p className="mt-1.5 rounded-xl bg-subtle p-4 text-sm leading-6 text-primary">{data.summary || "No summary available."}</p></div>
        <div><Label>Attendees</Label>{data.attendees.length
          ? <div className="mt-1.5 grid gap-2 sm:grid-cols-2">{data.attendees.map((person, index) => <div key={index} className="flex items-center gap-3 rounded-xl border border-soft bg-subtle/70 p-3"><span className="rounded-full bg-insight-soft p-2 text-insight"><User size={14} /></span><div className="min-w-0"><p className="truncate text-sm font-semibold text-primary">{person.name}</p><p className="truncate text-xs text-muted">{person.role ?? "Role not stated"}</p></div></div>)}</div>
          : <div className="mt-1.5"><Empty>No attendees were identified.</Empty></div>}</div>
      </div>}
      {data && tab === "topics" && <Bullets items={data.topics} empty="No topics were recorded." />}
      {data && tab === "decisions" && <Bullets items={data.decisions} empty="No decisions were explicitly agreed." />}
      {data && tab === "actions" && (data.action_items.length
        ? <div className="overflow-x-auto rounded-xl border border-soft"><table className="w-full min-w-[480px] text-left text-sm"><thead className="bg-subtle text-[11px] font-semibold uppercase tracking-wide text-muted"><tr><th className="px-3 py-2">Task</th><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Due</th><th className="px-3 py-2">Status</th></tr></thead><tbody className="divide-y divide-soft">{data.action_items.map((item, index) => <tr key={index}><td className="px-3 py-2.5 font-medium text-primary">{item.task}</td><td className={`px-3 py-2.5 ${item.owner ? "text-secondary" : "italic text-muted"}`}>{item.owner ?? "Not stated"}</td><td className={`whitespace-nowrap px-3 py-2.5 ${item.due_date ? "text-secondary" : "italic text-muted"}`}>{item.due_date ?? "Not stated"}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-[11px] font-semibold capitalize ${item.status === "done" ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>{item.status}</span></td></tr>)}</tbody></table></div>
        : <Empty>No action items were recorded.</Empty>)}
      {data && tab === "next" && <div className="space-y-3">
        <div className="flex items-center gap-3 rounded-xl border border-soft bg-subtle/70 p-4"><CalendarClock size={18} className="text-insight" /><div><Label>Next follow-up</Label><p className={`mt-0.5 text-sm font-semibold ${data.next_follow_up_date ? "text-primary" : "italic text-muted"}`}>{data.next_follow_up_date ?? "No follow-up date set"}</p></div></div>
        <div><Label>What happens next</Label><p className={`mt-1.5 rounded-xl bg-subtle p-4 text-sm leading-6 ${data.next_steps ? "text-primary" : "italic text-muted"}`}>{data.next_steps ?? "No next steps were recorded."}</p></div>
      </div>}
    </div>
  </div></div>;
}
