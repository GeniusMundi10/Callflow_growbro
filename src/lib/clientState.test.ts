import { describe, expect, it } from "vitest";
import { deriveClientState, stageAfter, type Override, type StateCall } from "./clientState";
import type { CallTags } from "./tags";

let n = 0;
const call = (day: number, tags: CallTags, agent = "Asha"): StateCall => ({ id: `c${++n}`, at: `2026-10-${String(day).padStart(2, "0")}T10:00:00Z`, agent, tags });
const enquiry = (extra: CallTags = {}): CallTags => ({ call_type: ["new_enquiry"], service_line: ["bis"], objection: ["none"], next_step: ["callback"], lead_action: ["qualify"], ...extra });

describe("stage moves along the funnel", () => {
  it("a stated requirement qualifies, a promised quotation quotes, price pushback after a quote negotiates", () => {
    const s = deriveClientState([
      call(1, enquiry()),
      call(3, enquiry({ call_type: ["follow_up"], next_step: ["quotation"] })),
      call(6, enquiry({ call_type: ["follow_up"], objection: ["price_high"], next_step: ["no_followup"], lead_action: ["offer_discount"] })),
    ]);
    expect(s.history.map((e) => `${e.from}>${e.to}`)).toEqual(["new>qualified", "qualified>quoted", "quoted>negotiating"]);
    expect(s.stage).toBe("negotiating");
    expect(s.movement).toBe("progress");
    expect(s.openObjections).toEqual(["price_high"]);
    expect(s.actions).toEqual(["offer_discount"]);
  });

  it("an existing-client call means the lead was won", () => {
    expect(deriveClientState([call(1, enquiry()), call(9, { call_type: ["existing_client"], service_line: ["bis"] })]).stage).toBe("won");
  });

  it("voicemail, wrong numbers and internal calls never move a client", () => {
    const s = deriveClientState([call(1, enquiry()), call(2, { call_type: ["voicemail_silent"], service_line: [], objection: ["price_high"], lead_action: ["nurture"] })]);
    expect(s.stage).toBe("qualified");
    expect(s.history).toHaveLength(1);
  });

  it("'not ready now' steps back to Nurturing, and new evidence brings the client back where they were", () => {
    const s = deriveClientState([
      call(1, enquiry({ next_step: ["quotation"] })),
      call(4, enquiry({ call_type: ["follow_up"], objection: ["needs_time"], lead_action: ["nurture"], next_step: ["no_followup"] })),
    ]);
    expect(s.stage).toBe("nurturing");
    expect(s.movement).toBe("regress");
    const back = deriveClientState([
      call(1, enquiry({ next_step: ["quotation"] })),
      call(4, enquiry({ call_type: ["follow_up"], objection: ["needs_time"], lead_action: ["nurture"] })),
      call(20, enquiry({ call_type: ["price_negotiation"], objection: ["price_high"], lead_action: ["negotiate"] })),
    ]);
    expect(back.stage).toBe("negotiating");
    expect(back.history.at(-1)!.why).toMatch(/^back on/);
  });

  it("a nurturing client re-engaging (a meeting is agreed) goes back to where they were", () => {
    const s = deriveClientState([
      call(1, enquiry({ next_step: ["quotation"] })),
      call(4, enquiry({ call_type: ["follow_up"], objection: ["needs_time"], lead_action: ["nurture"], next_step: ["no_followup"] })),
      call(15, enquiry({ call_type: ["follow_up"], service_line: ["bis"], objection: ["none"], next_step: ["meeting"], lead_action: ["qualify"] })),
    ]);
    expect(s.history.map((e) => `${e.from}>${e.to}`)).toEqual(["new>quoted", "quoted>nurturing", "nurturing>quoted"]);
    expect(s.stage).toBe("quoted");
    expect(s.movement).toBe("progress");
  });

  it("a client who engaged and then says no is paused; a lead that never engaged stays new", () => {
    const declined: CallTags = { call_type: ["not_interested"], service_line: [], objection: ["none"], lead_action: ["nurture"] };
    expect(deriveClientState([call(1, enquiry()), call(5, declined)]).stage).toBe("nurturing");
    expect(deriveClientState([call(1, declined)]).stage).toBe("new");
  });

  it("a nurturing client stays put on a call that adds nothing new", () => {
    expect(stageAfter("nurturing", "quoted", { call_type: ["follow_up"], service_line: [], objection: ["none"], lead_action: ["none"] }).stage).toBe("nurturing");
  });

  it("does not regress or flap on repeated calls with the same evidence", () => {
    const s = deriveClientState([call(1, enquiry()), call(2, enquiry()), call(3, enquiry())]);
    expect(s.history).toHaveLength(1);
    expect(s.stage).toBe("qualified");
  });
});

