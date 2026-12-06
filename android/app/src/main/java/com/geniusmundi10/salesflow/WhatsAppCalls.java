package com.geniusmundi10.salesflow;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * What WhatsApp's own call notification says about a call: who it is (a contact name, or the full number for someone
 * who is not in the phone's contacts) and whether it rang in or out. The recorder helper writes neither the number of a
 * saved contact nor the direction, so the call notification is the only place to get them. Plain Java so it is unit-tested.
 */
final class WhatsAppCalls {
    /** One call as seen in the notification shade. direction is "incoming", "outgoing" or null (not seen yet). */
    static final class Event {
        final String pkg; final long startMs; long endMs; String title; String direction;
        Event(String pkg, long startMs, String title, String direction) { this.pkg = pkg; this.startMs = startMs; this.endMs = startMs; this.title = title; this.direction = direction; }
    }

    static final String PKG_PERSONAL = "com.whatsapp";
    static final String PKG_BUSINESS = "com.whatsapp.w4b";
    private static final long SAME_CALL_GAP_MS = 45_000;      // a call's notification is refreshed at least this often
    private static final long MATCH_SLACK_MS = 60_000;         // recording start vs. notification times
    private static final long KEEP_MS = 3L * 24 * 60 * 60 * 1000;
    private static final int MAX_EVENTS = 60;

    private static final Pattern CALL_TEXT = Pattern.compile("(?i)\\b(incoming|ongoing|outgoing)\\b.*\\bcall\\b|^(calling|ringing)\\b.*");
    private static final Pattern GENERIC_TITLE = Pattern.compile("(?i)^(whatsapp( business)?|(incoming|ongoing|outgoing)( voice| video)? call|calling\\.*|ringing\\.*)$");
    private static final Pattern PHONE_LIKE = Pattern.compile("^[+\\d][\\d\\s\\-().]*$");

    private WhatsAppCalls() {}

    /** True when the notification text says it is a call (the caller also accepts Notification.CATEGORY_CALL). */
    static boolean isCallText(String text) {
        return text != null && CALL_TEXT.matcher(text.trim()).find();
    }

    /** "incoming" / "outgoing" from the notification text, or null (an "Ongoing call" says nothing about who rang first). */
    static String directionOf(String text) {
        if (text == null) return null;
        String lower = text.toLowerCase(Locale.US);
        if (lower.contains("incoming")) return "incoming";
        if (lower.contains("outgoing") || lower.startsWith("calling") || lower.startsWith("ringing")) return "outgoing";
        return null;
    }

    /** The contact name or number, or null when the title is only WhatsApp's own label. */
    static String cleanTitle(String title) {
        if (title == null) return null;
        String t = title.replace('\t', ' ').replace('\n', ' ').trim();
        return t.isEmpty() || GENERIC_TITLE.matcher(t).matches() ? null : t;
    }

    /** Digits of a title that is a phone number (an unsaved contact), else "" (a name). */
    static String numberOf(String title) {
        if (title == null) return "";
        String t = title.trim();
        String digits = t.replaceAll("\\D", "");
        return digits.length() >= 7 && digits.length() <= 15 && PHONE_LIKE.matcher(t).matches() ? digits : "";
    }

    /** Records one notification. Notifications within SAME_CALL_GAP_MS of each other for one app are the same call. */
    static void record(List<Event> events, String pkg, long nowMs, String title, String text) {
        String direction = directionOf(text);
        String name = cleanTitle(title);
        for (int i = events.size() - 1; i >= 0; i--) {
            Event e = events.get(i);
            if (!e.pkg.equals(pkg) || nowMs - e.endMs > SAME_CALL_GAP_MS) continue;
            e.endMs = Math.max(e.endMs, nowMs);
            if (e.title == null) e.title = name;
            if (e.direction == null) e.direction = direction; // the first state wins: "Incoming" then "Ongoing" stays incoming
            return;
        }
        events.add(new Event(pkg, nowMs, name, direction));
        events.removeIf(e -> nowMs - e.endMs > KEEP_MS);
        while (events.size() > MAX_EVENTS) events.remove(0);
    }

    /** The call a WhatsApp recording belongs to: same app, recording start inside the call (plus slack); closest wins. */
    static Event match(List<Event> events, long recordingStartMs, String recordingName) {
        String pkg = recordingName != null && recordingName.toLowerCase(Locale.US).contains("business") ? PKG_BUSINESS : PKG_PERSONAL;
        Event best = null; long bestGap = Long.MAX_VALUE;
        for (Event e : events) {
            if (!e.pkg.equals(pkg) || (e.title == null && e.direction == null)) continue;
            long gap = recordingStartMs < e.startMs ? e.startMs - recordingStartMs : Math.max(0, recordingStartMs - e.endMs);
            if (gap <= MATCH_SLACK_MS && gap < bestGap) { best = e; bestGap = gap; }
        }
        return best;
    }

    // ---- storage: one event per line, tab separated (names never contain tabs/newlines, see cleanTitle) -------------

    static String serialize(List<Event> events) {
        StringBuilder out = new StringBuilder();
        for (Event e : events) {
            out.append(e.pkg).append('\t').append(e.startMs).append('\t').append(e.endMs).append('\t')
                .append(e.direction == null ? "" : e.direction).append('\t').append(e.title == null ? "" : e.title).append('\n');
        }
        return out.toString();
    }

    static List<Event> parse(String stored) {
        List<Event> events = new ArrayList<>();
        if (stored == null) return events;
        for (String line : stored.split("\n")) {
            String[] f = line.split("\t", -1);
            if (f.length < 5) continue;
            try {
                Event e = new Event(f[0], Long.parseLong(f[1]), f[4].isEmpty() ? null : f[4], f[3].isEmpty() ? null : f[3]);
                e.endMs = Long.parseLong(f[2]);
                events.add(e);
            } catch (NumberFormatException ignored) {
                // a damaged line only loses that one call's number
            }
        }
        return events;
    }
}
