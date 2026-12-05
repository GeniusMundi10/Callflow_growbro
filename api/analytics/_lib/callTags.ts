import { analysisModel, modelParams } from "./openaiModel.js";
import { SKIP_NO_SPEECH, SKIP_TOO_SHORT, SKIP_UNCLEAR } from "./callFilter.js";

// Call tags: a fixed vocabulary (table call_tag_defs, migration 20261028120000_call_tags) the model must pick from.
// The AI writes source='ai' rows (replaced on every re-tag); people write source='manual' rows, which win per dimension
// in the call_tags_effective view. Tagging is best effort: it never fails or delays an analysis.

export const DIMENSIONS = ["call_type", "service_line", "objection", "next_step", "lead_action"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export interface TagDef { dimension: Dimension; key: string; label: string; description: string }
export interface TagRow { dimension: Dimension; tag_key: string; note: string | null }
export interface RawTags { callType?: unknown; serviceLines?: unknown; objections?: unknown; nextSteps?: unknown; leadActions?: unknown; serviceOther?: unknown; objectionOther?: unknown; confidence?: unknown }

/** What the tagging code needs from the host: a Supabase REST call (service role) and the OpenAI key. */
export interface TagContext { request: (path: string, init?: RequestInit) => Promise<Response>; openAiKey: string; onUsage?: (usage: { prompt_tokens?: number; completion_tokens?: number }) => void }

const keysOf = (defs: TagDef[], dimension: Dimension) => defs.filter((def) => def.dimension === dimension).map((def) => def.key);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : null);

const hasActions = (defs: TagDef[]) => keysOf(defs, "lead_action").length > 0;

