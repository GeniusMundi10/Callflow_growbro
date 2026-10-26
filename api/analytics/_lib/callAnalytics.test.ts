import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDiarizedLines, classifyFailure, computeEfficacy, computeLeadScore, nextRetryAt, reanalysisPatch, relabelSpeakers, romanizeSpeakerLines, scoringFieldsFor } from "./callAnalytics.js";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analysisModel, modelParams } from "./openaiModel.js";

describe("failure classification (real errors from production)", () => {
  it("treats unusable audio as permanent", () => {
    for (const message of ["Recording contains less than half a second of usable audio; no insights can be generated", "WAV audio data is empty", "Recording exceeds the transcription upload limit; upload a smaller audio file", "OpenAI transcription returned an empty transcript"]) {
      expect(classifyFailure(message)).toMatchObject({ permanent: true });
    }
  });

  it("treats key and billing errors as config problems that never use a try", () => {
    for (const message of ["OpenAI transcription failed (401; invalid_api_key)", "OpenAI transcription failed (429; credit_balance_exhausted)", "Call analysis failed (401): bad key"]) {
      expect(classifyFailure(message)).toMatchObject({ configError: true, permanent: false });
    }
  });

  it("leaves transient provider errors as ordinary retries", () => {
    expect(classifyFailure("OpenAI transcription failed (502; request_rejected)")).toEqual({ permanent: false, configError: false });
  });
});

describe("retry schedule", () => {
  const now = Date.parse("2026-10-26T10:00:00Z");
  it("waits 2 min, then 10 min, then parks after the third failure", () => {
    expect(nextRetryAt(1, false, now)).toBe("2026-10-26T10:02:00.000Z");
    expect(nextRetryAt(2, false, now)).toBe("2026-10-26T10:10:00.000Z");
    expect(nextRetryAt(3, false, now)).toBeNull();
  });
  it("config errors wait 30 min and are never parked", () => {
    expect(nextRetryAt(3, true, now)).toBe("2026-10-26T10:30:00.000Z");
  });
});

describe("Reanalyze patch", () => {
  it("keeps the saved transcript by default", () => {
    const patch = reanalysisPatch(true, false);
    expect(patch).toMatchObject({ analysis_status: "pending", transcript_status: "completed", consecutive_failures: 0 });
    expect(patch).not.toHaveProperty("transcript");
  });
  it("wipes it only for an explicit re-transcribe or when none exists", () => {
    expect(reanalysisPatch(true, true)).toMatchObject({ transcript: null, transcript_status: "pending" });
    expect(reanalysisPatch(false, false)).toMatchObject({ transcript: null, transcript_status: "pending" });
  });
});

describe("scoring fields", () => {
  const base = { buyingUrgency: "within_1_month", potentialRevenueBand: "50k_to_2_5_lakhs", metricEvaluations: [{ metricId: "impatient_tone", triggerPresent: null, status: "hit", evidence: null, reasoning: null, confidence: 0.8 }], coachingSummary: "ok", improvementAreas: ["a"], recommendedActionables: ["meeting"] };
  it("gives a no_conversation call no efficacy score and an empty (not null) evaluation list", () => {
    const fields = scoringFieldsFor({ ...base, revenueCategory: "no_conversation" } as any);
    expect(fields).toMatchObject({ metric_evaluations: [], efficacy_composite_score: null, efficacy_status: null, coaching_summary: null });
  });
  it("scores a real conversation as before", () => {
    const fields = scoringFieldsFor({ ...base, revenueCategory: "needs_followup" } as any);
    expect(fields.efficacy_composite_score).not.toBeNull();
    expect(fields.lead_score).toBe(65);
  });
});

