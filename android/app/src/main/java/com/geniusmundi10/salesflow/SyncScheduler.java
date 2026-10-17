package com.geniusmundi10.salesflow;

import android.content.Context;
import android.provider.CallLog;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

final class SyncScheduler {
    private static final String AFTER_CALL = "salesflow-sync-after-call";
    private static final String NOW = "salesflow-sync-now";
    private static final String CALL_LOG_WATCH = "salesflow-sync-calllog";
    private static final String OLD_PERIODIC = "salesflow-sync-periodic"; // removed: there is no timer any more
    static final String TAG_WATCH = "calllog-watch";
    /** Give the recorder app and the call log time to finish writing, and the PBX time to record its own copy. */
    static final long AFTER_CALL_DELAY_SECONDS = 5;
    private static final String RETRY = "salesflow-sync-retry";
    private static final String AFTER_FILE = "salesflow-sync-file";

    private SyncScheduler() {}

    private static Constraints online() {
        return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    }

    /** A call just ended: sync shortly. Repeated calls push the single pending run back instead of piling up. */
    static void afterCall(Context context) {
        schedule(context, AFTER_CALL, AFTER_CALL_DELAY_SECONDS, ExistingWorkPolicy.REPLACE);
    }

    /**
     * Retry soon (a recording had not appeared yet). Own work name + APPEND_OR_REPLACE: it is called from inside a
     * running sync, where KEEP would drop it and REPLACE would cancel the running sync itself.
     */
    static void retryLater(Context context, long delaySeconds) {
        schedule(context, RETRY, delaySeconds, ExistingWorkPolicy.APPEND_OR_REPLACE);
    }

    static void now(Context context) {
        schedule(context, NOW, 0, ExistingWorkPolicy.APPEND_OR_REPLACE);
    }

    /** The helper app dropped a recording into the folder: sync it once the file has settled. */
    static void afterFile(Context context) {
        schedule(context, AFTER_FILE, 3, ExistingWorkPolicy.APPEND_OR_REPLACE);
    }

    private static void schedule(Context context, String name, long delaySeconds, ExistingWorkPolicy policy) {
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(CallSyncWorker.class)
            .setConstraints(online())
            .setInitialDelay(delaySeconds, TimeUnit.SECONDS)
            .build();
        WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(name, policy, request);
    }

    /**
     * No timer. Android itself wakes the sync when the phone's call log changes (a call ended or was added), even if
     * the app is closed, and only then. This is the second trigger next to the call-ended broadcast, so a missed
     * broadcast cannot lose a call. The work is single-use: the worker re-arms it each time it fires.
     */
    private static void armCallLogWatch(Context context, ExistingWorkPolicy policy) {
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .addContentUriTrigger(CallLog.Calls.CONTENT_URI, true)
            .setTriggerContentUpdateDelay(AFTER_CALL_DELAY_SECONDS, TimeUnit.SECONDS) // let the recorder + call log settle
            .setTriggerContentMaxDelay(5, TimeUnit.MINUTES)
            .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(CallSyncWorker.class).setConstraints(constraints).addTag(TAG_WATCH).build();
        WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(CALL_LOG_WATCH, policy, request);
    }

    /** Make sure the call-log watch exists (app start, sign-in). Does nothing if one is already waiting. */
    static void watchCallLog(Context context) {
        armCallLogWatch(context, ExistingWorkPolicy.KEEP);
        WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(OLD_PERIODIC); // upgrade: drop the old 15-minute job
    }

    /** Called by the watch itself when it fires: queue the next one behind it. */
    static void rearmCallLogWatch(Context context) {
        armCallLogWatch(context, ExistingWorkPolicy.APPEND_OR_REPLACE);
    }
}
