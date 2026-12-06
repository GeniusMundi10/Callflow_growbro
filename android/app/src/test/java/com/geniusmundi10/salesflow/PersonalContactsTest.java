package com.geniusmundi10.salesflow;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

public class PersonalContactsTest {
    private static Set<String> set(String... values) {
        Set<String> s = new HashSet<>();
        Collections.addAll(s, values);
        return s;
    }

    @Test
    public void emptyListBlocksNothing() {
        assertFalse(SyncRules.isPersonal("+91 98765 43210", "Anyone", set(), set()));
        assertFalse(SyncRules.isPersonal("", "Anyone", set(), set()));
    }

    @Test
    public void numberMatchesWhateverTheFormat() {
        Set<String> digits = set(RecordingMatcher.digits("98765 43210"));
        assertTrue(SyncRules.isPersonal("+919876543210", null, digits, set()));
        assertTrue(SyncRules.isPersonal("09876543210", null, digits, set()));
        assertTrue(SyncRules.isPersonal("98765-43210", "", digits, set()));
        assertFalse(SyncRules.isPersonal("9876543211", null, digits, set()));
    }

    @Test
    public void nameIsUsedOnlyWhenThereIsNoNumber() {
        Set<String> names = set(RecordingMatcher.normalizeName("  Mom  "));
        assertTrue(SyncRules.isPersonal("", "mom", set(), names));
        assertTrue(SyncRules.isPersonal(null, "MOM", set(), names));
        // A customer who shares the name but has a number that is not on the list still syncs.
        assertFalse(SyncRules.isPersonal("9123456780", "Mom", set(RecordingMatcher.digits("9876543210")), names));
        assertFalse(SyncRules.isPersonal("", "", set(), names));
    }
}
