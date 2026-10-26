// One model for every OpenAI text call (sales analysis, Hinglish romanizing, minutes of meeting). Override with OPENAI_ANALYSIS_MODEL.
export const DEFAULT_ANALYSIS_MODEL = "gpt-6-luna";

export const analysisModel = () => process.env.OPENAI_ANALYSIS_MODEL || DEFAULT_ANALYSIS_MODEL;

/** gpt-5.x / gpt-6 reject a custom temperature; older chat models take 0. OPENAI_REASONING_EFFORT (optional) is passed through as reasoning_effort. */
export function modelParams(model: string): Record<string, unknown> {
  const effort = process.env.OPENAI_REASONING_EFFORT;
  return { ...(/^gpt-[56]/.test(model) ? {} : { temperature: 0 }), ...(effort ? { reasoning_effort: effort } : {}) };
}
