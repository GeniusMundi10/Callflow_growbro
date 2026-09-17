const DEFAULT_BUCKET = "call-recordings";
const ANALYSIS_TABLE = "telephony_call_analyses";

type AnyRecord = Record<string, any>;

export type CallAnalysis = {
  customerName: string | null;
  companyName: string | null;
  phoneNumber: string | null;
  productRequirement: string | null;
  budgetRange: string | null;
  timelineForPurchase: string | null;
  decisionMakerStatus: string | null;
  keyObjections: string | null;
  nextFollowUpDate: string | null;
  nextActionRequired: string | null;
  summary: string | null;
  sentiment: "positive" | "neutral" | "negative";
  leadScore: number;
  estimatedRevenue: number;
  revenueCategory: "high_potential" | "needs_followup" | "low_potential" | "no_conversation";
  buyingSignals: string[] | null;
  painPoints: string[] | null;
  competitorMentions: string[] | null;
  complianceOrRiskFlags: string[] | null;
  callQualityScore: number | null;
};

function config() {
  const supabaseUrl = process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  if (!supabaseUrl || !serviceKey) throw new Error("CallingFlow Supabase server secrets are not configured");
  if (!openAiKey) throw new Error("OPENAI_API_KEY is not configured on the server");
  return { supabaseUrl: supabaseUrl.replace(/\/$/, ""), serviceKey, openAiKey };
}

function supabaseHeaders(serviceKey: string, json = false): Record<string, string> {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function supabaseRequest(path: string, init: RequestInit = {}) {
  const { supabaseUrl, serviceKey } = config();
  const response = await fetch(`${supabaseUrl}${path}`, {
    ...init,
    headers: { ...supabaseHeaders(serviceKey), ...(init.headers || {}) },
  });
  if (!response.ok) throw new Error(`Supabase request failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  return response;
}

function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validStoragePath(value: string) {
  return value.length > 0 && value.length <= 1024 && !value.startsWith("/") && !value.includes("..") && !/[\u0000-\u001f]/.test(value);
}

export function validateRecordingId(value: unknown): string {
  if (typeof value !== "string" || !validUuid(value)) throw new Error("recording_id must be a valid UUID");
  return value;
}

async function getRecording(recordingId: string): Promise<AnyRecord> {
  const response = await supabaseRequest(`/rest/v1/call_recordings?id=eq.${encodeURIComponent(recordingId)}&select=*&limit=1`, { headers: { Accept: "application/json" } });
  const rows = await response.json() as AnyRecord[];
  const recording = rows[0];
  if (!recording) throw new Error("Recording not found");
  if (recording.upload_status !== "uploaded") throw new Error("Recording is not uploaded yet");
  if (!recording.answered_at && !["answered", "ANSWERED"].includes(String(recording.call_status || recording.disposition))) throw new Error("Only answered calls are analyzed");
  const bucket = recording.storage_bucket || DEFAULT_BUCKET;
  const storagePath = recording.storage_path;
  if (bucket !== DEFAULT_BUCKET || typeof storagePath !== "string" || !validStoragePath(storagePath)) throw new Error("Recording has no valid private storage path");
  if ((recording.size_bytes ?? 0) <= 44) throw new Error("Recording audio is empty");
  return { ...recording, storage_bucket: bucket, storage_path: storagePath };
}

async function getExistingAnalysis(recordingId: string): Promise<AnyRecord | null> {
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}&select=*&limit=1`, { headers: { Accept: "application/json" } });
  const rows = await response.json() as AnyRecord[];
  return rows[0] || null;
}

async function upsertAnalysis(values: AnyRecord) {
  const { serviceKey } = config();
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?on_conflict=recording_id`, {
    method: "POST",
    headers: { ...supabaseHeaders(serviceKey, true), Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({ ...values, updated_at: new Date().toISOString() }),
  });
  const rows = await response.json() as AnyRecord[];
  return rows[0] || values;
}

async function downloadRecording(recording: AnyRecord) {
  const path = recording.storage_path.split("/").map((part: string) => encodeURIComponent(part)).join("/");
  const response = await supabaseRequest(`/storage/v1/object/${encodeURIComponent(recording.storage_bucket)}/${path}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 256) throw new Error("Downloaded recording is empty");
  return { bytes, contentType: response.headers.get("content-type") || "audio/wav", filename: recording.filename || "call.wav" };
}

async function transcribe(recording: AnyRecord) {
  const { openAiKey } = config();
  const file = await downloadRecording(recording);
  const form = new FormData();
  form.append("file", new Blob([file.bytes], { type: file.contentType }), file.filename);
  form.append("model", process.env.OPENAI_TRANSCRIPTION_MODEL || "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("prompt", "Transcribe this Indian business call faithfully. Preserve Hindi, Hinglish, English, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi and Urdu terms, names, numbers, product names and regulatory terminology. Do not invent words.");
  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${openAiKey}` }, body: form });
  if (!response.ok) throw new Error(`Whisper transcription failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  const result = await response.json() as AnyRecord;
  if (typeof result.text !== "string" || !result.text.trim()) throw new Error("Whisper returned an empty transcript");
  return { text: result.text, language: result.language || null, duration: result.duration || null };
}

const ANALYSIS_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "sales_call_analysis",
    strict: true,
    schema: {
      type: "object",
      properties: {
        customerName: { type: ["string", "null"] },
        companyName: { type: ["string", "null"] },
        phoneNumber: { type: ["string", "null"] },
        productRequirement: { type: ["string", "null"] },
        budgetRange: { type: ["string", "null"] },
        timelineForPurchase: { type: ["string", "null"] },
        decisionMakerStatus: { type: ["string", "null"] },
        keyObjections: { type: ["string", "null"] },
        nextFollowUpDate: { type: ["string", "null"] },
        nextActionRequired: { type: ["string", "null"] },
        summary: { type: ["string", "null"] },
        sentiment: { type: "string", enum: ["positive", "neutral", "negative"] },
        leadScore: { type: "integer", minimum: 0, maximum: 100 },
        estimatedRevenue: { type: "number", minimum: 0 },
        revenueCategory: { type: "string", enum: ["high_potential", "needs_followup", "low_potential", "no_conversation"] },
        buyingSignals: { type: ["array", "null"], items: { type: "string" } },
        painPoints: { type: ["array", "null"], items: { type: "string" } },
        competitorMentions: { type: ["array", "null"], items: { type: "string" } },
        complianceOrRiskFlags: { type: ["array", "null"], items: { type: "string" } },
        callQualityScore: { type: ["integer", "null"], minimum: 0, maximum: 100 },
      },
      required: ["customerName", "companyName", "phoneNumber", "productRequirement", "budgetRange", "timelineForPurchase", "decisionMakerStatus", "keyObjections", "nextFollowUpDate", "nextActionRequired", "summary", "sentiment", "leadScore", "estimatedRevenue", "revenueCategory", "buyingSignals", "painPoints", "competitorMentions", "complianceOrRiskFlags", "callQualityScore"],
      additionalProperties: false,
    },
  },
};

