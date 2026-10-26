// ElevenLabs Scribe speech-to-text: the only transcription provider. One request per piece of a call, speakers separated, word times returned.
import type { Word } from "./scribeChunks.js";

type AnyRecord = Record<string, any>;

// Guard rail: Scribe has no free-text prompt, but "keyterms" bias recognition towards words it would otherwise mishear (it still transcribes what is said; a keyterm never forces a match). Short, uncommon, domain words only. Costs a 20% surcharge on the transcription.
export const DOMAIN_KEYTERMS = [
  "ELT Corporate", "ELT Law Partners", "Nidhi Jindal", "CDSCO", "BIS", "ISI mark", "CRS registration", "Legal Metrology", "LMPC", "FSSAI", "EPR", "IMDR", "AEO",
  "MD-14", "MD-15", "MD-42", "MD-41", "MD-03", "MD-05", "MD-07", "MD-09", "MD-13", "MD-12", "VRN", "COS-1", "COS-2", "COS-5", "COS-8",
  "ISO 13485", "QMS", "medical device", "import license", "manufacturing license", "test license", "loan license", "notified body", "State FDA", "Class A", "Class B", "Class C", "Class D",
  "gap analysis", "query handling", "Free Sale Certificate", "CE certificate", "Hinglish",
];

/** Domain terms + the agent's name (+ ELEVENLABS_KEYTERMS, comma separated; "off" sends none), cleaned to the API's rules: under 50 characters, at most 5 words, none of < > { } [ ] \, and at most 100 (more raises the price). */
export function buildKeyterms(agentName?: unknown, extra: string | undefined = process.env.ELEVENLABS_KEYTERMS): string[] {
  if (extra?.trim().toLowerCase() === "off") return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of [...DOMAIN_KEYTERMS, String(agentName ?? ""), ...(extra ?? "").split(",")]) {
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

/** One request: a piece of audio in, its words and detected language out. Temperature 0 and fillers kept, so the text is word for word. */
export async function scribePiece(file: { bytes: Uint8Array; contentType: string; filename: string }, signal: AbortSignal, keyterms: string[] = []): Promise<{ words: Word[]; language: string | null }> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("ELEVENLABS_API_KEY is not configured for ElevenLabs transcription");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.bytes).buffer], { type: file.contentType }), file.filename);
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2");
  form.append("diarize", "true");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  form.append("temperature", "0");
  for (const term of keyterms) form.append("keyterms", term);
  let response: Response;
  try {
    response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: form, signal });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new Error("ElevenLabs transcription timed out");
    throw error;
  }
  if (!response.ok) {
    const failure = await response.json().catch(() => ({})) as AnyRecord;
    const code = String(failure.detail?.status || failure.detail?.code || "request_rejected").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    throw new Error(`ElevenLabs transcription failed (${response.status}; ${code})`);
  }
  const body = await response.json() as AnyRecord;
  return { words: scribeWords(body), language: typeof body.language_code === "string" ? body.language_code : null };
}
