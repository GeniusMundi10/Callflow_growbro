package com.geniusmundi10.salesflow;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SyncStoreRulesTest {
    @Test
    public void sameAgentIsNotASwitch() {
        assertFalse(SyncStore.agentSwitched("agent-a", "agent-a", true));
    }

    @Test
    public void differentAgentIsASwitch() {
        assertTrue(SyncStore.agentSwitched("agent-a", "agent-b", true));
        assertTrue(SyncStore.agentSwitched("agent-a", "agent-b", false));
    }

    @Test
    public void firstEverLoginIsNotASwitch() {
        assertFalse(SyncStore.agentSwitched("", "agent-a", false));
        assertFalse(SyncStore.agentSwitched(null, "agent-a", false));
    }

    @Test
    public void upgradeWithAnUnknownOwnerCountsAsASwitch() {
        // An older build stored a token without recording whose it is: never assume it belongs to the new login.
        assertTrue(SyncStore.agentSwitched("", "agent-b", true));
    }
}
