import { NOT_A_CONVERSATION, type CallTags } from "./tags";

// A client's current state, derived from their calls in date order (call tags stay the history; nothing here is stored except manual overrides).
// Stage is an ordered funnel that can also step back (Nurturing) or end (Won, Lost). The rules are deliberately deterministic: the model tags each
// call, and these rules decide what a call means for the client, so a client never flips between states because the model wavered.

export type Stage = "new" | "qualified" | "quoted" | "negotiating" | "nurturing" | "won" | "lost";
/** The funnel in order. Nurturing and Lost are off-ramps, not steps. */
export const FUNNEL: Stage[] = ["new", "qualified", "quoted", "negotiating", "won"];
export const STAGE_LABEL: Record<Stage, string> = { new: "New", qualified: "Qualified", quoted: "Quoted", negotiating: "Negotiating", nurturing: "Nurturing", won: "Won", lost: "Lost" };
export const STAGES: Stage[] = ["new", "qualified", "quoted", "negotiating", "nurturing", "won", "lost"];
const rank = (stage: Stage) => FUNNEL.indexOf(stage);

export interface StateCall { id: string; at: string; agent?: string | null; tags?: CallTags }
export interface Override { dimension: "stage" | "objection" | "service_line"; tag_key: string; action: "set" | "resolve" | "remove"; set_by: string | null; set_at: string }
export interface StageEvent { at: string; callId: string; agent: string | null; from: Stage; to: Stage; why: string }
export interface ClientState {
  stage: Stage;
  /** "calls" = derived; "manual" = a person's override is in force */
  stageSource: "calls" | "manual";
  /** The calls disagree with a manual stage: what they would say, and from which call. */
  suggestion: { stage: Stage; at: string; callId: string } | null;
  history: StageEvent[];
  services: string[];
  openObjections: string[];
  nextSteps: string[];
  actions: string[];
  movement: "progress" | "regress" | "steady";
}

const has = (tags: CallTags | undefined, dimension: keyof CallTags, ...keys: string[]) => (tags?.[dimension] ?? []).some((key) => keys.includes(key));
const PRICE_PUSHBACK = ["price_high", "cheaper_option", "other_consultant"];

/** What one conversation call says the stage is, given the stage before it. Returns the new stage and a short reason. */
export function stageAfter(previous: Stage, resume: Stage, tags: CallTags | undefined): { stage: Stage; why: string } {
  if (has(tags, "call_type", "existing_client")) return { stage: "won", why: "existing client" };
  if (previous === "won" || previous === "lost") return { stage: previous, why: "unchanged" };
  // Declined: pause a client who had engaged (stay in touch); a lead that never engaged simply stays where it was.
  if (has(tags, "call_type", "not_interested")) return rank(previous === "nurturing" ? resume : previous) >= rank("qualified") ? { stage: "nurturing", why: "not interested for now" } : { stage: previous, why: "unchanged" };
  const base = previous === "nurturing" ? resume : previous;
  let best = base;
  let why = "no change";
  const lift = (stage: Stage, reason: string) => { if (rank(stage) > rank(best)) { best = stage; why = reason; } };
  if ((tags?.service_line ?? []).length) lift("qualified", "requirement stated");
  if (has(tags, "next_step", "quotation")) lift("quoted", "quotation promised");
  if (has(tags, "call_type", "price_negotiation")) lift("negotiating", "price negotiation");
  if (rank(best) >= rank("quoted") && has(tags, "objection", ...PRICE_PUSHBACK)) lift("negotiating", "pushed back on price");
  const paused = has(tags, "lead_action", "nurture") || has(tags, "objection", "needs_time");
  if (paused && best === base && rank(base) <= rank("negotiating") && rank(base) >= rank("qualified")) return { stage: "nurturing", why: "not ready now" };
  if (previous === "nurturing") {
    // Back on as soon as the client engages again (a requirement, a quotation, a meeting, a callback), at least where they were before pausing.
    const engaged = !paused && ((tags?.service_line ?? []).length > 0 || (tags?.next_step ?? []).some((key) => key !== "no_followup"));
    return engaged ? { stage: best, why: `back on: ${best === base ? "re-engaged" : why}` } : { stage: "nurturing", why: "unchanged" };
  }
  return { stage: best, why };
}

/** A client's state from their recordings (id, start time, agent) and the call tags map. */
export function stateForRecordings(recordings: { id: string; at: string; agent?: string | null }[], byRecording: Map<string, CallTags>, overrides: Override[] = []): ClientState {
  return deriveClientState(recordings.map((r) => ({ id: r.id, at: r.at, agent: r.agent, tags: byRecording.get(r.id) })), overrides);
}

/** Calls oldest-first; only real conversations move the state (voicemail, wrong numbers and internal calls never do). */
export function deriveClientState(calls: StateCall[], overrides: Override[] = []): ClientState {
  const conversations = calls.filter((c) => c.tags?.call_type?.[0] && !NOT_A_CONVERSATION.has(c.tags.call_type[0])).sort((a, b) => a.at.localeCompare(b.at));
  let stage: Stage = "new";
  let resume: Stage = "new";
  const history: StageEvent[] = [];
  const stageAtCall = new Map<string, Stage>();
  for (const call of conversations) {
    const next = stageAfter(stage, resume, call.tags);
    if (next.stage !== stage) history.push({ at: call.at, callId: call.id, agent: call.agent ?? null, from: stage, to: next.stage, why: next.why });
    if (rank(next.stage) >= 0) resume = next.stage;
    stage = next.stage;
    stageAtCall.set(call.id, stage);
  }
  const latest = conversations.at(-1);
  const sinceOverride = (o: Override) => conversations.filter((c) => c.at > o.set_at);
  const manualStage = overrides.find((o) => o.dimension === "stage" && o.action === "set");
  let suggestion: ClientState["suggestion"] = null;
  let shown = stage;
  let stageSource: ClientState["stageSource"] = "calls";
  if (manualStage && STAGES.includes(manualStage.tag_key as Stage)) {
    shown = manualStage.tag_key as Stage;
    stageSource = "manual";
    const later = sinceOverride(manualStage).at(-1); // only the newest call counts: if it agrees with the person, there is nothing to suggest
    if (later && stageAtCall.get(later.id) !== shown) suggestion = { stage: stageAtCall.get(later.id)!, at: later.at, callId: later.id };
  }
  const services = [...new Set(conversations.flatMap((c) => c.tags?.service_line ?? []))].filter((key) => {
    const removed = overrides.find((o) => o.dimension === "service_line" && o.action === "remove" && o.tag_key === key);
    return !removed || sinceOverride(removed).some((c) => c.tags?.service_line?.includes(key));
  });
  const latestWithObjection = [...conversations].reverse().find((c) => c.tags?.objection?.length);
  const openObjections = (latestWithObjection?.tags?.objection ?? []).filter((key) => key !== "none").filter((key) => {
    const resolved = overrides.find((o) => o.dimension === "objection" && o.action === "resolve" && o.tag_key === key);
    return !resolved || sinceOverride(resolved).some((c) => c.tags?.objection?.includes(key));
  });
  const quiet = (keys: string[] | undefined, ...skip: string[]) => (keys ?? []).filter((key) => !skip.includes(key));
  const last = history.at(-1);
  const movement = !last ? "steady" : rank(last.to) > rank(last.from) && rank(last.to) >= 0 ? "progress" : "regress";
  return { stage: shown, stageSource, suggestion, history, services, openObjections, nextSteps: quiet(latest?.tags?.next_step, "no_followup"), actions: quiet(latest?.tags?.lead_action, "none"), movement };
}
