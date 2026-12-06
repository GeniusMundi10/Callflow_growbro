package com.geniusmundi10.salesflow;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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
        String d = value.replaceAll("\\D", "").replaceFirst("^0+", "");
        if (d.length() > 10 && d.startsWith("91")) d = d.substring(2); // a bare 10-digit mobile may itself start with 91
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

    // ---- file-name parsing (native recorder, WhatsApp helper, anything else) ------------------------------------

    private static final Pattern WA_TIME = Pattern.compile("(?<!\\d)(20\\d{6})_(\\d{6})(?:\\.\\d+)?([+-]\\d{4})?(?!\\d)");
    private static final Pattern NATIVE_TIME = Pattern.compile("(?<!\\d)(\\d{6})_(\\d{6})(?!\\d)");
    private static final Pattern NUMBER = Pattern.compile("\\+?\\d{10,15}");

    private static long parseTime(String pattern, String text, String zone) {
        try {
            SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.US);
            format.setLenient(false);
            if (zone != null) format.setTimeZone(TimeZone.getTimeZone("GMT" + zone));
            return format.parse(text).getTime();
        } catch (Exception e) {
            return -1;
        }
    }

    /** Call time written in the file name (WhatsApp helper: yyyyMMdd_HHmmss.SSS+ZZZZ, native recorder: yyMMdd_HHmmss), or -1. */
    static long nameTimeMs(String filename) {
        if (filename == null) return -1;
        Matcher wa = WA_TIME.matcher(filename);
        if (wa.find()) {
            long t = parseTime("yyyyMMdd HHmmss", wa.group(1) + " " + wa.group(2), wa.group(3));
            if (t > 0) return t;
        }
        Matcher nat = NATIVE_TIME.matcher(filename);
        if (nat.find()) {
            long t = parseTime("yyMMdd HHmmss", nat.group(1) + " " + nat.group(2), null);
            if (t > 0) return t;
        }
        return -1;
    }

    /** The file's own call time when its name has one (a helper app may copy files later), else its modified time. */
    static long effectiveTimeMs(RecordingFile file) {
        long t = nameTimeMs(file.name);
        return t > 0 ? t : file.modifiedMs;
    }

    /** "whatsappbusiness", "whatsapp", "phone" (native recorder) or "other". One token, no underscore, so the stored name keeps its 5 parts. */
    static String source(String filename) {
        String lower = filename == null ? "" : filename.toLowerCase(Locale.US);
        if (lower.contains("whatsappbusiness") || lower.contains("whatsapp business") || lower.contains("w4b")) return "whatsappbusiness";
        if (lower.contains("whatsapp")) return "whatsapp";
        if (lower.startsWith("call recording") || lower.startsWith("call_")) return "phone";
        return "other";
    }

    /** Last 10 digits of a phone number written in the file name, or "" (saved contacts have a name there instead). */
    static String numberFromName(String filename) {
        if (filename == null) return "";
        String rest = WA_TIME.matcher(filename).replaceAll("_");
        rest = NATIVE_TIME.matcher(rest).replaceAll("_");
        Matcher number = NUMBER.matcher(rest);
        String found = "";
        while (number.find()) found = number.group();
        return digits(found);
    }

    private static final Pattern VOIP_CONTACT = Pattern.compile("_voip-[^_]+_[^_]+_[^_]+_(.+?)(?:\\.[A-Za-z0-9]+)?$");

    /** Contact name the WhatsApp recorder appends (`..._voip-WhatsApp_unknown_unknown_Abhishek.ogg`), or null. */
    static String contactFromName(String filename) {
        if (filename == null) return null;
        Matcher m = VOIP_CONTACT.matcher(filename);
        if (!m.find()) return null;
        String name = m.group(1).trim();
        return name.isEmpty() ? null : name;
    }

    /** Same contact ignoring case, spacing and Unicode form: WhatsApp shows the name as saved, the address book may differ in these. */
    /** The phone number inside a WhatsApp contact id ("919876543210@s.whatsapp.net"); "" for groups, "@lid" ids and anything else. */
    static String numberFromWhatsAppJid(String jid) {
        if (jid == null) return "";
        int at = jid.indexOf('@');
        if (at <= 0 || !jid.substring(at).equalsIgnoreCase("@s.whatsapp.net")) return "";
        return digits(jid.substring(0, at));
    }

    static boolean sameContactName(String a, String b) {
        String x = normalizeName(a);
        return !x.isEmpty() && x.equals(normalizeName(b));
    }

    static String normalizeName(String value) {
        if (value == null) return "";
        return java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKC).toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
    }

    /**
     * The number to use for a contact's saved numbers, or "" when it would be a guess. The same number in two formats counts
     * once; with several different numbers a single mobile wins (WhatsApp runs on the mobile, not the landline).
     */
    static String pickContactNumber(List<String> saved) {
        Set<String> all = new LinkedHashSet<>();
        for (String raw : saved) {
            String number = digits(raw);
            if (!number.isEmpty()) all.add(number);
        }
        if (all.size() == 1) return all.iterator().next();
        String mobile = "";
        for (String number : all) {
            if (!number.matches("[6-9]\\d{9}")) continue;
            if (!mobile.isEmpty()) return ""; // two mobiles: no way to tell which one is on WhatsApp
            mobile = number;
        }
        return mobile;
    }

    /** One name for every recording: yyyyMMdd_HHmmss_&lt;source&gt;_&lt;in|out|unknown&gt;_&lt;number|unknown&gt;.&lt;ext&gt; */
    static String canonicalName(long startedMs, String originalName, String direction, String remoteNumber) {
        String number = digits(remoteNumber);
        if (number.isEmpty()) number = numberFromName(originalName);
        String dir = "incoming".equals(direction) ? "in" : "outgoing".equals(direction) ? "out" : "unknown";
        String ext = "m4a";
        if (originalName != null) {
            int dot = originalName.lastIndexOf('.');
            if (dot >= 0 && dot < originalName.length() - 1) ext = originalName.substring(dot + 1).toLowerCase(Locale.US);
        }
        String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date(startedMs));
        return stamp + "_" + source(originalName) + "_" + dir + "_" + (number.isEmpty() ? "unknown" : number) + "." + ext;
    }

    private static int score(long callMs, String remoteNumber, RecordingFile file) {
        return (timeMatches(callMs, effectiveTimeMs(file)) ? 2 : 0) + (nameMatches(remoteNumber, file.name) ? 1 : 0);
    }

    /** Best unused recording for a call, or null. */
    static RecordingFile choose(long callMs, String remoteNumber, List<RecordingFile> files, Set<String> used) {
        RecordingFile best = null;
        int bestScore = 0;
        for (RecordingFile file : files) {
            if (used.contains(file.uri)) continue;
            int s = score(callMs, remoteNumber, file);
            if (s == 0) continue;
            if (best == null || s > bestScore || (s == bestScore && Math.abs(effectiveTimeMs(file) - callMs) < Math.abs(effectiveTimeMs(best) - callMs))) {
                best = file;
                bestScore = s;
            }
        }
        return best;
    }
}
