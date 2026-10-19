package com.geniusmundi10.salesflow;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;

/** Everything the background worker needs lives here (the WebView may not be running when it fires). */
final class SyncStore {
    static final String PREFS = "salesflow_mobile_sync";
    static final String FOLDER_URI = "recording_folder_uri";
    static final String DEFAULT_API_BASE = "https://callflow.eltcorporate.com";
    private static final int MAX_DONE_IDS = 800;

    private SyncStore() {}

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
    static void saveConfig(Context context, String deviceToken, long expiresAtMs, String apiBase, String agentId) {
        SharedPreferences p = prefs(context);
        boolean switched = agentSwitched(p.getString("agent_id", ""), agentId, !p.getString("device_token", "").isEmpty());
        SharedPreferences.Editor editor = p.edit()
            .putString("device_token", deviceToken)
            .putLong("device_token_expires_ms", expiresAtMs)
            .putString("api_base", apiBase == null || apiBase.isEmpty() ? DEFAULT_API_BASE : apiBase)
            .putString("agent_id", agentId);
        if (switched) {
            editor.putLong("last_sync_ms", System.currentTimeMillis())
                .putString("done_ids", "[]")
                .remove("work_numbers").remove("work_numbers_at").putBoolean("sync_all", false);
        }
        editor.apply();
    }

    /** Logout: stop uploading immediately. The agent id and sync window are kept so the same agent resumes where they left off. */
    static void clearToken(Context context) {
        prefs(context).edit().remove("device_token").remove("device_token_expires_ms").apply();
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

    static String apiBase(Context context) {
        return prefs(context).getString("api_base", DEFAULT_API_BASE);
    }

    /** ELT's own numbers (last 10 digits), cached for a few hours. Empty means unknown: the worker then uploads nothing. */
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

    /** Stores the server's policy. Turning "company phone" ON rewinds the window so recent calls skipped earlier are picked up. */
    static void savePolicy(Context context, Set<String> numbers, boolean syncAll) {
        boolean wasSyncAll = syncAll(context);
        SharedPreferences.Editor editor = prefs(context).edit()
            .putString("work_numbers", android.text.TextUtils.join(",", numbers))
            .putBoolean("sync_all", syncAll)
            .putLong("work_numbers_at", System.currentTimeMillis());
        if (syncAll && !wasSyncAll) editor.putLong("last_sync_ms", 0);
        editor.apply();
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
