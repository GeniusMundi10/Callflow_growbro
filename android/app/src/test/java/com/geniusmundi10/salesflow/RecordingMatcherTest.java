package com.geniusmundi10.salesflow;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import org.junit.Test;

public class RecordingMatcherTest {
    @Test
    public void whatsAppJidGivesThePhoneNumberOnly() {
        assertEquals("9876543210", RecordingMatcher.numberFromWhatsAppJid("919876543210@s.whatsapp.net"));
        assertEquals("9876543210", RecordingMatcher.numberFromWhatsAppJid("+91 98765 43210@S.WhatsApp.net"));
        assertEquals("", RecordingMatcher.numberFromWhatsAppJid("120363025@g.us"));
        assertEquals("", RecordingMatcher.numberFromWhatsAppJid("123456789012345@lid"));
        assertEquals("", RecordingMatcher.numberFromWhatsAppJid(null));
        assertEquals("", RecordingMatcher.numberFromWhatsAppJid("919876543210"));
    }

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

    private static final String SAVED = "Call recording Md Rumman Alam_261014_194931.m4a";
    private static final String UNSAVED = "Call recording 9304780181_261014_005340.m4a";
    private static final String WHATSAPP = "20261016_130900.282+0530_voip-WhatsApp_unknown_9304780181.ogg";
    private static final String WHATSAPP_BUSINESS = "20261016_130900.282+0530_voip-WhatsAppBusiness_unknown_9304780181_Lali ji.ogg";
    private static final String WHATSAPP_OLD = "20261016_130900.282+0530_voip-WhatsApp Business_+919304780181.ogg"; // names written before the naming change

    @Test
    public void parsesTimeNumberAndSourceFromEveryKnownName() {
        assertEquals(java.time.OffsetDateTime.parse("2026-10-16T13:09:00+05:30").toInstant().toEpochMilli(), RecordingMatcher.nameTimeMs(WHATSAPP));
        assertTrue(RecordingMatcher.nameTimeMs(SAVED) > 0);
        assertTrue(RecordingMatcher.nameTimeMs(UNSAVED) > 0);
        assertEquals(-1, RecordingMatcher.nameTimeMs("voice.m4a"));
        assertEquals("", RecordingMatcher.numberFromName(SAVED));
        assertEquals("9304780181", RecordingMatcher.numberFromName(UNSAVED));
        assertEquals("9304780181", RecordingMatcher.numberFromName(WHATSAPP));
        assertEquals("phone", RecordingMatcher.source(SAVED));
        assertEquals("phone", RecordingMatcher.source(UNSAVED));
        assertEquals("whatsapp", RecordingMatcher.source(WHATSAPP));
        assertEquals("whatsappbusiness", RecordingMatcher.source(WHATSAPP_BUSINESS));
        assertEquals("whatsappbusiness", RecordingMatcher.source(WHATSAPP_OLD));
        assertEquals("9304780181", RecordingMatcher.numberFromName(WHATSAPP_BUSINESS));
        assertEquals("9304780181", RecordingMatcher.numberFromName(WHATSAPP_OLD));
        assertEquals("other", RecordingMatcher.source("voice.m4a"));
    }

    @Test
    public void contactNameComesFromTheWhatsAppRecorderName() {
        assertEquals("Abhishek Kumar", RecordingMatcher.contactFromName("20261023_100726_voip-WhatsApp_unknown_unknown_Abhishek Kumar.ogg"));
        assertEquals(null, RecordingMatcher.contactFromName("20261023_100726_voip-WhatsApp_unknown_unknown.ogg"));
        assertEquals(null, RecordingMatcher.contactFromName("20261023_100726_voip-WhatsApp_unknown_9304780181.ogg"));
        assertEquals(null, RecordingMatcher.contactFromName("Call recording Abhishek_261016_130900.m4a"));
    }

    @Test
    public void canonicalNameIsTheSameShapeForEverySource() {
        long t = java.time.OffsetDateTime.parse("2026-10-16T13:09:00+05:30").toInstant().toEpochMilli();
        String stamp = new java.text.SimpleDateFormat("yyyyMMdd_HHmmss", java.util.Locale.US).format(new java.util.Date(t));
        assertEquals(stamp + "_whatsapp_unknown_9304780181.ogg", RecordingMatcher.canonicalName(t, WHATSAPP, "unknown", null));
        assertEquals(stamp + "_whatsappbusiness_unknown_9304780181.ogg", RecordingMatcher.canonicalName(t, WHATSAPP_BUSINESS, "unknown", null));
        assertEquals(stamp + "_phone_out_9304780181.m4a", RecordingMatcher.canonicalName(t, SAVED, "outgoing", "+91 93047 80181"));
        assertEquals(stamp + "_phone_in_9304780181.m4a", RecordingMatcher.canonicalName(t, UNSAVED, "incoming", null));
        assertEquals(stamp + "_other_unknown_unknown.m4a", RecordingMatcher.canonicalName(t, "voice.m4a", "unknown", null));
    }

    @Test
    public void matchesByTimeInTheNameNotTheCopyTime() {
        long call = java.time.OffsetDateTime.parse("2026-10-16T13:09:00+05:30").toInstant().toEpochMilli();
        List<RecordingMatcher.RecordingFile> files = new ArrayList<>();
        files.add(file("wa", WHATSAPP, call + 5 * 60 * 60_000L)); // helper copied it hours later
        assertEquals("wa", RecordingMatcher.choose(call, "+919304780181", files, new HashSet<>()).uri);
    }

    @Test
    public void digitsKeepABareMobileThatStartsWith91() {
        assertEquals("9188776655", RecordingMatcher.digits("9188776655"));
        assertEquals("9188776655", RecordingMatcher.digits("+91 91887 76655"));
    }

    @Test
    public void contactNamesMatchIgnoringCaseSpacingAndUnicodeForm() {
        assertTrue(RecordingMatcher.sameContactName("Prachi Bist ELT", "prachi  bist elt "));
        assertTrue(RecordingMatcher.sameContactName("Caf\u00e9 Sales", "Cafe\u0301 Sales"));
        assertFalse(RecordingMatcher.sameContactName("Prachi Bist", "Prachi Bist ELT"));
        assertFalse(RecordingMatcher.sameContactName("", ""));
        assertFalse(RecordingMatcher.sameContactName(null, "Mom"));
    }

    @Test
    public void contactNumberIsChosenOnlyWhenItIsNotAGuess() {
        assertEquals("9891583022", RecordingMatcher.pickContactNumber(Arrays.asList("+91 98915 83022")));
        assertEquals("9891583022", RecordingMatcher.pickContactNumber(Arrays.asList("+919891583022", "098915 83022"))); // one number, two formats
        assertEquals("9891583022", RecordingMatcher.pickContactNumber(Arrays.asList("011 2345 6789", "+91 98915 83022"))); // landline + mobile: WhatsApp is the mobile
        assertEquals("", RecordingMatcher.pickContactNumber(Arrays.asList("+91 98915 83022", "+91 98115 00264"))); // two mobiles: a guess
        assertEquals("", RecordingMatcher.pickContactNumber(new ArrayList<>()));
    }

    @Test
    public void ignoresFilesOutsideTheWindowWithNoNumberMatch() {
        long call = 1_000_000_000L;
        List<RecordingMatcher.RecordingFile> files = new ArrayList<>();
        files.add(file("old", "x.m4a", call - 60 * 60_000L));
        assertNull(RecordingMatcher.choose(call, "+919876543210", files, new HashSet<>()));
    }
}