describe("relabelSpeakers", () => {
  const text = "Speaker 1: Hello.\nSpeaker 2: Hi, Gaurav.\nSpeaker 1: How are you?";
  it("names the agent and the customer", () => {
    expect(relabelSpeakers(text, "Speaker 2", "Priya Nair")).toBe("Customer: Hello.\nPriya Nair: Hi, Gaurav.\nCustomer: How are you?");
  });
  it("keeps the [m:ss] time on OpenAI diarized lines and leaves Agent/Customer lines alone", () => {
    expect(relabelSpeakers("[0:01] Speaker 1: Hello.\n[0:03] Speaker 2: Hi.", "Speaker 1", "Priya Nair")).toBe("[0:01] Priya Nair: Hello.\n[0:03] Customer: Hi.");
    expect(relabelSpeakers("[0:01] Agent: Hello.\n[0:03] Customer: Hi.", "Speaker 1", "Priya")).toBe("[0:01] Agent: Hello.\n[0:03] Customer: Hi.");
  });
  it("falls back to Agent when the call has no agent name", () => {
    expect(relabelSpeakers(text, "Speaker 1", null)).toContain("Agent: Hello.");
  });
  it("leaves the transcript alone when the agent is unknown or there are no labels", () => {
    expect(relabelSpeakers(text, "unknown", "Priya")).toBe(text);
    expect(relabelSpeakers("plain text without labels", "Speaker 1", "Priya")).toBe("plain text without labels");
  });
});

describe("romanizeSpeakerLines", () => {
  it("converts only the spoken text, one line in and one line out, and leaves labels and English lines alone", async () => {
    const seen: string[][] = [];
    const out = await romanizeSpeakerLines("Speaker 1: Hello sir\nSpeaker 2: क्या आप CDSCO के बारे में जानते हैं\nSpeaker 1: Yes, 5 products", undefined, async (bodies) => { seen.push(bodies); return bodies.map((body) => body.replace("क्या आप", "kya aap").replace("के बारे में जानते हैं", "ke baare mein jaante hain")); });
    expect(seen[0]).toEqual(["Hello sir", "क्या आप CDSCO के बारे में जानते हैं", "Yes, 5 products"]);
    expect(out).toBe("Speaker 1: Hello sir\nSpeaker 2: kya aap CDSCO ke baare mein jaante hain\nSpeaker 1: Yes, 5 products");
  });
  it("handles plain transcripts without labels", async () => {
    expect(await romanizeSpeakerLines("hello\nworld", undefined, async (bodies) => bodies)).toBe("hello\nworld");
  });
});

