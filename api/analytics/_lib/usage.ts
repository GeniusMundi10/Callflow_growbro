import type { CompanyDb } from "../../_lib/db.js";

/** One billable step. (company, kind, sourceKey) is unique in the database, so a retry or a repeated delivery adds nothing. */
export async function recordUsage(db: CompanyDb, kind: "transcription" | "analysis", sourceKey: string, quantity: number, unit: "minute" | "token") {
  await db.query("usage_events?on_conflict=kind,source_key", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify({ kind, source_key: sourceKey, quantity, unit }) });
}

export type ModelUsage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined | null;
export const tokensOf = (usage: ModelUsage) => usage?.total_tokens ?? (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);

/** Model tokens of one step of one call. Best effort: losing a count never loses a result. */
export async function recordTokens(db: CompanyDb, recordingId: string, step: "score" | "minutes" | "tags" | "script", tokens: number) {
  if (!(tokens > 0)) return;
  try {
    await recordUsage(db, "analysis", `${recordingId}:${step}`, tokens, "token");
  } catch { console.warn(`[analytics] could not record ${step} usage for ${recordingId}`); }
}
