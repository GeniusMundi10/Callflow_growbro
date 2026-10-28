import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTagSchema, estimateTagTokens, loadTagDefs, normalizeTags, resetTagDefsCache, saveAiTags, saveManualTags, skippedCallTags, tagCall, type TagContext, type TagDef } from "./callTags.js";
import { SKIP_TOO_SHORT, SKIP_UNREADABLE } from "./callFilter.js";

const def = (dimension: TagDef["dimension"], key: string): TagDef => ({ dimension, key, label: key, description: `${key} description` });
const defs: TagDef[] = [
  def("call_type", "new_enquiry"), def("call_type", "voicemail_silent"), def("call_type", "wrong_number"),
  def("service_line", "fssai"), def("service_line", "cosmetics"), def("service_line", "other"),
  def("objection", "none"), def("objection", "price_high"), def("objection", "other"),
  def("next_step", "callback"), def("next_step", "no_followup"),
];

const ctxWith = (respond: (path: string, init?: RequestInit) => unknown) => {
  const request = vi.fn(async (path: string, init?: RequestInit) => ({ ok: true, json: async () => respond(path, init), text: async () => "" }) as unknown as Response);
  return { ctx: { request, openAiKey: "k" } as TagContext, request };
};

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

  it("estimates tokens with a cap so a huge transcript cannot blow up the dry run", () => {
    expect(estimateTagTokens(3_500).input).toBe(1_900);
    expect(estimateTagTokens(10_000_000).input).toBe(estimateTagTokens(20_000).input);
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
  it("no vocabulary table yet (migration not applied) means tagging is skipped, not an error", async () => {
    const { ctx } = ctxWith(() => { throw new Error("relation does not exist"); });
    expect(await loadTagDefs(ctx)).toBeNull();
    expect(await tagCall(ctx, "r1", { transcript: "hello" }, Date.now() + 60_000)).toBeNull();
  });

  it("saving AI tags replaces only the AI rows", async () => {
    const { ctx, request } = ctxWith(() => ({}));
    await saveAiTags(ctx, "rec-1", [{ dimension: "call_type", tag_key: "new_enquiry", note: null }], 0.8);
    const [del, post] = request.mock.calls;
    expect(del[0]).toContain("source=eq.ai");
    expect(del[1]?.method).toBe("DELETE");
    expect(JSON.parse(String(post[1]?.body))[0]).toMatchObject({ recording_id: "rec-1", source: "ai", confidence: 0.8 });
  });

  it("manual edits: one call type, valid keys only, null resets to the AI's tags", async () => {
    const { ctx, request } = ctxWith(() => ({}));
    await expect(saveManualTags(ctx, "rec-1", "call_type", ["new_enquiry", "wrong_number"], "a@b.c", defs)).rejects.toThrow(/exactly one/);
    await expect(saveManualTags(ctx, "rec-1", "service_line", ["nonsense"], "a@b.c", defs)).rejects.toThrow(/at least one/);
    request.mockClear();
    await saveManualTags(ctx, "rec-1", "service_line", null, "a@b.c", defs);
    expect(request).toHaveBeenCalledTimes(1); // only the delete: the AI's rows show again
    request.mockClear();
    await saveManualTags(ctx, "rec-1", "service_line", ["cosmetics", "fssai"], "a@b.c", defs);
    expect(JSON.parse(String(request.mock.calls[1][1]?.body)).map((r: any) => [r.tag_key, r.source, r.set_by])).toEqual([["cosmetics", "manual", "a@b.c"], ["fssai", "manual", "a@b.c"]]);
  });
});
