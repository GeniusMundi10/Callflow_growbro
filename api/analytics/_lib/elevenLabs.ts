// ElevenLabs Scribe speech-to-text (CALLINGFLOW_TRANSCRIPTION_PROVIDER=elevenlabs). One request per call, speakers labelled.
type AnyRecord = Record<string, any>;

// Longer calls fall back to the chunked OpenAI path: a single Scribe request must finish inside the function's time budget.
export const ELEVENLABS_MAX_SECONDS = 900;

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

/** "Speaker 1: ...\nSpeaker 2: ..." from Scribe's word list (numbered in order of first appearance). Falls back to plain text when it returned no speakers. */
export function speakerTranscript(result: AnyRecord): string {
  const words: AnyRecord[] = Array.isArray(result.words) ? result.words.filter((word) => word.type !== "audio_event") : [];
  if (!words.some((word) => typeof word.speaker_id === "string")) return String(result.text ?? "").trim();
  const order = new Map<string, number>();
  const lines: Array<{ speaker: number; text: string }> = [];
  let current: string | null = null;
  for (const word of words) {
    const id: string | null = typeof word.speaker_id === "string" ? word.speaker_id : current;
    if (id === null) continue; // spacing before the first speaker
    if (id !== current) {
      current = id;
      if (!order.has(id)) order.set(id, order.size + 1);
      lines.push({ speaker: order.get(id)!, text: "" });
    }
    lines[lines.length - 1].text += String(word.text ?? "");
  }
  return lines.map((line) => ({ ...line, text: line.text.trim() })).filter((line) => line.text).map((line) => `Speaker ${line.speaker}: ${line.text}`).join("\n");
}

export async function elevenLabsTranscribe(file: { bytes: Uint8Array; contentType: string; filename: string }, signal: AbortSignal, keyterms: string[] = []): Promise<{ text: string; language: string | null }> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("ELEVENLABS_API_KEY is not configured for ElevenLabs transcription");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.bytes).buffer], { type: file.contentType }), file.filename);
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2");
  form.append("diarize", "true");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  form.append("temperature", "0"); // most literal output; fillers and false starts are kept (no_verbatim stays off) so the text is word for word
  for (const term of keyterms) form.append("keyterms", term);
  const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: form, signal });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({})) as AnyRecord;
    const code = String(failure.detail?.status || failure.detail?.code || "request_rejected").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    throw new Error(`ElevenLabs transcription failed (${response.status}; ${code})`);
  }
  const result = await response.json() as AnyRecord;
  const text = speakerTranscript(result);
  if (!text) throw new Error("ElevenLabs transcription returned an empty transcript");
  return { text, language: typeof result.language_code === "string" ? result.language_code : null };
}
