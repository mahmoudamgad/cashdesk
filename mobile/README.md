# Cashdesk Android app

A Capacitor shell that opens the live web app (`server.url` in `capacitor.config.json`). There is no copy of the app inside the APK, so every web deploy shows up in the app without a new APK. It needs an internet connection and shows nothing useful offline.

Requirements: JDK 17, Android SDK platform 34 and build-tools 34. minSdk 22 (Android 5.1+), targetSdk 34.

Build a signed release APK:

```
cd mobile
npm install
cd android
# create keystore.properties (git-ignored) with: storeFile, storePassword, keyAlias, keyPassword
./gradlew assembleRelease
# output: app/build/outputs/apk/release/app-release.apk
```

Without `keystore.properties` the release build is unsigned and will not install. Keep the keystore safe: updates must be signed with the same key.

If the Render URL changes, edit `server.url` and `allowNavigation` in `capacitor.config.json`, then run `npx cap sync android` and rebuild.
