#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

: "${ANDROID_SDK_ROOT:=${ANDROID_HOME:-}}"
: "${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT to the Android SDK.}"
: "${ANDROID_BUILD_TOOLS:?Set ANDROID_BUILD_TOOLS to the installed build-tools version.}"
: "${SCOUT_SIGNING_KEYSTORE:?Set an absolute path to your external release keystore.}"
: "${SCOUT_SIGNING_ALIAS:?Set the alias for the release key.}"
: "${SCOUT_STORE_PASSWORD:?Load the keystore password from your local secret store.}"
: "${SCOUT_KEY_PASSWORD:?Load the key password from your local secret store.}"
export SCOUT_STORE_PASSWORD SCOUT_KEY_PASSWORD
build_tools="$ANDROID_SDK_ROOT/build-tools/$ANDROID_BUILD_TOOLS"
test -x "$build_tools/apksigner"
test -x "$build_tools/zipalign"
test -f "$SCOUT_SIGNING_KEYSTORE"

npm run icons
npm test
npx expo prebuild --clean --platform android --no-install
(cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a)
release_dir=android/app/build/outputs/apk/release
input="$release_dir/app-release-unsigned.apk"
if [[ ! -f "$input" ]]; then input="$release_dir/app-release.apk"; fi
test -f "$input"
mkdir -p dist/android
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
"$build_tools/zipalign" -f -P 16 4 "$input" "$scratch/aligned.apk"
output=dist/android/MOHSEN-SCOUT-release.apk
"$build_tools/apksigner" sign --ks "$SCOUT_SIGNING_KEYSTORE" --ks-key-alias "$SCOUT_SIGNING_ALIAS" --ks-pass env:SCOUT_STORE_PASSWORD --key-pass env:SCOUT_KEY_PASSWORD --out "$output" "$scratch/aligned.apk"
"$build_tools/apksigner" verify --verbose --print-certs "$output"
printf '\nAPK: %s\n' "$output"
