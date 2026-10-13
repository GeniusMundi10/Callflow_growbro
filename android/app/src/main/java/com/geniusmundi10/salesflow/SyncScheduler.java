package com.geniusmundi10.salesflow;

import android.content.Context;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

final class SyncScheduler {
    private static final String AFTER_CALL = "salesflow-sync-after-call";
    private static final String NOW = "salesflow-sync-now";
    private static final String PERIODIC = "salesflow-sync-periodic";
    /** Give the recorder app and the call log time to finish writing, and the PBX time to record its own copy. */
    static final long AFTER_CALL_DELAY_SECONDS = 90;

    private SyncScheduler() {}

    private static Constraints online() {
        return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    }

    /** A call just ended: sync shortly. Repeated calls push the single pending run back instead of piling up. */
    static void afterCall(Context context) {
        schedule(context, AFTER_CALL, AFTER_CALL_DELAY_SECONDS, ExistingWorkPolicy.REPLACE);
    }

    /** Retry soon (a call's recording had not appeared yet). */
    static void retryLater(Context context, long delaySeconds) {
        schedule(context, AFTER_CALL, delaySeconds, ExistingWorkPolicy.KEEP);
    }

    static void now(Context context) {
        schedule(context, NOW, 0, ExistingWorkPolicy.KEEP);
    }

    private static void schedule(Context context, String name, long delaySeconds, ExistingWorkPolicy policy) {
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(CallSyncWorker.class)
            .setConstraints(online())
            .setInitialDelay(delaySeconds, TimeUnit.SECONDS)
            .build();
        WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(name, policy, request);
    }

    /** Safety net: catches anything the call-ended trigger missed (reboot, killed receiver, offline at the time). */
    static void ensurePeriodic(Context context) {
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(CallSyncWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(online())
            .build();
        WorkManager.getInstance(context.getApplicationContext()).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request);
    }
}
