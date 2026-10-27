import { analyzeMinutes, type Minutes } from "./minutes.js";

const DEFAULT_BUCKET = "call-recordings";
const ANALYSIS_TABLE = "telephony_call_analyses";

type AnyRecord = Record<string, any>;

export const MAX_ANALYTICS_ATTEMPTS = 6;
export function analysisRetryDue(row: AnyRecord, now = Date.now()) {
  if (row.analysis_status === "processing" || row.analysis_status === "completed") return false;
  if (Number(row.consecutive_failures ?? row.processing_attempts ?? 0) >= MAX_ANALYTICS_ATTEMPTS) return false;
  return !row.next_attempt_at || new Date(row.next_attempt_at).getTime() <= now;
}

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
  buyingUrgency: "within_15_days" | "within_1_month" | "after_1_month" | "unknown";
  potentialRevenueBand: "above_2_5_lakhs" | "50k_to_2_5_lakhs" | "less_than_50k" | "unknown";
  metricEvaluations: MetricEvaluation[];
  coachingSummary: string | null;
  improvementAreas: string[] | null;
  recommendedActionables: Array<"quotation" | "send_information" | "demand_information" | "meeting" | "callback"> | null;
};

export type MetricStatus = "hit" | "missed" | "not_applicable" | "negative";

export type MetricEvaluation = {
  metricId: string;
  triggerPresent: boolean | null;
  status: MetricStatus;
  evidence: string | null;
  reasoning: string | null;
  confidence: number;
};

type EfficacyMetricConfig = {
  id: string;
  label: string;
  prefix: string;
  type: "trigger" | "behavioral";
  mandatory: boolean;
};

export const EFFICACY_METRICS: EfficacyMetricConfig[] = [
  { id: "knowledge_impartation", label: "Knowledge impartation", prefix: "KI", type: "trigger", mandatory: true },
  { id: "price_justification", label: "Price justification handling", prefix: "PJ", type: "trigger", mandatory: false },
  { id: "negotiations", label: "Negotiations", prefix: "NEG", type: "trigger", mandatory: false },
  { id: "existing_client_references", label: "Existing client references", prefix: "ECR", type: "trigger", mandatory: false },
  { id: "similar_products_served", label: "Similar products served", prefix: "SPS", type: "trigger", mandatory: false },
  { id: "similar_state_city_served", label: "Similar state/city served", prefix: "SSS", type: "trigger", mandatory: false },
  { id: "similar_industry_served", label: "Similar industry served", prefix: "SIS", type: "trigger", mandatory: false },
  { id: "upselling", label: "Relevant upselling", prefix: "UP", type: "trigger", mandatory: true },
  { id: "case_studies", label: "Relevant achievements/case studies", prefix: "CS", type: "trigger", mandatory: false },
  { id: "subtle_fear_expansion", label: "Subtle expansion of fear", prefix: "SEF", type: "trigger", mandatory: false },
  { id: "legal_padded_benefits", label: "Legal padded benefits", prefix: "LPB", type: "trigger", mandatory: false },
  { id: "language_matching", label: "Language matching", prefix: "LM", type: "behavioral", mandatory: false },
  { id: "confidence_inducement", label: "Confidence inducement", prefix: "CI", type: "behavioral", mandatory: false },
  { id: "dead_air_senior_help", label: "Dead air and senior help", prefix: "DASH", type: "behavioral", mandatory: false },
  { id: "documentation_assurance", label: "Documentation assurance", prefix: "DA", type: "behavioral", mandatory: false },
  { id: "impatient_tone", label: "Impatient or rude tone", prefix: "IT", type: "behavioral", mandatory: false },
];

export type ComputedEfficacy = {
  evaluations: Array<MetricEvaluation & { label: string; prefix: string; mandatory: boolean; weight: number }>;
  rawScore: number;
  maxPossible: number;
  compositeScore: number;
  mandatorySubscore: number;
  optionalSubscore: number;
  penaltyApplied: number;
  passedGate: boolean;
  mandatoryAllHit: boolean;
  optionalHitRate: number;
  negativeFlagCount: number;
  gateReasoning: string;
  efficacyStatus: "excellent" | "strong" | "needs_coaching" | "critical";
};

export function computeLeadScore(buyingUrgency: CallAnalysis["buyingUrgency"], potentialRevenueBand: CallAnalysis["potentialRevenueBand"]) {
  const matrix: Record<string, Record<string, { temperature: "hot" | "warm" | "cold"; score: number }>> = {
    within_15_days: {
      above_2_5_lakhs: { temperature: "hot", score: 100 },
      "50k_to_2_5_lakhs": { temperature: "hot", score: 85 },
      less_than_50k: { temperature: "hot", score: 70 },
    },
    within_1_month: {
      above_2_5_lakhs: { temperature: "hot", score: 85 },
      "50k_to_2_5_lakhs": { temperature: "warm", score: 65 },
      less_than_50k: { temperature: "warm", score: 50 },
    },
    after_1_month: {
      above_2_5_lakhs: { temperature: "warm", score: 65 },
      "50k_to_2_5_lakhs": { temperature: "cold", score: 40 },
      less_than_50k: { temperature: "cold", score: 25 },
    },
  };
  const selected = matrix[buyingUrgency]?.[potentialRevenueBand];
  if (!selected) return { temperature: "unknown" as const, score: 0, reason: "Buying urgency or potential revenue was not detected." };
  return { ...selected, reason: `${buyingUrgency.replaceAll("_", " ")} and ${potentialRevenueBand.replaceAll("_", " ")}.` };
}

