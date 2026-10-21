package com.baba.callvault.utils

import android.content.Context
import android.content.Intent

/** Intent that opens the host app (the embedding app replaces CallVault's own MainActivity). */
object HostApp {
    fun launchIntent(context: Context): Intent =
        (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
}
