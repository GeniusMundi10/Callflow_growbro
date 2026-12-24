import { beforeEach, describe, expect, it } from "vitest";
import { buildTagSchema, loadTagDefs, normalizeTags, resetTagDefsCache, saveAiTags, saveManualTags, skippedCallTags, tagCall, tagSystemPrompt, type TagContext, type TagDef } from "./callTags.js";
import { SKIP_TOO_SHORT, SKIP_UNREADABLE } from "./callFilter.js";
import { COMPANY_A, COMPANY_B, fakeDb, type Store } from "./fakeDb.js";

const def = (dimension: TagDef["dimension"], key: string): TagDef => ({ dimension, key, label: key, description: `${key} description` });
const defs: TagDef[] = [
  def("call_type", "new_enquiry"), def("call_type", "voicemail_silent"), def("call_type", "wrong_number"),
  def("service_line", "fssai"), def("service_line", "cosmetics"), def("service_line", "other"),
  def("objection", "none"), def("objection", "price_high"), def("objection", "other"),
  def("next_step", "callback"), def("next_step", "no_followup"),
];

const ctx: TagContext = { openAiKey: "k", profile: { name: "Acme", about: "", services: [], scoringNotes: "", keyTerms: [] } };

beforeEach(() => resetTagDefsCache());

describe("tag schema and normalisation", () => {
  it("the strict schema's enums are exactly the active vocabulary", () => {
    const props = buildTagSchema(defs).json_schema.schema.properties as Record<string, any>;
    expect(props.callType.enum).toEqual(["new_enquiry", "voicemail_silent", "wrong_number"]);
    expect(props.serviceLines.items.enum).toEqual(["fssai", "cosmetics", "other"]);
    expect(props.objections.items.enum).toEqual(["none", "price_high", "other"]);
    expect(props.nextSteps.items.enum).toEqual(["callback", "no_followup"]);
  });

  it("drops keys outside the vocabulary and de-duplicates", () => {
    const rows = normalizeTags({ callType: "new_enquiry", serviceLines: ["fssai", "fssai", "made_up"], objections: ["price_high"], nextSteps: ["callback"] }, defs)!;
    expect(rows.filter((r) => r.dimension === "service_line").map((r) => r.tag_key)).toEqual(["fssai"]);
  });

  it("rejects a result without a valid call type", () => {
    expect(normalizeTags({ callType: "nonsense", serviceLines: ["fssai"] }, defs)).toBeNull();
    expect(normalizeTags({}, defs)).toBeNull();
  });

  it("defaults objection to none and next step to no_followup, and never mixes them with real values", () => {
    const empty = normalizeTags({ callType: "new_enquiry", serviceLines: [], objections: [], nextSteps: [] }, defs)!;
    expect(empty.filter((r) => r.dimension === "objection").map((r) => r.tag_key)).toEqual(["none"]);
    expect(empty.filter((r) => r.dimension === "next_step").map((r) => r.tag_key)).toEqual(["no_followup"]);
    const mixed = normalizeTags({ callType: "new_enquiry", objections: ["none", "price_high"], nextSteps: ["no_followup", "callback"] }, defs)!;
    expect(mixed.filter((r) => r.dimension === "objection").map((r) => r.tag_key)).toEqual(["price_high"]);
    expect(mixed.filter((r) => r.dimension === "next_step").map((r) => r.tag_key)).toEqual(["callback"]);
  });

  it("a voicemail or wrong number has no service line, and 'other' keeps what the model heard", () => {
    expect(normalizeTags({ callType: "voicemail_silent", serviceLines: ["fssai"] }, defs)!.some((r) => r.dimension === "service_line")).toBe(false);
    const other = normalizeTags({ callType: "new_enquiry", serviceLines: ["other"], serviceOther: " weighing machine licence " }, defs)!.find((r) => r.tag_key === "other")!;
    expect(other.note).toBe("weighing machine licence");
  });

  it("skipped calls: short, silent and unclear are voicemail_silent; unreadable audio gets nothing", () => {
    expect(skippedCallTags(SKIP_TOO_SHORT)!.find((r) => r.dimension === "call_type")!.tag_key).toBe("voicemail_silent");
    expect(skippedCallTags(SKIP_UNREADABLE)).toBeNull();
  });
});

