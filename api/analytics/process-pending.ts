import { createHash, timingSafeEqual } from "node:crypto";
import { companyDb, HttpError, systemDb } from "../_lib/db.js";
import { bearer } from "../_lib/member.js";
import { route } from "../_lib/route.js";
import { processRecording, RUN_BUDGET_MS } from "./_lib/callAnalytics.js";

// The minute job. next_ai_jobs() is the queue: it takes the companies in turn and leaves paused ones out.
const ASK_AGAIN_UNTIL_MS = 50_000; // another round only while 70 s of Vercel's 120 s are left

const digest = (value: string) => createHash("sha256").update(value).digest();

async function run(req: any) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(503, "The job isn't set up.");
  if (!timingSafeEqual(digest(bearer(req)), digest(secret))) throw new HttpError(401, "Unauthorized");
  const started = Date.now();
  const tried = new Set<string>(); // a call that stays pending is left for the next minute, not spun on
  const results: Array<{ recording_id: string; status: string }> = [];
  do {
    const jobs = (await systemDb.rpc<Array<{ company_id: string; recording_id: string }>>("next_ai_jobs", { p_limit: 6, p_per_company: 3 })).filter((job) => !tried.has(job.recording_id));
    if (!jobs.length) break;
    await Promise.all(jobs.map(async ({ company_id, recording_id }) => {
      tried.add(recording_id);
      try {
        const row = await processRecording(companyDb(company_id), recording_id, { deadline: started + RUN_BUDGET_MS });
        results.push({ recording_id, status: String(row.analysis_status || "completed") });
      } catch (error) {
        console.error(`[analytics] job failed for ${recording_id}: ${error instanceof Error ? error.message : error}`);
        results.push({ recording_id, status: "failed" });
      }
    }));
  } while (Date.now() - started <= ASK_AGAIN_UNTIL_MS);
  return { processed: results.length, results };
}

export default route({ GET: run, POST: run });
