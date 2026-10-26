// ElevenLabs Scribe speech-to-text (CALLINGFLOW_TRANSCRIPTION_PROVIDER=elevenlabs). One request per call, speakers labelled.
type AnyRecord = Record<string, any>;

// Longer calls fall back to the chunked OpenAI path: a single Scribe request must finish inside the function's time budget.
export const ELEVENLABS_MAX_SECONDS = 900;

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

export async function elevenLabsTranscribe(file: { bytes: Uint8Array; contentType: string; filename: string }, signal: AbortSignal): Promise<{ text: string; language: string | null }> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("ELEVENLABS_API_KEY is not configured for ElevenLabs transcription");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.bytes).buffer], { type: file.contentType }), file.filename);
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2");
  form.append("diarize", "true");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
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
