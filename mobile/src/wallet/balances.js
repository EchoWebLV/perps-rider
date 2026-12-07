// A wallet's SOL and USDC (and the phone's SKR), read once and then pushed by the RPC's account subscriptions
// (websockets; the app never polls). No React here, so Node tests run it.

import { getAssociatedTokenAddressSync } from "@solana/spl-token";

/** The amount in a token account's data (SPL layout: u64 at byte 64); 0n when it's gone. */
export function tokenAmount(data) {
  if (!data || data.length < 72) return 0n;
  return Buffer.from(data).readBigUInt64LE(64);
}

/**
 * Follows `owner`'s lamports and its `mint` ATA's amount on `conn`; `onChange({ sol, usdc })`
 * with whichever changed (bigint). Returns stop(). A read that fails leaves that value as it
 * was; the subscription still runs.
 */
export function followBalances(conn, owner, mint, onChange) {
  const ata = mint ? getAssociatedTokenAddressSync(mint, owner, true) : null;
  let live = true;
  const subs = [];
  const emit = (patch) => live && onChange(patch);

  conn.getBalance(owner, "confirmed").then((l) => emit({ sol: BigInt(l) }), () => {});
  subs.push(conn.onAccountChange(owner, (acc) => emit({ sol: BigInt(acc.lamports) }), { commitment: "confirmed" }));
  if (ata) {
    conn.getAccountInfo(ata, "confirmed").then((acc) => emit({ usdc: tokenAmount(acc?.data) }), () => {});
    subs.push(conn.onAccountChange(ata, (acc) => emit({ usdc: tokenAmount(acc.data) }), { commitment: "confirmed" }));
  }
  return () => {
    live = false;
    for (const id of subs) conn.removeAccountChangeListener(id).catch(() => {});
  };
}

/** Follows one token balance: `owner`'s `mint` ATA; `onChange(amount)` (bigint). Returns stop(). */
export function followToken(conn, owner, mint, onChange) {
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  let live = true;
  conn.getAccountInfo(ata, "confirmed").then((acc) => live && onChange(tokenAmount(acc?.data)), () => {});
  const sub = conn.onAccountChange(ata, (acc) => live && onChange(tokenAmount(acc.data)), { commitment: "confirmed" });
  return () => {
    live = false;
    conn.removeAccountChangeListener(sub).catch(() => {});
  };
}
