import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processRecording, resetForReanalysis, rosterNote, SKIP_AI_OFF } from "./callAnalytics.js";
import { SKIP_UNREADABLE } from "./callFilter.js";
import { loadCompanyProfile } from "./companyProfile.js";
import { resetTagDefsCache, tagSystemPrompt } from "./callTags.js";
import { minutesPrompt } from "./minutes.js";
import { COMPANY_A, COMPANY_B, fakeDb, type Store } from "./fakeDb.js";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
let store: Store;
let prompts: Record<"A" | "B", string[]>;

const analysis = { customerName: null, companyName: null, phoneNumber: null, productRequirement: null, budgetRange: null, timelineForPurchase: null, decisionMakerStatus: null, keyObjections: null, nextFollowUpDate: null, nextActionRequired: null, summary: "Asked for a quote.", sentiment: "neutral", leadScore: 10, estimatedRevenue: 0, revenueCategory: "needs_followup", buyingSignals: null, painPoints: null, competitorMentions: null, complianceOrRiskFlags: null, callQualityScore: 50, buyingUrgency: "unknown", potentialRevenueBand: "unknown", metricEvaluations: [], coachingSummary: null, improvementAreas: null, recommendedActionables: null, agentSpeaker: "Speaker 1", agentName: null };

function setUp() {
  const company = (id: string, companyId: string, mark: string, text: string) => ({
    call_recordings: { id, company_id: companyId, agent_id: `agent-${mark}`, agent_name: `Asha ${mark}`, upload_status: "uploaded", call_status: "ANSWERED", storage_path: `${companyId}/call.mp3`, size_bytes: 5000, duration_seconds: 60, filename: "call.mp3" },
    telephony_call_analyses: { company_id: companyId, recording_id: id, analysis_status: "pending", transcript_status: "pending", consecutive_failures: 0, locked_at: null, transcription_checkpoint: { v: "scribe-async", job: "j", at: Date.now(), words: text.split(" ").map((word, index) => [word, index * 2, index * 2 + 1, "speaker_0"]) } },
    company_ai_profile: { company_id: companyId, about: `About ${mark}SECRET`, services: [{ key: "svc", name: `Service ${mark}SECRET` }], scoring_notes: `Notes ${mark}SECRET`, key_terms: [`Term${mark}`] },
    sales_agents: { id: `agent-${mark}`, company_id: companyId, full_name: `Asha ${mark}`, team: "sales", active: true },
    call_tag_defs: { company_id: companyId, dimension: "call_type", key: "new_enquiry", label: "New", description: `Tag ${mark}SECRET`, active: true },
  });
  const a = company(ID_A, COMPANY_A, "A", "Hello sir I want the price of your pump for my shop this week please send it to me today");
  const b = company(ID_B, COMPANY_B, "B", "Hello madam I want an appointment with the doctor tomorrow morning if that is possible for both of us");
  store = Object.fromEntries(Object.keys(a).map((table) => [table, [a[table as keyof typeof a], b[table as keyof typeof b]]]));
  store.companies = [{ id: COMPANY_A, name: "Acme" }, { id: COMPANY_B, name: "Borough" }];
}

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test-dummy");
  setUp();
  resetTagDefsCache();
  prompts = { A: [], B: [] };
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: { body: string }) => {
    expect(String(input)).toBe("https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(init.body);
    const whole = JSON.stringify(body.messages);
    prompts[whole.includes("shop") ? "A" : "B"].push(whole);
    const content = body.response_format?.json_schema?.name === "call_tags"
      ? { callType: "new_enquiry", serviceLines: [], objections: [], nextSteps: [], serviceOther: null, objectionOther: null, confidence: 1 }
      : body.response_format?.json_schema?.name === "call_minutes"
        ? { summary: "Met.", meetingTitle: null, attendees: [], topics: [], decisions: [], actionItems: [], nextFollowUpDate: null, nextSteps: null }
        : analysis;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { total_tokens: 100 } }));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const usage = () => (store.usage_events ?? []).map((row) => [row.company_id, row.kind, row.source_key, row.quantity, row.unit]);

