// One websocket per app. Change events are only "something changed" hints: we invalidate the cache
// and let pages refetch over REST (so missed/duplicate events can never leave stale or wrong data).
import { App } from "@capacitor/app";
import { Network } from "@capacitor/network";
import { Capacitor } from "@capacitor/core";
import { SUPABASE_KEY, SUPABASE_URL, accessTokenForData } from "./auth";
import { emitAll, emitTopic, invalidateTable, queueCallChange, type Topic } from "./liveData";

type Row = Record<string, string | null | undefined>;

// Call tables are handled per row (see onCallRow): only the touched calls are refetched.
function onCallRow(table: string, row: Row) {
  if (table === "call_change_feed") queueCallChange({ identityIds: [row.call_identity_id], uniqueIds: [row.unique_id], linkedIds: [row.linked_id] });
  else if (table === "call_recordings") queueCallChange({ recordingIds: [row.id] });
  else queueCallChange({ recordingIds: [row.recording_id] });
}

// telephony_cdr_records itself is NOT subscribed: the PBX sync rewrites every row every 10 s. The DB trigger
// behind call_change_feed emits one row only when a CDR actually changes.
const CALL_TABLES = ["call_change_feed", "call_recordings", "telephony_call_analyses"];

const TABLE_TOPIC: Record<string, Topic[]> = {
  telephony_routes: ["routes"],
  agent_call_preferences: ["prefs"],
  routing_change_requests: ["routing"],
};

const FALLBACK_MS = 2 * 60 * 1000;
let stop: (() => void) | null = null;

export function startRealtime() {
  if (stop) return stop;
  let stopped = false;
  let closeSocket = () => {};
  // supabase-js (~55 KB gzip) is only needed for this socket, so it loads after first paint instead of in the entry bundle.
  void import("@supabase/supabase-js").then(async ({ createClient }) => {
    if (stopped) return;
    // The socket asks for the token when it joins and on every heartbeat, so it follows the session's refreshes.
    const client = createClient(SUPABASE_URL, SUPABASE_KEY, { accessToken: () => accessTokenForData().catch(() => null) });
    // Wait for the token: a channel joined before it is known joins as anon, which receives no changes.
    await client.realtime.setAuth();
    if (stopped) return;
    let channel = client.channel("callingflow-live");
    for (const table of Object.keys(TABLE_TOPIC)) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        invalidateTable(table);
        TABLE_TOPIC[table].forEach(emitTopic);
      });
    }
    for (const table of CALL_TABLES) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, (payload) => {
        // Deletes carry only the primary key, so we cannot tell which call it was: reload the list.
        if (payload.eventType === "DELETE") emitTopic("calls");
        else onCallRow(table, payload.new as Row);
      });
    }
    let wasConnected = false;
    // Safety net: while the socket is down we cannot get pushes, so refresh slowly until it is back.
    let fallback: number | undefined;
    channel.subscribe((status) => {
      window.clearInterval(fallback);
      if (status !== "SUBSCRIBED") fallback = window.setInterval(() => emitAll(0), FALLBACK_MS);
      if (status === "SUBSCRIBED") {
        // After a reconnect we may have missed events: refetch once.
        if (wasConnected) emitAll(0);
        wasConnected = true;
      }
    });
    closeSocket = () => { window.clearInterval(fallback); void client.removeChannel(channel); };
  }).catch(() => {
    // Could not even load the client (offline at start): keep the same slow refresh safety net.
    if (stopped) return;
    const fallback = window.setInterval(() => emitAll(0), FALLBACK_MS);
    closeSocket = () => window.clearInterval(fallback);
  });

  const onVisible = () => { if (document.visibilityState === "visible") emitAll(); };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", () => emitAll(0));

  const handles: Array<Promise<{ remove: () => Promise<void> }>> = [];
  if (Capacitor.isNativePlatform()) {
    handles.push(App.addListener("appStateChange", ({ isActive }) => { if (isActive) emitAll(); }));
    handles.push(Network.addListener("networkStatusChange", ({ connected }) => { if (connected) emitAll(0); }));
  }

  stop = () => {
    document.removeEventListener("visibilitychange", onVisible);
    stopped = true;
    closeSocket();
    handles.forEach((handle) => void handle.then((h) => h.remove()));
    stop = null;
  };
  return stop;
}
