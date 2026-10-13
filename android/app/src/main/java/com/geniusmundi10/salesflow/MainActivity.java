package com.geniusmundi10.salesflow;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(MobileCallSyncPlugin.class);
        super.onCreate(savedInstanceState);
        // Make sure Android is watching the call log for us (it survives reboots, not a data clear or reinstall).
        if (SyncStore.isConfigured(this)) SyncScheduler.watchCallLog(this);
    }
}
