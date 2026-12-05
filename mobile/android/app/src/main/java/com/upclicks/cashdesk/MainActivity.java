package com.upclicks.cashdesk;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATIONS = 4101;
    private static final long POLL_MS = 5000;
    private final Handler poll = new Handler(Looper.getMainLooper());
    private final Runnable pollTask = new Runnable() {
        @Override public void run() {
            PushRegistrar.refresh(MainActivity.this);
            poll.postDelayed(this, POLL_MS);
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        PushRegistrar.attach(this);
        PushRegistrar.bootBeacon(this);
        PushMessagingService.ensureChannel(this);
        askForNotifications();
        // the session lives in the page, which is loaded from the server, so the first attempt is repeated
        // shortly after start instead of waiting for the next app launch
        PushRegistrar.refresh(this);
        if (getBridge() != null && getBridge().getWebView() != null) {
            for (int ms : new int[]{2500, 8000}) {
                getBridge().getWebView().postDelayed(() -> PushRegistrar.refresh(MainActivity.this), ms);
            }
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // the session lives in the page, so an in-page login must register without waiting for a restart
        poll.removeCallbacks(pollTask);
        poll.postDelayed(pollTask, POLL_MS);
        // the page may have logged in or out while the app was in the background
        PushRegistrar.refresh(this);
    }

    @Override
    public void onPause() {
        poll.removeCallbacks(pollTask);
        super.onPause();
    }

    @Override
    public void onDestroy() {
        poll.removeCallbacks(pollTask);
        super.onDestroy();
    }

    private void askForNotifications() {
        if (Build.VERSION.SDK_INT < 33) return; // below Android 13 the permission is granted at install
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        // a phone registers its token only when it is allowed to show the notification
        if (requestCode == NOTIFICATIONS) PushRegistrar.refresh(this);
    }
}
