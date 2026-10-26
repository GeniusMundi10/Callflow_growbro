// The only OpenAI text model in the project: sales analysis, Hinglish conversion and minutes of meeting.
// Deliberately not configurable: a stale OPENAI_ANALYSIS_MODEL left in an environment must never bring an older model back.
export const ANALYSIS_MODEL = "gpt-6-luna";

export const analysisModel = () => ANALYSIS_MODEL;

/** gpt-6-luna takes no custom temperature. OPENAI_REASONING_EFFORT (optional) is sent as reasoning_effort. */
export function modelParams(): Record<string, unknown> {
  const effort = process.env.OPENAI_REASONING_EFFORT;
  return effort ? { reasoning_effort: effort } : {};
}
