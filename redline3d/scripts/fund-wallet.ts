// Operator: fund a player address with SOL + test USDC. Run:
//   npx tsx scripts/fund-wallet.ts <PLAYER_ADDRESS> <MINT_ADDRESS>
// SOL is TRANSFERRED from the funder (the devnet airdrop faucet is unreliable and
// frequently returns "Internal error"); USDC is minted by the funder (mint authority).
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { devnetConn, ensureAta, loadFunder, mintTo, transferSol } from "../src/chain/devnet-harness";

const USDC = BigInt(process.env.USDC || 10_000_000); // 10 USDC
const conn = devnetConn();
const funder = await loadFunder();
if (!process.argv[2]) throw new Error("usage: npx tsx scripts/fund-wallet.ts <PLAYER_ADDRESS> [MINT_ADDRESS]");
const player = new PublicKey(process.argv[2]);
const mintArg = process.argv[3];
const WSOL = "So11111111111111111111111111111111111111112";
// SOL-stake play funds with native SOL only (the player wraps in-game). For a test-USDC
// mint, also mint tokens. Pass SOL=<amount> to set the native transfer (default 0.4 SOL).
const SOL = Number(process.env.SOL || 0.4);

const before = BigInt(await conn.getBalance(player));
const targetLamports = BigInt(Math.round(SOL * LAMPORTS_PER_SOL));
if (before < targetLamports) {
  await transferSol(conn, funder, player, targetLamports - before);
  console.log(`topped player up to ${SOL} SOL`);
}
if (mintArg && mintArg !== WSOL) {
  const mint = new PublicKey(mintArg);
  const ata = await ensureAta(conn, funder, mint, player);
  await mintTo(conn, funder, mint, ata, USDC);
  console.log(`minted ${USDC} test-USDC to ${player.toBase58()} (ata ${ata.toBase58()})`);
} else {
  console.log(`SOL-only funding (wSOL/no mint) — player wraps in-game`);
}
