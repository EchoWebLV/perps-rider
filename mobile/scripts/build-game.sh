#!/bin/sh
# Builds the game (../redline3d, its web build with play/ as the root page) for the app and
# copies it into GameView's assets, where the APK serves it at https://appassets.androidplatform.net/.
#   PW_CLUSTER  devnet (default) | mainnet: the game's VITE_SOLANA_CLUSTER. run-android.sh
#               reads the same variable for the app, and refuses a game built for another.
#   PW_RPC      optional Solana RPC for both (the game's VITE_BASE_RPC). Unset, both use the
#               public endpoint, as the web game's production build does. Whatever goes here
#               ends up inside the APK, readable by anyone who unzips it: never a paid key
#               you can't rotate.
# On mainnet the game won't load without VITE_RAIDER_PROGRAM_ID: unset, it's the program's
# mainnet id from its source (onchain/raider/programs/raider/src/lib.rs, `--features mainnet`).
# The server (VITE_API_BASE) and the rest come from redline3d/.env.production, as for the web.
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
GAME="$HERE/../redline3d"
OUT="$HERE/.game-dist"
DEST="$HERE/modules/game-view/android/src/main/assets/game"
CLUSTER="${PW_CLUSTER:-devnet}"
case "$CLUSTER" in devnet|mainnet) ;; *) echo "PW_CLUSTER must be devnet or mainnet" >&2; exit 1 ;; esac

PROGRAM="${VITE_RAIDER_PROGRAM_ID:-}"
if [ "$CLUSTER" = mainnet ] && [ -z "$PROGRAM" ]; then
  LIB="$HERE/../onchain/raider/programs/raider/src/lib.rs"
  PROGRAM="$(grep -B1 -A0 'declare_id' "$LIB" | grep -A1 'feature = "mainnet"' | grep -o 'declare_id!("[1-9A-HJ-NP-Za-km-z]*")' | head -1 | sed 's/declare_id!("//; s/")//')"
  [ -n "$PROGRAM" ] || { echo "couldn't read the mainnet program id from $LIB: set VITE_RAIDER_PROGRAM_ID" >&2; exit 1; }
  echo "raider program (mainnet): $PROGRAM"
fi

cd "$GAME"
VITE_SOLANA_CLUSTER="$CLUSTER" VITE_BASE_RPC="${PW_RPC:-}" VITE_RAIDER_PROGRAM_ID="$PROGRAM" npx vite build --outDir "$OUT" --emptyOutDir
node scripts/prepare-native-assets.mjs "$OUT"
printf '{"cluster":"%s"}\n' "$CLUSTER" > "$OUT/pw-build.json"

mkdir -p "$DEST"
rsync -a --delete "$OUT/" "$DEST/"
rm -rf "$OUT"
echo "game ($CLUSTER) → $DEST: $(du -sh "$DEST" | cut -f1)"
