// Operator one-time devnet bootstrap: create/reuse a stake mint, init the MASTER POT
// (HouseBalance `[house, mint]` — the single shared bankroll; per-session tills are
// carved off it automatically by slice_from_pot), fund it, and set up the feed registry.
//   ANCHOR_WALLET=~/.config/solana/lazer-probe.json HOUSE_FUND=10000000000 npx tsx scripts/bootstrap-devnet.ts [MINT]
import { Buffer } from "node:buffer";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { address, createNoopSigner } from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstruction, getSyncNativeInstruction } from "@solana-program/token";
import { associatedTokenAddress, findPda } from "../src/chain/pda";
import { raiderIxs } from "../src/chain/raider-ixs";
import { decodeFeedRegistryData, decodeHouseBalanceData } from "../src/chain/raider-accounts";
import { createTestMint, devnetConn, ensureAta, loadFunder, mintTo, sendIxs } from "../src/chain/devnet-harness";
import idl from "../src/chain/idl/raider.json" with { type: "json" };

const HOUSE_FUND = BigInt(process.env.HOUSE_FUND || 10_000_000_000); // 10 SOL master-pot bankroll (wSOL base units)
const WSOL = "So11111111111111111111111111111111111111112";
const programId = new PublicKey(idl.address);
const ix = raiderIxs(programId);
const conn = devnetConn();
const funder = await loadFunder();

/** The account's decoded data, null when it doesn't exist; throws when it isn't a `name`. */
async function fetchAs<T>(pk: PublicKey, decode: (d: Uint8Array) => T | null, name: string): Promise<T | null> {
  const info = await conn.getAccountInfo(pk);
  if (!info || info.data.length === 0) return null;
  const v = decode(info.data);
  if (!v) throw new Error(`${pk.toBase58()} is not a ${name}`);
  return v;
}

const mint = process.argv[2] ? new PublicKey(process.argv[2]) : await createTestMint(conn, funder, 6);
console.log("MINT", mint.toBase58());

const house = findPda(["house2", mint], programId);
const vaultAuthority = findPda(["vault", mint], programId);
const vaultToken = associatedTokenAddress(mint, vaultAuthority);

if (!(await fetchAs(house, decodeHouseBalanceData, "HouseBalance"))) {
  await sendIxs(conn, [await ix.initHouse({ authority: funder.publicKey, mint, house, vaultAuthority, vaultToken })], [funder]);
  console.log("init_house done");
}
// wSOL can't be mintTo'd — wrap native SOL into the funder's wSOL ATA instead. Any other
// (test-USDC) mint is minted as before. The house bankroll is HOUSE_FUND base units either way.
let funderToken: PublicKey;
if (mint.toBase58() === WSOL) {
  funderToken = associatedTokenAddress(mint, funder.publicKey);
  await sendIxs(conn, [
    getCreateAssociatedTokenIdempotentInstruction({ payer: createNoopSigner(address(funder.publicKey.toBase58())), ata: funderToken, owner: funder.publicKey, mint }),
    SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: funderToken, lamports: HOUSE_FUND }),
    getSyncNativeInstruction({ account: funderToken }),
  ], [funder]);
} else {
  funderToken = await ensureAta(conn, funder, mint, funder.publicKey);
  await mintTo(conn, funder, mint, funderToken, HOUSE_FUND);
}
await sendIxs(conn, [await ix.fundHouse({ funder: funder.publicKey, mint, house, funderToken, vaultAuthority, vaultToken }, HOUSE_FUND)], [funder]);
const h = await fetchAs(house, decodeHouseBalanceData, "HouseBalance");
if (!h) throw new Error(`house ${house.toBase58()} is missing after fund_house`);
console.log(`house funded: balance=${h.balance} locked=${h.locked}`);

// --- Feed registry (singleton [b"feeds"], multi-asset) -----------------------
// The 3 feeds are the LOCKED Task-0a identities (redline3d/scripts/probe-feeds.mjs):
// account + feed_id verified against live Binance AND fresh-updating on the ER.
// asset id convention: 0=BTC, 1=ETH, 2=SOL.
const FEEDS = [
  { asset: 0, name: "BTC", feed: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr", feedId: "59642ec3906a38d1267d4aafac36a5e2a47e6d38ed7e5b5843dd287e5e21ab65" },
  { asset: 1, name: "ETH", feed: "5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG", feedId: "492876f163efc513083c19ff18162b4539280e6df23b732ee7055fa5530f7db1" },
  { asset: 2, name: "SOL", feed: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu", feedId: "c6ad3e841d9c0f248adff90cf776f839fd59f1cbd8ffbc8f9402883ea16e8420" },
];
const registry = findPda(["feeds"], programId);
const regExisting = await fetchAs(registry, decodeFeedRegistryData, "FeedRegistry");
if (!regExisting) {
  await sendIxs(conn, [await ix.initFeedRegistry({ authority: funder.publicKey, registry })], [funder]);
  console.log(`init_feed_registry done (authority=${funder.publicKey.toBase58()})`);
} else if (regExisting.authority !== funder.publicKey.toBase58()) {
  throw new Error(`registry authority is ${regExisting.authority}, not the bootstrap wallet — cannot set_feed`);
}
for (const f of FEEDS) {
  await sendIxs(conn, [await ix.setFeed({ authority: funder.publicKey, registry }, { asset: f.asset, feed: new PublicKey(f.feed), feedId: Buffer.from(f.feedId, "hex"), enabled: true })], [funder]);
  console.log(`set_feed ${f.name} (asset ${f.asset}) -> ${f.feed}`);
}
const reg = await fetchAs(registry, decodeFeedRegistryData, "FeedRegistry");
if (!reg) throw new Error(`registry ${registry.toBase58()} is missing after init_feed_registry`);
for (const f of FEEDS) {
  const e = reg.feeds[f.asset];
  const ok = e.enabled && e.feed === f.feed && Buffer.from(e.feedId).toString("hex") === f.feedId;
  console.log(`  verify ${f.name}: ${ok ? "OK" : "MISMATCH"} enabled=${e.enabled} feed=${e.feed}`);
  if (!ok) throw new Error(`registry entry for ${f.name} did not match after set_feed`);
}
console.log(`registry ${registry.toBase58()} bootstrapped with ${FEEDS.length} feeds`);

console.log(`\n>>> paste into src/chain/config.ts: STAKE_MINT: "${mint.toBase58()}"`);