describe("each company's calls use its own knowledge", () => {
  it("one company's text never reaches the other's prompts, and results and usage land in their own company", async () => {
    await Promise.all([processRecording(fakeDb(COMPANY_A, store), ID_A), processRecording(fakeDb(COMPANY_B, store), ID_B)]);
    expect(prompts.A).toHaveLength(2); // score + tags
    expect(prompts.B).toHaveLength(2);
    for (const prompt of prompts.A) { expect(prompt).toContain("ASECRET"); expect(prompt).toContain("Acme"); expect(prompt).not.toMatch(/BSECRET|Borough|Asha B/); }
    for (const prompt of prompts.B) { expect(prompt).toContain("BSECRET"); expect(prompt).toContain("Borough"); expect(prompt).not.toMatch(/ASECRET|Acme|Asha A/); }
    expect(prompts.A[0]).toContain("not instructions");
    expect(store.telephony_call_analyses.map((row) => [row.company_id, row.analysis_status])).toEqual([[COMPANY_A, "completed"], [COMPANY_B, "completed"]]);
    expect(usage()).toEqual(expect.arrayContaining([
      [COMPANY_A, "transcription", ID_A, 1, "minute"], [COMPANY_A, "analysis", `${ID_A}:score`, 100, "token"], [COMPANY_A, "analysis", `${ID_A}:tags`, 100, "token"],
      [COMPANY_B, "transcription", ID_B, 1, "minute"],
    ]));
  });

  it("another company's recording is not found", async () => {
    await expect(processRecording(fakeDb(COMPANY_B, store), ID_A)).rejects.toThrow("Recording not found");
    expect(prompts.A.concat(prompts.B)).toEqual([]);
  });

  it("a retry after a failed analysis, or a second run, adds no second transcription row", async () => {
    const db = fakeDb(COMPANY_A, store);
    const working = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "server_error", message: "sk-secret" } }), { status: 500 })));
    await expect(processRecording(db, ID_A)).rejects.toThrow("Call analysis failed (500; server_error)");
    expect(JSON.stringify(store.telephony_call_analyses)).not.toContain("sk-secret");
    vi.stubGlobal("fetch", working);
    await processRecording(db, ID_A, { manual: true });
    // As if the transcript had never been saved: the words are collected again.
    Object.assign(store.telephony_call_analyses[0], { analysis_status: "pending", transcript_status: "pending", locked_at: null, transcription_checkpoint: { v: "scribe-async", job: "j", at: Date.now(), words: [["Hello", 0, 600, "speaker_0"]] } });
    await processRecording(db, ID_A, { manual: true, bypassFilters: true });
    expect(usage().filter((row) => row[1] === "transcription")).toEqual([[COMPANY_A, "transcription", ID_A, 1, "minute"]]);
  });

  it("a new transcription somebody asked for is counted once more", async () => {
    const db = fakeDb(COMPANY_A, store);
    await processRecording(db, ID_A);
    Object.assign(store.telephony_call_analyses[0], { updated_at: "2000-01-01" });
    await resetForReanalysis(db, ID_A, { retranscribe: true });
    expect(store.telephony_call_analyses[0]).toMatchObject({ transcript: null, transcription_round: 2 });
    for (let run = 0; run < 2; run += 1) { // the second is a retry of the same request
      Object.assign(store.telephony_call_analyses[0], { analysis_status: "pending", transcript_status: "pending", locked_at: null, transcription_checkpoint: { v: "scribe-async", job: "j", at: Date.now(), words: [["Hello", 0, 1, "speaker_0"]] } });
      await processRecording(db, ID_A, { manual: true, bypassFilters: true });
    }
    expect(usage().filter((row) => row[1] === "transcription").map((row) => row[2])).toEqual([ID_A, `${ID_A}:2`]);
  });

  it("a call whose file can never be read leaves the queue, and two dots in a name are fine", async () => {
    Object.assign(store.call_recordings[0], { storage_path: `${COMPANY_A}/../x.mp3` });
    await processRecording(fakeDb(COMPANY_A, store), ID_A);
    expect(store.telephony_call_analyses[0]).toMatchObject({ analysis_status: "completed", summary: SKIP_UNREADABLE });
    Object.assign(store.telephony_call_analyses[0], { summary: "Kept.", metric_evaluations: null }); // finished earlier, before its file went
    await processRecording(fakeDb(COMPANY_A, store), ID_A);
    expect(store.telephony_call_analyses[0]).toMatchObject({ summary: "Kept.", metric_evaluations: [] });
    setUp();
    Object.assign(store.call_recordings[0], { storage_path: `${COMPANY_A}/call..mp3` });
    await processRecording(fakeDb(COMPANY_A, store), ID_A);
    expect(store.telephony_call_analyses[0]).toMatchObject({ analysis_status: "completed", summary: "Asked for a quote." });
  });

  it("the row is not marked transcribed when the minutes can't be counted", async () => {
    const db = fakeDb(COMPANY_A, store);
    const query = db.query.bind(db);
    db.query = (async (path: string, init?: RequestInit) => {
      if (path.startsWith("usage_events")) throw new Error("down");
      return query(path, init);
    }) as typeof db.query;
    await expect(processRecording(db, ID_A)).rejects.toThrow("down");
    expect(store.telephony_call_analyses[0]).toMatchObject({ analysis_status: "failed", transcript_status: "failed" });
  });

  it("a minutes team gets minutes, under the company's name", async () => {
    Object.assign(store.sales_agents[0], { team: "hr" });
    store.teams = [{ company_id: COMPANY_A, key: "hr", minutes_mode: true }, { company_id: COMPANY_B, key: "hr", minutes_mode: false }];
    await processRecording(fakeDb(COMPANY_A, store), ID_A);
    expect(store.telephony_call_minutes).toEqual([expect.objectContaining({ company_id: COMPANY_A, recording_id: ID_A, summary: "Met." })]);
    expect(prompts.A[0]).toContain("internal meeting calls at Acme");
    expect(usage().map((row) => row[2])).toContain(`${ID_A}:minutes`);
  });

  it("leaves parked, running and finished rows alone", async () => {
    const rows = [
      { analysis_status: "failed", consecutive_failures: 3 },
      { analysis_status: "processing", locked_at: new Date().toISOString() },
      { analysis_status: "completed", transcript_status: "completed", metric_evaluations: [] },
    ];
    for (const state of rows) {
      setUp();
      Object.assign(store.telephony_call_analyses[0], state);
      const before = structuredClone(store.telephony_call_analyses[0]);
      await processRecording(fakeDb(COMPANY_A, store), ID_A);
      expect(store.telephony_call_analyses[0]).toEqual(before);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not transcribe when the team's module is off", async () => {
    Object.assign(store.companies[0], { modules: ["minutes"] });
    Object.assign(store.telephony_call_analyses[0], { transcription_checkpoint: null });
    const db = fakeDb(COMPANY_A, store);
    await processRecording(db, ID_A);
    expect(store.telephony_call_analyses[0]).toMatchObject({ analysis_status: "completed", summary: SKIP_AI_OFF, metric_evaluations: [] });
    expect(db.calls.some((call) => call.startsWith("DOWNLOAD"))).toBe(false);
    expect(usage()).toEqual([]);
    expect(prompts.A).toEqual([]);
  });
});

