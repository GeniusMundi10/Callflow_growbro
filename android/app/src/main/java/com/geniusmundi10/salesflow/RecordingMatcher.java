package com.geniusmundi10.salesflow;

import java.util.List;
import java.util.Set;

/** Pure matching logic (no Android classes) so it can be unit tested on the JVM. Mirrors src/lib/mobileCallImport.ts. */
final class RecordingMatcher {
    static final long WINDOW_MS = 15L * 60L * 1000L;

    static final class RecordingFile {
        final String uri;
        final String name;
        final long size;
        final long modifiedMs;
        final String type;

        RecordingFile(String uri, String name, long size, long modifiedMs, String type) {
            this.uri = uri;
            this.name = name == null ? "recording" : name;
            this.size = size;
            this.modifiedMs = modifiedMs;
            this.type = type == null ? "audio/*" : type;
        }
    }

    private RecordingMatcher() {}

    /** Last 10 digits, ignoring leading zeros and the 91 country code. */
    static String digits(String value) {
        if (value == null) return "";
        String d = value.replaceAll("\\D", "").replaceFirst("^0+", "").replaceFirst("^91", "");
        return d.length() > 10 ? d.substring(d.length() - 10) : d;
    }

    static boolean timeMatches(long callMs, long fileMs) {
        return Math.abs(fileMs - callMs) <= WINDOW_MS;
    }

    static boolean nameMatches(String remoteNumber, String filename) {
        String phone = digits(remoteNumber);
        if (phone.isEmpty()) return false;
        String tail = phone.length() > 7 ? phone.substring(phone.length() - 7) : phone;
        // All digits of the file name (the web version truncated them to 10 and could never match Samsung-style names).
        return filename != null && filename.replaceAll("\\D", "").contains(tail);
    }

    private static int score(long callMs, String remoteNumber, RecordingFile file) {
        return (timeMatches(callMs, file.modifiedMs) ? 2 : 0) + (nameMatches(remoteNumber, file.name) ? 1 : 0);
    }

    /** Best unused recording for a call, or null. */
    static RecordingFile choose(long callMs, String remoteNumber, List<RecordingFile> files, Set<String> used) {
        RecordingFile best = null;
        int bestScore = 0;
        for (RecordingFile file : files) {
            if (used.contains(file.uri)) continue;
            int s = score(callMs, remoteNumber, file);
            if (s == 0) continue;
            if (best == null || s > bestScore || (s == bestScore && Math.abs(file.modifiedMs - callMs) < Math.abs(best.modifiedMs - callMs))) {
                best = file;
                bestScore = s;
            }
        }
        return best;
    }
}
