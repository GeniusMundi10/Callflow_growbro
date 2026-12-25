package ai.growbro.callflow;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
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

    @Test
    public void apiBaseIsThisAppsOwnAddress() {
        String own = SyncStore.DEFAULT_API_BASE;
        assertTrue(own, own.matches("https://[a-z0-9.-]+"));
        assertNotEquals("https://callflow.growbro.ai", own); // GrowBro's own server
    }

    @Test
    public void apiBaseAllowlistOnlyAcceptsOurHost() {
        String d = SyncStore.DEFAULT_API_BASE;
        assertEquals(d, SyncStore.safeApiBase(d));
        assertEquals(d, SyncStore.safeApiBase(d + "/"));
        assertEquals(d, SyncStore.safeApiBase(d.replace("https://", "http://")));
        assertEquals(d, SyncStore.safeApiBase("https://evil.com"));
        assertEquals(d, SyncStore.safeApiBase(d + ".evil.com"));
        assertEquals(d, SyncStore.safeApiBase(null));
        assertEquals(d, SyncStore.safeApiBase(""));
    }
}
