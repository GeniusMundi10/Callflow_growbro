package com.geniusmundi10.salesflow;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * The helper app (WhatsApp recordings) sends this after it writes a file into the recording folder:
 * adb: am broadcast -a com.geniusmundi10.salesflow.RECORDING_ADDED -p com.geniusmundi10.salesflow
 * The intent must name this package (Android does not deliver implicit broadcasts to manifest receivers). It only
 * starts a normal sync, which re-checks everything itself, so a stray broadcast cannot upload anything extra.
 */
public class RecordingAddedReceiver extends BroadcastReceiver {
    static final String ACTION = "com.geniusmundi10.salesflow.RECORDING_ADDED";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        if (SyncStore.isConfigured(context)) SyncScheduler.afterFile(context);
    }
}
