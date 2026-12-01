# Publishing on Google Play

## What is already configured
- Build: Capacitor 8 + Gradle 8.14 / AGP 8.13. `compileSdk` and `targetSdk` = **36** (Google Play requires API 36 for new apps/updates from 31 Aug 2026).
- Package (applicationId): `com.smartmanager.agribusiness` — it must equal the package name you register in Play Console (it cannot be changed after the first upload).
- `versionCode` 9 / `versionName` 1.3.1 in `apps/mobile/android/app/build.gradle`. Every upload needs a HIGHER `versionCode`.
- Permissions: INTERNET, CAMERA (QR scanning; camera hardware optional). `allowBackup=false`. HTTPS only.
- Native libraries are 16 KB page-size aligned (Play requirement for API 35+).
- Release signing reads the key from environment variables only (`SM_KEYSTORE`, `SM_KEYSTORE_PASSWORD`, `SM_KEY_ALIAS`, `SM_KEY_PASSWORD`).
  `*.jks`, `*.keystore`, `*.p12`, `keystore.properties` and `*.aab` are git-ignored.

## 1. Create your upload key (once, on YOUR computer, outside the repo)
```
keytool -genkeypair -v -keystore ~/keys/smartmanager-upload.jks -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000
```
Choose a strong password. Back the .jks up in a password manager / encrypted drive (two copies). Never send it by chat or e-mail, never commit it.
Use **Play App Signing** (default): Google keeps the real app-signing key, so a lost upload key can be reset by Play support.

## 2. Build the signed bundle
```
tools/play/build-release-aab.sh ~/keys/smartmanager-upload.jks upload
```
It asks for the passwords (not stored) and prints the path:
`apps/mobile/android/app/build/outputs/bundle/release/app-release.aab`
(An unsigned bundle is produced if the variables are absent — Play will reject it.)

## 3. Play Console checklist
- Create app → package name `com.smartmanager.agribusiness` → upload the `.aab` (Internal testing first).
- App content: privacy policy URL (required: the app uses the camera and stores business data), Data safety form (data sent to your own server: business records, account username; camera used on-device only, not stored), target audience (not for children), ads: none, app access: provide a demo login for reviewers (a business ID + username + password).
- Store listing: 512×512 icon (`apps/mobile/src/brand/logo-512.png`), 1024×500 feature graphic, ≥2 phone screenshots.
- New personal developer accounts must run a closed test with 12+ testers for 14 days before production access.
