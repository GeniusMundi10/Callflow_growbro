// ElevenLabs Scribe speech-to-text: the only transcription provider. One request per call, speakers separated, word times returned.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Word } from "./scribeChunks.js";

type AnyRecord = Record<string, any>;

// Guard rail: Scribe has no free-text prompt, but "keyterms" bias recognition towards words it would otherwise mishear (it still transcribes what is said; a keyterm never forces a match). Short, uncommon, domain words only. Costs a 20% surcharge on the transcription, so none are sent unless ELEVENLABS_KEYTERMS asks for them.
export const DOMAIN_KEYTERMS = [
  "ELT Corporate", "ELT Law Partners", "Nidhi Jindal", "CDSCO", "BIS", "ISI mark", "CRS registration", "Legal Metrology", "LMPC", "FSSAI", "EPR", "IMDR", "AEO",
  "MD-14", "MD-15", "MD-42", "MD-41", "MD-03", "MD-05", "MD-07", "MD-09", "MD-13", "MD-12", "VRN", "COS-1", "COS-2", "COS-5", "COS-8",
  "ISO 13485", "QMS", "medical device", "import license", "manufacturing license", "test license", "loan license", "notified body", "State FDA", "Class A", "Class B", "Class C", "Class D",
  "gap analysis", "query handling", "Free Sale Certificate", "CE certificate", "Hinglish",
];

/** None by default (surcharge). ELEVENLABS_KEYTERMS="on" sends the domain terms + the agent's name, a comma separated list adds to them. Cleaned to the API's rules: under 50 characters, at most 5 words, none of < > { } [ ] \, and at most 100 (more raises the price). */
export function buildKeyterms(agentName?: unknown, extra: string | undefined = process.env.ELEVENLABS_KEYTERMS): string[] {
  const setting = extra?.trim() ?? "";
  if (!setting || setting.toLowerCase() === "off") return [];
  const added = setting.toLowerCase() === "on" ? [] : setting.split(",");
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of [...DOMAIN_KEYTERMS, String(agentName ?? ""), ...added]) {
    const term = raw.replace(/[<>{}[\]\\]/g, " ").replace(/\s+/g, " ").trim();
    if (!term || term.length >= 50 || term.split(" ").length > 5 || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    terms.push(term);
  }
  return terms.slice(0, 100);
}

/** Scribe's answer as compact words: [text, start, end, speaker]. Punctuation stays attached to its word. A response with no speaker ids counts as one speaker. */
export function scribeWords(body: AnyRecord): Word[] {
  const words: Word[] = [];
  for (const word of Array.isArray(body.words) ? body.words : []) {
    if (word.type !== "word" || typeof word.text !== "string" || !word.text.trim() || typeof word.start !== "number" || typeof word.end !== "number") continue;
    words.push([word.text.trim(), word.start, word.end, typeof word.speaker_id === "string" ? word.speaker_id : "speaker_0"]);
  }
  return words;
}

const STT_URL = "https://api.elevenlabs.io/v1/speech-to-text";

function apiKey() {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("ELEVENLABS_API_KEY is not configured for ElevenLabs transcription");
  return key;
}

/** fetch with ElevenLabs' failures turned into the short, secret-free messages the retry rules understand. */
async function elevenLabsFetch(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    // maybeSent: no answer came back, so ElevenLabs may still have accepted the upload (its webhook can still arrive).
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw Object.assign(new Error("ElevenLabs transcription timed out"), { maybeSent: true });
    throw Object.assign(error as Error, { maybeSent: true });
  }
  return response;
}

async function failure(response: Response): Promise<Error> {
  const body = await response.json().catch(() => ({})) as AnyRecord;
  const code = String(body.detail?.status || body.detail?.code || "request_rejected").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return new Error(`ElevenLabs transcription failed (${response.status}; ${code})`);
}

/** Temperature 0 and fillers kept, so the text is word for word. `webhookMetadata` = answer asynchronously: the request returns at once and the result is POSTed to our webhook with this object. */
async function postScribe(file: { bytes: Uint8Array; contentType: string; filename: string }, signal: AbortSignal, keyterms: string[], webhookMetadata?: Record<string, string>): Promise<AnyRecord> {
  const key = apiKey();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.bytes).buffer], { type: file.contentType }), file.filename);
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2");
  form.append("diarize", "true");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  form.append("temperature", "0");
  if (webhookMetadata) {
    form.append("webhook", "true");
    form.append("webhook_metadata", JSON.stringify(webhookMetadata));
    if (process.env.ELEVENLABS_WEBHOOK_ID) form.append("webhook_id", process.env.ELEVENLABS_WEBHOOK_ID);
  }
  for (const term of keyterms) form.append("keyterms", term);
  const response = await elevenLabsFetch(STT_URL, { method: "POST", headers: { "xi-api-key": key }, body: form, signal });
  if (!response.ok) throw await failure(response);
  return await response.json() as AnyRecord;
}

const answer = (body: AnyRecord) => ({ words: scribeWords(body), language: typeof body.language_code === "string" ? body.language_code : null });

/** One request: a piece of audio in, its words and detected language out. */
export async function scribePiece(file: { bytes: Uint8Array; contentType: string; filename: string }, signal: AbortSignal, keyterms: string[] = []): Promise<{ words: Word[]; language: string | null }> {
  return answer(await postScribe(file, signal, keyterms));
}

/** Async mode: upload once and return at once (no waiting inside the serverless time limit). The result arrives on the webhook; the id allows fetching it if it does not. */
export async function submitScribe(file: { bytes: Uint8Array; contentType: string; filename: string }, signal: AbortSignal, keyterms: string[], webhookMetadata: Record<string, string>): Promise<{ id: string | null; requestId: string | null }> {
  const body = await postScribe(file, signal, keyterms, webhookMetadata);
  const text = (value: unknown) => typeof value === "string" && value ? value : null;
  return { id: text(body.transcription_id), requestId: text(body.request_id) };
}

/** A webhook's `data.transcription` (same shape as a direct answer). */
export const scribeResult = (body: AnyRecord) => answer(body);

/** ElevenLabs-Signature header "t=<unix seconds>,v0=<hex HMAC-SHA256 of `t.rawBody`>", at most 30 minutes old (as their SDK checks it). */
export function verifyScribeSignature(rawBody: string, header: string | null, secret: string, now = Date.now()): boolean {
  const parts = (header ?? "").split(",").map((part) => part.trim());
  const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2);
  const signature = parts.find((part) => part.startsWith("v0="));
  if (!timestamp || !signature || !(Number(timestamp) * 1000 >= now - 30 * 60_000)) return false;
  const expected = Buffer.from(`v0=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`);
  const received = Buffer.from(signature);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/** The finished result of a submitScribe job, or null while it is still being processed. Only used when the webhook did not deliver. */
export async function fetchScribe(id: string, signal: AbortSignal): Promise<{ words: Word[]; language: string | null } | null> {
  const response = await elevenLabsFetch(`${STT_URL}/transcripts/${encodeURIComponent(id)}`, { headers: { "xi-api-key": apiKey() }, signal });
  if (response.status === 404) return null; // ponytail: assumed "not ready yet"; unverified against the live API (docs name no pending state). Wrong guess = the give-up in callAnalytics fires.
  if (!response.ok) throw await failure(response);
  const body = await response.json() as AnyRecord;
  if (typeof body.text !== "string" && !Array.isArray(body.words)) return null;
  return answer(body);
}
