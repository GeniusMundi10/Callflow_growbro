import { randomUUID } from "node:crypto";
import { toWav16k } from "./audioConvert.js";
import { decodeWav } from "./wav.js";
import { convertLinesGuarded } from "./hinglish.js";
import { transcribeInPieces, type PieceSource } from "./scribeLong.js";
import { ELT_CONTEXT } from "./eltContext.js";
import { analyzeMinutes, type Minutes } from "./minutes.js";
import { isGarbled, skipBeforeTranscribe, skipForSilence, SKIP_UNREADABLE } from "./callFilter.js";
import { analysisModel, modelParams } from "./openaiModel.js";
import { buildKeyterms, fetchScribe, scribePiece, scribeResult, submitScribe } from "./elevenLabs.js";
import { loadTagDefs, saveAiTags, skippedCallTags, tagCall, type TagContext } from "./callTags.js";

const DEFAULT_BUCKET = "call-recordings";
const ANALYSIS_TABLE = "telephony_call_analyses";

type AnyRecord = Record<string, any>;

// 3 tries per call (transcription and analysis share the count). Wait 2 min after the 1st failure, 10 min after the 2nd, park after the 3rd.
export const MAX_ANALYTICS_ATTEMPTS = 3;
export const RETRY_BACKOFF_MINUTES = [2, 10];
export const CONFIG_RETRY_MINUTES = 30;

/** Thrown by transcribe() when the audio holds no speech: saved as a skipped result, not a failure. */
export class SkippedCall extends Error {
  constructor(public reason: string) { super(reason); }
}

// Vercel kills a function at 120 s (vercel.json), so every run is budgeted: no piece/analysis starts unless it can finish before the deadline.
export const RUN_BUDGET_MS = 100_000;
const ANALYSIS_BUDGET_MS = 55_000; // the analysis of a long call can take 30-50 s: start it only with this much of the run left, otherwise hand over

/** Phone-synced outgoing calls store the agent's own mobile in caller_number; the customer is the other number. */
export function customerNumber(recording: AnyRecord): string | null {
  const last10 = (value: unknown) => String(value ?? "").replace(/\D/g, "").slice(-10);
  const agent = last10(recording.agent_number);
  const caller = last10(recording.caller_number);
  return (caller && caller !== agent ? recording.caller_number : recording.called_did) || recording.caller_number || null;
}

/** Deterministic guards on model output: no "negative" flag without evidence, and a follow-up date must be the next occurrence on/after the call date. */
export function sanitizeAnalysis(analysis: CallAnalysis, callDate: string): CallAnalysis {
  const behavioral = new Set(EFFICACY_METRICS.filter((metric) => metric.type === "behavioral").map((metric) => metric.id));
  const metricEvaluations = analysis.metricEvaluations.map((evaluation) =>
    evaluation.status === "negative" && !evaluation.evidence?.trim() ? { ...evaluation, status: behavioral.has(evaluation.metricId) ? "hit" as const : "not_applicable" as const } : evaluation);
  let nextFollowUpDate: string | null = null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(analysis.nextFollowUpDate ?? "");
  const call = new Date(`${callDate}T00:00:00Z`);
  if (match && !Number.isNaN(call.getTime())) {
    const [month, day] = [Number(match[2]), Number(match[3])];
    let candidate = new Date(Date.UTC(call.getUTCFullYear(), month - 1, day));
    if (candidate.getUTCMonth() !== month - 1) candidate = new Date(NaN);
    if (candidate < call) candidate = new Date(Date.UTC(call.getUTCFullYear() + 1, month - 1, day));
    if (!Number.isNaN(candidate.getTime()) && candidate.getTime() - call.getTime() <= 400 * 86_400_000) nextFollowUpDate = candidate.toISOString().slice(0, 10);
  }
  return { ...analysis, metricEvaluations, nextFollowUpDate };
}

/** OpenAI billing/quota errors are not the call's fault: wait, don't burn one of the attempts. */
export function isQuotaError(message: string) {
  return /\b429\b.*(credit_balance_exhausted|insufficient_quota)|(credit_balance_exhausted|insufficient_quota)/.test(message);
}

/** permanent = the audio itself can never work (saved as a skipped result). configError = key/billing problem, not the call's fault (wait, no attempt used). */
export function classifyFailure(message: string) {
  const permanent = /less than half a second|WAV audio data is empty|exceeds the transcription upload limit|returned an empty transcript|Unsupported WAV format|Unsupported WAV bit depth|Downloaded recording is empty|Recording audio is empty/i.test(message);
  const configError = isQuotaError(message) || /ELEVENLABS_API_KEY is not configured/.test(message) || /invalid_api_key|incorrect api key|\((401|403)[;)]|failed \((401|403)\)/i.test(message);
  return { permanent, configError };
}

/** When the next automatic try is due after `failures` failures; null = parked (needs a manual Retry). */
export function nextRetryAt(failures: number, configError: boolean, now = Date.now()): string | null {
  if (!configError && failures >= MAX_ANALYTICS_ATTEMPTS) return null;
  const minutes = configError ? CONFIG_RETRY_MINUTES : RETRY_BACKOFF_MINUTES[Math.min(failures, RETRY_BACKOFF_MINUTES.length) - 1];
  return new Date(now + minutes * 60 * 1000).toISOString();
}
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
  agentSpeaker: string; // "Speaker 1".."Speaker 4", or "unknown"
  agentName?: string | null; // the name the ELT agent gives for themselves ("this is Rahul from ELT"); null when never said
};

