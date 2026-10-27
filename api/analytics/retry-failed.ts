import { nativeCors } from "../_lib/nativeCors.js";
import { failedRecordingIdsSince, istDayStart, processRecording, requeueFailed } from "./_lib/callAnalytics.js";
import { isAdminRequest } from "./_lib/adminAuth.js";

const LOCAL_BATCH = 5;

// Admin button "Process failed calls": every call of today (IST) whose analysis failed goes back on the queue for a fresh round of 3 tries.
export default async function handler(req: any, res: any) {
  if (nativeCors(req, res, "POST")) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    if (!(await isAdminRequest(req))) return res.status(403).json({ error: "Admin access required" });
    const ids = await failedRecordingIdsSince(istDayStart());
    if (!process.env.VERCEL) {
      // Local dev: the database queue wakes the production workers (a different deployment), so run a few here instead and leave the rest untouched.
      const batch = ids.slice(0, LOCAL_BATCH);
      await Promise.allSettled(batch.map((id) => processRecording(id, { manual: true })));
      return res.status(200).json({ found: ids.length, queued: 0, processed: batch.length });
    }
    return res.status(200).json({ found: ids.length, queued: ids.length ? await requeueFailed(ids) : 0 });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "Unable to queue failed calls" });
  }
}