export function computeEfficacy(evaluations: MetricEvaluation[]): ComputedEfficacy {
  const byId = new Map(evaluations.map((evaluation) => [evaluation.metricId, evaluation]));
  const normalized = EFFICACY_METRICS.map((metric) => {
    const evaluation = byId.get(metric.id) ?? { metricId: metric.id, triggerPresent: null, status: metric.type === "behavioral" ? "hit" : "not_applicable", evidence: null, reasoning: "No evidence was returned.", confidence: 0 };
    return { ...evaluation, label: metric.label, prefix: metric.prefix, mandatory: metric.mandatory, weight: metric.mandatory ? 3 : 1 };
  });
  let rawScore = 0;
  let maxPossible = 0;
  let mandatoryHit = 0;
  let mandatoryApplicable = 0;
  let optionalHit = 0;
  let optionalApplicable = 0;
  let optionalHitOrMiss = 0;
  let penaltyApplied = 0;
  let negativeFlagCount = 0;
  for (const metric of normalized) {
    if (metric.status === "not_applicable") continue;
    maxPossible += metric.weight;
    if (metric.status === "hit") {
      rawScore += metric.weight;
      if (metric.mandatory) mandatoryHit += 1;
      else {
        optionalHit += 1;
        optionalApplicable += 1;
      }
      if (!metric.mandatory) optionalHitOrMiss += 1;
    } else if (metric.status === "negative") {
      rawScore -= metric.weight * 2;
      penaltyApplied += metric.weight * 2;
      negativeFlagCount += 1;
      if (metric.mandatory) mandatoryApplicable += 1;
      else optionalApplicable += 1;
    } else if (metric.status === "missed") {
      if (metric.mandatory) mandatoryApplicable += 1;
      else optionalApplicable += 1;
      if (!metric.mandatory) optionalHitOrMiss += 1;
    }
    if (metric.mandatory && metric.status === "hit") mandatoryApplicable += 1;
  }
  const compositeScore = maxPossible ? Math.max(0, (rawScore / maxPossible) * 100) : 0;
  const mandatorySubscore = mandatoryApplicable ? (mandatoryHit / mandatoryApplicable) * 100 : 100;
  const optionalSubscore = optionalApplicable ? (optionalHit / optionalApplicable) * 100 : 100;
  const optionalHitRate = optionalHitOrMiss ? optionalHit / optionalHitOrMiss : 1;
  const mandatoryAllHit = normalized.filter((metric) => metric.mandatory).every((metric) => metric.status !== "missed");
  const passedGate = mandatoryAllHit && negativeFlagCount === 0 && optionalHitRate >= 0.5;
  const reasons: string[] = [];
  if (!mandatoryAllHit) reasons.push("one or more mandatory metrics were missed");
  if (negativeFlagCount) reasons.push(`${negativeFlagCount} negative behavior flag${negativeFlagCount === 1 ? "" : "s"}`);
  if (optionalHitRate < 0.5) reasons.push("optional hit rate is below 50%");
  const efficacyStatus = compositeScore >= 85 ? "excellent" : compositeScore >= 70 ? "strong" : compositeScore >= 50 ? "needs_coaching" : "critical";
  return { evaluations: normalized, rawScore, maxPossible, compositeScore: Math.round(compositeScore * 10) / 10, mandatorySubscore: Math.round(mandatorySubscore * 10) / 10, optionalSubscore: Math.round(optionalSubscore * 10) / 10, penaltyApplied, passedGate, mandatoryAllHit, optionalHitRate: Math.round(optionalHitRate * 1000) / 1000, negativeFlagCount, gateReasoning: passedGate ? "Passed: mandatory metrics were handled, no negative flags were detected, and optional performance met the threshold." : `Failed gate: ${reasons.join("; ") || "insufficient applicable evidence"}.`, efficacyStatus };
}

