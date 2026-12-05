package com.upclicks.cashdesk;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.CookieManager;
import android.webkit.WebView;

import androidx.core.content.ContextCompat;

import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Registers this phone's FCM token with the shop server.
 *
 * The app is a shell around the live site, so the logged-in identity lives in the page (localStorage "cd_token").
 * The token is posted to /api/push/token with that session as a Bearer token, which is how the server knows which
 * user and shop the device belongs to. Nothing is invented here: no session, no registration.
 */
final class PushRegistrar {
    private static final String TAG = "CashdeskPush";
    private static final String PREFS = "cashdesk_push";
    private static final String K_JWT = "jwt";     // last session seen in the page
    private static final String K_TOKEN = "token"; // last FCM token FCM handed us
    private static final String K_DONE = "done";   // "token|jwt" of the last successful registration
    // keep in step with server.url in mobile/capacitor.config.json; the live page URL wins when it is known
    private static final String FALLBACK_BASE = "https://cash.173.249.40.135.sslip.io";

    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean BUSY = new AtomicBoolean(false);
    private static volatile WebView web;
    private static volatile Context appCtx;
    private static volatile boolean ifaceAdded;
    private static volatile WeakReference<MainActivity> act = new WeakReference<>(null);

    private PushRegistrar() {}

    static void attach(MainActivity activity) {
        act = new WeakReference<>(activity);
        appCtx = activity.getApplicationContext();
        try {
            if (activity.getBridge() != null) web = activity.getBridge().getWebView();
        } catch (Exception e) {
            Log.w(TAG, "no webview yet: " + e.getMessage());
        }
        if (web == null) beacon(activity.getApplicationContext(), "attach_no_webview");
    }

    /** Unconditional line at app start, so the log can tell "not running" apart from "running and bailing". */
    static void bootBeacon(Context c) {
        beacon(c, "boot_v" + BuildConfig.VERSION_NAME + "_sdk" + Build.VERSION.SDK_INT);
    }

    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT < 33
            || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    /** Called on start, on resume, when the permission answer comes back, and when FCM hands over a new token. */
    static void refresh(Context context) {
        final Context c = context.getApplicationContext();
        if (!allowed(c)) { beacon(c, "no_permission"); return; }
        if (!BUSY.compareAndSet(false, true)) return;
        IO.execute(() -> {
            try {
                run(c);
            } catch (Exception e) {
                Log.w(TAG, "refresh failed: " + e.getMessage());
                beacon(c, "refresh_exception_" + e.getClass().getSimpleName() + ": " + String.valueOf(e.getMessage()));
            } finally {
                BUSY.set(false);
            }
        });
    }

    private static void run(Context c) {
        beacon(c, "run_entered");
        SharedPreferences p = prefs(c);
        String fromPage = pageJwt();

        // the page says there is no session: this phone must stop receiving that shop's notifications
        if (fromPage != null && fromPage.isEmpty()) {
            String ck = cookieJwt();
            if (ck != null && !ck.isEmpty()) { fromPage = ck; beacon(c, "cookie_session"); }
        }
        String storedJwt = p.getString(K_JWT, null);
        if (fromPage != null && fromPage.isEmpty() && storedJwt == null) {
            // neither the page nor the shell knows a session: nothing to register
            int empty = p.getInt("empty_reads", 0) + 1;
            p.edit().putInt("empty_reads", empty).apply();
            beacon(c, "page_no_session_" + empty);
            return;
        }

        // the page wins when it can tell us; otherwise the session the page handed over the bridge
        String jwt = fromPage != null && !fromPage.isEmpty() ? fromPage : storedJwt;
        if (jwt == null) { beacon(c, web == null ? "no_webview_no_session" : "no_session"); return; }
        if (fromPage != null && !fromPage.isEmpty()) p.edit().putString(K_JWT, jwt).putInt("empty_reads", 0).apply();

        String token = token(c);
        if (token == null) { beacon(c, "no_fcm_token"); return; }
        p.edit().putString(K_TOKEN, token).apply();

        String done = token + "|" + jwt;
        if (done.equals(p.getString(K_DONE, null))) return; // already registered for this session and token

        if (post(c, "/api/push/token", jwt, body(token))) {
            p.edit().putString(K_DONE, done).apply();
            Log.i(TAG, "token registered for this session");
        }
    }

    /** FCM rotated the token: store it and register it with the session we already know. */
    static void onNewToken(Context context, String token) {
        Context c = context.getApplicationContext();
        prefs(c).edit().putString(K_TOKEN, token).remove(K_DONE).apply();
        refresh(c);
    }

