# WhatsApp call recorder (embedded CallVault)

Records **both sides** of WhatsApp and WhatsApp Business calls on the agent's own phone and feeds them into the normal mobile sync. Added 2026-10-20/21 on branch `feat/whatsapp-recorder`. Android 11+ only, sideloaded (not Play-compliant), internal team use.

## 1. What it is, in one paragraph

Android does not let a normal app capture another app's call audio. CallVault (github.com/Ph1nt0m-oss/Callvault, a fork of ShizuCallRecorder) gets around this **without root**: the app pairs with the phone's own *Wireless debugging* (ADB) once, uses that to start a small helper process with shell privileges (`app_process`, uid `shell`), and that helper registers an audio policy that duplicates the call audio into a private mix. We copied the parts we need into an Android library module, `android/recorder`, and connected it to the existing Salesflow sync, so nothing server-side had to change.

## 2. Architecture

```
 Agent's phone
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │  Salesflow app (Capacitor)                                                   │
 │   WebView UI ── WhatsAppRecorderCard.tsx ── MobileCallSync plugin (Java)     │
 │                                         │                                    │
 │                                         ▼                                    │
 │  android/recorder  (CallVault copy, package com.baba.callvault)              │
 │   RecorderSetup ─► AdbPairingService / AdbShell / OfflineRecording           │
 │   DaemonKeepAliveService ─► VoipCallDetector ─► VoipRecordingCoordinator     │
 │              │ binder                                   │ writes file        │
 │              ▼                                          ▼                    │
 │   RecorderServer (daemon, uid shell)            recording folder (SAF)       │
 │   VoipAudioPolicy + VoipCaptureSession                  │                    │
 │                                                         │ RECORDING_ADDED   │
 │  Existing sync:  RecordingAddedReceiver ─► CallSyncWorker ─► /api/mobile/import
 └──────────────────────────────────────────────────────────────────────────────┘
```

Key idea: the **daemon does the capture and talks to the app over binder**, so no network is needed while recording. Wireless debugging is only needed to *start* the daemon.

## 3. What was added / changed

| Area | Files | Notes |
|---|---|---|
| Library module | `android/recorder/**` (`build.gradle`, `AndroidManifest.xml`, Kotlin, AIDL, `LICENSE`, `NOTICE.md`) | Copy of CallVault with UI, Whisper/STT, updater, Drive sync, retention, scrcpy download removed. Keeps package `com.baba.callvault` because the daemon is started by class name (`com.baba.callvault.server.RecorderServer`). |
| Host facade | `RecorderSetup.kt`, `RecorderBootstrap.kt` | The only API the app uses (see section 5). |
| Scope + naming | `services/recording/VoipApps.kt` | WhatsApp and WhatsApp Business allowlist, file-name builder. |
| Gradle | `android/build.gradle`, `android/settings.gradle`, `android/app/build.gradle` | Kotlin + KSP plugins, jitpack repo (libadb-android), `implementation project(':recorder')`. |
| App glue | `SalesflowApplication.java`, `MobileCallSyncPlugin.java`, `AndroidManifest.xml` | Application class inits the recorder on every process start; plugin methods; folder picker now requests write access. |
| Web | `src/lib/mobileCallSync.ts`, `src/components/WhatsAppRecorderCard.tsx`, `MobileCallSyncPanel.tsx` | Setup card with live status and a log viewer. |
| Matching | `RecordingMatcher.java` | Distinguishes `whatsappbusiness`. |

### Changes made to the CallVault code (keep when re-syncing upstream)
1. `CallVaultApplication` replaced by `RecorderBootstrap.init` (no Whisper, updater, retention).
2. `DirectAudioRecorderSession`: Whisper/`AudioFrameBus` pipeline removed.
3. `MainActivity` references replaced by `utils/HostApp.launchIntent`.
4. `StorageRouter.route` broadcasts `<package>.RECORDING_ADDED` so the existing receiver syncs immediately.
5. `VoipRecordingCoordinator`: only records packages in `VoipApps`; new file naming.
6. `VoipTelephonyGate`: **disabled** (see section 9, Samsung finding).
7. `AdbPairingService`: starts `DaemonKeepAliveService` after a successful pairing.
8. BuildConfig fields added in `recorder/build.gradle` (`VERSION_CODE`, `VERSION_NAME`, `SCRCPY_*` stubs).

## 4. Setup flow for an agent (one time per phone)

1. Sign in, grant permissions (SetupGate).
2. **Choose the recording folder.** This now requests *read and write* access (the recorder saves into it) and calls `RecorderSetup.configure`.
3. WhatsApp card -> **Start pairing**. Turn on Wireless debugging in Developer options, pair with code, type the 6-digit code into the notification.
4. Turn on **USB debugging** (no cable needed). It keeps `adbd` alive when Wi-Fi changes (section 7).
5. Card -> **Start recorder** (`ensureRecorder`). Card shows "Ready".

The card walks through these steps in order (`WhatsAppRecorderCard.tsx`); if it is not ready, "Not working? Show recorder log" shows the last 60 log lines.

## 5. The host API (`RecorderSetup`)

| Call | What it does |
|---|---|
| `isSupported()` | Android 11+ |
| `configure(context, folderUri)` | Points the recorder at the synced folder and applies fixed policy: storage LOCAL, VoIP recording on, auto-start on, **carrier recording off**, persistent daemon on, loopback ("offline") ADB on, logging on |
| `startPairing(context)` | Starts the notification pairing flow |
| `ensure(context)` | Starts the keep-alive service first, then launches the daemon, arms loopback, sets USB default to charging-only, arms VoIP capture |
| `status(context)` | `supported, paired, daemonRunning, usbDebugging, loopbackArmed, whatsappEnabled, carrierRecordingEnabled, ready` |
| `logTail(n)` | Tail of the recorder log |

