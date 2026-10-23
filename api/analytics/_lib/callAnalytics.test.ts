import { describe, expect, it } from "vitest";
import { buildDiarizedLines, computeEfficacy, computeLeadScore } from "./callAnalytics.js";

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
