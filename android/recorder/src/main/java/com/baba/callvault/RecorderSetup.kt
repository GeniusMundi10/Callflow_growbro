/*
 * Host-app facade over the embedded CallVault recorder (GPL-3.0-or-later, see NOTICE.md at the module root).
 * Everything the Salesflow plugin needs, in one Java-friendly place. Blocking calls: run OFF the main thread.
 */

package com.baba.callvault

import android.content.Context
import android.net.Uri
import com.baba.callvault.data.AppPreferences
import com.baba.callvault.data.StorageTarget
import com.baba.callvault.integrations.adb.AdbPairingService
import com.baba.callvault.integrations.adb.AdbShell
import com.baba.callvault.integrations.adb.OfflineRecording
import com.baba.callvault.integrations.adb.UsbDefaultConfig
import com.baba.callvault.integrations.adb.UsbDefaultMode
import com.baba.callvault.server.RecorderConnection
import com.baba.callvault.server.RecorderServerLauncher
import com.baba.callvault.services.recording.DaemonKeepAliveService
import com.baba.callvault.services.recording.VoipCaptureController
import com.baba.callvault.utils.AppLogger

object RecorderSetup {
    private const val TAG = "CV:RecorderSetup"

    /** Android 11+: Wireless debugging (what the embedded ADB pairs over) does not exist before that. */
    @JvmStatic
    fun isSupported(): Boolean = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R

    /**
     * Points the recorder at [folderUri] (the folder Salesflow already syncs) and applies our fixed policy:
     * WhatsApp/VoIP only, saved locally, daemon kept warm, loopback ADB armed so it survives Wi-Fi changes.
     */
    @JvmStatic
    fun configure(context: Context, folderUri: String?) {
        val p = AppPreferences(context)
        if (!folderUri.isNullOrEmpty()) p.setRecordingFolderUri(Uri.parse(folderUri))
        p.setStorageTarget(StorageTarget.LOCAL)
        p.setVoipRecordingEnabled(true)
        p.setVoipAutoStartEnabled(true) // never show the "record this call?" prompt
        p.setCarrierRecordingEnabled(false) // phone calls are already handled by the carrier recorder
        p.setPersistentServerEnabled(true)
        p.setOfflineRecordingEnabled(true)
        p.setLoggingEnabled(true) // small capped log file; the setup card can show its tail (no adb needed to see what failed)
    }

    /** Last [maxLines] lines of the recorder log (blocking: call off the main thread). */
    @JvmStatic
    fun logTail(maxLines: Int): String = kotlinx.coroutines.runBlocking { AppLogger.readTail(maxLines) } ?: ""

    /** Starts the notification-driven wireless-debugging pairing flow (user types the 6-digit code there). */
    @JvmStatic
    fun startPairing(context: Context) = AdbPairingService.start(context)

    /**
     * Brings everything up and keeps it up: daemon, loopback listener (works off Wi-Fi), charging-only USB
     * default (screen lock must not restart adbd), VoIP capture policy, keep-alive service. Idempotent.
     */
    @JvmStatic
    fun ensure(context: Context): Boolean {
        val p = AppPreferences(context)
        if (!p.isAdbPaired()) return false
        // The keep-alive service OWNS the call detector (VoipCallDetector) and the "ready / recording" notification, so it must
        // run whether or not the daemon came up yet: it re-warms the daemon itself. Starting it only after a successful launch
        // meant a slow or failed launch left nothing listening for calls and no notification.
        DaemonKeepAliveService.start(context)
        val up = runCatching { RecorderServerLauncher.ensureServerRunning(context) }.getOrDefault(false)
        if (!up) return false
        runCatching { OfflineRecording.enable(context) }.onFailure { AppLogger.w(TAG, "loopback arm: ${it.message}") }
        runCatching { if (UsbDefaultConfig.readViaShell(context) != UsbDefaultMode.CHARGING) UsbDefaultConfig.setViaShell(context, UsbDefaultMode.CHARGING) }
            .onFailure { AppLogger.w(TAG, "usb default: ${it.message}") }
        runCatching { VoipCaptureController.sync(context) }.onFailure { AppLogger.w(TAG, "voip sync: ${it.message}") }
        return true
    }

    /** Cheap, non-blocking snapshot for the setup screen. `ready` means a call would be recorded right now. */
    @JvmStatic
    fun status(context: Context): Map<String, Any> {
        val p = AppPreferences(context)
        val usbDebugging = AdbShell.isUsbDebuggingEnabled(context)
        return mapOf(
            "supported" to isSupported(),
            "paired" to p.isAdbPaired(),
            "daemonRunning" to RecorderConnection.isConnected,
            "usbDebugging" to usbDebugging,
            "loopbackArmed" to AdbShell.isLoopbackArmed(context),
            "whatsappEnabled" to p.isVoipRecordingEnabled(),
            "carrierRecordingEnabled" to p.isCarrierRecordingEnabled(),
            "ready" to (p.isVoipRecordingEnabled() && RecorderConnection.isConnected),
        )
    }
}
