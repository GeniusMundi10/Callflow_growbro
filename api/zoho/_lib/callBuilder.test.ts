import { describe, expect, it } from "vitest";
import {
  buildCall,
  buildZohoCallPayload,
  fingerprint,
  normalizePhone,
  phoneTail,
  pickDialIntent,
  recordingLink,
  verifyRecordingSignature,
  zohoDateTime,
  zohoDuration,
  type CdrRow,
  type DialIntent,
  type RecordingRow,
  type RouteHistoryRow,
  type RouteRow,
} from "./callBuilder.js";

function cdr(overrides: Partial<CdrRow>): CdrRow {
  return {
    record_key: "k",
    started_at: null,
    answered_at: null,
    ended_at: null,
    duration_seconds: 0,
    billable_seconds: 0,
    disposition: null,
    caller_name: null,
    caller_number: null,
    called_number: "s",
    direction: null,
    did_e164: null,
    outbound_did: null,
    source_name: null,
    agent_name: null,
    agent_number: null,
    extension: null,
    destination: null,
    linked_id: null,
    unique_id: null,
    created_at: "2026-09-28T07:30:00Z",
    ...overrides,
  };
}

const routes: RouteRow[] = [
  { did_e164: "+911144454643", source_name: "MDR Website", agent_name: "Deepak Prasad", agent_mobile: "9218182013" },
  { did_e164: "+911144454644", source_name: "LM Website", agent_name: "Sandeep", agent_mobile: "8585912731" },
];
const history: RouteHistoryRow[] = [
  { did_e164: "+911144454644", source_name: "LM Website", agent_name: "Sujal", agent_mobile: "9355700143", effective_from: "2026-09-01T00:00:00Z", effective_to: "2026-09-20T00:00:00Z" },
];

describe("phone helpers", () => {
  it("normalises Indian numbers in every format the PBX and Zoho use", () => {
    expect(normalizePhone("09899567160")).toBe("+919899567160");
    expect(normalizePhone("+91 98995 67160")).toBe("+919899567160");
    expect(normalizePhone("919899567160")).toBe("+919899567160");
    expect(normalizePhone("01144735757")).toBe("+911144735757");
    expect(normalizePhone("s")).toBeNull();
    expect(phoneTail("+919899567160")).toBe("9899567160");
  });
});

describe("buildCall", () => {
  it("collapses outbound CDR legs, keeps the customer as destination and resolves the agent from the DID route", () => {
    const rows = [
      cdr({ record_key: "a", started_at: "2026-09-28T07:28:51Z", duration_seconds: 0, disposition: "NO ANSWER", direction: "outbound", outbound_did: "+911144454644", caller_number: "+911144454644", destination: "+917872424102", extension: "205", linked_id: "1790580478.2865" }),
      cdr({ record_key: "b", started_at: "2026-09-28T07:27:58Z", duration_seconds: 52, disposition: "NO ANSWER", direction: "outbound", outbound_did: "+911144454644", caller_number: "+911144454644", destination: "+917872424102", extension: "205", linked_id: "1790580478.2865" }),
    ];
    const call = buildCall("1790580478.2865", rows, null, history, routes)!;
    expect(call.direction).toBe("outbound");
    expect(call.call_status).toBe("no_answer");
    expect(call.customer_number).toBe("+917872424102");
    expect(call.caller_number).toBe("+911144454644");
    expect(call.receiver_number).toBe("+917872424102");
    expect(call.agent_name).toBe("Sandeep");
    expect(call.started_at).toBe("2026-09-28T07:27:58.000Z");
    expect(call.billable_seconds).toBe(0);
  });

  it("uses the historical route owner at the time of the call", () => {
    const call = buildCall("x", [cdr({ started_at: "2026-09-10T10:00:00Z", disposition: "ANSWERED", billable_seconds: 30, direction: "outbound", outbound_did: "+911144454644", destination: "9876543210" })], null, history, routes)!;
    expect(call.agent_name).toBe("Sujal");
  });

  it("maps an answered inbound call with its recording", () => {
    const recording: RecordingRow = {
      id: "7b0b2c1e-3a4d-4f5e-8a6b-1c2d3e4f5a6b", linked_id: "1790579528.2776", filename: "inbound_x.wav", caller_number: "09899567160", called_did: "+911144454640",
      agent_name: "Abhishek Verma", agent_number: "+919218182015", direction: "inbound", call_status: "answered", disposition: "ANSWERED",
      started_at: "2026-09-28T07:12:08Z", answered_at: "2026-09-28T07:12:15Z", ended_at: null, duration_seconds: 26, billable_seconds: 19,
      storage_path: "2026/09/28/inbound_x.wav", upload_status: "uploaded", size_bytes: 90000, created_at: "2026-09-28T07:13:00Z",
    };
    const call = buildCall("1790579528.2776", [cdr({ started_at: "2026-09-28T07:12:08Z", answered_at: "2026-09-28T07:12:15Z", duration_seconds: 26, billable_seconds: 19, disposition: "ANSWERED", direction: "inbound", caller_number: "09899567160", did_e164: "+911144454640", source_name: "AEO Website", agent_name: "Abhishek Verma", agent_number: "+919218182015" })], recording, history, routes)!;
    expect(call.call_status).toBe("answered");
    expect(call.customer_number).toBe("+919899567160");
    expect(call.receiver_number).toBe("+911144454640");
    expect(call.recording_id).toBe(recording.id);
    expect(call.billable_seconds).toBe(19);
  });

  it("marks an unanswered inbound call as missed", () => {
    const call = buildCall("m", [cdr({ disposition: "NO ANSWER", direction: "inbound", caller_number: "9811111111", did_e164: "+911144454643", started_at: "2026-09-28T08:00:00Z" })], null, [], routes)!;
    expect(call.call_status).toBe("missed");
    expect(call.agent_name).toBe("Deepak Prasad");
  });
});

