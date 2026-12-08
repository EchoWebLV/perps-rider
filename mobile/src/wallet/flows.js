// Top-up and cash-out, start to finish: build (transfers.js), sign (phone wallet or game
// key), send through our RPC, wait for "confirmed". Balances update by themselves
// (balances.js); the game is told to re-read its own.
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { JUPITER, PRIORITY, SKR_MINT, STAKE, USDC_MINT } from "../config.js";
import { store } from "../store.js";
import { skrOrder } from "./skr.js";
import { ataOf, cashOutLamports, cashOutTx, gasFor, topUpTx } from "./transfers.js";

const MINT = new PublicKey(USDC_MINT);

/** Phone → game key: `amount` base units of the stake (plus gas with USDC). */
export async function topUp(phone, gameAddress, amount) {
  const conn = phone.connection;
  const game = new PublicKey(gameAddress);
  const gas = STAKE === "USDC" ? gasFor(Number(store.getState().gameSol ?? 0n)) : 0;
  const latest = await conn.getLatestBlockhash("confirmed");
  const tx = await topUpTx({ phone: phone.publicKey, game, stake: STAKE, mint: MINT, amount, gas, blockhash: latest.blockhash, priority: PRIORITY });
  return phone.signAndSend(tx, latest);
}

/** A price: how much SKR buys exactly `usdcOut` micro-USDC right now ({ skrIn, usdcOut }). */
export const skrQuote = (usdcOut) => skrOrder(fetch, { api: JUPITER, skr: SKR_MINT, usdc: USDC_MINT, usdcOut });

/** Phone's SKR → exactly `usdcOut` micro-USDC in the game key (Jupiter, skr.js). When the key
 *  is low on SOL for fees, the gas top-up rides in the same wallet approval as its own
 *  transaction. Returns the order ({ skrIn, usdcOut }). */
export async function topUpWithSkr(phone, gameAddress, usdcOut) {
  const conn = phone.connection;
  const order = await skrOrder(fetch, {
    api: JUPITER, skr: SKR_MINT, usdc: USDC_MINT, usdcOut,
    taker: phone.publicKey.toBase58(), receiver: gameAddress,
  });
  const txs = [VersionedTransaction.deserialize(Uint8Array.from(Buffer.from(order.tx, "base64")))];
  const gas = gasFor(Number(store.getState().gameSol ?? 0n));
  const latest = await conn.getLatestBlockhash("confirmed");
  if (gas > 0) {
    txs.push(await topUpTx({ phone: phone.publicKey, game: new PublicKey(gameAddress), stake: "SOL", amount: gas, blockhash: latest.blockhash, priority: PRIORITY }));
  }
  const [swap, fee] = await phone.signAll(txs);
  const swapLife = { blockhash: swap.message.recentBlockhash, lastValidBlockHeight: order.lastValidBlockHeight ?? latest.lastValidBlockHeight };
  await Promise.all([send(conn, swap, swapLife, "The SKR swap"), fee && send(conn, fee, latest, "The fee top-up")]);
  return order;
}

async function send(conn, signed, life, what) {
  const signature = await conn.sendRawTransaction(signed.serialize(), { maxRetries: 3n });
  const res = await conn.confirmTransaction({ signature, ...life }, "confirmed");
  if (res.value.err) throw new Error(`${what} failed on chain: ${errText(res.value.err)}`);
  return signature;
}

/** An on-chain error as JSON. RPC numbers can come back as bigints, which JSON.stringify
 *  refuses: they're written as numbers (as strings past 2^53). */
export const errText = (err) =>
  JSON.stringify(err, (_k, v) => (typeof v === "bigint" ? (Number.isSafeInteger(Number(v)) ? Number(v) : String(v)) : v));

/** Game key → phone: everything the key holds (its USDC, then its SOL less the fee).
 *  `kp` is the game Keypair. */
export async function cashOut(conn, kp, phoneAddress) {
  const phone = new PublicKey(phoneAddress);
  const s = store.getState();
  const usdc = STAKE === "USDC" || (s.gameUsdc ?? 0n) > 0n ? (s.gameUsdc ?? 0n) : 0n;
  const balance = BigInt(await conn.getBalance(kp.publicKey, "confirmed"));
  // the key pays for the phone's USDC account when it has none
  let ataRent = 0n;
  if (usdc > 0n && !(await conn.getAccountInfo(new PublicKey(await ataOf(MINT, phone)), "confirmed"))) {
    ataRent = BigInt(await conn.getMinimumBalanceForRentExemption(165));
  }
  const latest = await conn.getLatestBlockhash("confirmed");
  const build = (lamports) => cashOutTx({ phone, game: kp.publicKey, mint: MINT, usdc, lamports, blockhash: latest.blockhash, priority: PRIORITY });
  const fee = (await conn.getFeeForMessage((await build(1n)).message, "confirmed")).value;
  if (fee == null) throw new Error("Couldn't price the cash-out. Try again.");
  const lamports = cashOutLamports({ balance, fee, ataRent });
  if (usdc === 0n && lamports === 0n) throw new Error("Nothing to cash out.");
  const tx = await build(lamports);
  await tx.sign([kp]);
  const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3n });
  const res = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
  if (res.value.err) throw new Error(`The cash-out failed on chain: ${errText(res.value.err)}`);
  return sig;
}
