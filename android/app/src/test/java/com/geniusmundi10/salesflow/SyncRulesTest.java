package com.geniusmundi10.salesflow;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SyncRulesTest {
    private static final long DAY = 24L * 60 * 60 * 1000;
    private static final long LOOKBACK = 3 * DAY;
    private static final long OVERLAP = 20L * 60 * 1000;

    @Test
    public void floorStopsTheCompanyPhoneRewindFromReachingThePreviousAgentsCalls() {
        long now = 10 * DAY;
        long floor = now - 5 * 60_000L; // the new agent signed in 5 minutes ago
        // last_sync_ms = 0 is what savePolicy writes when "company phone" turns on: it used to mean "read 3 days back".
        assertEquals(floor, SyncRules.since(0, now, LOOKBACK, OVERLAP, floor));
        // The 20-minute overlap may not reach before the sign-in either.
        assertEquals(floor, SyncRules.since(now - 60_000L, now, LOOKBACK, OVERLAP, floor));
    }

    @Test
    public void noFloorKeepsTheNormalWindow() {
        long now = 10 * DAY;
        assertEquals(now - LOOKBACK, SyncRules.since(0, now, LOOKBACK, OVERLAP, 0));
        assertEquals(now - 60_000L - OVERLAP, SyncRules.since(now - 60_000L, now, LOOKBACK, OVERLAP, 0));
    }

    @Test
    public void firstSignInOnAFreshInstallStartsAtTheSignInMomentNotThreeDaysBack() {
        assertTrue(SyncRules.startsFreshWindow("", "agent-a"));
        assertTrue(SyncRules.startsFreshWindow(null, "agent-a"));
    }

    @Test
    public void anotherAgentStartsFreshButTheSameAgentKeepsTheirWindow() {
        assertTrue(SyncRules.startsFreshWindow("agent-a", "agent-b"));
        assertFalse(SyncRules.startsFreshWindow("agent-a", "agent-a"));
    }

    @Test
    public void ledgerKeysDoNotDependOnTheAgentAndIgnoreNumberFormatting() {
        assertEquals(SyncRules.callKey(1_700_000_123_456L, "+91 98765 43210"), SyncRules.callKey(1_700_000_123_999L, "09876543210"));
        assertNotEquals(SyncRules.callKey(1_700_000_123_456L, "9876543210"), SyncRules.callKey(1_700_000_125_000L, "9876543210"));
        assertEquals("f:4096:1700000123", SyncRules.fileKey(4096, 1_700_000_123_456L));
    }

    @Test
    public void duplicateResponsesAreDoneNotFailed() {
        assertTrue(SyncRules.isDuplicateResponse(409, ""));
        assertTrue(SyncRules.isDuplicateResponse(400, "duplicate key value violates unique constraint \"call_recordings_pkey\""));
        assertTrue(SyncRules.isDuplicateResponse(400, "The resource already exists"));
        assertFalse(SyncRules.isDuplicateResponse(400, "external_id is required."));
        assertFalse(SyncRules.isDuplicateResponse(500, null));
    }
}