describe("what the client currently has", () => {
  const calls = [
    call(1, enquiry({ service_line: ["fssai"], objection: ["price_high"] })),
    call(5, enquiry({ call_type: ["follow_up"], service_line: ["cosmetics"], objection: ["none"], next_step: ["send_details"], lead_action: ["educate"] })),
  ];
  it("services accumulate, objections are the latest conversation's, next steps and actions are the latest call's", () => {
    const s = deriveClientState(calls);
    expect(s.services.sort()).toEqual(["cosmetics", "fssai"]);
    expect(s.openObjections).toEqual([]); // the last call raised none
    expect(s.nextSteps).toEqual(["send_details"]);
    expect(s.actions).toEqual(["educate"]);
  });
});

describe("manual overrides", () => {
  const base = [call(1, enquiry()), call(3, enquiry({ call_type: ["follow_up"], next_step: ["quotation"] }))];
  const set = (tag_key: string, set_at: string): Override => ({ dimension: "stage", tag_key, action: "set", set_by: "p@x.com", set_at });

  it("a manual stage wins, and says so", () => {
    const s = deriveClientState(base, [set("lost", "2026-10-04T00:00:00Z")]);
    expect(s.stage).toBe("lost");
    expect(s.stageSource).toBe("manual");
    expect(s.suggestion).toBeNull();
  });

  it("a later call that disagrees becomes a suggestion; the override stays in force", () => {
    const s = deriveClientState([...base, call(9, enquiry({ call_type: ["price_negotiation"], objection: ["price_high"] }))], [set("lost", "2026-10-04T00:00:00Z")]);
    expect(s.stage).toBe("lost");
    expect(s.suggestion).toMatchObject({ stage: "negotiating" });
  });

  it("an earlier disagreeing call is forgotten once a newer call agrees again", () => {
    const calls = [...base, call(9, enquiry({ call_type: ["follow_up"], objection: ["needs_time"], lead_action: ["nurture"] })), call(16, enquiry({ call_type: ["price_negotiation"], objection: ["price_high"] }))];
    expect(deriveClientState(calls, [set("negotiating", "2026-10-04T00:00:00Z")]).suggestion).toBeNull();
  });

  it("a later call that agrees with the override raises no suggestion", () => {
    const s = deriveClientState([...base, call(9, enquiry({ call_type: ["price_negotiation"], objection: ["price_high"] }))], [set("negotiating", "2026-10-04T00:00:00Z")]);
    expect(s.suggestion).toBeNull();
  });

  it("a resolved objection stays resolved until a later call raises it again", () => {
    const withObjection = [call(1, enquiry({ objection: ["price_high"] }))];
    const resolve: Override = { dimension: "objection", tag_key: "price_high", action: "resolve", set_by: null, set_at: "2026-10-02T00:00:00Z" };
    expect(deriveClientState(withObjection, [resolve]).openObjections).toEqual([]);
    expect(deriveClientState([...withObjection, call(8, enquiry({ call_type: ["follow_up"], objection: ["price_high"] }))], [resolve]).openObjections).toEqual(["price_high"]);
  });

  it("a removed service comes back only if a later call mentions it again", () => {
    const remove: Override = { dimension: "service_line", tag_key: "bis", action: "remove", set_by: null, set_at: "2026-10-02T00:00:00Z" };
    expect(deriveClientState([call(1, enquiry())], [remove]).services).toEqual([]);
    expect(deriveClientState([call(1, enquiry()), call(8, enquiry({ call_type: ["follow_up"] }))], [remove]).services).toEqual(["bis"]);
  });
});