/** Strict structured-output schema whose enums are the active vocabulary. */
export function buildTagSchema(defs: TagDef[]) {
  const list = (dimension: Dimension) => ({ type: "array", items: { type: "string", enum: keysOf(defs, dimension) } });
  return {
    type: "json_schema",
    json_schema: {
      name: "call_tags",
      strict: true,
      schema: {
        type: "object",
        properties: {
          callType: { type: "string", enum: keysOf(defs, "call_type") },
          serviceLines: list("service_line"),
          objections: list("objection"),
          nextSteps: list("next_step"),
          ...(hasActions(defs) ? { leadActions: list("lead_action") } : {}),
          serviceOther: { type: ["string", "null"] },
          objectionOther: { type: ["string", "null"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
        required: ["callType", "serviceLines", "objections", "nextSteps", ...(hasActions(defs) ? ["leadActions"] : []), "serviceOther", "objectionOther", "confidence"],
        additionalProperties: false,
      },
    },
  };
}

// ELT's item master (Items Master - Final.xlsx), condensed to category -> the service_line tag it belongs to. Callers name these in Hinglish or loosely, so the model sees what we really sell.
const SERVICE_CATALOGUE = `ELT's service catalogue, and the serviceLines tag each belongs to:
- fssai: FSSAI basic registration, state/central licence, modification, annual return, consulting.
- medical_device: MDR / CDSCO: importer registration, import endorsement, manufacturing and loan licence, non-sterile non-measuring (NSNM) devices, MD-42 selling and distribution, NPPA, investigational devices and testing, export certificates (FSC, non-conviction, market standing), USFDA and CE consulting.
- cosmetics: COS-2 / COS-4A CDSCO registration, cosmetic manufacturing or loan licence, cosmetics testing.
- bis: CRS / ISI certification and model inclusion, FMCS, Hallmark jeweller registration, product testing arrangements.
- import_iec: GTA: IEC, RCMC, FEMA and customs consulting, AEO certification, Free Sales Certificate.
- legal_metrology: LM consulting and notices, LMPC registration, LM director nomination, dealer / manufacturing licence, importer registration, model approval.
- gst_company: Tax and accounts: accounting, MCA / ROC compliance, Pvt Ltd / LLP / MSME (Udyam) registration, DSC class 3, GST, income tax; also IPR (trademark, design, copyright, patent).
- drug_wholesale: drug import (Form 40/41 overseas site, Form 8/10 import licence, dual-use NOC), drug manufacturing and wholesale / retail licence (State FDA).
- iso_cert: ISO consulting.
- epr: EPR for battery, e-waste and plastic waste (CPCB), environmental consulting.
- other (say which in serviceOther): Agmark, GEM consulting, legal consulting and litigation, WPC ETA (telecom), Zoho software and services, Delhi Shop & Establishment / MCD trade licence, document attestation / apostille / translation, reimbursements.`;

export function tagSystemPrompt(defs: TagDef[]) {
  const section = (dimension: Dimension, title: string) => `${title}:\n${defs.filter((def) => def.dimension === dimension).map((def) => `- ${def.key}: ${def.description}`).join("\n")}`;
  return `You tag calls for ELT Corporate, an Indian regulatory and licensing consultancy (FSSAI, medical device, cosmetics, BIS, import, Legal Metrology and similar services). The transcript may be English or Romanized Hinglish and may label speakers Speaker 1/Speaker 2. Use only the transcript; never invent facts. Return only the requested JSON.

${section("call_type", "callType (exactly one, the main nature of the call)")}

${section("service_line", "serviceLines (every service the call is about; an empty list for voicemail, silence or a wrong number)")}

${SERVICE_CATALOGUE}

${section("objection", "objections (every objection or hesitation the customer raised; [\"none\"] when there was none)")}

${section("next_step", "nextSteps (only what was actually agreed or promised on the call; [\"no_followup\"] when nothing was)")}

${hasActions(defs) ? `${section("lead_action", "leadActions (what the team should do to keep or win back this lead; independent of nextSteps)")}

` : ""}
Rules: leadActions is about saving the lead. If the customer raised any objection or hesitation, or the call ended without a commitment, choose the action(s) most likely to keep the lead (price or a cheaper competitor: offer_discount or negotiate; unsure about process, eligibility or documents: educate; not ready now: nurture; requirement unclear: qualify). Use "none" only when the lead is won, was never a prospect (voicemail, wrong number, internal, an existing client's service request), or the customer clearly refused for a reason we cannot address. Telling these call types apart: wrong_number = misdialled or the wrong person; unrelated = nothing to do with ELT's business at all; not_interested = the right person who says they have no requirement or declines (use this, not wrong_number, whenever an ELT agent reached the intended customer and the customer said no). A short but genuine conversation about a requirement is NOT voicemail_silent. Use "other" only when nothing listed fits, and then say what you heard in serviceOther or objectionOther (a few words). confidence is 0 to 1 for the callType choice.`;
}

/** Keeps only vocabulary keys, one call type, no duplicates, and the "none" / "no_followup" defaults. Returns null without a valid call type. */
export function normalizeTags(raw: RawTags, defs: TagDef[]): TagRow[] | null {
  const valid = (dimension: Dimension) => new Set(keysOf(defs, dimension));
  const many = (dimension: Dimension, value: unknown) => [...new Set(Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && valid(dimension).has(v)) : [])];
  const callType = typeof raw.callType === "string" && valid("call_type").has(raw.callType) ? raw.callType : null;
  if (!callType) return null;
  const noCall = callType === "voicemail_silent" || callType === "wrong_number" || callType === "unrelated";
  const services = noCall ? [] : many("service_line", raw.serviceLines);
  let objections = many("objection", raw.objections);
  if (objections.length > 1) objections = objections.filter((key) => key !== "none");
  if (!objections.length) objections = ["none"];
  let steps = many("next_step", raw.nextSteps);
  if (steps.length > 1) steps = steps.filter((key) => key !== "no_followup");
  if (!steps.length) steps = ["no_followup"];
  // Recommended action: never lose a recoverable lead. An objection the team can work on always gets an action, whatever the model said.
  const RESCUE: Record<string, string> = { price_high: "offer_discount", cheaper_option: "negotiate", eligibility: "educate", documents_premises: "educate", needs_time: "nurture", other_consultant: "nurture" };
  let actions: string[] | null = null;
  if (keysOf(defs, "lead_action").length) {
    actions = many("lead_action", raw.leadActions);
    if (actions.length > 1) actions = actions.filter((key) => key !== "none");
    if (!noCall && callType !== "existing_client" && (!actions.length || actions[0] === "none")) {
      const forced = [...new Set(objections.map((key) => RESCUE[key]).filter((key): key is string => !!key && valid("lead_action").has(key)))];
      actions = forced.length ? forced : ["none"];
    }
    if (noCall) actions = ["none"]; // nothing to save on a voicemail, a wrong number or an unrelated call
    // A customer who declined is still a lead worth keeping warm.
    if (callType === "not_interested" && (!actions.length || actions[0] === "none") && valid("lead_action").has("nurture")) actions = ["nurture"];
    if (!actions.length) actions = ["none"];
  }
  const serviceOther = text(raw.serviceOther);
  const objectionOther = text(raw.objectionOther);
  return [
    { dimension: "call_type", tag_key: callType, note: null },
    ...services.map((key) => ({ dimension: "service_line" as const, tag_key: key, note: key === "other" ? serviceOther : null })),
    ...objections.map((key) => ({ dimension: "objection" as const, tag_key: key, note: key === "other" ? objectionOther : null })),
    ...steps.map((key) => ({ dimension: "next_step" as const, tag_key: key, note: null })),
    ...(actions ?? []).map((key) => ({ dimension: "lead_action" as const, tag_key: key, note: null })),
  ];
}

/** A call the skip filter dropped has nothing to classify: too short, silent or unclear is voicemail_silent. Unreadable audio gets no tag. */
export function skippedCallTags(reason: string | null | undefined): TagRow[] | null {
  return reason === SKIP_TOO_SHORT || reason === SKIP_NO_SPEECH || reason === SKIP_UNCLEAR
    ? [{ dimension: "call_type", tag_key: "voicemail_silent", note: null }, { dimension: "objection", tag_key: "none", note: null }, { dimension: "next_step", tag_key: "no_followup", note: null }, { dimension: "lead_action", tag_key: "none", note: null }]
    : null;
}

let defsCache: { at: number; defs: TagDef[] | null } | null = null;
/** The active vocabulary, or null when the tables are not installed yet (so deploying before the migration is harmless). Cached for a minute. */
export async function loadTagDefs(ctx: TagContext, now = Date.now()): Promise<TagDef[] | null> {
  if (defsCache && now - defsCache.at < 60_000) return defsCache.defs;
  let defs: TagDef[] | null = null;
  try {
    const response = await ctx.request("/rest/v1/call_tag_defs?select=dimension,key,label,description&active=eq.true&order=dimension.asc,sort.asc", { headers: { Accept: "application/json" } });
    const rows = (await response.json()) as TagDef[];
    defs = Array.isArray(rows) && rows.length ? rows.filter((row) => DIMENSIONS.includes(row.dimension)) : null;
  } catch { defs = null; }
  defsCache = { at: now, defs };
  return defs;
}
export const resetTagDefsCache = () => { defsCache = null; };

export interface TagInput { transcript: string; agentName?: string | null; direction?: string | null; summary?: string | null }

/** Rough size of one tagging call, for the backfill's dry run: the prompt (~vocabulary) plus the transcript in, a small JSON out. */
export function estimateTagTokens(transcriptChars: number) {
  return { input: Math.ceil(Math.min(transcriptChars, MAX_TRANSCRIPT_CHARS) / 3.5) + 900, output: 90 };
}
const MAX_TRANSCRIPT_CHARS = 20_000;

export async function classifyCall(ctx: TagContext, input: TagInput, defs: TagDef[], deadline: number): Promise<RawTags> {
  const wait = Math.max(5_000, Math.min(60_000, deadline - Date.now() - 5_000));
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(wait),
    headers: { Authorization: `Bearer ${ctx.openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: analysisModel(),
      ...modelParams(),
      response_format: buildTagSchema(defs),
      messages: [
        { role: "system", content: tagSystemPrompt(defs) },
        { role: "user", content: `Agent=${input.agentName || "unknown"}; direction=${input.direction || "unknown"}.${input.summary ? `\nSummary: ${input.summary}` : ""}\n\nTranscript:\n${input.transcript.slice(0, MAX_TRANSCRIPT_CHARS)}` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Call tagging failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  const payload = (await response.json()) as { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  if (payload.usage) ctx.onUsage?.(payload.usage);
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Tagging model returned no structured result");
  return JSON.parse(content) as RawTags;
}

/** Replaces the AI's tags for the recording (manual tags are never touched). */
export async function saveAiTags(ctx: TagContext, recordingId: string, rows: TagRow[], confidence: number | null) {
  await ctx.request(`/rest/v1/call_tags?recording_id=eq.${encodeURIComponent(recordingId)}&source=eq.ai`, { method: "DELETE" });
  if (!rows.length) return;
  const now = new Date().toISOString();
  await ctx.request("/rest/v1/call_tags", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(rows.map((row) => ({ recording_id: recordingId, dimension: row.dimension, tag_key: row.tag_key, source: "ai", note: row.note, confidence: row.dimension === "call_type" ? confidence : null, set_at: now }))),
  });
}

/** Tags one analysed call. Returns the saved rows, or null when tagging is not set up or the model gave no valid call type. Throws only on request errors: callers decide if that matters. */
export async function tagCall(ctx: TagContext, recordingId: string, input: TagInput, deadline: number): Promise<TagRow[] | null> {
  const defs = await loadTagDefs(ctx);
  if (!defs) return null;
  const raw = await classifyCall(ctx, input, defs, deadline);
  const rows = normalizeTags(raw, defs);
  if (!rows) return null;
  const confidence = typeof raw.confidence === "number" ? Math.max(0, Math.min(1, raw.confidence)) : null;
  await saveAiTags(ctx, recordingId, rows, confidence);
  return rows;
}

/** Manual edit of one dimension: replaces the person's rows for it. keys=null removes them, so the AI's tags show again. */
export async function saveManualTags(ctx: TagContext, recordingId: string, dimension: Dimension, keys: string[] | null, editor: string, defs: TagDef[]) {
  const valid = new Set(keysOf(defs, dimension));
  const clean = keys === null ? null : [...new Set(keys)].filter((key) => valid.has(key));
  if (clean && !clean.length) throw new Error("Choose at least one tag, or reset to the AI's tags");
  if (dimension === "call_type" && clean && clean.length !== 1) throw new Error("A call has exactly one call type");
  await ctx.request(`/rest/v1/call_tags?recording_id=eq.${encodeURIComponent(recordingId)}&dimension=eq.${dimension}&source=eq.manual`, { method: "DELETE" });
  if (!clean) return;
  const now = new Date().toISOString();
  await ctx.request("/rest/v1/call_tags", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(clean.map((key) => ({ recording_id: recordingId, dimension, tag_key: key, source: "manual", note: null, confidence: null, set_by: editor, set_at: now }))),
  });
}
