#!/usr/bin/env bash
# Builds the signed Google Play bundle (.aab). Secrets are typed here and live only in this process:
# nothing is written to disk and nothing can end up in git.
#   Usage:  tools/play/build-release-aab.sh /path/to/upload-keystore.jks [key-alias]
set -euo pipefail
KS="${1:?path to your upload keystore (.jks) required}"; ALIAS="${2:-upload}"
[ -f "$KS" ] || { echo "keystore not found: $KS" >&2; exit 1; }
case "$(cd "$(dirname "$KS")" && pwd)" in "$(git rev-parse --show-toplevel)"*) echo "Refusing: keep the keystore OUTSIDE the repository." >&2; exit 1;; esac
read -r -s -p "Keystore password: " SM_KEYSTORE_PASSWORD; echo
read -r -s -p "Key password (Enter = same as keystore): " SM_KEY_PASSWORD; echo; SM_KEY_PASSWORD="${SM_KEY_PASSWORD:-$SM_KEYSTORE_PASSWORD}"
export SM_KEYSTORE="$(cd "$(dirname "$KS")" && pwd)/$(basename "$KS")" SM_KEYSTORE_PASSWORD SM_KEY_ALIAS="$ALIAS" SM_KEY_PASSWORD
ROOT="$(git rev-parse --show-toplevel)"; cd "$ROOT/apps/mobile"
: "${VITE_API_URL:=https://smartmanager-api.smartmanagers.workers.dev}"; export VITE_API_URL
npm ci --silent >/dev/null 2>&1 || true
npx vite build && npx cap sync android
cd android && ./gradlew clean bundleRelease
AAB="app/build/outputs/bundle/release/app-release.aab"
jarsigner -verify -certs "$AAB" | grep -E "jar verified|unsigned" || true
echo; echo "Signed bundle: $(pwd)/$AAB"; keytool -list -keystore "$SM_KEYSTORE" -storepass "$SM_KEYSTORE_PASSWORD" -alias "$ALIAS" | tail -2
