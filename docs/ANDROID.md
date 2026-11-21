# Building the Android APK

## Toolchain (what this was built with)
JDK 21 · Android SDK platform 36 + build-tools 36 · Gradle 8.14 (wrapper) · Capacitor 8 · minSdk 24 (Android 7.0), targetSdk 36.

```bash
npm install
cd apps/mobile
VITE_API_URL=https://api.yourdomain npx vite build    # VITE_API_URL optional: users can also set the server under "Advanced" on the sign-in screen
npx cap sync android
node scripts/gen-icons.cjs                            # only if the brand mark changes (needs Playwright/Chromium)
cd android && ./gradlew assembleDebug                 # → app/build/outputs/apk/debug/app-debug.apk
```

## Release signing (do this once, on YOUR machine, keep the key forever)
The pipeline is verified (`assembleRelease` builds); it produces an unsigned APK until you provide your key. The APK shipped from the first build is **debug-signed**: fine for testing on your own phones, but not for distribution to customers (the Android debug key is public, so anyone could sign a lookalike update).
Android only updates an installed app when the new APK is signed with the **same key**. Losing the key means customers must uninstall and lose local data.

```bash
keytool -genkeypair -v -keystore smartmanager-release.jks -alias smartmanager -keyalg RSA -keysize 4096 -validity 10000
export SM_KEYSTORE=$PWD/smartmanager-release.jks SM_KEYSTORE_PASSWORD=… SM_KEY_ALIAS=smartmanager SM_KEY_PASSWORD=…
cd apps/mobile/android && ./gradlew assembleRelease   # → app/build/outputs/apk/release/app-release.apk
```
Never commit the keystore or its passwords (`*.jks`, `*.keystore` are git-ignored). Back it up offline in two places.

## Network notes for sandboxed/CI builds
Maven Central can answer HTTP 429 to shared proxies. Re-running usually succeeds; otherwise use a Maven Central mirror via a Gradle init script you control.

## Installing
Sideload: copy the APK to the phone, allow "install unknown apps" for your file manager, open it. Or `adb install -r app-release.apk`.
The app never stores your business data in the APK; it needs the Worker API deployed (see `DEPLOYMENT.md`).

## Not verified here
No emulator/device was available in the build environment: the APK is built and structurally checked (`aapt2 dump badging`, signature verified with `apksigner`), but **has not been launched on a phone**. Test the first install on a real device before distributing.
