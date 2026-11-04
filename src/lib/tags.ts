import { queryOptions, useQuery } from "@tanstack/react-query";
import { apiUrl } from "./apiUrl";
import { currentAccessToken } from "./auth";
import { queryClient, staticQuery } from "./liveData";
import { supabaseFetch } from "./telephony";
import type { Override } from "./clientState";

// Call tags (tables call_tag_defs / call_tags, migration 20261028120000). The AI writes `ai` rows; a person's edit writes `manual` rows
// that replace the AI's rows for that dimension. Everything here fails soft: no tables or no network means "no tags", never a broken page.

export type TagDimension = "call_type" | "service_line" | "objection" | "next_step" | "lead_action";
export const TAG_DIMENSIONS: TagDimension[] = ["call_type", "service_line", "objection", "next_step", "lead_action"];
export const DIMENSION_LABEL: Record<TagDimension, string> = { call_type: "Call type", service_line: "Service", objection: "Objection", next_step: "Next step", lead_action: "Recommended action" };

export interface TagDef { dimension: TagDimension; key: string; label: string; sort: number }
export interface TagRow { recording_id: string; dimension: TagDimension; tag_key: string; source: "ai" | "manual"; note: string | null }
export type CallTags = Partial<Record<TagDimension, string[]>>;

export const tagDefsQuery = staticQuery("tagDefs", async () => {
  try { return await supabaseFetch<TagDef[]>("/rest/v1/call_tag_defs?select=dimension,key,label,sort&active=eq.true&order=sort.asc&limit=200"); } catch { return [] as TagDef[]; }
});

// ponytail: one paged read of every tag row (~3-4 per call). Fine for a few thousand calls; narrow by date or switch to a SQL view when it passes ~20k rows.
async function fetchTagRows(): Promise<TagRow[]> {
  const rows: TagRow[] = [];
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const page = await supabaseFetch<TagRow[]>(`/rest/v1/call_tags?select=recording_id,dimension,tag_key,source,note&order=recording_id.asc,dimension.asc,tag_key.asc,source.asc&limit=1000&offset=${offset}`);
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}
export const tagRowsQuery = queryOptions({ queryKey: ["callTags"], queryFn: async () => { try { return await fetchTagRows(); } catch { return [] as TagRow[]; } }, staleTime: 2 * 60 * 1000 });

/** Manual rows replace the AI's rows for the same dimension (same rule as the call_tags_effective view). */
export function effectiveTags(rows: TagRow[]): Map<string, CallTags> {
  const manual = new Set(rows.filter((r) => r.source === "manual").map((r) => `${r.recording_id}|${r.dimension}`));
  const out = new Map<string, CallTags>();
  for (const row of rows) {
    if (row.source === "ai" && manual.has(`${row.recording_id}|${row.dimension}`)) continue;
    const tags = out.get(row.recording_id) ?? {};
    (tags[row.dimension] ??= []).push(row.tag_key);
    out.set(row.recording_id, tags);
  }
  return out;
}

export function useCallTags() {
  const defsQuery = useQuery(tagDefsQuery);
  const rowsQuery = useQuery(tagRowsQuery);
  const defs = defsQuery.data ?? [];
  const rows = rowsQuery.data;
  return {
    defs,
    rows: rows ?? [],
    byRecording: effectiveTags(rows ?? []),
    labelOf: (dimension: TagDimension, key: string) => defs.find((d) => d.dimension === dimension && d.key === key)?.label ?? key.replaceAll("_", " "),
    available: defs.length > 0,
    loading: defsQuery.isPending || rowsQuery.isPending,
  };
}

export const defsFor = (defs: TagDef[], dimension: TagDimension) => defs.filter((d) => d.dimension === dimension);

