package com.geniusmundi10.salesflow;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.telephony.TelephonyManager;

/** Fires when a phone call ends, even if the app is closed, and schedules a sync of that call + its recording. */
public class PhoneStateReceiver extends BroadcastReceiver {
    private static final String CALL_ACTIVE = "call_active";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(intent.getAction())) return;
        String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
        SharedPreferences prefs = SyncStore.prefs(context);
        if (TelephonyManager.EXTRA_STATE_RINGING.equals(state) || TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)) {
            prefs.edit().putBoolean(CALL_ACTIVE, true).apply();
        } else if (TelephonyManager.EXTRA_STATE_IDLE.equals(state) && prefs.getBoolean(CALL_ACTIVE, false)) {
            prefs.edit().putBoolean(CALL_ACTIVE, false).apply();
            if (SyncStore.isConfigured(context)) SyncScheduler.afterCall(context);
        }
    }
}
