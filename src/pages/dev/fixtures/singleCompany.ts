import type { LiveCall } from "../../../lib/telephony";

// Dev-only sample data for the single-company screens in the harness (rows mirror the reference call-log artboards). Never imported by the app.
const day = new Date(Date.now() - 24 * 3600 * 1000);
const at = (h: number, m: number) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString(); };

const METRICS: [string, string, string, boolean][] = [
  ["Knowledge impartation", "KI", "knowledge_impartation", false], ["Price justification handling", "PJ", "price_justification", false], ["Negotiations", "NEG", "negotiations", false],
  ["Existing client references", "ECR", "existing_client_references", false], ["Similar products served", "SPS", "similar_products", false], ["Similar state/city served", "SSS", "similar_state_city", false],
  ["Similar industry served", "SIS", "similar_industry", false], ["Relevant upselling", "UP", "upselling", false], ["Relevant achievements/case studies", "CS", "case_studies", false],
  ["Subtle expansion of fear", "SEF", "subtle_fear", false], ["Legal padded benefits", "LPB", "legal_benefits", false], ["Language matching", "LM", "language_matching", true],
  ["Confidence inducement", "CI", "confidence_inducement", true], ["Dead air and senior help", "DASH", "dead_air", true], ["Documentation assurance", "DA", "documentation", true], ["Impatient or rude tone", "IT", "tone", true],
];
const metric_evaluations = METRICS.map(([label, prefix, metricId, hit]) => ({ metricId, label, prefix, mandatory: false, weight: 1, triggerPresent: null, status: hit ? "hit" : "not_applicable", evidence: null, reasoning: null, confidence: 1 }));

const analysis = {
  id: "an-2", recording_id: "rec-2", call_identity_id: null, transcript_status: "completed", analysis_status: "completed", analysis_error: null,
  transcript: ["Agent: Hello, this is Tara Demo.", "Customer: Hi, it is me. Are you free right now?", "Agent: Yes, tell me.", "Customer: Nothing much, I just wanted to check in. How is everything on your side?", "Agent: All good here, just finishing some work.", "Customer: Okay. Did you see the message I sent earlier?", "Agent: Not yet, I will check it after this call.", "Customer: Fine. Call me back in the evening then."].join("\n"),
  transcript_language: "hi", customer_name: null, company_name: null, phone_number: "+919300000143", product_requirement: null, budget_range: null, timeline_for_purchase: null,
  decision_maker_status: null, key_objections: null, next_follow_up_date: null, next_action_required: "callback",
  summary: "The call was informal and did not focus on any business-related topics. The conversation was primarily personal and casual, with no clear sales discussion.",
  sentiment: "neutral", lead_score: 0, estimated_revenue: null, revenue_category: "no_conversation", buying_signals: null, pain_points: null, competitor_mentions: null, compliance_or_risk_flags: null,
  call_quality_score: null, buying_urgency: "unknown", potential_revenue_band: "unknown", lead_temperature: "unknown", lead_score_reason: "Buying urgency or potential revenue was not detected.",
  metric_evaluations, efficacy_composite_score: 100, mandatory_subscore: 100, optional_subscore: 100, penalty_applied: 0, passed_gate: true, mandatory_all_hit: true, optional_hit_rate: 1,
  negative_flag_count: 0, gate_reasoning: "Passed: mandatory metrics were handled, no negative flags were detected, and optional performance met the threshold.", efficacy_status: "excellent",
  coaching_summary: null, improvement_areas: null, recommended_actionables: null, analyzed_by: "CallingFlow", analyzed_at: null, created_at: "", updated_at: "",
};

