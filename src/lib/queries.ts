// Page data lives here, in the shared react-query cache, not in page state: leaving a page keeps its data and coming
// back paints it at once (then refreshes in the background if stale). Realtime refreshes it via liveData.ts topics.
import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import { applyCallChanges, fetchCallDay, fetchCallsForChanges, mergeHistoricalRows, type LiveCall } from "./telephony";
import { fetchZohoCallsByKeys, fetchZohoCalls, fetchZohoSettings, fetchZohoSyncLog, fetchZohoUserMap, fetchZohoUsers, type ZohoCallSync } from "./zohoSync";
import { fetchOperationsHealth } from "./operations";
import { apiUrl } from "./apiUrl";
import { peekCalls, queryClient, rememberCalls, subscribeCallChanges } from "./liveData";

const LIVE_STALE = 2 * 60 * 1000; // realtime marks call data stale on every change, so this only bounds a missed push

// --- calls ----------------------------------------------------------------------------------------
/** null = every call (admin); a name = that agent's calls. Admin dashboard + Call logs share one entry, as do agent Call logs + Contacts. */
export const callsKey = (agent?: string) => ["calls", agent ?? null] as const;
const agentOf = (key: readonly unknown[]) => (key[1] as string | null) ?? undefined;

export function zohoKey(call: LiveCall) {
  return call.linked_id ?? call.unique_id ?? call.recording?.linked_id ?? null;
}

// Paging is by India calendar day: the newest day with calls paints first, then BACKGROUND_DAYS older days load quietly
// (once per cache entry), so "Yesterday" is ready without waiting. Older days load only on demand: scrolling, or the dashboard's "Last 7 days".
// Refreshes refetch only the newest day; realtime patches rows in older days.
const BACKGROUND_DAYS = 1;
const scopeOf = (agent?: string) => agent ?? "";
const oldestDay = new Map<string, number>(); // start of the oldest loaded day; the next page is the newest day before it
const pageLoads = new Map<string, Promise<boolean>>();
const historyEnd = new Set<string>();
const filledScopes = new Set<string>(); // scopes whose one-day background fill was already started

/** The calls query's fetch: the newest day, merged over older days already loaded. The first fetch also starts paging. */
export async function fetchNewestCalls(agent?: string) {
  const key = callsKey(agent);
  // dataUpdatedAt is 0 until the first network fetch (and again after logout clears the cache): start paging over.
  const firstFetch = !queryClient.getQueryState(key)?.dataUpdatedAt;
  const { calls: newest, dayStart } = await fetchCallDay(agent);
  const merged = mergeHistoricalRows(queryClient.getQueryData<LiveCall[]>(key) ?? [], newest);
  rememberCalls(agent, merged);
  const scope = scopeOf(agent);
  if (firstFetch || !oldestDay.has(scope)) {
    historyEnd.delete(scope);
    filledScopes.delete(scope);
    if (dayStart === null) historyEnd.add(scope);
    // The fill is NOT started here any more: the dashboards only show today, so it was 6 requests nobody saw. The Call logs page starts it.
    else oldestDay.set(scope, dayStart);
  }
  return merged;
}

export function useCalls(agent?: string) {
  return useQuery({
    queryKey: callsKey(agent),
    queryFn: () => fetchNewestCalls(agent),
    // Cold start: the last-known list paints in the first frame, marked stale so it refreshes at once.
    initialData: () => { const snapshot = peekCalls<LiveCall>(agent); return snapshot.length ? snapshot : undefined; },
    initialDataUpdatedAt: 0,
    staleTime: LIVE_STALE,
  });
}

/** Quietly loads the previous day once per scope (called by the Call logs page after its first page arrives). Later calls do nothing. */
export function startBackgroundFill(agent?: string) {
  const scope = scopeOf(agent);
  if (filledScopes.has(scope) || !oldestDay.has(scope)) return;
  filledScopes.add(scope);
  setTimeout(() => void fillInBackground(agent), 0);
}

async function fillInBackground(agent?: string) {
  // ponytail: sequential, so a slow network never gets a burst; a failed day just stops the fill (scrolling resumes it).
  for (let day = 0; day < BACKGROUND_DAYS; day++) {
    if (!(await loadOlderCalls(agent).catch(() => false))) return;
  }
}

/** Start of the oldest IST day loaded so far; undefined until the first page arrives. */
export const oldestLoadedDay = (agent?: string) => oldestDay.get(scopeOf(agent));

export const isCallHistoryComplete = (agent?: string) => historyEnd.has(scopeOf(agent));