    private static void beacon(Context c, String reason) {
        try {
            SharedPreferences p = prefs(c);
            String last = p.getString("last_reason", null);
            if (reason.equals(last)) return;
            p.edit().putString("last_reason", reason).apply();
            java.net.HttpURLConnection con = (java.net.HttpURLConnection) new java.net.URL(FALLBACK_BASE + "/api/push/debug").openConnection();
            con.setRequestMethod("POST");
            con.setConnectTimeout(8000);
            con.setReadTimeout(8000);
            con.setDoOutput(true);
            con.setRequestProperty("content-type", "application/json");
            JSONObject b = new JSONObject();
            b.put("reason", reason);
            b.put("app_version", BuildConfig.VERSION_NAME);
            b.put("device", (Build.MANUFACTURER + " " + Build.MODEL).trim());
            con.getOutputStream().write(b.toString().getBytes("UTF-8"));
            con.getResponseCode();
        } catch (Exception ignored) {
        }
    }

    private static JSONObject body(String token) {
        JSONObject b = new JSONObject();
        try {
            b.put("token", token);
            b.put("platform", "android");
            b.put("app_version", BuildConfig.VERSION_NAME);
            b.put("device", (Build.MANUFACTURER + " " + Build.MODEL).trim());
        } catch (Exception ignored) {
        }
        return b;
    }

    private static String token(Context c) {
        try {
            String t = Tasks.await(FirebaseMessaging.getInstance().getToken(), 20, TimeUnit.SECONDS);
            return t == null || t.isEmpty() ? null : t;
        } catch (Exception e) {
            // no FirebaseApp (google-services.json missing), no Play services, or no network: nothing to register
            Log.w(TAG, "no FCM token: " + e.getMessage());
            return null;
        }
    }

    /** The page's session token. null means the page has not loaded yet, "" means the page has no session. */
    /** The WebView of the activity that is live now; the one captured in attach() can be a dead instance. */
    /** The page tells us its session directly: reading localStorage from native returned null on this device. */
    public static class SessionBridge {
        @JavascriptInterface
        public void onSession(String jwt) {
            Context c = appCtx;
            if (c == null || jwt == null) return;
            beacon(c, jwt.isEmpty() ? "bridge_logout" : "bridge_session");
            SharedPreferences p = prefs(c);
            if (jwt.isEmpty()) {
                p.edit().remove(K_JWT).remove(K_DONE).apply();
            } else {
                p.edit().putString(K_JWT, jwt).putInt("empty_reads", 0).apply();
            }
            refresh(c);
        }
    }

    private static WebView currentWeb() {
        MainActivity a = act.get();
        if (a != null) {
            try {
                if (a.getBridge() != null && a.getBridge().getWebView() != null) {
                    web = a.getBridge().getWebView();
                }
            } catch (Exception ignored) {
            }
        }
        WebView w = web;
        if (w != null && !ifaceAdded) {
            try {
                w.addJavascriptInterface(new SessionBridge(), "CashdeskPush");
                ifaceAdded = true;
            } catch (Exception ignored) {
            }
        }
        return w;
    }

    /** The page also leaves its session in a cookie, which native can read without touching the WebView. */
    private static String cookieJwt() {
        try {
            String all = CookieManager.getInstance().getCookie(baseUrl());
            if (all == null) return null;
            for (String part : all.split(";")) {
                String kv = part.trim();
                if (kv.startsWith("cd_push_session=")) {
                    String v = kv.substring("cd_push_session=".length()).trim();
                    return v.isEmpty() ? "" : v;
                }
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String pageJwt() {
        WebView w = currentWeb();
        if (w == null) return null;
        final Object[] out = new Object[1];
        final CountDownLatch latch = new CountDownLatch(1);
        w.post(() -> {
            try {
                w.evaluateJavascript("localStorage.getItem('cd_token')", v -> {
                    out[0] = v;
                    latch.countDown();
                });
            } catch (Exception e) {
                latch.countDown();
            }
        });
        try {
            if (!latch.await(5, TimeUnit.SECONDS)) return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
        Object v = out[0];
        if (v == null) return null; // page not ready
        String s = String.valueOf(v).trim();
        if (s.isEmpty() || s.equals("null") || s.equals("\"\"")) return "";
        if (s.length() > 1 && s.charAt(0) == '"' && s.charAt(s.length() - 1) == '"') s = s.substring(1, s.length() - 1);
        return s;
    }

    private static String baseUrl() {
        WebView w = web;
        String u = w == null ? null : w.getUrl();
        if (u != null && u.startsWith("http")) {
            try {
                URI uri = URI.create(u);
                if (uri.getScheme() != null && uri.getAuthority() != null) return uri.getScheme() + "://" + uri.getAuthority();
            } catch (Exception ignored) {
            }
        }
        return FALLBACK_BASE;
    }

    private static boolean post(Context c, String path, String jwt, JSONObject body) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(baseUrl() + path).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setDoOutput(true);
            conn.setRequestProperty("content-type", "application/json");
            conn.setRequestProperty("authorization", "Bearer " + jwt);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) return true;
            // 401 means the session has expired: the next login or resume registers again
            Log.w(TAG, path + " answered HTTP " + code);
            return false;
        } catch (Exception e) {
            Log.w(TAG, path + " failed: " + e.getMessage());
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
