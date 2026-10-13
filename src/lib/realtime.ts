// One websocket per app. Change events are only "something changed" hints: we invalidate the cache
// and let pages refetch over REST (so missed/duplicate events can never leave stale or wrong data).
import { createClient } from "@supabase/supabase-js";
import { App } from "@capacitor/app";
import { Network } from "@capacitor/network";
import { Capacitor } from "@capacitor/core";
import { emitAll, emitTopic, invalidateTable, queueCallChange, type Topic } from "./liveData";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "https://zdhhylubcwfycviccwdh.supabase.co";
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? "sb_publishable_cscXIe_uZzpQfGrnwlaiDg_tKcrVLiw";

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
  callflow_zoho_calls: ["zoho"],
};

const FALLBACK_MS = 2 * 60 * 1000;
let stop: (() => void) | null = null;

export function startRealtime() {
  if (stop) return stop;
  const client = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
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
    window.clearInterval(fallback);
    void client.removeChannel(channel);
    handles.forEach((handle) => void handle.then((h) => h.remove()));
    stop = null;
  };
  return stop;
}
