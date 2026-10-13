package com.geniusmundi10.salesflow;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(MobileCallSyncPlugin.class);
        super.onCreate(savedInstanceState);
        // Make sure the catch-up job exists (it survives reboots, but not an app data clear or reinstall).
        if (SyncStore.isConfigured(this)) SyncScheduler.ensurePeriodic(this);
    }
}