type Row = [string, string, string, string, string, number, string, boolean, boolean];
const ROWS: Row[] = [
  ["c1", "+919905850209", "Mobile sync", "Tara Demo", "ANSWERED", 59, "18:20", true, true],
  ["c2", "+917353833131", "Mobile sync", "Tara Demo", "ANSWERED", 605, "17:44", true, true],
  ["c3", "+916006758883", "Mobile sync", "Jai Test", "ANSWERED", 27, "17:41", true, true],
  ["c4", "+919811022734", "AEO Website", "Dev Mock", "NO ANSWER", 0, "17:12", false, false],
  ["c5", "+918826510933", "Google ads", "Omar Placeholder", "ANSWERED", 221, "16:58", true, false],
  ["c6", "+917042051876", "YouTube video", "Isha Example", "FAILED", 0, "16:30", false, false],
  ["c7", "+919311240568", "Website chat", "Omar Placeholder", "ANSWERED", 378, "16:07", true, true],
];

export const sampleCalls = (agentOnlyName?: string): LiveCall[] => ROWS.map(([id, num, src, agent, disposition, secs, hm, rec, ins]) => {
  const [h, m] = hm.split(":").map(Number);
  return {
    id, record_key: id, call_identity_id: null, started_at: at(h, m), answered_at: null, ended_at: null, duration_seconds: secs, billable_seconds: secs, disposition, caller_name: null, caller_number: num, called_number: null,
    context: src === "Mobile sync" ? "mobile-import" : null, channel: null, destination_channel: null, last_app: null, last_data: null, unique_id: id, linked_id: id, direction: "inbound", did_e164: null,
    source_name: src, agent_name: agentOnlyName ?? agent, client_name: null,
    recording: rec ? { id: `rec-${id}`, upload_status: "uploaded", storage_path: `p/${id}.wav`, filename: `${id}.wav`, size_bytes: 9000 } : null,
    analysis: ins ? { ...analysis, id: `an-${id}`, recording_id: `rec-${id}`, ...(id === "c2" ? {} : { metric_evaluations }) } : null,
  } as unknown as LiveCall;
});

/** Today's calls spread over the working day, for the Operations overview. */
export const todayCalls = (n = 70): LiveCall[] => Array.from({ length: n }, (_, i) => {
  const d = new Date(); d.setHours(9 + (i * 7) % 15, (i * 13) % 60, 0, 0);
  const o = i % 5 === 0 ? "FAILED" : i % 3 === 0 ? "ANSWERED" : i % 2 ? "NO ANSWER" : "ANSWERED";
  const agent = ["Tara Demo", "Dev Mock", "Omar Placeholder", "Isha Example", "Jai Test", null][i % 6];
  const secs = o === "ANSWERED" ? 30 + (i * 17) % 300 : 0;
  return { id: `t${i}`, record_key: `t${i}`, call_identity_id: null, started_at: d.toISOString(), created_at: d.toISOString(), answered_at: null, ended_at: null, duration_seconds: secs, billable_seconds: secs, disposition: o, caller_name: null, caller_number: `+9198${String(10000000 + i * 137).slice(0, 8)}`, called_number: null, context: null, channel: null, destination_channel: null, last_app: null, last_data: null, unique_id: `t${i}`, linked_id: `t${i}`, direction: "inbound", did_e164: null, source_name: "AEO Website", agent_name: agent, client_name: null, recording: o === "ANSWERED" && i % 4 === 0 ? { id: `r${i}`, upload_status: "uploaded", storage_path: "p", filename: "f", size_bytes: 9000 } : null, analysis: null } as unknown as LiveCall;
});