describe("Hinglish conversion against a stubbed model", () => {
  const reply = (content: string) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }));
  beforeEach(() => { process.env.CALLINGFLOW_SUPABASE_URL = "https://example.test"; process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY = "fixture"; process.env.OPENAI_API_KEY = "test-key"; });
  afterEach(() => vi.unstubAllGlobals());

  it("treats the Devanagari full stop as punctuation, not a failure", async () => {
    vi.stubGlobal("fetch", reply("Namaste sir, main ELT se baat kar raha hoon।"));
    expect(await romanizeSpeakerLines("Speaker 1: नमस्ते सर, मैं ELT से बात कर रहा हूँ।")).toBe("Speaker 1: Namaste sir, main ELT se baat kar raha hoon.");
  });
  it("keeps the original line instead of failing the call when the model still returns Hindi letters", async () => {
    vi.stubGlobal("fetch", reply("नमस्ते सर"));
    expect(await romanizeSpeakerLines("Speaker 2: नमस्ते सर")).toBe("Speaker 2: नमस्ते सर");
  });
  it("does not call the model for English-only transcripts", async () => {
    const fetchMock = reply("unused");
    vi.stubGlobal("fetch", fetchMock);
    expect(await romanizeSpeakerLines("Speaker 1: Hello sir\nSpeaker 2: Good morning.")).toBe("Speaker 1: Hello sir\nSpeaker 2: Good morning.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("one OpenAI text model: gpt-6-luna only", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is fixed in code: a stale environment variable cannot bring another model back", () => {
    vi.stubEnv("OPENAI_ANALYSIS_MODEL", "gpt-4o-mini");
    expect(analysisModel()).toBe("gpt-6-luna");
  });
  it("sends no temperature, and a reasoning effort only when one is set", () => {
    expect(modelParams()).toEqual({});
    vi.stubEnv("OPENAI_REASONING_EFFORT", "low");
    expect(modelParams()).toEqual({ reasoning_effort: "low" });
  });
  it("no server code names any other text model", () => {
    const files = readdirSync("api", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter((file) => /gpt-4o-mini|gpt-4\.1|gpt-4-turbo|gpt-3\.5|gpt-5|o4-mini/i.test(readFileSync(join("api", file), "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("CallingFlow lead scoring", () => {
  it("maps urgency and revenue to the workbook temperature matrix", () => {
    expect(computeLeadScore("within_15_days", "less_than_50k")).toMatchObject({ temperature: "hot", score: 70 });
    expect(computeLeadScore("within_1_month", "50k_to_2_5_lakhs")).toMatchObject({ temperature: "warm", score: 65 });
    expect(computeLeadScore("after_1_month", "less_than_50k")).toMatchObject({ temperature: "cold", score: 25 });
  });

  it("returns an unknown score when the call does not provide both lead inputs", () => {
    expect(computeLeadScore("unknown", "above_2_5_lakhs")).toMatchObject({ temperature: "unknown", score: 0 });
  });
});

describe("CallingFlow call efficacy", () => {
  it("passes when mandatory metrics are hit, no negative flags exist, and optional performance clears the gate", () => {
    const result = computeEfficacy([
      { metricId: "knowledge_impartation", triggerPresent: true, status: "hit", evidence: "Explained the process", reasoning: null, confidence: 0.9 },
      { metricId: "upselling", triggerPresent: true, status: "hit", evidence: "Mentioned an adjacent service", reasoning: null, confidence: 0.8 },
      { metricId: "price_justification", triggerPresent: true, status: "hit", evidence: "Explained the fee", reasoning: null, confidence: 0.8 },
      { metricId: "negotiations", triggerPresent: false, status: "not_applicable", evidence: null, reasoning: null, confidence: 0.7 },
      { metricId: "impatient_tone", triggerPresent: null, status: "hit", evidence: "Steady tone", reasoning: null, confidence: 0.8 },
    ]);
    expect(result.passedGate).toBe(true);
    expect(result.mandatoryAllHit).toBe(true);
    expect(result.negativeFlagCount).toBe(0);
  });

  it("fails the gate for a missed mandatory metric or a negative behavior", () => {
    const result = computeEfficacy([
      { metricId: "knowledge_impartation", triggerPresent: true, status: "missed", evidence: "No explanation", reasoning: null, confidence: 0.9 },
      { metricId: "upselling", triggerPresent: true, status: "hit", evidence: "Mentioned an adjacent service", reasoning: null, confidence: 0.8 },
      { metricId: "impatient_tone", triggerPresent: null, status: "negative", evidence: "Raised voice", reasoning: null, confidence: 0.9 },
    ]);
    expect(result.passedGate).toBe(false);
    expect(result.mandatoryAllHit).toBe(false);
    expect(result.negativeFlagCount).toBe(1);
    expect(result.penaltyApplied).toBeGreaterThan(0);
  });
});

describe("diarized transcript lines", () => {
  it("numbers speakers in order of first appearance, adds the chunk offset and formats m:ss", () => {
    const segs = [{ speaker: "A", start: 1, text: "Hello" }, { speaker: "B", start: 62.4, text: "Haan ji" }, { speaker: "C", start: 70, text: "Hi" }];
    expect(buildDiarizedLines(segs, 300)).toEqual(["[5:01] Speaker 1: Hello", "[6:02] Speaker 2: Haan ji", "[6:10] Speaker 3: Hi"]);
    expect(buildDiarizedLines(segs.slice(0, 2), 0)).toEqual(["[0:01] Speaker 1: Hello", "[1:02] Speaker 2: Haan ji"]);
  });
  it("never decides who the agent is from who spoke first (the callee speaks first on outbound calls)", () => {
    const lines = buildDiarizedLines([{ speaker: "x", start: 0, text: "Hello?" }, { speaker: "y", start: 1, text: "Good morning sir, this is ELT Corporate." }], 0);
    expect(lines.join("\n")).not.toMatch(/Agent|Customer/);
  });
});
