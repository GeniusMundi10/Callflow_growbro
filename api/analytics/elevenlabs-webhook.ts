import { companyDb } from "../_lib/db.js";
import { receiveScribeError, receiveScribeResult } from "./_lib/callAnalytics.js";
import { verifyScribeSignature } from "./_lib/elevenLabs.js";

// ElevenLabs posts here when an async transcription finishes or fails. Web-standard handler: the signature is over the raw body.
// It only stores the result and leaves the call pending (process-pending does the work), so it answers quickly.
// A result that never lands here is fetched by id later (callAnalytics, transcribe).

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ELEVENLABS_WEBHOOK_SECRET;
  if (!secret) return reply(503, { error: "Webhook is not configured" });
  const raw = await request.text();
  if (!verifyScribeSignature(raw, request.headers.get("elevenlabs-signature"), secret)) return reply(401, { error: "Invalid signature" });
  try {
    const event = JSON.parse(raw);
    let metadata = event.data?.webhook_metadata ?? event.webhook_metadata;
    if (typeof metadata === "string") { try { metadata = JSON.parse(metadata); } catch { metadata = null; } }
    // Our own metadata, echoed back under ElevenLabs' signature: the company it names is the one we sent the job for.
    const { company_id: companyId, recording_id: recordingId, job } = metadata ?? {};
    if (typeof companyId !== "string" || !UUID.test(companyId) || typeof recordingId !== "string" || typeof job !== "string") return reply(200, { result: "ignored" });
    const db = companyDb(companyId);
    if (event.type === "speech_to_text_transcription" && event.data?.transcription) return reply(200, { result: await receiveScribeResult(db, recordingId, job, event.data.transcription) });
    if (event.type === "webhook_error") return reply(200, { result: await receiveScribeError(db, recordingId, job, String(event.error_message ?? "")) });
    return reply(200, { result: "ignored" });
  } catch (error) {
    console.error(`[analytics] ElevenLabs webhook failed: ${error instanceof Error ? error.message : error}`);
    return reply(500, { error: "Webhook processing failed" }); // 5xx: ElevenLabs retries
  }
}
