/*
 * Entry point for the embedded CallVault recorder (GPL-3.0-or-later, see NOTICE.md at the module root).
 * Replaces CallVaultApplication: call [init] once from the host app's Application/MainActivity.
 */

package com.baba.callvault

import android.content.Context
import com.baba.callvault.data.AppPreferences
import com.baba.callvault.server.RecorderConnection
import com.baba.callvault.server.RecorderServerLauncher
import com.baba.callvault.services.recording.VoipCaptureController
import com.baba.callvault.utils.AppLogger

object RecorderBootstrap {
    private const val TAG = "CV:Bootstrap"
    @Volatile private var started = false

    fun init(context: Context) {
        if (started) return
        started = true
        val app = context.applicationContext
        AppLogger.init(app)
        // The phone's built-in recorder already records normal calls: never let a stale preference record them twice.
        AppPreferences(app).setCarrierRecordingEnabled(false)

        // The VoIP capture policy lives in the daemon and dies with it: re-arm on every fresh binder.
        RecorderConnection.onDaemonReady = {
            if (AppPreferences(app).isVoipRecordingEnabled()) {
                background("cv-voip-rearm") { VoipCaptureController.sync(app) }
            }
        }

        // Already paired: keep the call detector + notification alive (it also re-warms the daemon) and warm the daemon now.
        if (AppPreferences(app).isAdbPaired()) {
            com.baba.callvault.services.recording.DaemonKeepAliveService.start(app)
            background("cv-recorder-warmup") { RecorderServerLauncher.ensureServerRunning(app) }
        }
    }

    private fun background(name: String, block: () -> Unit) {
        Thread {
            runCatching(block).onFailure { AppLogger.w(TAG, "$name failed: ${it.message}") }
        }.apply { isDaemon = true; this.name = name }.start()
    }
}
