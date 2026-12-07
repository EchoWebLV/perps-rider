import { PublicKey } from "@solana/web3.js";
import { ACTIVE_STAKE_CURRENCY } from "../core/stake-currency";
import { CLUSTER } from "../core/cluster";
import { wsUrlOf } from "../core/account-watch";

// On-chain constants for the `raider` program, per cluster (core/cluster.ts — devnet unless
// the build says mainnet). Devnet endpoint defaults mirror onchain/raider/tests/helpers.ts.
// The delegation program and Pyth Lazer feed accounts are the SAME on both clusters and every
// MagicBlock region (feeds verified live + fresh on as/eu/us 2026-10-11, ~20 updates/s). Mainnet
// runs on the EU ER (players are mostly in Europe: ~117 ms from there vs ~640 ms to Asia); devnet
// stays on devnet.magicblock.app, the Asia validator. VITE_BASE_RPC overrides the L1 endpoint: the anonymous public RPC
// 429s under a single GO's tx burst (sweep/slice/delegate/buy-in + confirm polls), so point
// it at a keyed one. On mainnet the program ids come from the build (VITE_RAIDER_PROGRAM_ID,
// VITE_CRATE_ROLL_PROGRAM_ID), defaulting to the mainnet raider deploy — never the devnet one.
const env = (k: string): string => ((import.meta.env?.[k] as string | undefined) ?? "").trim();
const MAINNET = CLUSTER === "mainnet";
// mainnet: the raider build with `--features mainnet` (onchain/raider/.mainnet keypair)
const RAIDER_ID = env("VITE_RAIDER_PROGRAM_ID")
  || (MAINNET ? "Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU" : "FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv");
// pushes (pot, wallet) ride the same L1 provider as the reads, on its websocket
const BASE_RPC = env("VITE_BASE_RPC") || (MAINNET ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
const CRATE_ROLL_ID = env("VITE_CRATE_ROLL_PROGRAM_ID") || (MAINNET ? "" : "9MLzyBc2Nz4sqcnPnCsejMRGGnKMi9nepU3fSE1ZJUgG");

export const CHAIN = {
  CLUSTER,
  PROGRAM_ID: new PublicKey(RAIDER_ID),
  // MagicBlock-VRF crate-pull consumer program (standalone; see docs/superpowers/specs/2026-07-10-vrf-crates-design.md)
  // On mainnet only when the build names it: without it crates open with client randomness
  // and can't be bought with SOL (see CRATES_ON_CHAIN).
  CRATE_ROLL_PROGRAM_ID: new PublicKey(CRATE_ROLL_ID || "11111111111111111111111111111111"),
  CRATES_ON_CHAIN: !!CRATE_ROLL_ID,
  BASE_RPC,
  BASE_WS: wsUrlOf(BASE_RPC),
  // mainnet: the EU ER · devnet: the Asia ER — each one's validator is VALIDATOR below
  // (getIdentity on each endpoint; MagicBlock runs as/eu/us on both clusters)
  ER_RPC: MAINNET ? "https://eu.magicblock.app" : "https://devnet.magicblock.app",
  ER_WS: MAINNET ? "wss://eu.magicblock.app" : "wss://devnet.magicblock.app",
  BTC_FEED: new PublicKey("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"),
  // Multi-asset Lazer feeds (Task 0a — locked + verified vs live Binance and
  // fresh-updating on the ER; see scripts/probe-feeds.mjs). Keyed by asset id.
  FEEDS: {
    BTC: new PublicKey("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"),
    ETH: new PublicKey("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"),
    SOL: new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
  } as Record<"BTC" | "ETH" | "SOL", PublicKey>,
  // Asset index convention shared with the program registry: 0=BTC, 1=ETH, 2=SOL.
  ASSET_ID: { BTC: 0, ETH: 1, SOL: 2 } as Record<"BTC" | "ETH" | "SOL", number>,
  VALIDATOR: new PublicKey(MAINNET ? "MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e" : "MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57"),
  DELEGATION_PROGRAM: new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"),
  // MagicBlock native task-scheduler program — schedule_tick CPIs the crank to this.
  MAGIC_PROGRAM: new PublicKey("Magic11111111111111111111111111111111111111"),
  // Stake mint (core/stake-currency.ts): USDC on mainnet ($1–$10 bets), wSOL on devnet — the
  // program is mint-agnostic; for wSOL the client wraps on buy-in and unwraps on withdraw.
  // (The legacy stuck-delegated [b"house", wSOL] pot was abandoned by the house2 seed bump.)
  STAKE_MINT: ACTIVE_STAKE_CURRENCY.mint,
  STAKE_DECIMALS: ACTIVE_STAKE_CURRENCY.decimals,
} as const;

/** The singleton on-chain feed registry PDA (`[b"feeds"]`) — read by `open` to bind a round to its asset feed. */
export function deriveFeedRegistry(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("feeds")], programId)[0];
}
