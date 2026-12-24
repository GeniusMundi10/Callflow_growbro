import { useState } from "react";
import type { Lead, PipelineStage } from "../../../contracts/crm";
import { STAGES, STAGE_LABEL } from "../../../lib/clientState";
import { PipelineView } from "../../crm/PipelinePage";
import type { Fixture } from ".";

// Every name and number here is made up.
const inDays = (days: number) => new Date(Date.now() + days * 864e5).toISOString();
const stages: PipelineStage[] = STAGES.map((key, sort) => ({ key, label: STAGE_LABEL[key], sort, kind: key === "won" ? "won" : key === "lost" ? "lost" : key === "nurturing" ? "paused" : "open" }));
const owners = [{ id: "p1", name: "Ravi Sample" }, { id: "p2", name: "Meera Example" }, { id: "p3", name: "Kabir Test" }];

type Row = [name: string | null, company: string | null, stage: string, value: number | null, owner: string | null, followUp: number | null, suggested?: string];
const ROWS: Row[] = [
  ["Asha Demo", "Demo Dental Care", "new", null, "p1", 1], [null, null, "new", null, null, null, "qualified"], ["Nila Trial", null, "new", 18000, "p2", -2],
  ["Omar Placeholder", "Sample Spices", "qualified", 45000, "p1", 0.2], ["Tara Specimen", "Test Tutors", "qualified", 120000, "p3", -4, "quoted"],
  ["Dev Mock", "Mock Motors", "quoted", 260000, "p2", 2], ["Lila Dummy", "Example Exports", "quoted", 87500, "p1", null, "negotiating"], ["Sam Fixture", null, "quoted", 32000, "p3", 5],
  ["Isha Example", "Specimen Solar", "negotiating", 540000, "p2", -1], ["Jai Test", "Trial Travels", "negotiating", 99000, "p1", 3],
  ["Ona Sample", null, "nurturing", 25000, "p3", 40], ["Uma Demo", "Placeholder Properties", "won", 310000, "p2", -3], ["Vik Trial", "Dummy Diagnostics", "won", 64000, "p1", null], ["Zoya Mock", null, "lost", 15000, "p3", -6],
];
const lead = ([display_name, company_name, stage_key, rupees, assigned_agent_id, followUp, suggested]: Row, i: number): Lead => {
  const phone_key = String(9810000100 + i);
  return { id: `l${i}`, phone_number: `+91${phone_key}`, phone_key, display_name, company_name, email: null, source: "Incoming call", stage_key, suggested_stage: suggested ?? null, stage_changed_at: inDays(-3), value_paise: rupees === null ? null : rupees * 100, assigned_agent_id, next_follow_up_at: followUp === null ? null : inDays(followUp), last_call_at: inDays(-i / 4), lost_reason: null, notes: null, created_at: inDays(-20), updated_at: inDays(-1) };
};
const LONG = "Example International Import, Export and General Trading Company (Western Region) Private Limited";
const many = Array.from({ length: 200 }, (_, i) => lead(i % 9 === 0 ? ["Customer With A Really Rather Long Name", LONG, ROWS[i % 14][2], 123456789, "p1", -i, "won"] : ROWS[i % 14], i));

/** ?view=refused: every move is turned down after a moment, to see the card go back and say why. */
function Pipeline({ view }: { view: string | null }) {
  const [leads, setLeads] = useState(() => (view === "empty" ? [] : view === "long" ? many : ROWS.map(lead)));
  const waiting = view === "loading" || view === "error";
  return <PipelineView stages={waiting ? undefined : stages} leads={waiting ? undefined : leads} owners={owners} error={view === "error"} timeZone="Asia/Kolkata" onRetry={() => {}} onOpen={() => {}} onAddLead={() => {}}
    onMove={async (moved, stage_key, lost_reason) => {
      if (view === "refused") { await new Promise((done) => window.setTimeout(done, 400)); throw new Error("Couldn't move that lead. Try again."); }
      setLeads((all) => all.map((l) => (l.id === moved.id ? { ...l, stage_key, suggested_stage: null, lost_reason: lost_reason ?? null } : l)));
    }} />;
}

const crm: Fixture = {
  screens: {
    "/admin/pipeline": (query) => <Pipeline view={query.get("view")} />,
    "/agent/pipeline": (query) => <Pipeline view={query.get("view")} />,
  },
};
export default crm;
