package ai.growbro.callflow;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.CallLog;
import android.provider.ContactsContract;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.documentfile.provider.DocumentFile;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import org.json.JSONObject;

/**
 * Background twin of src/lib/mobileCallImport.ts: reads the phone call log, pairs answered calls with the recorder's
 * files, and sends them to /api/mobile/import (which stores them and queues AI analysis). Runs without the WebView.
 * A notification is shown only while something is actually being uploaded.
 */
public class CallSyncWorker extends Worker {
    private static final ReentrantLock LOCK = new ReentrantLock();
    private static final long FIRST_RUN_LOOKBACK_MS = 3L * 24 * 60 * 60 * 1000;
    private static final long OVERLAP_MS = 20L * 60 * 1000;
    private static final long SETTLE_MS = 3_000;             // a call this fresh may still be writing its log
    private static final long FILE_STABLE_MS = 3_000;        // a recording modified this recently may still be written
    private static final long GIVE_UP_WAIT_MS = 10L * 60 * 1000; // after this, import the call without a recording
    private static final long MAX_UPLOAD_BYTES = 40L * 1024 * 1024;
    private static final int MAX_CALLS_PER_RUN = 200;         // calls worked on, not rows read: finished ones never use up the turn
    // ponytail: a window held for months with more files than this would miss some; page the folder if that happens.
    private static final int MAX_FILES = 5000;
    private static final long MIN_CALL_SECONDS = 10; // shorter calls (and missed/rejected ones, which last 0 s) are ignored
    private static final String CHANNEL_ID = "callflow_sync";
    private static final int NOTIFICATION_ID = 4711;

    /** Refreshes the sync rules (the company's lines + whether every call syncs) from the server at most every 15 minutes. */
    private void loadPolicy(Context context) throws Exception {
        if (SyncStore.rulesLoaded(context) && SyncStore.workNumbersAgeMs(context) < 15L * 60 * 1000) return;
        try {
            JSONObject response = getJson(SyncStore.apiBase(context) + "/api/mobile/work-numbers", runToken);
            org.json.JSONArray array = response.optJSONArray("numbers");
            Set<String> fresh = new HashSet<>();
            if (array != null) for (int i = 0; i < array.length(); i++) fresh.add(array.optString(i));
            fresh.remove("");
            if (SyncStore.epoch(context) == runEpoch) SyncStore.savePolicy(context, fresh, response.optBoolean("sync_all", false)); // not for an agent who just signed out
        } catch (AuthException | PausedException stop) {
            throw stop;
        } catch (Exception ignored) {
            // Offline or server error: keep the cached rules (nothing is uploaded if there are none).
        }
    }

