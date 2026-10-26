// The only OpenAI text model in the project: sales analysis, Hinglish conversion and minutes of meeting.
// Deliberately not configurable: a stale OPENAI_ANALYSIS_MODEL left in an environment must never bring an older model back.
export const ANALYSIS_MODEL = "gpt-6-luna";

export const analysisModel = () => ANALYSIS_MODEL;

/** gpt-6-luna accepts no temperature (only its default of 1). The reasoning effort is sent when given; the default is OPENAI_REASONING_EFFORT, if set. */
export function modelParams(effort: string | undefined = process.env.OPENAI_REASONING_EFFORT): Record<string, unknown> {
  return effort ? { reasoning_effort: effort } : {};
}
