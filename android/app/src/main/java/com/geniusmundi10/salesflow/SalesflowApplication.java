package com.geniusmundi10.salesflow;

import android.app.Application;
import com.baba.callvault.RecorderBootstrap;
import com.baba.callvault.RecorderSetup;

/** Process start: the WhatsApp recorder must be re-armed here too, because boot/keep-alive services start without MainActivity. */
public class SalesflowApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        if (RecorderSetup.isSupported()) RecorderBootstrap.INSTANCE.init(this);
    }
}
