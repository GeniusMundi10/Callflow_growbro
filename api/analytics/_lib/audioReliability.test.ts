import { describe, expect, it } from "vitest";
import { analysisRetryDue, decodeAudio } from "./callAnalytics.js";
import { decodeWav, sliceToWav } from "./wav.js";

function wav(seconds: number, rate = 8000) {
  const samples = seconds * rate;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => [...value].forEach((c, index) => view.setUint8(offset + index, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, bytes.length - 8, true); text(8, "WAVE"); text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples * 2, true);
  return bytes;
}

describe("analytics audio reliability", () => {
  it("cuts a long 8 kHz telephone recording into playable 16 kHz mono pieces", () => {
    const decoded = decodeWav(wav(610));
    const first = sliceToWav(decoded, 0, 330), second = sliceToWav(decoded, 300, 610);
    expect(String.fromCharCode(...first.slice(0, 4))).toBe("RIFF");
    expect(first.length).toBe(44 + 330 * 16000 * 2);
    expect(second.length).toBe(44 + 310 * 16000 * 2);
    expect(sliceToWav(decoded, 600, 700).length).toBe(44 + 10 * 16000 * 2); // a piece past the end is clamped, not an error
  });
  it("rejects the tiny zero-talk audio before submitting transcription", async () => { await expect(decodeAudio({ bytes: wav(0.02), filename: "x.wav" })).rejects.toThrow("less than half a second"); });
  it("never bypasses retry timing or runs capped/processing/completed rows", () => {
    expect(analysisRetryDue({ analysis_status: "failed", processing_attempts: 2, next_attempt_at: "2099-01-01" })).toBe(false);
    expect(analysisRetryDue({ analysis_status: "failed", processing_attempts: 6 })).toBe(false);
    expect(analysisRetryDue({ analysis_status: "processing", processing_attempts: 1 })).toBe(false);
    expect(analysisRetryDue({ analysis_status: "pending", processing_attempts: 0 })).toBe(true);
  });
});