/** Lead Journey harness: two agents, one reassigned lead with five calls, plus list rows. */
export function leadFixtures() {
  const agents = [{ id: "ag-arjun", full_name: "Ravi Sample", mobile: "", active: true }, { id: "ag-priya", full_name: "Nila Sample", mobile: "", active: true }, { id: "ag-meera", full_name: "Meera Example", mobile: "", active: true }];
  const key = "9876543210";
  const iso = (d: string) => new Date(`2026-${d}:00+05:30`).toISOString();
  const lead = (id: string, when: string, agent: string, outbound: boolean, secs: number, extra: Record<string, unknown> | null) => ({
    id, record_key: id, call_identity_id: null, started_at: iso(when), created_at: iso(when), answered_at: null, ended_at: null, duration_seconds: secs, billable_seconds: secs, disposition: secs ? "ANSWERED" : "NO ANSWER",
    caller_name: null, caller_number: `+91${key}`, called_number: null, context: null, channel: null, destination_channel: null, last_app: null, last_data: null, unique_id: id, linked_id: id,
    direction: outbound ? "outbound" : "inbound", did_e164: "+918041201200", source_name: "Website form", agent_name: agent, client_name: "Sample Lead",
    recording: secs ? { id: `rec-${id}`, upload_status: "uploaded", storage_path: `p/${id}.wav`, filename: `${id}.wav`, size_bytes: 9000 } : null,
    analysis: extra ? { ...analysis, id: `an-${id}`, recording_id: `rec-${id}`, metric_evaluations, ...extra } : null,
  } as unknown as LiveCall);
  const calls = [
    lead("l5", "10-20T12:10", "Ravi Sample", true, 315, { summary: "Sample: budget confirmed, walkthrough agreed for Friday.", lead_temperature: "hot", lead_score: 78, buying_urgency: "within_15_days", sentiment: "positive", revenue_category: "high_potential", buying_signals: ["Budget approved", "Walkthrough"], next_action_required: "Confirm the walkthrough", next_follow_up_date: "2026-10-24", budget_range: "Approved", decision_maker_status: "Decision maker", company_name: "Sample Co" }),
    lead("l4", "10-13T15:30", "Ravi Sample", false, 265, { summary: "Sample: asked about billing and a pilot; needs sign-off.", lead_temperature: "warm", sentiment: "positive", revenue_category: "needs_followup", buying_signals: ["Pilot request"], pain_points: ["Pricing"] }),
    lead("l3", "10-07T11:20", "Nila Sample", true, 408, { summary: "Sample: walked through the package; price was the concern.", lead_temperature: "warm", sentiment: "neutral", revenue_category: "needs_followup", pain_points: ["Price objection"] }),
    lead("l2", "10-06T16:05", "Nila Sample", true, 0, null),
    lead("l1", "10-03T10:42", "Nila Sample", false, 192, { summary: "Sample: inbound enquiry from the website number.", lead_temperature: "cold", sentiment: "neutral", revenue_category: "low_potential", buying_signals: ["Demo asked"] }),
  ];
  const summary = (id: string, num: string, agent: string, at: string, name: string | null) => ({ id, filename: `${id}.wav`, started_at: at, created_at: at, called_did: null, caller_name: null, caller_number: num, client_name: name, source_name: null, agent_name: agent, agent_number: null, upload_status: "uploaded" });
  const recordings = [
    ...calls.filter((c) => c.recording).map((c) => summary(c.recording!.id, `+91${key}`, c.agent_name!, c.started_at!, "Sample Lead")),
    summary("o1", "+919811100001", "Nila Sample", iso("10-22T09:14"), "Second Sample"), summary("o2", "+919811100002", "Meera Example", iso("10-21T17:40"), null), summary("o3", "+919811100003", "Ravi Sample", iso("10-13T11:00"), "Third Sample"),
  ];
  const signals = calls.filter((c) => c.analysis).map((c) => ({ recording_id: c.recording!.id, lead_temperature: c.analysis!.lead_temperature, next_follow_up_date: c.analysis!.next_follow_up_date, company_name: c.analysis!.company_name, created_at: c.started_at! }));
  return {
    key, agents, calls, recordings, signals,
    assignments: [{ phone_number: `+91${key}`, assigned_agent_id: "ag-arjun" }, { phone_number: "+919811100003", assigned_agent_id: "ag-arjun" }],
    history: [{ id: "h1", phone_number: `+91${key}`, from_agent_id: "ag-priya", to_agent_id: "ag-arjun", assigned_by: "admin_app", created_at: iso("10-12T10:00") }],
  };
}

