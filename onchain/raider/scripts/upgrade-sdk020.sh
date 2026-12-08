#!/usr/bin/env bash
# The mainnet upgrade of raider (Biep3y…) to ephemeral-rollups-sdk 0.20.0 + Anchor 1.2.2, the SDK line for
# MagicBlock Validator v2 (mainnet eu/us/as run core 2.0.7). PaperWheels and Perps Rider share this program.
#   bash scripts/upgrade-sdk020.sh             checks only, sends nothing
#   bash scripts/upgrade-sdk020.sh --confirm   deploys, then checks the bytes on chain
# Build it first (never plain `anchor build`: Anchor 1.x rewrites every declare_id!, the mainnet one included):
#   cargo build-sbf --manifest-path programs/raider/Cargo.toml --features mainnet --sbf-out-dir target/mainnet-sdk020
# The IDL is wire-compatible with the live one: same 23 instructions, discriminators, account order, account
# and type layouts. The wallet's own SOL pays; the buffer's rent comes back when the deploy lands.
set -Eeuo pipefail
cd "$(dirname "$0")/.."

PROGRAM=Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU
AUTHORITY=HKVgAYCTKDdtLyN4hGmBC49Psfb9yxsFWQk3jnBEXnhL
KEY=$HOME/.config/solana/id.json
SO=target/mainnet-sdk020/raider.so
SO_SHA=1e7f68026b2b5387bbb0d3ba254c457ec4d488a71892f1b8f214c2f2001d475c
NEED_SOL=2.57 # the deploy's peak: the buffer's rent 2.54705612 (solana rent 501261, 2026-12-08), which comes back, + fees

CONFIRM=0
[ $# -eq 0 ] || { [ $# -eq 1 ] && [ "$1" = "--confirm" ] && CONFIRM=1; } || { echo "usage: upgrade-sdk020.sh [--confirm]" >&2; exit 2; }
die() { echo "$1" >&2; exit 1; }

# The first RPC that answers getSlot.
RPC=""
for name in HELIUS_RPC_URL_5 ALCHEMY_SOLANA_RPC_URL_4 HELIUS_RPC_URL_4 SOLANA_RPC_URL; do
  url=$(vault get "$name" 2>/dev/null) || continue
  [ -n "$url" ] || continue
  if curl -s -m 10 "$url" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' | grep -q '"result"'; then
    RPC=$url
    echo "Solana RPC: $name"
    break
  fi
done
[ -n "$RPC" ] || die "no Solana RPC in the vault answers getSlot"

# What the program on chain is now, cut to a build's length and hashed.
onchain_sha() {
  local dump=target/mainnet-sdk020/onchain.so
  solana program dump "$PROGRAM" "$dump" --url "$RPC" >/dev/null
  head -c "$(wc -c < "$SO")" "$dump" | shasum -a 256 | cut -d' ' -f1
}

# Checks. None of them send anything.
[ -f "$SO" ] || die "$SO is missing: build it (see the top of this file)"
[ "$(shasum -a 256 "$SO" | cut -d' ' -f1)" = "$SO_SHA" ] || die "$SO isn't the checked build"
# The build must carry the mainnet program ID. A build with any other ID fails every call on the live program.
python3 -I - "$SO" "$PROGRAM" <<'PY' || die "$SO doesn't carry $PROGRAM as its program ID"
import sys
A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
n = 0
for c in sys.argv[2]: n = n * 58 + A.index(c)
sys.exit(0 if n.to_bytes(32, "big") in open(sys.argv[1], "rb").read() else 1)
PY
[ "$(solana-keygen pubkey "$KEY")" = "$AUTHORITY" ] || die "$KEY isn't $AUTHORITY"
SHOW=$(solana program show "$PROGRAM" --url "$RPC")
[ "$(echo "$SHOW" | sed -nE 's/^Authority: (.*)/\1/p')" = "$AUTHORITY" ] || die "the program's upgrade authority isn't $AUTHORITY"
ROOM=$(echo "$SHOW" | sed -nE 's/^Data Length: ([0-9]+).*/\1/p')
NEW=$(wc -c < "$SO" | tr -d ' ')
echo "the program's account holds $ROOM bytes · the new build is $NEW bytes"
[ "$NEW" -le "$ROOM" ] || die "the new build doesn't fit the program's account"
NOW=$(onchain_sha)
if [ "$NOW" = "$SO_SHA" ]; then echo "on chain already: $SO_SHA. Nothing to do."; exit 0; fi
echo "on chain now: a different build"
HAVE=$(solana balance "$AUTHORITY" --url "$RPC" | cut -d' ' -f1)
echo "the wallet holds $HAVE SOL · the deploy needs $NEED_SOL SOL at its peak"
awk -v h="$HAVE" -v n="$NEED_SOL" 'BEGIN { exit !(h >= n) }' || die "the wallet is short by $(awk -v h="$HAVE" -v n="$NEED_SOL" 'BEGIN { printf "%.3f", n - h }') SOL: send it to $AUTHORITY"

if [ "$CONFIRM" = 0 ]; then
  echo
  echo "Dry run: nothing was sent. Run it again with --confirm."
  exit 0
fi

if ! solana program deploy "$SO" --program-id "$PROGRAM" --upgrade-authority "$KEY" --keypair "$KEY" --url "$RPC" --with-compute-unit-price 100000; then
  # A deploy that dies part way leaves ~2.55 SOL in its buffer: bring it back before trying again.
  solana program close --buffers --authority "$KEY" --recipient "$AUTHORITY" --keypair "$KEY" --url "$RPC" || true
  die "the deploy failed. Paste this output to Claude."
fi
[ "$(onchain_sha)" = "$SO_SHA" ] || die "the program on chain isn't $SO"
echo "on chain: $SO_SHA"
echo "the wallet holds $(solana balance "$AUTHORITY" --url "$RPC")"
