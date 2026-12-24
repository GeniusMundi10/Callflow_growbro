import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../elevenlabs-webhook.js";
import type { CompanyDb } from "../../_lib/db.js";
import { SCRIBE_GIVE_UP_MS, processRecording } from "./callAnalytics.js";
import { verifyScribeSignature } from "./elevenLabs.js";
import { COMPANY_A, COMPANY_B, fakeDb, type Store } from "./fakeDb.js";

const ID = "11111111-1111-4111-8111-111111111111";
const SECRET = "fixture-webhook-secret";
const sign = (body: string, at = Date.now()) => { const t = Math.floor(at / 1000); return `t=${t},v0=${createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex")}`; };
const post = (event: unknown) => { const body = JSON.stringify(event); return POST(new Request("https://x.test/api/analytics/elevenlabs-webhook", { method: "POST", headers: { "elevenlabs-signature": sign(body) }, body })); };
const completed = (job: string, company_id: unknown = COMPANY_A) => ({ type: "speech_to_text_transcription", data: { request_id: "r1", webhook_metadata: { company_id, recording_id: ID, job }, transcription: { language_code: "eng", words: [{ text: "Hello", type: "word", start: 0, end: 1, speaker_id: "speaker_0" }] } } });

/** One company with one call waiting for ElevenLabs. */
let row: Record<string, any>;
let store: Store;
let db: CompanyDb;
let elevenLabs: () => Promise<Response>;
let sent: FormData[];
vi.mock("../../_lib/db.js", async (original) => ({ ...(await original<typeof import("../../_lib/db.js")>()), companyDb: (id: string) => fakeDb(id, store) }));

beforeEach(() => {
  Object.assign(process.env, { OPENAI_API_KEY: "k", ELEVENLABS_API_KEY: "k", ELEVENLABS_WEBHOOK_ID: "w", ELEVENLABS_WEBHOOK_SECRET: SECRET });
  store = {
    companies: [{ id: COMPANY_A, name: "Acme" }, { id: COMPANY_B, name: "Borough" }],
    call_recordings: [{ id: ID, company_id: COMPANY_A, upload_status: "uploaded", call_status: "ANSWERED", storage_path: `${COMPANY_A}/b.mp3`, size_bytes: 5000, duration_seconds: 60, filename: "b.mp3" }],
    telephony_call_analyses: [{ company_id: COMPANY_A, recording_id: ID, analysis_status: "pending", transcript_status: "pending", consecutive_failures: 1, locked_at: null, transcription_checkpoint: { v: "scribe-async", job: "j1", at: Date.now() } }],
  };
  row = store.telephony_call_analyses[0];
  db = fakeDb(COMPANY_A, store);
  sent = [];
  elevenLabs = async () => new Response(JSON.stringify({ request_id: "r1", transcription_id: "t1" }), { status: 202 });
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    if (new URL(String(input)).host !== "api.elevenlabs.io") throw new Error(`unexpected request to ${input}`);
    sent.push(init.body);
    return elevenLabs();
  }));
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.ELEVENLABS_WEBHOOK_ID; delete process.env.ELEVENLABS_WEBHOOK_SECRET; });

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
    expect(row.transcription_checkpoint.words).toBeUndefined();
  });

  it("stores the words on the matching job and leaves the call pending for the minute job", async () => {
    expect((await post(completed("j1"))).status).toBe(200);
    expect(row.transcription_checkpoint.words).toEqual([["Hello", 0, 1, "speaker_0"]]);
    expect(row).toMatchObject({ analysis_status: "pending", next_attempt_at: null, locked_at: null });
  });

  it("ignores a job the call is no longer waiting for", async () => {
    expect(await (await post(completed("old"))).json()).toEqual({ result: "ignored" });
    expect(row.transcription_checkpoint.words).toBeUndefined();
  });

  it("answers 'ignored' for another company or odd metadata, and changes nothing", async () => {
    for (const company of [COMPANY_B, "nonsense", null, 7]) expect(await (await post(completed("j1", company))).json()).toEqual({ result: "ignored" });
    expect(await (await post({ type: "speech_to_text_transcription", data: { webhook_metadata: "{not json" } })).json()).toEqual({ result: "ignored" });
    expect(row.transcription_checkpoint.words).toBeUndefined();
  });

  it("does not take the lock from a running worker", async () => {
    Object.assign(row, { analysis_status: "processing", locked_at: new Date().toISOString() });
    await post(completed("j1"));
    expect(row.analysis_status).toBe("processing");
    expect(row.transcription_checkpoint.words).toHaveLength(1);
  });

  it("counts a failure event as one try and drops the job", async () => {
    await post({ type: "webhook_error", request_id: "r1", error_message: "bad audio", webhook_metadata: JSON.stringify({ company_id: COMPANY_A, recording_id: ID, job: "j1" }) });
    expect(row).toMatchObject({ analysis_status: "failed", consecutive_failures: 2, transcription_checkpoint: null });
  });
});

describe("sending and waiting", () => {
  it("saves a job, sends the file and leaves the call waiting without resetting its failures", async () => {
    row.transcription_checkpoint = null;
    await processRecording(db, ID);
    expect(JSON.parse(String(sent[0].get("webhook_metadata")))).toEqual({ company_id: COMPANY_A, recording_id: ID, job: row.transcription_checkpoint.job });
    expect(row).toMatchObject({ analysis_status: "pending", locked_at: null, consecutive_failures: 1 });
    expect(row.transcription_checkpoint).toMatchObject({ v: "scribe-async", id: "t1", requestId: "r1" });
    expect(Date.parse(row.next_attempt_at)).toBeGreaterThan(Date.now());
  });

  it("keeps a result that arrives before the sending run has saved", async () => {
    row.transcription_checkpoint = null;
    elevenLabs = async () => { await post(completed(row.transcription_checkpoint.job)); return new Response("{}", { status: 202 }); };
    await processRecording(db, ID);
    expect(row.transcription_checkpoint.words).toHaveLength(1);
    expect(row).toMatchObject({ analysis_status: "pending", locked_at: null, next_attempt_at: null });
  });

  it("forgets the job when ElevenLabs rejects the file", async () => {
    row.transcription_checkpoint = null;
    elevenLabs = async () => new Response(JSON.stringify({ detail: { status: "bad_request" } }), { status: 400 });
    await expect(processRecording(db, ID)).rejects.toThrow("failed (400");
    expect(row).toMatchObject({ analysis_status: "failed", consecutive_failures: 2, transcription_checkpoint: null });
  });

  it("gives up on a job that never delivers, so the retry sends again", async () => {
    row.transcription_checkpoint = { v: "scribe-async", job: "j1", at: Date.now() - SCRIBE_GIVE_UP_MS };
    await expect(processRecording(db, ID)).rejects.toThrow("did not finish in time");
    expect(row).toMatchObject({ analysis_status: "failed", consecutive_failures: 2, transcription_checkpoint: null });
  });
});
