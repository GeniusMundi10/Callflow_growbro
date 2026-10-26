import { afterEach, describe, expect, it, vi } from "vitest";
import { elevenLabsTranscribe, speakerTranscript } from "./elevenLabs.js";
import { classifyFailure } from "./callAnalytics.js";

const word = (text: string, speaker: string | null, type = "word") => ({ text, type, speaker_id: speaker });

describe("speakerTranscript", () => {
  it("groups words into numbered speaker turns and drops audio events", () => {
    const result = { text: "ignored", words: [word("Hello", "speaker_1"), word(" ", null, "spacing"), word("sir", "speaker_1"), word("(laughs)", "speaker_1", "audio_event"), word(" ", null, "spacing"), word("Haan", "speaker_0"), word(" ", null, "spacing"), word("ji", "speaker_0"), word(" ", null, "spacing"), word("ok", "speaker_1")] };
    expect(speakerTranscript(result)).toBe("Speaker 1: Hello sir\nSpeaker 2: Haan ji\nSpeaker 1: ok");
  });
  it("falls back to plain text when no speakers are returned", () => {
    expect(speakerTranscript({ text: " plain text ", words: [word("plain", null)] })).toBe("plain text");
  });
});

describe("elevenLabsTranscribe", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.ELEVENLABS_API_KEY; });
  const file = { bytes: new Uint8Array([1, 2, 3]), contentType: "audio/wav", filename: "call.wav" };

  it("sends one diarized request and returns labelled text with the language", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ language_code: "hin", words: [word("Namaste", "speaker_0")] }) });
    vi.stubGlobal("fetch", fetchMock);
    const result = await elevenLabsTranscribe(file, new AbortController().signal);
    expect(result).toEqual({ text: "Speaker 1: Namaste", language: "hin" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(init.headers["xi-api-key"]).toBe("test-key");
    expect((init.body as FormData).get("diarize")).toBe("true");
  });

  it("reports a bad key in a form the retry rules treat as a config error", async () => {
    process.env.ELEVENLABS_API_KEY = "bad";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ detail: { status: "invalid_api_key", message: "secret text" } }) }));
    const error = await elevenLabsTranscribe(file, new AbortController().signal).catch((e: Error) => e);
    expect((error as Error).message).toBe("ElevenLabs transcription failed (401; invalid_api_key)");
    expect(classifyFailure((error as Error).message).configError).toBe(true);
  });

  it("fails clearly without a key", async () => {
    await expect(elevenLabsTranscribe(file, new AbortController().signal)).rejects.toThrow("ELEVENLABS_API_KEY");
  });
});