function config() {
  const supabaseUrl = process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  const wisprFlowKey = process.env.WISPR_FLOW_API_KEY;
  if (!supabaseUrl || !serviceKey) throw new Error("CallingFlow Supabase server secrets are not configured");
  if (!openAiKey && !wisprFlowKey) throw new Error("OPENAI_API_KEY or WISPR_FLOW_API_KEY is required on the server");
  return { supabaseUrl: supabaseUrl.replace(/\/$/, ""), serviceKey, openAiKey, wisprFlowKey };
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

const phoneKey = (value: unknown) => String(value ?? "").replace(/\D/g, "").slice(-10);

/**
 * The customer's number for the analysis. The model is shown caller/DID metadata and, when the customer's number is never
 * spoken (always on WhatsApp calls), copies the DID, which there is the agent's own mobile. So an extracted number that is
 * the agent's or the DID is dropped unless it is the customer. Phone-sync outgoing rows store the agent in caller_number
 * and the customer in called_did (same rule as customerNumber in src/lib/leads.ts).
 */
export function customerPhone(extracted: string | null | undefined, recording: AnyRecord): string | null {
  const agent = phoneKey(recording.agent_number);
  const customer = agent && phoneKey(recording.caller_number) === agent ? recording.called_did : recording.caller_number;
  const customerKey = phoneKey(customer);
  const key = phoneKey(extracted);
  const notCustomer = new Set([agent, phoneKey(recording.called_did)].filter((k) => k && k !== customerKey));
  if (key && !notCustomer.has(key)) return extracted!;
  return customerKey && customerKey !== agent ? customer : null;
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
  const explicitStatus = String(recording.call_status || recording.disposition || "").toUpperCase();
  const legacyAnswered = !recording.answered_at && !explicitStatus && Number(recording.size_bytes || 0) > 44;
  if (!recording.answered_at && !["ANSWERED"].includes(explicitStatus) && !legacyAnswered) throw new Error("Only answered calls are analyzed");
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

async function claimAnalysis(recordingId: string, attempts: number) {
  const { serviceKey } = config();
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}&analysis_status=in.(pending,failed)&locked_at=is.null`, {
    method: "PATCH",
    headers: { ...supabaseHeaders(serviceKey, true), Prefer: "return=representation" },
    body: JSON.stringify({
      transcript_status: "processing",
      analysis_status: "processing",
      analysis_error: null,
      processing_attempts: attempts,
      next_attempt_at: null,
      locked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),
  });
  const rows = await response.json() as AnyRecord[];
  return rows[0] || null;
}

async function claimScoringBackfill(recordingId: string, attempts: number) {
  const { serviceKey } = config();
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}&analysis_status=eq.completed&transcript_status=eq.completed&metric_evaluations=is.null&locked_at=is.null`, {
    method: "PATCH",
    headers: { ...supabaseHeaders(serviceKey, true), Prefer: "return=representation" },
    body: JSON.stringify({ analysis_status: "processing", analysis_error: null, processing_attempts: attempts, locked_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  });
  const rows = await response.json() as AnyRecord[];
  return rows[0] || null;
}

async function downloadRecording(recording: AnyRecord) {
  const path = recording.storage_path.split("/").map((part: string) => encodeURIComponent(part)).join("/");
  const response = await supabaseRequest(`/storage/v1/object/${encodeURIComponent(recording.storage_bucket)}/${path}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 256) throw new Error("Downloaded recording is empty");
  return { bytes, contentType: response.headers.get("content-type") || "audio/wav", filename: recording.filename || "call.wav" };
}

type DecodedWav = { sampleRate: number; channels: number; bitsPerSample: number; audioFormat: number; samples: Float32Array };

function readAscii(view: DataView, offset: number, length: number) {
  return Array.from({ length }, (_, index) => String.fromCharCode(view.getUint8(offset + index))).join("");
}

function decodeWav(bytes: Uint8Array): DecodedWav {
  if (bytes.length < 44 || readAscii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, 4) !== "RIFF" || readAscii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 8, 4) !== "WAVE") {
    throw new Error("Wispr Flow requires WAV audio recordings");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLength = view.getUint32(offset + 4, true);
    const chunkData = offset + 8;
    if (chunkId === "fmt " && chunkLength >= 16 && chunkData + 16 <= view.byteLength) {
      audioFormat = view.getUint16(chunkData, true);
      channels = view.getUint16(chunkData + 2, true);
      sampleRate = view.getUint32(chunkData + 4, true);
      bitsPerSample = view.getUint16(chunkData + 14, true);
    } else if (chunkId === "data") {
      dataOffset = chunkData;
      dataLength = Math.min(chunkLength, view.byteLength - chunkData);
      break;
    }
    offset = chunkData + chunkLength + (chunkLength % 2);
  }
  if (dataOffset < 0 || !channels || !sampleRate || !bitsPerSample || ![1, 3].includes(audioFormat)) throw new Error("Unsupported WAV format for Wispr Flow");
  const bytesPerSample = Math.ceil(bitsPerSample / 8);
  const frameBytes = bytesPerSample * channels;
  if (!frameBytes || dataLength < frameBytes) throw new Error("WAV audio data is empty");
  const frames = Math.floor(dataLength / frameBytes);
  const mono = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const sampleOffset = dataOffset + frame * frameBytes + channel * bytesPerSample;
      let sample = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(sampleOffset, true);
      } else if (bitsPerSample === 8) {
        sample = (view.getUint8(sampleOffset) - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(sampleOffset, true) / 32768;
      } else if (bitsPerSample === 24) {
        const value = view.getUint8(sampleOffset) | (view.getUint8(sampleOffset + 1) << 8) | (view.getInt8(sampleOffset + 2) << 16);
        sample = value / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(sampleOffset, true) / 2147483648;
      } else {
        throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
      }
      sum += Number.isFinite(sample) ? sample : 0;
    }
    mono[frame] = Math.max(-1, Math.min(1, sum / channels));
  }
  return { sampleRate, channels, bitsPerSample, audioFormat, samples: mono };
}

function resample(samples: Float32Array, sourceRate: number, targetRate: number) {
  if (sourceRate === targetRate) return samples;
  const targetLength = Math.max(1, Math.round(samples.length * targetRate / sourceRate));
  const output = new Float32Array(targetLength);
  const ratio = sourceRate / targetRate;
  for (let index = 0; index < targetLength; index += 1) {
    const sourcePosition = index * ratio;
    const left = Math.floor(sourcePosition);
    const right = Math.min(left + 1, samples.length - 1);
    const fraction = sourcePosition - left;
    output[index] = samples[left] * (1 - fraction) + samples[right] * fraction;
  }
  return output;
}

function encodePcm16Wav(samples: Float32Array, sampleRate = 16000) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, value: string) => value.split("").forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) view.setInt16(44 + index * 2, Math.max(-32768, Math.min(32767, Math.round(samples[index] * (samples[index] < 0 ? 32768 : 32767)))), true);
  return bytes;
}

function createWisprChunks(bytes: Uint8Array) {
  const decoded = decodeWav(bytes);
  const samples = resample(decoded.samples, decoded.sampleRate, 16000);
  const maxSamplesPerRequest = 16000 * 5 * 60 + 16000 * 30;
  const chunks: Uint8Array[] = [];
  for (let start = 0; start < samples.length; start += maxSamplesPerRequest) chunks.push(encodePcm16Wav(samples.slice(start, Math.min(start + maxSamplesPerRequest, samples.length))));
  return chunks;
}

function containsDevanagari(value: string) {
  return /[\u0900-\u097F]/.test(value);
}

async function romanizeTranscript(text: string) {
  if (!containsDevanagari(text)) return text;
  const { openAiKey } = config();
  if (!openAiKey) throw new Error("OPENAI_API_KEY is required to convert Indic-script transcript to Latin script");
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_ANALYSIS_MODEL || "gpt-4o-mini",
      temperature: 0,
      messages: [
        { role: "system", content: "Convert the supplied Indian call transcript to faithful Latin-script Romanized Hinglish. Preserve the meaning, speaker turns, names, numbers, product terms and uncertainty. Do not translate or summarize. Never output Devanagari or any other Indic script. Return only the converted transcript." },
        { role: "user", content: text },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Romanized transcript normalization failed (${response.status})`);
  const result = await response.json() as AnyRecord;
  const normalized = result.choices?.[0]?.message?.content;
  if (typeof normalized !== "string" || !normalized.trim() || containsDevanagari(normalized)) throw new Error("Transcript normalization did not produce Latin-script text");
  return normalized.trim();
}

// Telephone WAVs are split losslessly on sample frames with a short silence
// boundary search. This avoids model duration/upload limits without FFmpeg.
export function createOpenAiWavChunks(bytes: Uint8Array) {
  const decoded = decodeWav(bytes);
  const duration = decoded.samples.length / decoded.sampleRate;
  if (duration < 0.5) throw new Error("Recording contains less than half a second of usable audio");
  const mono = resample(decoded.samples, decoded.sampleRate, 16000);
  const maxSamples = 16000 * 300;
  const chunks: Uint8Array[] = [];
  let start = 0;
  while (start < mono.length) {
    let end = Math.min(start + maxSamples, mono.length);
    if (end < mono.length) {
      let best = end;
      let lowestEnergy = Number.POSITIVE_INFINITY;
      for (let position = end - 16000 * 5; position < end; position += 1600) {
        let energy = 0;
        for (let index = position; index < position + 1600; index += 1) energy += mono[index] ** 2;
        if (energy < lowestEnergy) { lowestEnergy = energy; best = position + 800; }
      }
      end = best;
    }
    chunks.push(encodePcm16Wav(mono.slice(start, end)));
    start = end;
  }
  return chunks;
}

interface DiarizedSegment { speaker?: string; start?: number; end?: number; text?: string }

const wavSeconds = (chunk: Uint8Array) => Math.max(0, chunk.length - 44) / 32000; // 16 kHz mono PCM16, 44-byte header

function clock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Turns diarized segments into `[m:ss] Label: text` lines (the format CallIntelligence.tsx parses). First speaker seen = Agent/Customer on outbound calls, else Speaker 1/2. */
export function buildDiarizedLines(segments: DiarizedSegment[], offsetSeconds: number, outbound: boolean, texts = segments.map((segment) => segment.text ?? "")) {
  const order: string[] = [];
  const lines: string[] = [];
  segments.forEach((segment, index) => {
    const text = texts[index]?.trim();
    if (!text) return;
    const speaker = String(segment.speaker ?? "?");
    if (!order.includes(speaker)) order.push(speaker);
    const n = order.indexOf(speaker);
    const label = outbound && n < 2 ? (n === 0 ? "Agent" : "Customer") : `Speaker ${n + 1}`;
    lines.push(`[${clock(offsetSeconds + (segment.start ?? 0))}] ${label}: ${text}`);
  });
  return lines;
}

/** Romanizes only the Devanagari segment texts in one call; falls back to one call per segment if the model changes the line count. */
async function romanizeSegments(texts: string[]) {
  const idx = texts.map((text, i) => (containsDevanagari(text) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return texts;
  const out = [...texts];
  const batch = (await romanizeTranscript(idx.map((i) => texts[i].replace(/\s*\n\s*/g, " ")).join("\n"))).split("\n").filter((line) => line.trim());
  if (batch.length === idx.length) idx.forEach((i, k) => { out[i] = batch[k]; });
  else for (const i of idx) out[i] = await romanizeTranscript(texts[i]);
  return out;
}

interface TranscriptionResult {
  text: string;
  language: string | null;
  duration: null;
  checkpoint?: AnyRecord;
}

async function transcribe(recording: AnyRecord, checkpoint?: AnyRecord | null): Promise<TranscriptionResult> {
  const { openAiKey, wisprFlowKey } = config();
  const file = await downloadRecording(recording);
  const provider = process.env.CALLINGFLOW_TRANSCRIPTION_PROVIDER || (wisprFlowKey ? "wispr" : "openai");
  if (provider === "openai") {
    if (!openAiKey) throw new Error("OPENAI_API_KEY is not configured for OpenAI transcription");
    const model = process.env.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-transcribe-diarize";
    const wav = file.filename.toLowerCase().endsWith(".wav");
    const chunks = wav ? createOpenAiWavChunks(file.bytes) : [file.bytes];
    const diarize = model.includes("diarize");
    const outbound = /out/i.test(String(recording.direction ?? recording.call_direction ?? ""));
    const signature = `${file.filename}:${file.bytes.length}:${model}:pcm16-300s-v1${diarize ? "-dz2" : ""}`;
    const resumable = chunks.length > 1;
    const saved = checkpoint?.signature === signature && Array.isArray(checkpoint.texts) ? checkpoint : null;
    const texts: string[] = saved?.texts ?? [];
    let language: string | null = saved?.language ?? null;
    const first = saved?.next_index ?? 0;
    const end = resumable ? Math.min(first + 1, chunks.length) : chunks.length;
    for (let index = first; index < end; index += 1) {
      const chunk = chunks[index];
      if (chunk.length > 25 * 1024 * 1024) throw new Error("Recording exceeds the transcription upload limit; upload a smaller audio file");
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(chunk).buffer], { type: wav ? "audio/wav" : file.contentType }), wav ? "call.wav" : file.filename);
      form.append("model", model);
      form.append("temperature", "0");
      if (model === "whisper-1") form.append("response_format", "verbose_json");
      if (diarize) { form.append("response_format", "diarized_json"); form.append("chunking_strategy", "auto"); }
      const response = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${openAiKey}` }, body: form });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({})) as AnyRecord;
        const code = String(failure.error?.code || "request_rejected").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
        throw new Error(`OpenAI transcription failed (${response.status}; ${code})`);
      }
      const result = await response.json() as AnyRecord;
      if (diarize) {
        const segments = (Array.isArray(result.segments) ? result.segments : []) as DiarizedSegment[];
        const raw = segments.map((segment) => String(segment.text ?? "").trim());
        if (!raw.some(Boolean)) throw new Error("OpenAI transcription returned an empty transcript");
        if (/transcribe faithfully|do not invent words|do not use devanagari|preserve names, phone numbers/i.test(raw.join(" "))) throw new Error("Transcription returned instruction-like hallucinated text");
        if (raw.some(containsDevanagari)) language = "hi";
        const offset = chunks.slice(0, index).reduce((sum, c) => sum + wavSeconds(c), 0);
        texts.push(buildDiarizedLines(segments, wav ? offset : 0, outbound, await romanizeSegments(raw)).join("\n"));
        continue;
      }
      if (typeof result.text !== "string" || !result.text.trim()) throw new Error("OpenAI transcription returned an empty transcript");
      const text = result.text.trim();
      if (/transcribe faithfully|do not invent words|do not use devanagari|preserve names, phone numbers/i.test(text)) throw new Error("Transcription returned instruction-like hallucinated text");
      texts.push(resumable ? await romanizeTranscript(text) : text);
      language = result.language || language;
    }
    if (resumable && first < chunks.length) return { text: "", language: language || "en", duration: null, checkpoint: { signature, next_index: end, total: chunks.length, texts, language } };
    if (diarize) return { text: texts.join("\n"), language: language || "en", duration: null };
    return { text: resumable ? texts.join("\n\n") : await romanizeTranscript(texts.join("\n\n")), language: language || "en", duration: null };
  }
  if (provider !== "wispr" || !wisprFlowKey) throw new Error(`Unsupported transcription provider: ${provider}`);
  const chunks = createWisprChunks(file.bytes);
  const transcripts: string[] = [];
  let language: string | null = null;
  for (const chunk of chunks) {
    if (chunk.byteLength > 25 * 1024 * 1024) throw new Error("Recording chunk exceeds Wispr Flow's 25 MB limit");
    const response = await fetch(process.env.WISPR_FLOW_API_URL || "https://platform-api.wisprflow.ai/api/v1/dash/api", {
      method: "POST",
      headers: { Authorization: `Bearer ${wisprFlowKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        audio: Buffer.from(chunk).toString("base64"),
        language: ["en", "hi"],
        context: {
          app: { type: "business_call" },
          dictionary_context: [recording.agent_name, recording.source_name, recording.called_did].filter(Boolean),
          content_text: "Indian sales and customer-service telephone call. Prefer English or Romanized Hinglish in Latin script.",
        },
      }),
    });
    if (!response.ok) throw new Error(`Wispr Flow transcription failed (${response.status})`);
    const result = await response.json() as AnyRecord;
    const text = result.text || result.transcription || result.formatted_text;
    if (typeof text !== "string" || !text.trim()) throw new Error("Wispr Flow returned an empty transcript");
    transcripts.push(text.trim());
    if (typeof result.language === "string") language = result.language;
  }
  const text = await romanizeTranscript(transcripts.join("\n\n"));
  return { text, language, duration: null };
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
        buyingUrgency: { type: "string", enum: ["within_15_days", "within_1_month", "after_1_month", "unknown"] },
        potentialRevenueBand: { type: "string", enum: ["above_2_5_lakhs", "50k_to_2_5_lakhs", "less_than_50k", "unknown"] },
        metricEvaluations: {
          type: "array",
          items: {
            type: "object",
            properties: {
              metricId: { type: "string", enum: EFFICACY_METRICS.map((metric) => metric.id) },
              triggerPresent: { type: ["boolean", "null"] },
              status: { type: "string", enum: ["hit", "missed", "not_applicable", "negative"] },
              evidence: { type: ["string", "null"] },
              reasoning: { type: ["string", "null"] },
              confidence: { type: "number", minimum: 0, maximum: 1 },
            },
            required: ["metricId", "triggerPresent", "status", "evidence", "reasoning", "confidence"],
            additionalProperties: false,
          },
        },
        coachingSummary: { type: ["string", "null"] },
        improvementAreas: { type: ["array", "null"], items: { type: "string" } },
        recommendedActionables: { type: ["array", "null"], items: { type: "string", enum: ["quotation", "send_information", "demand_information", "meeting", "callback"] } },
      },
      required: ["customerName", "companyName", "phoneNumber", "productRequirement", "budgetRange", "timelineForPurchase", "decisionMakerStatus", "keyObjections", "nextFollowUpDate", "nextActionRequired", "summary", "sentiment", "leadScore", "estimatedRevenue", "revenueCategory", "buyingSignals", "painPoints", "competitorMentions", "complianceOrRiskFlags", "callQualityScore", "buyingUrgency", "potentialRevenueBand", "metricEvaluations", "coachingSummary", "improvementAreas", "recommendedActionables"],
      additionalProperties: false,
    },
  },
};

