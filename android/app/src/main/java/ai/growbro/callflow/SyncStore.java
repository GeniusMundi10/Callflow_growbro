package ai.growbro.callflow;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;

/** Everything the background worker needs lives here (the WebView may not be running when it fires). */
final class SyncStore {
    static final String PREFS = "callflow_mobile_sync";
    static final String FOLDER_URI = "recording_folder_uri";
    static final String DEFAULT_API_BASE = BuildConfig.API_BASE;
    private static final int MAX_DONE_IDS = 800;

    private SyncStore() {}

    /** The device token is a Bearer secret: only ever send it to our own API, whatever the JS layer asks for. */
    static String safeApiBase(String requested) {
        // Allowlist of one host: anything else (http, look-alike hosts, null) falls back to the default.
        if (requested == null) return DEFAULT_API_BASE;
        String r = requested.endsWith("/") ? requested.substring(0, requested.length() - 1) : requested;
        return DEFAULT_API_BASE.equals(r) ? r : DEFAULT_API_BASE;
    }

    static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * True when the incoming login is not the agent this phone was syncing for. An upgrade from a build that did not
     * record the owner (token present, owner unknown) counts as switched, because the token may belong to someone else.
     */
    static boolean agentSwitched(String previousAgentId, String incomingAgentId, boolean hadToken) {
        if (previousAgentId == null || previousAgentId.isEmpty()) return hadToken;
        return !previousAgentId.equals(incomingAgentId);
    }

    /**
     * Binds the phone's background sync to the signed-in agent. Switching to a different agent starts clean: only calls
     * from now on are synced (earlier ones belong to the previous agent), and the previous agent's cached rules and
     * "done" list are dropped so nothing of theirs is applied to the new agent.
     */
    static void saveConfig(Context context, String deviceToken, long expiresAtMs, String apiBase, String agentId, boolean agreedAllCalls) {
        SharedPreferences p = prefs(context);
        boolean switched = SyncRules.startsFreshWindow(p.getString("agent_id", ""), agentId);
        SharedPreferences.Editor editor = p.edit()
            .putString("device_token", deviceToken)
            .putLong("device_token_expires_ms", expiresAtMs)
            .putString("api_base", safeApiBase(apiBase))
            .putString("agent_id", agentId)
            .putBoolean("agreed", true);
        if (switched) {
            // Another agent is signing in on this phone. Their window starts NOW (floor_ms is a hard lower bound for every
            // read, including the "company phone" rewind), the previous agent's list/queue/counters are dropped, and the
            // epoch changes so a run still in flight for the previous agent stops before it writes anything.
            long now = System.currentTimeMillis();
            editor.putLong("last_sync_ms", now).putLong("floor_ms", now)
                .putString("done_ids", "[]").putString("sync_queue", "[]")
                .putLong("uploaded_total", 0).putLong("pbx_total", 0)
                .putLong("epoch", epoch(context) + 1)
                .remove("work_numbers").remove("work_numbers_at").remove("held_ms").remove("resumed_ms").remove("all_since_ms").putBoolean("sync_all", false);
        }
        // "Every call" counts from the moment this agent agreed to it, never for calls made before.
        if (!agreedAllCalls) editor.remove("all_since_ms");
        else if (switched || allSinceMs(context) == 0) editor.putLong("all_since_ms", System.currentTimeMillis());
        editor.apply();
    }

    /** Logout: stop uploading immediately. The agent id and sync window are kept so the same agent resumes where they left off. */
    static void clearToken(Context context) {
        prefs(context).edit().remove("device_token").remove("device_token_expires_ms").putLong("epoch", epoch(context) + 1).apply();
    }

    /** Changes on logout and on an agent switch; a sync run that started under an older epoch must not write anything. */
    static long epoch(Context context) {
        return prefs(context).getLong("epoch", 0);
    }

    /** The moment the current agent signed in on this phone (0 = never switched): nothing older is ever read. */
    static long floorMs(Context context) {
        return prefs(context).getLong("floor_ms", 0);
    }

    // ---- phone-level ledger: calls/recordings already handled on THIS phone, whoever was signed in -----------------
    // Kept in its own file and never cleared on logout or an agent switch, so one agent's calls can never be uploaded again
    // under another agent (see SyncRules.callKey / fileKey).

    private static final int MAX_SEEN = 4000;

    private static SharedPreferences ledger(Context context) {
        return context.getApplicationContext().getSharedPreferences("callflow_seen_ledger", Context.MODE_PRIVATE);
    }