/** Load the previous day with calls. Shared by the background fill and scrolling, so a day is never fetched twice. Resolves false when nothing more could be loaded. */
export function loadOlderCalls(agent?: string): Promise<boolean> {
  const scope = scopeOf(agent);
  const before = oldestDay.get(scope);
  // No cursor yet: the first page is still loading and starts the fill itself.
  if (historyEnd.has(scope) || before === undefined) return Promise.resolve(false);
  const running = pageLoads.get(scope);
  if (running) return running;
  const load = (async () => {
    const { calls: older, dayStart } = await fetchCallDay(agent, before);
    if (dayStart === null) { historyEnd.add(scope); return false; }
    oldestDay.set(scope, dayStart);
    const key = callsKey(agent);
    // Keep updatedAt so the Zoho query is not refetched for every key; fetch badges for just these rows below.
    queryClient.setQueryData<LiveCall[]>(key, (current = []) =>
      mergeHistoricalRows(current, older).sort((left, right) => (right.started_at ?? right.created_at).localeCompare(left.started_at ?? left.created_at)),
      { updatedAt: queryClient.getQueryState(key)?.dataUpdatedAt });
    void patchCallZoho(agent, older);
    return true;
  })().finally(() => pageLoads.delete(scope));
  pageLoads.set(scope, load);
  return load;
}

async function patchCallZoho(agent: string | undefined, calls: LiveCall[]) {
  try {
    const patch = toZohoMap(await fetchZohoCallsByKeys(zohoKeysOf(calls)));
    queryClient.setQueriesData<ZohoMap>({ queryKey: ["zohoCalls", agent ?? null] }, (current) => current && { ...current, ...patch });
  } catch { /* Zoho is optional */ }
}

type ZohoMap = Record<string, ZohoCallSync>;
const toZohoMap = (syncs: ZohoCallSync[]): ZohoMap => Object.fromEntries(syncs.map((sync) => [sync.call_key, sync]));
const zohoKeysOf = (calls: LiveCall[]) => calls.map(zohoKey).filter((key): key is string => Boolean(key));

/** Zoho badges for a call list. Loads after the calls themselves, so the list paints first and badges fill in. */
export function useCallZoho(agent: string | undefined, calls: LiveCall[] | undefined, callsUpdatedAt: number) {
  return useQuery({
    // A full list refresh changes callsUpdatedAt -> one refetch for every visible key. Targeted realtime patches keep it.
    queryKey: ["zohoCalls", agent ?? null, callsUpdatedAt],
    queryFn: async () => toZohoMap(await fetchZohoCallsByKeys(zohoKeysOf(calls ?? []))),
    enabled: Boolean(calls?.length),
    placeholderData: keepPreviousData,
    staleTime: LIVE_STALE,
    gcTime: 5 * 60 * 1000, // one entry per list refresh: let superseded ones go quickly
  });
}

// Realtime names the calls that changed: patch them into every call list on screen, mark the others stale.
subscribeCallChanges((keys) => {
  void queryClient.invalidateQueries({ queryKey: ["calls"], type: "inactive", refetchType: "none" });
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ["calls"], type: "active" })) {
    const agent = agentOf(query.queryKey);
    void (async () => {
      try {
        const changed = await fetchCallsForChanges(keys, agent);
        if (!changed.length) return;
        // Same updatedAt: a targeted patch must not trigger a full Zoho refetch.
        queryClient.setQueryData<LiveCall[]>(query.queryKey, (current) => current && applyCallChanges(current, changed), { updatedAt: query.state.dataUpdatedAt });
        await patchCallZoho(agent, changed);
      } catch {
        void queryClient.invalidateQueries({ queryKey: query.queryKey }); // targeted fetch failed: full refresh
      }
    })();
  }
});

// --- admin ----------------------------------------------------------------------------------------
export const opsHealthQuery = queryOptions({ queryKey: ["opsHealth"], queryFn: fetchOperationsHealth, staleTime: 60 * 1000 });

export const zohoListQuery = queryOptions({ queryKey: ["zohoList"], queryFn: () => fetchZohoCalls(), staleTime: LIVE_STALE });

export const zohoAdminQuery = queryOptions({
  queryKey: ["zohoAdmin"],
  queryFn: async () => {
    const [settings, userMap, users, log] = await Promise.all([fetchZohoSettings(), fetchZohoUserMap(), fetchZohoUsers(), fetchZohoSyncLog()]);
    return { settings, userMap, users, log };
  },
  staleTime: LIVE_STALE,
});

export interface ZohoHealth {
  zoho_oauth_configured?: boolean;
  recording_links_configured?: boolean;
  supabase_configured?: boolean;
}

export const zohoHealthQuery = queryOptions({
  queryKey: ["zohoHealth"],
  queryFn: async (): Promise<ZohoHealth | null> => {
    const response = await fetch(apiUrl("/api/zoho/health"));
    return response.ok ? response.json() : null;
  },
  staleTime: 5 * 60 * 1000,
});
