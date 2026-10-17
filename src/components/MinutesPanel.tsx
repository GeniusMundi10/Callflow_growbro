import { useQuery } from "@tanstack/react-query";
import { fetchCallMinutes, type CallMinutes } from "../lib/telephony";

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <div><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</p><div className="mt-1.5 text-sm text-secondary">{children}</div></div>;
const Bullets = ({ items }: { items: string[] }) => items.length ? <ul className="list-disc space-y-1 pl-5">{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <span className="text-muted">None recorded</span>;

/** Minutes of Meeting + next steps, shown instead of the sales insights for HR/Ops calls. */
export function MinutesPanel({ recordingId }: { recordingId: string }) {
  const { data, isPending, error } = useQuery<CallMinutes | null>({ queryKey: ["callMinutes", recordingId], queryFn: () => fetchCallMinutes(recordingId), staleTime: 5 * 60_000 });
  return <div className="border-t border-insight/10 bg-insight-soft/30 px-4 pb-5 pt-4 sm:px-5">
    <div className="space-y-4 rounded-2xl border border-line bg-panel p-4">
      {isPending && <p className="text-sm text-muted">Loading minutes…</p>}
      {error && <p className="text-sm text-danger">Unable to load the minutes.</p>}
      {!isPending && !error && !data && <p className="text-sm text-muted">Minutes are not available for this call.</p>}
      {data && <>
        <div><p className="text-sm font-semibold text-primary">{data.meeting_title ?? "Minutes of Meeting"}</p><p className="mt-1 text-sm text-secondary">{data.summary}</p></div>
        <Section title="Attendees">{data.attendees.length ? data.attendees.map((person) => person.role ? `${person.name} (${person.role})` : person.name).join(", ") : <span className="text-muted">None identified</span>}</Section>
        <Section title="Topics"><Bullets items={data.topics} /></Section>
        <Section title="Decisions"><Bullets items={data.decisions} /></Section>
        <Section title="Action items">{data.action_items.length ? <ul className="space-y-1.5">{data.action_items.map((item, index) => <li key={index} className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium text-primary">{item.task}</span><span className="text-xs text-muted">{[item.owner && `Owner: ${item.owner}`, item.due_date && `Due: ${item.due_date}`].filter(Boolean).join(" · ") || "No owner or date stated"}</span></li>)}</ul> : <span className="text-muted">None recorded</span>}</Section>
        <Section title="Next steps">{data.next_steps ?? <span className="text-muted">None recorded</span>}{data.next_follow_up_date && <p className="mt-1 text-xs text-muted">Next follow-up: {data.next_follow_up_date}</p>}</Section>
      </>}
    </div>
  </div>;
}
