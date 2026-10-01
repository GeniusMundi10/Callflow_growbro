package com.geniusmundi10.salesflow;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(MobileCallSyncPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
