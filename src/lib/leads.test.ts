import { describe, expect, it } from "vitest";
import { buildLeadRows, customerNumber, followUpDue, leadKey, summarizeLead, visibleTo } from "./leads";
import type { LiveCall, RecordingSummary } from "./telephony";

const rec = (id: string, caller: string, agent: string, at: string): RecordingSummary => ({ id, filename: `${id}.wav`, started_at: at, created_at: at, called_did: null, caller_name: null, caller_number: caller, client_name: null, source_name: null, agent_name: agent, agent_number: null, upload_status: "uploaded" });

describe("leads", () => {
  it("keys every number format on the last 10 digits", () => {
    expect(new Set(["+919876543210", "919876543210", "09876543210", "9876543210"].map(leadKey))).toEqual(new Set(["9876543210"]));
  });

  it("groups recordings per number with the newest signal and stored owner", () => {
    const rows = buildLeadRows(
      [rec("a", "+919876543210", "Priya", "2026-10-03T10:00:00Z"), rec("b", "09876543210", "Arjun", "2026-10-20T10:00:00Z"), rec("c", "+911111111111", "Priya", "2026-10-10T10:00:00Z")],
      [{ recording_id: "a", lead_temperature: "cold", next_follow_up_date: null, company_name: "Old Co", created_at: "2026-10-03T11:00:00Z" }, { recording_id: "b", lead_temperature: "hot", next_follow_up_date: "2026-10-21", company_name: "Kestrel", created_at: "2026-10-20T11:00:00Z" }],
      [{ phone_number: "+919876543210", assigned_agent_id: "arjun-id" }],
    );
    expect(rows.map((row) => row.key)).toEqual(["9876543210", "1111111111"]);
    expect(rows[0]).toMatchObject({ calls: 2, temperature: "hot", company: "Kestrel", agents: ["Priya", "Arjun"], assignedAgentId: "arjun-id", lastCall: "2026-10-20T10:00:00Z" });
    // Owned by Arjun: Priya no longer sees it even though she called; the unowned lead stays with whoever called.
    expect(visibleTo(rows[0], { id: "priya-id", name: "Priya" })).toBe(false);
    expect(visibleTo(rows[0], { id: "arjun-id", name: "Arjun" })).toBe(true);
    expect(visibleTo(rows[1], { id: "priya-id", name: "priya" })).toBe(true);
    expect(visibleTo(rows[1], null)).toBe(true);
  });

  it("files a phone-synced outgoing call under the customer, not the agent's own mobile", () => {
    const synced = { ...rec("s1", "+919218182011", "Saiansh Arora", "2026-10-21T11:52:00Z"), agent_number: "+919218182011", called_did: "+916378395335" };
    const pbx = { ...rec("p1", "+918534072442", "Saiansh Arora", "2026-10-21T11:43:00Z"), agent_number: "+919218182011", called_did: "+911144454641" };
    expect(customerNumber(synced)).toBe("+916378395335");
    expect(customerNumber(pbx)).toBe("+918534072442");
    const rows = buildLeadRows([synced, pbx, rec("x", "+919218182011", "Deepak", "2026-10-20T10:00:00Z")], [], [], ["9218182011"]);
    expect(rows.map((row) => row.key)).toEqual(["6378395335", "8534072442"]); // the agent's own number is not a lead
  });

  it("only counts parseable follow-up dates up to the end of today (IST)", () => {
    const now = Date.parse("2026-10-22T06:00:00Z");
    expect(followUpDue("2026-10-22", now)).toBe(true);
    expect(followUpDue("2026-10-01", now)).toBe(true);
    expect(followUpDue("2026-10-24", now)).toBe(false);
    expect(followUpDue("next week", now)).toBe(false);
    expect(followUpDue(null, now)).toBe(false);
  });

  it("summarises connected, missed, talk time and agents", () => {
    const call = (agent: string, at: string, disposition: string, seconds: number) => ({ agent_name: agent, started_at: at, created_at: at, disposition, billable_seconds: seconds, analysis: null }) as unknown as LiveCall;
    const summary = summarizeLead([call("Arjun", "2026-10-20T10:00:00Z", "ANSWERED", 300), call("Priya", "2026-10-05T10:00:00Z", "NO ANSWER", 0), call("Priya", "2026-10-03T10:00:00Z", "ANSWERED", 200)]);
    expect(summary).toMatchObject({ calls: 3, connected: 2, missed: 1, talk: 500, first: "2026-10-03T10:00:00Z", last: "2026-10-20T10:00:00Z" });
    expect(summary.agents.map((agent) => [agent.name, agent.calls])).toEqual([["Arjun", 1], ["Priya", 2]]);
  });
});
