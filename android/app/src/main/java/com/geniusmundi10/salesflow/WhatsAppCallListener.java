package com.geniusmundi10.salesflow;

import android.app.Notification;
import android.content.Context;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.List;

/**
 * Reads WhatsApp's "Incoming call" / "Ongoing call" notification (the user turns this on under Notification access).
 * Only WhatsApp call notifications are looked at, and only the title, direction and time are kept, on the phone,
 * for three days: the sync worker uses them to put the number and direction on the recorded call.
 */
public class WhatsAppCallListener extends NotificationListenerService {
    private static final Object LOCK = new Object();

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName();
            if (!WhatsAppCalls.PKG_PERSONAL.equals(pkg) && !WhatsAppCalls.PKG_BUSINESS.equals(pkg)) return;
            Notification n = sbn.getNotification();
            if (n == null || n.extras == null) return;
            CharSequence title = n.extras.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence text = n.extras.getCharSequence(Notification.EXTRA_TEXT);
            String body = text == null ? "" : text.toString();
            if (!Notification.CATEGORY_CALL.equals(n.category) && !WhatsAppCalls.isCallText(body)) return;
            Context context = getApplicationContext();
            synchronized (LOCK) {
                List<WhatsAppCalls.Event> events = WhatsAppCalls.parse(SyncStore.prefs(context).getString("whatsapp_calls", ""));
                WhatsAppCalls.record(events, pkg, System.currentTimeMillis(), title == null ? null : title.toString(), body);
                SyncStore.prefs(context).edit().putString("whatsapp_calls", WhatsAppCalls.serialize(events)).apply();
            }
        } catch (RuntimeException ignored) {
            // An odd notification must never crash the listener; that call just keeps no number.
        }
    }

    static List<WhatsAppCalls.Event> events(Context context) {
        synchronized (LOCK) {
            return WhatsAppCalls.parse(SyncStore.prefs(context).getString("whatsapp_calls", ""));
        }
    }

    static boolean enabled(Context context) {
        return androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.getPackageName());
    }
}