/** "Speaker 2:" lines become "<agent name>:" and "Customer:". Left as they are when the transcript has no speaker labels or the model could not tell which speaker is the agent. */
export function relabelSpeakers(text: string, agentSpeaker: string, agentName: unknown) {
  if (!/^(\[\d+:\d{2}\] )?Speaker \d+:/m.test(text) || !/^Speaker [1-9]$/.test(agentSpeaker)) return text;
  const agent = String(agentName ?? "").replace(/[:\r\n]/g, " ").trim() || "Agent";
  // Lines may start with the "[m:ss] " time the OpenAI diarized transcript adds.
  return text.replace(/^((?:\[\d+:\d{2}\] )?)(Speaker \d+):/gm, (_, time: string, label: string) => `${time}${label === agentSpeaker ? agent : "Customer"}:`);
}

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
  if (!supabaseUrl || !serviceKey) throw new Error("CallingFlow Supabase server secrets are not configured");
  if (!openAiKey) throw new Error("OPENAI_API_KEY is required on the server");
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

/**
 * Latin-script Hinglish for lines that have Hindi/Urdu script. The model only changes the script (reasoning off, the most repeatable
 * setting; Luna accepts no temperature). hinglish.ts checks every line afterwards and keeps the original when a line fails the check.
 */
async function romanizeLines(lines: string[], deadline: number): Promise<string[] | null> {
  const { openAiKey } = config();
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: requestSignal(deadline),
    headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: analysisModel(),
      ...modelParams("none"),
      messages: [
        { role: "system", content: "Convert the supplied Indian call transcript to faithful Latin-script Romanized Hinglish, the way people type Hindi in English letters (for example \"kya aap bata sakte hain\"). Change only the script: keep every word, in the same order, with nothing added, dropped, corrected, translated or summarized. Keep words already in Latin script (English words, names, product codes) and all digits exactly as written. Output exactly one line per input line. Never output Devanagari, Urdu or any other non-Latin script. Return only the converted text." },
        { role: "user", content: lines.join("\n") },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Hinglish conversion failed (${response.status})`);
  const content = ((await response.json()) as AnyRecord).choices?.[0]?.message?.content;
  return typeof content === "string" ? content.replace(/[\u0964\u0965]/g, ".").split("\n").map((line) => line.trim()) : null; // the model sometimes keeps the Devanagari full stop
}

export const convertToHinglish = (texts: string[], deadline = Date.now() + RUN_BUDGET_MS) => convertLinesGuarded(texts, (lines) => romanizeLines(lines, deadline));

interface TranscriptionResult {
  text: string;
  language: string | null;
  duration: null;
  /** Set while an async ElevenLabs job is running: what to remember and when to look again. */
  waiting?: { checkpoint: ScribeJob; nextAt: number };
}

/** transcription_checkpoint of a call sent to ElevenLabs in async mode. `job` is our id (echoed back in webhook_metadata); `words` appear when the result is delivered. */
type ScribeJob = { v: "scribe-async"; job: string; at: number; id?: string | null; requestId?: string | null; words?: any[]; language?: string | null };
export const SCRIBE_FIRST_CHECK_MS = 10 * 60_000; // the webhook normally delivers long before this; after it the result is also fetched by id
const SCRIBE_RECHECK_MS = 5 * 60_000;
export const SCRIBE_GIVE_UP_MS = 90 * 60_000; // covers ElevenLabs' webhook retry schedule
/** Without a webhook to receive results (local dev, not set up yet) a call is transcribed in one direct request. */
const webhookConfigured = () => Boolean(process.env.ELEVENLABS_WEBHOOK_ID && process.env.ELEVENLABS_WEBHOOK_SECRET);

/** How long a request may run: at most `cap`, and never past the run deadline (minus a margin to save the result). */
export function requestTimeoutMs(deadline: number, now = Date.now(), cap = 60_000) {
  return Math.max(5_000, Math.min(cap, deadline - now - 8_000));
}
/** A timed-out request says which step it was, instead of a bare "The operation was aborted". */
const timedOut = (step: string) => (error: unknown): never => {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new Error(`${step} timed out`);
  throw error;
};
function requestSignal(deadline: number, cap = 60_000) {
  return AbortSignal.timeout(requestTimeoutMs(deadline, Date.now(), cap));
}

export async function decodeAudio(file: { bytes: Uint8Array; filename: string }) {
  const wav = file.filename.toLowerCase().endsWith(".wav") ? file.bytes : await toWav16k(file.bytes, file.filename);
  const decoded = decodeWav(wav);
  const seconds = decoded.samples.length / decoded.sampleRate;
  if (seconds < 0.5) throw new Error("Recording contains less than half a second of usable audio");
  return { decoded, seconds };
}

/** ElevenLabs' words -> "Speaker N:" lines in Latin-script Hinglish. The whole call is one piece, so there is never a hand-over (no deadline for it). */
async function finishTranscript(got: { words: any[]; language: string | null }, deadline: number): Promise<TranscriptionResult> {
  // seconds is 1: a single plan piece (planPieces keeps every word of a last piece: keepTo = Infinity).
  const source: PieceSource = { seconds: 1, signature: "scribe3:whole", wav: () => ({ bytes: new Uint8Array(), contentType: "audio/wav", filename: "whole" }), transcribe: async () => got, convert: (texts) => convertToHinglish(texts, deadline) };
  const outcome = await transcribeInPieces(source, null, Number.POSITIVE_INFINITY);
  if (!outcome.done) throw new Error("ElevenLabs transcription returned an empty transcript"); // unreachable
  return { text: outcome.text, language: outcome.language, duration: null };
}

const waitFor = (checkpoint: ScribeJob, nextAt: number): TranscriptionResult => ({ text: "", language: null, duration: null, waiting: { checkpoint, nextAt } });

/**
 * Speech to text with ElevenLabs Scribe, the only provider. The original file always goes in as ONE request: Scribe splits and diarizes long audio itself.
 * With the webhook set up the request is async: a job id is saved on the row, the file is sent, and a later run finishes the call once
 * /api/analytics/elevenlabs-webhook has stored the words (or, if the webhook never comes, once the result can be fetched by id).
 * Client-side chunking (scribeChunks.ts / scribeLong.ts) is kept for a provider without its own long-audio handling; here it only adds billed overlap.
 */
async function transcribe(recording: AnyRecord, checkpoint: AnyRecord | null | undefined, deadline: number, checks = true): Promise<TranscriptionResult> {
  // A job is already with ElevenLabs: collect it (no download, no new upload, no new bill).
  if (checkpoint?.v === "scribe-async" && typeof checkpoint.job === "string") {
    const job = checkpoint as ScribeJob;
    if (job.words) return finishTranscript({ words: job.words, language: job.language ?? null }, deadline);
    const age = Date.now() - job.at;
    const expired = age >= SCRIBE_GIVE_UP_MS;
    if (job.id && age >= SCRIBE_FIRST_CHECK_MS) {
      const got = await fetchScribe(job.id, requestSignal(deadline)).catch((error) => { if (expired) return null; throw error; });
      if (got) return finishTranscript(got, deadline);
    }
    // checkpoint: null drops the dead job, so the next try sends the audio again.
    if (expired) throw Object.assign(new Error("ElevenLabs transcription did not finish in time"), { checkpoint: null });
    return waitFor(job, age < SCRIBE_FIRST_CHECK_MS ? job.at + SCRIBE_FIRST_CHECK_MS : Date.now() + SCRIBE_RECHECK_MS);
  }
  const file = await downloadRecording(recording);
  // First run only (no saved progress): a WAV with no speech is not worth a transcription call. Other formats and unreadable WAVs go on to ElevenLabs.
  if (checks && !checkpoint && file.filename.toLowerCase().endsWith(".wav")) {
    let reason: string | null = null;
    try { const wav = decodeWav(file.bytes); reason = skipForSilence(wav.samples, wav.sampleRate); } catch { /* ElevenLabs reports unreadable audio */ }
    if (reason) throw new SkippedCall(reason);
  }
  const keyterms = buildKeyterms(recording.agent_name);
  const original = { bytes: file.bytes, contentType: file.contentType, filename: file.filename };
  if (!webhookConfigured()) return finishTranscript(await scribePiece(original, requestSignal(deadline, 95_000), keyterms), deadline);
  const job: ScribeJob = { v: "scribe-async", job: randomUUID(), at: Date.now() };
  await patchAnalysis(recording.id, "", { transcription_checkpoint: job }); // saved BEFORE sending, so the webhook can never arrive too early
  try {
    const sent = await submitScribe(original, requestSignal(deadline, 95_000), keyterms, { recording_id: recording.id, job: job.job });
    return waitFor({ ...job, ...sent }, job.at + SCRIBE_FIRST_CHECK_MS);
  } catch (error) {
    // Rejected (or never sent): forget the job. No answer at all: keep it, ElevenLabs may have the file and still deliver.
    if (!(error as { maybeSent?: boolean }).maybeSent) throw Object.assign(error as Error, { checkpoint: null });
    throw error;
  }
}

async function patchAnalysis(recordingId: string, filter: string, values: AnyRecord): Promise<AnyRecord[]> {
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}${filter}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ ...values, updated_at: new Date().toISOString() }),
  });
  return await response.json() as AnyRecord[];
}

const jobFilter = (job: string) => `&transcription_checkpoint->>job=eq.${encodeURIComponent(job)}`;

/** A delivered result makes the row runnable at once. Never takes the lock from a running worker. */
async function releaseDelivered(recordingId: string, job: string) {
  const rows = await patchAnalysis(recordingId, `${jobFilter(job)}&analysis_status=in.(pending,failed)`, { analysis_status: "pending", analysis_error: null, next_attempt_at: null, locked_at: null });
  if (rows.length) await pushJob(recordingId);
}

/** End of a run that is waiting for ElevenLabs: unlock the row until nextAt. Conditional, so it never overwrites a result the webhook delivered meanwhile. */
async function saveWaiting(recordingId: string, waiting: { checkpoint: ScribeJob; nextAt: number }) {
  const { job } = waiting.checkpoint;
  const rows = await patchAnalysis(recordingId, `${jobFilter(job)}&transcription_checkpoint->>words=is.null`, { transcription_checkpoint: waiting.checkpoint, transcript_status: "pending", analysis_status: "pending", analysis_error: null, locked_at: null, next_attempt_at: new Date(waiting.nextAt).toISOString() });
  if (rows[0]) return rows[0];
  const current = await getExistingAnalysis(recordingId);
  if (current?.transcription_checkpoint?.job !== job) return current; // the job was ended elsewhere (error webhook)
  const released = await patchAnalysis(recordingId, jobFilter(job), { analysis_status: "pending", transcript_status: "pending", analysis_error: null, next_attempt_at: null, locked_at: null });
  await pushJob(recordingId);
  return released[0] ?? current;
}

/** The row a webhook is about, if the call is still waiting for that job. */
async function openScribeJob(recordingId: string, job: string) {
  if (!validUuid(recordingId)) return null;
  const row = await getExistingAnalysis(recordingId);
  return row?.transcription_checkpoint?.job === job && row.transcript_status !== "completed" ? row : null;
}

/** Webhook "transcription completed": store the words on the row and queue the call. Unknown or stale deliveries change nothing. */
export async function receiveScribeResult(recordingId: string, job: string, transcription: AnyRecord): Promise<"saved" | "ignored"> {
  const row = await openScribeJob(recordingId, job);
  if (!row) return "ignored";
  const checkpoint = row.transcription_checkpoint as ScribeJob;
  if (!checkpoint.words) await patchAnalysis(recordingId, `${jobFilter(job)}&transcript_status=neq.completed`, { transcription_checkpoint: { ...checkpoint, ...scribeResult(transcription) } });
  await releaseDelivered(recordingId, job);
  return "saved";
}

/** Webhook "transcription failed": counts as one try and drops the job, so the retry sends the audio again. */
export async function receiveScribeError(recordingId: string, job: string, reason: string): Promise<"saved" | "ignored"> {
  const row = await openScribeJob(recordingId, job);
  if (!row || row.transcription_checkpoint.words) return "ignored";
  const message = `ElevenLabs transcription failed (webhook; ${reason.replace(/[^a-zA-Z0-9 _.-]/g, "").slice(0, 120) || "unknown"})`;
  const { configError } = classifyFailure(message);
  const failures = Number(row.consecutive_failures || 0) + (configError ? 0 : 1);
  await patchAnalysis(recordingId, `${jobFilter(job)}&transcript_status=neq.completed`, { transcript_status: "failed", analysis_status: "failed", analysis_error: message, consecutive_failures: failures, next_attempt_at: nextRetryAt(failures, configError), locked_at: null, transcription_checkpoint: null });
  return "saved";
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
        agentSpeaker: { type: "string", enum: ["Speaker 1", "Speaker 2", "Speaker 3", "Speaker 4", "unknown"] },
        agentName: { type: ["string", "null"] },
      },
      required: ["customerName", "companyName", "phoneNumber", "productRequirement", "budgetRange", "timelineForPurchase", "decisionMakerStatus", "keyObjections", "nextFollowUpDate", "nextActionRequired", "summary", "sentiment", "leadScore", "estimatedRevenue", "revenueCategory", "buyingSignals", "painPoints", "competitorMentions", "complianceOrRiskFlags", "callQualityScore", "buyingUrgency", "potentialRevenueBand", "metricEvaluations", "coachingSummary", "improvementAreas", "recommendedActionables", "agentSpeaker", "agentName"],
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
    return team === "hr" || team === "ops" ? team : "sales";
  } catch { return "sales"; }
}

/** Prompt note listing the sales team, so a misheard self-introduction is matched to a real person. Shared Phone1..8 and tester accounts are not people; names come from self-registration, so only plain short names go into the prompt. */
export function rosterNote(names: unknown[]) {
  const people = [...new Set(names.map((name) => String(name ?? "").replace(/\s+/g, " ").trim()))]
    .filter((name) => /^\p{L}[\p{L}\p{M} .'-]{1,59}$/u.test(name) && name.split(" ").length <= 5 && !/^(phone|tester)/i.test(name));
  if (!people.length) return "";
  return `\n\nELT'S ACTIVE SALES AGENTS (names only): ${people.join("; ")}.\nSpeech recognition often misspells these names. When the name the ELT agent gives for themselves sounds like exactly one of them, set agentName to that full name as listed. When it could be more than one of them, or none, write it as spoken. This list never supplies a name that was not said on the call, and is never used for the customer's name.`;
}

/** Best effort: without the list the name is simply reported as heard. */
async function salesRosterNote() {
  try {
    const response = await supabaseRequest("/rest/v1/sales_agents?select=full_name&active=eq.true&team=eq.sales&order=full_name.asc", { headers: { Accept: "application/json" } });
    return rosterNote(((await response.json()) as AnyRecord[]).map((row) => row.full_name));
  } catch { return ""; }
}

async function upsertMinutes(recordingId: string, minutes: Minutes) {
  const { serviceKey } = config();
  await supabaseRequest(`/rest/v1/telephony_call_minutes?on_conflict=recording_id`, {
    method: "POST",
    headers: { ...supabaseHeaders(serviceKey, true), Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ recording_id: recordingId, ...minutes, updated_at: new Date().toISOString() }),
  });
}

/** Call date used to resolve relative dates ("12 November") the customer or agent says. */
function callDateOf(recording: AnyRecord) {
  return String(recording.answered_at || recording.created_at || new Date().toISOString()).slice(0, 10);
}

async function analyzeTranscript(recording: AnyRecord, transcript: string, deadline: number): Promise<CallAnalysis> {
  const { openAiKey } = config();
  if (!openAiKey) throw new Error("OPENAI_API_KEY is required for structured sales-field extraction");
  const model = analysisModel();
  const extra = `\n\nResolve relative or partial dates (e.g. "12 November", "next month") against the call date in the metadata and return nextFollowUpDate as YYYY-MM-DD. Use the customer number from the metadata for phoneNumber unless the customer states a different one. Use "negative" only with a quoted evidence line.${process.env.ANALYSIS_ELT_CONTEXT === "off" ? "" : `\n\nCOMPANY AND SALES-TRAINING CONTEXT (use it to judge the metrics, buying urgency and revenue band):\n${ELT_CONTEXT}`}${await salesRosterNote()}`;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: requestSignal(deadline, 90_000),
    headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      ...modelParams(), // gpt-6-luna takes no custom temperature
      response_format: ANALYSIS_SCHEMA,
      messages: [
        { role: "system", content: `You analyze Indian sales calls. Return only the requested JSON. Never invent facts; use null, unknown, or not_applicable when evidence is absent. Write summary, reasoning, coaching, and evidence in English or Romanized Hinglish using Latin script only. leadScore must be 0 for silence, IVR-only, hold music, automated messages, or unusable conversations. Extract customer name, company, requirement, budget, timeline, objections, buying signals, next action and revenue potential from the transcript. For buyingUrgency use within_15_days, within_1_month, after_1_month, or unknown. For potentialRevenueBand use above_2_5_lakhs, 50k_to_2_5_lakhs, less_than_50k, or unknown. Evaluate every metric exactly once using these IDs: ${EFFICACY_METRICS.map((metric) => `${metric.id} (${metric.type})`).join(", ")}. Trigger metrics: if the client situation never arose, use not_applicable; if it arose and the rep handled it, use hit; if it arose and the rep did not handle it, use missed. Behavioral metrics are always applicable: use negative only for clear negative evidence, otherwise hit. Never mark a trigger metric negative. Evidence must be a short faithful quote or paraphrase grounded in the transcript; do not invent quotes. For ambiguous triggers prefer not_applicable with lower confidence. Recommended actionables may include only quotation, send_information, demand_information, meeting, callback. FIELD DEFINITIONS: revenueCategory = high_potential when the customer states a concrete requirement and a near-term purchase intent; needs_followup when interested but a document, quotation, decision or timeline is still missing; low_potential when there is a real conversation but no real requirement, only a price enquiry, or clear disinterest; no_conversation ONLY when there is no real two-way business conversation (silence, IVR, voicemail, wrong number, call dropped within seconds, or mostly unintelligible text). A short but genuine conversation about a requirement is NOT no_conversation. sentiment = the customer's overall attitude. estimatedRevenue = the ELT professional fee in INR (excluding GST and government fee) for the services the customer needs, summed from the price list below; 0 when the service or fee is unknown. callQualityScore = 0-100 for how well the agent handled the call, null for no_conversation. SPEAKERS: the transcript may label speakers as Speaker 1 / Speaker 2. The ELT agent is the speaker who introduces ELT Corporate, explains its services and asks the discovery questions; the other is the customer. Never decide it from who speaks first: on an outbound call the person who picks up usually says "Hello" first, and both sides often say it at the same time. Judge the agent's behaviour only from the agent's own lines. Set agentSpeaker to the label of the ELT agent (for example "Speaker 2"), or "unknown" when the transcript has no speaker labels or you cannot tell. Set agentName to the name the ELT agent gives for themselves when introducing themselves (for example "this is Rahul from ELT" gives "Rahul"; a full name if they say one), or null when the agent never says their own name; never use the customer's name, a name the customer calls the agent only if the agent confirms it, or a company name. If the text is mostly unintelligible, repeated or fragmentary, return no_conversation, null text fields, null callQualityScore and not_applicable for trigger metrics.${extra}` },
        { role: "user", content: `Call metadata: customer number=${customerNumber(recording) || "unknown"}; called line (DID)=${recording.called_did || "unknown"}; agent=${recording.agent_name || "unknown"}; direction=${recording.direction || "unknown"}; source=${recording.source_name || "unknown"}; call date=${callDateOf(recording)}.\n\nTranscript:\n${transcript}` },
      ],
    }),
  }).catch(timedOut("Call analysis"));
  if (!response.ok) throw new Error(`Call analysis failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  const payload = await response.json() as AnyRecord;
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Analysis model returned no structured result");
  return JSON.parse(content) as CallAnalysis;
}

/** Scored columns for a finished sales analysis. A call with no real conversation gets no efficacy score (empty calls used to score ~100 and inflate every average); [] not null so the scoring-backfill sweep leaves it alone. */
export function scoringFieldsFor(analysis: CallAnalysis) {
  const lead = computeLeadScore(analysis.buyingUrgency, analysis.potentialRevenueBand);
  const leadFields = { lead_score: lead.score, buying_urgency: analysis.buyingUrgency, potential_revenue_band: analysis.potentialRevenueBand, lead_temperature: lead.temperature, lead_score_reason: lead.reason, recommended_actionables: analysis.recommendedActionables, spoken_agent_name: analysis.agentName?.trim().slice(0, 80) || null };
  if (analysis.revenueCategory === "no_conversation") {
    return { ...leadFields, metric_evaluations: [], efficacy_composite_score: null, mandatory_subscore: null, optional_subscore: null, penalty_applied: null, passed_gate: null, mandatory_all_hit: null, optional_hit_rate: null, negative_flag_count: null, gate_reasoning: null, efficacy_status: null, coaching_summary: null, improvement_areas: null };
  }
  const efficacy = computeEfficacy(analysis.metricEvaluations);
  return {
    ...leadFields,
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
  };
}

/** Supabase + OpenAI access for the tagging module (call_tags tables, migration 20261028120000). */
/** A call taken on a shared source phone (Phone1..8) belongs to the sales agent who named themselves on it. The agent is rewritten on the call's phone-system rows, its identity and the recording, so every screen, count, filter and the CRM follow; the handset stays in agent_number. The matching is the CRM's own `resolve_spoken_agent` (one clear active sales agent, else null). Only rows still carrying the phone's name change; the recording goes last, so a half-done run is repaired by the next analysis. Best effort: on any error the call simply stays on the phone. */
export async function assignSharedPhoneAgent(recording: AnyRecord, spoken: unknown): Promise<string | null> {
  const phone = String(recording.agent_name ?? "");
  const said = typeof spoken === "string" ? spoken.trim().slice(0, 80) : "";
  if (!said || !/^phone\s*\d/i.test(phone)) return null;
  try {
    const matched = await queueRpc("resolve_spoken_agent", { p: said });
    if (typeof matched !== "string" || !matched) return null;
    const still = `agent_name=eq.${encodeURIComponent(phone)}`;
    const patch = (path: string) => supabaseRequest(`/rest/v1/${path}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ agent_name: matched }) });
    if (recording.linked_id) await patch(`telephony_cdr_records?linked_id=eq.${encodeURIComponent(recording.linked_id)}&${still}`);
    if (recording.call_identity_id) await patch(`telephony_call_identities?id=eq.${encodeURIComponent(recording.call_identity_id)}&${still}`);
    await patch(`call_recordings?id=eq.${encodeURIComponent(recording.id)}&${still}`);
    return matched;
  } catch { return null; }
}

export function tagContext(): TagContext {
  return { request: supabaseRequest, openAiKey: config().openAiKey };
}

/** Tags are best effort: a missing table, a model error or a timeout is logged and never changes the analysis result. */
async function tagBestEffort(recordingId: string, recording: AnyRecord, transcript: string, summary: string | null, deadline: number) {
  if (process.env.CALL_TAGS === "off" || deadline - Date.now() < 15_000) return;
  try {
    await tagCall(tagContext(), recordingId, { transcript, summary, agentName: recording.agent_name, direction: recording.direction }, deadline);
  } catch (error) { console.warn(`[analytics] tagging failed for ${recordingId}: ${error instanceof Error ? error.message : error}`); }
}

/** A skipped call needs no model: the reason alone says it was voicemail / silence / too short. */
async function tagSkipped(recordingId: string, reason: string) {
  const rows = skippedCallTags(reason);
  if (!rows || process.env.CALL_TAGS === "off") return;
  try {
    const ctx = tagContext();
    const defs = await loadTagDefs(ctx);
    if (defs) await saveAiTags(ctx, recordingId, rows.filter((row) => defs.some((def) => def.dimension === row.dimension && def.key === row.tag_key)), 1);
  } catch (error) { console.warn(`[analytics] tagging skipped call failed for ${recordingId}: ${error instanceof Error ? error.message : error}`); }
}

/** A call with nothing to analyse is a result, not a failure: completed, no_conversation, no scores, and the reason in summary. */
export async function saveSkipped(recordingId: string, reason: string, transcript?: { text: string; language: string | null }) {
  await tagSkipped(recordingId, reason);
  return upsertAnalysis({
    recording_id: recordingId,
    ...(transcript ? { transcript: transcript.text, transcript_language: transcript.language } : {}),
    transcript_status: "completed",
    analysis_status: "completed",
    analysis_error: null,
    summary: reason,
    revenue_category: "no_conversation",
    lead_score: 0,
    lead_temperature: null,
    // [] (not null) so the scoring-backfill sweep never re-queues it, same as the HR/Ops minutes path.
    metric_evaluations: [],
    efficacy_composite_score: null, efficacy_status: null, passed_gate: null, mandatory_all_hit: null, mandatory_subscore: null, optional_subscore: null, optional_hit_rate: null, penalty_applied: null, negative_flag_count: null, gate_reasoning: null,
    coaching_summary: null, improvement_areas: null, recommended_actionables: null,
    analyzed_by: "CallingFlow Filter",
    analyzed_at: new Date().toISOString(),
    locked_at: null,
    next_attempt_at: null,
    consecutive_failures: 0,
    transcription_checkpoint: null,
  });
}

/** opts.manual = a person pressed Retry (ignores backoff and the 3-try cap); opts.bypassFilters = a person pressed Reanalyze (analyse even if the call looks empty). */
export async function processRecording(recordingId: string, opts: { deadline?: number; manual?: boolean; bypassFilters?: boolean } = {}) {
  const deadline = opts.deadline ?? Date.now() + RUN_BUDGET_MS;
  validateRecordingId(recordingId);
  const recording = await getRecording(recordingId);
  const existing = await getExistingAnalysis(recordingId);
  // Parked after 3 failed tries: only a person (Retry button) wakes it up again, never a webhook or the sweep.
  if (!opts.manual && existing?.analysis_status === "failed" && Number(existing.consecutive_failures ?? 0) >= MAX_ANALYTICS_ATTEMPTS) return existing;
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
    const checks = !opts.bypassFilters;
    const tooShort = checks && !reuseTranscript ? skipBeforeTranscribe(recording.duration_seconds) : null;
    if (tooShort) return await saveSkipped(recordingId, tooShort);
    const tx = reuseTranscript ? { text: existing.transcript as string, language: existing.transcript_language || "en", duration: null } : await transcribe(recording, existing?.transcription_checkpoint, deadline, checks);
    // Sent to ElevenLabs and not back yet. consecutive_failures is kept, so a call that keeps failing still gets parked.
    if ("waiting" in tx && tx.waiting) return await saveWaiting(recordingId, tx.waiting);
    if (!reuseTranscript) await upsertAnalysis({ recording_id: recordingId, transcript: tx.text, transcript_language: tx.language, transcript_status: "completed", analysis_status: "processing" });
    // Nothing worth analysing (too short, sparse, or repeated words): keep the transcript, skip the model call. Old completed rows being re-scored are left alone.
    const garbled = checks && !scoringBackfill ? isGarbled(tx.text, Number(recording.duration_seconds) || 0) : null;
    if (garbled) return await saveSkipped(recordingId, garbled, { text: tx.text, language: tx.language });
    // Transcript is saved; if too little time is left for the analysis call, hand over (next run reuses the transcript).
    if (deadline - Date.now() < ANALYSIS_BUDGET_MS) return await upsertAnalysis({ recording_id: recordingId, transcript_status: "completed", analysis_status: "pending", analysis_error: null, locked_at: null, next_attempt_at: null, consecutive_failures: 0, transcription_checkpoint: null });
    if (await agentTeam(recording.agent_name) !== "sales") {
      const minutes = await analyzeMinutes(recording, tx.text, config().openAiKey);
      await upsertMinutes(recordingId, minutes);
      // metric_evaluations = [] (not null) so the scoring-backfill sweep never re-queues a MoM call.
      const savedMinutes = await upsertAnalysis({ recording_id: recordingId, transcript: tx.text, transcript_language: tx.language, transcript_status: "completed", analysis_status: "completed", analysis_error: null, summary: minutes.summary, next_action_required: minutes.next_steps, next_follow_up_date: minutes.next_follow_up_date, metric_evaluations: [], analyzed_by: "CallingFlow MoM", analyzed_at: new Date().toISOString(), next_attempt_at: null, locked_at: null, consecutive_failures: 0, transcription_checkpoint: null });
      await tagBestEffort(recordingId, recording, tx.text, minutes.summary, deadline); // every department's calls are tagged, not only sales
      return savedMinutes;
    }
    const analysis = sanitizeAnalysis(await analyzeTranscript(recording, tx.text, deadline), callDateOf(recording));
    const scoringFields = scoringFieldsFor(analysis);
    // Before the analysis is saved, so the CRM and Zoho triggers that fire on that save already see the person. Transcript labels and tags then use the name too.
    const assigned = await assignSharedPhoneAgent(recording, analysis.agentName);
    if (assigned) recording.agent_name = assigned;
    // The backfill also names the speakers: transcripts saved before the neutral "Speaker N" labels may carry guessed Agent/Customer labels (a one-off SQL turns them back into Speaker N first).
    if (scoringBackfill) return await upsertAnalysis({ recording_id: recordingId, transcript: relabelSpeakers(tx.text, analysis.agentSpeaker, recording.agent_name), ...scoringFields, analysis_status: "completed", transcript_status: "completed", analysis_error: null, locked_at: null, next_attempt_at: null, analyzed_at: new Date().toISOString(), consecutive_failures: 0, transcription_checkpoint: null });
    const saved = await upsertAnalysis({
      recording_id: recordingId,
      transcript: relabelSpeakers(tx.text, analysis.agentSpeaker, recording.agent_name),
      transcript_language: tx.language,
      transcript_status: "completed",
      analysis_status: "completed",
      analysis_error: null,
      customer_name: analysis.customerName,
      company_name: analysis.companyName,
      phone_number: customerNumber(recording) || analysis.phoneNumber || null,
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
    await tagBestEffort(recordingId, recording, tx.text, analysis.summary, deadline); // after the analysis is saved: tags can never lose it
    return saved;
  } catch (error) {
    if (error instanceof SkippedCall) return await saveSkipped(recordingId, error.reason);
    const message = error instanceof Error ? error.message : "Analytics processing failed";
    const { permanent, configError } = classifyFailure(message); // permanent: the audio can never work; configError: key/billing problem, not the call's fault (retry in 30 min, no attempt used)
    if (permanent) return await saveSkipped(recordingId, SKIP_UNREADABLE);
    const failures = Number(existing?.consecutive_failures || 0) + (configError ? 0 : 1);
    const checkpoint = (error as { checkpoint?: AnyRecord | null })?.checkpoint; // undefined = leave the saved one, null = clear it
    const current = await getExistingAnalysis(recordingId).catch(() => null);
    await upsertAnalysis({ recording_id: recordingId, transcript_status: typeof current?.transcript === "string" && current.transcript.trim() ? "completed" : "failed", analysis_status: "failed", analysis_error: message, consecutive_failures: failures, next_attempt_at: nextRetryAt(failures, configError), locked_at: null, ...(checkpoint !== undefined ? { transcription_checkpoint: checkpoint } : {}) }).catch(() => {});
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
  const row = await upsertAnalysis({ recording_id: recordingId, transcript_status: "pending", analysis_status: "pending", analysis_error: null, next_attempt_at: null, locked_at: null });
  await pushJob(recordingId);
  return row;
}

// ---- Supabase queue (pgmq) glue: supabase/migrations/20261026120000_call_analysis_queue.sql ----
// The queue only says "process this now". Retries/backoff/stale locks stay in telephony_call_analyses and are picked up by the slow sweep (process-pending).
async function queueRpc(name: string, args: AnyRecord = {}) {
  const { serviceKey } = config();
  const response = await supabaseRequest(`/rest/v1/rpc/${name}`, { method: "POST", headers: supabaseHeaders(serviceKey, true), body: JSON.stringify(args) });
  const text = await response.text(); // void functions answer with an empty body
  return text ? JSON.parse(text) : null;
}

/** Best effort: if the queue is not installed yet or down, the sweep still finds the pending row. */
export async function pushJob(recordingId: string) {
  try {
    await queueRpc("analysis_queue_enqueue", { p_recording_id: recordingId });
    await queueRpc("analysis_wake_workers");
  } catch { /* sweep fallback */ }
}

export type QueueJob = { msg_id: number; read_ct: number; recording_id: string };
export async function readJob(): Promise<QueueJob | null> {
  const rows = await queueRpc("analysis_queue_read", { p_vt: 150 }) as QueueJob[]; // lease > 120 s function limit: a crashed worker's job reappears after 150 s
  return rows[0] ?? null;
}
export const finishJob = (msgId: number) => queueRpc("analysis_queue_done", { p_msg_id: msgId });
export const retryJobNow = (msgId: number) => queueRpc("analysis_queue_delay", { p_msg_id: msgId, p_vt: 0 });
export const wakeWorkers = () => queueRpc("analysis_wake_workers").catch(() => 0);

export const REANALYZE_COOLDOWN_MS = 60 * 1000;

/** What a Reanalyze writes. The saved transcript is kept (no second transcription bill) unless an admin asks to re-transcribe or there is none. */
export function reanalysisPatch(hasTranscript: boolean, retranscribe: boolean, now = new Date()) {
  const keep = hasTranscript && !retranscribe;
  return {
    analysis_status: "pending",
    ...(keep ? { transcript_status: "completed" } : { transcript_status: "pending", transcript: null }),
    transcription_checkpoint: null, consecutive_failures: 0, locked_at: null, next_attempt_at: null, analysis_error: null, updated_at: now.toISOString(),
  };
}

/** Retry button on a parked call: give it a fresh round of 3 tries. */
export async function clearParked(recordingId: string) {
  validateRecordingId(recordingId);
  await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}&analysis_status=eq.failed`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ consecutive_failures: 0, next_attempt_at: null, updated_at: new Date().toISOString() }),
  });
}

