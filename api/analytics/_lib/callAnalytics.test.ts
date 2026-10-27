import { describe, expect, it, vi } from "vitest";
import { buildDiarizedLines, computeEfficacy, computeLeadScore, customerPhone } from "./callAnalytics.js";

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
  it("labels speakers, adds chunk offset and formats m:ss", () => {
    const segs = [{ speaker: "A", start: 1, text: "Hello" }, { speaker: "B", start: 62.4, text: "Haan ji" }, { speaker: "C", start: 70, text: "Hi" }];
    expect(buildDiarizedLines(segs, 300, true)).toEqual(["[5:01] Agent: Hello", "[6:02] Customer: Haan ji", "[6:10] Speaker 3: Hi"]);
    expect(buildDiarizedLines(segs.slice(0, 2), 0, false)).toEqual(["[0:01] Speaker 1: Hello", "[1:02] Speaker 2: Haan ji"]);
  });
});

describe("pending-analysis scan request count", () => {
  const recording = (n: number, analysis: Record<string, unknown> | null) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, answered_at: "2026-10-20T10:00:00Z", call_status: "ANSWERED", disposition: "ANSWERED", size_bytes: 5000, telephony_call_analyses: analysis });
  const done = { analysis_status: "completed", transcript_status: "completed", consecutive_failures: 0, next_attempt_at: null };

  it("makes a fixed number of requests no matter how many recordings it checks, and finds only the one without an analysis", async () => {
    process.env.CALLINGFLOW_SUPABASE_URL = "https://example.test";
    process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key";
    process.env.OPENAI_API_KEY = "fixture-openai-key";
    const rows = [...Array.from({ length: 99 }, (_, i) => recording(i + 1, done)), recording(100, null)];
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url.replace("https://example.test", "").split("?")[0]}`);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/call_recordings?")) return json(rows);
      if (init?.method === "POST") return json([{ recording_id: rows[99].id }]); // upsert of the missing analysis row
      return json([]); // stale-lock PATCH, pending list, backfill list
    }));
    const { getPendingRecordingIds } = await import("./callAnalytics.js");
    const jobs = await getPendingRecordingIds(3);
    vi.unstubAllGlobals();

    expect(jobs).toEqual([{ recording_id: rows[99].id }]);
    expect(calls.some((call) => call.includes("telephony_call_analyses") && call.startsWith("GET") && !call.endsWith("telephony_call_analyses"))).toBe(false);
    // stale-lock recovery + pending list + backfill list + recordings (with analyses embedded) + one upsert: the old code added up to 100 lookups.
    expect(calls.length).toBeLessThanOrEqual(6);
  });

  it("reads an embedded analysis whether PostgREST sends an object or an array", async () => {
    const { embeddedAnalysis } = await import("./callAnalytics.js");
    expect(embeddedAnalysis(done)).toEqual(done);
    expect(embeddedAnalysis([done])).toEqual(done);
    expect(embeddedAnalysis([])).toBeNull();
    expect(embeddedAnalysis(null)).toBeNull();
  });
});

describe("customerPhone", () => {
  const agent = "+917669177553";
  it("drops the agent's own number the model copied from the DID on a WhatsApp call", () => {
    expect(customerPhone(agent, { caller_number: null, called_did: agent, agent_number: agent })).toBeNull();
  });
  it("keeps the customer on a phone-sync outgoing call, where called_did is the customer", () => {
    expect(customerPhone("+917861824628", { caller_number: agent, called_did: "+917861824628", agent_number: agent })).toBe("+917861824628");
    expect(customerPhone(null, { caller_number: agent, called_did: "+917861824628", agent_number: agent })).toBe("+917861824628");
  });
  it("drops a copied ELT DID on a PBX call and falls back to the caller", () => {
    expect(customerPhone("+918069000000", { caller_number: "+919905850209", called_did: "+918069000000", agent_number: "+919000000001" })).toBe("+919905850209");
  });
  it("keeps a number spoken on the call", () => {
    expect(customerPhone("98765 43210", { caller_number: null, called_did: agent, agent_number: agent })).toBe("98765 43210");
  });
});