Capacitor methods on `MobileCallSync`: `getRecorderStatus`, `startRecorderPairing`, `ensureRecorder`, `getRecorderLog`. `status` also reports `folderWritable` (persisted URI has write permission).

## 6. How a call is recorded and uploaded

1. `DaemonKeepAliveService` (foreground, shows the "ready/recording" notification) owns `VoipCallDetector`. `RecorderBootstrap.init`, `ensure`, pairing success and `BootReceiver` all start it.
2. `VoipCallDetector` sees the audio mode become `IN_COMMUNICATION` and calls `VoipRecordingCoordinator.onCallStarted`.
3. The coordinator finds the calling app from the audio owner's uid; if it is not in `VoipApps` it returns without creating anything. Otherwise it creates the file in the SAF folder and tells the daemon to start (`startVoipRecording`), mic for your voice plus the duplicated call audio for the other party.
4. On hang-up `onCallEnded` finalises the file and calls `StorageRouter.route`, which broadcasts `RECORDING_ADDED`.
5. Existing Salesflow code takes over: `RecordingAddedReceiver` -> `SyncScheduler` -> `CallSyncWorker` matches the file (`RecordingMatcher`), POSTs `/api/mobile/import`, uploads to the signed URL, finalises, analysis is queued.

## 7. Staying alive across network changes and mobile data

- Recording itself never uses the network.
- The only network-sensitive thing is `adbd` (the daemon is its child). `adbd` stops when its last transport goes away, and Android drops Wireless debugging on a Wi-Fi change. So:
  1. **USB debugging ON** gives `adbd` a second transport that survives Wi-Fi changes (this is why step 4 of setup matters).
  2. **Loopback tcpip** (`OfflineRecording`, `AdbShell.armLoopbackIfNeeded`) lets the daemon be relaunched at `127.0.0.1` with no Wi-Fi.
  3. **Default USB configuration = charging only** so a screen lock does not restart `adbd`.
  4. `DaemonKeepAliveService` watches the daemon and relaunches it; `BootReceiver` restores it after reboot.
- Known gap: loopback arming is cleared by a reboot, so the phone needs Wi-Fi once afterwards to re-arm.

## 8. Scope and naming

- **Only WhatsApp (`com.whatsapp`) and WhatsApp Business (`com.whatsapp.w4b`).** Add a line to `VoipApps.kt` to support another app. Carrier calls are ignored (`setCarrierRecordingEnabled(false)` in `RecorderBootstrap.init` and `configure`) because the phone's own recorder already records them.
- Recorder file: `<yyyyMMdd_HHmmss.SSS+ZZZZ>_voip-<WhatsApp|WhatsAppBusiness>_unknown_<number|unknown>[_<contact>].<ext>` (direction is not known to the recorder).
- `RecordingMatcher.source()` returns `whatsappbusiness`, `whatsapp`, `phone` or `other`; the stored/uploaded name stays `yyyyMMdd_HHmmss_<source>_<in|out|unknown>_<number|unknown>.<ext>`.

## 9. Findings worth remembering

- **Samsung reports a "call" during WhatsApp calls.** `TelephonyManager.callState` was RINGING/OFFHOOK for the whole WhatsApp call, so CallVault's guard rejected every recording ("mode=IN_COMMUNICATION but a carrier call is in progress"). `VoipTelephonyGate` is now permissive: the `VoipApps` allowlist is what filters out non-WhatsApp audio.
- **The detector lives in the keep-alive service.** Nothing listens for calls unless `DaemonKeepAliveService` runs. In CallVault the Settings screen started it; here it is started explicitly (pairing, `ensure`, app start, boot).
- Arming loopback restarts `adbd` once, which briefly kills the daemon; the keep-alive relaunches it within seconds (visible in the log). Do not trigger setup mid-call.

## 10. Related sync hardening done in the same effort

See CODEMAP. Phone-level ledger, login floor and epoch in `SyncStore`/`SyncRules`; server early "exists" check in `api/mobile/import.ts`; duplicates count as done, never failed.

## 11. Licence

CallVault is **GPL-3.0-or-later** (from ShizuCallRecorder, plus scrcpy components). Copyright headers are kept; `android/recorder/LICENSE` and `NOTICE.md` are included. Because the combined app is distributed only inside the company (sideload) the GPL does not force publishing the source, but **distributing the APK outside the company would require releasing the app source under GPL-3** or replacing the recorder with a clean-room one.

## 12. Build, test and limits

- Build: `npm run android:debug` (web build + `cap sync` + `gradlew assembleDebug`); needs the Android SDK (platform 36) and JDK 21. Unit tests: `./gradlew :app:testDebugUnitTest` (`RecordingMatcherTest`, `SyncRulesTest`, `SyncStoreRulesTest`).
- Not ported: CallVault's "Resilient recording" (native C++ handoff, `libaudiohandoff.so`), scrcpy fallback, Whisper.
- Limits: Android 11+, OEM audio-policy differences can still break capture, the call notification needs notification permission, battery optimisation can stop the service, recording requires consent from the other party in many jurisdictions.

## 13. Updating from upstream CallVault

Diff the upstream `server/`, `integrations/adb/`, `services/recording/` against `android/recorder`, re-apply the eight changes in section 3, rebuild, and re-test on a real phone (pair, call, switch networks). Keep the package name unchanged.
