// A wallet's SOL and USDC (and the phone's SKR), read once and then pushed by the RPC's account subscriptions
// (websockets; the app never polls). No React here, so Node tests run it.

import { PublicKey } from "@solana/web3.js";
import { ataOf } from "./transfers.js";

/** The amount in a token account's data (SPL layout: u64 at byte 64); 0n when it's gone. */
export function tokenAmount(data) {
  if (!data || data.length < 72) return 0n;
  return Buffer.from(data).readBigUInt64LE(64);
}

/** Reads `owner`'s `mint` token account once, then follows it; `onAmount(bigint)`. The account's
 *  address is worked out first (async), so this starts a moment later. Returns stop(). */
function followAta(conn, owner, mint, onAmount) {
  let live = true;
  let sub = null;
  ataOf(mint, owner).then((address) => {
    if (!live) return;
    const ata = new PublicKey(address);
    conn.getAccountInfo(ata, "confirmed").then((acc) => live && onAmount(tokenAmount(acc?.data)), () => {});
    sub = conn.onAccountChange(ata, (acc) => live && onAmount(tokenAmount(acc.data)), { commitment: "confirmed" });
  }, () => {});
  return () => {
    live = false;
    if (sub !== null) conn.removeAccountChangeListener(sub).catch(() => {});
  };
}

/**
 * Follows `owner`'s lamports and its `mint` ATA's amount on `conn`; `onChange({ sol, usdc })`
 * with whichever changed (bigint). Returns stop(). A read that fails leaves that value as it
 * was; the subscription still runs.
 */
export function followBalances(conn, owner, mint, onChange) {
  let live = true;
  const emit = (patch) => live && onChange(patch);

  conn.getBalance(owner, "confirmed").then((l) => emit({ sol: BigInt(l) }), () => {});
  const sub = conn.onAccountChange(owner, (acc) => emit({ sol: BigInt(acc.lamports) }), { commitment: "confirmed" });
  const stopAta = mint ? followAta(conn, owner, mint, (usdc) => emit({ usdc })) : () => {};
  return () => {
    live = false;
    conn.removeAccountChangeListener(sub).catch(() => {});
    stopAta();
  };
}

/** Follows one token balance: `owner`'s `mint` ATA; `onChange(amount)` (bigint). Returns stop(). */
export const followToken = (conn, owner, mint, onChange) => followAta(conn, owner, mint, onChange);
