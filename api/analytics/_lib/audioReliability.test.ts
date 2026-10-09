import { describe, expect, it } from "vitest";
import { analysisRetryDue, createOpenAiWavChunks } from "./callAnalytics.js";

function wav(seconds: number, rate = 8000) {
  const samples = seconds * rate;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => [...value].forEach((c, index) => view.setUint8(offset + index, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, bytes.length - 8, true); text(8, "WAVE"); text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples * 2, true);
  return bytes;
}

describe("analytics audio reliability", () => {
  it("splits long telephone audio into bounded playable WAVs without losing samples", () => {
    const chunks = createOpenAiWavChunks(wav(610));
    expect(chunks.length).toBe(3);
    expect(chunks.every((chunk) => chunk.length <= 16000 * 300 * 2 + 44)).toBe(true);
    expect(chunks.reduce((sum, chunk) => sum + (chunk.length - 44) / 2, 0)).toBe(610 * 16000);
  });
  it("rejects the tiny zero-talk audio before submitting transcription", () => { expect(() => createOpenAiWavChunks(wav(0.02))).toThrow("less than half a second"); });
  it("never bypasses retry timing or runs capped/processing/completed rows", () => {
    expect(analysisRetryDue({ analysis_status: "failed", processing_attempts: 2, next_attempt_at: "2099-01-01" })).toBe(false);
    expect(analysisRetryDue({ analysis_status: "failed", processing_attempts: 6 })).toBe(false);
    expect(analysisRetryDue({ analysis_status: "processing", processing_attempts: 1 })).toBe(false);
    expect(analysisRetryDue({ analysis_status: "pending", processing_attempts: 0 })).toBe(true);
  });
});
