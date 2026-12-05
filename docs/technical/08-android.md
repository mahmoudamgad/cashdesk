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
| `appId` | `com.mahmoudamgad.cashdesk` |
| `appName` | `دفتر الكاش` |
| `webDir` | `www` |
| `server.url` | `https://cashdesk-75c5.onrender.com` |
| `server.cleartext` | `false` |
| `server.allowNavigation` | `["cashdesk-75c5.onrender.com"]` |
| `android.backgroundColor` | `#f4f7f5` |

`AndroidManifest.xml` requests only `android.permission.INTERNET`; there is no SMS, notification, location or storage permission. `MainActivity` is an empty `BridgeActivity`.

## Build environment

JDK 17, Android SDK platform 34, build-tools 34. `minSdkVersion 22` (Android 5.1+), `compileSdkVersion 34`, `targetSdkVersion 34`, `versionCode 1`, `versionName "1.0"`.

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

Install instructions given to the owner: open the release link in Chrome on the phone, download, tap the file, allow "install from unknown sources" when Android asks, and choose "install anyway" if Play Protect warns about the self-signed certificate.

## Known limits

- No automatic SMS reading (a web app cannot read the inbox; the paste/share parser in the web app is the substitute).
- No push notifications.
- Nothing works offline.
- Not on Play Store, so Play Protect shows a warning and updates are manual downloads.
- Real-device behaviour after a long idle period depends on the free Render instance waking up (about 50 s), which the app shows as a banner.