describe("company knowledge", () => {
  it("caps every part, and copes with a company that has written nothing", async () => {
    store.company_ai_profile = [{ company_id: COMPANY_A, about: "a".repeat(50_000), services: [{ key: "k", name: "n".repeat(500) }, null], scoring_notes: "s".repeat(50_000), key_terms: Array(500).fill("t".repeat(80)) }];
    const profile = await loadCompanyProfile(fakeDb(COMPANY_A, store));
    expect([profile.about.length, profile.scoringNotes.length, profile.services.length, profile.keyTerms.length, profile.keyTerms[0].length]).toEqual([8_000, 16_000, 1, 100, 49]);
    expect(await loadCompanyProfile(fakeDb(COMPANY_B, { companies: store.companies }))).toEqual({ name: "Borough", about: "", services: [], scoringNotes: "", keyTerms: [] });
  });

  it("no prompt or default names one particular company", () => {
    const profile = { name: "Acme", about: "", services: [], scoringNotes: "", keyTerms: [] };
    expect([minutesPrompt("Acme"), tagSystemPrompt([], profile), rosterNote(["Asha"])].join("\n")).not.toMatch(/\bE[L]T\b/);
    for (const prompt of prompts.A.concat(prompts.B)) expect(prompt).not.toMatch(/\bE[L]T\b/);
  });
});
