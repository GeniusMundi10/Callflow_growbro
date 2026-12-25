// Minutes of Meeting analysis for teams with teams.minutes_mode. Sales calls never come through here.
import { analysisModel, modelParams, openAiFailure } from "./openaiModel.js";
import { tokensOf } from "./usage.js";

type AnyRecord = Record<string, any>;

export type ActionItem = { task: string; owner: string | null; due_date: string | null; status: "open" | "done" };
export type Minutes = {
  summary: string;
  meeting_title: string | null;
  attendees: { name: string; role: string | null }[];
  topics: string[];
  decisions: string[];
  action_items: ActionItem[];
  next_follow_up_date: string | null;
  next_steps: string | null;
};

const nullableString = { type: ["string", "null"] };
const stringList = { type: "array", items: { type: "string" } };

export const MINUTES_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "call_minutes",
    strict: true,
    schema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        meetingTitle: nullableString,
        attendees: { type: "array", items: { type: "object", properties: { name: { type: "string" }, role: nullableString }, required: ["name", "role"], additionalProperties: false } },
        topics: stringList,
        decisions: stringList,
        actionItems: { type: "array", items: { type: "object", properties: { task: { type: "string" }, owner: nullableString, dueDate: nullableString }, required: ["task", "owner", "dueDate"], additionalProperties: false } },
        nextFollowUpDate: nullableString,
        nextSteps: nullableString,
      },
      required: ["summary", "meetingTitle", "attendees", "topics", "decisions", "actionItems", "nextFollowUpDate", "nextSteps"],
      additionalProperties: false,
    },
  },
};

export const minutesPrompt = (companyName: string) => `You write Minutes of Meeting (MoM) for internal meeting calls at ${companyName}. Return only the requested JSON. Never invent facts: use null or an empty list when the transcript has no evidence. Write in English or Romanized Hinglish using Latin script only. summary: 2-4 sentences on what the call was about and its outcome. attendees: people named or clearly identifiable on the call. topics: the subjects discussed. decisions: only things explicitly agreed or decided. actionItems: every concrete follow-up someone committed to, with the owner (name or role) and a due date only if one was stated; dueDate must be YYYY-MM-DD or null (resolve relative dates against the call date given in the metadata). nextFollowUpDate: YYYY-MM-DD of the next meeting or check-in if one was set, else null. nextSteps: one short paragraph of what happens next, or null. For silence, IVR-only, hold music or unusable audio, return an empty summary-style note such as 'No usable conversation' and empty lists.`;

const isoDate = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value.trim());
  if (!match) return null;
  const date = new Date(`${match[0]}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== match[0] ? null : match[0];
};
const text = (value: unknown, max = 500): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const list = (value: unknown, max = 50): string[] => (Array.isArray(value) ? value.map((item) => text(item)).filter((item): item is string => !!item).slice(0, max) : []);

/** Model output -> the stored shape. Never trusts the model's types or dates. */
export function normalizeMinutes(raw: AnyRecord): Minutes {
  return {
    summary: text(raw.summary, 2000) ?? "No usable conversation",
    meeting_title: text(raw.meetingTitle, 200),
    attendees: (Array.isArray(raw.attendees) ? raw.attendees : []).flatMap((item: AnyRecord) => { const name = text(item?.name, 100); return name ? [{ name, role: text(item?.role, 100) }] : []; }).slice(0, 30),
    topics: list(raw.topics),
    decisions: list(raw.decisions),
    action_items: (Array.isArray(raw.actionItems) ? raw.actionItems : []).flatMap((item: AnyRecord) => { const task = text(item?.task); return task ? [{ task, owner: text(item?.owner, 100), due_date: isoDate(item?.dueDate), status: "open" as const }] : []; }).slice(0, 50),
    next_follow_up_date: isoDate(raw.nextFollowUpDate),
    next_steps: text(raw.nextSteps, 1000),
  };
}

export async function analyzeMinutes(recording: AnyRecord, transcript: string, openAiKey: string | undefined, companyName: string, onTokens?: (tokens: number) => void): Promise<Minutes> {
  if (!openAiKey) throw new Error("OPENAI_API_KEY is required for Minutes of Meeting extraction");
  const callDate = String(recording.answered_at || recording.created_at || new Date().toISOString()).slice(0, 10);
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: analysisModel(),
      ...modelParams(),
      response_format: MINUTES_SCHEMA,
      messages: [
        { role: "system", content: minutesPrompt(companyName) },
        { role: "user", content: `Call metadata: caller=${recording.caller_number || "unknown"}; DID=${recording.called_did || "unknown"}; owner=${recording.agent_name || "unknown"}; call date=${callDate}.\n\nTranscript:\n${transcript}` },
      ],
    }),
  });
  if (!response.ok) throw await openAiFailure("Minutes analysis", response);
  const payload = await response.json() as AnyRecord;
  onTokens?.(tokensOf(payload.usage));
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Minutes model returned no structured result");
  return normalizeMinutes(JSON.parse(content));
}
