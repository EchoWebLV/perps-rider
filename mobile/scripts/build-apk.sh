#!/bin/sh
# Builds the release APK to hand out (the Clock In submission, a Seeker): JS inside, arm64
# only (every Seeker and Apple-silicon emulator), copied to dist/paperwheels-<cluster>-<version>.apk.
# Build the game first: sh scripts/build-game.sh, with the same PW_CLUSTER (and PW_RPC).
# Signing as in run-android.sh: the debug key unless PAPERWHEELS_RELEASE_SIGN is 1, e.g.
#   ORG_GRADLE_PROJECT_PAPERWHEELS_RELEASE_SIGN=1 PW_CLUSTER=mainnet sh scripts/build-apk.sh
set -e
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
cd "$(dirname "$0")/.."
CLUSTER="${PW_CLUSTER:-devnet}"
BUILT="modules/game-view/android/src/main/assets/game/pw-build.json"
[ -f "$BUILT" ] || { echo "no game in the app yet: PW_CLUSTER=$CLUSTER sh scripts/build-game.sh" >&2; exit 1; }
grep -q "\"cluster\":\"$CLUSTER\"" "$BUILT" || { echo "the game was built for another cluster than $CLUSTER: run build-game.sh again" >&2; exit 1; }
# a new cluster or RPC starts the bundle cache over (see run-android.sh)
MARK=".metro-cache/.built-for"
[ "$(cat "$MARK" 2>/dev/null)" = "$CLUSTER ${PW_RPC:-}" ] || { rm -rf .metro-cache; mkdir -p .metro-cache; printf '%s' "$CLUSTER ${PW_RPC:-}" > "$MARK"; }
export EXPO_PUBLIC_SOLANA_CLUSTER="$CLUSTER"
export EXPO_PUBLIC_SOLANA_RPC="${PW_RPC:-}"
npx expo prebuild --platform android --no-install >/dev/null
(cd android && ./gradlew assembleRelease -PreactNativeArchitectures="${PW_ABIS:-arm64-v8a}" --quiet)
VERSION=$(node -p 'require("./app.json").expo.version')
mkdir -p dist
OUT="dist/paperwheels-$CLUSTER-$VERSION.apk"
cp android/app/build/outputs/apk/release/app-release.apk "$OUT"
echo "$OUT ($(du -h "$OUT" | cut -f1))"