/** An edit of one dimension (the server allows an admin or the call's own agent). tags=null goes back to the AI's tags. */
export async function saveCallTags(recordingId: string, dimension: TagDimension, tags: string[] | null) {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const response = await fetch(apiUrl("/api/analytics/tags"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ recording_id: recordingId, dimension, tags }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to save tags");
  await queryClient.invalidateQueries({ queryKey: ["callTags"] });
}

/** Just enough of a recording to date and attribute its tags. */
export interface RecordingMeta { id: string; agent_name: string | null; started_at: string | null; created_at: string }
export const NOT_A_CONVERSATION = new Set(["voicemail_silent", "wrong_number", "unrelated", "internal"]); // not_interested IS a conversation: the right person, who said no
const FOLLOW_UPS = ["callback", "send_details", "quotation", "meeting"];

export interface TagSummary {
  calls: number; conversations: number; noise: number;
  byDimension: Record<TagDimension, Map<string, number>>;
  /** service_line -> objection -> calls (objection "none" left out) */
  painMatrix: Map<string, Map<string, number>>;
  /** agent -> follow-up kind -> calls, for conversations only */
  followUpsByAgent: Map<string, Map<string, number>>;
  /** agent -> recommended action -> calls, for conversations only ("none" left out): the leads to save */
  rescueByAgent: Map<string, Map<string, number>>;
  aiTags: number; corrected: number;
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((key) => b.includes(key));

/** Tag counts for a dashboard (not wired to a page yet). `since` (ISO) limits to calls started on/after it; `agent` to one agent. Only calls with a call type count. */
export function summarizeTags(rows: TagRow[], meta: RecordingMeta[], opts: { since?: string; agent?: string } = {}): TagSummary {
  const metaById = new Map(meta.map((m) => [m.id, m]));
  const inScope = (id: string) => {
    const m = metaById.get(id);
    if (!m) return false;
    if (opts.agent && m.agent_name !== opts.agent) return false;
    return !opts.since || (m.started_at ?? m.created_at) >= opts.since;
  };
  const scoped = rows.filter((r) => inScope(r.recording_id));
  const effective = effectiveTags(scoped);
  const byDimension = Object.fromEntries(TAG_DIMENSIONS.map((d) => [d, new Map<string, number>()])) as Record<TagDimension, Map<string, number>>;
  const painMatrix = new Map<string, Map<string, number>>();
  const followUpsByAgent = new Map<string, Map<string, number>>();
  const rescueByAgent = new Map<string, Map<string, number>>();
  let conversations = 0;
  let calls = 0;
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const [id, tags] of effective) {
    const type = tags.call_type?.[0];
    if (!type) continue;
    calls += 1;
    const isConversation = !NOT_A_CONVERSATION.has(type);
    if (isConversation) conversations += 1;
    for (const dimension of TAG_DIMENSIONS) for (const key of tags[dimension] ?? []) bump(byDimension[dimension], key);
    if (!isConversation) continue;
    const objections = (tags.objection ?? []).filter((key) => key !== "none");
    for (const service of tags.service_line ?? []) {
      const row = painMatrix.get(service) ?? new Map<string, number>();
      for (const objection of objections) bump(row, objection);
      painMatrix.set(service, row);
    }
    const agent = metaById.get(id)?.agent_name ?? "Unassigned";
    const mine = followUpsByAgent.get(agent) ?? new Map<string, number>();
    for (const step of (tags.next_step ?? []).filter((key) => FOLLOW_UPS.includes(key))) bump(mine, step);
    followUpsByAgent.set(agent, mine);
    const rescue = rescueByAgent.get(agent) ?? new Map<string, number>();
    for (const action of (tags.lead_action ?? []).filter((key) => key !== "none")) bump(rescue, action);
    rescueByAgent.set(agent, rescue);
  }
  // How often a person changed what the AI said: per (call, dimension) the AI tagged.
  const ai = new Map<string, string[]>(), manual = new Map<string, string[]>();
  for (const r of scoped) (r.source === "ai" ? ai : manual).set(`${r.recording_id}|${r.dimension}`, [...((r.source === "ai" ? ai : manual).get(`${r.recording_id}|${r.dimension}`) ?? []), r.tag_key]);
  let corrected = 0;
  for (const [key, mine] of manual) if (ai.has(key) && !sameSet(mine, ai.get(key)!)) corrected += 1;
  return { calls, conversations, noise: calls - conversations, byDimension, painMatrix, followUpsByAgent, rescueByAgent, aiTags: ai.size, corrected };
}

/** Counts as sorted [key, n] pairs, biggest first. */
export const ranked = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]);

// ---- Client level: a person's decisions about a client's derived state (table client_tag_overrides) ----
export type ClientOverride = Override & { lead_key: string };
export const clientOverridesQuery = queryOptions({
  queryKey: ["clientTagOverrides"],
  staleTime: 2 * 60 * 1000,
  queryFn: async () => {
    try { return await supabaseFetch<ClientOverride[]>("/rest/v1/client_tag_overrides?select=lead_key,dimension,tag_key,action,set_by,set_at&limit=2000"); } catch { return [] as ClientOverride[]; }
  },
});

export type ClientChange =
  | { op: "set_stage"; value: string }
  | { op: "resolve_objection"; key: string }
  | { op: "remove_service"; key: string }
  | { op: "reset"; dimension: "stage" | "objection" | "service_line"; key?: string };

export async function saveClientChange(leadKey: string, change: ClientChange) {
  const token = currentAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const response = await fetch(apiUrl("/api/analytics/client-tags"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ lead_key: leadKey, ...change }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to save the change");
  await queryClient.invalidateQueries({ queryKey: ["clientTagOverrides"] });
}
