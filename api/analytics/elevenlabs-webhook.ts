import { receiveScribeError, receiveScribeResult } from "./_lib/callAnalytics.js";
import { verifyScribeSignature } from "./_lib/elevenLabs.js";

// ElevenLabs posts here when an async transcription finishes or fails. Web-standard handler: the signature is over the raw body.
// It only stores the result and queues the call (api/analytics/worker does the work), so it answers quickly.
// A result that never lands here is fetched by id later (callAnalytics, transcribe).

const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ELEVENLABS_WEBHOOK_SECRET;
  if (!secret) return reply(503, { error: "Webhook is not configured" });
  const raw = await request.text();
  if (!verifyScribeSignature(raw, request.headers.get("elevenlabs-signature"), secret)) return reply(401, { error: "Invalid signature" });
  try {
    const event = JSON.parse(raw);
    let metadata = event.data?.webhook_metadata ?? event.webhook_metadata;
    if (typeof metadata === "string") metadata = JSON.parse(metadata);
    const { recording_id: recordingId, job } = metadata ?? {};
    if (typeof recordingId !== "string" || typeof job !== "string") return reply(200, { result: "ignored" });
    if (event.type === "speech_to_text_transcription" && event.data?.transcription) return reply(200, { result: await receiveScribeResult(recordingId, job, event.data.transcription) });
    if (event.type === "webhook_error") return reply(200, { result: await receiveScribeError(recordingId, job, String(event.error_message ?? "")) });
    return reply(200, { result: "ignored" });
  } catch (error) {
    console.error(`[analytics] ElevenLabs webhook failed: ${error instanceof Error ? error.message : error}`);
    return reply(500, { error: "Webhook processing failed" }); // 5xx: ElevenLabs retries
  }
}
