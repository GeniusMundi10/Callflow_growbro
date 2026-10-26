import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpegStatic from "ffmpeg-static";
import { describe, expect, it } from "vitest";
import { toWav16k } from "./audioConvert.js";
import { type CallAnalysis, createOpenAiWavChunks, customerNumber, isQuotaError, runChunkWaves, sanitizeAnalysis } from "./callAnalytics.js";

describe("long-call transcription waves", () => {
  it("runs the missing chunks in parallel waves and keeps finished ones when a sibling fails", async () => {
    const result = await runChunkWaves(6, { 0: "t0" }, async (index) => { if (index === 4) throw new Error("boom"); return `t${index}`; }, { size: 3, canStart: () => true });
    expect(result.done).toEqual({ 0: "t0", 1: "t1", 2: "t2", 3: "t3", 5: "t5" });
    expect(result.complete).toBe(false);
    expect((result.error as Error).message).toBe("boom");
  });

  it("stops before a wave that does not fit in the remaining time, so progress can be handed off", async () => {
    let waves = 0;
    const result = await runChunkWaves(6, {}, async (index) => `t${index}`, { size: 3, canStart: () => waves++ < 1 });
    expect(Object.keys(result.done)).toEqual(["0", "1", "2"]);
    expect(result.complete).toBe(false);
    expect(result.error).toBeNull();
  });

  it("completes when every chunk is done", async () => {
    const result = await runChunkWaves(4, { 1: "t1" }, async (index) => `t${index}`, { size: 3, canStart: () => true });
    expect(result.complete).toBe(true);
  });
});

describe("call metadata guards", () => {
  it("picks the customer, not the agent's own mobile, for phone-synced outgoing calls", () => {
    expect(customerNumber({ caller_number: "+919355700143", agent_number: "9355700143", called_did: "+918512826889" })).toBe("+918512826889");
  });
  it("uses the caller for incoming and PBX calls", () => {
    expect(customerNumber({ caller_number: "09899567160", agent_number: "+919218182015", called_did: "+911144454640" })).toBe("09899567160");
    expect(customerNumber({ caller_number: "+919899567160", called_did: "+911144454640" })).toBe("+919899567160");
  });

  const base = { metricEvaluations: [] } as unknown as CallAnalysis;
  it("drops a negative flag that has no evidence, but keeps a real one", () => {
    const out = sanitizeAnalysis({ ...base, nextFollowUpDate: null, metricEvaluations: [
      { metricId: "impatient_tone", triggerPresent: false, status: "negative", evidence: null, reasoning: "no impatience", confidence: 0 },
      { metricId: "language_matching", triggerPresent: true, status: "negative", evidence: "Agent said aap nahi kar paoge", reasoning: "ego clash", confidence: 0.8 },
    ] } as CallAnalysis, "2026-10-22");
    expect(out.metricEvaluations.map((metric) => metric.status)).toEqual(["hit", "negative"]);
  });
  it("moves a follow-up date to its next occurrence on or after the call date", () => {
    const date = (nextFollowUpDate: string | null) => sanitizeAnalysis({ ...base, nextFollowUpDate } as CallAnalysis, "2026-10-22").nextFollowUpDate;
    expect(date("2023-11-12")).toBe("2026-11-12");
    expect(date("2026-12-12")).toBe("2026-12-12");
    expect(date("2026-10-01")).toBe("2027-10-01");
    expect(date("not a date")).toBeNull();
    expect(date("2026-02-30")).toBeNull();
    expect(date(null)).toBeNull();
  });
  it("treats OpenAI billing errors as quota, other failures as real", () => {
    expect(isQuotaError("OpenAI transcription failed (429; credit_balance_exhausted)")).toBe(true);
    expect(isQuotaError("OpenAI transcription failed (502; request_rejected)")).toBe(false);
  });
});

describe("m4a decoding with ffmpeg", () => {
  it("turns a real m4a into 16 kHz mono WAV that the chunker can split", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-test-"));
    try {
      const m4a = join(dir, "tone.m4a");
      execFileSync(ffmpegStatic as unknown as string, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:a", "aac", m4a]);
      const wav = await toWav16k(new Uint8Array(readFileSync(m4a)), "tone.m4a");
      expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
      const chunks = createOpenAiWavChunks(wav);
      const samples = chunks.reduce((sum, chunk) => sum + (chunk.length - 44) / 2, 0);
      expect(samples).toBeGreaterThan(16000 * 2.9);
      expect(samples).toBeLessThan(16000 * 3.2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);
});