/** Agent-requested redo of ONE recording: back to pending, keeping the saved transcript so only the analysis runs again. Old scored fields stay until the new result overwrites them. */
export async function resetForReanalysis(recordingId: string, opts: { retranscribe?: boolean } = {}) {
  validateRecordingId(recordingId);
  const existing = await getExistingAnalysis(recordingId);
  if (!existing || existing.analysis_status === "pending") return;
  // The filter makes the claim atomic: a double click or a run in progress matches no row.
  const cooldownEnd = encodeURIComponent(new Date(Date.now() - REANALYZE_COOLDOWN_MS).toISOString());
  const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?recording_id=eq.${encodeURIComponent(recordingId)}&analysis_status=in.(completed,failed)&updated_at=lt.${cooldownEnd}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(reanalysisPatch(typeof existing.transcript === "string" && existing.transcript.trim().length > 0, opts.retranscribe === true)),
  });
  const rows = await response.json() as AnyRecord[];
  if (!rows.length) throw Object.assign(new Error("This call was analyzed a moment ago or is being analyzed. Try again in a minute."), { status: 409 });
}

/** Start of today in India (IST, UTC+5:30) as an ISO time: "the calls of the day" means the IST day. */
export function istDayStart(now = Date.now()) {
  const ist = new Date(now + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000).toISOString();
}

const inChunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

/** Recordings from `sinceIso` on whose analysis failed, whether still on backoff or parked after 3 tries. */
export async function failedRecordingIdsSince(sinceIso: string, limit = 500): Promise<string[]> {
  const recordings = await (await supabaseRequest(`/rest/v1/call_recordings?select=id&upload_status=eq.uploaded&started_at=gte.${encodeURIComponent(sinceIso)}&order=started_at.desc&limit=2000`, { headers: { Accept: "application/json" } })).json() as Array<{ id: string }>;
  const ids: string[] = [];
  for (const part of inChunks(recordings.map((row) => row.id), 80)) {
    const rows = await (await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?select=recording_id&analysis_status=eq.failed&recording_id=in.(${part.join(",")})`, { headers: { Accept: "application/json" } })).json() as Array<{ recording_id: string }>;
    ids.push(...rows.map((row) => row.recording_id));
  }
  return ids.slice(0, limit);
}

/** Failed calls back to pending with a fresh round of 3 tries, all put on the queue, workers woken once. Saved transcripts are kept, so only calls that never got one are transcribed again. */
export async function requeueFailed(recordingIds: string[]) {
  const requeued: string[] = [];
  for (const part of inChunks(recordingIds, 80)) {
    const response = await supabaseRequest(`/rest/v1/${ANALYSIS_TABLE}?analysis_status=eq.failed&recording_id=in.(${part.join(",")})`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ analysis_status: "pending", consecutive_failures: 0, next_attempt_at: null, analysis_error: null, locked_at: null, updated_at: new Date().toISOString() }),
    });
    requeued.push(...(await response.json() as Array<{ recording_id: string }>).map((row) => row.recording_id));
  }
  for (const id of requeued) await queueRpc("analysis_queue_enqueue", { p_recording_id: id }).catch(() => null); // best effort: the minute sweep also picks up pending rows
  if (requeued.length) await wakeWorkers();
  return requeued.length;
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

  const eligibleResponse = await supabaseRequest(`/rest/v1/call_recordings?select=id,answered_at,call_status,disposition,size_bytes&upload_status=eq.uploaded&size_bytes=gt.44&order=created_at.desc&limit=100`, { headers: { Accept: "application/json" } });
  const eligibleRows = await eligibleResponse.json() as Array<{ id: string; answered_at: string | null; call_status: string | null; disposition: string | null; size_bytes: number | null }>;
  const eligible = eligibleRows.filter((recording) => {
    const explicitStatus = String(recording.call_status || recording.disposition || "").toUpperCase();
    return Boolean(recording.answered_at || explicitStatus === "ANSWERED" || !explicitStatus);
  });
  const queued = new Set(pending.map((job) => job.recording_id));
  for (const recording of eligible) {
    if (queued.has(recording.id) || pending.length >= cappedLimit) continue;
    const existing = await getExistingAnalysis(recording.id);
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

export async function getUploadedAnsweredRecordingIds(limit = 20) {
  const response = await supabaseRequest(`/rest/v1/call_recordings?select=id&upload_status=eq.uploaded&answered_at=not.is.null&order=created_at.desc&limit=${Math.min(limit, 100)}`, { headers: { Accept: "application/json" } });
  return response.json() as Promise<Array<{ id: string }>>;
}