    private JSONObject getJson(String url, String token) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(30_000);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            int code = connection.getResponseCode();
            String text = readAll(code >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (code == 401) throw new AuthException("Sign-in expired");
            if (code == 402) throw new PausedException();
            if (code >= 400) throw new IOException("Server " + code);
            return new JSONObject(text.isEmpty() ? "{}" : text);
        } finally {
            connection.disconnect();
        }
    }

    private enum Outcome { UPLOADED, SKIPPED_PBX, EXISTS, SAVED, IGNORED }

    /** 402: the company's account is paused. Every call stays on the phone and is tried again later. */
    private static final class PausedException extends IOException {
        PausedException() { super("Your company's account is paused. Calls stay on this phone and sync when it is renewed."); }
    }

    /** The server (or storage) says this recording is already stored: that is "done", never a failure. */
    private static final class DuplicateException extends IOException {
        DuplicateException(String message) { super(message); }
    }

    /** A different agent signed in (or this one signed out) while this run was going: stop without writing anything. */
    private static final class SwitchedException extends Exception {}

    private long runEpoch;
    private String runToken = "";

    private void checkSession(Context context) throws SwitchedException {
        if (SyncStore.epoch(context) != runEpoch) throw new SwitchedException();
    }

    private static final long RENEW_WHEN_LEFT_MS = 30L * 24 * 60 * 60 * 1000;

    private static final class AuthException extends IOException {
        AuthException(String message) { super(message); }
    }

    private static final class Call {
        String id; String number; String name; long startedMs; long durationSeconds; String direction; String type;
        long endMs() { return startedMs + durationSeconds * 1000; }
        boolean hasConversation() { return "answered".equals(type) && durationSeconds > 0; }
    }

    // Live upload progress for the app's activity list (see SyncStore.setItem).
    private Call progressCall;
    private int lastPct = -1;
    private long lastPctAt;

    private void track(Call call, String state, int progress, String error, long retryAtMs) {
        if (SyncStore.epoch(getApplicationContext()) != runEpoch) return; // a previous agent's run must not touch the new agent's list
        SyncStore.setItem(getApplicationContext(), call.id, call.number, call.direction, call.startedMs, call.durationSeconds, state, progress, error, retryAtMs);
    }

    /** WorkManager's exponential backoff (30 s, 60 s, 120 s, ...) while attempts remain; 0 = no automatic retry scheduled. */
    private long nextRetryAtMs() {
        int attempt = getRunAttemptCount();
        return attempt < 4 ? System.currentTimeMillis() + (30_000L << attempt) : 0;
    }

    public CallSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        // The call-log watch is single-use: queue the next one first, so even a crash below cannot end the watching.
        if (getTags().contains(SyncScheduler.TAG_WATCH)) SyncScheduler.rearmCallLogWatch(context);
        if (!LOCK.tryLock()) { // another run is syncing; it may have read the call log before this call, so look again shortly
            SyncScheduler.retryLater(context, 10);
            return Result.success();
        }
        try {
            return run(context);
        } catch (SwitchedException switched) {
            return Result.success(); // the new agent's own run is queued by their sign-in
        } catch (AuthException error) {
            // Expired or revoked, not signed out by the agent: their calls wait here until they open the app, however long that takes.
            if (SyncStore.epoch(context) == runEpoch) SyncStore.setHeld(context, windowStart(context, System.currentTimeMillis()), 0);
            SyncStore.recordRun(context, "", "Open Callflow once to refresh sign-in for background sync.");
            return Result.success();
        } catch (Exception error) {
            SyncStore.recordRun(context, "", "Sync failed: " + (error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage()));
            return getRunAttemptCount() < 4 ? Result.retry() : Result.success();
        } finally {
            cancelNotification(context);
            LOCK.unlock();
        }
    }

    /** Never earlier than the moment this agent signed in on this phone (see SyncRules.since / SyncStore floor_ms). */
    private static long windowStart(Context context, long now) {
        return SyncRules.since(SyncStore.lastSyncMs(context), now, FIRST_RUN_LOOKBACK_MS, OVERLAP_MS, SyncStore.floorMs(context), SyncStore.heldMs(context));
    }

    private Result run(Context context) throws Exception {
        runEpoch = SyncStore.epoch(context);
        runToken = SyncStore.token(context);
        if (!SyncStore.tokenValid(context)) {
            if (!runToken.isEmpty()) throw new AuthException("Sign-in expired");
            SyncStore.recordRun(context, "", "Open Callflow and sign in to enable background sync.");
            return Result.success();
        }
        renewTokenIfDue(context);
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
            SyncStore.recordRun(context, "", "Call-log permission is missing.");
            return Result.success();
        }
        SyncStore.requeueInterrupted(context);
        // Fail closed: nothing leaves the phone before the agent agreed and the rules are known. The window is held, so
        // the calls that are allowed still go up later.
        String blocked = null;
        try {
            loadPolicy(context);
            if (!SyncStore.agreed(context) || (SyncStore.syncAll(context) && SyncStore.allSinceMs(context) == 0)) blocked = "Open Callflow to review which calls are synced.";
            else if (!SyncStore.rulesLoaded(context)) blocked = "Waiting for your company's sync rules.";
        } catch (PausedException paused) {
            blocked = paused.getMessage();
        }
        Set<String> workNumbers = SyncStore.workNumbers(context);
        boolean syncAll = SyncStore.syncAll(context);
        long allSince = SyncStore.allSinceMs(context);
        long runStart = System.currentTimeMillis();
        long since = windowStart(context, runStart);

        if (blocked != null) {
            checkSession(context);
            SyncStore.setHeld(context, since, 0);
            SyncStore.recordRun(context, "", blocked);
            return Result.success();
        }

        Set<String> done = SyncStore.doneIds(context);
        Set<String> seen = SyncStore.seen(context); // handled on this phone already, by anyone
        Set<String> newlySeen = new HashSet<>();
        List<Call> allCalls = readCallLog(context, since);
        // One run works on a limited number of calls, oldest first: whatever is newer than the last one waits for the next.
        long readUpTo = Long.MAX_VALUE;
        IOException halted = null; // the account is paused, or the sign-in ended: nothing more can go up in this run
        List<Call> pending = new ArrayList<>();
        for (Call call : allCalls) {
            if (done.contains(call.id) || seen.contains(SyncRules.callKey(call.startedMs, call.number)) || call.durationSeconds < MIN_CALL_SECONDS) continue;
            // Not a call the company may have: it stays on the phone, and is never waited for or retried.
            if (!SyncRules.mayUpload(call.number, workNumbers, syncAll, call.startedMs, allSince) && !isPersonal(context, call.number, call.name)) continue;
            if (pending.size() == MAX_CALLS_PER_RUN) { readUpTo = pending.get(pending.size() - 1).startedMs; break; }
            pending.add(call);
        }

        List<RecordingMatcher.RecordingFile> files = new ArrayList<>();
        String folder = SyncStore.folderUri(context);
        if (folder != null) files = listRecordings(context, Uri.parse(folder), since - 30L * 60 * 1000);

        // Pair every answered call (also finished and short ones, so they keep their own file) with its recording.
        Map<String, RecordingMatcher.RecordingFile> matched = new HashMap<>();
        Set<String> claimedFiles = new HashSet<>();
        for (Call call : allCalls) {
            if (!call.hasConversation()) continue;
            RecordingMatcher.RecordingFile file = RecordingMatcher.choose(call.startedMs, call.number, files, claimedFiles);
            if (file != null) { matched.put(call.id, file); claimedFiles.add(file.uri); }
        }

        Set<String> newlyDone = new HashSet<>();
        long earliestUnfinished = Long.MAX_VALUE;
        int uploaded = 0, saved = 0, skipped = 0, failed = 0, waiting = 0, personal = 0;
        String lastError = "";
        boolean notified = false;

        for (Call call : pending) {
            if (isStopped()) break;
            checkSession(context);
            if (isPersonal(context, call.number, call.name)) {
                // A personal contact: nothing is read or uploaded, and it is never retried (even if the contact is removed later).
                newlyDone.add(call.id); newlySeen.add(SyncRules.callKey(call.startedMs, call.number));
                RecordingMatcher.RecordingFile own = matched.get(call.id);
                if (own != null) newlySeen.add(SyncRules.fileKey(own.size, RecordingMatcher.effectiveTimeMs(own)));
                personal++;
                continue;
            }
            long age = runStart - call.endMs();
            if (age < SETTLE_MS) { waiting++; earliestUnfinished = Math.min(earliestUnfinished, call.startedMs); continue; }
            RecordingMatcher.RecordingFile file = matched.get(call.id);
            if (file != null && runStart - file.modifiedMs < FILE_STABLE_MS) {
                waiting++; earliestUnfinished = Math.min(earliestUnfinished, call.startedMs); track(call, "queued", 0, "", 0); continue; // recorder is still writing it
            }
            if (file == null) {
                if (call.hasConversation() && folder == null) {
                    // A recording is expected but no folder is chosen yet: wait instead of saving the call without audio.
                    waiting++; earliestUnfinished = Math.min(earliestUnfinished, call.startedMs); lastError = "Choose the phone's call-recording folder to sync recordings."; track(call, "queued", 0, "", 0); continue;
                }
                if (call.hasConversation() && age < GIVE_UP_WAIT_MS) {
                    waiting++; earliestUnfinished = Math.min(earliestUnfinished, call.startedMs); track(call, "queued", 0, "", 0); continue; // recorder may still be saving
                }
            }
            if (isPersonal(context, call.number, call.name)) { newlyDone.add(call.id); personal++; continue; } // added while this run was working
            if (!notified) { showNotification(context); notified = true; }
            try {
                if (file != null && file.size > MAX_UPLOAD_BYTES) file = null; // too large for the mobile limit: keep the call record only
                track(call, "uploading", 0, "", 0);
                Outcome outcome = importCall(context, call, file);
                checkSession(context);
                if (outcome == Outcome.IGNORED) { SyncStore.removeItem(context, call.id, false); continue; } // the server's rules are newer
                newlyDone.add(call.id);
                newlySeen.add(SyncRules.callKey(call.startedMs, call.number));
                if (file != null) newlySeen.add(SyncRules.fileKey(file.size, RecordingMatcher.effectiveTimeMs(file)));
                if (outcome == Outcome.SKIPPED_PBX || outcome == Outcome.EXISTS) SyncStore.removeItem(context, call.id, outcome == Outcome.SKIPPED_PBX); else track(call, "uploaded", 100, "", 0);
                if (outcome == Outcome.UPLOADED) uploaded++; else if (outcome == Outcome.SKIPPED_PBX || outcome == Outcome.EXISTS) skipped++; else saved++;
            } catch (SwitchedException switched) {
                throw switched;
            } catch (AuthException | PausedException stop) {
                track(call, "queued", 0, "", 0);
                halted = stop; lastError = stop.getMessage();
                break;
            } catch (Exception error) {
                failed++;
                earliestUnfinished = Math.min(earliestUnfinished, call.startedMs);
                lastError = error.getMessage() == null ? "Upload failed" : error.getMessage();
                track(call, "failed", 0, lastError, nextRetryAtMs());
            }
        }

        // Recordings with no call-log row (WhatsApp calls dropped in by the helper app, etc.): each is its own call.
        for (RecordingMatcher.RecordingFile file : files) {
            if (isStopped() || halted != null) break;
            if (claimedFiles.contains(file.uri)) continue;
            checkSession(context);
            String key = fileKey(file);
            long startedMs = RecordingMatcher.effectiveTimeMs(file);
            String ledgerKey = SyncRules.fileKey(file.size, startedMs);
            if (done.contains(key) || seen.contains(ledgerKey) || startedMs < since || startedMs > readUpTo) continue;
            String nameNumber = RecordingMatcher.numberFromName(file.name);
            if (!nameNumber.isEmpty() && !SyncRules.mayUpload(nameNumber, workNumbers, syncAll, startedMs, allSince)) continue;
            // The native recorder's file always has a call-log row; give that row time to appear before treating the file as standalone.
            if ("phone".equals(RecordingMatcher.source(file.name)) && runStart - startedMs < GIVE_UP_WAIT_MS) { waiting++; earliestUnfinished = Math.min(earliestUnfinished, startedMs); continue; }
            if (runStart - file.modifiedMs < FILE_STABLE_MS) { waiting++; earliestUnfinished = Math.min(earliestUnfinished, startedMs); continue; }
            long seconds = audioSeconds(context, file);
            if (seconds < MIN_CALL_SECONDS || file.size > MAX_UPLOAD_BYTES) { newlyDone.add(key); continue; }
            Call call = new Call();
            call.id = key; call.number = RecordingMatcher.numberFromName(file.name); call.name = RecordingMatcher.contactFromName(file.name);
            // WhatsApp calls carry no number, only the saved contact's name: look the number up in the phone's contacts.
            if (call.number.isEmpty() && call.name != null) call.number = numberForContact(context, call.name);
            call.startedMs = startedMs; call.durationSeconds = seconds; call.direction = "unknown"; call.type = "answered";
            if ("whatsapp".equals(RecordingMatcher.source(file.name))) addWhatsAppDetails(context, call, file.name);
            if (isPersonal(context, call.number, call.name)) { newlyDone.add(key); newlySeen.add(ledgerKey); personal++; continue; }
            if (!SyncRules.mayUpload(call.number, workNumbers, syncAll, startedMs, allSince)) continue; // unknown number = stays on the phone
            if (!notified) { showNotification(context); notified = true; }
            try {
                track(call, "uploading", 0, "", 0);
                Outcome outcome = importCall(context, call, file);
                checkSession(context);
                if (outcome == Outcome.IGNORED) { SyncStore.removeItem(context, call.id, false); continue; }
                newlyDone.add(key);
                newlySeen.add(ledgerKey);
                if (outcome == Outcome.SKIPPED_PBX || outcome == Outcome.EXISTS) SyncStore.removeItem(context, call.id, outcome == Outcome.SKIPPED_PBX); else track(call, "uploaded", 100, "", 0);
                if (outcome == Outcome.UPLOADED) uploaded++; else if (outcome == Outcome.SKIPPED_PBX || outcome == Outcome.EXISTS) skipped++; else saved++;
            } catch (SwitchedException switched) {
                throw switched;
            } catch (AuthException | PausedException stop) {
                track(call, "queued", 0, "", 0);
                halted = stop; lastError = stop.getMessage();
                break;
            } catch (Exception error) {
                failed++;
                earliestUnfinished = Math.min(earliestUnfinished, startedMs);
                lastError = error.getMessage() == null ? "Upload failed" : error.getMessage();
                track(call, "failed", 0, lastError, nextRetryAtMs());
            }
        }

        checkSession(context); // nothing below may be written for an agent who is no longer signed in
        if (!newlyDone.isEmpty()) SyncStore.addDone(context, newlyDone);
        SyncStore.markSeen(context, newlySeen);
        if (halted instanceof AuthException) throw halted; // doWork() holds the window
        if (halted != null) {
            SyncStore.setHeld(context, since, 0); // nothing is marked past: the whole window is read again after renewal
        } else if (isStopped()) {
            // Android ended this run early, and starts it again by itself: the calls it didn't reach are still in the window then.
            SyncStore.setHeld(context, since, SyncStore.resumedMs(context));
        } else {
            // Never move the window past a call that still needs work, so it is retried on the next run.
            long next = Math.min(runStart, Math.min(earliestUnfinished, readUpTo));
            SyncStore.setLastSyncMs(context, next);
            // A held window stays held until it is fully worked through, or the normal look-back would cut it off.
            long resumed = SyncStore.resumedMs(context);
            long stillHeld = SyncRules.heldAfter(SyncStore.heldMs(context), resumed, runStart, earliestUnfinished, readUpTo, FIRST_RUN_LOOKBACK_MS);
            SyncStore.setHeld(context, stillHeld, stillHeld == 0 ? 0 : resumed > 0 ? resumed : runStart);
            if (readUpTo != Long.MAX_VALUE && !newlyDone.isEmpty()) SyncScheduler.retryLater(context, 10); // more to do, and this run got somewhere
        }
        SyncStore.recordRun(context,
            String.format(Locale.US, "%d recording%s uploaded, %d call%s saved, %d already on server or PBX%s%s",
                uploaded, uploaded == 1 ? "" : "s", saved, saved == 1 ? "" : "s", skipped,
                waiting > 0 ? ", " + waiting + " waiting for the recording" : "",
                failed > 0 ? ", " + failed + " will retry" : "") + (personal > 0 ? ", " + personal + " personal not synced" : ""),
            lastError);
        if (halted != null) return Result.success();
        if (waiting > 0) SyncScheduler.retryLater(context, SyncStore.nextRetrySeconds(context)); else SyncStore.resetRetry(context);
        return failed > 0 && getRunAttemptCount() < 4 ? Result.retry() : Result.success();
    }

    /**
     * Fills in direction, name and number of a WhatsApp call from WhatsApp's call notification (see WhatsAppCallListener, opt-in).
     * Only fills gaps: a number already read from the file name or the contacts is never replaced.
     */
    private void addWhatsAppDetails(Context context, Call call, String fileName) {
        WhatsAppCalls.Event event = WhatsAppCalls.match(WhatsAppCallListener.events(context), call.startedMs, fileName);
        if (event == null) return;
        if (event.direction != null) call.direction = event.direction;
        if (event.title == null || !call.number.isEmpty()) return;
        String number = WhatsAppCalls.numberOf(event.title);
        if (!number.isEmpty()) { call.number = number; return; } // not in the contacts: the title is the number
        if (call.name == null) call.name = event.title;
        call.number = numberForContact(context, event.title);
    }

    /** Personal contacts are read fresh from the phone each time, so one added mid-run is respected. Empty list = nothing blocked. */
    private static boolean isPersonal(Context context, String number, String name) {
        return SyncRules.isPersonal(number, name, SyncStore.personalDigits(context), SyncStore.personalNames(context));
    }

    // ---- phone data ----------------------------------------------------------------------------------

    private List<Call> readCallLog(Context context, long sinceMs) {
        List<Call> calls = new ArrayList<>();
        String[] projection = { CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION, CallLog.Calls.TYPE, CallLog.Calls.CACHED_NAME };
        try (Cursor cursor = context.getContentResolver().query(CallLog.Calls.CONTENT_URI, projection, CallLog.Calls.DATE + " >= ?", new String[] { String.valueOf(sinceMs) }, CallLog.Calls.DATE + " ASC")) {
            if (cursor == null) return calls;
            while (cursor.moveToNext()) {
                int type = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE));
                Call call = new Call();
                call.id = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls._ID));
                call.number = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER));
                call.name = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME));
                call.startedMs = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DATE));
                call.durationSeconds = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION));
                call.direction = type == CallLog.Calls.OUTGOING_TYPE ? "outgoing" : "incoming";
                call.type = type == CallLog.Calls.MISSED_TYPE ? "missed" : type == CallLog.Calls.REJECTED_TYPE ? "rejected" : "answered";
                calls.add(call);
            }
        }
        return calls;
    }

    /** The number saved under this contact name, or "" (no permission, no match, or no single number to choose). */
    private String numberForContact(Context context, String name) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return "";
        // WhatsApp's own entry for this contact holds the exact number that is on WhatsApp (also when the contact has a landline and two mobiles).
        String whatsApp = whatsAppNumberForContact(context, name);
        if (!whatsApp.isEmpty()) return whatsApp;
        List<String> numbers = new ArrayList<>();
        // The exact name first; then a name search, because the address book can differ from what WhatsApp shows in case or spacing.
        collectContactNumbers(context, ContactsContract.CommonDataKinds.Phone.CONTENT_URI, ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " = ?", new String[] { name }, name, numbers);
        if (numbers.isEmpty()) collectContactNumbers(context, Uri.withAppendedPath(ContactsContract.CommonDataKinds.Phone.CONTENT_FILTER_URI, Uri.encode(name)), null, null, name, numbers);
        return RecordingMatcher.pickContactNumber(numbers);
    }

    /** The number WhatsApp itself registered for this contact name, or "" when there is none or the name belongs to several different numbers. */
    private String whatsAppNumberForContact(Context context, String name) {
        Set<String> found = new HashSet<>();
        String[] projection = { ContactsContract.Data.DATA1 };
        String selection = ContactsContract.Data.MIMETYPE + " = ? AND " + ContactsContract.Data.DISPLAY_NAME + " = ? COLLATE NOCASE";
        String[] args = { "vnd.android.cursor.item/vnd.com.whatsapp.profile", name.trim() };
        try (Cursor cursor = context.getContentResolver().query(ContactsContract.Data.CONTENT_URI, projection, selection, args, null)) {
            while (cursor != null && cursor.moveToNext()) {
                String number = RecordingMatcher.numberFromWhatsAppJid(cursor.getString(0));
                if (!number.isEmpty()) found.add(number);
            }
        } catch (Exception ignored) {
            // no access, or the provider failed: fall back to the plain contact lookup
        }
        return found.size() == 1 ? found.iterator().next() : "";
    }

    private void collectContactNumbers(Context context, Uri uri, String selection, String[] args, String name, List<String> out) {
        String[] projection = { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER };
        try (Cursor cursor = context.getContentResolver().query(uri, projection, selection, args, null)) {
            if (cursor == null) return;
            while (cursor.moveToNext()) {
                if (RecordingMatcher.sameContactName(name, cursor.getString(0))) out.add(cursor.getString(1));
            }
        } catch (Exception ignored) {
            // no access, or the contacts provider failed: the number stays blank and the call still syncs
        }
    }

    private List<RecordingMatcher.RecordingFile> listRecordings(Context context, Uri tree, long modifiedAfterMs) {
        List<RecordingMatcher.RecordingFile> files = new ArrayList<>();
        DocumentFile root = DocumentFile.fromTreeUri(context, tree);
        if (root != null && root.canRead()) collect(root, files, 0, modifiedAfterMs);
        return files;
    }

    private void collect(DocumentFile directory, List<RecordingMatcher.RecordingFile> files, int depth, long modifiedAfterMs) {
        if (depth > 6 || files.size() >= MAX_FILES) return;
        for (DocumentFile child : directory.listFiles()) {
            if (files.size() >= MAX_FILES) return;
            if (child.isDirectory()) {
                collect(child, files, depth + 1, modifiedAfterMs);
            } else if (child.isFile() && isAudio(child.getName()) && child.lastModified() >= modifiedAfterMs && child.length() > 0) {
                files.add(new RecordingMatcher.RecordingFile(child.getUri().toString(), child.getName(), child.length(), child.lastModified(), child.getType()));
            }
        }
    }

    /** Stable id of a recording file that has no call-log row (same file = same id, so it is never uploaded twice). */
    private static String fileKey(RecordingMatcher.RecordingFile file) {
        return "file:" + Integer.toHexString((file.name + "|" + file.size).hashCode()) + "-" + file.size;
    }

    /** Length of an audio file in seconds. If Android cannot read it, ~3 KB/s (Opus/AMR speech) is assumed. */
    private long audioSeconds(Context context, RecordingMatcher.RecordingFile file) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(context, Uri.parse(file.uri));
            String duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (duration != null) return Long.parseLong(duration) / 1000;
        } catch (Exception ignored) {
            // fall through to the size estimate
        } finally {
            try { retriever.release(); } catch (Exception ignored) { /* nothing to release */ }
        }
        return file.size / 3000;
    }

    private static boolean isAudio(String name) {
        if (name == null) return false;
        int dot = name.lastIndexOf('.');
        if (dot < 0) return false;
        String extension = name.substring(dot + 1).toLowerCase(Locale.US);
        return extension.equals("wav") || extension.equals("mp3") || extension.equals("m4a") || extension.equals("aac") || extension.equals("amr")
            || extension.equals("3gp") || extension.equals("ogg") || extension.equals("opus") || extension.equals("mka");
    }

    // ---- server calls --------------------------------------------------------------------------------

    private Outcome importCall(Context context, Call call, RecordingMatcher.RecordingFile file) throws Exception {
        progressCall = call; lastPct = -1; lastPctAt = 0;
        String base = SyncStore.apiBase(context);
        String token = runToken;
        JSONObject body = new JSONObject()
            .put("external_id", call.id)
            .put("remote_number", call.number == null ? JSONObject.NULL : call.number)
            .put("remote_name", call.name == null ? JSONObject.NULL : call.name)
            .put("started_at_ms", call.startedMs)
            .put("duration_seconds", call.durationSeconds)
            .put("direction", call.direction)
            .put("call_type", call.type);
        JSONObject meta = null;
        if (file != null) {
            meta = new JSONObject()
                .put("filename", RecordingMatcher.canonicalName(call.startedMs, file.name, call.direction, call.number))
                .put("original_name", file.name)
                .put("content_type", file.type).put("size_bytes", file.size);
            body.put("recording", meta);
        }
        JSONObject prepared;
        try {
            prepared = postJson(base + "/api/mobile/import", token, body);
        } catch (DuplicateException duplicate) {
            return Outcome.EXISTS;
        }
        String state = prepared.optString("recording", "");
        if (state.startsWith("ignored_")) return Outcome.IGNORED;
        if ("skipped_pbx".equals(state)) return Outcome.SKIPPED_PBX;
        if ("exists".equals(state)) return Outcome.EXISTS;
        if ("uploaded".equals(state)) return Outcome.UPLOADED;
        if (file == null || !"ready".equals(state)) return Outcome.SAVED;

        JSONObject upload = prepared.optJSONObject("upload");
        if (upload == null || upload.optString("signed_url").isEmpty()) throw new IOException("The server did not prepare a recording upload.");
        String contentType = prepared.optString("content_type", file.type);
        try {
            putFile(context, upload.getString("signed_url"), Uri.parse(file.uri), file.size, contentType);
        } catch (IOException uploadError) {
            try {
                postJson(base + "/api/mobile/import", token, new JSONObject(body.toString()).put("finalize_recording", true).put("recording_status", "failed").put("upload_error", String.valueOf(uploadError.getMessage())));
            } catch (Exception ignored) {
                // Best effort (a paused company included): the next run retries the whole call anyway.
            }
            throw uploadError;
        }
        try {
            postJson(base + "/api/mobile/import", token, new JSONObject(body.toString()).put("finalize_recording", true).put("recording_status", "uploaded"));
        } catch (DuplicateException duplicate) {
            return Outcome.EXISTS;
        }
        return Outcome.UPLOADED;
    }

    /**
     * Rolls the device token forward in the background once it has under 30 days left, so an agent who never reopens the
     * app keeps syncing indefinitely. Best effort: a failure leaves the current token in place for the next run.
     */
    private void renewTokenIfDue(Context context) {
        if (SyncStore.tokenExpiresMs(context) - System.currentTimeMillis() > RENEW_WHEN_LEFT_MS) return;
        try {
            JSONObject response = postJson(SyncStore.apiBase(context) + "/api/mobile/device-token", runToken, new JSONObject());
            String agentId = response.optString("agent_id", "");
            String token = response.optString("token", "");
            if (SyncStore.renewToken(context, runEpoch, agentId, token, response.optLong("expires_at", 0))) runToken = token;
        } catch (Exception ignored) {
            // keep the current token; the next run tries again
        }
    }

    private JSONObject postJson(String url, String token, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(60_000);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(bytes.length);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            int code = connection.getResponseCode();
            String text = readAll(code >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (code == 401) throw new AuthException("Sign-in expired");
            if (code >= 400) {
                String message = text;
                try { message = new JSONObject(text).optString("error", text); } catch (Exception ignored) { /* not JSON */ }
                if (code == 402) throw new PausedException();
                if (SyncRules.isDuplicateResponse(code, message)) throw new DuplicateException(message);
                throw new IOException("Server " + code + ": " + message);
            }
            return new JSONObject(text.isEmpty() ? "{}" : text);
        } finally {
            connection.disconnect();
        }
    }

    private void reportProgress(long sent, long size) {
        if (progressCall == null || size <= 0) return;
        int pct = (int) Math.min(99, sent * 100 / size); // 100 is reserved for "uploaded" (set after the server confirms)
        long now = System.currentTimeMillis();
        if (pct == lastPct || now - lastPctAt < 300) return;
        lastPct = pct; lastPctAt = now;
        track(progressCall, "uploading", pct, "", 0);
    }

    private void putFile(Context context, String signedUrl, Uri source, long size, String contentType) throws IOException {
        IOException last = new IOException("Recording upload failed.");
        for (int attempt = 1; attempt <= 3; attempt++) {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(signedUrl).openConnection();
                connection.setRequestMethod("PUT");
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(120_000);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(size);
                connection.setRequestProperty("Content-Type", contentType);
                connection.setRequestProperty("x-upsert", "true");
                connection.setRequestProperty("cache-control", "3600");
                ContentResolver resolver = context.getContentResolver();
                try (InputStream in = resolver.openInputStream(source); OutputStream out = connection.getOutputStream()) {
                    if (in == null) throw new IOException("Unable to open the recording file.");
                    byte[] buffer = new byte[16 * 1024];
                    long sent = 0;
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        sent += read;
                        if (sent > size) throw new IOException("The recording changed while uploading.");
                        out.write(buffer, 0, read);
                        reportProgress(sent, size);
                    }
                    if (sent != size) throw new IOException("The recording changed while uploading.");
                }
                int code = connection.getResponseCode();
                if ((code >= 200 && code < 300) || code == 409) return; // 409: the object is already in storage
                last = new IOException("Recording upload failed (" + code + ").");
                if (code >= 400 && code < 500 && code != 408 && code != 409 && code != 425 && code != 429) break;
            } catch (IOException error) {
                last = error;
            } finally {
                if (connection != null) connection.disconnect();
            }
            try { Thread.sleep(attempt * 1000L); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
        }
        throw last;
    }

    private static String readAll(InputStream stream) throws IOException {
        if (stream == null) return "";
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return out.toString("UTF-8");
        }
    }

    // ---- notification (visible only while uploading) ---------------------------------------------------

    private void showNotification(Context context) {
        try {
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "Call sync", NotificationManager.IMPORTANCE_LOW));
            }
            manager.notify(NOTIFICATION_ID, new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("Callflow")
                .setContentText("Syncing call recordings…")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(0, 0, true)
                .build());
        } catch (Exception ignored) {
            // Notifications are cosmetic; never let them stop a sync.
        }
    }

    private void cancelNotification(Context context) {
        try {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) {
            // Nothing to clean up.
        }
    }
}
