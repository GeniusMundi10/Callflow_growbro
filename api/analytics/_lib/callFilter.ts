// Cheap "is there anything to analyse?" checks that run before paying for transcription or analysis.
// ANALYSIS_FILTER=off disables all of them; ANALYSIS_MIN_SECONDS=0 / ANALYSIS_MIN_SPEECH_SHARE=0 disable one each.
export const SKIP_TOO_SHORT = "Skipped: call too short";
export const SKIP_NO_SPEECH = "Skipped: no speech detected";
export const SKIP_UNCLEAR = "Skipped: audio unclear or too little speech";
export const SKIP_UNREADABLE = "Skipped: audio could not be read";

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== "" && Number.isFinite(value) ? value : fallback;
};
const filtersOn = () => process.env.ANALYSIS_FILTER !== "off";

/** Known duration under the minimum means nothing worth transcribing. A missing duration is never a reason to skip. */
export function skipBeforeTranscribe(durationSeconds: unknown, minSeconds = number("ANALYSIS_MIN_SECONDS", 15)): string | null {
  const seconds = Number(durationSeconds);
  if (!filtersOn() || !minSeconds || durationSeconds == null || !Number.isFinite(seconds)) return null;
  return seconds < minSeconds ? SKIP_TOO_SHORT : null;
}

/** Share of 100 ms frames louder than a quiet room. Catches true silence only (ringback, IVR and hold music have sound). */
export function speechShare(samples: Float32Array, sampleRate: number, threshold = 0.01): number {
  const frame = Math.max(1, Math.round(sampleRate / 10));
  let frames = 0;
  let loud = 0;
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(start + frame, samples.length);
    let energy = 0;
    for (let index = start; index < end; index += 1) energy += samples[index] ** 2;
    frames += 1;
    if (Math.sqrt(energy / (end - start)) > threshold) loud += 1;
  }
  return frames ? loud / frames : 0;
}

export function skipForSilence(samples: Float32Array, sampleRate: number, minShare = number("ANALYSIS_MIN_SPEECH_SHARE", 0.03)): string | null {
  if (!filtersOn() || !minShare) return null;
  return speechShare(samples, sampleRate) < minShare ? SKIP_NO_SPEECH : null;
}

/** After transcription: too short, too sparse for the call length, or the same few words repeated. */
export function isGarbled(text: string, seconds: number): string | null {
  if (!filtersOn()) return null;
  // Judge the words only, not the "[m:ss] Speaker 1:" labels a diarized transcript puts on every line.
  const trimmed = text.replace(/^\s*(?:\[\d+:\d{2}\]\s*)?(?:(?:Speaker \d+|Agent|Customer):\s*)?/gm, "").trim();
  if (trimmed.length < 80) return SKIP_UNCLEAR;
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (seconds > 20 && words.length / (seconds / 60) < 12) return SKIP_UNCLEAR;
  if (words.length > 30 && new Set(words).size / words.length < 0.2) return SKIP_UNCLEAR;
  return null;
}