async function analyzeTranscript(recording: AnyRecord, transcript: string): Promise<CallAnalysis> {
  const { openAiKey } = config();
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_ANALYSIS_MODEL || "gpt-4o-mini",
      temperature: 0,
      response_format: ANALYSIS_SCHEMA,
      messages: [
        { role: "system", content: "You analyze Indian sales calls. Return only the requested JSON. Never invent facts. Use null when unknown. Write summary in English. leadScore must be 0 for silence, IVR-only, hold music, automated messages, or unusable conversations. Extract customer name, company, requirement, budget, timeline, objections, buying signals, next action and revenue potential from the transcript." },
        { role: "user", content: `Call metadata: caller=${recording.caller_number || "unknown"}; DID=${recording.called_did || "unknown"}; agent=${recording.agent_name || "unknown"}; source=${recording.source_name || "unknown"}.\n\nTranscript:\n${transcript}` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Call analysis failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  const payload = await response.json() as AnyRecord;
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Analysis model returned no structured result");
  return JSON.parse(content) as CallAnalysis;
}

export async function processRecording(recordingId: string) {
  validateRecordingId(recordingId);
  const recording = await getRecording(recordingId);
  const existing = await getExistingAnalysis(recordingId);
  if (existing?.analysis_status === "completed" && existing?.transcript_status === "completed") return existing;
  await upsertAnalysis({ recording_id: recordingId, transcript_status: "processing", analysis_status: "processing", analysis_error: null, processing_attempts: (existing?.processing_attempts || 0) + 1 });
  try {
    const tx = await transcribe(recording);
    const analysis = await analyzeTranscript(recording, tx.text);
    return await upsertAnalysis({
      recording_id: recordingId,
      transcript: tx.text,
      transcript_language: tx.language,
      transcript_status: "completed",
      analysis_status: "completed",
      analysis_error: null,
      customer_name: analysis.customerName,
      company_name: analysis.companyName,
      phone_number: analysis.phoneNumber || recording.caller_number || null,
      product_requirement: analysis.productRequirement,
      budget_range: analysis.budgetRange,
      timeline_for_purchase: analysis.timelineForPurchase,
      decision_maker_status: analysis.decisionMakerStatus,
      key_objections: analysis.keyObjections,
      next_follow_up_date: analysis.nextFollowUpDate,
      next_action_required: analysis.nextActionRequired,
      summary: analysis.summary,
      sentiment: analysis.sentiment,
      lead_score: analysis.leadScore,
      estimated_revenue: analysis.estimatedRevenue,
      revenue_category: analysis.revenueCategory,
      buying_signals: analysis.buyingSignals,
      pain_points: analysis.painPoints,
      competitor_mentions: analysis.competitorMentions,
      compliance_or_risk_flags: analysis.complianceOrRiskFlags,
      call_quality_score: analysis.callQualityScore,
      analyzed_by: "CallingFlow AI",
      analyzed_at: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Analytics processing failed";
    await upsertAnalysis({ recording_id: recordingId, transcript_status: "failed", analysis_status: "failed", analysis_error: message }).catch(() => {});
    throw error;
  }
}

export async function getAnalysis(recordingId: string) {
  validateRecordingId(recordingId);
  return getExistingAnalysis(recordingId);
}

export function integrationSecretValid(received: string | undefined) {
  const expected = process.env.CALLINGFLOW_INTEGRATION_SECRET || process.env.ANALYTICS_WEBHOOK_SECRET;
  return Boolean(expected && received && received === expected);
}

export function extractRecordingId(body: AnyRecord) {
  const record = body?.recording || body?.record || body?.new || body;
  return validateRecordingId(record?.recording_id || record?.id);
}

export function publicAnalysis(row: AnyRecord | null) {
  if (!row) return null;
  return row;
}

export const ANALYTICS_TABLE_NAME = ANALYSIS_TABLE;
export const RECORDINGS_BUCKET = DEFAULT_BUCKET;
export const analysisConfigForDocs = { transcriptionModel: "whisper-1", analysisModel: "gpt-4o-mini" };

export async function getUploadedAnsweredRecordingIds(limit = 20) {
  const response = await supabaseRequest(`/rest/v1/call_recordings?select=id&upload_status=eq.uploaded&answered_at=not.is.null&order=created_at.desc&limit=${Math.min(limit, 100)}`, { headers: { Accept: "application/json" } });
  return response.json() as Promise<Array<{ id: string }>>;
}
