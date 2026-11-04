import { describe, expect, it } from "vitest";
import { effectiveTags, ranked, summarizeTags, type RecordingMeta, type TagRow } from "./tags";

const row = (recording_id: string, dimension: TagRow["dimension"], tag_key: string, source: TagRow["source"] = "ai"): TagRow => ({ recording_id, dimension, tag_key, source, note: null });
const meta: RecordingMeta[] = [
  { id: "a", agent_name: "Asha", started_at: "2026-10-26T10:00:00Z", created_at: "2026-10-26T10:00:00Z" },
  { id: "b", agent_name: "Ravi", started_at: "2026-10-20T10:00:00Z", created_at: "2026-10-20T10:00:00Z" },
  { id: "c", agent_name: "Asha", started_at: "2026-10-26T11:00:00Z", created_at: "2026-10-26T11:00:00Z" },
];
const rows: TagRow[] = [
  row("a", "call_type", "new_enquiry"), row("a", "service_line", "fssai"), row("a", "objection", "price_high"), row("a", "next_step", "callback"),
  row("b", "call_type", "follow_up"), row("b", "service_line", "fssai"), row("b", "objection", "none"), row("b", "next_step", "quotation"),
  row("c", "call_type", "voicemail_silent"), row("c", "objection", "none"), row("c", "next_step", "no_followup"),
];

describe("tag summaries", () => {
  it("a manual edit replaces the AI's tags for that dimension only", () => {
    const eff = effectiveTags([...rows, row("a", "service_line", "bis", "manual")]).get("a")!;
    expect(eff.service_line).toEqual(["bis"]);
    expect(eff.objection).toEqual(["price_high"]);
  });

  it("counts conversations vs noise and leaves 'none' objections out of the pain matrix", () => {
    const s = summarizeTags(rows, meta);
    expect([s.calls, s.conversations, s.noise]).toEqual([3, 2, 1]);
    expect(ranked(s.byDimension.service_line)).toEqual([["fssai", 2]]);
    expect(s.painMatrix.get("fssai")!.get("price_high")).toBe(1);
    expect(s.painMatrix.get("fssai")!.has("none")).toBe(false);
  });

  it("follow-ups are per agent and ignore voicemail calls", () => {
    const s = summarizeTags(rows, meta);
    expect(s.followUpsByAgent.get("Asha")!.get("callback")).toBe(1);
    expect(s.followUpsByAgent.get("Ravi")!.get("quotation")).toBe(1);
    expect(s.followUpsByAgent.get("Asha")!.has("no_followup")).toBe(false);
  });

  it("date and agent filters scope everything", () => {
    expect(summarizeTags(rows, meta, { since: "2026-10-25T00:00:00Z" }).calls).toBe(2);
    expect(summarizeTags(rows, meta, { agent: "Ravi" }).calls).toBe(1);
  });

  it("counts the leads to save per agent from their recommended actions, never 'none' and never voicemail", () => {
    const s = summarizeTags([...rows, row("a", "lead_action", "offer_discount"), row("b", "lead_action", "none"), row("c", "lead_action", "nurture")], meta);
    expect(s.rescueByAgent.get("Asha")!.get("offer_discount")).toBe(1);
    expect(s.rescueByAgent.get("Asha")!.has("nurture")).toBe(false); // c is voicemail
    expect(s.rescueByAgent.get("Ravi")!.size).toBe(0);
  });

  it("measures how often people changed the AI", () => {
    const s = summarizeTags([...rows, row("a", "service_line", "bis", "manual"), row("b", "service_line", "fssai", "manual")], meta);
    expect(s.aiTags).toBe(11);
    expect(s.corrected).toBe(1); // a changed; b's manual copy equals the AI's
  });
});
