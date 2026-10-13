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

    static void saveConfig(Context context, String deviceToken, long expiresAtMs, String apiBase) {
        prefs(context).edit()
            .putString("device_token", deviceToken)
            .putLong("device_token_expires_ms", expiresAtMs)
            .putString("api_base", apiBase == null || apiBase.isEmpty() ? DEFAULT_API_BASE : apiBase)
            .apply();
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

    static void recordRun(Context context, String summary, String error) {
        prefs(context).edit()
            .putLong("last_run_ms", System.currentTimeMillis())
            .putString("last_summary", summary == null ? "" : summary)
            .putString("last_error", error == null ? "" : error)
            .apply();
    }
}