describe("recommended action (never lose a recoverable lead)", () => {
  const withActions: TagDef[] = [...defs, def("objection", "cheaper_option"), def("objection", "eligibility"), def("lead_action", "offer_discount"), def("lead_action", "negotiate"), def("lead_action", "educate"), def("lead_action", "nurture"), def("lead_action", "none"), def("call_type", "existing_client"), def("call_type", "price_negotiation")];
  const actionsOf = (raw: Parameters<typeof normalizeTags>[0]) => normalizeTags(raw, withActions)!.filter((r) => r.dimension === "lead_action").map((r) => r.tag_key);

  it("a price objection that the model left without an action still gets offer_discount", () => {
    expect(actionsOf({ callType: "price_negotiation", serviceLines: ["fssai"], objections: ["price_high"], nextSteps: [], leadActions: ["none"] })).toEqual(["offer_discount"]);
    expect(actionsOf({ callType: "new_enquiry", objections: ["cheaper_option"], nextSteps: [] })).toEqual(["negotiate"]);
    expect(actionsOf({ callType: "new_enquiry", objections: ["eligibility", "price_high"], leadActions: [] })).toEqual(["educate", "offer_discount"]);
  });

  it("keeps what the model chose, and drops 'none' when it chose a real action", () => {
    expect(actionsOf({ callType: "new_enquiry", objections: ["price_high"], leadActions: ["none", "negotiate"] })).toEqual(["negotiate"]);
  });

  it("no action for voicemail, wrong numbers, existing-client service or a call without objections", () => {
    expect(actionsOf({ callType: "voicemail_silent", objections: ["price_high"] })).toEqual(["none"]);
    expect(actionsOf({ callType: "existing_client", objections: ["price_high"] })).toEqual(["none"]);
    expect(actionsOf({ callType: "new_enquiry", objections: [] })).toEqual(["none"]);
  });

  it("an unrelated call has no services or actions; a customer who declined is a conversation that gets 'nurture'", () => {
    const types: TagDef[] = [...withActions, def("call_type", "unrelated"), def("call_type", "not_interested")];
    const rows = (raw: Parameters<typeof normalizeTags>[0]) => normalizeTags(raw, types)!;
    const unrelated = rows({ callType: "unrelated", serviceLines: ["fssai"], objections: ["price_high"], leadActions: ["negotiate"] });
    expect(unrelated.some((r) => r.dimension === "service_line")).toBe(false);
    expect(unrelated.filter((r) => r.dimension === "lead_action").map((r) => r.tag_key)).toEqual(["none"]);
    const declined = rows({ callType: "not_interested", serviceLines: ["fssai"], objections: ["none"], leadActions: ["none"] });
    expect(declined.filter((r) => r.dimension === "service_line").map((r) => r.tag_key)).toEqual(["fssai"]);
    expect(declined.filter((r) => r.dimension === "lead_action").map((r) => r.tag_key)).toEqual(["nurture"]);
  });

  it("without lead_action in the vocabulary (migration not applied) nothing about it is sent or saved", () => {
    const schema = buildTagSchema(defs).json_schema.schema as { properties: Record<string, unknown>; required: string[] };
    expect(schema.properties.leadActions).toBeUndefined();
    expect(schema.required).not.toContain("leadActions");
    expect(normalizeTags({ callType: "new_enquiry", objections: ["price_high"] }, defs)!.some((r) => r.dimension === "lead_action")).toBe(false);
    const full = buildTagSchema(withActions).json_schema.schema as { properties: Record<string, any>; required: string[] };
    expect(full.properties.leadActions.items.enum).toEqual(["offer_discount", "negotiate", "educate", "nurture", "none"]);
    expect(full.required).toContain("leadActions");
  });
});

describe("tag I/O", () => {
  const vocabulary = (company_id: string, keys: TagDef[] = defs) => keys.map((row) => ({ ...row, company_id, active: true }));

  it("no vocabulary (or a failed read) means tagging is skipped, not an error", async () => {
    const db = fakeDb(COMPANY_A, {});
    expect(await loadTagDefs(db)).toBeNull();
    resetTagDefsCache();
    db.query = async () => { throw new Error("boom"); };
    expect(await tagCall(db, "r1", { transcript: "hello" }, Date.now() + 60_000, ctx)).toBeNull();
  });

  it("the cached vocabulary of one company is never handed to another", async () => {
    const store: Store = { call_tag_defs: [...vocabulary(COMPANY_A), ...vocabulary(COMPANY_B, [def("call_type", "appointment")])] };
    expect((await loadTagDefs(fakeDb(COMPANY_A, store)))!.length).toBe(defs.length);
    expect((await loadTagDefs(fakeDb(COMPANY_B, store)))!.map((row) => row.key)).toEqual(["appointment"]);
  });

  it("saving AI tags replaces only this company's AI rows", async () => {
    const row = (source: string, company_id = COMPANY_A) => ({ company_id, recording_id: "rec-1", dimension: "call_type", tag_key: "wrong_number", source });
    const store: Store = { call_tags: [row("ai"), row("manual"), row("ai", COMPANY_B)] };
    await saveAiTags(fakeDb(COMPANY_A, store), "rec-1", [{ dimension: "call_type", tag_key: "new_enquiry", note: null }], 0.8);
    expect(store.call_tags.map((r) => [r.company_id, r.source, r.tag_key])).toEqual([[COMPANY_A, "manual", "wrong_number"], [COMPANY_B, "ai", "wrong_number"], [COMPANY_A, "ai", "new_enquiry"]]);
    expect(store.call_tags[2]).toMatchObject({ recording_id: "rec-1", confidence: 0.8 });
  });

  it("manual edits: one call type, valid keys only, null resets to the AI's tags", async () => {
    const store: Store = {};
    const db = fakeDb(COMPANY_A, store);
    await expect(saveManualTags(db, "rec-1", "call_type", ["new_enquiry", "wrong_number"], "Asha", defs)).rejects.toThrow(/exactly one/);
    await expect(saveManualTags(db, "rec-1", "service_line", ["nonsense"], "Asha", defs)).rejects.toThrow(/at least one/);
    await saveManualTags(db, "rec-1", "service_line", null, "Asha", defs);
    expect(db.calls).toHaveLength(1); // only the delete: the AI's rows show again
    await saveManualTags(db, "rec-1", "service_line", ["cosmetics", "fssai"], "Asha", defs);
    expect(store.call_tags.map((r) => [r.tag_key, r.source, r.set_by])).toEqual([["cosmetics", "manual", "Asha"], ["fssai", "manual", "Asha"]]);
  });

  it("the prompt names the company it was given and lists its services", () => {
    const prompt = tagSystemPrompt(defs, { ...ctx.profile, services: ["repairs: Pump repairs"] });
    expect(prompt).toContain("You tag calls for Acme.");
    expect(prompt).toContain("- repairs: Pump repairs");
    expect(prompt).not.toMatch(/\bE[L]T\b/);
  });
});