describe("Zoho payload", () => {
  const call = buildCall("1790580308.2845", [cdr({ started_at: "2026-09-28T07:25:08Z", answered_at: "2026-09-28T07:25:31Z", duration_seconds: 32, billable_seconds: 9, disposition: "ANSWERED", direction: "outbound", outbound_did: "+911144454643", destination: "+919899567160" })], null, [], routes)!;

  it("formats IST datetimes and mm:ss durations the way Zoho expects", () => {
    expect(zohoDateTime("2026-09-28T07:25:08Z")).toBe("2026-09-28T12:55:08+05:30");
    expect(zohoDuration(9)).toBe("00:09");
    expect(zohoDuration(3725)).toBe("62:05");
  });

  it("links a Contact via Who_Id and its Account via What_Id like SmartDial does", () => {
    const payload = buildZohoCallPayload(call, {
      ownerId: "233017000061051001",
      link: { module: "Contacts", id: "233017000060145658", name: "Nitish mishra", accountId: "233017000060145657" },
      recordingUrl: "https://example.test/api/zoho/recording?id=1&sig=2",
      aiSummary: "Wants a quote.",
      notes: "Call back Monday",
    });
    expect(payload).toMatchObject({
      Call_Type: "Outbound",
      Outgoing_Call_Status: "Completed",
      Call_Start_Time: "2026-09-28T12:55:08+05:30",
      Call_Duration: "00:09",
      From_Number__s: "+911144454643",
      To_Number__s: "+919899567160",
      Owner: { id: "233017000061051001" },
      Who_Id: { id: "233017000060145658" },
      What_Id: { id: "233017000060145657" },
      $se_module: "Accounts",
      CallFlow_Call_ID: "1790580308.2845",
      CallFlow_Disposition: "ANSWERED",
    });
    expect(payload.Subject).toBe("[CallFlow] Outgoing call to Nitish mishra (+919899567160)");
    expect(payload.CallFlow_Summary).toContain("Call back Monday");
    expect(payload.Description).toContain("not SmartDial");
  });

  it("links a Lead through What_Id + $se_module and changes fingerprint when notes change", () => {
    const context = { ownerId: null, link: { module: "Leads" as const, id: "233017000060121157", name: "Herbal Care" }, recordingUrl: null, aiSummary: null, notes: null };
    const first = buildZohoCallPayload(call, context);
    expect(first).toMatchObject({ What_Id: { id: "233017000060121157" }, $se_module: "Leads" });
    expect(first.Owner).toBeUndefined();
    expect(fingerprint(first)).toBe(fingerprint(buildZohoCallPayload(call, context)));
    expect(fingerprint(first)).not.toBe(fingerprint(buildZohoCallPayload(call, { ...context, notes: "new" })));
  });
});

describe("recording links", () => {
  it("round-trips a signature and rejects tampering", () => {
    const id = "7b0b2c1e-3a4d-4f5e-8a6b-1c2d3e4f5a6b";
    const link = new URL(recordingLink("https://cf.example/", id, "secret"));
    expect(link.pathname).toBe("/api/zoho/recording");
    const sig = link.searchParams.get("sig")!;
    expect(verifyRecordingSignature(id, sig, "secret")).toBe(true);
    expect(verifyRecordingSignature(id, sig, "other")).toBe(false);
    expect(verifyRecordingSignature("7b0b2c1e-3a4d-4f5e-8a6b-1c2d3e4f5a6c", sig, "secret")).toBe(false);
    expect(link.toString().length).toBeLessThan(255);
  });
});

describe("pickDialIntent", () => {
  const call = buildCall("d", [cdr({ started_at: "2026-09-28T07:25:08Z", disposition: "ANSWERED", direction: "outbound", outbound_did: "+911144454643", destination: "+919899567160" })], null, [], routes)!;
  const intent = (overrides: Partial<DialIntent>): DialIntent => ({ id: "i", agent_name: "Deepak Prasad", phone_e164: "+919899567160", zoho_module: "Leads", zoho_record_id: "123456", zoho_record_name: null, created_at: "2026-09-28T07:24:40Z", consumed_call_key: null, ...overrides });

  it("prefers the calling agent's recent unused click-to-call", () => {
    const picked = pickDialIntent(call, [intent({ id: "other", agent_name: "Kunal", created_at: "2026-09-28T07:25:00Z" }), intent({ id: "mine" })]);
    expect(picked?.id).toBe("mine");
  });

  it("ignores stale, consumed or different-number intents", () => {
    expect(pickDialIntent(call, [intent({ created_at: "2026-09-28T06:00:00Z" })])).toBeNull();
    expect(pickDialIntent(call, [intent({ consumed_call_key: "x" })])).toBeNull();
    expect(pickDialIntent(call, [intent({ phone_e164: "+919000000000" })])).toBeNull();
  });
});
