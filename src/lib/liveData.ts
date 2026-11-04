// Cache + push-invalidation layer. No polling: data refreshes on realtime change hints, app resume,
// reconnect, and our own mutations. See docs/CODEMAP.md "Live data".
import { useEffect, useRef } from "react";
import { QueryClient, queryOptions } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";

export type Topic = "calls" | "routes" | "prefs" | "routing" | "zoho" | "agents" | "clients";
const ALL_TOPICS: Topic[] = ["calls", "routes", "prefs", "routing", "zoho", "agents", "clients"];
const DAY = 24 * 60 * 60 * 1000;
const STATIC_STALE = 5 * 60 * 1000;
const COALESCE_MS = 1200;
const UNPERSISTED = new Set(["calls", "zohoCalls"]);

// --- cache for near-static lookups (routes, history, clients, agents) -------------------------------
export const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: DAY, retry: 1 } } });

try {
  persistQueryClient({
    queryClient,
    persister: createSyncStoragePersister({ storage: window.localStorage, key: "callingflow.cache.v1" }),
    maxAge: DAY,
    // Call lists and their Zoho maps are large and change constantly; they keep their own small snapshot (peekCalls).
    dehydrateOptions: { shouldDehydrateQuery: (query) => query.state.status === "success" && !UNPERSISTED.has(String(query.queryKey[0])) },
  });
} catch {
  // Storage can be unavailable (private mode); the in-memory cache still works.
}

/** Options for a near-static lookup. Use the same object for useQuery and fetchQuery so both share one cache entry. */
export function staticQuery<T>(key: string, fetcher: () => Promise<T>) {
  return queryOptions({ queryKey: [key], queryFn: fetcher, staleTime: STATIC_STALE });
}

/** Optimistic write: show `update` now; call the returned function to put the previous value back if the write fails. */
export function patchQuery<T>(key: readonly unknown[], update: (current: T) => T) {
  const previous = queryClient.getQueryData<T>(key);
  if (previous !== undefined) queryClient.setQueryData<T>(key, update(previous));
  return () => queryClient.setQueryData<T>(key, previous);
}

/** Fresh cache hit, or one deduped network request shared by every caller. */
export function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  return queryClient.fetchQuery(staticQuery(key, fetcher));
}

const TABLE_KEYS: Record<string, string[]> = {
  telephony_routes: ["routes", "route-history"],
  telephony_route_history: ["route-history"],
  telephony_route_priority_targets: ["priorityTargets"],
  routing_change_requests: ["routingStatus"],
  agent_call_preferences: ["callPreference"],
  telephony_clients: ["clients"],
  sales_agents: ["agents"],
};

/** Query keys each realtime topic refreshes. invalidateQueries refetches only what is on screen; the rest refetch on next view. */
const TOPIC_QUERIES: Record<Topic, string[]> = {
  calls: ["calls", "zohoCalls", "opsHealth", "leadCalls", "leadSignals"],
  routes: ["routes"],
  prefs: ["callPreference"],
  routing: ["routingStatus", "priorityTargets"],
  zoho: ["zohoCalls", "zohoList"],
  agents: ["agents"],
  clients: ["clients", "leadAssignments"],
};

export function invalidateTable(table: string) {
  for (const key of TABLE_KEYS[table] ?? []) void queryClient.invalidateQueries({ queryKey: [key], refetchType: "none" });
}

export function invalidateAllCached() {
  void queryClient.invalidateQueries({ refetchType: "none" });
}

// --- topic bus: realtime hints -> page reloads ------------------------------------------------------
const listeners = new Map<Topic, Set<() => void>>();
const timers = new Map<Topic, number>();
const lastFired = new Map<Topic, number>();
const MIN_GAP_MS = 4000; // a noisy table can never trigger more than one reload per topic per 4 s

/** Throttled, not debounced: the first event schedules one run; later events inside the window join it. */
export function emitTopic(topic: Topic) {
  if (timers.has(topic)) return;
  const wait = Math.max(COALESCE_MS, MIN_GAP_MS - (Date.now() - (lastFired.get(topic) ?? 0)));
  timers.set(topic, window.setTimeout(() => {
    timers.delete(topic);
    lastFired.set(topic, Date.now());
    for (const key of TOPIC_QUERIES[topic]) void queryClient.invalidateQueries({ queryKey: [key] });
    listeners.get(topic)?.forEach((callback) => callback());
  }, wait));
}

