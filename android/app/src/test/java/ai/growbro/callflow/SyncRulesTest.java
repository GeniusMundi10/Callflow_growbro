package ai.growbro.callflow;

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
        // last_sync_ms = 0 means "never synced": it used to mean "read 3 days back".
        assertEquals(floor, SyncRules.since(0, now, LOOKBACK, OVERLAP, floor, 0));
        // The 20-minute overlap may not reach before the sign-in either.
        assertEquals(floor, SyncRules.since(now - 60_000L, now, LOOKBACK, OVERLAP, floor, 0));
    }

    @Test
    public void noFloorKeepsTheNormalWindow() {
        long now = 10 * DAY;
        assertEquals(now - LOOKBACK, SyncRules.since(0, now, LOOKBACK, OVERLAP, 0, 0));
        assertEquals(now - 60_000L - OVERLAP, SyncRules.since(now - 60_000L, now, LOOKBACK, OVERLAP, 0, 0));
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

    @Test
    public void heldWindowReachesPastTheNormalLookbackButNotBeforeSignIn() {
        long now = 40 * DAY;
        assertEquals(now - 30 * DAY, SyncRules.since(now - DAY, now, LOOKBACK, OVERLAP, 0, now - 30 * DAY));
        assertEquals(now - 10 * DAY, SyncRules.since(now - DAY, now, LOOKBACK, OVERLAP, now - 10 * DAY, now - 30 * DAY));
    }

    @Test
    public void aHeldWindowIsLetGoOnceItIsWorkedThrough() {
        long now = 40 * DAY, held = now - 30 * DAY, none = Long.MAX_VALUE;
        assertEquals(0, SyncRules.heldAfter(held, 0, now, none, none, LOOKBACK));
        // Never held: the normal look-back covers what waits.
        assertEquals(0, SyncRules.heldAfter(0, 0, now, now - DAY, none, LOOKBACK));
        // More calls than one run takes: held from the last one worked on, or from an earlier one that failed.
        assertEquals(now - 20 * DAY, SyncRules.heldAfter(0, 0, now, none, now - 20 * DAY, LOOKBACK));
        assertEquals(now - 25 * DAY, SyncRules.heldAfter(held, 0, now, now - 25 * DAY, now - 20 * DAY, LOOKBACK));
    }

    @Test
    public void aCallThatKeepsFailingHoldsTheWindowForThreeDaysOnly() {
        long now = 40 * DAY, held = now - 30 * DAY, none = Long.MAX_VALUE;
        assertEquals(held, SyncRules.heldAfter(held, 0, now, held, none, LOOKBACK));
        assertEquals(held, SyncRules.heldAfter(held, now - 2 * DAY, now, held, none, LOOKBACK));
        assertEquals(0, SyncRules.heldAfter(held, now - 4 * DAY, now, held, none, LOOKBACK));
        // Giving up on it doesn't skip the calls nobody has reached yet.
        assertEquals(now - 20 * DAY, SyncRules.heldAfter(held, now - 4 * DAY, now, held, now - 20 * DAY, LOOKBACK));
    }

    @Test
    public void onlyCompanyLinesLeaveThePhoneUnlessEveryCallWasAgreed() {
        java.util.Set<String> lines = java.util.Collections.singleton("1140000647");
        assertTrue(SyncRules.mayUpload("+911140000647", lines, false, 100, 0));
        assertFalse(SyncRules.mayUpload("+918888888888", lines, false, 100, 50));
        assertFalse(SyncRules.mayUpload("", lines, false, 100, 0));
        assertFalse(SyncRules.mayUpload(null, lines, false, 100, 0));
        assertFalse(SyncRules.mayUpload("+918888888888", lines, true, 100, 0));   // not agreed yet
        assertFalse(SyncRules.mayUpload("+918888888888", lines, true, 100, 200)); // made before agreeing
        assertTrue(SyncRules.mayUpload("+918888888888", lines, true, 300, 200));
        assertFalse(SyncRules.mayUpload("+918888888888", java.util.Collections.<String>emptySet(), false, 300, 200));
    }
}
