package com.upclicks.cashdesk;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

/**
 * Push registration is handled by the official @capacitor/push-notifications plugin and driven from
 * the page: it asks for permission, registers, and posts the token to /api/push/token itself.
 * The app only makes sure the channel the server targets exists.
 */
public class MainActivity extends BridgeActivity {
    private static final String CHANNEL = "cashdesk";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureChannel();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "إشعارات دفتر", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("تنبيهات المحل والعمليات");
        nm.createNotificationChannel(ch);
    }
}
