import { afterEach, describe, expect, it, vi } from "vitest";
import { buildKeyterms, fetchScribe, scribePiece, scribeWords, submitScribe } from "./elevenLabs.js";
import { classifyFailure } from "./callAnalytics.js";

describe("buildKeyterms", () => {
  const company = ["CDSCO", "ISI mark", "MD-14", "gap analysis"];
  it("sends none unless asked, because they are billed extra", () => {
    expect(buildKeyterms(company, "Priya Nair", undefined)).toEqual([]);
  });
  it("when on, sends the company's terms plus the agent's name, all within the API's rules", () => {
    const terms = buildKeyterms(company, "Priya Nair", "on");
    expect(terms).toContain("CDSCO");
    expect(terms).toContain("Priya Nair");
    expect(terms.length).toBeLessThanOrEqual(100);
    for (const term of terms) { expect(term.length).toBeLessThan(50); expect(term.split(" ").length).toBeLessThanOrEqual(5); expect(term).not.toMatch(/[<>{}[\]\\]/); }
  });
  it("cleans, dedupes and drops what the API would reject", () => {
    const terms = buildKeyterms(company, "cdsco", "Foo [Bar], x y z a b c, " + "z".repeat(60) + ", MD-14");
    expect(terms.filter((term) => term.toLowerCase() === "cdsco")).toHaveLength(1);
    expect(terms).toContain("Foo Bar");
    expect(terms.some((term) => term.startsWith("x y z"))).toBe(false); // 6 words
    expect(terms.some((term) => term.length >= 50)).toBe(false);
  });
  it("can be switched off", () => {
    expect(buildKeyterms(company, "Priya", "off")).toEqual([]);
    expect(buildKeyterms([], undefined, "on")).toEqual([]);
  });
});

describe("scribeWords", () => {
  it("keeps real words with their times and speaker, drops spacing, audio events and untimed tokens", () => {
    const body = { words: [
      { text: "Hello,", type: "word", start: 0.1, end: 0.5, speaker_id: "speaker_1" },
      { text: " ", type: "spacing", start: 0.5, end: 0.6, speaker_id: "speaker_1" },
      { text: "(laughs)", type: "audio_event", start: 0.6, end: 0.9, speaker_id: "speaker_1" },
      { text: "ji", type: "word", start: 0.9, end: 1.1, speaker_id: "speaker_0" },
      { text: "lost", type: "word", start: null, end: null, speaker_id: "speaker_0" },
    ] };
    expect(scribeWords(body)).toEqual([["Hello,", 0.1, 0.5, "speaker_1"], ["ji", 0.9, 1.1, "speaker_0"]]);
  });
  it("counts a response without speaker ids as one speaker", () => {
    expect(scribeWords({ words: [{ text: "Hi", type: "word", start: 0, end: 1 }] })).toEqual([["Hi", 0, 1, "speaker_0"]]);
  });
});

describe("scribePiece", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.ELEVENLABS_API_KEY; });
  const file = { bytes: new Uint8Array([1, 2, 3]), contentType: "audio/wav", filename: "call.wav" };

  it("sends one diarized, literal request and returns the words with the language", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ language_code: "hin", words: [{ text: "Namaste", type: "word", start: 0, end: 1, speaker_id: "speaker_0" }] }) });
    vi.stubGlobal("fetch", fetchMock);
    const result = await scribePiece(file, new AbortController().signal, ["CDSCO", "Acme Traders"]);
    expect(result).toEqual({ words: [["Namaste", 0, 1, "speaker_0"]], language: "hin" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(init.headers["xi-api-key"]).toBe("test-key");
    const form = init.body as FormData;
    expect(form.get("diarize")).toBe("true");
    expect(form.get("temperature")).toBe("0");
    expect(form.get("timestamps_granularity")).toBe("word");
    expect(form.getAll("keyterms")).toEqual(["CDSCO", "Acme Traders"]);
    expect(form.has("no_verbatim")).toBe(false);
  });

  it("reports a bad key in a form the retry rules treat as a config error", async () => {
    process.env.ELEVENLABS_API_KEY = "bad";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ detail: { status: "invalid_api_key", message: "secret text" } }) }));
    const error = await scribePiece(file, new AbortController().signal).catch((e: Error) => e);
    expect((error as Error).message).toBe("ElevenLabs transcription failed (401; invalid_api_key)");
    expect(classifyFailure((error as Error).message).configError).toBe(true);
  });

  it("says it timed out, as a retryable failure, instead of a bare 'operation was aborted'", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })));
    const error = await scribePiece(file, new AbortController().signal).catch((e: Error) => e);
    expect((error as Error).message).toBe("ElevenLabs transcription timed out");
    expect(classifyFailure((error as Error).message)).toEqual({ permanent: false, configError: false });
  });

  it("fails clearly without a key, as a config error that does not use a try", async () => {
    const error = await scribePiece(file, new AbortController().signal).catch((e: Error) => e);
    expect((error as Error).message).toContain("ELEVENLABS_API_KEY");
    expect(classifyFailure((error as Error).message).configError).toBe(true);
  });
});

describe("async mode", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.ELEVENLABS_API_KEY; });
  const file = { bytes: new Uint8Array([1, 2, 3]), contentType: "audio/wav", filename: "call.wav" };

  it("submits with webhook=true and our metadata, and returns the ids", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ message: "ok", request_id: "r1", transcription_id: "t1" }) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await submitScribe(file, new AbortController().signal, [], { company_id: "co", recording_id: "rec", job: "j1" })).toEqual({ id: "t1", requestId: "r1" });
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get("webhook")).toBe("true");
    expect(JSON.parse(form.get("webhook_metadata") as string)).toEqual({ company_id: "co", recording_id: "rec", job: "j1" });
  });

  it("collects the result by id, and reports null while it is not ready", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    const signal = new AbortController().signal;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }));
    expect(await fetchScribe("t1", signal)).toBeNull();
    const done = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ language_code: "eng", text: "Hi", words: [{ text: "Hi", type: "word", start: 0, end: 1, speaker_id: "speaker_0" }] }) });
    vi.stubGlobal("fetch", done);
    expect(await fetchScribe("t1", signal)).toEqual({ words: [["Hi", 0, 1, "speaker_0"]], language: "eng" });
    expect(done.mock.calls[0][0]).toBe("https://api.elevenlabs.io/v1/speech-to-text/transcripts/t1");
  });
});
