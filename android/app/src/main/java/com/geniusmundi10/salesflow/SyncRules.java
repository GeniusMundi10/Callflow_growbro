package com.geniusmundi10.salesflow;

import java.util.Locale;
import java.util.Set;

/** Pure sync rules (no Android classes) so they can be unit tested on the JVM. */
final class SyncRules {
    private SyncRules() {}

    /**
     * Start of the window the worker reads. Never earlier than [floorMs]: the moment this phone's current agent signed in
     * (0 when nobody else ever used it). That is what stops a previous agent's calls re-uploading after an agent switch.
     */
    static long since(long lastSyncMs, long runStartMs, long firstRunLookbackMs, long overlapMs, long floorMs) {
        long since = lastSyncMs <= 0 ? runStartMs - firstRunLookbackMs : Math.max(lastSyncMs - overlapMs, runStartMs - firstRunLookbackMs);
        return Math.max(since, floorMs);
    }

    /**
     * Whether signing in starts a brand-new sync window at the sign-in moment (nothing older is ever uploaded for this login).
     * True for a different agent, an upgrade with an unknown owner, AND the very first sign-in on a fresh install: that last case
     * used to fall through to the default 3-day look-back, so a newly installed phone re-uploaded the previous days' calls.
     */
    static boolean startsFreshWindow(String previousAgentId, String incomingAgentId) {
        if (previousAgentId == null || previousAgentId.isEmpty()) return true;
        return !previousAgentId.equals(incomingAgentId);
    }

    /** Identity of a call-log row that does not depend on who is signed in (the ledger key). */
    static String callKey(long startedMs, String number) {
        return "c:" + (startedMs / 1000) + ":" + RecordingMatcher.digits(number);
    }

    /** Identity of a recording file that does not depend on who is signed in: exact size plus its call time in seconds. */
    static String fileKey(long sizeBytes, long timeMs) {
        return "f:" + sizeBytes + ":" + (timeMs / 1000);
    }

    /**
     * True when this call is with a personal contact (the agent's own do-not-sync list, kept on the phone only).
     * A number match is exact on its last 10 digits. The saved name is only used when the call has no usable number
     * (a WhatsApp file whose number could not be looked up), so a customer who merely shares a first name is never blocked.
     */
    static boolean isPersonal(String number, String name, Set<String> personalDigits, Set<String> personalNames) {
        String d = RecordingMatcher.digits(number);
        if (!d.isEmpty()) return personalDigits.contains(d);
        String n = RecordingMatcher.normalizeName(name);
        return !n.isEmpty() && personalNames.contains(n);
    }

    /** True when the server said the recording is already stored (409 or a duplicate-key / already-exists message). */
    static boolean isDuplicateResponse(int httpCode, String message) {
        if (httpCode == 409) return true;
        String lower = message == null ? "" : message.toLowerCase(Locale.US);
        return lower.contains("duplicate key") || lower.contains("already exists") || lower.contains("unique constraint");
    }
}
