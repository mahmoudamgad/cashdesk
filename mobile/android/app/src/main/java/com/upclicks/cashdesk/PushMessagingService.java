package com.upclicks.cashdesk;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class PushMessagingService extends FirebaseMessagingService {
    /** Must match the channel id the server puts on each message. */
    static final String CHANNEL = "cashdesk";

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager m = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (m == null) return;
        m.createNotificationChannel(new NotificationChannel(CHANNEL, c.getString(R.string.app_name), NotificationManager.IMPORTANCE_DEFAULT));
    }

    @Override
    public void onNewToken(String token) {
        PushRegistrar.onNewToken(this, token);
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        // the app is open: Android shows nothing by itself, so show what the message carries
        RemoteMessage.Notification n = message.getNotification();
        String title = n != null && n.getTitle() != null ? n.getTitle() : getString(R.string.app_name);
        String body = n != null && n.getBody() != null ? n.getBody() : message.getData().get("body");
        if (body == null || body.isEmpty()) return;
        if (!PushRegistrar.allowed(this)) return;
        ensureChannel(this);

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, flags);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(tap);
        try {
            NotificationManagerCompat.from(this).notify((int) (System.currentTimeMillis() % 100000), b.build());
        } catch (SecurityException ignored) {
            // the user turned notifications off for the app
        }
    }
}
