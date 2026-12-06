import { nativeCors } from "../_lib/nativeCors.js";
import { isAdminRequest } from "./_lib/adminAuth.js";
import { tagContext } from "./_lib/callAnalytics.js";
import { isGarbled } from "./_lib/callFilter.js";
import { estimateTagTokens, loadTagDefs, saveAiTags, skippedCallTags, tagCall } from "./_lib/callTags.js";

// Backfill: tag already analysed calls from their SAVED transcripts. Text only: no audio, no ElevenLabs. Safe to repeat (calls that already
// have AI tags are skipped) and resumable (each run handles `limit` calls and says how many remain). Dry run is the default and sends nothing to OpenAI.
// Auth: an admin's session, or the same secret the queue worker uses.

const CONCURRENCY = 4;
const RUN_BUDGET_MS = 85_000;
const PAGE = 500;

function secretOk(req: any) {
  const expected = process.env.CRON_SECRET || process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  const authorization = req.headers?.authorization || "";
  const received = req.headers?.["x-callingflow-secret"] || (authorization.startsWith("Bearer ") ? authorization.slice(7) : undefined);
  return Boolean(expected && received && received === expected);
}

type Candidate = { recording_id: string; created_at: string; analyzed_by: string; summary: string | null; transcript: string | null };

export default async function handler(req: any, res: any) {
  if (nativeCors(req, res, "POST")) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    if (!secretOk(req) && !(await isAdminRequest(req))) return res.status(403).json({ error: "Admin access required" });
    const ctx = tagContext();
    const defs = await loadTagDefs(ctx);
    if (!defs) return res.status(409).json({ error: "Call tags are not installed yet (apply migration 20261028120000_call_tags)" });
    const dryRun = req.body?.dryRun !== false;
    const limit = Math.max(1, Math.min(200, Number(req.body?.limit) || 40));

    // Optional `since` (ISO date): only calls created on/after it, plus the system's own skipped-call rows (CallingFlow Filter), which cost no model.
    const since = typeof req.body?.since === "string" ? req.body.since : "";
    const tagged = new Set<string>();
    for (let offset = 0; ; offset += 1000) {
      const rows = await (await ctx.request(`/rest/v1/call_tags?select=recording_id&dimension=eq.call_type&source=eq.ai&order=recording_id.asc&limit=1000&offset=${offset}`, { headers: { Accept: "application/json" } })).json() as { recording_id: string }[];
      rows.forEach((row) => tagged.add(row.recording_id));
      if (rows.length < 1000) break;
    }
    const candidates: Candidate[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const rows = await (await ctx.request(`/rest/v1/telephony_call_analyses?select=recording_id,created_at,analyzed_by,summary,transcript&analysis_status=eq.completed&analyzed_by=in.(%22CallingFlow%20AI%22,%22CallingFlow%20Filter%22,%22CallingFlow%20MoM%22)&order=created_at.desc&limit=${PAGE}&offset=${offset}`, { headers: { Accept: "application/json" } })).json() as Candidate[];
      candidates.push(...rows.filter((row) => !tagged.has(row.recording_id) && (!since || row.created_at >= since || row.analyzed_by === "CallingFlow Filter")));
      if (rows.length < PAGE) break;
    }
    // No model for calls the pipeline itself would skip: the filter's own rows, and transcripts too short or repetitive to say anything (same test as isGarbled).
    const reasonOf = (row: Candidate) => (row.analyzed_by === "CallingFlow Filter" ? row.summary : isGarbled(row.transcript ?? "", 0));
    const byRule = candidates.filter((row) => skippedCallTags(reasonOf(row)));
    const ruled = new Set(byRule.map((row) => row.recording_id));
    const needsModel = candidates.filter((row) => (row.analyzed_by === "CallingFlow AI" || row.analyzed_by === "CallingFlow MoM") && (row.transcript ?? "").trim().length > 0 && !ruled.has(row.recording_id));

    if (dryRun) {
      const tokens = needsModel.reduce((sum, row) => { const t = estimateTagTokens((row.transcript ?? "").length); return { input: sum.input + t.input, output: sum.output + t.output }; }, { input: 0, output: 0 });
      const priceIn = Number(req.body?.priceInPerMillion), priceOut = Number(req.body?.priceOutPerMillion);
      return res.status(200).json({
        dryRun: true, already_tagged: tagged.size, to_tag_with_model: needsModel.length, to_tag_by_rule: byRule.length,
        estimated_tokens: tokens,
        estimated_cost: Number.isFinite(priceIn) && Number.isFinite(priceOut) ? Math.round(((tokens.input * priceIn + tokens.output * priceOut) / 1e6) * 100) / 100 : "pass priceInPerMillion and priceOutPerMillion (your model's rates) to get a figure",
        batches_of: limit,
      });
    }

    const deadline = Date.now() + RUN_BUDGET_MS;
    let done = 0, failed = 0;
    const errors: string[] = [];
    for (const row of byRule.slice(0, limit)) {
      const rows = skippedCallTags(reasonOf(row));
      if (rows) { await saveAiTags(ctx, row.recording_id, rows.filter((r) => defs.some((d) => d.dimension === r.dimension && d.key === r.tag_key)), 1); done += 1; }
    }
    const batch = needsModel.slice(0, limit);
    let next = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (next < batch.length && Date.now() < deadline - 20_000) {
        const row = batch[next++];
        try {
          const saved = await tagCall(ctx, row.recording_id, { transcript: row.transcript ?? "", summary: row.summary }, deadline);
          if (saved) done += 1; else failed += 1;
        } catch (error) { failed += 1; if (errors.length < 3) errors.push(error instanceof Error ? error.message : String(error)); }
      }
    }));
    return res.status(200).json({ dryRun: false, tagged: done, failed, errors, remaining: Math.max(0, needsModel.length + byRule.length - done) });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "Unable to tag calls" });
  }
}
