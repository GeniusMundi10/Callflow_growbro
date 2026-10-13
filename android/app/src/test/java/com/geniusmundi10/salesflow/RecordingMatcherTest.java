package com.geniusmundi10.salesflow;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import org.junit.Test;

public class RecordingMatcherTest {
    private static RecordingMatcher.RecordingFile file(String uri, String name, long modifiedMs) {
        return new RecordingMatcher.RecordingFile(uri, name, 1000, modifiedMs, "audio/mp4");
    }

    @Test
    public void digitsIgnoreCountryCodeAndLeadingZeros() {
        assertEquals("9876543210", RecordingMatcher.digits("+91 98765 43210"));
        assertEquals("9876543210", RecordingMatcher.digits("09876543210"));
        assertEquals("", RecordingMatcher.digits(null));
    }

    @Test
    public void nameMatchUsesLastSevenDigits() {
        assertTrue(RecordingMatcher.nameMatches("+919876543210", "Call_6543210_260930_113538.m4a"));
        assertFalse(RecordingMatcher.nameMatches("+919876543210", "Call_1111111.m4a"));
    }

    @Test
    public void picksClosestRecordingAndNeverReusesOne() {
        long call = 1_000_000_000L;
        List<RecordingMatcher.RecordingFile> files = new ArrayList<>();
        files.add(file("far", "a.m4a", call + 10 * 60_000L));
        files.add(file("near", "b.m4a", call + 30_000L));
        HashSet<String> used = new HashSet<>();
        RecordingMatcher.RecordingFile first = RecordingMatcher.choose(call, "+919876543210", files, used);
        assertEquals("near", first.uri);
        used.add(first.uri);
        assertEquals("far", RecordingMatcher.choose(call, "+919876543210", files, used).uri);
        used.add("far");
        assertNull(RecordingMatcher.choose(call, "+919876543210", files, used));
    }

    @Test
    public void ignoresFilesOutsideTheWindowWithNoNumberMatch() {
        long call = 1_000_000_000L;
        List<RecordingMatcher.RecordingFile> files = new ArrayList<>();
        files.add(file("old", "x.m4a", call - 60 * 60_000L));
        assertNull(RecordingMatcher.choose(call, "+919876543210", files, new HashSet<>()));
    }
}
