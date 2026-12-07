// The two money moves the app makes itself (BRIDGE.md): a top-up from the phone wallet to the
// game key, and a cash-out from the game key back to the phone wallet. Everything else (buy-in,
// rounds, the game's own cash-out to the game key) is the game's. Builders only: the caller
// adds the blockhash, signs and sends.

import { ComputeBudgetProgram, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export const LAMPORTS = 1_000_000_000;
export const USDC_DECIMALS = 6;
/** The game asks for about 0.02 SOL of fees in a USDC game (redline3d game-session.ts); a
 *  top-up brings the game key back up to it when it's under half. */
export const GAS_TARGET = 20_000_000;
export const GAS_LOW = 10_000_000;
/** Compute for one top-up or cash-out (an ATA create, a token transfer, a SOL transfer). */
export const CU_LIMIT = 60_000;

const budget = (priority) => [
  ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }),
  ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }),
];

const tx = (payer, blockhash, ixs) =>
  new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());

/** Lamports to send the game key with a USDC top-up so it holds GAS_TARGET; 0 while it has
 *  GAS_LOW or more. */
export const gasFor = (gameLamports) => (gameLamports >= GAS_LOW ? 0 : GAS_TARGET - gameLamports);

/**
 * Phone → game key. `stake` is "USDC" or "SOL"; `amount` in base units (micro-USDC or
 * lamports); `gas` extra lamports with USDC (gasFor). Paid and signed by the phone wallet.
 */
export function topUpTx({ phone, game, stake, mint, amount, gas = 0, blockhash, priority }) {
  const ixs = budget(priority);
  if (stake === "SOL") {
    ixs.push(SystemProgram.transfer({ fromPubkey: phone, toPubkey: game, lamports: BigInt(amount) }));
  } else {
    const from = getAssociatedTokenAddressSync(mint, phone);
    const to = getAssociatedTokenAddressSync(mint, game);
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(phone, to, game, mint));
    ixs.push(createTransferCheckedInstruction(from, mint, to, phone, BigInt(amount), USDC_DECIMALS, [], TOKEN_PROGRAM_ID));
    if (gas > 0) ixs.push(SystemProgram.transfer({ fromPubkey: phone, toPubkey: game, lamports: BigInt(gas) }));
  }
  return tx(phone, blockhash, ixs);
}

/**
 * Game key → phone: `usdc` micro-USDC (when > 0, to the phone's ATA, made if missing) and
 * `lamports` SOL. Paid and signed by the game key. To empty the key, `lamports` must be its
 * balance minus this tx's fee exactly (cashOutLamports): a system account left with less than
 * rent is refused.
 */
export function cashOutTx({ phone, game, mint, usdc = 0n, lamports = 0n, blockhash, priority }) {
  const ixs = budget(priority);
  if (BigInt(usdc) > 0n) {
    const from = getAssociatedTokenAddressSync(mint, game);
    const to = getAssociatedTokenAddressSync(mint, phone);
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(game, to, phone, mint));
    ixs.push(createTransferCheckedInstruction(from, mint, to, game, BigInt(usdc), USDC_DECIMALS, [], TOKEN_PROGRAM_ID));
  }
  if (BigInt(lamports) > 0n) ixs.push(SystemProgram.transfer({ fromPubkey: game, toPubkey: phone, lamports: BigInt(lamports) }));
  return tx(game, blockhash, ixs);
}

/** SOL to send in a cash-out that empties the key: its balance less the fee and, when the
 *  phone has no USDC account yet, that account's rent (the key pays it). 0 when that's
 *  nothing. `fee` is the RPC's getFeeForMessage for the same tx. */
export function cashOutLamports({ balance, fee, ataRent = 0 }) {
  const left = BigInt(balance) - BigInt(fee) - BigInt(ataRent);
  return left > 0n ? left : 0n;
}

/** "1.5" → 1500000n for `decimals`; null when it isn't a positive amount with at most that
 *  many decimals. */
export function toBase(text, decimals) {
  const s = String(text ?? "").trim().replace(",", ".");
  if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return null;
  const [whole, frac = ""] = s.split(".");
  if (frac.length > decimals) return null;
  const v = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
  return v > 0n ? v : null;
}

/** 1500000n, 6 → "1.5" (trailing zeros dropped, at most `shown` decimals, rounded down). */
export function fromBase(v, decimals, shown = decimals) {
  const n = BigInt(v);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const unit = 10n ** BigInt(decimals);
  const frac = (a % unit).toString().padStart(decimals, "0").slice(0, shown).replace(/0+$/, "");
  return `${neg ? "-" : ""}${a / unit}${frac ? "." + frac : ""}`;
}

export { PublicKey };
