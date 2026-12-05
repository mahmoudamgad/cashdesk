# Android app

## What it is

A Capacitor 6 shell that opens the live site. There is no copy of the app inside the APK: `server.url` in `mobile/capacitor.config.json` points at `https://cashdesk-75c5.onrender.com`, and `allowNavigation` allows that host only. Consequences:

- Every web deploy shows up in the installed app immediately; no new APK for a normal change.
- The app needs an internet connection and shows nothing useful offline.
- Anything fixed in `web/` is fixed in the app. Nothing business-related should ever be written in `mobile/`.

`mobile/www/index.html` is a leftover placeholder that redirects to the live URL; it is not used while `server.url` is set.

## Configuration

| Key | Value |
| --- | --- |
| `appId` | `com.upclicks.cashdesk` |
| `appName` | `دفتر الكاش` |
| `webDir` | `www` |
| `server.url` | `https://cash.173.249.40.135.sslip.io` |
| `server.cleartext` | `false` |
| `server.allowNavigation` | `["cash.173.249.40.135.sslip.io"]` |
| `android.backgroundColor` | `#f4f7f5` |

`AndroidManifest.xml` requests `INTERNET` and `POST_NOTIFICATIONS`; there is no SMS, location or storage permission. `MainActivity` extends `BridgeActivity` and adds the push wiring described below.

## Build environment

JDK 17, Android SDK platform 34, build-tools 34. `minSdkVersion 22` (Android 5.1+), `compileSdkVersion 34`, `targetSdkVersion 34`, `versionCode 4`, `versionName "1.3.0"`.

## Building a signed release APK

```bash
cd mobile
npm install
cd android
# keystore.properties must exist next to this project (git-ignored):
#   storeFile=../cashdesk.keystore
#   storePassword=...
#   keyAlias=...
#   keyPassword=...
./gradlew assembleRelease
# output: app/build/outputs/apk/release/app-release.apk
```

`app/build.gradle` reads `keystore.properties` and applies the release signing config only if the file exists. Without it the release build is unsigned and will not install.

**The keystore is the update path.** Android refuses to install an update signed with a different key, so the keystore and its passwords must be kept. They are stored in the owner's vault as `CashDesk Android keystore (base64)`; the file itself and `keystore.properties` are git-ignored and must never be committed. If the keystore is lost, every existing install has to be uninstalled and reinstalled.

## Shipping an update

| Change | What to do |
| --- | --- |
| Web-only change (app UI, backend, fixes) | Nothing. Deploy `web/` and the app picks it up. If a shell file (`app.js`, `style.css`, `index.html`, icons) changed, bump the cache name `V` in `web/public/sw.js` so installed clients drop the old cached shell. |
| The live URL changes | Edit `server.url` and `allowNavigation` in `mobile/capacitor.config.json`, then `npx cap sync android`, rebuild, bump `versionCode`/`versionName`, publish a new APK. |
| A new permission or native plugin | Same as above plus the manifest/plugin change, then rebuild and publish. |

## Distribution

The APK is published as a GitHub release asset, not through Play. The first one is tag `android-v1.0` with `cashdesk.apk` (about 2.9 MB).

The web app also serves the current APK itself, so a shop owner can install it without a GitHub account:

- `GET /app` — public Arabic landing page with the download button and install steps.
- `GET /app/cashdesk.apk` — the file itself, forced as a download.
- The shop panel has a "تطبيق الموبايل (أندرويد)" item in the المزيد menu that points at the same URL. It is part of the signed-in panel, so it is not reachable without logging in.

Both entry points read one file: `web/apk/cashdesk.apk` (constant `APK_FILE` in `web/server.js`). To ship a new build, copy the new `app-release.apk` over that path and redeploy — no code change, same URLs. Keep the bytes identical to the GitHub release asset so the sha256 matches.

Install instructions given to the owner: open the release link in Chrome on the phone, download, tap the file, allow "install from unknown sources" when Android asks, and choose "install anyway" if Play Protect warns about the self-signed certificate.

## Push notifications (FCM)

The app registers each phone with the server so the super admin can send a notification to it.

- **Firebase**: project `upclicks-cashdesk`, Android app `com.upclicks.cashdesk`. `mobile/android/app/google-services.json` is the console's own file and is committed: it holds no secret (it is the client config). The `com.google.gms.google-services` plugin is applied from `app/build.gradle` while that file exists.
- **Permission**: `POST_NOTIFICATIONS` is declared in the manifest and asked for at runtime on Android 13+ (`MainActivity`). A phone registers its token only when notifications are allowed.
- **Token registration**: `PushRegistrar` reads the page's session token (`localStorage.cd_token` in the WebView) and posts the FCM token to `POST /api/push/token` with that session, so the server binds the device to the logged-in user and shop. It runs on start, on resume, when the permission answer arrives, and from `PushMessagingService.onNewToken` on a token refresh. When the page has no session any more it calls `/api/push/token/remove`. The base URL comes from the loaded page, with `https://cash.173.249.40.135.sslip.io` as the fallback during a cold start.
- **Receiving**: `PushMessagingService` shows the notification itself while the app is open (Android shows nothing on its own then) and creates the `cashdesk` channel, which is also the manifest's default channel for notifications shown while the app is closed. Title and body come from the message; the app invents no copy.
- **Server side**: sending needs `FIREBASE_SERVICE_ACCOUNT_JSON` (see the deploy doc). The admin panel's composer and `POST /api/admin/push/send` use it.

## Known limits

- No automatic SMS reading (a web app cannot read the inbox; the paste/share parser in the web app is the substitute).
- Nothing works offline.
- Not on Play Store, so Play Protect shows a warning and updates are manual downloads.
- Real-device behaviour after a long idle period depends on the free Render instance waking up (about 50 s), which the app shows as a banner.
