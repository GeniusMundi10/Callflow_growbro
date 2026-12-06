import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../elevenlabs-webhook.js";
import { SCRIBE_GIVE_UP_MS, processRecording } from "./callAnalytics.js";
import { verifyScribeSignature } from "./elevenLabs.js";

const ID = "11111111-1111-4111-8111-111111111111";
const SECRET = "fixture-webhook-secret";
const sign = (body: string, at = Date.now()) => { const t = Math.floor(at / 1000); return `t=${t},v0=${createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex")}`; };
const post = (event: unknown) => { const body = JSON.stringify(event); return POST(new Request("https://x.test/api/analytics/elevenlabs-webhook", { method: "POST", headers: { "elevenlabs-signature": sign(body) }, body })); };
const completed = (job: string) => ({ type: "speech_to_text_transcription", data: { request_id: "r1", webhook_metadata: { recording_id: ID, job }, transcription: { language_code: "eng", words: [{ text: "Hello", type: "word", start: 0, end: 1, speaker_id: "speaker_0" }] } } });

/** A one-row stand-in for PostgREST that applies the filters these flows use. */
let row: Record<string, any>;
let calls: string[];
let elevenLabs: () => Promise<Response>;
function matches(url: URL) {
  for (const [key, value] of url.searchParams) {
    if (["select", "limit", "recording_id", "on_conflict"].includes(key)) continue;
    const [column, jsonKey] = key.split("->>");
    const actual = jsonKey ? row[column]?.[jsonKey] : row[column];
    const ok = value === "is.null" ? actual == null
      : value.startsWith("eq.") ? String(actual) === value.slice(3)
      : value.startsWith("neq.") ? actual !== value.slice(4)
      : value.startsWith("in.(") && value.slice(4, -1).split(",").includes(actual);
    if (!ok) return false;
  }
  return true;
}

beforeEach(() => {
  Object.assign(process.env, { CALLINGFLOW_SUPABASE_URL: "https://db.test", CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY: "k", OPENAI_API_KEY: "k", ELEVENLABS_API_KEY: "k", ELEVENLABS_WEBHOOK_ID: "w", ELEVENLABS_WEBHOOK_SECRET: SECRET });
  row = { recording_id: ID, analysis_status: "pending", transcript_status: "pending", consecutive_failures: 1, locked_at: null, transcription_checkpoint: { v: "scribe-async", job: "j1", at: Date.now() } };
  calls = [];
  elevenLabs = async () => new Response(JSON.stringify({ request_id: "r1", transcription_id: "t1" }), { status: 202 });
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.host}${url.pathname}`);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.host === "api.elevenlabs.io") return elevenLabs();
    if (url.pathname.endsWith("/call_recordings")) return json([{ id: ID, upload_status: "uploaded", call_status: "ANSWERED", storage_path: "a/b.mp3", size_bytes: 5000, duration_seconds: 60, filename: "b.mp3" }]);
    if (url.pathname.startsWith("/storage/")) return new Response(new Uint8Array(1000));
    if (url.pathname.endsWith("/telephony_call_analyses")) {
      if (method === "GET") return json([structuredClone(row)]);
      if (!matches(url)) return json([]);
      Object.assign(row, JSON.parse(init.body));
      return json([structuredClone(row)]);
    }
    return json(null);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.ELEVENLABS_WEBHOOK_ID; delete process.env.ELEVENLABS_WEBHOOK_SECRET; });

const queued = () => calls.some((call) => call.endsWith("/rpc/analysis_queue_enqueue"));

describe("verifyScribeSignature", () => {
  it("accepts a fresh signature and rejects a wrong, old or missing one", () => {
    expect(verifyScribeSignature("body", sign("body"), SECRET)).toBe(true);
    expect(verifyScribeSignature("tampered", sign("body"), SECRET)).toBe(false);
    expect(verifyScribeSignature("body", sign("body", Date.now() - 31 * 60_000), SECRET)).toBe(false);
    expect(verifyScribeSignature("body", null, SECRET)).toBe(false);
  });
});

describe("ElevenLabs webhook", () => {
  it("rejects an unsigned request without touching the database", async () => {
    const response = await POST(new Request("https://x.test/", { method: "POST", body: JSON.stringify(completed("j1")) }));
    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("stores the words on the matching job and queues the call", async () => {
    expect((await post(completed("j1"))).status).toBe(200);
    expect(row.transcription_checkpoint.words).toEqual([["Hello", 0, 1, "speaker_0"]]);
    expect(row.analysis_status).toBe("pending");
    expect(queued()).toBe(true);
  });

  it("ignores a job the call is no longer waiting for", async () => {
    expect(await (await post(completed("old"))).json()).toEqual({ result: "ignored" });
    expect(row.transcription_checkpoint.words).toBeUndefined();
    expect(queued()).toBe(false);
  });

  it("does not take the lock from a running worker", async () => {
    Object.assign(row, { analysis_status: "processing", locked_at: new Date().toISOString() });
    await post(completed("j1"));
    expect(row.analysis_status).toBe("processing");
    expect(row.transcription_checkpoint.words).toHaveLength(1);
    expect(queued()).toBe(false);
  });

  it("counts a failure event as one try and drops the job", async () => {
    await post({ type: "webhook_error", request_id: "r1", error_message: "bad audio", webhook_metadata: JSON.stringify({ recording_id: ID, job: "j1" }) });
    expect(row).toMatchObject({ analysis_status: "failed", consecutive_failures: 2, transcription_checkpoint: null });
  });
});

describe("sending and waiting", () => {
  it("saves a job, sends the file and leaves the call waiting without resetting its failures", async () => {
    row.transcription_checkpoint = null;
    await processRecording(ID);
    expect(row).toMatchObject({ analysis_status: "pending", locked_at: null, consecutive_failures: 1 });
    expect(row.transcription_checkpoint).toMatchObject({ v: "scribe-async", id: "t1", requestId: "r1" });
    expect(Date.parse(row.next_attempt_at)).toBeGreaterThan(Date.now());
  });

  it("keeps a result that arrives before the sending run has saved", async () => {
    row.transcription_checkpoint = null;
    elevenLabs = async () => { await post(completed(row.transcription_checkpoint.job)); return new Response("{}", { status: 202 }); };
    await processRecording(ID);
    expect(row.transcription_checkpoint.words).toHaveLength(1);
    expect(row).toMatchObject({ analysis_status: "pending", locked_at: null, next_attempt_at: null });
    expect(queued()).toBe(true);
  });

  it("forgets the job when ElevenLabs rejects the file", async () => {
    row.transcription_checkpoint = null;
    elevenLabs = async () => new Response(JSON.stringify({ detail: { status: "bad_request" } }), { status: 400 });
    await expect(processRecording(ID)).rejects.toThrow("failed (400");
    expect(row).toMatchObject({ analysis_status: "failed", consecutive_failures: 2, transcription_checkpoint: null });
  });

  it("gives up on a job that never delivers, so the retry sends again", async () => {
    row.transcription_checkpoint = { v: "scribe-async", job: "j1", at: Date.now() - SCRIBE_GIVE_UP_MS };
    await expect(processRecording(ID)).rejects.toThrow("did not finish in time");
    expect(row).toMatchObject({ analysis_status: "failed", consecutive_failures: 2, transcription_checkpoint: null });
  });
});
