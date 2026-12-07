#!/bin/sh
# Builds the release app (JS inside the APK, no Metro) and installs it on the phone on USB
# (adb devices) or a running emulator. Build the game first: sh scripts/build-game.sh, with
# the same PW_CLUSTER (and PW_RPC) as here.
# It signs with the debug keystore unless the Gradle property PAPERWHEELS_RELEASE_SIGN is 1
# (plugins/withReleaseSigning.js); for one build:
#   ORG_GRADLE_PROJECT_PAPERWHEELS_RELEASE_SIGN=1 sh scripts/run-android.sh
# A build signed with another key than the installed app's won't install over it; removing
# the installed app deletes its data, the game key included, and is the user's to do.
# The Android SDK and JDK 17 are Homebrew's on this Mac.
set -e
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
cd "$(dirname "$0")/.."
CLUSTER="${PW_CLUSTER:-devnet}"
BUILT="modules/game-view/android/src/main/assets/game/pw-build.json"
[ -f "$BUILT" ] || { echo "no game in the app yet: PW_CLUSTER=$CLUSTER sh scripts/build-game.sh" >&2; exit 1; }
grep -q "\"cluster\":\"$CLUSTER\"" "$BUILT" || { echo "the game was built for another cluster than $CLUSTER: run build-game.sh again" >&2; exit 1; }
# EXPO_PUBLIC_* are written into the JS when it's bundled: a new cluster or RPC starts the
# bundle cache over, so no old value survives in it
MARK=".metro-cache/.built-for"
[ "$(cat "$MARK" 2>/dev/null)" = "$CLUSTER ${PW_RPC:-}" ] || { rm -rf .metro-cache; mkdir -p .metro-cache; printf '%s' "$CLUSTER ${PW_RPC:-}" > "$MARK"; }
export EXPO_PUBLIC_SOLANA_CLUSTER="$CLUSTER"
export EXPO_PUBLIC_SOLANA_RPC="${PW_RPC:-}"
exec npx expo run:android --variant release --no-bundler "$@"
