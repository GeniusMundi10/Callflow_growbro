import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowsClockwise, Sparkle } from "@phosphor-icons/react";
import { AutoHeight, Segmented } from "../ledger/ui";
import { DESKTOP, useMediaQuery } from "../lib/useMediaQuery";
import { ReanalyzeFoot, type TaggingProps } from "./CallIntelligence";
import { TagEditor } from "./CallTags";
import { fetchCallMinutes, type CallMinutes } from "../lib/telephony";

type Tab = "summary" | "topics" | "decisions" | "actions" | "next" | "tags";

const TABS: { value: Tab; label: string }[] = [
  { value: "summary", label: "Summary" },
  { value: "topics", label: "Topics" },
  { value: "decisions", label: "Decisions" },
  { value: "actions", label: "Action items" },
  { value: "next", label: "Next steps" },
];

const Empty = ({ text }: { text: string }) => <div className="ci-param"><span className="e">{text}</span></div>;

/** One titled list in the same card design as the sales call-intelligence parameters. */
function ListCard({ label, items, empty }: { label: string; items: string[]; empty: string }) {
  return <div className="ci-card">
    <div className="ci-cardhead"><span className="cl-labelrow">{label} · {items.length}</span></div>
    {items.length ? items.map((item, index) => <div key={index} className="ci-param"><span className="n">{item}</span></div>) : <Empty text={empty} />}
  </div>;
}

/** Minutes of Meeting for an HR/Ops call. Same shell as CallIntelligence (header, segmented sections, scroller, reanalyze footer). */
export function MinutesPanel({ recordingId, onReanalyze, reanalyzing, canRetranscribe, tagging }: { recordingId: string; onReanalyze?: (retranscribe: boolean) => void; reanalyzing?: boolean; canRetranscribe?: boolean; tagging?: TaggingProps }) {
  const [tab, setTab] = useState<Tab>("summary");
  const desktop = useMediaQuery(DESKTOP);
  const { data, isPending, error } = useQuery<CallMinutes | null>({ queryKey: ["callMinutes", recordingId], queryFn: () => fetchCallMinutes(recordingId), staleTime: 5 * 60_000 });
  const tabs = tagging?.defs.length ? [...TABS, { value: "tags" as Tab, label: "Tags" }] : TABS; // every department's calls are tagged; the tags are shown and editable here too
  const stack = { display: "flex", flexDirection: "column", gap: desktop ? 16 : 12 } as const;

  return <div className="ci" data-busy={reanalyzing || undefined} aria-busy={reanalyzing || undefined}>
    <div className="ci-head">
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}><span className="ci-title">{data?.meeting_title ?? "Minutes of meeting"}</span><span className="ci-subt">Summary, decisions and next steps from this recording</span></div>
      <span className="ci-ai">{reanalyzing ? <><ArrowsClockwise size={14} className="cl-spin" />Reanalyzing…</> : <><Sparkle size={14} />AI processed</>}</span>
    </div>
    <Segmented label="Minutes sections" options={tabs} value={tab} onChange={setTab} />
    <AutoHeight max={desktop ? 460 : 380}>
      {tab === "tags" && tagging && <TagEditor {...tagging} />}
      {tab !== "tags" && isPending && <div className="ci-card"><Empty text="Loading minutes…" /></div>}
      {tab !== "tags" && !isPending && error && <div className="ci-card"><Empty text="Unable to load the minutes." /></div>}
      {tab !== "tags" && !isPending && !error && !data && <div className="ci-card"><Empty text="Minutes are not available for this call." /></div>}
      {data && tab === "summary" && <div style={stack}>
        <p className="ci-p">{data.summary || "No summary was recorded."}</p>
        <div className="ci-card">
          <div className="ci-cardhead"><span className="cl-labelrow">Attendees · {data.attendees.length}</span></div>
          {data.attendees.length ? data.attendees.map((person, index) => <div key={index} className="ci-param">
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}><span className="n">{person.name}</span>{person.role && <span className="e">{person.role}</span>}</div>
          </div>) : <Empty text="None identified" />}
        </div>
      </div>}
      {data && tab === "topics" && <ListCard label="Topics" items={data.topics} empty="None recorded" />}
      {data && tab === "decisions" && <ListCard label="Decisions" items={data.decisions} empty="None recorded" />}
      {data && tab === "actions" && <div className="ci-card">
        <div className="ci-cardhead"><span className="cl-labelrow">Action items · {data.action_items.length}</span><span className="cl-labelrow">{data.action_items.filter((item) => item.status === "done").length} done</span></div>
        {data.action_items.length ? data.action_items.map((item, index) => <div key={index} className="ci-param">
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <span className="n">{item.task}</span>
            <span className="e">{[item.owner && `Owner: ${item.owner}`, item.due_date && `Due: ${item.due_date}`].filter(Boolean).join(" · ") || "No owner or date stated"}</span>
          </div>
          <span className="s" data-s={item.status === "done" ? "hit" : "missed"}>{item.status === "done" ? "Done" : "Open"}</span>
        </div>) : <Empty text="None recorded" />}
      </div>}
      {data && tab === "next" && <div style={stack}>
        <p className="ci-p">{data.next_steps || "No next steps were recorded."}</p>
        <div className="ci-signal"><span className="cl-labelrow">Next follow-up</span><span>{data.next_follow_up_date ?? "Not set"}</span></div>
      </div>}
    </AutoHeight>
    {onReanalyze && <ReanalyzeFoot label="Minutes not right?" onReanalyze={onReanalyze} reanalyzing={reanalyzing} canRetranscribe={canRetranscribe} />}
  </div>;
}
