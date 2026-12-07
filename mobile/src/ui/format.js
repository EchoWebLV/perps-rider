// Display helpers for addresses and balances. No React Native here (Node tests run it).
import { fromBase } from "../wallet/transfers.js";

/** "AbCd…WxYz" */
export const short = (a) => (a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a ?? "");

/** A stake balance: "$12.34" for USDC base units, "0.1234 SOL" for lamports; "–" unknown. */
export function stakeText(v, stake) {
  if (v == null) return "–";
  return stake === "USDC" ? `$${fromBase(v, 6, 2) || "0"}` : `${fromBase(v, 9, 4) || "0"} SOL`;
}

/** Lamports as "0.0123 SOL"; "–" unknown. */
export const solText = (v) => (v == null ? "–" : `${fromBase(v, 9, 4) || "0"} SOL`);