/** Call tags for the dev shell: the real vocabulary (labels) and tags on the sample and Lead Journey calls, so chips, filters, the editor and the analytics page can be seen without a database. */
export function tagFixtures() {
  const defs = ([
    ["call_type", "new_enquiry", "New enquiry"], ["call_type", "follow_up", "Follow-up"], ["call_type", "existing_client", "Existing client"], ["call_type", "price_negotiation", "Price negotiation"], ["call_type", "not_interested", "Not interested"], ["call_type", "wrong_number", "Wrong number"], ["call_type", "unrelated", "Unrelated"], ["call_type", "voicemail_silent", "Voicemail / silent"], ["call_type", "internal", "Internal"],
    ["service_line", "fssai", "FSSAI"], ["service_line", "medical_device", "Medical device"], ["service_line", "cosmetics", "Cosmetics"], ["service_line", "bis", "BIS"], ["service_line", "import_iec", "Import / IEC"], ["service_line", "legal_metrology", "Legal Metrology"], ["service_line", "other", "Other"],
    ["objection", "none", "No objection"], ["objection", "price_high", "Price too high"], ["objection", "cheaper_option", "Cheaper option found"], ["objection", "eligibility", "Eligibility / qualification"], ["objection", "needs_time", "Needs time"], ["objection", "other", "Other objection"],
    ["next_step", "callback", "Callback"], ["next_step", "send_details", "Send details"], ["next_step", "quotation", "Send quotation"], ["next_step", "meeting", "Meeting"], ["next_step", "no_followup", "No follow-up"],
    ["lead_action", "offer_discount", "Offer a discount"], ["lead_action", "negotiate", "Negotiate / revise quote"], ["lead_action", "educate", "Educate"], ["lead_action", "qualify", "Qualify further"], ["lead_action", "nurture", "Nurture, check back later"], ["lead_action", "none", "No action needed"],
  ] as const).map(([dimension, key, label], sort) => ({ dimension, key, label, sort }));
  const t = (recording_id: string, dimension: string, tag_key: string, source = "ai") => ({ recording_id, dimension, tag_key, source, note: null });
  const spec: [string, string, string[], string[], string[], string[]][] = [
    ["rec-c1", "new_enquiry", ["medical_device"], ["price_high"], ["quotation"], ["Asha"]],
    ["rec-c2", "follow_up", ["cosmetics", "import_iec"], ["none"], ["send_details"], ["Ravi"]],
    ["rec-c7", "price_negotiation", ["fssai"], ["cheaper_option"], ["callback"], ["Asha"]],
    ["rec-l5", "follow_up", ["bis"], ["none"], ["meeting"], ["Ravi Sample"]],
    ["rec-l4", "new_enquiry", ["bis"], ["needs_time"], ["send_details"], ["Ravi Sample"]],
    ["rec-l3", "price_negotiation", ["bis", "legal_metrology"], ["price_high"], ["quotation"], ["Nila Sample"]],
    ["rec-v1", "voicemail_silent", [], ["none"], ["no_followup"], ["Asha"]],
    ["rec-v2", "voicemail_silent", [], ["none"], ["no_followup"], ["Ravi"]],
    ["rec-n1", "new_enquiry", ["medical_device"], ["eligibility"], ["callback"], ["Ravi"]],
    ["rec-n2", "new_enquiry", ["medical_device"], ["price_high", "cheaper_option"], ["quotation"], ["Asha"]],
  ];
  const RESCUE: Record<string, string> = { price_high: "offer_discount", cheaper_option: "negotiate", eligibility: "educate", needs_time: "nurture" };
  const rows = spec.flatMap(([id, type, services, objections, steps]) => {
    const actions = type === "voicemail_silent" ? ["none"] : [...new Set(objections.map((k) => RESCUE[k]).filter(Boolean))];
    return [t(id, "call_type", type), ...services.map((k) => t(id, "service_line", k)), ...objections.map((k) => t(id, "objection", k)), ...steps.map((k) => t(id, "next_step", k)), ...(actions.length ? actions : ["qualify"]).map((k) => t(id, "lead_action", k))];
  });
  return { defs, rows };
}