    static Set<String> seen(Context context) {
        Set<String> keys = new LinkedHashSet<>();
        try {
            JSONArray array = new JSONArray(ledger(context).getString("keys", "[]"));
            for (int i = 0; i < array.length(); i++) keys.add(array.getString(i));
        } catch (Exception ignored) {
            // A corrupt ledger only means the floor and the server's duplicate check carry the load.
        }
        return keys;
    }

    static void markSeen(Context context, Set<String> newKeys) {
        if (newKeys.isEmpty()) return;
        Set<String> keys = seen(context);
        keys.addAll(newKeys);
        JSONArray array = new JSONArray();
        int skip = Math.max(0, keys.size() - MAX_SEEN);
        int index = 0;
        for (String key : keys) if (index++ >= skip) array.put(key);
        ledger(context).edit().putString("keys", array.toString()).apply();
    }

    // ---- personal contacts (never synced; stored on this phone only, separate file, per signed-in agent) -------------------

    private static SharedPreferences personalPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences("callflow_personal", Context.MODE_PRIVATE);
    }

    private static String personalKey(Context context) {
        return "list:" + agentId(context);
    }

    /** [{name, numbers:[raw numbers]}]; empty when nothing was ever saved or the data is unreadable (then nothing is blocked). */
    static JSONArray personalContacts(Context context) {
        try {
            return new JSONArray(personalPrefs(context).getString(personalKey(context), "[]"));
        } catch (Exception corrupt) {
            return new JSONArray();
        }
    }

    static void savePersonalContacts(Context context, JSONArray entries) {
        personalPrefs(context).edit().putString(personalKey(context), entries.toString()).apply();
    }

    static Set<String> personalDigits(Context context) {
        Set<String> digits = new LinkedHashSet<>();
        JSONArray entries = personalContacts(context);
        for (int i = 0; i < entries.length(); i++) {
            JSONArray numbers = entries.optJSONObject(i) == null ? null : entries.optJSONObject(i).optJSONArray("numbers");
            if (numbers == null) continue;
            for (int j = 0; j < numbers.length(); j++) {
                String d = RecordingMatcher.digits(numbers.optString(j));
                if (!d.isEmpty()) digits.add(d);
            }
        }
        return digits;
    }

    static Set<String> personalNames(Context context) {
        Set<String> names = new LinkedHashSet<>();
        JSONArray entries = personalContacts(context);
        for (int i = 0; i < entries.length(); i++) {
            if (entries.optJSONObject(i) == null) continue;
            String n = RecordingMatcher.normalizeName(entries.optJSONObject(i).optString("name"));
            if (!n.isEmpty()) names.add(n);
        }
        return names;
    }

    /** Removes waiting/failed items of personal contacts from the activity list (an upload in progress is left to finish its own check). */
    static void dropPersonalFromQueue(Context context) {
        Set<String> digits = personalDigits(context);
        if (digits.isEmpty()) return;
        synchronized (QUEUE_LOCK) {
            try {
                JSONArray old = readQueue(context);
                JSONArray next = new JSONArray();
                boolean changed = false;
                for (int i = 0; i < old.length(); i++) {
                    org.json.JSONObject item = old.getJSONObject(i);
                    String state = item.optString("state");
                    boolean personal = ("queued".equals(state) || "failed".equals(state)) && digits.contains(RecordingMatcher.digits(item.optString("number")));
                    if (personal) changed = true; else next.put(item);
                }
                if (changed) { prefs(context).edit().putString("sync_queue", next.toString()).apply(); changed(); }
            } catch (Exception ignored) {
                // Cosmetic only: the worker's own check still blocks the upload.
            }
        }
    }

    static String agentId(Context context) {
        return prefs(context).getString("agent_id", "");
    }

    static String token(Context context) {
        return prefs(context).getString("device_token", "");
    }

    static boolean tokenValid(Context context) {
        SharedPreferences p = prefs(context);
        String token = p.getString("device_token", "");
        return token != null && !token.isEmpty() && p.getLong("device_token_expires_ms", 0) > System.currentTimeMillis();
    }

    static long tokenExpiresMs(Context context) {
        return prefs(context).getLong("device_token_expires_ms", 0);
    }

    /** Stores a renewed token for the same agent, unless a logout or agent switch happened since the run started. */
    static synchronized boolean renewToken(Context context, long runEpoch, String agentId, String token, long expiresAtMs) {
        if (epoch(context) != runEpoch || !agentId.equals(agentId(context)) || token.isEmpty() || expiresAtMs <= System.currentTimeMillis()) return false;
        prefs(context).edit().putString("device_token", token).putLong("device_token_expires_ms", expiresAtMs).apply();
        return true;
    }

    static String apiBase(Context context) {
        return safeApiBase(prefs(context).getString("api_base", DEFAULT_API_BASE));
    }

    /** False until the signed-in agent accepted the disclosure in the app (also false right after an app update). */
    static boolean agreed(Context context) {
        return prefs(context).getBoolean("agreed", false);
    }

    static long allSinceMs(Context context) {
        return prefs(context).getLong("all_since_ms", 0);
    }

    static long heldMs(Context context) {
        return prefs(context).getLong("held_ms", 0);
    }

    /** The first full run since the window was held (0 = none yet): see SyncRules.heldAfter. */
    static long resumedMs(Context context) {
        return prefs(context).getLong("resumed_ms", 0);
    }

    static void setHeld(Context context, long heldMs, long resumedMs) {
        prefs(context).edit().putLong("held_ms", heldMs).putLong("resumed_ms", resumedMs).apply();
    }

    /** Whether the company's lines were ever read for this agent. */
    static boolean rulesLoaded(Context context) {
        return prefs(context).getLong("work_numbers_at", 0) > 0;
    }

    /** The company's own lines (last 10 digits), refreshed from the server. */
    static Set<String> workNumbers(Context context) {
        Set<String> numbers = new LinkedHashSet<>();
        for (String part : prefs(context).getString("work_numbers", "").split(",")) if (!part.isEmpty()) numbers.add(part);
        return numbers;
    }

    static long workNumbersAgeMs(Context context) {
        return System.currentTimeMillis() - prefs(context).getLong("work_numbers_at", 0);
    }

    static boolean syncAll(Context context) {
        return prefs(context).getBoolean("sync_all", false);
    }

    static void savePolicy(Context context, Set<String> numbers, boolean syncAll) {
        prefs(context).edit()
            .putString("work_numbers", android.text.TextUtils.join(",", numbers))
            .putBoolean("sync_all", syncAll)
            .putLong("work_numbers_at", System.currentTimeMillis())
            .apply();
    }

    static String folderUri(Context context) {
        return prefs(context).getString(FOLDER_URI, null);
    }

    /** Background sync only makes sense once the agent has signed in at least once. */
    static boolean isConfigured(Context context) {
        return tokenValid(context);
    }

    static long lastSyncMs(Context context) {
        return prefs(context).getLong("last_sync_ms", 0);
    }

    static void setLastSyncMs(Context context, long value) {
        prefs(context).edit().putLong("last_sync_ms", value).apply();
    }

    static Set<String> doneIds(Context context) {
        Set<String> ids = new LinkedHashSet<>();
        try {
            JSONArray array = new JSONArray(prefs(context).getString("done_ids", "[]"));
            for (int i = 0; i < array.length(); i++) ids.add(array.getString(i));
        } catch (Exception ignored) {
            // A corrupt list only means a few calls are re-checked; the server de-duplicates by external id.
        }
        return ids;
    }

    static void addDone(Context context, Set<String> newIds) {
        Set<String> ids = doneIds(context);
        ids.addAll(newIds);
        JSONArray array = new JSONArray();
        int skip = Math.max(0, ids.size() - MAX_DONE_IDS);
        int index = 0;
        for (String id : ids) {
            if (index++ >= skip) array.put(id);
        }
        prefs(context).edit().putString("done_ids", array.toString()).apply();
    }

    private static final int[] RETRY_LADDER_SECONDS = { 10, 20, 40, 90, 180 };

    /** Next wait while a recording is still missing: 10, 20, 40, 90, then 180 s. Reset once nothing is waiting. */
    static int nextRetrySeconds(Context context) {
        int step = prefs(context).getInt("retry_step", 0);
        prefs(context).edit().putInt("retry_step", step + 1).apply();
        return RETRY_LADDER_SECONDS[Math.min(step, RETRY_LADDER_SECONDS.length - 1)];
    }

    static void resetRetry(Context context) {
        prefs(context).edit().putInt("retry_step", 0).apply();
    }

    // ---- per-call activity shown in the app's "Automatic background sync" section --------------------------------
    // Items: {id, number, direction, durationSeconds, startedMs, state: queued|uploading|uploaded|failed, progress 0-100,
    // error, retryAtMs}. Uploaded items are kept ~30 s (so the app can animate them out), failed ones for a day.

    /** Set by the plugin while the WebView is alive: told whenever the activity list changes, so the screen shows real progress at once instead of polling. */
    static volatile Runnable changeListener;

    private static void changed() {
        Runnable listener = changeListener;
        if (listener != null) {
            try { listener.run(); } catch (Exception ignored) { /* cosmetic */ }
        }
    }

    private static final long UPLOADED_KEEP_MS = 30_000;
    private static final long FAILED_KEEP_MS = 24L * 60 * 60 * 1000;
    private static final Object QUEUE_LOCK = new Object();

    static JSONArray queue(Context context) {
        synchronized (QUEUE_LOCK) { return readQueue(context); }
    }

    private static JSONArray readQueue(Context context) {
        try {
            return new JSONArray(prefs(context).getString("sync_queue", "[]"));
        } catch (Exception corrupt) {
            return new JSONArray();
        }
    }

    /** Inserts or updates one item. Pass the call's fields on every update; the stored item is replaced. */
    static void setItem(Context context, String id, String number, String direction, long startedMs, long durationSeconds,
                        String state, int progress, String error, long retryAtMs) {
        synchronized (QUEUE_LOCK) {
            try {
                long now = System.currentTimeMillis();
                JSONArray old = readQueue(context);
                JSONArray next = new JSONArray();
                for (int i = 0; i < old.length(); i++) {
                    org.json.JSONObject item = old.getJSONObject(i);
                    if (id.equals(item.optString("id"))) continue;
                    String s = item.optString("state");
                    long at = item.optLong("updatedMs", 0);
                    if ("uploaded".equals(s) && now - at > UPLOADED_KEEP_MS) continue;
                    if ("failed".equals(s) && now - at > FAILED_KEEP_MS) continue;
                    next.put(item);
                }
                next.put(new org.json.JSONObject()
                    .put("id", id).put("number", number == null ? "" : number).put("direction", direction == null ? "" : direction)
                    .put("startedMs", startedMs).put("durationSeconds", durationSeconds).put("state", state)
                    .put("progress", Math.max(0, Math.min(100, progress))).put("error", error == null ? "" : error)
                    .put("retryAtMs", retryAtMs).put("updatedMs", now));
                SharedPreferences.Editor editor = prefs(context).edit().putString("sync_queue", next.toString());
                if ("uploaded".equals(state)) editor.putLong("uploaded_total", prefs(context).getLong("uploaded_total", 0) + 1);
                editor.apply();
                changed();
            } catch (Exception ignored) {
                // The activity list is cosmetic; it must never stop a sync.
            }
        }
    }

    /** Drops an item without counting it as uploaded (e.g. the call was already on the PBX). */
    static void removeItem(Context context, String id, boolean onPbx) {
        synchronized (QUEUE_LOCK) {
            try {
                JSONArray old = readQueue(context);
                JSONArray next = new JSONArray();
                for (int i = 0; i < old.length(); i++) if (!id.equals(old.getJSONObject(i).optString("id"))) next.put(old.get(i));
                SharedPreferences.Editor editor = prefs(context).edit().putString("sync_queue", next.toString());
                if (onPbx) editor.putLong("pbx_total", prefs(context).getLong("pbx_total", 0) + 1);
                editor.apply();
                changed();
            } catch (Exception ignored) {
                // Cosmetic only.
            }
        }
    }

    /** Whatever was mid-upload when the process died is queued again (the next run retries it). */
    static void requeueInterrupted(Context context) {
        synchronized (QUEUE_LOCK) {
            try {
                JSONArray old = readQueue(context);
                boolean changed = false;
                for (int i = 0; i < old.length(); i++) {
                    org.json.JSONObject item = old.getJSONObject(i);
                    if ("uploading".equals(item.optString("state"))) { item.put("state", "queued").put("progress", 0); changed = true; }
                }
                if (changed) prefs(context).edit().putString("sync_queue", old.toString()).apply();
            } catch (Exception ignored) {
                // Cosmetic only.
            }
        }
    }

    static void recordRun(Context context, String summary, String error) {
        prefs(context).edit()
            .putLong("last_run_ms", System.currentTimeMillis())
            .putString("last_summary", summary == null ? "" : summary)
            .putString("last_error", error == null ? "" : error)
            .apply();
    }
}
