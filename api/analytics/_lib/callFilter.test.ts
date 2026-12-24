import { describe, expect, it } from "vitest";
import { isGarbled, skipBeforeTranscribe, skipForSilence, speechShare, SKIP_NO_SPEECH, SKIP_TOO_SHORT, SKIP_UNCLEAR } from "./callFilter.js";

const tone = (seconds: number, amplitude: number, rate = 16000) => Float32Array.from({ length: seconds * rate }, (_, i) => amplitude * Math.sin(i / 20));

describe("skipBeforeTranscribe", () => {
  it("skips known short calls only", () => {
    expect(skipBeforeTranscribe(8, 15)).toBe(SKIP_TOO_SHORT);
    expect(skipBeforeTranscribe(15, 15)).toBeNull();
    expect(skipBeforeTranscribe(null, 15)).toBeNull();
    expect(skipBeforeTranscribe(undefined, 15)).toBeNull();
  });
  it("is off when the minimum is 0", () => {
    expect(skipBeforeTranscribe(3, 0)).toBeNull();
  });
});

describe("speechShare", () => {
  it("is ~0 for silence and ~1 for sound", () => {
    expect(speechShare(new Float32Array(16000 * 5), 16000)).toBe(0);
    expect(speechShare(tone(5, 0.3), 16000)).toBeGreaterThan(0.95);
  });
  it("reports the loud fraction of a half-silent call", () => {
    const mixed = new Float32Array(16000 * 10);
    mixed.set(tone(5, 0.3), 0);
    expect(speechShare(mixed, 16000)).toBeCloseTo(0.5, 1);
  });
  it("skips near-silent audio but not a talking call", () => {
    expect(skipForSilence(new Float32Array(16000 * 20), 16000, 0.03)).toBe(SKIP_NO_SPEECH);
    expect(skipForSilence(tone(20, 0.3), 16000, 0.03)).toBeNull();
    expect(skipForSilence(new Float32Array(16000), 16000, 0)).toBeNull();
  });
});

describe("isGarbled", () => {
  const talk = "Namaste sir main Acme Corporate se bol raha hoon aap CDSCO registration ke baare mein jaankari chahte the aapka product kya hai aur kaun si class mein aata hai bataiye ";
  it("flags tiny transcripts", () => {
    expect(isGarbled("Hello hello", 12)).toBe(SKIP_UNCLEAR);
  });
  it("flags long calls with almost no words", () => {
    expect(isGarbled(talk.slice(0, 100), 120)).toBe(SKIP_UNCLEAR);
  });
  it("flags the same words repeated", () => {
    expect(isGarbled("thank you ".repeat(60), 60)).toBe(SKIP_UNCLEAR);
  });
  it("does not count the labels of a diarized transcript as words", () => {
    expect(isGarbled("[0:01] Speaker 1: Hello.\n[0:03] Speaker 2: Hi there.\n[0:05] Speaker 1: Okay.", 20)).toBe(SKIP_UNCLEAR);
  });
  it("lets a real conversation through", () => {
    expect(isGarbled(talk.repeat(3), 60)).toBeNull();
  });
});
