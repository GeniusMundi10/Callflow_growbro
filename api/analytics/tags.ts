import { HttpError } from "../_lib/db.js";
import { mayActFor, requireMember } from "../_lib/member.js";
import { bodyOf, route } from "../_lib/route.js";
import { DIMENSIONS, loadTagDefs, saveManualTags, type Dimension } from "./_lib/callTags.js";

// A person's edit of one tag dimension on one call, by someone who may act on that call.
// body: { recording_id, dimension, tags: string[] | null }. null = go back to the AI's tags.
export default route({
  POST: async (req) => {
    const member = await requireMember(req, { write: true });
    const body = bodyOf(req);
    const recordingId = typeof body.recording_id === "string" ? body.recording_id : "";
    const dimension = body.dimension as Dimension;
    const tags = body.tags;
    if (!/^[0-9a-f-]{36}$/i.test(recordingId)) throw new HttpError(400, "recording_id is required");
    if (!DIMENSIONS.includes(dimension)) throw new HttpError(400, "Unknown tag dimension");
    if (tags !== null && !(Array.isArray(tags) && tags.every((tag) => typeof tag === "string"))) throw new HttpError(400, "tags must be a list or null");
    const [recording] = await member.db.query<Array<{ agent_id: string | null }>>(`call_recordings?select=agent_id&id=eq.${recordingId}&limit=1`);
    if (!recording) throw new HttpError(404, "Recording not found");
    if (!(await mayActFor(member, recording.agent_id))) throw new HttpError(403, "You cannot edit this call's tags");
    const defs = await loadTagDefs(member.db);
    if (!defs) throw new HttpError(409, "Call tags are not set up yet");
    await saveManualTags(member.db, recordingId, dimension, tags as string[] | null, member.fullName, defs);
    return { ok: true };
  },
});
