// The only OpenAI text model in the project: sales analysis, Hinglish conversion and minutes of meeting.
// Deliberately not configurable: a stale OPENAI_ANALYSIS_MODEL left in an environment must never bring an older model back.
export const ANALYSIS_MODEL = "gpt-6-luna";

export const analysisModel = () => ANALYSIS_MODEL;

/** gpt-6-luna accepts no temperature (only its default of 1). The reasoning effort is sent when given; the default is OPENAI_REASONING_EFFORT, if set. */
export function modelParams(effort: string | undefined = process.env.OPENAI_REASONING_EFFORT): Record<string, unknown> {
  return effort ? { reasoning_effort: effort } : {};
}

/** A refused request as status and error code only. The body can echo the platform's key or the prompt, and this message is stored on a company's row. */
export async function openAiFailure(step: string, response: Response): Promise<Error> {
  const body = await response.json().catch(() => null) as { error?: { code?: unknown; type?: unknown } } | null;
  const code = String(body?.error?.code || body?.error?.type || "request_rejected").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return new Error(`${step} failed (${response.status}; ${code})`);
}