/** Which pipeline an agent's calls use. Any lookup problem (e.g. migration not applied yet) falls back to the sales analysis. */
async function agentTeam(agentName: unknown): Promise<string> {
  if (typeof agentName !== "string" || !agentName.trim()) return "sales";
  try {
    const response = await supabaseRequest(`/rest/v1/sales_agents?select=team&full_name=eq.${encodeURIComponent(agentName)}&limit=1`, { headers: { Accept: "application/json" } });
    const team = ((await response.json()) as AnyRecord[])[0]?.team;
    return typeof team === "string" && team ? team : "sales";
  } catch { return "sales"; }
}

async function upsertMinutes(recordingId: string, minutes: Minutes) {
  const { serviceKey } = config();
  await supabaseRequest(`/rest/v1/telephony_call_minutes?on_conflict=recording_id`, {
    method: "POST",
    headers: { ...supabaseHeaders(serviceKey, true), Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ recording_id: recordingId, ...minutes, updated_at: new Date().toISOString() }),
  });
}

async function analyzeTranscript(recording: AnyRecord, transcript: string): Promise<CallAnalysis> {
  const { openAiKey } = config();
  if (!openAiKey) throw new Error("OPENAI_API_KEY is required for structured sales-field extraction");
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_ANALYSIS_MODEL || "gpt-4o-mini",
      temperature: 0,
      response_format: ANALYSIS_SCHEMA,
      messages: [
        { role: "system", content: `You analyze Indian sales calls. Return only the requested JSON. Never invent facts; use null, unknown, or not_applicable when evidence is absent. Write summary, reasoning, coaching, and evidence in English or Romanized Hinglish using Latin script only. leadScore must be 0 for silence, IVR-only, hold music, automated messages, or unusable conversations. Extract customer name, company, requirement, budget, timeline, objections, buying signals, next action and revenue potential from the transcript. For buyingUrgency use within_15_days, within_1_month, after_1_month, or unknown. For potentialRevenueBand use above_2_5_lakhs, 50k_to_2_5_lakhs, less_than_50k, or unknown. Evaluate every metric exactly once using these IDs: ${EFFICACY_METRICS.map((metric) => `${metric.id} (${metric.type})`).join(", ")}. Trigger metrics: if the client situation never arose, use not_applicable; if it arose and the rep handled it, use hit; if it arose and the rep did not handle it, use missed. Behavioral metrics are always applicable: use negative only for clear negative evidence, otherwise hit. Never mark a trigger metric negative. Evidence must be a short faithful quote or paraphrase grounded in the transcript; do not invent quotes. For ambiguous triggers prefer not_applicable with lower confidence. Recommended actionables may include only quotation, send_information, demand_information, meeting, callback.` },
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
  if (!existing) await upsertAnalysis({ recording_id: recordingId, transcript_status: "pending", analysis_status: "pending", processing_attempts: 0, locked_at: null });
  const scoringBackfill = existing?.analysis_status === "completed" && existing?.transcript_status === "completed" && !existing.metric_evaluations && typeof existing.transcript === "string" && existing.transcript.trim().length > 0;
  if (existing?.analysis_status === "completed" && existing?.transcript_status === "completed" && !scoringBackfill) return existing;
  if (existing?.analysis_status === "processing") {
    const lockedAt = existing.locked_at ? new Date(existing.locked_at).getTime() : NaN;
    if (!Number.isNaN(lockedAt) && Date.now() - lockedAt < 15 * 60 * 1000) return existing;
  }
  const attempts = (existing?.processing_attempts || 0) + 1;
  const claimed = scoringBackfill ? await claimScoringBackfill(recordingId, attempts) : await claimAnalysis(recordingId, attempts);
  if (!claimed) {
    const current = await getExistingAnalysis(recordingId);
    return current || existing;
  }
  try {
    const reuseTranscript = existing?.transcript_status === "completed" && typeof existing.transcript === "string" && existing.transcript.trim().length > 0;
    const tx = reuseTranscript ? { text: existing.transcript as string, language: existing.transcript_language || "en", duration: null } : await transcribe(recording, existing?.transcription_checkpoint);
    if ("checkpoint" in tx && tx.checkpoint) return await upsertAnalysis({ recording_id: recordingId, transcription_checkpoint: tx.checkpoint, transcript_status: "pending", analysis_status: "pending", analysis_error: null, locked_at: null, next_attempt_at: null, consecutive_failures: 0 });
    if (!reuseTranscript) await upsertAnalysis({ recording_id: recordingId, transcript: tx.text, transcript_language: tx.language, transcript_status: "completed", analysis_status: "processing" });
    if (await agentTeam(recording.agent_name) !== "sales") {
      const minutes = await analyzeMinutes(recording, tx.text, config().openAiKey);
      await upsertMinutes(recordingId, minutes);
      // metric_evaluations = [] (not null) so the scoring-backfill sweep never re-queues a MoM call.
      return await upsertAnalysis({ recording_id: recordingId, transcript: tx.text, transcript_language: tx.language, transcript_status: "completed", analysis_status: "completed", analysis_error: null, summary: minutes.summary, next_action_required: minutes.next_steps, next_follow_up_date: minutes.next_follow_up_date, metric_evaluations: [], analyzed_by: "CallingFlow MoM", analyzed_at: new Date().toISOString(), next_attempt_at: null, locked_at: null, consecutive_failures: 0, transcription_checkpoint: null });
    }
    const analysis = await analyzeTranscript(recording, tx.text);
    const lead = computeLeadScore(analysis.buyingUrgency, analysis.potentialRevenueBand);
    const efficacy = computeEfficacy(analysis.metricEvaluations);
    const scoringFields = {
      lead_score: lead.score,
      buying_urgency: analysis.buyingUrgency,
      potential_revenue_band: analysis.potentialRevenueBand,
      lead_temperature: lead.temperature,
      lead_score_reason: lead.reason,
      metric_evaluations: efficacy.evaluations,
      efficacy_composite_score: efficacy.compositeScore,
      mandatory_subscore: efficacy.mandatorySubscore,
      optional_subscore: efficacy.optionalSubscore,
      penalty_applied: efficacy.penaltyApplied,
      passed_gate: efficacy.passedGate,
      mandatory_all_hit: efficacy.mandatoryAllHit,
      optional_hit_rate: efficacy.optionalHitRate,
      negative_flag_count: efficacy.negativeFlagCount,
      gate_reasoning: efficacy.gateReasoning,
      efficacy_status: efficacy.efficacyStatus,
      coaching_summary: analysis.coachingSummary,
      improvement_areas: analysis.improvementAreas,
      recommended_actionables: analysis.recommendedActionables,
    };
    if (scoringBackfill) return await upsertAnalysis({ recording_id: recordingId, ...scoringFields, analysis_status: "completed", transcript_status: "completed", analysis_error: null, locked_at: null, next_attempt_at: null, analyzed_at: new Date().toISOString(), consecutive_failures: 0, transcription_checkpoint: null });
    return await upsertAnalysis({
      recording_id: recordingId,
      transcript: tx.text,
      transcript_language: tx.language,
      transcript_status: "completed",
      analysis_status: "completed",
      analysis_error: null,
      customer_name: analysis.customerName,
      company_name: analysis.companyName,
      phone_number: customerPhone(analysis.phoneNumber, recording),
      product_requirement: analysis.productRequirement,
      budget_range: analysis.budgetRange,
      timeline_for_purchase: analysis.timelineForPurchase,
      decision_maker_status: analysis.decisionMakerStatus,
      key_objections: analysis.keyObjections,
      next_follow_up_date: analysis.nextFollowUpDate,
      next_action_required: analysis.nextActionRequired,
      summary: analysis.summary,
      sentiment: analysis.sentiment,
      ...scoringFields,
      estimated_revenue: analysis.estimatedRevenue,
      revenue_category: analysis.revenueCategory,
      buying_signals: analysis.buyingSignals,
      pain_points: analysis.painPoints,
      competitor_mentions: analysis.competitorMentions,
      compliance_or_risk_flags: analysis.complianceOrRiskFlags,
      call_quality_score: analysis.callQualityScore,
      analyzed_by: "CallingFlow AI",
      analyzed_at: new Date().toISOString(),
      next_attempt_at: null,
      locked_at: null,
      consecutive_failures: 0,
      transcription_checkpoint: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Analytics processing failed";
    const failures = Number(existing?.consecutive_failures || 0) + 1;
    const retryDelayMinutes = Math.min(60, Math.max(5, 2 ** Math.min(failures, 6)));
    const current = await getExistingAnalysis(recordingId).catch(() => null);
    await upsertAnalysis({ recording_id: recordingId, transcript_status: typeof current?.transcript === "string" && current.transcript.trim() ? "completed" : "failed", analysis_status: "failed", analysis_error: message, consecutive_failures: failures, next_attempt_at: failures >= MAX_ANALYTICS_ATTEMPTS ? null : new Date(Date.now() + retryDelayMinutes * 60 * 1000).toISOString(), locked_at: null }).catch(() => {});
    throw error;
  }
}

export async function enqueueRecording(recordingId: string) {
  validateRecordingId(recordingId);
  await getRecording(recordingId);
  const existing = await getExistingAnalysis(recordingId);
  if (existing?.analysis_status === "completed" && existing?.transcript_status === "completed" && existing.metric_evaluations) return existing;
  if (existing?.analysis_status === "processing") return existing;
  if (existing) return existing; // A duplicate webhook must not bypass retry timing or clear an active lock.
  return upsertAnalysis({ recording_id: recordingId, transcript_status: "pending", analysis_status: "pending", analysis_error: null, next_attempt_at: null, locked_at: null });
}

export const REANALYZE_COOLDOWN_MS = 60 * 1000;

/** Agent-requested redo of ONE recording: back to pending with transcript cleared so processRecording re-transcribes and re-analyzes. Old scored fields stay until the new result overwrites them. */
/** retranscribe=false keeps the saved transcript (processRecording reuses it) and only re-runs the analysis. */
export async function resetForReanalysis(recordingId: string, retranscribe = true) {
  validateRecordingId(recordingId);
  const existing = await getExistingAnalysis(recordingId);
  if (!existing || existing.analysis_status === "pending") return;
  // The filter makes the claim atomic: a double click or a run in progress matches no row.
  const cooldownEnd = encodeURIComponent(new Date(Date.now() - REANALYZE_COOLDOWN_MS).toISOString());
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}&analysis_status=in.(completed,failed)&updated_at=lt.${cooldownEnd}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ analysis_status: "pending", ...(retranscribe ? { transcript_status: "pending", transcript: null, transcription_checkpoint: null } : {}), consecutive_failures: 0, locked_at: null, next_attempt_at: null, analysis_error: null, updated_at: new Date().toISOString() }),
  });
  const rows = await response.json() as AnyRecord[];
  if (!rows.length) throw Object.assign(new Error("This call was analyzed a moment ago or is being analyzed. Try again in a minute."), { status: 409 });
}

