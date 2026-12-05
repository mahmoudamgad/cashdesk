package com.upclicks.cashdesk;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATIONS = 4101;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        PushRegistrar.attach(this);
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
        // the page may have logged in or out while the app was in the background
        PushRegistrar.refresh(this);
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