let lastAll = 0;
/** Resume / reconnect / focus: everything may have changed while we were away. */
export function emitAll(minGapMs = 10_000) {
  const now = Date.now();
  if (now - lastAll < minGapMs) return;
  lastAll = now;
  invalidateAllCached();
  ALL_TOPICS.forEach(emitTopic);
}

/** Run `reload` when any of `topics` changes. Replaces setInterval polling. */
export function useLiveReload(reload: () => void, topics: Topic[]) {
  const latest = useRef(reload);
  latest.current = reload;
  const key = topics.join(",");
  useEffect(() => {
    const callback = () => latest.current();
    const mine = key.split(",") as Topic[];
    for (const topic of mine) {
      if (!listeners.has(topic)) listeners.set(topic, new Set());
      listeners.get(topic)!.add(callback);
    }
    return () => mine.forEach((topic) => listeners.get(topic)?.delete(callback));
  }, [key]);
}

// --- targeted call changes: realtime tells us WHICH calls changed, so only those get refetched ------
/** What a realtime event says changed; used to refetch only the affected calls. */
export interface CallChangeKeys {
  identityIds: string[];
  uniqueIds: string[];
  linkedIds: string[];
  recordingIds: string[];
}

const MAX_TARGETED_KEYS = 40; // bigger bursts are cheaper as one full reload
const changeListeners = new Set<(keys: CallChangeKeys) => void>();
let pending: Record<keyof CallChangeKeys, Set<string>> = emptyPending();
let flushTimer: number | undefined;

function emptyPending() {
  return { identityIds: new Set<string>(), uniqueIds: new Set<string>(), linkedIds: new Set<string>(), recordingIds: new Set<string>() };
}

export function queueCallChange(change: Partial<Record<keyof CallChangeKeys, Array<string | null | undefined>>>) {
  for (const [field, values] of Object.entries(change) as Array<[keyof CallChangeKeys, Array<string | null | undefined>]>) {
    for (const value of values) if (value) pending[field].add(value);
  }
  if (flushTimer !== undefined) return; // already scheduled: this change joins the pending batch
  flushTimer = window.setTimeout(() => {
    flushTimer = undefined;
    const batch = pending;
    pending = emptyPending();
    const keys: CallChangeKeys = {
      identityIds: [...batch.identityIds], uniqueIds: [...batch.uniqueIds], linkedIds: [...batch.linkedIds], recordingIds: [...batch.recordingIds],
    };
    const total = keys.identityIds.length + keys.uniqueIds.length + keys.linkedIds.length + keys.recordingIds.length;
    if (total > MAX_TARGETED_KEYS) emitTopic("calls");
    else if (total > 0) changeListeners.forEach((listener) => listener(keys));
  }, COALESCE_MS);
}

/** Module-level subscription to targeted call changes (bursts and full reloads go through the "calls" topic instead). */
export function subscribeCallChanges(listener: (keys: CallChangeKeys) => void) {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}

/** Logout: drop cached lookups and call snapshots so the next user on this device never sees them. */
export function clearLiveCache() {
  queryClient.clear();
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("callingflow.calls.v1:") || key === "callingflow.cache.v1") window.localStorage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
}

// --- last-known call list, so the app opens with data already on screen -----------------------------
const CALLS_SNAPSHOT_ROWS = 150;
const callsKey = (agent?: string) => `callingflow.calls.v1:${agent ?? "all"}`;

export function peekCalls<T>(agent?: string): T[] {
  try {
    const raw = window.localStorage.getItem(callsKey(agent));
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export function rememberCalls<T>(agent: string | undefined, rows: T[]) {
  try {
    window.localStorage.setItem(callsKey(agent), JSON.stringify(rows.slice(0, CALLS_SNAPSHOT_ROWS)));
  } catch {
    // Quota exceeded or storage blocked: the snapshot is only an optimisation.
  }
}