/** PostgREST returns a one-to-one embed as an object and a one-to-many one as an array (or null/[] when empty): accept both. */
export function embeddedAnalysis(value: AnyRecord | AnyRecord[] | null | undefined): AnyRecord | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === "object" ? row : null;
}

export async function getPendingRecordingIds(limit = 3) {
  const now = encodeURIComponent(new Date().toISOString());
  const staleBefore = encodeURIComponent(new Date(Date.now() - 15 * 60 * 1000).toISOString());
  await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?analysis_status=eq.processing&locked_at=lt.${staleBefore}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ analysis_status: "pending", transcript_status: "pending", locked_at: null, next_attempt_at: null, analysis_error: "Recovered stale analytics lock" }),
  });
  const cappedLimit = Math.min(Math.max(limit, 1), 10);
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?select=recording_id&analysis_status=in.(pending,failed)&consecutive_failures=lt.${MAX_ANALYTICS_ATTEMPTS}&or=(next_attempt_at.is.null,next_attempt_at.lte.${now})&order=created_at.asc&limit=${cappedLimit}`, { headers: { Accept: "application/json" } });
  const pending = await response.json() as Array<{ recording_id: string }>;
  if (pending.length >= cappedLimit) return pending;

  const backfillResponse = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?select=recording_id&analysis_status=eq.completed&transcript_status=eq.completed&metric_evaluations=is.null&transcript=not.is.null&order=updated_at.asc&limit=${cappedLimit - pending.length}`, { headers: { Accept: "application/json" } });
  const backfills = await backfillResponse.json() as Array<{ recording_id: string }>;
  const queuedBackfills = new Set(pending.map((job) => job.recording_id));
  for (const backfill of backfills) {
    if (pending.length >= cappedLimit || queuedBackfills.has(backfill.recording_id)) break;
    pending.push(backfill);
    queuedBackfills.add(backfill.recording_id);
  }
  if (pending.length >= cappedLimit) return pending;

  const eligibleResponse = await supabaseRequest(`/rest/v1/call_recordings?select=id,answered_at,call_status,disposition,size_bytes,telephony_call_analyses(analysis_status,transcript_status,consecutive_failures,processing_attempts,next_attempt_at)&upload_status=eq.uploaded&size_bytes=gt.44&order=created_at.desc&limit=100`, { headers: { Accept: "application/json" } });
  // Each row carries its analysis (if any) via the recording_id foreign key, so no per-recording lookup is needed. One request, not up to 101.
  const eligibleRows = await eligibleResponse.json() as Array<{ id: string; answered_at: string | null; call_status: string | null; disposition: string | null; size_bytes: number | null; telephony_call_analyses: AnyRecord | AnyRecord[] | null }>;
  const eligible = eligibleRows.filter((recording) => {
    const explicitStatus = String(recording.call_status || recording.disposition || "").toUpperCase();
    return Boolean(recording.answered_at || explicitStatus === "ANSWERED" || !explicitStatus);
  });
  const queued = new Set(pending.map((job) => job.recording_id));
  for (const recording of eligible) {
    if (queued.has(recording.id) || pending.length >= cappedLimit) continue;
    const existing = embeddedAnalysis(recording.telephony_call_analyses);
    if (existing?.analysis_status === "completed" && existing?.transcript_status === "completed") continue;
    if (existing && !analysisRetryDue(existing)) continue;
    if (!existing) {
      await upsertAnalysis({ recording_id: recording.id, transcript_status: "pending", analysis_status: "pending", analysis_error: null, next_attempt_at: null, locked_at: null });
    }
    pending.push({ recording_id: recording.id });
    queued.add(recording.id);
  }
  return pending;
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
export const analysisConfigForDocs = { transcriptionModel: "OpenAI gpt-4o-transcribe-diarize default", analysisModel: "gpt-4o-mini" };

export async function getUploadedAnsweredRecordingIds(limit = 20) {
  const response = await supabaseRequest(`/rest/v1/call_recordings?select=id&upload_status=eq.uploaded&answered_at=not.is.null&order=created_at.desc&limit=${Math.min(limit, 100)}`, { headers: { Accept: "application/json" } });
  return response.json() as Promise<Array<{ id: string }>>;
}
