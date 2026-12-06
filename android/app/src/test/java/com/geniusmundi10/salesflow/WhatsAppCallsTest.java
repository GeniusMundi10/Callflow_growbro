package com.geniusmundi10.salesflow;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class WhatsAppCallsTest {
    private static final long T = 1_000_000_000_000L;

    @Test
    public void titleIsNumberOrName() {
        assertEquals("919717552533", WhatsAppCalls.numberOf("+91 97175 52533"));
        assertEquals("", WhatsAppCalls.numberOf("Amit Kumar"));
        assertEquals("", WhatsAppCalls.numberOf("Room 12345678 Ops"));
        assertNull(WhatsAppCalls.cleanTitle("WhatsApp Business"));
        assertNull(WhatsAppCalls.cleanTitle("Ongoing voice call"));
        assertEquals("Amit Kumar", WhatsAppCalls.cleanTitle(" Amit Kumar "));
    }

    @Test
    public void directionFromText() {
        assertEquals("incoming", WhatsAppCalls.directionOf("Incoming voice call"));
        assertEquals("outgoing", WhatsAppCalls.directionOf("Calling…"));
        assertEquals("outgoing", WhatsAppCalls.directionOf("Ringing"));
        assertNull(WhatsAppCalls.directionOf("Ongoing voice call"));
    }

    @Test
    public void firstDirectionWinsAndOneCallIsOneEvent() {
        List<WhatsAppCalls.Event> events = new ArrayList<>();
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_PERSONAL, T, "Amit Kumar", "Incoming voice call");
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_PERSONAL, T + 5_000, "Amit Kumar", "Ongoing voice call");
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_PERSONAL, T + 40_000, "Amit Kumar", "Ongoing voice call");
        assertEquals(1, events.size());
        assertEquals("incoming", events.get(0).direction);
        assertEquals(T + 40_000, events.get(0).endMs);
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_PERSONAL, T + 200_000, "Amit Kumar", "Calling…");
        assertEquals(2, events.size());
        assertEquals("outgoing", events.get(1).direction);
    }

    @Test
    public void recordingMatchesItsOwnAppAndCall() {
        List<WhatsAppCalls.Event> events = new ArrayList<>();
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_BUSINESS, T, "+91 97175 52533", "Calling…");
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_BUSINESS, T + 30_000, "+91 97175 52533", "Ongoing voice call");
        assertEquals("+91 97175 52533", WhatsAppCalls.match(events, T + 10_000, "x_voip-WhatsAppBusiness_unknown_unknown.ogg").title);
        assertNull(WhatsAppCalls.match(events, T + 10_000, "x_voip-WhatsApp_unknown_unknown.ogg"));
        assertNull(WhatsAppCalls.match(events, T + 10 * 60_000, "x_voip-WhatsAppBusiness_unknown_unknown.ogg"));
    }

    @Test
    public void storageRoundTrips() {
        List<WhatsAppCalls.Event> events = new ArrayList<>();
        WhatsAppCalls.record(events, WhatsAppCalls.PKG_PERSONAL, T, "Bhawna👸🏻 FSSAI", "Incoming voice call");
        List<WhatsAppCalls.Event> back = WhatsAppCalls.parse(WhatsAppCalls.serialize(events));
        assertEquals(1, back.size());
        assertEquals("Bhawna👸🏻 FSSAI", back.get(0).title);
        assertEquals("incoming", back.get(0).direction);
    }
}
