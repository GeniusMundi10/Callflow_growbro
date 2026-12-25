import { requireMember } from "../_lib/member.js";
import { route } from "../_lib/route.js";
import { failedRecordingIdsSince, istDayStart, requeueFailed, requireAiOpen } from "./_lib/callAnalytics.js";

// Button "Process failed calls": every call of today (IST) whose analysis failed goes back to pending for a fresh round of 3 tries.
export default route({
  POST: async (req) => {
    const member = await requireMember(req, { roles: ["owner", "admin"], write: true });
    await requireAiOpen(member.db);
    const ids = await failedRecordingIdsSince(member.db, istDayStart());
    return { found: ids.length, queued: ids.length ? await requeueFailed(member.db, ids) : 0 };
  },
});
